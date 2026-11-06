> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M1 release-readiness review

Date: 2026-10-20 · Scope: M1 (local catalog, inventory, purchasing, offline auth) · Environment: Linux container, Electron under Xvfb, Node 22.22, SQLite 3.50 (`node:sqlite`). No Windows hardware.

**Verdict.**

- **M1 functionality: PASS** in this environment.
- **M1 go-live on the pharmacy PC: BLOCKED** until the Windows checks in [`WINDOWS_VERIFICATION.md`](WINDOWS_VERIFICATION.md) §A–C pass.
- **Real billing and receipt printing: BLOCKED.** M2 has not started, and production blockers P-01…P-08 below are open.

> **Update (M2A, 2026-10-21):** the production blockers in §4 are re-assessed in [`M2A_RELEASE_REVIEW.md`](M2A_RELEASE_REVIEW.md) §5. P-01 is resolved for cash sales, P-03 is resolved in software (hardware still unverified), P-05 is mitigated, and R-04 (bill lost on lock) is fixed. The rest of this document is the M1 record and is unchanged.

The review added independent tests rather than re-reading the M1 suite. All new tests live in `apps/desktop/electron/main/review/` and `apps/desktop/tests/e2e/review-ui.spec.ts`.

## 1. Database invariants

| Invariant                                                                                                                                                                                                                                                             | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Result                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Integer money and base units; one base unit; integer pack factors; barcode → unit of the same product; default unit belongs to product; one expiry per batch number; immutable ledger, documents, audit and price history; no negative stock; correct running balance | Enforced in `database/sqlite/migrations/0002_catalog_inventory.sql` (CHECK, FK, partial unique indexes, triggers); attacked with raw SQL in `electron/main/db/schema.test.ts` (6 tests)                                                                                                                                                                                                                                                                               | PASS                                                    |
| Pack conversion: every purchase/opening/adjustment stores `base = quantity × factor`; pack sizes lock once used; base unit cannot be replaced                                                                                                                         | `review/ledger-fuzz.review.test.ts` checks every purchase line (`base_quantity = quantity × factor`, `line_cost = quantity × unit_cost`, invoice total = Σ lines); `services/catalog.test.ts` (locks)                                                                                                                                                                                                                                                                 | PASS                                                    |
| Stock movements reconcile                                                                                                                                                                                                                                             | Seeded randomized test, 3 seeds × 600 operations (purchases, opening stock, adjustments, replays, deliberately invalid requests, days passing so batches expire). After **every** operation the DB equals an independent model; at the end every batch's movement chain is a correct running sum, `checkStockIntegrity` finds 0 mismatches, product views and checkout eligible stock equal the model's eligible/expired split, FEFO never allocates an expired batch | PASS (≈1,800 operations, 0 discrepancies)               |
| Refused operations write nothing                                                                                                                                                                                                                                      | Same test: row counts of 7 tables unchanged after every refusal (expired batch, expiry conflict, duplicate invoice, over-removal, tampered replay)                                                                                                                                                                                                                                                                                                                    | PASS                                                    |
| Purchase / opening / adjustment idempotency                                                                                                                                                                                                                           | Same test: random replays of earlier requests return `alreadyPosted/alreadyRecorded` with zero writes; same id with altered content → `CONFLICT`, zero writes                                                                                                                                                                                                                                                                                                         | PASS                                                    |
| One audit entry per successful write, attributed to the actor                                                                                                                                                                                                         | Fuzz: audit count equals successful writes exactly. `review/invariants.review.test.ts`: `created_by`, `posted_by`, movement `user_id`, barcode/price-history author and audit rows all equal the signed-in admin                                                                                                                                                                                                                                                      | PASS                                                    |
| Authorization                                                                                                                                                                                                                                                         | `electron/main/ipc.test.ts`: every method × signed-out / cashier; deactivated admin loses access on the next call. E2E: cashier session sends a hand-made `saveSupplier` → `FORBIDDEN`. Review probe: hostile search strings (`'; DROP TABLE…`, `%`, `_`, `\`) return nothing and change nothing                                                                                                                                                                      | PASS                                                    |
| Crash recovery (real process kill)                                                                                                                                                                                                                                    | `review/crash-recovery.review.test.ts`: a child process runs the real `PurchasingService` on a database **file** and is SIGKILLed (a) while writing the 2nd stock movement, (b) right after COMMIT. On reopen through the normal startup path: `integrity_check = ok`, `foreign_key_check` empty; (a) zero partial rows, and the same request then posts exactly once; (b) whole purchase present, retry is a no-op                                                   | PASS (process kill). **Power loss NOT VERIFIED** (W-07) |

**Defects found and fixed during the review (non-breaking):**

| #    | Defect                                                                                                                             | Fix                                                                                                                                                              | Test                                 |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| R-01 | Lists silently capped at 500/300/200 rows: with 6,000 products the Products page said "6,000 products" but listed 500 with no hint | `ListTable` shows "Showing 500 of 6,000. Search or filter to find the rest." (`components/ListTable.tsx`; Products, Inventory, Purchases, history, activity log) | `review-ui.spec.ts` (large catalog)  |
| R-02 | A purchase line/invoice total beyond the safe-integer range returned a generic `INTERNAL` error (nothing was written)              | Field error "Line total is too large" / "Invoice total is too large" (`services/purchasing.ts`)                                                                  | `review/invariants.review.test.ts`   |
| R-03 | Inventory › By product ran one unit query per product (6,000 queries)                                                              | Single query for all unit ladders (`services/inventory.ts`); p95 270 ms → 160 ms at 6,000 products                                                               | `review/catalog-perf.review.test.ts` |

## 2. Realistic catalog performance

`PERF=1 pnpm --filter @pharmapro/desktop exec vitest run electron/main/review/catalog-perf`:

- **Database:** file-backed with production pragmas (WAL, `synchronous=FULL`), 36 MB.
- **Data:** filled through the real services with 6,000 medicines (13,200 units, 6,000 barcodes), 15,000 batches, 18,000 movements, 9,000 purchase lines and 15,182 audit rows.

| Operation                              | n     | p50 ms | p95 ms | max ms |
| -------------------------------------- | ----- | ------ | ------ | ------ |
| checkout: barcode scan                 | 300   | 0.4    | 0.7    | 5.9    |
| checkout: name search                  | 300   | 4.2    | 9.2    | 125    |
| checkout: unknown barcode              | 25    | 0.1    | 0.3    | 0.5    |
| products: list page (500)              | 10    | 31.5   | 41     | 41     |
| products: search                       | 10    | 20.3   | 22.7   | 22.7   |
| products: open editor                  | 10    | 0.4    | 0.6    | 0.6    |
| inventory: by product (all 6,000)      | 10    | 139.5  | 159.9  | 159.9  |
| inventory: by batch (500)              | 10    | 57.9   | 67.8   | 67.8   |
| inventory: expiring                    | 10    | 29.6   | 38.7   | 38.7   |
| inventory: history (300)               | 10    | 4.8    | 6.4    | 6.4    |
| purchases: list / audit list           | 10    | ≤ 1.8  | ≤ 3.4  | ≤ 3.4  |
| ledger reconciliation (15,000 batches) | 1     | 62.5   | —      | 62.5   |
| write: saveProduct                     | 6,000 | 1.4    | 2.3    | 47.5   |
| write: post 50-line purchase           | 180   | 19.9   | 64.6   | 91.6   |
| write: adjustment                      | 3,000 | 0.7    | 1.1    | 59.1   |

**Real app on the same database** (`REVIEW_LARGE_DB=… playwright test review-ui -g "large catalog"`):

- Scan → bill line, measured inside the renderer (Enter keydown → DOM update): **p50 12 ms, p95 22 ms, max 24 ms** over 20 scans.
- End-to-end through Playwright, including its own overhead: 128 ms.
- Name search to results: about 390 ms through Playwright, of which 120 ms is the intentional typing debounce. A scanner's Enter bypasses the debounce.
- Products page first paint (500 rows): 330 ms. Inventory: 41 ms.

All budgets met (scan p95 < 25 ms in the service, < 100 ms in the app; management p95 < 500 ms). The container CPU is probably faster than a typical checkout PC, so the real PC must repeat this (W-30).

## 3. Cashier-first UI preservation

`tests/e2e/review-ui.spec.ts` asserts the M0-approved checkout on the real app at 1024×640, 1366×768, 1600×900 and 1920×1080. All 4 pass:

- 48 px top bar, 84 px labelled 10-item rail, 28 px footer.
- 56 px scan field focused by F2.
- Bill panel keeps `clamp(22rem, 36%, 32rem)`.
- With 10 bill lines, Total and _Review payment_ stay inside the window; no horizontal scroll.
- Approved key map (Q-01): F1 shortcuts, F4 payment with cash field focused, _Complete sale_ disabled, Esc returns to the scan field, F6 Sales, F2 back with the bill intact.

Visual comparison: `docs/screenshots/m0-desktop/1366x768-02-search-and-cart.png` vs `docs/screenshots/desktop/1366x768-03-checkout-search-and-bill.png`.

- Same structure. Only the preview strip wording ("Sales not enabled …"), the user chip and the idle state changed, as intended.
- The M0 fictional catalog is gone (architecture test).

## 4. Production blockers (must be resolved before real billing / receipts)

| #    | Blocker                                                                                                                                                                                                                         | Owner of the fix                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| P-01 | M2 not built: atomic sale, FEFO deduction, payment, receipt numbering, print-after-commit, reprint, returns                                                                                                                     | Development (M2)                 |
| P-02 | Windows verification W-01…W-20 (runtime, `node:sqlite` on Windows, durability incl. power loss, scaling, scanner) not done                                                                                                      | Owner + developer on the real PC |
| P-03 | **2D GS1 DataMatrix** packs (DRAP serialization, PRD §3.5) cannot be matched: scanner output contains GS1 element strings/group separators and is not parsed to a GTIN (R-07, D-04)                                             | Decision D-04 + M2 parser        |
| P-04 | Printer model/driver/paper decided and tested (D-05, W-21…W-25)                                                                                                                                                                 | Owner (purchase) + M2            |
| P-05 | Expiry depends on the PC clock; a wrong clock would make expired stock sellable (R-08). Needs time sync on the PC (W-13) and an in-app clock sanity check (e.g. refuse if the clock is earlier than the last recorded movement) | M2                               |
| P-06 | Auth decisions Q-09, Q-11, Q-13 resolved (recommendations in DECISIONS_PENDING); Q-13 auto-lock must not discard an unsaved bill                                                                                                | Owner, then M2                   |
| P-07 | Workstation security Q-12 (Windows account, disk encryption, backups) and backup/restore OPS-01/02                                                                                                                              | Owner + M4                       |
| P-08 | Payment/discount/tax/return policies D-02, D-08, D-10                                                                                                                                                                           | Owner                            |

Other open, non-blocking items:

- **R-04:** locking the screen discards the in-memory checkout bill. It is harmless in M1 (bills are not saved) but must be designed for M2 together with Q-13.
- **R-05:** `stock_balances` is maintained only through the movement trigger, but nothing stops a direct `UPDATE` from outside the app. Recommendation: run the ledger reconciliation automatically at startup and before end-of-day in M2, and alert on any difference.
- **R-06:** the database file is not encrypted (Q-12).
- **R-07** (2D GS1 scans) and **R-08** (PC clock) are production blockers P-03 and P-05 above.
