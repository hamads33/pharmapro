# Implementation status

**Milestone: M1 — local product catalog, pharmacy inventory and purchasing.** Built on the M0 scaffold without redesigning it. **Work stops here; M2 (sales, payment, receipts) has not been started.**

Last updated: 2026-10-20, after the **M1 release-readiness review** (Linux container; no Windows hardware available).

## Release-readiness assessment (M1 review)

| Question                                                                                     | Result      | Evidence                                                                                                                                              |
| -------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1 database invariants (pack conversion, ledger, idempotency, authorization, crash recovery) | **PASS**    | [`docs/M1_RELEASE_REVIEW.md`](docs/M1_RELEASE_REVIEW.md) §1; `apps/desktop/electron/main/review/*.review.test.ts`, `db/schema.test.ts`, `ipc.test.ts` |
| Realistic catalog performance and reconciliation (6,000 products, 15,000 batches)            | **PASS**    | §2: scan p95 0.7 ms (service) / 22 ms (in app), name search p95 9.2 ms, all management screens < 500 ms, 0 ledger mismatches                          |
| Approved cashier-first UI preserved                                                          | **PASS**    | §3; `apps/desktop/tests/e2e/review-ui.spec.ts` (4 sizes)                                                                                              |
| M1 functionality overall (this environment)                                                  | **PASS**    | All gates below green; 3 minor defects fixed during the review (R-01…R-03)                                                                            |
| M1 go-live on the pharmacy PC                                                                | **BLOCKED** | Windows checks W-01…W-20 in [`docs/WINDOWS_VERIFICATION.md`](docs/WINDOWS_VERIFICATION.md) not run                                                    |
| Real billing / receipt printing                                                              | **BLOCKED** | M2 not built; production blockers P-01…P-08 (below)                                                                                                   |

## How to run

```bash
pnpm install
pnpm dev:desktop        # Electron app (Linux as root: see README for --no-sandbox)
pnpm dev:api            # http://127.0.0.1:4000/health
pnpm dev:web            # http://localhost:5174
```

On first launch the desktop asks you to create the administrator account. All commands (checks, PostgreSQL, E2E, screenshots) are in [`README.md`](README.md).

## Implemented in M1

| Area                           | What actually works                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Offline sign-in and roles      | First-run administrator setup; sign-in/lock; scrypt-hashed passwords; 5-failure 60 s lockout; admin and cashier roles; admins add users, deactivate/activate (never the last admin or themselves), reset passwords; everyone can change their own password. The session exists only in the main process                                                                                                                                                                                                                                                                                                                                           |
| Authorized IPC                 | 30 contract methods with zod input **and** output validation in main, access levels `public` / `signed_in` / `admin`, plain-language error envelopes with field errors. **Every catalog, stock, purchase and user write is admin-only**, enforced in main regardless of the UI                                                                                                                                                                                                                                                                                                                                                                    |
| SQLite schema (migration 0002) | Users, append-only audit log, products, units, barcodes, price history, suppliers, purchases + items, opening stock entries, adjustments, batches, append-only stock movements and a trigger-maintained balance projection. Database-level enforcement of integer money/quantities, one base unit, barcode → unit of the same product, one expiry per batch number, non-negative stock, correct running balances and immutability (see ARCHITECTURE.md)                                                                                                                                                                                           |
| Products                       | Searchable compact list (name, generic, SKU or barcode) with Active / No barcode / Disabled filters. Side-sheet editor: brand, strength, dosage form, generic, manufacturer, SKU; base unit + pack sizes with integer "contains" and **independent prices** (proportional price offered as a clickable suggestion only, Q-03); default selling unit; scan-to-add barcodes per pack size with live duplicate check and GTIN check-digit warning; low-stock threshold in any unit; active flag. Pack sizes lock once stock exists in them; base unit cannot be replaced. Ctrl+S, "Save & add another" (keeps the unit layout), discard confirmation |
| Suppliers                      | List, search, add/edit, active flag, purchase count and last invoice date                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Purchases                      | Posted list and detail sheet. Entry form: supplier (with inline "New supplier"), invoice no./date, notes; **scan or type to add a line** (barcode selects the pack unit); qty, batch, expiry as MM/YYYY with live feedback, unit cost; live base-unit and line totals; confirmation summary; transactional, idempotent posting; duplicate invoice per supplier refused; expired batches refused; batch/expiry conflicts refused. Unposted draft kept in memory while switching screens                                                                                                                                                            |
| Inventory                      | By product (sellable vs expired, batches, next expiry, low-stock status), by batch (In stock / Expiring ≤ 90 d / Expired / All, status chips), stock history (immutable movements with user, reason, unit and base quantities, running balance). Opening stock entry (expired stock only with acknowledgement). Audited adjustments with reason codes tied to direction, mandatory note, before→after preview, never below zero. Stock ledger reconciliation check in Settings › Diagnostics                                                                                                                                                      |
| Checkout (still read-only)     | M0 fictional catalog **removed**. Search and scan query the real SQLite catalog over IPC: exact barcode → product **and** unit (Q-02); name/generic search uses the default unit; unknown barcodes never guess; disabled products/unsold pack barcodes explained; eligible stock excludes expired batches. The bill is in memory only, stock is untouched, **Complete sale stays disabled**                                                                                                                                                                                                                                                       |
| Activity log                   | Settings › Activity log (admin): sign-ins/failures/lockouts, users, products and prices, suppliers, purchases, opening stock, adjustments                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Domain additions               | Expiry parsing (MM/YYYY → month end), Pakistan "today", FEFO allocation, stock description in pack terms, proportional price suggestion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Unchanged from M0 and still working: app shell, status bar, honest device/sync states, shortcuts, scanner input test, API `/health` and PostgreSQL migrations, owner dashboard shell.

## Stubbed or intentionally not built (M1 scope)

- **Sales:** no sale finalization, payment collection, receipt numbering, receipt printing, returns or sales history (M2). The checkout bill is not saved and does not change stock.
- **FEFO at sale time:** the allocation function exists and is tested against real batches. It is not applied to anything yet because no sales exist.
- **Cloud sync:** no outbox and no sync (M3). Dashboard still shows "never synced".
- **Hardware:** scanner and printer remain interfaces / "not verified" / "not set up".
- **Not in M1:** cost valuation/margins, purchase returns, catalog import, auto-lock, pharmacy profile and receipt settings (see DECISIONS_PENDING Q-13 … Q-18).

## Tested

Final run on this branch:

| Command                                                               | Result                                                                                                                                                                       |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                   | Pass                                                                                                                                                                         |
| `pnpm lint`                                                           | Pass (0 problems)                                                                                                                                                            |
| `pnpm typecheck`                                                      | Pass (all packages + root)                                                                                                                                                   |
| `pnpm test` with `TEST_DATABASE_URL`                                  | **150 passed**, 1 skipped (opt-in benchmark): domain 33, contracts 11, desktop 83 (incl. 8 review tests), API 13 (3 against real PostgreSQL 16), dashboard 3, architecture 7 |
| `pnpm build`                                                          | Pass                                                                                                                                                                         |
| Desktop E2E (`xvfb-run -a pnpm --filter @pharmapro/desktop test:e2e`) | **14 passed** (10 M1 workflow + 4 UI-preservation review); 6 opt-in tests skipped (5 screenshots, 1 large-catalog latency, which passed separately)                          |
| Dashboard E2E                                                         | **2 passed**                                                                                                                                                                 |
| Screenshots                                                           | Desktop at 1024×640, 1366×768, 1366×705, 1600×900, 1920×1080 (16 screens each at the four required sizes)                                                                    |
| Dev mode                                                              | `electron-vite dev`: setup, sign-in and Products page loaded with HMR and no console/CSP errors                                                                              |

What the desktop tests cover, specifically:

- **Migrations:** fresh, repeat, rollback, newer-DB refusal, checksum, pre-upgrade snapshot to v2.
- **Real catalog search:** ranking, generic name, LIKE wildcard escaping.
- **Barcode-unit lookup:** barcode → product + unit; unknown; disabled product; unsold unit.
- **Stock conversions:** box/strip/tablet → base units in purchases, adjustments and display.
- **Batch selection:** FEFO over real batches, skipping expired and empty ones.
- **Purchase posting:** atomic purchase + batches + movements + audit; idempotent replay; conflicting replay; duplicate invoice; expiry conflict; expired batch.
- **Adjustment auditing:** reason/note required, before→after in the audit log, negative stock refused with nothing written.
- **Failure rollback:** an invalid line, and a forced mid-transaction database failure, both leave every table empty.
- **Authorization:** full method × role matrix; deactivated user; hand-crafted IPC from a cashier session in the real app.

## Unverified

- **Windows** (app data path, `node:sqlite` in Windows Electron, native title bar, DPI scaling, single-instance): **NOT VERIFIED**.
- **Barcode scanner:** scans were simulated as typed text + Enter. 2D/GS1 DataMatrix input (which contains group separators) is not parsed. **NOT VERIFIED.**
- **Performance** with a realistic catalog (thousands of products) on the target PC: not measured (D-07).
- **Usability with pharmacy staff:** not tested.
- **Password-hash cost on the target PC** (116 ms measured on this container): not measured.

## Review tests (added by the M1 release review)

| Test                                                                        | Command                                                                                             | Result                              |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Randomized ledger reconciliation, 3 seeds × 600 ops                         | part of `pnpm test`                                                                                 | PASS, 0 discrepancies               |
| Crash recovery with SIGKILLed child process (mid-transaction, after commit) | part of `pnpm test`                                                                                 | PASS                                |
| Hostile search input, write attribution, overflow handling                  | part of `pnpm test`                                                                                 | PASS (overflow was a defect, fixed) |
| Catalog benchmark, 6,000 products                                           | `PERF=1 pnpm --filter @pharmapro/desktop exec vitest run electron/main/review/catalog-perf`         | PASS (numbers in the review)        |
| Real-app latency on that catalog                                            | `REVIEW_LARGE_DB=<dir> xvfb-run -a pnpm --filter @pharmapro/desktop exec playwright test review-ui` | PASS: scan → line p95 22 ms         |
| UI preservation at 1024/1366/1600/1920                                      | part of desktop E2E                                                                                 | PASS                                |

## Blocked

- **Nothing blocks M1 functionality in this environment.**
- **M1 go-live is blocked on Windows verification** (W-01…W-20: runtime, `node:sqlite` on Windows, durability including power loss, scaling, scanner).
- **Production blockers before real billing and receipt printing** (details in `docs/M1_RELEASE_REVIEW.md` §4):
  - **P-01:** M2 not built.
  - **P-02:** Windows verification.
  - **P-03:** 2D GS1 DataMatrix scans cannot be matched (D-04, R-07).
  - **P-04:** printer decision and tests (D-05).
  - **P-05:** expiry trusts the PC clock (R-08).
  - **P-06:** auth decisions Q-09/Q-11/Q-13.
  - **P-07:** workstation security and backup (Q-12, OPS-01/02).
  - **P-08:** payment/tax/discount/return policies (D-02/D-08/D-10).
- Recommended resolutions for Q-06 and Q-09…Q-13 are in `docs/DECISIONS_PENDING.md`. **None was applied**; all are designed to be non-breaking.

## Next milestone

**M2 — offline sales and hardware** (not started): sale finalization in one SQLite transaction (sale + lines + payment + FEFO batch movements + receipt print job), cash payment and change, receipt numbering, thermal printing after commit, reprint, sales history and returns, verified on Windows with real scanner/printer.

**Exact next step:** (1) run `docs/WINDOWS_VERIFICATION.md` §A–C on the actual checkout PC, entering a few real products and a real supplier invoice; (2) the owner approves or amends the recommendations for Q-06 and Q-09…Q-13 and decides D-04 (2D barcodes) and D-05 (printer). M2 starts only after that.
