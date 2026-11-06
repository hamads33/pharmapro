> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Code review and negative testing — 5 November 2026

Reviewed commit `9acbb30` on Windows with Node 24.19.0, pnpm 10.28.0, Electron 41.10.7, and an isolated PostgreSQL 16 container. The review concentrated on authentication, customer balances and cash attribution, update installation, migration portability, and recovery. It is not a claim that every line or deployment scenario has been audited.

Tests used in-memory or temporary SQLite databases and a dedicated local PostgreSQL instance. The user's pharmacy database and accounts were not changed during this review.

## Reproduced and fixed

| Area                | Failure                                                                                                                                                           | Correction and regression coverage                                                                                                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authentication      | Simultaneous failed password checks each used an old failure count, allowing lockout to be bypassed.                                                              | Re-read the account after asynchronous password verification; use the current lockout and failure count. Test eight simultaneous failures.                                                                                           |
| Authentication      | A password check could succeed after an administrator deactivated the account or reset its password.                                                              | Recheck active state and the password hash after verification. Test deactivation and password replacement while sign-in is pending.                                                                                                  |
| Recovery            | Two simultaneous uses of a recovery phrase could both reset the password; parallel failures also lost lockout increments.                                         | Recheck account and phrase state after verification, then consume exactly the verified phrase atomically with the password change. Test simultaneous successful submissions and concurrent wrong phrases.                            |
| Customer ledger     | A payment or adjustment request ID reused with a different customer, amount, note, or operation was silently reported as successful.                              | Compare saved ledger details before accepting a retry; return `CONFLICT` for changed requests. Identical retries still write nothing.                                                                                                |
| Cash drawer         | A cashier could receive a customer payment into another cashier's open shift.                                                                                     | Validate shift ownership, counter, and open state inside the payment transaction. Refused payments leave balances and attribution unchanged.                                                                                         |
| Customer amounts    | An enormous adjustment could commit a balance that could not be read as a safe integer, returning an error after saving.                                          | Bound signed adjustments to the same amount limit as other monetary inputs; reject unsafe resulting balances before writing. Test both oversized input and an existing balance near the integer limit.                               |
| Development updater | A sale, print, or LAN connection starting during backup, or a maintenance window expiring, was not checked before installation.                                   | Recheck maintenance blockers after backup. Test each late blocker and window expiry. Production automatic updates remain disabled.                                                                                                   |
| Development updater | An installer changed during backup could run; concurrent or repeated requests could start multiple installers; a rejected backup escaped the normal refusal path. | Verify the file again after backup, guard installation through backup and launch, and return a retryable refusal on backup rejection. Test file modification, duplicate requests, and backup failure followed by a successful retry. |
| Windows tests       | Architecture checks assumed `/` separators; the recovery review tried to spawn the `pnpm` command shim directly.                                                  | Use `path.join` for the allowlisted path and launch the recovery script through `process.execPath` with the existing TypeScript loader. Both tests were reproduced failing and verified passing.                                     |

The existing `.gitattributes` change pins SQL files to LF so migration checksums match builds from Linux. Published migration contents and database schema were not changed by this review.

Added **20 regression test cases**: five authentication/recovery, eight customer-accounting, and seven updater cases. All 47 tests in those three suites pass.

## Verification

| Check                                                | Result                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| Changed authentication, customer, and updater suites | 47 passed                                                                 |
| API with real PostgreSQL                             | 60 passed; 4 skipped                                                      |
| Licensing server with real PostgreSQL                | 28 passed; 2 skipped                                                      |
| Domain utilities                                     | 85 passed                                                                 |
| Licensing library                                    | 23 passed                                                                 |
| Reference-catalogue compiler/research                | 12 passed                                                                 |
| IPC contract suite                                   | 11 passed after the signed adjustment bound                               |
| Owner dashboard unit tests                           | 3 passed                                                                  |
| Architecture and sync-schema checks                  | 16 passed                                                                 |
| Desktop UI walkthroughs                              | 29 passed                                                                 |
| Workspace type checking                              | Passed                                                                    |
| Workspace lint                                       | Passed, with four pre-existing console warnings in catalogue review tests |
| Formatting of changed TypeScript                     | Passed                                                                    |
| Workspace production builds                          | Passed; desktop rebuilt after the final amount-bound change               |

The 29 UI tests cover first-run setup, process isolation, catalogue entry, duplicate barcodes, purchases, stock adjustment, role restrictions, restart persistence, cash sales, repeated completion, GS1 serials, stale prices, cashier drafts, clock rollback, partial and repeated returns, wrong administrator passwords, quarantine/disposal, receipt reprinting, customer credit/payments, LAN pairing/shift/sale, password changes, recovery, and custom report dates.

Final full desktop run with real PostgreSQL: **346 passed, 6 skipped**, across 39 passing test files (5 skipped). The contract rerun passed all 11 tests. The rebuilt Windows installer is at `C:\Users\OGDCL\pharmapro-build-cache\review-installer\PharmaPro-POS-Setup-0.1.0-x64.exe` (115,665,214 bytes).

## Limits

Least-privilege PostgreSQL role tests require a host `psql` executable and a configured restricted role; those were not exercised. Optional performance tests were not enabled. Receipt printing and scanners were simulated; physical hardware, separate physical LAN PCs, Authenticode signing, production deployment, and disaster recovery on a real server remain unverified. The Windows installer is unsigned. No changes were pushed to GitHub.

Local command logs are retained under `C:\Users\OGDCL\pharmapro-build-cache\review-*.log`.

Starting the local web preview also reproduced a compiled API startup failure: bundled contracts retained an external `@pharmapro/domain` import that the API could not resolve. The API build now bundles that dependency explicitly. The compiled server starts, `/health` reports healthy, and an actual browser login reaches Overview with demo revenue. Local preview access is documented in [LOCAL_DEMO.md](LOCAL_DEMO.md).
