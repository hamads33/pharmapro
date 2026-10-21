# Implementation status

**Milestone: M2A — the real offline checkout and sales engine.** Built on M0/M1 without redesigning them. **Work stops here: M2B (receipt printing, reprint, returns) and M3 (cloud sync) have not been started.**

Last updated: 2026-10-21 (Linux container; no Windows PC, scanner or printer available). Full evidence: [`docs/M2A_RELEASE_REVIEW.md`](docs/M2A_RELEASE_REVIEW.md).

## Release-readiness assessment

| Question                                                                                         | Result      | Evidence                                                                                                         |
| ------------------------------------------------------------------------------------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------- |
| M2A sales engine (atomicity, FEFO, idempotency, crash recovery, drafts, clock guard, GS1, roles) | **PASS**    | M2A review §1–2; `services/sales.test.ts`, `drafts.test.ts`, `review/sale-crash.review.test.ts`, E2E `m2a-sales` |
| Performance with a realistic catalog (6,000 products, 1,000 sales)                               | **PASS**    | Sale p95 9.5 ms; scan p95 0.7 ms (M2A review §3)                                                                 |
| Approved cashier-first UI preserved (1024/1366/1600/1920)                                        | **PASS**    | `review-ui.spec.ts`; `docs/screenshots/m2a-desktop/`                                                             |
| M0/M1 regression                                                                                 | **PASS**    | All suites below green                                                                                           |
| Real billing on the pharmacy PC                                                                  | **BLOCKED** | Windows/hardware checks (W-01…W-20, W-32…W-38) and owner decisions Q-19…Q-26                                     |
| Receipt printing                                                                                 | **BLOCKED** | Not built (M2B, D-05)                                                                                            |

## How to run

```bash
pnpm install
pnpm dev:desktop        # Electron app (Linux as root: see README for --no-sandbox)
pnpm dev:api            # http://127.0.0.1:4000/health
pnpm dev:web            # http://localhost:5174
```

On first launch the desktop asks you to create the administrator account. To try a sale:

1. Add a product with a price, and record opening stock (or a purchase).
2. At Checkout scan or search the product, press **F4**, type the cash received and press **Enter**.

All commands (checks, PostgreSQL, E2E, screenshots, benchmark) are in [`README.md`](README.md).

## Implemented in M2A

| Area                     | What actually works                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cash sale                | **F4** opens payment with the cash field focused. Quick amounts, live change / short-by. **Enter** completes the sale. One SQLite transaction writes everything: header, immutable line snapshots, FEFO or pinned batch allocations, negative stock movements (balances via trigger), cash payment, a `pending` receipt print job, a `sale.completed` outbox event, draft removal and an audit entry |
| Receipt number           | `XXXX-000001` style (installation prefix + gapless counter, assigned inside the transaction). Shown in large type with the change to give. Provisional format (Q-19)                                                                                                                                                                                                                                 |
| Safety                   | Prices re-checked against the catalog (a changed price is refused with both prices and an _Update prices_ action; never re-priced silently). Expected total must match. Insufficient or expired stock refused per line with the reason. Nothing is written by any refusal                                                                                                                            |
| Idempotency              | The bill's `saleId` exists from its first item; double clicks, retries, lost answers and crash-then-retry return the original sale (`alreadyCompleted`) and never deduct stock twice                                                                                                                                                                                                                 |
| Unfinished bills         | Saved per user as you scan; **Lock** saves first (and refuses to lock if it cannot). The bill is restored at sign-in, after a crash and after a restart, with prices refreshed. Another user sees only "X has an unfinished bill" and can neither open, change, clear nor complete it. **Clear bill** asks for confirmation and is audited                                                           |
| 2D GS1 DataMatrix        | Pure adapter for 1D codes and GS1 element strings (`]d2`/`]C1`/`]Q3`/`]e0`, FNC1 as ASCII 29, bracketed form). **Ctrl+]** in the scan box inserts the separator. The GTIN must match the catalog, the batch must have been received with the same expiry, the pack must not be expired, and a serial is sold once. A pack line is pinned to its batch and its quantity follows the scans             |
| Clock guard              | If the PC clock is > 10 min behind the latest recorded activity, sales pause with a red strip; an administrator confirms the clock with a note (audited). Limits are documented in ARCHITECTURE.md                                                                                                                                                                                                   |
| Sales history            | Real list (today / all, receipt search, count and cash total), detail sheet: lines, batches and expiry, serials, payment, print status. Reprint is disabled until M2B                                                                                                                                                                                                                                |
| Print and sync contracts | `print_jobs` table, `ReceiptPrinter` / `PrintQueue` interfaces; the UI states "Receipt not printed — no printer set up". `outbox_events` captured durably; Sync Center shows the real number of queued sales; sync stays "Not set up"                                                                                                                                                                |
| Roles                    | Cashiers and admins complete sales. There is no price-override or discount path for anyone. Stock adjustments and catalog writes remain admin-only                                                                                                                                                                                                                                                   |
| Schema                   | Migration `0003_sales.sql`: stock ledger rebuilt to accept `sale` movements (negative only). New tables: sales, lines, allocations, pack codes, payments, print jobs, outbox, sequences, drafts. Immutability triggers on all of them. Pre-upgrade snapshot taken automatically                                                                                                                      |

Unchanged and still working from M0/M1:

- offline sign-in and roles;
- products, suppliers, purchases, opening stock, adjustments;
- inventory views and the activity log;
- diagnostics, the API `/health` endpoint, and the dashboard shell.

## Not built (by instruction) or still stubbed

- **Physical receipt printing, reprint, cash drawer:** M2B. Each sale stores a pending print job.
- **Refunds / returns:** M2B. The Returns page is still a placeholder.
- **Cloud sync:** M3. Events are queued locally and never sent.
- **Not built at all:**
  - discounts, tax, card/wallet/credit payments (D-02, D-08, D-10);
  - cash rounding (Q-20);
  - idle auto-lock (Q-13; now safe to add, since locking keeps the bill);
  - reports;
  - SaaS / multi-branch.

## Tested

Final run on this branch:

| Command                                            | Result                                                                                                                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass, Pass (0 problems), Pass                                                                                                                      |
| `pnpm test` with `TEST_DATABASE_URL`               | **201 passed**, 1 skipped (opt-in benchmark): domain 47, contracts 11, desktop 120, API 13 (incl. real PostgreSQL 16), dashboard 3, architecture 7 |
| `pnpm build`                                       | Pass                                                                                                                                               |
| Desktop E2E (`xvfb-run -a pnpm test:e2e`)          | **22 passed**: 10 M1 workflow, 4 UI preservation at 4 sizes, 8 M2A sales. 10 opt-in skipped (screenshots, large-catalog latency)                   |
| Dashboard E2E                                      | **2 passed**                                                                                                                                       |
| Benchmark (`PERF=1`)                               | Pass: completeSale p95 9.5 ms, scan p95 0.7 ms, all screens < 500 ms                                                                               |
| Screenshots                                        | `docs/screenshots/m2a-desktop/`: 10 M2A states × 4 sizes. `docs/screenshots/desktop/`: M1 set refreshed                                            |

M2A test coverage requested by the owner:

| Requested                  | Where                                                                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| FEFO, cross-batch          | `sales.test.ts` (earliest first; 3-batch split; two lines of one product); ledger fuzz with sales                                  |
| Insufficient stock         | `sales.test.ts` (message, zero writes, counter unchanged); E2E/UI line errors                                                      |
| Expired batches            | `sales.test.ts` (expired never sold; expiring today sellable; message counts expired stock); 2D expired pack refused               |
| Pack conversions           | `sales.test.ts` (box + strip + tablet in one bill, base quantities and independent prices); DB `CHECK`s                            |
| Repeated submission        | replay returns original; tampered replay CONFLICT; E2E double click                                                                |
| Concurrency                | 8 simultaneous identical calls; two bills racing for the last stock; **two OS processes** (same id; competing for stock)           |
| Power/process interruption | SIGKILL between movements, before COMMIT, after COMMIT; draft saved then killed. Power loss itself: **not verifiable here** (W-32) |
| Payment accuracy           | exact paisa totals and change, exact cash, short cash, total mismatch                                                              |
| Audit attribution          | cashier id on sale, movements, payment and audit; clock confirmation and bill clearing audited                                     |
| Rollback                   | every refusal leaves all 9 sale tables, movements, audit and the receipt counter unchanged                                         |
| Unfinished-cart recovery   | drafts per user, refresh on restore, dropped lines reported, other user blocked; E2E lock/other cashier/restore and app restart    |

## Unverified

- **Windows:**
  - runtime, `node:sqlite` on Windows, durability including power loss;
  - DPI scaling;
  - the M1 → M2A upgrade with real data.

  **NOT VERIFIED** (W-01…W-09, W-32…W-38).

- **Scanner:**
  - all scans were simulated as typed text;
  - real 2D scanner output and its group-separator setting: **NOT VERIFIED** (W-19, W-35).
- **Printer:** none; nothing claims printing works.
- **Usability with pharmacy staff:** not tested.

## Blocked

- **Nothing blocks M2A functionality in this environment.**
- **Real billing on the pharmacy PC** is blocked by two things:
  - **Windows verification:** W-01…W-20 and W-32…W-38 (`docs/WINDOWS_VERIFICATION.md`).
  - **Owner approval** of the M2A policies in `docs/DECISIONS_PENDING.md`:
    - Q-19 receipt number format (with FBR D-02);
    - Q-20 cash rounding;
    - Q-21 clock-guard tolerance and who confirms;
    - Q-24 price-change handling;
    - Q-26 scanner GS1 setup.

  Older items Q-09/Q-11/Q-13 remain open.

- **Receipt printing** is blocked on the printer decision (D-05) and M2B.
- Production blockers from the M1 review are re-assessed in `docs/M2A_RELEASE_REVIEW.md` §5:
  - P-01 resolved for cash sales;
  - P-03 resolved in software;
  - P-05 mitigated;
  - P-02, P-04, P-07 and P-08 remain open.

## Next milestone

**M2B — receipts and returns** (not started): printer adapter, print queue and reprint, cash drawer, refunds against the original sale.

**Exact next step:**

1. Run `docs/WINDOWS_VERIFICATION.md` §A–C and §F on the checkout PC, with the purchased scanner and real serialized packs.
2. The owner decides Q-19…Q-26 and D-05.
