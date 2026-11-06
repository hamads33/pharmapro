> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M2A release review — offline checkout and sales engine

> **Update (M2B-1, 2026-10-21):** receipt printing for the confirmed Xprinter XP-T80Q is now built through the Windows driver (simulated tests pass; physical printing NOT VERIFIED). P-04 is re-assessed in [`M2B1_RELEASE_REVIEW.md`](M2B1_RELEASE_REVIEW.md). Statements below about "no printer adapter" describe M2A.

Date: 2026-10-21. Scope: M2A only (genuine offline cash sales). Environment: Linux container, Electron 38 under Xvfb, Node 22, SQLite 3.50 (`node:sqlite`). **No Windows PC, scanner or printer was available.**

**Verdict**

| Question                              | Result      |
| ------------------------------------- | ----------- |
| M2A functionality in this environment | **PASS**    |
| Approved cashier-first UI preserved   | **PASS**    |
| M0/M1 regression                      | **PASS**    |
| Real billing on the pharmacy PC       | **BLOCKED** |
| Receipt printing                      | **BLOCKED** |

- **Real billing is blocked** by the Windows/hardware checks (§6) and by the owner decisions marked "blocks billing" in [`DECISIONS_PENDING.md`](DECISIONS_PENDING.md) (Q-19 to Q-26).
- **Receipt printing is not built.** That is M2B, decision D-05.

Not built in M2A, by instruction: physical printing, refunds/returns, cloud sync, SaaS, multi-branch, tax or discount calculation.

## 1. Requirements → implementation → evidence

| #   | M2A requirement                                                                                                             | Implementation                                                                                                                                                                      | Evidence (all passing)                                                                                                                                               |
| --- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Replace disabled checkout completion with a genuine SQLite sale                                                             | `completeSale` IPC → `services/sales.ts`; payment panel F4 → cash → Enter                                                                                                           | `services/sales.test.ts`; E2E `m2a-sales.spec.ts` "scan, review, F4, cash, Enter…"                                                                                   |
| 2   | Cash payment, exact integer-paisa maths, tendered and change                                                                | Integer paisa end to end; DB `CHECK change = tendered − total ≥ 0`; `payments` row                                                                                                  | "payment accuracy" tests (exact cash, short cash refused, change 750 paisa); E2E change Rs 70.00                                                                     |
| 3   | One atomic transaction: header, line snapshots, payment, allocation, movements, balances, pending receipt job, outbox event | `SalesService.complete` inside `BEGIN IMMEDIATE`; balance via movement trigger                                                                                                      | Row-count test of all 9 tables; SIGKILL between movements / before COMMIT / after COMMIT (`review/sale-crash.review.test.ts`)                                        |
| 4   | FEFO from eligible batches; block expired/insufficient; multi-batch                                                         | `allocateFefo` over live balances; pinned 2D batches first; no double counting across lines                                                                                         | FEFO, cross-batch (3 batches), two lines same product, expired-only refusal with message, insufficient refusal with zero writes; ledger fuzz with sales (3 seeds)    |
| 5   | Persistent unique sale ids; repeats, double clicks, crashes and retries never duplicate                                     | Client `saleId` = `sales.id`; payload hash; replay returns original, tampered replay = CONFLICT                                                                                     | Replay test; 8 simultaneous calls → 1 sale; **two OS processes** same id → 1 sale; double click in the real app → 1 sale; crash-then-retry → 1 sale                  |
| 6   | Persistent history, detail, offline invoice numbering                                                                       | Gapless per-installation receipt counter in the same transaction; Sales history page + detail sheet                                                                                 | Gapless test across refused sales; history filters; E2E history row + detail with batches                                                                            |
| 7   | Keep bills across lock; never silently finalize, discard or transfer                                                        | Per-user `sale_drafts`; flushed before Lock (lock refused if unsaved); restored at sign-in/restart; others see a notice only; owner check on save/complete; clear = confirm + audit | `services/drafts.test.ts` (4); crash-then-restore test; E2E lock → other cashier → restore; E2E app restart restore                                                  |
| 8   | Cashiers complete sales; price overrides and adjustments restricted                                                         | `completeSale` is `signed_in`; no override/discount method exists; catalog price enforced (CONFLICT on mismatch)                                                                    | Cashier sale test with attribution of sale, movement, payment and audit; `ipc.test.ts` admin-only matrix still passes                                                |
| 9   | 1D + GS1 DataMatrix adapter tested separately; never guess; refuse conflicting batch data                                   | `packages/domain/src/scan.ts` (pure); catalog checks GTIN, batch received, same expiry, not expired, serial unsold                                                                  | `scan.test.ts` (14); GS1 service tests (4); E2E Ctrl+] separator, pinned batch, conflicting expiry, serial sold once                                                 |
| 10  | Clock integrity: unexplained rollback blocks expiry-sensitive sales; document limits                                        | `services/clock.ts` high-water mark; > 10 min behind → `BLOCKED`; admin `confirmClock` (audited)                                                                                    | Clock test (within tolerance OK, rollback blocked, cashier cannot confirm, admin can, sale then dated correctly); E2E clock pause + confirm. Limits: ARCHITECTURE.md |
| 11  | Receipt print job schema and adapter interfaces only                                                                        | `print_jobs` (pending, frozen JSON); `ReceiptPrinter` + `PrintQueue` interfaces; UI says "Receipt not printed — no printer set up"                                                  | Print-job payload test; immutability test (payload frozen, status mutable)                                                                                           |
| 12  | Sync inactive; durable outbox for M3                                                                                        | `outbox_events` written in the sale transaction; `getSyncStatus` reports the real pending count, state `not_configured`                                                             | Outbox payload test; pending count equals sales in fuzz and E2E                                                                                                      |

Database-level protections added by migration `0003_sales.sql` were attacked directly with raw SQL (`sales.test.ts` "immutability"):

- UPDATE or DELETE on sales, lines, allocations and payments is refused.
- Edits to print-job and outbox payloads are refused.
- Moving the receipt counter backwards is refused.
- A positive "sale" movement is refused.

`db/upgrade-v3.test.ts` upgrades a real v2 database with stock history. It verifies that:

- every movement and balance is byte-identical afterwards;
- `integrity_check` and `foreign_key_check` are clean;
- triggers are active again;
- the next sale continues the movement id sequence.

**Defects found and fixed while building M2A:**

| Defect                                                                                                                                                                          | Fix                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Migration 0003 failed if a clock high-water value already existed (found by the upgrade test)                                                                                   | Upsert keeps the later value                                                   |
| F4 pressed immediately after a scan could be ignored, because it read the bill from the previous render (found by E2E)                                                          | F4 reads the live bill                                                         |
| At 1024×640 three things were hidden: the price-change error and the change amount (scrolled out of view), and the pinned-batch expiry (truncated) (found in screenshot review) | Change pinned above the button; error scrolled into view; batch on its own row |

## 2. Test results (final run on this branch)

| Command                                              | Result                                                                                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check` / `pnpm lint` / `pnpm typecheck` | Pass / Pass (0 problems) / Pass                                                                                                                             |
| `TEST_DATABASE_URL=… pnpm test`                      | **201 passed**, 1 skipped (opt-in benchmark): domain 47, contracts 11, desktop 120, API 13 (incl. real PostgreSQL 16), dashboard 3, architecture 7          |
| `pnpm build`                                         | Pass                                                                                                                                                        |
| Desktop E2E                                          | **22 passed** (10 M1 workflow, 4 UI preservation, 8 M2A sales); 10 opt-in skipped (screenshots ×9, large-catalog latency ×1)                                |
| Dashboard E2E                                        | **2 passed**                                                                                                                                                |
| `PERF=1 … catalog-perf`                              | Pass (numbers in §3)                                                                                                                                        |
| `SCREENSHOTS=1` desktop                              | 9 passed: M2A set (10 states × 1024×640, 1366×768, 1600×900, 1920×1080) in `docs/screenshots/m2a-desktop/`; M1 set refreshed in `docs/screenshots/desktop/` |

New desktop tests in M2A:

| Test file                           | Tests                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `services/sales.test.ts`            | 23                                                                                                                 |
| `services/drafts.test.ts`           | 4                                                                                                                  |
| `db/upgrade-v3.test.ts`             | 1                                                                                                                  |
| `review/sale-crash.review.test.ts`  | 6: kill mid-sale, before commit, after commit; draft survives a kill; 2 two-process races                          |
| `features/checkout/cart.test.ts`    | 3 more                                                                                                             |
| `review/ledger-fuzz.review.test.ts` | now includes cash sales (at least 30 completed per seed, asserted), sale-level reconciliation and the outbox count |

## 3. Performance (6,000-product catalog, file database, `synchronous=FULL`)

| Operation                               | n     | p50 ms | p95 ms | max ms |
| --------------------------------------- | ----- | ------ | ------ | ------ |
| write: completeSale (5 lines)           | 1,000 | 3.1    | 9.5    | 40.7   |
| write: completeSale replay (idempotent) | 50    | 0.3    | 0.5    | 1.4    |
| checkout: barcode scan                  | 300   | 0.5    | 0.7    | 1.8    |
| checkout: name search                   | 300   | 4.6    | 10.5   | 25     |
| sales: history (200)                    | 10    | 1.5    | 4.4    | 4.4    |
| sales: open detail                      | 10    | 0.4    | 0.8    | 0.8    |
| diagnostics: ledger reconciliation      | 1     | 67.8   | —      | 67.8   |

All M1 budgets still met. New budget: `completeSale` p95 < 150 ms. The real checkout PC must repeat this (W-36).

## 4. Cashier-first UI

The approved layout, key map and sizes are unchanged. The 4-size UI-preservation E2E passes.

- **Cashier flow:** scan → review → **F4** (cash field focused) → type cash → **Enter**. A "Sale saved" panel then shows:
  - the receipt number;
  - the change to give, in large type;
  - "Receipt not printed — no printer set up";
  - "Queued for cloud sync (not set up yet)".

  The search box is focused at once, so the next scan starts the next bill. Esc dismisses the panel.

- **Failures are recoverable:**
  - Refused lines are marked on the bill.
  - A changed price offers **Update prices**.
  - A lost answer tells the cashier to press Complete sale again (safe by idempotency).
  - Nothing waits on the network: checkout makes no network calls at all.
- **Scanner / bill behaviour:**
  - The violet "Sales not enabled" preview strip is gone.
  - A slim notice strip appears only when needed: sales paused, bill restored, or another user's parked bill.
  - 2D packs show a batch chip; their quantity follows the scans.
- **Screens checked:** all M2A states at 1024×640, 1366×768, 1600×900 and 1920×1080 (screenshot test asserts no horizontal scroll and footer in view). Three layout defects found at 1024×640 were fixed (§1).

## 5. Status of the M1 production blockers

| #    | Blocker (from `M1_RELEASE_REVIEW.md` §4)           | Status after M2A                                                                                      |
| ---- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| P-01 | Sales not built                                    | **Resolved for cash sales** (this review). Printing, reprint and returns remain M2B                   |
| P-02 | Windows verification                               | **Open.** Extended with W-32…W-38 for sales                                                           |
| P-03 | 2D GS1 DataMatrix not matched                      | **Resolved in software**; **open on hardware** (W-19, W-35; Q-26)                                     |
| P-04 | Printer decision and tests                         | **Open** (D-05, M2B)                                                                                  |
| P-05 | Expiry trusts the PC clock                         | **Mitigated** by the rollback guard; Windows time sync still required (W-13, W-33). Limits documented |
| P-06 | Auth decisions Q-09, Q-11, Q-13; bill lost on lock | **Bill-on-lock resolved** (R-04). Q-09/Q-11/Q-13 still need owner sign-off                            |
| P-07 | Workstation security and backup                    | **Open** (Q-12, OPS-01/02, M4)                                                                        |
| P-08 | Payment/tax/discount/return policies               | **Open** (D-02, D-08, D-10) plus M2A items Q-19 receipt format, Q-20 rounding, Q-24/Q-25 pricing      |

## 6. Remaining Windows / hardware blockers before real billing

Run on the actual checkout PC ([`WINDOWS_VERIFICATION.md`](WINDOWS_VERIFICATION.md)):

- **Runtime and data (W-01 to W-09):** these include **W-07 power loss** and **W-08, the M1 → M2A upgrade with real data**.
- **Clock:** W-13 time sync, and **W-33** clock rollback.
- **Scanner (W-14 to W-20):** together with **W-35, scanning real serialized packs with the purchased 2D scanner** and recording its GS1 setting.
- **Sales on Windows (W-32, W-34, W-36 to W-38):** killed or powered-off sales, bills across lock/sleep/restart, speed, receipt-number continuity, antivirus.
- **Printer (W-21 to W-25):** needed for printing (M2B), not for recording sales.

**Stopped after M2A.** M2B (printing, reprint, returns) and M3 (sync) have not been started.
