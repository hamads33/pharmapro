> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Disaster recovery (M4A)

**Principles.** The checkout PC is the only writer of sales, payments, purchases, returns and stock.

- Recovery never merges two histories.
- Recovery never creates sales or receipt numbers.
- Recovery never lets two independent checkout installations write to one cloud.
- When the right action is unclear, the software stops and a person decides. Every high-risk step requires an administrator and is recorded in the audit log.

**What protects what.**

| Copy                                          | Where                                                                     | Protects against                               | Does not protect against                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------- |
| Local backups                                 | `%APPDATA%\PharmaPro POS\backups` (outside `data`), every 24 h by default | Damaged database, mistakes, failed upgrade     | Loss or theft of the PC or disk (use the extra copy), sales after the last backup |
| Extra backup copy                             | Folder set in Settings › Backup (USB drive, second disk)                  | Disk failure, PC replacement                   | A drive kept next to the PC (fire or theft); keep it elsewhere                    |
| Pre-upgrade copy                              | Same backup folder, before each schema upgrade                            | A failed or bad upgrade                        | —                                                                                 |
| Cloud database                                | Managed PostgreSQL (operator)                                             | Owner reporting                                | **It is not a backup of the PC.** It cannot recreate a desktop database           |
| Cloud backups / point-in-time recovery (PITR) | Provider (operator, Q-57)                                                 | Cloud data loss                                | —                                                                                 |
| Desktop sync journal                          | Inside the desktop database; confirmed events kept 30 days                | Cloud restored to an earlier point (≤ 30 days) | A cloud restore older than 30 days of confirmed history                           |

## Scenarios

### 1. Corrupted local database

**Symptom.** "PharmaPro cannot start — the database file on this computer is damaged". The app runs SQLite `quick_check` before every start and before any migration.

**What happens.**

1. The damaged file is not touched. The screen lists the backups.
2. Choose a backup, then **Restore…**.
3. Enter the user name and password of an administrator _as they were in that backup_. Nobody can sign in to a damaged database, so the backup itself authorises the restore. Then type `RESTORE`.
4. The backup is first test-restored in a temporary folder: checksum, open, upgrade and ledger checks.
5. Only then is the restore staged. It is applied at the next start.
6. The damaged database is moved, not deleted, to `replaced-databases\<time>`.

**Afterwards.**

- Sales made after the backup are not in the restored database. Compare with paper receipts.
- Pair with the cloud again (scenario 5).

### 2. Windows computer replacement

1. On the new PC, install PharmaPro. Do not create an administrator.
2. Second copies on the USB drive are encrypted `.ppbak` files (Q-72): choose **Restore a backup instead** on the first screen and follow scenario 8a. Only a plain `.sqlite` copy written by a version before Q-72 (or one copied by hand from the old PC's `backups` folder) is restored the old way: put it and its `.json` manifest into `%APPDATA%\PharmaPro POS\backups` and restore it as in scenario 1.
3. Operator: `sync:admin revoke active` for the old PC. Then pair the new PC with a new code.
4. **The old PC must not be used for sales again.** Uninstall PharmaPro there or rename its `data` folder. Two PCs selling at once would create two histories; the cloud accepts only one active device.

### 3. Backup restored under a different Windows user

This works the same as scenario 2. Backups never contain the sync credential; it is removed and overwritten in the copy. After a restore, Sync Center shows "Setup required" and the PC must be paired again.

### 4. Unreadable DPAPI-protected credential

**Cause.** The database was copied to another Windows user or PC, or Windows was reinstalled.

**Symptom.** Sync Center says the stored credential cannot be read. Sales continue.

**Fix.**

1. Operator: `sync:admin revoke active`.
2. Administrator: Sync Center › **Disconnect**, then pair again with a new code. History continues where the cloud stopped; nothing is resent twice.

### 5. Re-pairing a restored database

When the restored desktop is paired again, the cloud tells it where its history stands:

- **Cloud behind or equal to the backup.** Pairing continues. The desktop sends what the cloud lacks, and Compare with cloud must say "matches".
- **Cloud ahead of the backup.** The cloud holds sales made after the backup. Pairing is refused: "The cloud holds more changes than this computer has". Nothing is changed.
  - Support decides between two options. They can recover the newer sales from paper records and re-enter them as new sales on the desktop. Or they can start a new cloud database for this installation, keeping the old one for reference.
  - The software does not merge the two histories (Q-66).
  - Use `scripts/recovery/compare-backup.ts` to see exactly how far apart they are.
- **Supervised dry-run report (Q-66, M4B).** Before any decision, the operator runs
  `DATABASE_URL=… tsx scripts/recovery/compare-backup.ts <backup.sqlite>` against a _copy_ of the backup. It changes nothing and prints a `recovery` verdict from the event journals:
  - `same_history`: the cloud and the backup agree; re-pairing is safe.
  - `cloud_has_newer_records` (exit code 2): sales after the backup exist only in the cloud. Do not activate; follow the two options above.
  - `cloud_missing_records`: the cloud is behind; pairing then "Send lost changes again" repairs it.
  - `histories_diverged` / `different_installation`: stop; support decides. Nothing is merged.
  - The report always says `activationAllowed: false`: activation is a human decision, recorded by support, never automatic.

### 6. Missing or stale cloud records

- **Stale.** The dashboard shows "may be out of date" after 30 minutes without data, and never shows the PC as online. Check the PC's Sync Center.
- **Missing records or totals that differ.** Sync Center › **Compare with cloud** checks 17 totals plus accounting identities, and the dashboard turns red on any failure.
  - Operator: run `sync:admin verify`. It is read-only and checks that the event log is complete and the accounts reconcile.

### 7. Cloud PostgreSQL restored to an earlier point

**Symptom.** Sync stops with `cloud_behind`: "the cloud database was probably restored to an earlier point". Sales continue.

**Fix.**

1. An administrator opens Sync Center › **Send lost changes again**, enters their password, and confirms.
2. The desktop sends again, unchanged, the events the cloud lost. They have the same ids, so the cloud can never receive a different version.
3. Then Compare with cloud must say "matches".

The database refuses this rewind unless every event in the range is still on the PC.

### 8. Cloud history missing events already removed from the PC

The cloud was restored to a point more than 30 days of confirmed history ago, so the PC no longer holds some of the lost events.

**Symptom.** "Send lost changes again" refuses: "… were already removed from this computer … cannot be sent again safely". Nothing is changed.

**Since M4B (Q-67).** Confirmed events older than 30 days are no longer deleted from the PC: pruning moves them into an append-only archive inside the PC database (`sync_journal_archive`, gzip + SHA-256), in the same transaction. "Send lost changes again" takes missing events from the archive, checks each chunk's checksum and that the event ids are exactly the expected ones, and re-sends the original events unchanged. The 30-day live retention is unchanged.

**If the archive is also missing or damaged** (e.g. a desktop restored from a backup made before M4B):

1. The repair refuses and changes nothing. It never invents or reconstructs events.
2. Do not disconnect or re-pair the desktop; it keeps selling and keeps its full history.
3. The operator keeps the restored cloud read-only for reference; rebuilding into a new cloud installation is a development task, not an improvisation.

**Prevention.** Detect cloud restores quickly. The operator checks `sync:admin verify` after any provider restore, and the dashboard turns stale within 30 minutes. Keep the PITR window shorter than 30 days of history, or raise the retention after analysis (Q-51).

### 8a. New PC from an encrypted portable backup (Q-69)

1. Install PharmaPro on the new PC. On the first screen choose **Restore a backup instead**.
2. Choose the `.ppbak` file from the USB drive and type the recovery passphrase. A wrong passphrase is reported as such; a damaged file is reported as damaged. Nothing is imported until the whole file decrypts and its database check passes.
3. Restore it with the **backup's** administrator account, restart, then pair again (scenario 5).

### 9. Interrupted restore or application upgrade

- **Restore.** Every step is recorded first (`restore-pending.json`) and resumes at the next start.
  - The phases are verify → move the old database and its WAL → copy → finish.
  - It is tested with a simulated crash at each phase.
  - If anything is inconsistent, the app opens no database at all. It never creates a fresh empty database.
- **Upgrade.**
  - A pre-upgrade copy is written to the backup folder first. If it cannot be written, the upgrade does not start.
  - Each migration runs in its own transaction, so a failure rolls it back and the app reports the error.
  - If the new version itself is broken, reinstall the previous version and restore the pre-upgrade copy (scenario 1). An older app refuses to open a database upgraded by a newer one.

## Operator tooling (cloud)

| Task                                 | Command                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Verify a cloud database (read-only)  | `pnpm --filter @pharmapro/api sync:admin verify` (exit 1 on problems)                                                                            |
| Test-restore a provider backup       | `ADMIN_URL=postgres://…/postgres scripts/recovery/cloud-restore-test.sh dump.pgc [desktop-backup.sqlite]` (scratch database, dropped afterwards) |
| Compare a desktop backup and a cloud | `DATABASE_URL=… pnpm exec tsx scripts/recovery/compare-backup.ts backup.sqlite` (exit 0 = matches, 2 = one is older)                             |
| Reset owner two-step verification    | `sync:admin owner-reset-mfa <email> "<reason>"`, only after confirming the owner's identity in person or by phone (audited)                      |

**Cloud backup requirements (Q-57).**

- Managed PostgreSQL with automated daily backups and PITR, retained at least 14 days, in the same jurisdiction as the primary (Q-49/Q-50).
- Encryption at rest.
- A monthly test restore with `cloud-restore-test.sh`, recorded in the operations log.
- Sync is never counted as a backup of the PC, and the cloud is never the only copy of anything.
