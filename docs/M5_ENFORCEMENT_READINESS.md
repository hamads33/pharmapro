> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M5 enforcement readiness and commercial policy

**Result.**

- The commercial defaults are adopted in the code, pending owner approval.
- Four defects were found and fixed, each with a test that fails on the old code:
  - two clock-rollback defects in shift continuity;
  - a connection-pool deadlock under concurrent activation;
  - diagnostics failing when the licence cannot be read.
- Enforcement stays **off** in every build.
- Nothing was deployed and no production system was touched.

## Proposed defaults adopted (owner approval still required: [DECISIONS_PENDING.md](DECISIONS_PENDING.md) Q-73…Q-82)

| Policy                                      | In code                                                                          |
| ------------------------------------------- | -------------------------------------------------------------------------------- |
| 14-day vendor-issued trials, no grace       | Server `DEFAULT_TERMS.trial`; trials stop at their end                           |
| Monthly and annual subscriptions            | 31 and 365 days                                                                  |
| Paid renewal grace                          | 30 days                                                                          |
| Emergency continuity                        | 7 days after grace                                                               |
| Lifetime                                    | `expiresAt: null` (enforced by the signed format); renewal refused               |
| One pharmacy and one active checkout device | `max_devices = 1`, `max_branches = 1` by default                                 |
| Self-service trials                         | Disabled: there is no public trial or issuing endpoint (tested)                  |
| TPM-backed keys                             | Deferred for V1; DPAPI software key                                              |
| Support contact                             | Configurable per build (`SUPPORT_CONTACT`); reported as not configured until set |
| Production enforcement                      | `LICENSE_ENFORCEMENT = 'advisory'`, pinned by an architecture test               |

## Audit results

| #   | Area                                       | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Evidence                                                 |
| --- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 1   | Lifetime never expires with time           | **Holds.** With no expiry, evaluation returns `activated` at any time, with no grace or emergency dates. The signed format refuses a lifetime licence that has an expiry and a non-lifetime one without. The server refuses renewal and still signs `expiresAt: null` 40 years later.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Core, desktop (2027, 2040 and 2099) and server tests     |
| 2   | State machine                              | **Two defects fixed.** (a) Shift continuity used the raw PC clock: a clock held back kept the 12 hours from ever passing, so an "open shift" could sell indefinitely after expiry, suspension or revocation. (b) Signing in with the clock turned back by less than the 1-hour tolerance could make a new shift look older than the block. Continuity is now measured in trusted time, ends when a rollback is detected, and records the session start in trusted time. Everything else holds: grace, emergency continuity, suspension, revocation, offline use and sale retries.                                                                                                                                                                                                                                                                                                                                                                                    | Two new tests, which fail on the old code                |
| 3   | What expiry never blocks                   | **Holds.** Exactly three handlers call the gate: `setupFirstAdmin`, `completeSale` (new sales only) and `postPurchase`. Returns, records, backups, restore, export, recovery and sync never reach it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | New architecture test plus the existing integration test |
| 4   | Trial reset                                | **Holds within the limits of software identity.** The identity and licence live outside SQLite, so deleting the database, reinstalling or restoring an old backup changes nothing. The server allows one trial per device. **Limit:** deleting `%APPDATA%\PharmaPro POS\license`, or reinstalling Windows, creates a new device. A new trial still needs a new vendor-issued key (self-service is off), and the vendor sees the customer's earlier trials.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Desktop restart and restore test; server trial test      |
| 5   | Restarts and restore                       | **Holds.** After a restart and an older restored database, the computer has the same identity and is still activated, and an older licence file is still refused. Online and offline activation, renewal and transfer are covered by the server and E2E tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | New desktop test; server tests; E2E                      |
| 6   | Packaged builds cannot disable enforcement | **Holds.** Packaged builds read only the build constants. Licensing code reads no environment variables, settings or `app_meta`, and runs no SQL. The pharmacy database only feeds the clock guard, which can only move time **forward**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Architecture tests; packaged smoke test                  |
| 7   | Vendor side                                | **Holds.** Covered by existing tests: mandatory TOTP with an enrolment-only session; lockout; CSRF, Origin and header checks; roles; append-only audit; the signer must match the active key; durable rate limits; and the row-locked device-limit count (6 concurrent requests, exactly 1 succeeds). **Defect fixed:** the signing-key check ran on a _second_ pool connection while the activation transaction held the licence row lock. A burst of activations on one licence that was larger than the pool (default 5) left every connection waiting on that lock: the server hung. The check now runs on the transaction's own connection, before every signature, so a key retired while the server runs also stops signing at once. A new test with a 2-connection pool and 8 simultaneous activations hangs on the old code. **To verify on the host:** `TRUST_PROXY` must match the real reverse proxy, or every client will share one rate-limit address. | Server and portal tests                                  |

## Still required before enforcing (commercial release)

**On a real Windows PC:**

1. W-73…W-80 in [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md):
   - DPAPI key on first install;
   - online and offline activation;
   - reinstalling the app keeps the licence;
   - copying `%APPDATA%` to another user or PC needs activation;
   - clock rollback after expiry;
   - suspension through refresh;
   - a server outage;
   - a Windows reinstall followed by a transfer.
2. Grace, emergency continuity and shift continuity with short test licences, including the clock turned back during a shift.
3. Returns, backup, restore, export and sync while expired, with an enforcing **test** build.

**On the real HTTPS licensing server:**

1. Deploy to an approved host with a valid TLS certificate, a separate PostgreSQL database and the least-privilege role.
2. Set `TRUST_PROXY` correctly and confirm that rate limits apply per client.
3. Generate the production key on the server, back it up offline, register and activate it, and add its public key to `PRODUCTION_TRUSTED_KEYS`.
4. Run end to end against the real server:
   - online activation;
   - refresh and renewal;
   - transfer;
   - offline activation through the portal;
   - concurrent activation;
   - server restart idempotency.
5. Enrol vendor admin MFA and verify the portal's CSRF protection and cookies over HTTPS.
6. Rehearse a signing-key rotation.

**Then:**

1. Record owner approval of Q-73…Q-82 and set the support contact.
2. Set `LICENSE_ENFORCEMENT = 'enforce'` and `LICENSE_SERVER_URL`, deliberately updating the architecture test.
3. Rebuild and re-run every suite and the Windows checks.
