-- 0005 durable per-address attempt limits (M4B consistency pass). The owner sign-in, two-step
-- code, password-token and device-pairing limits used to live in API memory and reset whenever
-- the API restarted (or a crash was provoked). They are now kept here, so a restart does not
-- reopen the window. Addresses are stored only as SHA-256 hashes. Nothing here is pharmacy data.
CREATE TABLE api_attempt_limits (
  bucket   text        NOT NULL CHECK (bucket ~ '^[a-z_]{1,32}$'),
  key_hash bytea       NOT NULL CHECK (octet_length(key_hash) = 32),
  hits     integer     NOT NULL CHECK (hits > 0),
  until    timestamptz NOT NULL,
  PRIMARY KEY (bucket, key_hash)
);
CREATE INDEX api_attempt_limits_until ON api_attempt_limits (until);
