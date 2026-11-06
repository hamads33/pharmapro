> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M4B review: Windows, hardware, backups and recovery

**Branch:** `claude/pensive-maxwell-kq62v1`, starting from M4A commit `1e0cb61`.

**Environment of all evidence here:** a Linux container (Ubuntu 24.04), with Xvfb, Wine for the installer build, PostgreSQL 16 and nginx 1.24.

**Not available:**

- no Windows PC;
- no iTech IT-5 scanner;
- no Xprinter XP-T80Q printer;
- no real server.

## What was built

| Area                         | Result                                                                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q-69 encrypted portable copy | `.ppbak` (scrypt + HKDF + chunked AES-256-GCM); the key is DPAPI-protected on the PC and stripped from backups; import on a new PC from the first screen; wrong passphrase vs damaged file reported distinctly |
| Q-68 second copy             | Same-disk detection (never reported as redundancy); free-space check; a missing USB is not recreated on C:; fails closed when the key is unreadable; readiness items `backup_copy`, `backup_encryption`        |
| Q-70 mandatory MFA           | `OWNER_MFA_REQUIRED` is forced in production; reports return 403 `mfa_enrollment_required` until enrolment; disable refused; dashboard enrolment gate                                                          |
| Q-66 supervised recovery     | `recoveryReport` + `compare-backup.ts` dry run with five verdicts; `activationAllowed` is always false                                                                                                         |
| Q-67 journal archive         | Pruned events are archived (gzip + SHA-256, append-only, SQLite migration 0009); "Send lost changes again" restores from it after verification; fails closed without it                                        |
| Sync batch integrity         | Upload batches no longer split a sale or return across two batches. Found by the PITR drill; a test fails without the fix                                                                                      |
| Clean-machine restore        | Fixed: restoring when no data folder exists yet                                                                                                                                                                |
| Installer                    | electron-builder NSIS x64, per-user, keeps data on uninstall. Built: 98.7 MB, sha256 `b6b4f2c5…8e08`. Unsigned                                                                                                 |
| Scanner                      | Tab-suffix scans are accepted (barcode-shaped input only; typed text keeps normal Tab)                                                                                                                         |
| API                          | Security headers on every response; HSTS only with Secure cookies                                                                                                                                              |

## Verification status

| Item                                   | Status                                | Evidence                                                                                       |
| -------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Encryption format and failure cases    | **PASS** (automated)                  | `portable.test.ts`, 8 tests                                                                    |
| Encrypted copy and import, end to end  | **PASS** (Linux E2E)                  | `m4b-portable-backup.spec.ts` (`/dev/shm` stands in for the USB)                               |
| Q-66 report, Q-67 archive, batch split | **PASS** (automated, real PostgreSQL) | `cloud-sync.review.test.ts`                                                                    |
| Q-70                                   | **PASS** (automated + dashboard E2E)  | `mfa.test.ts`, `admin-web/tests/owner.spec.ts`                                                 |
| Installer builds                       | **PASS** (Linux + Wine)               | sha256 above                                                                                   |
| Packaged app behaviour                 | **PASS** (Linux packaged build only)  | `packaged-smoke.spec.ts`: installed data path, dev overrides ignored, no test hooks, schema v9 |
| Installer on Windows (W-64…W-69)       | **NOT TESTED**                        | No Windows PC                                                                                  |
| DPAPI on Windows                       | **NOT TESTED**                        | Linux uses an insecure test-only store                                                         |
| Physical scanner (S-01…S-16)           | **NOT TESTED**                        | Keystroke simulations only; not hardware evidence                                              |
| Physical printer (P-01…P-14)           | **NOT TESTED**                        | Simulated driver only                                                                          |
| Code signing                           | **BLOCKED**                           | No certificate; owner decision                                                                 |

## Performance (Linux container, measured)

| Measurement                               | Result                                                |
| ----------------------------------------- | ----------------------------------------------------- |
| 6,000 products: barcode scan p95          | 1.1 ms                                                |
| Name search p95                           | 11.6 ms                                               |
| `completeSale` p95                        | 19.2 ms                                               |
| Inventory by product p95                  | 230 ms                                                |
| Peak RSS                                  | 652 MB                                                |
| Backup + encrypted verified copy (112 MB) | 2.8 s                                                 |
| Restore test                              | 2.0 s                                                 |
| Checkout while backing up (97 sales)      | p95 15.3 ms, max 136 ms                               |
| Sync upload, 151,184 events               | 125.9 s (1,201 events/s; M3A measured 2,081 events/s) |
| Checkout during the upload                | p95 15.6 ms                                           |
| Reconcile                                 | 258 ms, matched                                       |

**Note on the upload speed:** it is slower than M3A because batches now end at a sale boundary. It is still far above the pilot volume.

Windows timings must be re-measured on the pharmacy PC.

## Remaining M4B risks

1. Everything Windows- and hardware-specific is unverified. See [HARDWARE_ACCEPTANCE.md](HARDWARE_ACCEPTANCE.md) and [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) §J.
2. The unsigned installer will trigger SmartScreen.
3. The main backups on the PC are not encrypted, by design. They are protected by the Windows profile, so BitLocker is recommended.
4. A lost passphrase means the `.ppbak` copies cannot be recovered.
