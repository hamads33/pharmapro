> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M2B-2 release review: returns and refunds

Date: 2026-10-21. Scope: **M2B-2 only**, returns and cash refunds against completed sales for the single-pharmacy offline Windows POS.

**Environment:** a Linux container (Electron 38 under Xvfb). There was **no Windows PC, no XP-T80Q and no scanner**. Return receipts were printed only to the **simulated** printer.

## Verdict

| Question                                                                                                                            | Result                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Returns engine (atomic, idempotent, quantity limits, original prices and batches, quarantine, authorisation, audit, reconciliation) | **PASS**                                                                                  |
| Returns screen at the four approved sizes                                                                                           | **PASS** (E2E + screenshots, no horizontal scroll)                                        |
| M0 / M1 / M2A / M2B-1 regression, performance                                                                                       | **PASS**                                                                                  |
| Return receipt on the physical XP-T80Q; interrupted return on Windows                                                               | **NOT VERIFIED** (W-48…W-50)                                                              |
| Returns at go-live                                                                                                                  | **BLOCKED** until the owner decides Q-36, Q-37, Q-42, Q-44, Q-46, Q-47 and W-48…W-50 pass |

**Policy stance.** No return entitlement, deadline, resale rule, restocking fee, cancellation rule, tax reversal or approval limit was invented. Where policy is missing, the app takes the strictest safe default or blocks the operation (DECISIONS_PENDING Q-36…Q-48):

- every return needs an administrator;
- returned medicine is never put back on sale automatically, and release to sale is **off** until the owner approves it;
- refunds of discounted or taxed sales are **blocked** (none exist yet);
- no deadline is enforced, but the sale's age is shown;
- no fees; cash only; a return cannot be cancelled.

Not built, as instructed: M3 cloud sync (return events are queued in the outbox and never sent), new payment methods, SaaS, multi-branch, loyalty, unrelated redesigns.

## Proposed return permissions (owner to confirm, Q-36)

| Action                                                                 | Cashier                                                                                                                             | Administrator                                                                                      |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Find a receipt, prepare a return, see returnable quantities            | Yes                                                                                                                                 | Yes                                                                                                |
| Save a return / pay a refund                                           | Only with an administrator's username + password typed at the counter (audited as authoriser; wrong passwords count toward lockout) | Yes (confirms personally)                                                                          |
| Goods-only return (no refund)                                          | Same as above                                                                                                                       | Yes                                                                                                |
| View saved returns and returned stock; print / reprint return receipts | Yes                                                                                                                                 | Yes                                                                                                |
| Dispose of returned stock / set aside for supplier                     | No                                                                                                                                  | Yes, with a note                                                                                   |
| Release returned stock to sellable stock                               | No                                                                                                                                  | Only when the owner policy is on, the lot is eligible and all four inspection checks are confirmed |
| Switch the release policy on or off                                    | No                                                                                                                                  | Yes, confirming owner approval (audited)                                                           |

## 1. Requirements → implementation → evidence

| #   | Requirement                                                                                                        | Implementation                                                                                                                                                                  | Evidence                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Full and partial returns against an original completed sale                                                        | `getSaleForReturn` / `completeReturn`; whole selling units of each line                                                                                                         | `returns.test.ts` (full box line, partial strips, several returns); E2E                                                                            |
| 2   | Original snapshots, prices, quantities, batch allocations                                                          | `return_items` copies the `sale_items` snapshot; refund uses `unit_price_paisa` of the sale line; batches come from `sale_allocations`                                          | Test doubles all catalog prices before the return: refund unchanged                                                                                |
| 3   | Never edit historical sales; separate immutable records                                                            | New tables; no-update/no-delete triggers on every return table; sale rows compared byte-for-byte before/after                                                                   | Raw-SQL attack test (11 statements refused); sale row equality test                                                                                |
| 4   | Remaining quantity across all returns never exceeded                                                               | Service check + triggers `return_items_within_sold`, `return_allocations_within_sold`                                                                                           | Prior-partial-return test; concurrent different returns; raw-SQL over-return refused; reconciliation                                               |
| 5   | Integer paisa cash refunds; rounding inherited                                                                     | `multiplyPaisa`; M2A sales have no rounding, discount or tax. Discount/tax sales `BLOCKED` (Q-38)                                                                               | Mixed-unit refund test; expected-refund mismatch → `CONFLICT`; Q-38 block test                                                                     |
| 6   | Atomic header, items, refund, inventory records, audit, print job, outbox                                          | One transaction in `ReturnsService.complete`                                                                                                                                    | Row-count test across 14 tables; forced failure on the last insert rolls back everything incl. the return counter; SIGKILL mid/before/after COMMIT |
| 7   | Stable id + idempotency; no duplicates on clicks, retries, crashes, concurrency                                    | Client `returnId`; payload hash (no password); replay inside the transaction                                                                                                    | Replay, conflicting replay, 4 concurrent identical, two OS processes, kill-after-commit retry                                                      |
| 8   | Multi-batch provenance, deterministic partial attribution                                                          | `allocateReturn()` in sale (FEFO) order, continuing after earlier returns; `return_allocations`                                                                                 | Two-batch sale returned in parts: EARLY 10 → EARLY 5 + LATE 5                                                                                      |
| 9   | Never auto-restore to sellable stock; quarantine; authorised inspection + disposition to release                   | `quarantine_lots` outside `stock_balances`; admin `recordDisposition`; release needs policy, eligibility, 4 checks; `return_release` movement                                   | Balance unchanged after return; release blocked by policy; inspected release adds stock once                                                       |
| 10  | Expired/damaged/opened/ineligible never sellable; sealed not presumed resellable                                   | Release refused for any condition except sealed+intact, expired batch, disabled product, serialized; policy off by default                                                      | Condition loop test (opened, damaged, expired, not inspected); batch expired after return test                                                     |
| 11  | GS1 serial traceability; no duplicate serial return; never silently resellable                                     | Exact packs required; `return_item_codes.sale_item_code_id` UNIQUE; sold serial stays sold; serialized lots never released (trigger)                                            | GS1 test: duplicate refused, checkout still says "serial sold", release refused                                                                    |
| 12  | Inventory-only vs cash refund distinguishable; unusual combos authorised and documented                            | `returns.kind` (`refund` / `inventory_only`), CHECK refund = 0, no `refunds` row; admin authorisation for all; Q-42                                                             | Inventory-only test; audit action `return.inventory_only`                                                                                          |
| 13  | Reuse print-job infrastructure without new financial transactions                                                  | `print_jobs` rebuilt with `return_id`, kinds `return_receipt` / `return_reprint`; `returnReceiptHtml()`                                                                         | Print, reprint (copy 2, own numbering), print failure → return intact; sale and refund counts unchanged                                            |
| —   | Audit with user, time, original sale and reason                                                                    | `return.refund` / `return.inventory_only` (recorder) + `return.authorize` (authoriser); `quarantine.*`; `returns.policy`; `auth.authorization_failed`; `return_receipt.reprint` | Audit assertions in authorisation, policy and disposition tests; password never stored                                                             |
| —   | UI flow: find receipt → quantity → original amount → reason → disposition → authorised confirmation → save → print | `features/returns/*` (New return, Saved returns, Returned stock); one confirmation dialog with the exact cash amount                                                            | E2E `m2b2-returns.spec.ts` (6 tests); screenshots                                                                                                  |
| —   | Pending outbox kept, not transmitted                                                                               | `return.completed` events with `sent_at` NULL                                                                                                                                   | Outbox assertion in the main return test                                                                                                           |

### Defects found and fixed during M2B-2

| Defect                                                                                                                                           | Found by                 | Fix                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Rebuilding `stock_movements` / `print_jobs` (referenced by other tables) failed with deferred FKs and with `legacy_alter_table`                  | Upgrade test             | Runner directive `-- migrate:foreign-keys-off` with `foreign_key_check` before COMMIT (tested: rebuild keeps ids; lossy rebuild rolls back) |
| Sale detail, sale list print status and reprint copy numbers would have treated a return receipt (also copy 1 of the sale) as the sale's receipt | Code review while wiring | All sale-receipt queries scoped with `return_id IS NULL`; copy numbers per document                                                         |
| Batch list in the return lookup had no defined order                                                                                             | Unit test                | Ordered by expiry, batch no., id                                                                                                            |
| At 1024×640 the refund total and "Review return" were below the fold                                                                             | Screenshot review        | Refund panel pinned at the bottom of the side column                                                                                        |
| Release blocker pointed to a Settings page that does not exist                                                                                   | Screenshot review        | Points to Returns › Returned stock                                                                                                          |
| M1 E2E asserted schema v4                                                                                                                        | Regression run           | Now v5                                                                                                                                      |

## 2. Test results (final run on this branch)

| Command                                            | Result                                                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass                                                                                                                      |
| `pnpm test` with `TEST_DATABASE_URL`               | **263 passed**, 1 skipped: domain 58, contracts 11, desktop 171, API 13 (real PostgreSQL 16), dashboard 3, architecture 7 |
| `pnpm build`                                       | Pass                                                                                                                      |
| Desktop E2E                                        | **38 passed** (incl. 6 M2B-2 returns), 18 opt-in skipped                                                                  |
| Dashboard E2E                                      | **2 passed**                                                                                                              |
| M2B-2 screenshots                                  | `docs/screenshots/m2b2-desktop/` — 11 states × 1024×640, 1366×768, 1600×900, 1920×1080                                    |

New tests: `services/returns.test.ts` (23), `domain/returns.test.ts` (2), return receipt tests in `receipt.test.ts`, `db/upgrade-v5.test.ts`, 2 migration-runner tests, 4 return crash/two-process tests in `review/sale-crash.review.test.ts`, `tests/e2e/m2b2-returns.spec.ts` (6), `screenshots-m2b2.spec.ts` (4 sizes).

## 3. Performance

`PERF=1` benchmark (6,000 products, 1,000 sales) after migration v5: completeSale (5 lines) p50 3.9 ms / p95 11.7 ms (M2B-1: 11.4 ms); barcode scan p95 0.7 ms. Returns were **not** benchmarked at catalog scale; they are a few dozen indexed inserts per return.

## 4. Cashier-first UI

- Checkout, payment, receipts and printing screens are unchanged; M1/M2A/M2B-1 UI-preservation and E2E suites pass.
- The Returns page replaces the old placeholder with one compact screen per task. There is no wizard and a single confirmation before money is paid.
- Sold, already-returned and can-return quantities are separate columns; returned lines get a chip. Returned stock shows "Not for resale" / "Needs inspection". Saved returns show "Cash refund Rs …" or "No refund".

## 5. Unverified and blocked

- **Unverified:** return receipt on the XP-T80Q (W-48); interrupted return on Windows (W-49, test PC only); returned stock out of sale on the real PC (W-50); usability with pharmacy staff.
- **Blocked for go-live returns:** owner decisions Q-36, Q-37, Q-42, Q-44, Q-46, Q-47. Reselling returned medicine stays off unless Q-39/Q-40 are approved. Refunds of discounted/taxed sales stay blocked until Q-38.
- Printing and real billing remain blocked as described in the M2B-1 and M2A reviews.
- **M3 was not started.**
