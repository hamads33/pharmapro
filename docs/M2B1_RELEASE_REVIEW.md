> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M2B-1 release review: Windows thermal receipt printing

Date: 2026-10-21. Scope: **M2B-1 only**, receipt printing for the confirmed hardware:

- **Printer:** Xprinter XP-T80Q, USB, 80 mm paper, Windows.
- **Scanner:** iTech IT-5 VF-USB, identified. The scanner integration was not rebuilt.

**Environment:** a Linux container (Electron 38 under Xvfb). There was **no Windows PC, no XP-T80Q and no scanner**.

## Verdict

| Question                                                                                                     | Result                                                                                                      |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Printing software (abstraction, queue, lifecycle, recovery, reprints, settings, preview) in this environment | **PASS** (simulated printer)                                                                                |
| Receipt layout through Chromium's real print pipeline (80 mm, one page, wrapping)                            | **PASS** (rendered to PDF, inspected at 203 dpi)                                                            |
| M0 / M1 / M2A regression and cashier-first UI                                                                | **PASS**                                                                                                    |
| **Physical printing on the XP-T80Q with the Windows driver**                                                 | **NOT VERIFIED**                                                                                            |
| Printing at go-live                                                                                          | **BLOCKED** until `WINDOWS_VERIFICATION.md` §D (W-21…W-47) passes and Q-30, Q-32, Q-33 and Q-35 are decided |

**How to read the "pass" results.** A simulated success shows that the queue and the user interface behave correctly. It **does not** show that paper comes out of an XP-T80Q. Nothing in the app ever shows a printer as working on the strength of a saved name or a simulated result.

Not built, as instructed:

- refunds and returns (M2B-2);
- cloud sync (M3);
- SaaS;
- additional payment methods;
- the cash drawer (Q-31);
- raw ESC/POS (D-05a);
- unrelated redesigns.

## 1. Requirements → implementation → evidence

| Requirement                                                                                                          | Implementation                                                                                                                                                                                                                                                       | Evidence                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Printer abstraction in the main process; nothing exposed to the renderer                                             | `services/printing/driver.ts` (`PrinterDriver`), `electron-driver.ts` (installed Windows driver via a hidden sandboxed window), `simulated-driver.ts` (tests/dev only, never in packaged builds). The renderer only calls IPC                                        | Architecture test (renderer imports no `electron`/`node:*`); IPC matrix (`ipc.test.ts`)                                                                                   |
| Prefer the Windows driver; ESC/POS only where verified                                                               | Driver path implemented. ESC/POS investigated and **deferred** (needs a native spooler binding, unverifiable here). See DECISIONS D-05a                                                                                                                              | —                                                                                                                                                                         |
| Admin selects the installed printer, paper width, margins; preview; test print                                       | Settings › Receipt printer / Receipt layout / Pharmacy profile; `getPrinterSetup`, `savePrinterSettings`, `previewReceipt`, `printTestReceipt`, `confirmTestPrint` (admin-only)                                                                                      | `print-service.test.ts`; E2E `m2b1-printing.spec.ts` (settings, preview validation, test print)                                                                           |
| Elegant, compact, readable 80 mm receipt with all fields; long names wrap; money aligned; no clipping or page breaks | `receiptHtml()` in `@pharmapro/domain`. One page sized to the content (80 mm × content height). Black only. Escaped                                                                                                                                                  | `receipt.test.ts` (7 tests). E2E PDF render: real sale and a 40-line bill, each **1 page, 80 mm wide** (`docs/screenshots/m2b1-receipts/*.pdf/png`)                       |
| Use the immutable sale snapshot and print-job architecture; never create a sale when printing                        | Jobs print the frozen `print_jobs.payload`. Sales tables are immutable; the print code never writes to them                                                                                                                                                          | Row-count comparisons in reprint and failure tests; E2E sale counts unchanged                                                                                             |
| Print failure never reverses a sale or restores stock                                                                | Printing runs after commit, in separate transactions on print tables only                                                                                                                                                                                            | "a failed print never touches the sale or stock" test; E2E failure path                                                                                                   |
| Persistent lifecycle: pending, processing, completed, failed, uncertain                                              | Migration `0004_printing.sql` (rebuild with CHECKs, triggers); append-only `print_attempts`                                                                                                                                                                          | `upgrade-v4.test.ts`; queue tests                                                                                                                                         |
| Ambiguous crash case; no silent retry                                                                                | Claim committed before the driver call. `processing` left behind becomes `uncertain` at startup or on the next queue look. Uncertain/failed jobs are only reprinted by a person; "It printed" / "It did not print" is audited. A 45 s timeout also gives `uncertain` | In-process restart test; **SIGKILLed child process while the driver holds the job** (`sale-crash.review.test.ts`); DB failure while recording; E2E "check the paper" path |
| Reprints use the original data, visibly marked, financial records unchanged                                          | New `sale_reprint` job (copy ≥ 2) with the original payload. "REPRINT · COPY n" banner and footer note. Idempotent per request id. Audited                                                                                                                           | Reprint tests (identity frozen at sale time, amounts identical, double click → 1 copy); E2E double click                                                                  |
| Settings and diagnostics; actionable errors; never "connected" because a name is saved                               | Health: not set up / not verified / error (not installed, list unavailable, last print failed, check paper) / "Printer test confirmed" only after a person confirms a test on paper. Plain-language driver messages                                                  | Health test with a Windows-like driver; E2E (simulated never confirmable)                                                                                                 |
| Document XP-T80Q driver install and test                                                                             | `docs/PRINTER_SETUP.md`; summary in Settings                                                                                                                                                                                                                         | —                                                                                                                                                                         |
| Authorization                                                                                                        | Printer setup/settings/preview/test/profile write: admin. Print, retry, reprint, resolve, list: signed-in. Every method in the matrix                                                                                                                                | `ipc.test.ts` (all 51 methods × signed-out/cashier); cashier E2E                                                                                                          |

### Defects found and fixed during M2B-1

| Defect                                                                                                          | Found by              | Fix                                                                                |
| --------------------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| Preview frame added scrollbars that clipped the receipt's right edge, and left blank space below short receipts | Screenshot review     | Frame sized to the receipt body; no scrolling                                      |
| Receipt summary line crowded under "Change"                                                                     | 203 dpi render review | 3 px spacing                                                                       |
| At 1024×640 the "Print again" action on the Sale saved panel was below the fold                                 | Screenshot review     | Panel reordered (receipt no. → change → print status → totals); compact error text |
| Settings margin errors were not visible until saving                                                            | E2E                   | Live validation from the preview is shown on the fields                            |
| Two M2A assertions referred to the old placeholder text and schema v3                                           | Regression run        | Updated to the new behaviour (intent unchanged)                                    |

## 2. Test results (final run on this branch)

| Command                                            | Result                                                                                                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass, Pass (0 problems), Pass                                                                                                                                                  |
| `TEST_DATABASE_URL=… pnpm test`                    | **229 passed**, 1 skipped (opt-in benchmark). See the breakdown below                                                                                                          |
| `pnpm build`                                       | Pass                                                                                                                                                                           |
| Desktop E2E                                        | **32 passed**: 10 M1, 4 UI preservation, 8 M2A, 10 M2B-1. 14 opt-in skipped (screenshots, large-catalog latency)                                                               |
| Dashboard E2E                                      | **2 passed**                                                                                                                                                                   |
| Screenshots (`SCREENSHOTS=1`)                      | M2B-1: 9 states × 1024×640, 1366×768, 1600×900, 1920×1080 in `docs/screenshots/m2b1-desktop/`. M2A and M1 sets refreshed. Receipt renders in `docs/screenshots/m2b1-receipts/` |
| Benchmark (`PERF=1`)                               | See §3                                                                                                                                                                         |

Unit and integration tests by package:

| Package                            | Tests |
| ---------------------------------- | ----- |
| domain                             | 54    |
| contracts                          | 11    |
| desktop                            | 141   |
| API (including real PostgreSQL 16) | 13    |
| dashboard                          | 3     |
| architecture                       | 7     |

New tests in M2B-1:

| File                        | Tests  | Covers                         |
| --------------------------- | ------ | ------------------------------ |
| `receipt.test.ts`           | 7      | Receipt formatting             |
| `print-service.test.ts`     | 19     | Print queue (simulated driver) |
| `upgrade-v4.test.ts`        | 1      | v3 → v4 upgrade                |
| `sale-crash.review.test.ts` | +1     | Real process killed mid-print  |
| `m2b1-printing.spec.ts`     | 10     | End-to-end printing flows      |
| `screenshots-m2b1.spec.ts`  | opt-in | Screenshot capture             |

The authorization matrix now covers all 51 methods.

Requested coverage:

| Requested                  | Where                                                                                                                                         |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Receipt formatting         | `receipt.test.ts`; PDF renders (1 page, 80 mm, wrapping)                                                                                      |
| Printing-queue persistence | Pending jobs survive restart and are not auto-printed; v3→v4 upgrade keeps every job and payload                                              |
| Job retries                | Failed → manual retry (attempts 1 → 2, both attempts recorded); failed reprint copy retried without a new copy number; no automatic retry     |
| App restart recovery       | In-process restart and a SIGKILLed child process: `processing` → `uncertain`, attempt closed as uncertain, nothing reprinted                  |
| Repeated printing requests | 5 simultaneous requests → 1 print, 4 CONFLICT; completed original refused (use Reprint); double-click reprint → 1 copy (unit and E2E)         |
| Failed jobs                | Driver error and cancellation with plain messages; sale and stock untouched                                                                   |
| Database failures          | Failure while claiming → nothing printed, still pending. Failure while recording → error "check the paper", then `uncertain`, no second print |
| Authorization              | Matrix (51 methods); cashier allowed print, reprint and resolve; refused setup, settings, preview, test and profile                           |

## 3. Performance

Printing does not change the sale path: a sale writes the same rows plus a JSON identity snapshot. Benchmark (6,000 products, file database, `synchronous=FULL`):

| Operation                | p50    | p95                                                           |
| ------------------------ | ------ | ------------------------------------------------------------- |
| `completeSale` (5 lines) | 3.8 ms | 11.4 ms (M2A: 9.5 ms; within run-to-run noise, budget 150 ms) |
| Barcode scan             | —      | 0.9 ms                                                        |
| Name search              | —      | 10.7 ms                                                       |

All budgets met.

Printing time on the XP-T80Q (W-40) is unknown until it is measured on Windows.

## 4. Cashier-first UI

Checkout is unchanged: layout, key map, F4 → cash → Enter. The 4-size UI-preservation E2E passes.

- **Sale saved panel:** shows live receipt status (Printing… / Sent to printer / Print failed + **Print again** / Check the paper + **It printed** / **It did not print**). It never blocks scanning the next customer.
- **Sales history:**
  - The list shows "Receipts waiting" when any receipt is pending, failed or uncertain.
  - Each sale lists the original and every reprint copy, with actions.
- **Top bar:** shows the pharmacy name and an honest printer chip ("Not set up" / "Not verified" / errors).

## 5. Unverified and blocked

**Unverified (needs the real hardware):**

- XP-T80Q driver installation, the printer name and paper/cut options (W-21).
- Physical output, readability and edges (W-24, W-39).
- Long bills on one strip (W-41).
- Failure reporting for paper out, cover open, unplugged, spooler (W-23, W-45).
- Speed (W-40).
- Display scaling (W-47).
- Behaviour after a kill or power loss while printing (W-43, W-44, **test PC only**).
- Scanner: W-15…W-20, W-35.

**Blocked:** printing at go-live is blocked until the following are done:

- §D of the Windows checklist passes;
- the owner decides Q-30 (who may reprint), Q-32 (receipt content), Q-33 (who resolves uncertain prints) and Q-35 (driver paper/cut settings);
- plus the earlier billing blockers in `M2A_RELEASE_REVIEW.md` §6.

**Stopped after M2B-1.** M2B-2 (refunds/returns) and M3 (sync) have not been started.
