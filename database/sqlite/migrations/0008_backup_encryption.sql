-- 0008 encrypted portable backups and second-copy status (M4B; decisions Q-68, Q-69).
--
-- The recovery PASSPHRASE is never stored. What is stored is the key derived from it
-- (scrypt, parameters and salt below), protected by Windows (DPAPI) like the sync credential,
-- so scheduled backups can be encrypted unattended. Backups never contain this key (it is
-- removed from every copy); a restore on another PC needs the passphrase itself.

ALTER TABLE backup_settings ADD COLUMN encryption_kdf TEXT
  CHECK (encryption_kdf IS NULL OR json_valid(encryption_kdf));
ALTER TABLE backup_settings ADD COLUMN encryption_key TEXT; -- os:/dev: protected master key
ALTER TABLE backup_settings ADD COLUMN encryption_set_at TEXT;
ALTER TABLE backup_settings ADD COLUMN extra_last_success_at TEXT;
ALTER TABLE backup_settings ADD COLUMN extra_last_error TEXT;
-- 1 when the extra folder is on the same disk as the main backups (not an independent copy).
ALTER TABLE backup_settings ADD COLUMN extra_same_device INTEGER CHECK (extra_same_device IN (0, 1));
