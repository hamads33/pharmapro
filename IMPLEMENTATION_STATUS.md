# Implementation status

**Milestone: M2B-1 — Windows thermal receipt printing** for the confirmed **Xprinter XP-T80Q** (USB, 80 mm). Built on M0, M1 and M2A without redesigning them. **Work stops here: M2B-2 (refunds/returns) and M3 (cloud sync) have not been started.**

Last updated: 2026-10-21 (Linux container; **no Windows PC, XP-T80Q or iTech IT-5 VF-USB scanner available**). Evidence: [`docs/M2B1_RELEASE_REVIEW.md`](docs/M2B1_RELEASE_REVIEW.md) (printing) and [`docs/M2A_RELEASE_REVIEW.md`](docs/M2A_RELEASE_REVIEW.md) (sales).

## Release-readiness assessment

| Question                                                                                                                           | Result           | Evidence                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------- |
| Printing software: driver abstraction, persistent queue, uncertain-print handling, reprints, settings, preview (simulated printer) | **PASS**         | M2B-1 review §1–2; `services/printing/print-service.test.ts`, `review/sale-crash.review.test.ts`, E2E `m2b1-printing` |
| Receipt layout through Chromium's print pipeline (80 mm, one page, long names wrapped)                                             | **PASS**         | PDF renders in `docs/screenshots/m2b1-receipts/`                                                                      |
| M2A sales engine, performance, cashier-first UI, M0/M1 regression                                                                  | **PASS**         | All suites below green; `review-ui.spec.ts` at 4 sizes                                                                |
| **Physical printing on the XP-T80Q via the Windows driver**                                                                        | **NOT VERIFIED** | Requires Windows + the printer: `docs/WINDOWS_VERIFICATION.md` §D, `docs/PRINTER_SETUP.md`                            |
| Printing at go-live                                                                                                                | **BLOCKED**      | W-21…W-47 and owner decisions Q-30, Q-32, Q-33, Q-35                                                                  |
| Real billing on the pharmacy PC                                                                                                    | **BLOCKED**      | Windows/hardware checks and owner decisions Q-19…Q-26 (M2A review §6)                                                 |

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

All commands (checks, PostgreSQL, E2E, screenshots, benchmark) are in [`README.md`](README.md).

## Implemented in M2B-1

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
| Sales history     | Real list (today / all, receipt search, count and cash total), detail sheet: lines, batches and expiry, serials, payment, print status. Reprint is disabled until M2B                                                                                                                                                                                                                                |
| Sync capture      | `outbox_events` captured durably; Sync Center shows the real number of queued sales; sync stays "Not set up"                                                                                                                                                                                                                                                                                         |
| Roles             | Cashiers and admins complete sales. There is no price-override or discount path for anyone. Stock adjustments and catalog writes remain admin-only                                                                                                                                                                                                                                                   |
| Schema            | Migration `0003_sales.sql`: stock ledger rebuilt to accept `sale` movements (negative only). New tables: sales, lines, allocations, pack codes, payments, print jobs, outbox, sequences, drafts. Immutability triggers on all of them. Pre-upgrade snapshot taken automatically                                                                                                                      |

Unchanged and still working from M0/M1:

- offline sign-in and roles;
- products, suppliers, purchases, opening stock, adjustments;
- inventory views and the activity log;
- diagnostics, the API `/health` endpoint, and the dashboard shell.

## Not built (by instruction) or still stubbed

- **Refunds / returns:** M2B-2. The Returns page is still a placeholder.
- **Cloud sync:** M3. Events are queued locally and never sent.
- **Cash drawer kick:** Q-31.
- **Raw ESC/POS printing:** D-05a; the driver path is used.
- **Receipt logo, Urdu text (D-13), FBR fields (D-02).**
- **Not built at all:**
  - discounts, tax, card/wallet/credit payments (D-02, D-08, D-10);
  - cash rounding (Q-20);
  - idle auto-lock (Q-13);
  - reports;
  - SaaS / multi-branch.

## Tested

Final run on this branch:

| Command                                            | Result                                                                                                                                                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass, Pass (0 problems), Pass                                                                                                                                                                                                        |
| `pnpm test` with `TEST_DATABASE_URL`               | **229 passed**, 1 skipped (opt-in benchmark): domain 54, contracts 11, desktop 141, API 13 (incl. real PostgreSQL 16), dashboard 3, architecture 7                                                                                   |
| `pnpm build`                                       | Pass                                                                                                                                                                                                                                 |
| Desktop E2E (`xvfb-run -a pnpm test:e2e`)          | **32 passed**: 10 M1 workflow, 4 UI preservation at 4 sizes, 8 M2A sales, 10 M2B-1 printing (simulated printer). 14 opt-in skipped (screenshots, large-catalog latency)                                                              |
| Dashboard E2E                                      | **2 passed**                                                                                                                                                                                                                         |
| Benchmark (`PERF=1`, 6,000 products, 1,000 sales)  | Pass: completeSale p50 3.8 ms / p95 11.4 ms; barcode scan p95 0.9 ms; name search p95 10.7 ms; all screens < 500 ms. Printing time on the XP-T80Q is not measurable here (W-40)                                                      |
| Screenshots                                        | `docs/screenshots/m2b1-desktop/`: 9 printing states × 1024×640, 1366×768, 1600×900, 1920×1080. `m2b1-receipts/`: real-sale and 40-line receipts rendered by Chromium's print pipeline (PDF + 203 dpi PNG). M2A and M1 sets refreshed |

Printing tests requested for M2B-1:

| Requested                  | Where                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Receipt formatting         | `packages/domain/src/receipt.test.ts` (7); PDF renders: 1 page, 80 mm                                                             |
| Queue persistence          | Pending jobs survive restart and are not auto-printed; v3→v4 upgrade keeps every job and payload (`db/upgrade-v4.test.ts`)        |
| Job retries                | Manual retry after failure (attempts recorded); failed reprint copy retried; no automatic retry                                   |
| App restart recovery       | In-process restart, and a **SIGKILLed child process while the driver holds the job** → `uncertain`, never reprinted automatically |
| Repeated printing requests | 5 simultaneous requests → 1 print; completed original refused; double-click reprint → 1 copy (unit + E2E)                         |
| Failed jobs                | Driver error and cancelled job: plain message, sale and stock untouched                                                           |
| Database failures          | Failure while claiming → nothing printed; failure while recording → "check the paper", then uncertain, no second print            |
| Authorization              | 51-method matrix; cashier allowed print, reprint and resolve, refused setup, settings, preview, test and profile                  |

**Simulated versus physical.** Every printing test above uses the **simulated** printer or Chromium print-to-PDF. They prove the software, not the XP-T80Q.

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
- **Usability with pharmacy staff:** not tested.

## Blocked

- **Nothing blocks M2B-1 functionality in this environment.**
- **Printing at go-live** is blocked by two things:
  - `docs/WINDOWS_VERIFICATION.md` §D on the real XP-T80Q. Destructive tests W-43/W-44 run **only on a test PC**.
  - Owner decisions:
    - Q-30 who may reprint;
    - Q-32 receipt content;
    - Q-33 who resolves uncertain prints;
    - Q-35 driver paper/cut settings.
- **Real billing** remains blocked as described in `docs/M2A_RELEASE_REVIEW.md` §6.

## Next milestone

**M2B-2: returns and refunds** (not started).

**Exact next step:**

1. Install the XP-T80Q driver on the checkout PC (or an identical test PC) following `docs/PRINTER_SETUP.md`.
2. Run `WINDOWS_VERIFICATION.md` §D and record the results.
3. The owner decides Q-29…Q-35.
