# Windows 0.1.5 release validation

The December 29 UTC run started from a clean `migration/go-htmx` checkout matching GitHub at `17c6b88`. The tested package was built from `03739aa`. The live Go licensing deployment was already running.

| Gate | Result | Evidence |
| --- | --- | --- |
| Candidate identity | Pass | NSIS candidate matched the recorded SHA-256 `96ADAE91C0D2F35EEDC45D642057A06153420DA75939D440845B6AD3299E3F94`. Archived extracted and tested app archives matched. Installer identity tests passed 3/3. |
| Required activation | Pass | No-credential packaged smoke passed 1/1. An isolated fresh profile required activation before setup and ignored development overrides. |
| Live packaged refresh and suspension | Pass | Live smoke passed 1/1 in 13.7 seconds. A disposable single-device licence activated, opened synthetic checkout at schema v20, refreshed while active, and displayed the suspension warning after a second online refresh. The backup control remained enabled. |
| Server confirmation and retirement | Pass | One activation and two refresh issuances for one installation advanced the entitlement sequence to 3. The QA licence ended suspended and the synthetic customer archived. |
| Public licensing and portal boundary | Pass | TLS validated against the public IP. Malformed POST bodies received 400 on each licensing route. Owner and staff routes returned 404 on the public IP and 200 on their respective private listeners with the expected host headers. The four PharmaPro services, Nginx and the certificate timer were active. |
| NSIS installation on the pilot workstation | Pass | On Windows 11 Pro build 26300, uninstalled 0.1.4 after moving its full profile aside and verifying the database checksum. Installed the verified 0.1.5 candidate with the per-user silent NSIS path. Confirmed the original uninstall identity, one desktop and one Start menu shortcut, and required activation on first launch from the installed executable with a fresh profile. |
| Live licensing on the installed executable | Pass | The installed application passed activation, synthetic setup and checkout launch, online refresh, and suspension in 13.9 seconds. The server recorded one activation and two refreshes. The licence was suspended and the synthetic customer archived. The suspended QA profile was set aside, and the desktop shortcut opened 0.1.5 with a fresh test profile. |
| Interactive NSIS wizard on a clean Windows guest | Open | The pilot workstation had previously run 0.1.4. The silent run does not cover wizard prompts or unsigned installer prompts on a fresh Windows image. See the [clean-install procedure](WINDOWS_CLEAN_INSTALL_ACCEPTANCE.md). |
| Thermal printer and barcode scanner | Pass, operator reported | The operator checked both devices on the pilot workstation. |
| Local backup and recovery service | Pass | The two file-backed SQLite backup suites passed 34 tests with one skipped. Tests covered restart restore, exact sales and ledger reconciliation, corrupt-database recovery, and encrypted portable recovery in a new profile. These used synthetic data. |
| Local backup and recovery through the POS UI | Open | The M4A/M4B browser runs stopped at enforced activation. Their setup still expects the retired continue-without-activation control. Two setup cases failed and three dependent cases did not run. |
| Encrypted S3-compatible backup and restore rehearsal | Pass | `goapp/ops/backup.sh` backed up three synthetic pharmacy databases and one vendor database on PostgreSQL 16 to a disposable loopback S3-compatible endpoint. Independently downloaded 4/4 byte-identical encrypted objects, decrypted them, and restored and reconciled distinct tenant data and integer amounts. The provider endpoint ran locally with outbound networking disabled. |
| Cloudflare R2 off-site restore | Blocked | The rehearsal needs the private company R2 bucket, scoped access and independent recovery custody. Actual R2 upload, retention and host-loss restore remain open. |
| Windows publisher signing | Blocked | Authenticode reported `NotSigned`. |

The Windows smoke copied the package to a temporary isolated profile and loaded the unmodified application archive. The live QA licence was issued and suspended through an audited SSH fixture scoped to a generated synthetic customer and licence in the licensing database. This covered the POS-to-licensing API path. Authenticated staff issuance and onboarding remain separate checks. An initial runner launch used an incorrect Playwright path and ended before activation. Its unused fixture was suspended and archived, and a new fixture was used for the passing run.

The licensing run verified access to the backup control after suspension. The retained 0.1.4 profile remained separate from the 0.1.5 test profile. The pilot exercised removal and fresh-profile installation. In-place upgrade with populated data still requires its own run. Native Android, signed OTA, off-site restore, and three-instance 512 MiB/one-vCPU capacity and endurance remain open as tracked in the [handover](CURRENT_HANDOVER.md).

To reproduce the local service checks, run from `apps/desktop`:

```powershell
../../node_modules/.bin/vitest.cmd run electron/main/services/backup/backup.test.ts electron/main/services/backup/portable.test.ts
```
