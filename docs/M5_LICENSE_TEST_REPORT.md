> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M5 licensing test report

**Environment:** Linux container with Node 22, real PostgreSQL 16 (`TEST_DATABASE_URL`, plus `TEST_APP_ROLE_URL` for the least-privilege tests), real SQLite files, Electron on Xvfb, and Chromium for the portal.

**Not used:** no Windows PC and no deployed server. **Windows results are NOT TESTED**, not passed.

## Final regression (all suites)

| Suite                                                    | Result                                                                                   |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `packages/licensing`                                     | 14 passed                                                                                |
| `packages/domain`                                        | 58 passed                                                                                |
| `packages/contracts`                                     | 11 passed                                                                                |
| `apps/license-server` (real PostgreSQL)                  | 18 passed                                                                                |
| `apps/api` (real PostgreSQL)                             | 63 passed, 1 skipped (opt-in benchmark)                                                  |
| `apps/admin-web` unit                                    | 3 passed                                                                                 |
| `apps/desktop` unit and integration                      | 247 passed, 3 skipped (opt-in benchmarks)                                                |
| Architecture rules                                       | 15 passed                                                                                |
| **Total**                                                | **429 passed, 0 failed** (373 before M5; 418 at the first M5 commit)                     |
| Desktop E2E (Electron)                                   | 54 passed, 19 skipped (opt-in screenshots, packaged smoke, one review capture), 0 failed |
| Packaged Linux build smoke (licensing overrides ignored) | 1 passed (run separately with `PACKAGED_APP`)                                            |
| Owner dashboard E2E                                      | 12 passed                                                                                |
| Vendor licensing portal E2E                              | 3 passed                                                                                 |

Lint, typecheck, format and build: clean.

## Requested scenarios → tests

| Scenario                                                                   | Test                                                                                                                                                  |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Valid signature / invalid signature / wrong public key / tampered payload  | `licensing.test.ts` › signed licence verification; desktop `rejects edited files…`                                                                    |
| Expired entitlement, trial expiration, grace period, emergency continuity  | `licensing.test.ts` › licence states; desktop `warns before expiry…`                                                                                  |
| Offline verification                                                       | desktop `accepts the signed file… evaluates it offline`; E2E offline activation                                                                       |
| Online activation                                                          | server `online activation…`; E2E `a new installation must be activated…`                                                                              |
| Offline activation (replay, mismatched device, tampering, expired request) | server `offline activation by the vendor…`, `a copied request cannot activate another computer…`; core `offline activation requests`; portal E2E      |
| Device mismatch / copy AppData / copy SQLite / copy activation file        | desktop `copying the whole app data folder…`, `rejects… files for another computer`; E2E (second computer refused)                                    |
| Concurrent activation                                                      | server `two computers activating… exactly one succeeds`                                                                                               |
| Renewal, suspension, revocation                                            | server `renewal, suspension, reinstatement and revocation…`; E2E suspension; portal E2E                                                               |
| Transfer                                                                   | server `transfer: the new computer asks…`                                                                                                             |
| Server outage / API restart                                                | server `idempotent… (new server instance)`, signing-key 503 test; desktop network errors give plain messages (`post()`); activated PCs need no server |
| Clock rollback                                                             | core `clock rollback never extends a licence`; desktop clock tests (incl. tampered state, future-dated clock)                                         |
| Reinstallation / database deletion                                         | server `reinstall (same device key) re-issues without using a second slot`; desktop `deleting the pharmacy database or reinstalling…`                 |
| Backup restore / data isolation                                            | desktop `nothing licence-related is stored in the pharmacy database`; architecture `licensing is separate…`                                           |
| Signing-key rotation                                                       | core and server rotation tests                                                                                                                        |
| Authentication and authorisation / vendor admin MFA                        | server `vendor administration security…`, `a correct code completes sign-in once…`; portal E2E (enrolment, support read-only)                         |
| Least-privilege licensing role                                             | `roles.test.ts` (2)                                                                                                                                   |
| Gate does not affect business data; retries and open shifts                | desktop `in enforce mode without a licence…`, `advisory mode never blocks…`                                                                           |
| Packaged build ignores development licensing overrides                     | `packaged-smoke.spec.ts` (sets enforce, foreign keys and a server URL; set-up still proceeds) plus an architecture test pinning the packaged branch   |

## Defects found by these tests and fixed

1. A deadlock in vendor two-step code verification: failures were recorded on another connection while the account row was locked.
2. A future-dated clock could keep a licence expired after the clock was corrected.
3. The workspace banner did not update after a refresh from Settings.

All three were fixed with tests.

## Not tested

- Windows DPAPI.
- A Windows reinstall.
- A real second PC.
- HTTPS to a real licensing host.
- A production key ceremony.
- The Windows installer containing M5 has been **built** by CI on Windows, but not installed or run.

## Enforcement-readiness pass (see M5_ENFORCEMENT_READINESS.md)

New tests:

- **Desktop (6):**
  - shift continuity against clock rollback (2);
  - lifetime licences over decades;
  - support contact configuration;
  - restart and older restored database;
  - diagnostics when the licence cannot be read.
- **Server (3):**
  - lifetime renewal refused and refresh after 40 years;
  - no self-service trial endpoint;
  - an activation burst larger than the connection pool.
- **Architecture (2):**
  - only three handlers are gated;
  - no environment, settings or SQLite input, and enforcement stays `advisory`.

Four of the new tests (both rollback tests, the activation burst and the diagnostics test) **fail on the previous code** and pass with the fixes.
