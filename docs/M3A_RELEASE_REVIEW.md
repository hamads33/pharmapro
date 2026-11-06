> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M3A release review: secure offline-first cloud database sync

Date: 2026-10-21. Scope: **M3A only**: sync from one pharmacy's single Windows checkout installation to a cloud PostgreSQL database. Built on M0–M2B-2.

**Environment:** Linux container (Electron 38 under Xvfb), **real PostgreSQL 16**, file-backed SQLite, real HTTP on loopback. No Windows PC, no TLS endpoint, no production hosting.

## Verdict

| Question                                                                                                                                                                | Result                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Complete, ordered, atomic change capture of all business records, including history that existed before M3A                                                             | **PASS**                                                                                                            |
| Durable protocol: idempotent transactional ingestion, acknowledgement only after commit, retries, crashes, concurrency, gaps, conflicts, malformed and malicious events | **PASS**                                                                                                            |
| Cloud consistency: stock computed in the cloud, sales/payments, returns/refunds, quarantine separate; independent local ↔ cloud reconciliation                          | **PASS** (matched in every scenario; tampering detected)                                                            |
| Device security: pairing, hashed secrets, revocation, rotation, HTTPS-only, OS-protected credential, no DB credentials on the desktop                                   | **PASS in software**; **DPAPI and TLS not verified on Windows**                                                     |
| Checkout independent of the cloud; performance                                                                                                                          | **PASS** (checkout p95 11.5 ms while uploading ~140k events)                                                        |
| Sync Center UI at the four approved sizes; M0–M2B-2 regression                                                                                                          | **PASS**                                                                                                            |
| Sync at go-live                                                                                                                                                         | **BLOCKED** on hosting/TLS/operator (Q-49), cloud backups (Q-57), data approval (Q-50) and Windows checks W-51…W-56 |

**Cloud sync is not a backup** and not a disaster-recovery solution. Not built, as instructed: M3B dashboard business pages, M4, mobile apps, SaaS, multi-branch, remote inventory editing, redesigns. No financial record was modified to simplify sync; no sale, purchase or return code path changed.

## 1. Data-coverage audit (done before writing sync code)

| Workflow                               | Tables written                                                                                                                                   | Was in the M2A/M2B-2 outbox?  | M3A                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Users, roles                           | users                                                                                                                                            | no                            | display name, role, active, timestamps (no username/password/lockout)                                                        |
| Catalog, prices                        | products, product_units, product_barcodes (deletes), product_price_history                                                                       | no                            | synced                                                                                                                       |
| Suppliers, purchases, received stock   | suppliers, purchases, purchase_items, stock_batches, stock_movements(purchase)                                                                   | no                            | synced                                                                                                                       |
| Opening stock, adjustments             | opening_stock_entries, stock_adjustments, stock_movements                                                                                        | no                            | synced                                                                                                                       |
| Sales                                  | sales, sale_items, sale_allocations, sale_item_codes, payments, stock_movements(sale)                                                            | only a `sale.completed` event | rows synced (raw scan text excluded); event also synced                                                                      |
| Returns, refunds, dispositions         | returns, return_items, return_allocations, return_item_codes, refunds, quarantine_lots, quarantine_dispositions, stock_movements(return_release) | only `return.completed`       | synced                                                                                                                       |
| Audit / operations                     | audit_log, pharmacy_profile, app_meta                                                                                                            | no                            | synced, except failed sign-in / failed authorisation / lock-out entries (they quote what was typed) and clock-guard settings |
| Not business records / derived / local | sale_drafts, stock_balances, sequences, schema_migrations, print_jobs, print_attempts, printer_settings                                          | —                             | not synced (cloud recomputes stock)                                                                                          |

Conclusion: the existing outbox was **not** a sufficient basis (2 event types, no catalog/stock/purchasing/audit, no history before M2A). M3A captures rows with triggers instead.

## 2. Requirements → implementation → evidence

| Requirement                                                                                                                                            | Implementation                                                                                                                                   | Evidence                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| SQLite stays the source of truth; only the desktop originates changes; dashboard read-only; no renderer → PostgreSQL; no DB credentials on the desktop | Main-process engine → HTTPS API → PostgreSQL. The cloud never writes back. Device token only                                                     | Architecture tests; IPC authorization matrix (all 63 methods); dashboard unchanged GET-only CORS                      |
| Sync independent of checkout                                                                                                                           | Async engine, single-flight, yields between batches, small SQLite steps, unref'd timers; failures only change status                             | "sales continue while the cloud is unreachable"; E2E offline sale; benchmark p95 11.5 ms during upload                |
| Initial sync of existing installations, ids and numbers preserved, no duplicates, resumable, documented consistency                                    | Migration 0006: snapshot of every row in one transaction, then live triggers; replay by `seq`; progress = `acked_seq`                            | `upgrade-v6.test.ts`; end-to-end history test (identical ids/receipt numbers, counts); benchmark 123,766 rows / 1.0 s |
| Versioned, validated, unique, ordered events                                                                                                           | protocol 1 / spec 1; 32-hex event id; contiguous `seq`; strict per-table zod                                                                     | API tests (version, malformed, malicious)                                                                             |
| Transactional ingestion; server idempotency; duplicates → one effect; lost responses retried                                                           | One PG transaction per batch; installation row lock; hash-checked duplicates                                                                     | API overlap/concurrency/crash tests; end-to-end lost-response, two processes                                          |
| Local acknowledgement only after durable acceptance; interrupted batches resume                                                                        | `acked_seq` moves only from `acceptedThroughSeq`; triggers forbid moving backwards                                                               | SIGKILL after the cloud answered (ack lost) → retry stores nothing twice                                              |
| Out-of-order / missing sequences cannot corrupt projections                                                                                            | Gaps refused (`sequence_gap`), in-batch order checked, mutable upserts only for newer `seq`; cloud ahead/behind detected                         | API gap/out-of-order tests; "cloud restored from an older backup" stops                                               |
| Malformed/unsupported events kept for investigation                                                                                                    | Refused whole batch; `sync_rejected_events` (cloud) + journal kept (desktop)                                                                     | API malicious-payload test; version-mismatch end-to-end                                                               |
| Backoff/retry never interfere                                                                                                                          | 5 s→5 min ±20 %; 15 min for refused events; stop for revoked/behind/mismatch                                                                     | Status tests (`nextAttemptAt`), E2E offline/revoked                                                                   |
| Limits for event size, batch size, retries, retention                                                                                                  | 64 KB / 500 events / 2 MB body / 30 s / 30-day local retention of acknowledged events                                                            | `SYNC_LIMITS`; 413 test; deployment doc                                                                               |
| Cloud projections; never overwrite stock from desktop totals; identities                                                                               | `store_*`; `store_batch_balances` computed from movements; `sync_integrity_issues` for disagreements                                             | "computes stock from movements and flags a disagreement"                                                              |
| Independent reconciliation local ↔ cloud; dashboard never shows incomplete data as current                                                             | 17 metrics + cloud identities; `inconsistent`/`stale`/`initialSyncComplete` in `/health` and `/sync/v1/status`; dashboard shows freshness        | Every end-to-end scenario ends matched; tamper test → mismatch + `inconsistent`                                       |
| Enrollment, revocation, rotation, strong credentials, protected storage, strict validation, no arbitrary access                                        | One-time codes, 256-bit secrets (SHA-256 stored), DPAPI via safeStorage, HTTPS-only, rate limits, one installation/device, spec-only identifiers | API + end-to-end + E2E tests; undecryptable-credential test                                                           |
| Sync Center                                                                                                                                            | States, pending, last success, acked/latest seq, initial-upload progress, actionable errors, Sync now, Compare, pairing, rotation, disconnect    | E2E `m3a-sync` (5) + screenshots at 4 sizes                                                                           |

### Defects found and fixed during M3A

| Defect                                                                                                     | Found by             | Fix                                                                                                   |
| ---------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------- |
| Cloud reconciliation took > 30 s on a realistic history (correlated subqueries, no indexes on projections) | Benchmark            | Indexes on every `*_id` projection column (generated); identities rewritten as grouped joins → 182 ms |
| Outbox "sent" marking scanned the whole journal on every acknowledgement                                   | Benchmark profiling  | Bounded to the newly acknowledged range                                                               |
| A credential that cannot be decrypted (DB copied to another Windows user/PC) would raise an internal error | W-51 design review   | Clear "cannot read the stored sync credential" status, no retry                                       |
| Failed sign-in audit entries quote the typed user name (possibly a password)                               | Data-coverage review | Kept local-only (spec filter + matching reconciliation metric); Q-50                                  |
| Footer showed "not synced yet" after a successful sync until the next status poll                          | Screenshot review    | Sync Center refreshes shared status when sync state changes                                           |
| Offline notice repeated its title                                                                          | Screenshot review    | Removed duplicate line                                                                                |
| "pending" semantics changed from sales to all changes; 4 M2A tests asserted the old count                  | Regression run       | Assertions now check the sales in the journal (intent unchanged)                                      |
| Architecture test flagged desktop tests importing the API's `src/` as renderer code                        | Regression run       | Filter limited to the renderer folder                                                                 |

## 3. Test results (final run on this branch)

| Command                                                          | Result                                                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build` | Pass                                                                                                                     |
| `TEST_DATABASE_URL=… pnpm test`                                  | **293 passed**, 2 skipped (opt-in benchmarks): domain 58, contracts 11, desktop 187, API 25, dashboard 3, architecture 9 |
| Desktop E2E (`TEST_DATABASE_URL=… xvfb-run -a pnpm test:e2e`)    | **43 passed** (incl. 5 M3A), 18 opt-in skipped                                                                           |
| Dashboard E2E                                                    | **2 passed**                                                                                                             |

New M3A tests:

- `tests/sync-schema.test.ts` (2): generated migrations match the spec; no credentials in the journal SQL.
- `db/upgrade-v6.test.ts` (2): snapshot completeness, contiguity, ids, no secrets, live capture, failed sign-in local-only, journal immutability; capture triggers present for every synced table.
- `apps/api/src/sync/sync.test.ts` (12, real PostgreSQL), `review/cloud-sync.review.test.ts` (14, real PostgreSQL + file SQLite + HTTP + child processes), `tests/e2e/m3a-sync.spec.ts` (5), `review/sync-perf.review.test.ts` (opt-in).

### Reconciliation results

| Scenario                                                                                                                                                                  | Result                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Existing history (purchases, opening stock, adjustment, 6 sales across 2 products and batches, cash refund return, inventory-only disposal return) uploaded after pairing | matched (17/17 metrics, 0 cloud problems)                                                                                |
| Offline sales then reconnect; lost responses; cloud crash mid-batch + restart; revocation + re-pairing; 4-day backlog (161 sales)                                         | matched                                                                                                                  |
| 6,000-product history, 139,746 events, sales during upload                                                                                                                | matched (182 ms)                                                                                                         |
| Cloud row tampered (`total_paisa + 1`)                                                                                                                                    | **mismatch detected**: `sales.total_paisa` difference and "payments do not equal the total"; cloud status `inconsistent` |

## 4. Performance and memory

`PERF=1` on the 6,000-medicine database (15,000 batches, 23,000 movements, 1,000 sales, 16,000 audit rows) turned back into a v5 database and upgraded:

| Measure                              | Result                                                                                                                                                                                       |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial snapshot (migration 0006)    | 123,766 rows in 1,023 ms                                                                                                                                                                     |
| Upload (incl. sales made during it)  | 139,746 events in 67 s = 2,081 events/s, 281 batches (≤ 500 each)                                                                                                                            |
| Checkout during upload (2,282 sales) | p50 3.9 ms, p95 11.5 ms, max 70 ms (M2B-2 baseline p95 11.7 ms)                                                                                                                              |
| Reconciliation                       | 182 ms                                                                                                                                                                                       |
| Memory                               | test process RSS 167 → 336 MB peak, heap 186 MB, **including the cloud API and PostgreSQL client in the same process**; the desktop engine alone holds at most one batch (~1.5 MB) in memory |

Not measured: real WAN latency/bandwidth, TLS cost, Windows I/O.

## 5. Remaining risks

1. **Not verified on Windows**: DPAPI storage, certificate validation through shop proxies/antivirus, sleep/hibernate, real power loss (W-51…W-56).
2. **Single installation**: replacing the PC or restoring the desktop from an old copy needs an approved procedure (Q-55). A restored older desktop would reuse sequence numbers; the cloud refuses the different content (`event_conflict`), which is safe but stops sync.
3. **Cloud restored from an older backup** stops sync (safe) until a recovery procedure exists (Q-56). Acknowledged events older than 30 days are pruned locally, so recovery from the desktop is only possible within that window.
4. **Future migrations that rebuild a synced table drop its triggers**; a test now fails if any capture trigger is missing, but a migration author must recreate them.
5. **Spec changes** (new columns/tables) need a new spec version, a new generated migration pair and a server update before the desktop.
6. Pairing-attempt limits are per process (in memory); multiple API instances need a shared limiter.
7. The cloud stores user display names, supplier contacts and audit summaries (Q-50); retention is undecided (Q-51); cloud backups are not configured (Q-57).

## 6. Needs verification on Windows / in production

- W-51 credential protected by DPAPI; copying the database to another user/PC cannot reuse it.
- W-52 HTTPS through the shop's network, antivirus and any proxy.
- W-53 network loss and power cuts during the initial upload (**test PC only**).
- W-54 several offline days; W-55 sleep/hibernate; W-56 revocation.
- Production: TLS certificate, reverse proxy with `TRUST_PROXY=1`, PostgreSQL backups, operator access to `sync:admin`.

**M3A stops here. M3B and M4 were not started.**
