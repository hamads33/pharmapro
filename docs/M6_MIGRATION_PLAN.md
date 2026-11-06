> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

> Current checkpoint: M6A and M6B are implemented with current software evidence; M6C/M6D are not built and M6E is incomplete. Q-83–Q-91 were recorded approved, while V-6 commercial plans remain unresolved. Historic risk statuses below describe the M6A planning checkpoint.

# M6 migration plan, risk register and concurrency risk assessment

## Phases (each a reviewed checkpoint)

| Phase                 | Contents                                                                                                                                                                                          | Reversible?                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **M6A (this change)** | Migration 0010: organization, branches, counters, branch roles. Branch-scoped sign-in and administration. Settings view.                                                                          | Additive only. Older app builds cannot open a v10 database (the runner refuses unknown versions); restore the pre-upgrade backup to go back |
| M6B                   | Branch engine API: a transport-neutral request layer over the existing services; LAN server on the main PC; client counters; pairing; TLS; shifts; per-counter drafts; uncertain-outcome recovery | Additive migration 0011 (shifts, counter attribution as new nullable columns or side tables)                                                |
| M6C                   | Branch inventory dimensions (prices and thresholds per branch), the inter-branch transfer lifecycle, in-transit accounting                                                                        | Additive                                                                                                                                    |
| M6D                   | Cloud: organization and branch columns (additive PostgreSQL migration with back-fill), per-branch streams and checkpoints, consolidated reports with per-branch freshness                         | Additive in the cloud; the protocol is versioned                                                                                            |
| M6E                   | Licensing entitlements (branch and counter counts), disaster recovery (duplicate branch identity, restore behind the cloud), Windows LAN acceptance, release gates                                | —                                                                                                                                           |

## The M6A upgrade, step by step (runs inside the existing migration runner)

1. **Check.** On start-up the runner sees schema 9 and the new migration 10.
2. **Back up.** It writes a **pre-upgrade backup** (an SQLite online backup into the backup folder). If that fails, the upgrade does not start and the data stays unchanged (existing behaviour, `local-database.ts`).
3. **Apply in one transaction.** Migration 0010:
   - creates four tables and their triggers;
   - inserts the deterministic organization, branch (code = receipt prefix) and main counter;
   - grants every existing non-administrator the cashier role at the branch;
   - records `organization_model_version = 1`.
4. **On any failure the whole migration rolls back** and the database stays at v9 (tested). The app then shows the existing "could not be upgraded" message, and nothing has changed.
5. **Not started silently, not destructive.** It runs at start-up like every earlier migration, but it adds rows and tables only. No existing row is updated or deleted (tested by dumping every pre-existing table before and after).

**Rollback.** There is no down-migration, deliberately: ledgers are immutable. To go back to an M5 build:

- restore the pre-upgrade backup (written automatically); or
- keep running the M6A build, which works as a single counter exactly like M5.

Records made _after_ the upgrade exist only in the v10 database.

## Risk register

| #   | Risk                                                              | Likelihood     | Impact   | Mitigation                                                                                                                                            | Status                 |
| --- | ----------------------------------------------------------------- | -------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| R1  | Upgrade alters or loses history                                   | Low            | Critical | Additive migration; one transaction; pre-upgrade backup; full-table before/after test                                                                 | **Mitigated (M6A)**    |
| R2  | Existing receipts change meaning                                  | Low            | High     | Branch code = existing receipt prefix; sequence untouched; test checks the next receipt continues it                                                  | **Mitigated (M6A)**    |
| R3  | Existing cashiers locked out after upgrade                        | Medium         | High     | Migration grants every non-administrator the cashier role here; test signs a migrated cashier in                                                      | **Mitigated (M6A)**    |
| R4  | Different ids for the same pharmacy after a restore or re-upgrade | Low            | High     | Ids derived from the installation id                                                                                                                  | **Mitigated (M6A)**    |
| R5  | Cloud sync breaks on upgrade                                      | Low            | High     | Nothing new is synced; the journal is unchanged (tested)                                                                                              | **Mitigated (M6A)**    |
| R6  | Two "main" engines for one branch (split-brain)                   | Medium         | Critical | Unique index on one main counter; no automatic failover; supervised replacement (M6B/M6E); duplicate branch-identity detection in the cloud (M6D/M6E) | Partly (schema); M6B/E |
| R7  | Counter told "failed" for a sale that committed                   | Medium         | Critical | Client sale id + idempotent engine (exists); M6B adds status lookup by sale id and an "outcome unknown, checking…" state                              | M6B                    |
| R8  | Cross-counter draft leakage                                       | High under M6B | Medium   | Drafts re-keyed per (counter, cashier) in M6B                                                                                                         | M6B                    |
| R9  | Rogue LAN client                                                  | Medium         | High     | Mutual TLS with pinned keys from pairing; per-counter credentials; revocation; replay protection                                                      | M6B                    |
| R10 | Main PC power loss during a sale                                  | Medium         | High     | SQLite WAL + FULL sync (committed is durable); client recovery by sale id; UPS recommended                                                            | M6B / ops              |
| R11 | Multi-tenant cloud data exposure                                  | Medium (M6D)   | Critical | Organization and branch columns on every row, authorization tests per tenant, row filters in every query                                              | M6D                    |
| R12 | Branch managers need admin-only screens                           | High           | Medium   | Q-83 (delegation per permission)                                                                                                                      | Decision               |
| R13 | Restore behind the cloud silently resumes sync                    | Medium         | High     | Already refused by reconciliation (M3A); M6E adds a branch-identity and high-water check before resuming                                              | M6E                    |

## Concurrency risk assessment (for M6B)

- **Stock and receipt numbers.**
  - Safe _within one engine_: `BEGIN IMMEDIATE` serialises writers, the balance CHECK prevents overselling, and the receipt sequence is incremented inside the sale transaction.
  - Unsafe the moment two engines write the same branch; that is prevented by design (ADR-M6-01/02).
- **Concurrent requests from many counters.**
  - The engine must keep one SQLite connection for writes and run each request's transaction to completion. Node's event loop already serialises synchronous `node:sqlite` transactions in one process, and a test with 10 simultaneous clients is planned for M6B.
  - Long reads (reports) must not block sales: run them on a separate read-only connection, which WAL allows.
- **Duplicate submission.** Sale and return ids are generated by the client and recorded atomically. M6B adds a payment-request id on the wire and a `getTransactionStatus(id)` call.
- **Shift close while a sale is pending.** The shift close must be a transaction that sees every committed sale. A sale arriving after the close for that counter must be refused with a clear message, never silently booked to the next shift.
