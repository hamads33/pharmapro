# Final release gate

**Decision: production deployment is PROHIBITED.** Production needs every critical row to read PASS in every column that applies, **and** the owner's explicit written approval.

Last consistency pass: 2026-10-21, after the final engineering review (see "Changes in the final pass").

**Key to the columns:**

- **Code / Automated:** Linux container, real SQLite files and real PostgreSQL 16; no mocks for database checks.
- **Windows, Scanner, Printer:** the pharmacy PC and the real devices.
- **Staging:** an authorised server with a trusted HTTPS certificate.
- **Server PITR:** point-in-time recovery performed on that server.
- **Production:** the pharmacy's live use.
- **—** means the column does not apply.

## November 2026 refresh (Phase 3 + catalogue + redesign)

Refreshed 2026-11-03. **Production remains PROHIBITED.** Status categories:
**IT** = implemented and tested (Linux, automated) · **INV** = implemented, not physically verified
on Windows/devices · **DES** = designed only · **OWN** = blocked by owner decision ·
**EXT** = blocked by external infrastructure · **PROD** = production approved (none).

| Area                                                                         | Status    | Evidence / what is missing                                                                                                                     |
| ---------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Khata (customers & credit)                                                   | IT · INV  | customers.test.ts, customers-khata.spec.ts; Windows not run                                                                                    |
| Vendor role separation (5 roles)                                             | IT        | platform.test.ts, portal E2E 4/4                                                                                                               |
| Vendor admin actions audited                                                 | IT        | releases.test.ts, platform.test.ts                                                                                                             |
| Licence suspension / recovery                                                | IT · INV  | license.test.ts; Windows activation W-07 not run                                                                                               |
| Update authenticity (signed manifests, SHA-512, publisher, storage re-check) | IT · INV  | release.test.ts, update-service.test.ts, releases.test.ts; real Authenticode on Windows not run; customer updates DISABLED (no production key) |
| Installer upgrade identity                                                   | IT · INV  | installer-identity.test.ts; W-13 not run                                                                                                       |
| Multi-counter update safety                                                  | IT        | decideOffer compatibility/maintenance-window tests                                                                                             |
| Multi-counter returns from a counter                                         | IT · INV  | engine.test.ts (real TLS + SQLite); W-10 not run                                                                                               |
| Multi-branch limits / plans (V-6)                                            | DES · OWN | advisory only; not implemented                                                                                                                 |
| Built-in medicine reference (17,468 medicines)                               | IT · INV  | reference-catalogue tests, service tests, E2E; Windows installer not built here                                                                |
| Reference research (fresh DRAP pass)                                         | INV       | maintainer tool run; proposals only, not applied                                                                                               |
| Theming / appearance                                                         | IT        | E2E, restart persistence verified                                                                                                              |
| Old-PC performance                                                           | INV       | code-split 1.46 MB → 859 KB; old Windows PC not measured                                                                                       |
| Android owner app                                                            | INV       | APK built in CI earlier; palette updated; not run on a phone                                                                                   |
| Code signing (OV)                                                            | OWN · EXT | not purchased (owner instruction)                                                                                                              |
| R2 hosting                                                                   | DES · EXT | not provisioned                                                                                                                                |
| Support access (V-7), khata sync (V-8)                                       | DES       | not implemented                                                                                                                                |

**Automated tests on 2026-11-03 (all passed):** desktop unit 324 (+5 opt-in benchmarks skipped),
desktop E2E 55 (Electron, xvfb), domain 66, licensing 23, reference-catalogue 10, licence server 30
(PostgreSQL 16), API 63 (+1 opt-in benchmark skipped), contracts 11, owner web unit 3,
owner web E2E 12, vendor portal E2E 4, architecture 16.

## Original gate (2026-10-21)

| #   | Gate                                                        | Critical | Code            | Automated tests             | Windows            | Scanner    | Printer    | Staging    | Server PITR | Production                      |
| --- | ----------------------------------------------------------- | -------- | --------------- | --------------------------- | ------------------ | ---------- | ---------- | ---------- | ----------- | ------------------------------- |
| 1   | Offline sales, stock, FEFO, returns, ledgers                | Yes      | PASS            | PASS                        | NOT TESTED         | —          | —          | —          | —           | BLOCKED                         |
| 2   | Barcode / GS1 scanning                                      | Yes      | PASS            | PASS (simulated keystrokes) | NOT TESTED         | NOT TESTED | —          | —          | —           | BLOCKED                         |
| 3   | Printing; an uncertain receipt is never silently reprinted  | Yes      | PASS            | PASS (simulated driver)     | NOT TESTED         | —          | NOT TESTED | —          | —           | BLOCKED                         |
| 4   | Installer: install, upgrade, uninstall keeps data           | Yes      | PASS            | PASS (Linux packaged smoke) | NOT TESTED         | —          | —          | —          | —           | BLOCKED                         |
| 5   | Local backup, restore test, staged and startup restore      | Yes      | PASS            | PASS                        | NOT TESTED         | —          | —          | —          | —           | BLOCKED                         |
| 6   | Backup files private to the user; BitLocker                 | Yes      | PASS            | PASS (POSIX 0700/0600)      | NOT TESTED (W-71)  | —          | —          | —          | —           | BLOCKED                         |
| 7   | Q-68/Q-72 second copy: honest redundancy, never unencrypted | Yes      | PASS            | PASS                        | NOT TESTED (USB)   | —          | —          | —          | —           | BLOCKED                         |
| 8   | Q-69 encrypted portable backup and import                   | Yes      | PASS            | PASS                        | NOT TESTED (DPAPI) | —          | —          | —          | —           | BLOCKED                         |
| 9   | Q-70 mandatory owner MFA; no endless code guessing          | Yes      | PASS            | PASS                        | —                  | —          | —          | NOT TESTED | —           | BLOCKED                         |
| 10  | Durable sign-in and pairing limits (survive restarts)       | Yes      | PASS            | PASS                        | —                  | —          | —          | NOT TESTED | —           | BLOCKED                         |
| 11  | Q-66 supervised recovery (dry run, never auto-activates)    | Yes      | PASS            | PASS                        | —                  | —          | —          | NOT TESTED | —           | BLOCKED                         |
| 12  | Q-67 archive repair beyond 30 days; fails closed            | Yes      | PASS            | PASS (75-day history)       | —                  | —          | —          | NOT TESTED | —           | BLOCKED                         |
| 13  | Sync idempotency; a sale or return is never split           | Yes      | PASS            | PASS                        | NOT TESTED         | —          | —          | NOT TESTED | —           | BLOCKED                         |
| 14  | Cloud PITR and dump restore                                 | Yes      | PASS            | PASS (scratch clusters)     | —                  | —          | —          | —          | NOT TESTED  | BLOCKED                         |
| 15  | HTTPS, TLS and security headers                             | Yes      | PASS            | PASS (headers)              | —                  | —          | —          | NOT TESTED | —           | BLOCKED                         |
| 16  | Server capacity (Lightsail shared with websites + MariaDB)  | Yes      | —               | —                           | —                  | —          | —          | NOT TESTED | —           | BLOCKED (authorisation)         |
| 17  | Code signing                                                | No       | —               | —                           | BLOCKED (no cert)  | —          | —          | —          | —           | —                               |
| 18  | Performance                                                 | No       | PASS            | PASS (Linux measured)       | NOT TESTED         | —          | —          | —          | —           | —                               |
| 19  | M5 licence signing, verification, device binding            | Yes      | PASS            | PASS                        | NOT TESTED (DPAPI) | —          | —          | —          | —           | BLOCKED                         |
| 20  | M5 activation online/offline, renewal, transfer, revocation | Yes      | PASS            | PASS (real PostgreSQL, E2E) | NOT TESTED         | —          | —          | NOT TESTED | —           | BLOCKED                         |
| 21  | M5 vendor portal and server security (MFA, roles, audit)    | Yes      | PASS            | PASS                        | —                  | —          | —          | NOT TESTED | —           | BLOCKED                         |
| 22  | M5 licence enforcement in installed builds                  | Yes      | PASS (advisory) | PASS                        | NOT TESTED         | —          | —          | —          | —           | BLOCKED (Q-73…Q-75, Q-78, Q-79) |

The automated PASS for row 14 comes from a drill on scratch clusters, which is why it is not shown under Server PITR.

**Dependency advisories.** Development-only advisories remain (vitest/tinypool, braces; Q-71). None are in the code that ships in the desktop app or the API.

## Changes in the final pass

These were found by this review and fixed. Each has a test.

1. **Login limits reset on restart.**
   - **Problem:** per-address limits for owner sign-in, two-step codes, password tokens and device pairing lived in API memory, so a restart or crash reset them.
   - **Fix:** they are now kept in PostgreSQL (migration `0005_rate_limits`, addresses hashed). No new infrastructure.
   - **Tests:** `routes/attempt-limiter.test.ts`, including "pairing stays refused after the API restarts".
2. **A correct password reset the two-step-code failure count.**
   - **Problem:** someone who knows the password could guess codes indefinitely: 4 guesses, sign in again, 4 more.
   - **Fix:** the count is now cleared only by a correct second step. Lockout times use one clock.
   - **Tests:** `owner/mfa.test.ts`.
3. **Archive contents were trusted when the checksum matched.**
   - **Problem:** an archive whose checksum matched was trusted without checking what it contained.
   - **Fix:** it must now hold exactly `from_seq..to_seq`, each once, with distinct event ids.
   - **Tests:** a 75-day history with refunds, several archives and a duplicated archive. Plus damaged, inconsistent and incomplete archives, each refused with nothing changed.
4. **Backup permissions depended on the umask.**
   - **Problem:** unencrypted backup files took the process umask, and an existing backup folder was never tightened.
   - **Fix:** the folder is forced to 0700 and files to 0600 on POSIX. On Windows the %APPDATA% ACL and BitLocker apply (W-71).
5. **Documentation contradictions corrected:**
   - The second copy was written unencrypted when no passphrase was set. The owner approved Q-72 and it is now refused instead (see below).
   - The deployment runbook lacked the `roles.sql` grant after migrations.
   - The new-PC procedure did not mention `.ppbak` import.
   - README, IMPLEMENTATION_STATUS, ARCHITECTURE and SYNC_DEPLOYMENT still described M3A/M4A.

## Test counts at this gate

| Suite                        | Result                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Domain                       | 58 passed                                                                                 |
| Contracts                    | 11 passed                                                                                 |
| Dashboard unit               | 3 passed                                                                                  |
| API                          | 63 passed, 1 skipped (opt-in benchmark)                                                   |
| Desktop                      | 247 passed, 3 skipped (opt-in benchmarks)                                                 |
| Architecture rules           | 15 passed                                                                                 |
| **Total**                    | **429 passed, 0 failed** (incl. M5: licensing 14, licence server 18)                      |
| Desktop E2E (Electron, Xvfb) | 54 passed, 19 skipped (opt-in: screenshots, packaged smoke, one review capture), 0 failed |
| Dashboard E2E                | 12 passed                                                                                 |
| Vendor licensing portal E2E  | 3 passed                                                                                  |

Lint, typecheck, format and build: clean. All runs used real PostgreSQL 16 (`TEST_DATABASE_URL`, `TEST_APP_ROLE_URL`).

## Remaining acceptance tasks

### Windows PC

Use a **test** installation with test data only.

1. Check the installer's sha256, then run W-64 (install) and W-65 (upgrade and uninstall keep data).
2. Runtime and data location: WINDOWS_VERIFICATION §A–B (W-01…W-09, display and locale).
3. Offline sales, returns and clock: §F–G.
4. Backups:
   - W-57…W-63: backup, extra copy, restores, damaged database, power cut during restore.
   - W-66…W-69: encrypted USB copy, USB removed, new PC from `.ppbak` with wrong and right passphrase, DPAPI key under another user.
   - W-71: `icacls` on the backup folder, BitLocker "Protection On", another user refused.
   - W-72: no passphrase → nothing written to the USB; old plain copies reported; USB pulled mid-copy leaves only encrypted bytes.
5. Sync over HTTPS against **staging**: §H (W-51…W-56).
6. **Scanner:** HARDWARE_ACCEPTANCE S-01…S-16 on the iTech IT-5, with Enter and Tab suffixes.
7. **Printer:** HARDWARE_ACCEPTANCE P-01…P-14 on the XP-T80Q, including unplugged, paper out, spooler stopped, cancelled job and restart during printing.
8. Re-measure checkout and backup timings on the PC.

### Server

Each step needs the owner's or operator's authorisation. Do not touch the existing websites, MariaDB or DNS without it.

1. Run `deploy/capacity-check.sh` (read-only) on the candidate server. Record the go/no-go decision and who approved it.
2. With written authorisation: POSTGRES_DEPLOYMENT §1–2:
   - PostgreSQL 16;
   - `setup.sh --authorized`;
   - API env;
   - migrate, then apply `roles.sql`;
   - systemd.
3. DNS for `api.` and `owner.` (owner/operator action). Then nginx and certbot with a trusted certificate (§3), using `reload`, never `restart`.
4. Backups and monitoring (§4). Then run `pitr-drill.sh` on the server and one real dump restore into a scratch database.
5. Staging acceptance (§5):
   - pair over HTTPS;
   - 50 sales match;
   - owner MFA enrolment;
   - dashboard totals;
   - `sync:admin verify`;
   - off-site copy;
   - a monitoring alert;
   - a rehearsed rollback.

### Owner

1. Q-68 (USB custody) and Q-69 (passphrase custody), plus the open items in DECISIONS_PENDING. Q-72 is approved and built.
2. Code-signing certificate (optional; without one, SmartScreen will warn).
3. PILOT_CHECKLIST A–D. Then give written approval for production.
