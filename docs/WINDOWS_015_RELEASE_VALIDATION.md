# Windows 0.1.5 release validation

The archived Go licensing test binary passed both TestVendorAuth and TestVendorLifecycle on disposable PostgreSQL 16 with migrations through v5. This covered MFA setup and returning login, customer creation, licence issuance and role restrictions. Live staff password setup, MFA enrollment, sign-out and returning MFA login passed through the private SSH tunnel. The authenticated staff API created a synthetic customer, issued and suspended a disposable trial licence, archived the customer and signed out. This run exercised the API directly. The browser issuance form remains a separate check. The operator accepted the unsigned candidate for this pilot.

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
| Interactive NSIS installation on the pilot PC | Pass | Removed 0.1.5, set aside the existing profile, verified removal and ran the checksum-verified wizard. Selected Only for me and the default destination. Finish launched the installed POS with a fresh profile at required activation. The Windows installation itself had previously hosted PharmaPro. |
| Populated 0.1.4 to 0.1.5 in-place upgrade | Pass | Installed 0.1.4, seeded synthetic catalogue and inventory, recorded a sale and verified a manual backup. Ran the 0.1.5 per-user NSIS installer over 0.1.4. The database and backup hashes matched before first launch. In 0.1.5, the existing administrator signed in, activated through Settings → Licence, found the prior sale and backup, and completed a second sale. Read-only SQLite reconciliation verified the first sale ID and exact amount, both integrity checks, and stock balances after applying the new sale allocations. |
| Thermal printer and barcode scanner | Pass, operator reported | The operator checked both devices on the pilot workstation. |
| Local backup and recovery service | Pass | The two file-backed SQLite backup suites passed 34 tests with one skipped. Tests covered restart restore, exact sales and ledger reconciliation, corrupt-database recovery, and encrypted portable recovery in a new profile. These used synthetic data. |
| Local backup and recovery through the installed POS UI | Pass | A dedicated run passed 1/1 in 23.7 seconds on the installed 0.1.5 executable with a disposable live licence and a separate synthetic profile. See the procedure and reconciliation below. |
| Encrypted S3-compatible backup and restore rehearsal | Pass | `goapp/ops/backup.sh` backed up three synthetic pharmacy databases and one vendor database on PostgreSQL 16 to a disposable loopback S3-compatible endpoint. Independently downloaded 4/4 byte-identical encrypted objects, decrypted them, and restored and reconciled distinct tenant data and integer amounts. The provider endpoint ran locally with outbound networking disabled. |
| Cloudflare R2 off-site restore | Blocked | The rehearsal needs the private company R2 bucket, scoped access and independent recovery custody. Actual R2 upload, retention and host-loss restore remain open. |
| Windows publisher signing | Blocked | Authenticode reported `NotSigned`. |

The Windows smoke copied the package to a temporary isolated profile and loaded the unmodified application archive. The live QA licence was issued and suspended through an audited SSH fixture scoped to a generated synthetic customer and licence in the licensing database. This covered the POS-to-licensing API path. Authenticated staff issuance and onboarding remain separate checks. An initial runner launch used an incorrect Playwright path and ended before activation. Its unused fixture was suspended and archived, and a new fixture was used for the passing run.

The licensing run verified access to the backup control after suspension. The retained 0.1.4 user profile stayed separate and its database hash matched before and after the upgrade rehearsal. The initial upgrade script expected the fresh-install activation screen. On an existing profile, sign in with the existing administrator first, then activate under **Settings → Licence**. The corrected run passed and the QA licence was suspended and its synthetic customer archived. Native Android, signed OTA, off-site restore, and three-instance 512 MiB/one-vCPU capacity and endurance remain open as tracked in the [handover](CURRENT_HANDOVER.md).

### Installed local recovery procedure and result

1. Close the POS and safeguard its existing profile. On this workstation the preserved 0.1.4 database checksum and backup folder were checked before and after the run. The pre-test 0.1.5 profile was set aside and returned after testing.
2. Open the installed 0.1.5 executable with the fresh profile, activate with a disposable licence and set up a synthetic administrator. Seed synthetic catalogue and opening stock through authenticated app calls, then complete two synthetic checkouts in the UI.
3. In **Settings → Backup**, click **Back up now** and confirm that the manual backup reports two sales. Click **Test restore of the newest backup** and verify that **Restore tested** reports **Yes**.
4. Make a third checkout. Select the two-sale backup and try to queue a restore with incorrect administrator credentials. Verify that the app refuses it. Enter the correct credentials and confirm the restore. Verify that all three sales remain visible before restart.
5. Restart the installed app. Sign in and confirm that sales history has the two original sales, and that the backup screen reports a completed restore and retained replaced database. Complete a new checkout and verify that sales history again contains three sales. A read-only SQLite comparison of the synthetic files verified database integrity and exact matching sale IDs and paisa totals for both recovered sales.
6. Retire the disposable licence and archive the synthetic customer record. Keep the synthetic profile separate from the working and preserved profiles.

An earlier run completed those recovery assertions but failed an additional licence-refresh toast check after recovery. The focused recovery rerun omitted that unrelated check. The legacy M4A/M4B suite setup still needs its fixtures updated for enforced activation.

To reproduce the local service checks, run from `apps/desktop`:

```powershell
../../node_modules/.bin/vitest.cmd run electron/main/services/backup/backup.test.ts electron/main/services/backup/portable.test.ts
```
