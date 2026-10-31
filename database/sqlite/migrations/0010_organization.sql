-- 0010 organization, branches, counters (M6A). ADDITIVE ONLY: no existing table is rebuilt,
-- no existing row is changed or deleted. See docs/M6A_MIGRATION_REPORT.md and docs/adr/ADR-M6.md.
--
-- Model (ADR-M6-01): one local database belongs to exactly ONE branch and has exactly one
-- writer (the branch transaction engine; under the approved Option A it runs on the main
-- checkout PC). Every existing sale, purchase, stock movement and return therefore belongs to
-- this database's branch; no branch_id is written into historical rows.
--
-- Deterministic defaults (ADR-M6-03): the organization, branch and counter created for an
-- existing installation take their ids from the installation id, so a re-run, a restore of the
-- pre-upgrade backup followed by a new upgrade, or a cloud comparison always yields the same ids.
-- The default branch code is the existing receipt prefix, so every existing receipt number
-- ("<prefix>-<seq>") keeps its meaning.

CREATE TABLE organizations (
  id         TEXT PRIMARY KEY NOT NULL CHECK (id GLOB 'org_*' AND length(id) BETWEEN 8 AND 64),
  name       TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users (id)
) STRICT;
-- A branch database knows exactly one organization: its own.
CREATE UNIQUE INDEX organizations_single ON organizations ((1));

CREATE TABLE branches (
  id              TEXT PRIMARY KEY NOT NULL CHECK (id GLOB 'br_*' AND length(id) BETWEEN 7 AND 64),
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  -- Short immutable code, part of receipt numbers. Upper-case letters and digits only.
  code            TEXT NOT NULL UNIQUE CHECK (length(code) BETWEEN 2 AND 8 AND code NOT GLOB '*[^0-9A-Z]*'),
  name            TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  status          TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
  -- 1 for the branch this database belongs to (the only branch it may transact for).
  is_local        INTEGER NOT NULL CHECK (is_local IN (0, 1)),
  created_at      TEXT NOT NULL,
  created_by      TEXT REFERENCES users (id),
  updated_at      TEXT NOT NULL,
  updated_by      TEXT REFERENCES users (id),
  CHECK (is_local = 0 OR status = 'active')
) STRICT;
CREATE UNIQUE INDEX branches_one_local ON branches (is_local) WHERE is_local = 1;
CREATE UNIQUE INDEX branches_name ON branches (lower(name));

CREATE TABLE counters (
  id         TEXT PRIMARY KEY NOT NULL CHECK (id GLOB 'ctr_*' AND length(id) BETWEEN 8 AND 64),
  branch_id  TEXT NOT NULL REFERENCES branches (id),
  code       TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 4 AND code NOT GLOB '*[^0-9A-Z]*'),
  name       TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  -- 'main': the PC that hosts the branch transaction engine (Option A, ADR-M6-02).
  -- 'client': a checkout PC that will connect to it over the LAN (pairing arrives in M6B).
  kind       TEXT NOT NULL CHECK (kind IN ('main', 'client')),
  -- 'pending' until paired (M6B); 'revoked' is final.
  status     TEXT NOT NULL CHECK (status IN ('active', 'pending', 'revoked')),
  is_local   INTEGER NOT NULL CHECK (is_local IN (0, 1)),
  created_at TEXT NOT NULL,
  created_by TEXT REFERENCES users (id),
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users (id),
  revoked_at TEXT,
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
  CHECK (is_local = 0 OR (status = 'active' AND kind = 'main'))
) STRICT;
CREATE UNIQUE INDEX counters_code ON counters (branch_id, code);
CREATE UNIQUE INDEX counters_one_main ON counters (branch_id) WHERE kind = 'main' AND status <> 'revoked';
CREATE UNIQUE INDEX counters_one_local ON counters (is_local) WHERE is_local = 1;

-- Branch-scoped roles. An organization administrator (users.role = 'admin') is authorised for
-- every branch and needs no row here; everyone else works only where a row grants it.
CREATE TABLE user_branch_roles (
  user_id    TEXT NOT NULL REFERENCES users (id),
  branch_id  TEXT NOT NULL REFERENCES branches (id),
  role       TEXT NOT NULL CHECK (role IN ('cashier', 'branch_manager')),
  granted_at TEXT NOT NULL,
  granted_by TEXT REFERENCES users (id),
  PRIMARY KEY (user_id, branch_id)
) STRICT;

-- Identity is immutable: ids, codes, ownership and the local flags never change. Records are
-- never deleted (deactivate a branch, revoke a counter, remove a role row instead).
CREATE TRIGGER organizations_identity BEFORE UPDATE OF id ON organizations
BEGIN SELECT RAISE(ABORT, 'organization id is immutable'); END;
CREATE TRIGGER organizations_no_delete BEFORE DELETE ON organizations
BEGIN SELECT RAISE(ABORT, 'organizations are never deleted'); END;
CREATE TRIGGER branches_identity BEFORE UPDATE OF id, organization_id, code, is_local, created_at ON branches
BEGIN SELECT RAISE(ABORT, 'branch identity is immutable'); END;
CREATE TRIGGER branches_no_delete BEFORE DELETE ON branches
BEGIN SELECT RAISE(ABORT, 'branches are never deleted; deactivate instead'); END;
CREATE TRIGGER counters_identity BEFORE UPDATE OF id, branch_id, code, kind, is_local, created_at ON counters
BEGIN SELECT RAISE(ABORT, 'counter identity is immutable'); END;
CREATE TRIGGER counters_no_delete BEFORE DELETE ON counters
BEGIN SELECT RAISE(ABORT, 'counters are never deleted; revoke instead'); END;
CREATE TRIGGER counters_revoked_final BEFORE UPDATE OF status ON counters
WHEN OLD.status = 'revoked'
BEGIN SELECT RAISE(ABORT, 'a revoked counter cannot be reactivated; add a new counter'); END;

-- ---------------------------------------------------------------------------------------------
-- Deterministic defaults for this installation (existing or new).
-- ---------------------------------------------------------------------------------------------
INSERT INTO organizations (id, name, created_at, updated_at)
SELECT 'org_' || value,
       coalesce((SELECT nullif(trim(name), '') FROM pharmacy_profile WHERE id = 1), 'My pharmacy'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM app_meta WHERE key = 'installation_id';

INSERT INTO branches (id, organization_id, code, name, status, is_local, created_at, updated_at)
SELECT 'br_' || i.value, 'org_' || i.value, p.value,
       coalesce((SELECT nullif(trim(name), '') FROM pharmacy_profile WHERE id = 1), 'Main branch'),
       'active', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM app_meta i JOIN app_meta p ON p.key = 'receipt_prefix'
 WHERE i.key = 'installation_id';

INSERT INTO counters (id, branch_id, code, name, kind, status, is_local, created_at, updated_at)
SELECT 'ctr_' || value, 'br_' || value, '1', 'Counter 1', 'main', 'active', 1,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM app_meta WHERE key = 'installation_id';

-- Every existing non-admin user keeps working exactly as before: cashier at this branch.
INSERT INTO user_branch_roles (user_id, branch_id, role, granted_at)
SELECT u.id, b.id, 'cashier', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM users u CROSS JOIN branches b
 WHERE b.is_local = 1 AND u.role <> 'admin';

INSERT INTO app_meta (key, value, updated_at)
VALUES ('organization_model_version', '1', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT (key) DO NOTHING;
