-- 0013 administrator recovery phrase. ADDITIVE ONLY. A one-time phrase, shown once to an
-- administrator, lets them set a new password from the sign-in screen when they forget it.
-- Only a slow hash (scrypt) is stored; each phrase works once and is replaced after use.
CREATE TABLE admin_recovery_codes (
  user_id    TEXT PRIMARY KEY NOT NULL REFERENCES users (id),
  code_hash  TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
