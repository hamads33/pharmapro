# Final release gate

**Decision: production deployment is PROHIBITED.** Several critical gates are NOT TESTED or BLOCKED. Production needs every critical row to read PASS **and** the owner's explicit written approval.

Each status names where it was proven:

- **Code / Automated:** Linux container, real SQLite and real PostgreSQL 16, no mocks for database checks.
- **Windows, Scanner, Printer, HTTPS staging, PITR (server), Production:** these require the real environment.

| #   | Gate                                                          | Critical | Code                                                                                                 | Automated tests             | Real Windows             | Scanner    | Printer    | HTTPS staging                          | PITR                                       | Production              |
| --- | ------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------ | ---------- | ---------- | -------------------------------------- | ------------------------------------------ | ----------------------- |
| 1   | Offline sales, stock, FEFO, returns, ledgers                  | Yes      | PASS                                                                                                 | PASS                        | NOT TESTED               | —          | —          | —                                      | —                                          | BLOCKED                 |
| 2   | Barcode / GS1 scanning                                        | Yes      | PASS                                                                                                 | PASS (simulated keystrokes) | NOT TESTED               | NOT TESTED | —          | —                                      | —                                          | BLOCKED                 |
| 3   | Receipt printing; never silently reprint an uncertain receipt | Yes      | PASS                                                                                                 | PASS (simulated driver)     | NOT TESTED               | —          | NOT TESTED | —                                      | —                                          | BLOCKED                 |
| 4   | Installer install / upgrade / uninstall keeps data            | Yes      | PASS                                                                                                 | PASS (Linux packaged smoke) | NOT TESTED               | —          | —          | —                                      | —                                          | BLOCKED                 |
| 5   | Local backup, restore test, staged restore                    | Yes      | PASS                                                                                                 | PASS                        | NOT TESTED               | —          | —          | —                                      | —                                          | BLOCKED                 |
| 6   | Q-68 second copy (honest redundancy)                          | Yes      | PASS                                                                                                 | PASS                        | NOT TESTED (USB)         | —          | —          | —                                      | —                                          | BLOCKED                 |
| 7   | Q-69 encrypted portable backup + import                       | Yes      | PASS                                                                                                 | PASS                        | NOT TESTED (DPAPI)       | —          | —          | —                                      | —                                          | BLOCKED                 |
| 8   | Q-70 mandatory owner MFA                                      | Yes      | PASS                                                                                                 | PASS                        | —                        | —          | —          | NOT TESTED                             | —                                          | BLOCKED                 |
| 9   | Q-66 supervised recovery (dry run, no auto-activation)        | Yes      | PASS                                                                                                 | PASS                        | —                        | —          | —          | NOT TESTED                             | —                                          | BLOCKED                 |
| 10  | Q-67 archive-based cloud repair; fails closed                 | Yes      | PASS                                                                                                 | PASS                        | —                        | —          | —          | NOT TESTED                             | PASS (local drill)                         | BLOCKED                 |
| 11  | Sync idempotency, batches never split a sale                  | Yes      | PASS                                                                                                 | PASS                        | NOT TESTED               | —          | —          | NOT TESTED                             | —                                          | BLOCKED                 |
| 12  | Cloud PITR + dump restore                                     | Yes      | PASS                                                                                                 | —                           | —                        | —          | —          | —                                      | PASS (scratch clusters); server NOT TESTED | BLOCKED                 |
| 13  | HTTPS / TLS / security headers                                | Yes      | PASS                                                                                                 | PASS (headers)              | —                        | —          | —          | NOT TESTED (loopback self-signed only) | —                                          | BLOCKED                 |
| 14  | Server capacity (Lightsail shared with websites + MariaDB)    | Yes      | —                                                                                                    | —                           | —                        | —          | —          | NOT TESTED                             | —                                          | BLOCKED (authorisation) |
| 15  | Code signing                                                  | No       | —                                                                                                    | —                           | BLOCKED (no certificate) | —          | —          | —                                      | —                                          | —                       |
| 16  | Performance                                                   | No       | PASS                                                                                                 | PASS (Linux measured)       | NOT TESTED               | —          | —          | —                                      | —                                          | —                       |
| 17  | Dependency advisories                                         | No       | Dev-only advisories remain (vitest/tinypool, braces); none in shipped runtime code as of this review |                             |                          |            |            |                                        |                                            |                         |

## Before production

1. **Windows and hardware:** [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) A–J and [HARDWARE_ACCEPTANCE.md](HARDWARE_ACCEPTANCE.md) all PASS, with evidence.
2. **Staging:** [M4C_STAGING_RELEASE_REVIEW.md](M4C_STAGING_RELEASE_REVIEW.md) gate, all PASS on an authorised server.
3. **Owner sign-off:** Q-68 USB custody, Q-69 passphrase custody, and the open items in [DECISIONS_PENDING.md](DECISIONS_PENDING.md).
4. **Pilot:** [PILOT_CHECKLIST.md](PILOT_CHECKLIST.md) A–D complete.
5. **Approval:** written owner approval for production.

## Known risks

- **API rate limits are in memory.** Fine for a single API process; they reset when the API restarts.
- **Unsigned installer:** SmartScreen will warn.
- **Unencrypted main backups on the PC:** they depend on the Windows account and BitLocker.
- **Passphrase loss** makes the USB copies unrecoverable.
- **Shared server:** if the shared Lightsail is chosen, PostgreSQL competes with the websites and MariaDB for memory. The capacity check decides.

## Test counts at this gate

Final run on the Linux container, with real SQLite and PostgreSQL 16:

| Suite                        | Result                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Domain                       | 58 passed                                                                                 |
| Contracts                    | 11 passed                                                                                 |
| Dashboard unit               | 3 passed                                                                                  |
| API                          | 58 passed, 1 skipped (opt-in benchmark)                                                   |
| Desktop                      | 219 passed, 3 skipped (opt-in benchmarks)                                                 |
| Architecture rules           | 9 passed                                                                                  |
| **Total**                    | **358 passed, 0 failed** (baseline before M4B: 344)                                       |
| Desktop E2E (Electron, Xvfb) | 51 passed, 19 skipped (opt-in: screenshots, packaged smoke, one review capture); 0 failed |
| Dashboard E2E                | 12 passed                                                                                 |

Lint, typecheck, format and build: clean.
