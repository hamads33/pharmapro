# Implementation status

**Milestone: M2B-2 — Returns and refunds** for the single-pharmacy offline Windows POS. Built on M0, M1, M2A and M2B-1 without redesigning them. **Work stops here: M3 (cloud sync) has not been started.**

Last updated: 2026-10-21 (Linux container; **no Windows PC, XP-T80Q or iTech IT-5 VF-USB scanner available**). Evidence: [`docs/M2B2_RELEASE_REVIEW.md`](docs/M2B2_RELEASE_REVIEW.md) (returns), [`docs/M2B1_RELEASE_REVIEW.md`](docs/M2B1_RELEASE_REVIEW.md) (printing) and [`docs/M2A_RELEASE_REVIEW.md`](docs/M2A_RELEASE_REVIEW.md) (sales).

## Release-readiness assessment

| Question                                                                                                                                                 | Result           | Evidence                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Returns engine: atomic, idempotent, never more than sold, original prices and batches, quarantine by default, admin authorisation, audit, reconciliation | **PASS**         | M2B-2 review §1–2; `services/returns.test.ts` (23), `review/sale-crash.review.test.ts` (4 return kill/two-process tests), `db/upgrade-v5.test.ts` |
| Returns screen at 1024×640, 1366×768, 1600×900, 1920×1080                                                                                                | **PASS**         | E2E `m2b2-returns` (6); `docs/screenshots/m2b2-desktop/` (11 states × 4 sizes, no horizontal scroll)                                              |
| M0/M1/M2A/M2B-1 regression, performance                                                                                                                  | **PASS**         | All suites below green; completeSale p95 11.7 ms                                                                                                  |
| Return receipt on the physical XP-T80Q                                                                                                                   | **NOT VERIFIED** | Simulated printer only (W-48)                                                                                                                     |
| Returns at go-live                                                                                                                                       | **BLOCKED**      | Owner decisions Q-36, Q-37, Q-42, Q-44, Q-46, Q-47 (DECISIONS_PENDING) and Windows checks W-48…W-50                                               |
| Printing at go-live / real billing                                                                                                                       | **BLOCKED**      | As before: WINDOWS_VERIFICATION §D/§F and owner decisions (M2B-1, M2A reviews)                                                                    |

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

To print receipts:

1. Enter the pharmacy details in **Settings › Pharmacy profile**.
2. Choose the installed XP-T80Q in **Settings › Receipt printer** and print a test receipt ([`docs/PRINTER_SETUP.md`](docs/PRINTER_SETUP.md)).

In development without a printer, start the app with `PHARMAPRO_SIMULATED_PRINTER=1`. This uses a clearly labelled simulated printer; it is ignored in packaged builds.

To record a return: **Returns › New return**, pick the receipt, enter the quantity that came back, its condition and what happens to it, a reason, then **Review return** and confirm the amount. A cashier needs an administrator to type their username and password.

All commands (checks, PostgreSQL, E2E, screenshots, benchmark) are in [`README.md`](README.md).

## Implemented in M2B-2

| Area                        | What actually works                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Returns screen              | **Returns** page with three tabs.<br>• **New return:** find the receipt (search or recent) → per line: sold / already returned / can return / return now / refund → condition (sealed, opened, damaged, expired, not inspected) and stock action (hold for inspection / dispose now) → cash refund or no refund → reason + note → administrator authorisation → one confirmation showing the exact cash to pay → "Return R000001 saved · Pay the customer Rs …" with the return-receipt print status.<br>• **Saved returns:** list with search and totals; detail with batches, serials, condition and return-receipt print/reprint.<br>• **Returned stock:** held lots ("Not for resale" / "Needs inspection"), admin decisions, owner release policy. |
| Engine                      | One SQLite transaction writes the return header, line snapshots copied from the original sale, batch provenance, returned serials, the cash refund record, quarantine lots (and immediate disposal), a pending return-receipt print job, a pending `return.completed` outbox event and audit entries. The original sale is never changed.                                                                                                                                                                                                                                                                                                                                                                                                               |
| Quantities                  | Remaining returnable quantity is enforced across all earlier returns, by the service and by database triggers per sale line and per sold batch allocation. Whole selling units of the original line only (Q-43).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Money                       | Refund = quantity × original unit price, integer paisa; the screen's amount must match the server's. Sales with discount or tax are blocked (Q-38). `inventory_only` returns carry no money and no refund record.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Idempotency                 | Return id generated when the form opens; repeats/retries/crash-then-retry return the saved return; same id with different details is refused. Proven with concurrent calls, two OS processes and SIGKILL before/after COMMIT.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Batches and serials         | Multi-batch sales: returns are attributed to the sale's own allocations in FEFO order, deterministically, continuing after earlier returns. GS1 serials: the exact packs must be chosen, each serial can be returned once, and a returned serial stays "sold" at checkout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Returned stock              | Never added to sellable stock automatically. Admin decisions: dispose, return to supplier, or release to stock. Release needs the owner policy switch (off by default, audited), a sealed + in-date + non-serialized + active-product lot and a 4-point inspection; it writes an audited `return_release` stock movement.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Authorisation               | Every return needs an administrator (signed-in admin, or admin credentials typed at the counter, with sign-in lockout). Recorder and authoriser stored separately. Dispositions and the release policy are admin-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Printing                    | Return receipts ("RETURN · CASH REFUND" / "RETURN · NO REFUND") use the M2B-1 queue: auto-print after commit, failure/uncertain handling, marked reprints. No financial record is created by printing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Sales history & diagnostics | Sale detail shows returned quantities per line and the returns against the sale. Settings › Diagnostics › Check stock ledger also reconciles returns, refunds, provenance, quarantine and releases.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Schema                      | Migration `0005_returns.sql` (pre-upgrade snapshot as usual): return tables with immutability triggers, `stock_movements` and `print_jobs` rebuilt (new `return_release` kind; `return_id`), `return` sequence, `returns_release_enabled = '0'`. The migration runner gained a checked `-- migrate:foreign-keys-off` directive for table rebuilds.                                                                                                                                                                                                                                                                                                                                                                                                      |

## Implemented in M2B-1 (unchanged)

| Area                | What actually works                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Printer abstraction | `PrinterDriver` boundary in the main process.<br>• **Windows driver adapter:** prints the receipt in a hidden, sandboxed window to the chosen installed printer. The page is 80 mm × the exact content height, so there are no page breaks. It never falls back to the default printer.<br>• **Simulated adapter:** for tests and development only.<br>The renderer only calls IPC methods.                                                                                                                                                       |
| Receipt (80 mm)     | Built by `receiptHtml()` in `@pharmapro/domain`.<br>• **Content:** pharmacy name, address, phone and licence; receipt number; Pakistan date/time; cashier; numbered medicines with full wrapped names; qty × unit @ unit price and a right-aligned line total; TOTAL; cash received; change; item/unit count; footer.<br>• **Rules:** black only; all text escaped; "REPRINT · COPY n" and "TEST RECEIPT · NOT A SALE" banners.                                                                                                                   |
| Print lifecycle     | `pending → processing → completed / failed / uncertain`, persisted in `print_jobs`, with an append-only `print_attempts` log.<br>• The claim is committed before the driver call.<br>• A crash, power loss, 45 s timeout or failed result write leads to **uncertain**: "check the paper".<br>• Failed and uncertain receipts are **never retried automatically**. A person presses _Print again_ or answers _It printed_ / _It did not print_ (audited).<br>• Printing is serialised, and repeated requests are refused while a job is printing. |
| After a sale        | The receipt prints automatically in the background once the sale is saved (setting; on by default). The Sale saved panel shows live status and actions.<br>A print failure never affects the sale, the payment or the stock.                                                                                                                                                                                                                                                                                                                      |
| Reprints            | Sales history › sale › **Reprint receipt**. Each is a new, numbered, marked copy of the **original** frozen receipt, including the pharmacy identity at the time of sale. Idempotent per click and audited. No sale is ever created or changed.                                                                                                                                                                                                                                                                                                   |
| Settings (admin)    | **Pharmacy profile** (receipt header/footer).<br>**Receipt layout:** 80/58 mm, printable width, margins and text size, with an actual-size preview of the exact print document. Margin problems are flagged live.<br>**Receipt printer:** installed Windows printers, Refresh, automatic printing, Save, test print, "Did it print correctly?" confirmation, setup steps.                                                                                                                                                                         |
| Honest status       | Top-bar printer chip and Settings status: **Not set up**, **Not verified** (saved, unconfirmed), errors (not installed, list unavailable, last print failed, check the paper). **"Printer test confirmed"** appears only after an administrator confirms a test receipt on paper. The simulated printer is always labelled and can never be confirmed.                                                                                                                                                                                            |
| Sales history       | A "Receipts waiting" notice. Print status per sale (Not printed / Printing / Sent to printer / Print failed / Check paper). The detail view lists the original and every reprint with actions.                                                                                                                                                                                                                                                                                                                                                    |
| Schema              | Migration `0004_printing.sql`.<br>• Rebuilds `print_jobs`, mapping existing M2A jobs: printed → completed, printing → uncertain.<br>• Adds `print_attempts`, `pharmacy_profile` and `printer_settings` (XP-T80Q defaults: 80 mm paper, 72 mm print width, margins 2/0/4/0 mm).<br>• Triggers keep payloads frozen and completed jobs completed.<br>• An automatic pre-upgrade snapshot is taken.                                                                                                                                                  |
| Roles               | **Admin:** printer setup, layout, test print, profile.<br>**Any signed-in user:** print, retry, reprint, resolve an uncertain print.                                                                                                                                                                                                                                                                                                                                                                                                              |

## Implemented in M2A (unchanged)

| Area              | What actually works                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cash sale         | **F4** opens payment with the cash field focused. Quick amounts, live change / short-by. **Enter** completes the sale. One SQLite transaction writes everything: header, immutable line snapshots, FEFO or pinned batch allocations, negative stock movements (balances via trigger), cash payment, a `pending` receipt print job, a `sale.completed` outbox event, draft removal and an audit entry |
| Receipt number    | `XXXX-000001` style (installation prefix + gapless counter, assigned inside the transaction). Shown in large type with the change to give. Provisional format (Q-19)                                                                                                                                                                                                                                 |
| Safety            | Prices re-checked against the catalog (a changed price is refused with both prices and an _Update prices_ action; never re-priced silently). Expected total must match. Insufficient or expired stock refused per line with the reason. Nothing is written by any refusal                                                                                                                            |
| Idempotency       | The bill's `saleId` exists from its first item; double clicks, retries, lost answers and crash-then-retry return the original sale (`alreadyCompleted`) and never deduct stock twice                                                                                                                                                                                                                 |
| Unfinished bills  | Saved per user as you scan; **Lock** saves first (and refuses to lock if it cannot). The bill is restored at sign-in, after a crash and after a restart, with prices refreshed. Another user sees only "X has an unfinished bill" and can neither open, change, clear nor complete it. **Clear bill** asks for confirmation and is audited                                                           |
| 2D GS1 DataMatrix | Pure adapter for 1D codes and GS1 element strings (`]d2`/`]C1`/`]Q3`/`]e0`, FNC1 as ASCII 29, bracketed form). **Ctrl+]** in the scan box inserts the separator. The GTIN must match the catalog, the batch must have been received with the same expiry, the pack must not be expired, and a serial is sold once. A pack line is pinned to its batch and its quantity follows the scans             |
| Clock guard       | If the PC clock is > 10 min behind the latest recorded activity, sales pause with a red strip; an administrator confirms the clock with a note (audited). Limits are documented in ARCHITECTURE.md                                                                                                                                                                                                   |
| Sales history     | Real list (today / all, receipt search, count and cash total), detail sheet: lines, batches and expiry, serials, payment, print status (reprints since M2B-1, returns since M2B-2)                                                                                                                                                                                                                   |
| Sync capture      | `outbox_events` captured durably; Sync Center shows the real number of queued sales; sync stays "Not set up"                                                                                                                                                                                                                                                                                         |
| Roles             | Cashiers and admins complete sales. There is no price-override or discount path for anyone. Stock adjustments and catalog writes remain admin-only                                                                                                                                                                                                                                                   |
| Schema            | Migration `0003_sales.sql`: stock ledger rebuilt to accept `sale` movements (negative only). New tables: sales, lines, allocations, pack codes, payments, print jobs, outbox, sequences, drafts. Immutability triggers on all of them. Pre-upgrade snapshot taken automatically                                                                                                                      |

Unchanged and still working from M0/M1:

- offline sign-in and roles;
- products, suppliers, purchases, opening stock, adjustments;
- inventory views and the activity log;
- diagnostics, the API `/health` endpoint, and the dashboard shell.

## Not built (by instruction) or still stubbed

- **Cloud sync:** M3. Sale and return events are queued locally (`outbox_events`) and never sent.
- **Returns not built (need owner policy):** return deadlines (Q-37), cashier-only refunds or limits (Q-36, Q-44), refunds of discounted/taxed sales (Q-38, blocked), restocking fees (Q-45, none), exchanges, partial-pack returns (Q-43), cancelling a return (Q-48), supplier credit for "return to supplier" (Q-46), non-cash refunds.
- **Cash drawer kick:** Q-31.
- **Raw ESC/POS printing:** D-05a; the driver path is used.
- **Receipt logo, Urdu text (D-13), FBR fields (D-02).**
- **Not built at all:**
  - discounts, tax, card/wallet/credit payments (D-02, D-08, D-10);
  - cash rounding (Q-20);
  - idle auto-lock (Q-13);
  - reports;
  - SaaS / multi-branch / loyalty.

## Tested

Final run on this branch:

| Command                                            | Result                                                                                                                                                                                   |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass, Pass (0 problems), Pass                                                                                                                                                            |
| `pnpm test` with `TEST_DATABASE_URL`               | **263 passed**, 1 skipped (opt-in benchmark): domain 58, contracts 11, desktop 171, API 13 (incl. real PostgreSQL 16), dashboard 3, architecture 7                                       |
| `pnpm build`                                       | Pass                                                                                                                                                                                     |
| Desktop E2E (`xvfb-run -a pnpm test:e2e`)          | **38 passed**: 10 M1 workflow, 4 UI preservation at 4 sizes, 8 M2A sales, 10 M2B-1 printing, 6 M2B-2 returns (simulated printer). 18 opt-in skipped (screenshots, large-catalog latency) |
| Dashboard E2E                                      | **2 passed**                                                                                                                                                                             |
| Benchmark (`PERF=1`, 6,000 products, 1,000 sales)  | Pass: completeSale p50 3.9 ms / p95 11.7 ms; barcode scan p95 0.7 ms; name search p95 11.7 ms; all screens < 250 ms. Returns are not part of the large-catalog benchmark                 |
| Screenshots                                        | `docs/screenshots/m2b2-desktop/`: 11 returns states × 1024×640, 1366×768, 1600×900, 1920×1080 (no horizontal scroll)                                                                     |

Returns tests requested for M2B-2:

| Requested                                                                      | Where                                                                                                                                                                                         |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full and partial refunds, mixed units, multiple batches, prior partial returns | `services/returns.test.ts` › recording a return (4 tests); E2E partial refund                                                                                                                 |
| Repeated requests, concurrency                                                 | idempotent replay + conflicting replay; 4 concurrent identical submissions → 1; 3 concurrent different returns → never over the sold quantity; two OS processes                               |
| Process crashes, DB rollback                                                   | SIGKILL between quarantine lots, before COMMIT and after COMMIT (`review/sale-crash.review.test.ts`); forced trigger failure rolls back every table and the return counter                    |
| Insufficient returnable quantity                                               | service + DB triggers; raw-SQL over-return refused; E2E "Only 1 can still be returned"                                                                                                        |
| GS1 serials                                                                    | exact packs required, duplicate pack refused, returned serial still "sold" at checkout, serialized lots never released                                                                        |
| Quarantine inventory                                                           | stock balances unchanged after a return; release blocked by policy / condition / expiry / serial; inspected release adds stock once (idempotent); over-quantity refused; disposal             |
| Authorization                                                                  | admin self; cashier refused; admin credentials at the counter; wrong password audited; non-admin credentials refused; lockout; cashiers cannot decide on returned stock; 59-method IPC matrix |
| Reconciliation                                                                 | `checkStockIntegrity` → `returnsProblems: []` after every scenario; raw-SQL edits/deletes refused                                                                                             |
| Receipt-print failure                                                          | print failure leaves return and refund intact, then "Print again" works; return reprint "COPY 2"; sale and return copy numbers independent                                                    |
| Upgrade                                                                        | v4→v5 keeps every sale, multi-batch allocation, movement, balance and print job; FK check clean (`db/upgrade-v5.test.ts`)                                                                     |

**Simulated versus physical.** Return-receipt printing was tested only with the simulated printer.

## Unverified

- **XP-T80Q physical printing through the Windows driver:**
  - driver installation and printer name;
  - paper and cut settings;
  - output quality and edges;
  - long bills on one strip;
  - failure reporting (paper out, cover open, unplugged, spooler);
  - speed;
  - display scaling.

  **NOT VERIFIED** (W-21…W-24, W-39…W-47).

- **Windows runtime and data:** W-01…W-09, W-32…W-38.
- **Scanner iTech IT-5 VF-USB:** identified, **not verified** (W-15…W-20, W-35).
- **Return receipt on the XP-T80Q** and a crash during a return on Windows (W-48…W-50): **NOT VERIFIED**.
- **Usability with pharmacy staff:** not tested (including the returns screen).

## Blocked

- **Nothing blocks M2B-2 functionality in this environment.**
- **Returns at go-live** need owner decisions Q-36 (who may refund), Q-37 (deadline), Q-42 (goods-only returns), Q-44 (limits), Q-46 (disposal/supplier returns) and Q-47 (return receipt), and Windows checks W-48…W-50. Reselling returned medicine stays off unless the owner approves Q-39/Q-40.
- **Refunds of discounted or taxed sales** are blocked in software until Q-38 (none exist today).
- **Printing at go-live** remains blocked by `docs/WINDOWS_VERIFICATION.md` §D and Q-30, Q-32, Q-33, Q-35.
- **Real billing** remains blocked as described in `docs/M2A_RELEASE_REVIEW.md` §6.

## Next milestone

**M3: cloud sync** (not started, by instruction).

**Exact next step:**

1. The owner reviews `docs/DECISIONS_PENDING.md` Q-36…Q-48 (returns policy).
2. Run `WINDOWS_VERIFICATION.md` §D and §G on a test PC with the XP-T80Q.
