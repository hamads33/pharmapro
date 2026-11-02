-- 0003 Releases (Phase 3, secure updates; development/staging only, production updates disabled).
--
-- Release channels (owner decision V-4): internal (our team), pilot (enrolled pharmacies),
-- stable (approved production). Deployment channels are renamed accordingly.
-- A release row records an immutable installer artifact (versioned HTTPS path + SHA-512) and its
-- rollout state. Every publish / rollout change re-signs the manifest (sequence + 1); the signed
-- manifest is stored as served. Stable publication requires a Super Admin who did not create it.

ALTER TABLE deployments DROP CONSTRAINT deployments_release_channel_check;
UPDATE deployments SET release_channel = CASE release_channel
  WHEN 'development' THEN 'internal' WHEN 'qa' THEN 'internal' ELSE release_channel END;
ALTER TABLE deployments ALTER COLUMN release_channel SET DEFAULT 'stable';
ALTER TABLE deployments ADD CONSTRAINT deployments_release_channel_check
  CHECK (release_channel IN ('internal', 'pilot', 'stable'));

CREATE TABLE releases (
  id               text PRIMARY KEY CHECK (id ~ '^rel_[A-Za-z0-9_-]{8,40}$'),
  channel          text NOT NULL CHECK (channel IN ('internal', 'pilot', 'stable')),
  version          text NOT NULL CHECK (version ~ '^\d+\.\d+\.\d+$'),
  min_from_version text NOT NULL CHECK (min_from_version ~ '^\d+\.\d+\.\d+$'),
  schema_version   integer NOT NULL CHECK (schema_version >= 1),
  protocol_min     integer NOT NULL CHECK (protocol_min >= 1),
  protocol_max     integer NOT NULL CHECK (protocol_max >= protocol_min),
  artifact_file    text NOT NULL CHECK (artifact_file ~ '^PharmaPro-POS-Setup-\d+\.\d+\.\d+-x64\.exe$'),
  artifact_url     text NOT NULL CHECK (artifact_url ~ '^https://'),
  artifact_sha512  text NOT NULL CHECK (artifact_sha512 ~ '^[A-Za-z0-9+/]{86}==$'),
  artifact_size    bigint NOT NULL CHECK (artifact_size > 0),
  notes            text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'paused', 'withdrawn')),
  rollout_percent  integer NOT NULL DEFAULT 0 CHECK (rollout_percent BETWEEN 0 AND 100),
  sequence         integer NOT NULL DEFAULT 0 CHECK (sequence >= 0),
  signed_manifest  jsonb,
  signing_kid      text,
  created_by       uuid NOT NULL REFERENCES vendor_admins (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  published_by     uuid REFERENCES vendor_admins (id),
  published_at     timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel, version),
  CHECK ((status = 'draft') = (published_at IS NULL)),
  CHECK (status = 'draft' OR signed_manifest IS NOT NULL),
  -- Separation of duties for production: the publisher of a stable release is not its author.
  CHECK (channel <> 'stable' OR published_by IS NULL OR published_by <> created_by)
);
CREATE INDEX releases_channel ON releases (channel, status);

-- The artifact of a release is immutable once created; a withdrawn release stays withdrawn.
CREATE FUNCTION releases_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.artifact_url <> OLD.artifact_url OR NEW.artifact_sha512 <> OLD.artifact_sha512
     OR NEW.artifact_size <> OLD.artifact_size OR NEW.version <> OLD.version OR NEW.channel <> OLD.channel THEN
    RAISE EXCEPTION 'a release artifact is immutable; create a new release';
  END IF;
  IF OLD.status = 'withdrawn' AND NEW.status <> 'withdrawn' THEN
    RAISE EXCEPTION 'a withdrawn release cannot be re-published; publish a new version';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER releases_guard BEFORE UPDATE ON releases FOR EACH ROW EXECUTE FUNCTION releases_guard();
CREATE FUNCTION releases_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'releases are never deleted (audit)'; END $$;
CREATE TRIGGER releases_no_delete BEFORE DELETE ON releases FOR EACH ROW EXECUTE FUNCTION releases_no_delete();
