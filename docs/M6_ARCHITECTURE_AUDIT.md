> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M6 architecture audit (before multi-counter and multi-branch work)

**Scope.** The repository at `8f6b0fa` (M5 plus the test-data build), inspected before M6A. Each section ends with the **single-pharmacy, single-counter or single-writer assumptions** found.

## 1. SQLite ownership and transaction boundaries

- **One database per installation.** It lives at `%APPDATA%\PharmaPro POS\data\pharmapro.sqlite` and is opened by one process (`app.requestSingleInstanceLock()`).
- **Connection settings.** WAL, `synchronous=FULL`, foreign keys on, and a 5 s busy timeout, which since `139de67` is set _before_ WAL.
- **Every business document is one transaction** (`transaction()` = `BEGIN IMMEDIATE … COMMIT`; nested calls use savepoints since `139de67`).
- **Ledgers are immutable by trigger:** sales, items, allocations, payments, returns, refunds, stock movements and the audit log.
- **Assumptions:**
  - the _process_ is the only writer;
  - no network protocol exists;
  - the business date and clock guard are per database.

## 2. Sales, returns and stock allocation

- **Allocation.** `SalesService.complete` allocates FEFO batches inside the transaction and decrements `stock_balances` through the `stock_movements` trigger. Overselling is impossible because the balance CHECK aborts the transaction.
- **Returns** are bounded by triggers (`return_items_within_sold`, `return_allocations_within_sold`) and quarantine stock.
- **Assumptions:**
  - stock is one branch's stock;
  - `sale_drafts` is keyed by **cashier only**, so a cashier signed in at two counters would share one draft (an M6B risk);
  - drafts and the shift live in the same process as the UI.

## 3. Receipts and idempotency

- **Numbers.** `sequences('receipt')` is incremented in the sale transaction, and a trigger stops it decreasing. The receipt number is `<receipt_prefix>-<6 digits>`. The prefix is the first four hex characters of the installation id, which is "provisional" (Q-19).
- **Idempotency.** The client generates the `sale_id`, so re-submitting returns the same sale. A `payload_hash` mismatch is refused. Returns follow the same pattern.
- **Assumptions:**
  - one sequence per database;
  - no counter or cashier dimension in the number;
  - the client (renderer) and the engine run in the same process, so there is no uncertain-outcome path yet.

## 4. Cloud sync and reconciliation (M3A/M3B)

- **Capture.** Triggers capture every synced row into `sync_journal` in the business transaction. The journal is uploaded in order and acknowledged by sequence.
- **Cloud side.** The cloud recomputes balances from movements and reconciles counts and totals.
- **Assumptions:**
  - `sync_installation_single` (exactly one installation in the cloud);
  - `sync_devices_one_active`;
  - `store_*` keyed by local ids with no tenant column;
  - one owner dashboard per cloud database.

## 5. PostgreSQL tenancy

- **One cloud database per pharmacy.** There is no organization or branch column anywhere.
- **Owner accounts see everything.** This is safe today only because one pharmacy is one database.
- **The licensing server** (`apps/license-server`) is separate and already multi-customer, with `max_devices` and `max_branches` columns.

## 6. Authentication and roles

- **Roles.** `users.role ∈ {admin, cashier}`. IPC access levels are `public`, `signed_in` and `admin`, and the returns override needs an administrator.
- **Assumptions:**
  - one user directory per database;
  - roles are global, with no branch scope;
  - sessions are in-process.

## 7. Backup and restore

- **Backups.** SQLite online backup snapshots (`snapshot-job.ts`), checked with `integrity_check` and a restore test. Portable copies are encrypted (`.ppbak`, Q-69/Q-72).
- **Restore** is applied at restart from a staged copy, and a pre-upgrade backup is written before every schema migration.
- **Assumptions:**
  - restoring replaces the only ledger, so a restore _behind the cloud_ is detected only by sync reconciliation;
  - there is no branch-identity check on restore (an M6E item: duplicate branch identity).

## 8. Device identity and licensing (M5)

- **Device identity.** An Ed25519 device key per Windows user, protected with DPAPI. The licence is bound to the device id.
- **Server limits.** The server counts installations against `max_devices`; `max_branches` is stored but not used by the desktop.
- **Assumption:** one licence equals one device equals one pharmacy database.

## 9. Reporting

- **Desktop reports** query the local database: one branch, with no counter dimension.
- **Cloud reports** (`apps/api` owner endpoints) query `store_*` for the single installation.
- **Assumption:** no "by branch / counter / cashier" dimension; freshness is shown for one installation only.

## 10. Windows installation and service lifecycle

- **Install.** A per-user NSIS installer. The app is the only process and there is no Windows service, so the database is unavailable whenever the app is closed.
- **Assumptions:**
  - no listening port;
  - no firewall rule;
  - nothing starts before sign-in.

  Under Option A, the main PC must be running the app (or, later, a service) for other counters to work. See [M6_DEPLOYMENT_OPTION_A.md](M6_DEPLOYMENT_OPTION_A.md).

## Summary of assumptions to remove, and where

| Assumption                                                             | Milestone                                                                                              |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| No organization, branch or counter identity                            | **M6A (done)**                                                                                         |
| Roles not branch-scoped                                                | **M6A (done)** for sign-in and organization administration; admin screens still need delegation (Q-83) |
| UI and engine in one process; no uncertain outcomes                    | M6B                                                                                                    |
| Drafts keyed by cashier only; no shifts or cash drawer                 | M6B                                                                                                    |
| Receipt numbers without a counter dimension                            | M6B (the format decision is Q-84)                                                                      |
| Stock is one branch's stock; no transfers                              | M6C                                                                                                    |
| Cloud single-installation and single-device indexes; no tenant columns | M6D                                                                                                    |
| Restore without a branch-identity or cloud-ahead check                 | M6E                                                                                                    |
| Licence counts devices only                                            | M6E                                                                                                    |
