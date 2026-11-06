> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Physical hardware acceptance (M4B)

**Status: NOT TESTED.** No physical scanner or printer was available while this was written. Simulated scans and the simulated printer prove the software logic only. They are **not** hardware evidence.

Run these checks on the pharmacy's own Windows PC, with the real devices and **test data only** (a test installation, not the live database).

- **Evidence for every row:** a photo or screenshot, the date, the tester's name, and PASS/FAIL. File it in `docs/evidence/hardware/<date>/`.
- **Any FAIL blocks go-live** of that device.

## A. Barcode scanner: iTech IT-5 VF-USB 2D (keyboard wedge)

**Preparation.**

- Scanner in USB-HID keyboard mode, with suffix = Enter. Also repeat the main rows with suffix = Tab.
- Windows keyboard layout: English (US).
- Test products with real packs are entered in the catalog, including one GS1 DataMatrix pack.

| #    | Check                                           | Steps                                                            | Expected result                                                                                             | Evidence                       |
| ---- | ----------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------ |
| S-01 | EAN-13 pack                                     | At Checkout, scan a known pack                                   | The right medicine and unit are added once; receipt price as configured                                     | Photo of screen                |
| S-02 | UPC-A / EAN-8                                   | Scan one of each if stocked                                      | Recognised (14/13/12/8-digit forms match the catalog)                                                       | Screenshot                     |
| S-03 | GS1 DataMatrix (GTIN + batch + expiry + serial) | Scan a 2D pack                                                   | Batch and expiry pinned on the bill line; serial recorded; "1 scanned"                                      | Screenshot + photo of pack     |
| S-04 | FNC1 / group separator                          | Scan a GS1 code with a variable batch followed by expiry         | Parsed correctly (batch not swallowing the expiry); Settings › Barcode scanner shows the separator received | Screenshot of the scanner test |
| S-05 | Enter suffix                                    | Scan in the search box                                           | Item added, focus stays in the search box                                                                   | Screenshot                     |
| S-06 | Tab suffix                                      | Reconfigure suffix = Tab; scan                                   | Item added (not lost); focus stays in the search box                                                        | Screenshot                     |
| S-07 | Rapid repeat scans                              | Scan the same pack 5 times quickly                               | One line, quantity 5 (or "already on the bill" for the same serialised pack)                                | Screenshot                     |
| S-08 | Same serial twice                               | Scan the same GS1 serial twice                                   | Refused as already on the bill; no second line                                                              | Screenshot                     |
| S-09 | Unknown barcode                                 | Scan a pack not in the catalog                                   | "Barcode not found", nothing added                                                                          | Screenshot                     |
| S-10 | Damaged / partial code                          | Scan a scuffed label or partially covered code                   | Nothing wrong is added; either read correctly or "not found"                                                | Note                           |
| S-11 | Expired batch                                   | Scan a pack whose only batch is expired                          | Refused for sale with the reason                                                                            | Screenshot                     |
| S-12 | Wrong unit                                      | Scan a box barcode where only strips are sellable                | The configured unit is used; the price is the unit's price; unit change via arrows works                    | Screenshot                     |
| S-13 | Box / strip / tablet pricing                    | Scan a box, a strip and sell a loose tablet of the same medicine | Three prices as configured; stock reduced in base units correctly (Inventory)                               | Screenshots                    |
| S-14 | Focus elsewhere                                 | Click outside the search box, then scan                          | Nothing is typed into another field silently; press F2 to return to search                                  | Note                           |
| S-15 | Duplicate billing                               | Press Enter twice on the payment screen                          | One sale, one receipt number                                                                                | Sales history screenshot       |
| S-16 | Purchase entry scanning                         | Scan packs on the purchase form                                  | Correct product and unit selected                                                                           | Screenshot                     |

## B. Receipt printer: Xprinter XP-T80Q, USB, 80 mm (Windows driver)

**Preparation.**

- Install the manufacturer's Windows driver.
- In Settings › Receipt printer, choose the installed printer.
- 80 mm paper.
- The pharmacy profile is filled in.

| #    | Check                      | Steps                                                        | Expected result                                                                                                 | Evidence           |
| ---- | -------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------ |
| P-01 | Test receipt               | Settings › Receipt printer › Print test receipt; confirm     | Prints fully within 72 mm, readable, cut                                                                        | Photo of receipt   |
| P-02 | Real sale                  | Sell 3 items, cash                                           | Receipt prints automatically after the sale is saved; totals equal the screen                                   | Photo + screenshot |
| P-03 | Long medicine names        | Sell an item with a very long name                           | Wraps, never cut off; amounts aligned                                                                           | Photo              |
| P-04 | 40-line bill               | Sell 40 lines                                                | One continuous strip, no lost lines                                                                             | Photo              |
| P-05 | Return receipt             | Process a refund return                                      | Return receipt with original receipt number and refund amount                                                   | Photo              |
| P-06 | Reprint                    | Sales history › Reprint                                      | Marked "COPY"/reprint; identical amounts; one copy per click                                                    | Photo              |
| P-07 | Printer off / unplugged    | Unplug USB, make a sale                                      | Sale saved; print shows failed or uncertain with a clear message; NO second sale; NO automatic reprint          | Screenshots        |
| P-08 | Paper out                  | Remove paper, make a sale                                    | Sale saved; print failed/uncertain (if the driver reports it); after reloading paper, "Print again" prints once | Photo + screenshot |
| P-09 | Spooler stopped            | Stop the Windows "Print Spooler" service, make a sale        | Sale saved; print fails with a message; restart the spooler; print again once                                   | Screenshots        |
| P-10 | Cancelled job              | Cancel the job in the Windows print queue                    | Shown as uncertain/failed; the person decides; never silently reprinted                                         | Screenshot         |
| P-11 | Restart during printing    | Close PharmaPro (or end task) while a receipt prints; reopen | The job shows "uncertain"; nothing reprints by itself; the sale is intact                                       | Screenshot         |
| P-12 | Uncertain resolution       | Resolve an uncertain job as printed / not printed            | Recorded in the activity log; "not printed" allows one reprint                                                  | Screenshot         |
| P-13 | Stock and money unaffected | After P-07…P-11, run Diagnostics › Check stock ledger        | Ledger reconciles; sales = payments                                                                             | Screenshot         |
| P-14 | Display scaling            | Windows scaling 100 %, 125 %, 150 %: print a test receipt    | Receipt layout unchanged (it does not depend on the screen)                                                     | Photos             |
| P-15 | Cash drawer                | Not built (Q-31)                                             | —                                                                                                               | —                  |

## C. Software evidence available today

This is not hardware evidence, but it shows the logic the hardware will exercise:

- **Scanner logic.**
  - Domain tests for GS1, EAN and UPC parsing and malformed codes (`packages/domain/src/scan.test.ts`, `barcode.test.ts`).
  - E2E keystroke tests: Enter and Tab suffixes, unknown and malformed codes, rapid repeats (`apps/desktop/tests/e2e/m4b-scanner.spec.ts`).
  - The GS1 checkout flow (`m2a-sales.spec.ts`).
- **Printing logic.** Print-queue state machine tests: failure, uncertain, restart and resolve, with no automatic reprint. These use a simulated driver (`m2b1-printing.spec.ts`, `print-service` tests), plus Chromium PDF rendering of real and 40-line receipts.
