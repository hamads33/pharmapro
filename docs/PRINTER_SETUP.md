> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Receipt printer setup: Xprinter XP-T80Q (USB, 80 mm) on Windows

**Current evidence: owner-reported basic printing worked on 2026-11-05; formal physical acceptance pending.** See [owner evidence intake](MASTER_ACCEPTANCE_REGISTER.md#owner-reported-evidence-intake--2026-11-06). Exact model/build/driver and fault coverage are not yet confirmed; owner deferred details/testing until the end.

- The steps below describe the intended Xprinter workflow. The owner reported successful basic printing; there is no evidence yet that every step or XP-T80Q-specific fault case below was executed.
- Driver, menu and paper-size names differ between Xprinter driver versions. Record what you actually see in [`WINDOWS_VERIFICATION.md`](WINDOWS_VERIFICATION.md) §D.
- **Do not use the production pharmacy PC for destructive tests** (pulling power during printing, killing the app mid-print). Use a spare or test PC with test data.

## How Behtreen POS prints

| Aspect            | Design                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Driver            | Behtreen POS prints **through the installed Windows printer driver**, not raw ESC/POS (see DECISIONS D-05a).                    |
| Job               | The app sends one page that is exactly as wide as the paper (80 mm) and as long as the receipt.                              |
| Cutting           | The driver handles feeding and cutting.                                                                                      |
| Printer selection | The app only prints to the printer chosen in Settings › Receipt printer. It never falls back to the Windows default printer. |
| Order             | The sale is saved first; the receipt prints after (PRD PRT-03). A printer problem never undoes or duplicates a sale.         |

## 1. Install the driver (before plugging in the USB cable)

1. Download the Windows driver for the **XP-T80Q** from Xprinter's official website or the CD in the box.
   - Do not use driver download sites.
   - Some driver packages install a printer named like "XP-80C", "XP-T80Q" or "80mm Series Printer". The exact name varies.
2. Run the installer as an administrator. Choose **USB** as the port, or let the installer detect the printer when you plug it in.
3. Plug in the USB cable directly to the PC (avoid unpowered hubs). Switch the printer on.
4. Load 80 mm thermal paper with the **shiny (coated) side facing the print head**. Close the cover until it clicks.

## 2. Configure the driver in Windows

Open **Settings › Bluetooth & devices › Printers & scanners** (Windows 11) or **Devices and Printers** (Windows 10). Select the XP-T80Q printer, then open **Printing preferences**.

1. **Paper size: choose the longest roll size**, typically shown as `80(72.1) x 3276 mm` or similar. Long bills must print on one strip.
   - A 297 mm "page" can split long bills into several pieces or feed blank paper.
   - Check this with the long-bill test below (W-41).
2. **Cutter:** "cut after each document" (or "cut at end of job"), not after every page.
3. **Feed before cut:** a small value (about 3–5 mm) so the last line is not cut through.
4. **Cash drawer:** leave disabled. Drawer kick is not part of M2B-1.
5. Print a **Windows test page** (Printer properties › Print test page).
   - If it does not print, fix the driver or USB connection before going further. Behtreen POS cannot print if Windows cannot.

Write down the exact printer name Windows shows. That is what you will choose in Behtreen POS.

## 3. Set up Behtreen POS (administrator)

1. **Settings › Pharmacy profile:** enter the pharmacy name, address, phone, optional licence number and footer text. These are frozen into each sale's receipt at the moment of sale.
2. **Settings › Receipt printer:**
   1. Press **Refresh**.
   2. Choose the XP-T80Q from _Printer (installed in Windows)_.
   3. Keep _Print the receipt automatically after each sale_ on, unless the pharmacy prefers to print on demand.
   4. Press **Save printer**.
3. Press **Print test receipt**.
   - The app reports what the _driver_ said: "accepted", or an error with what to check.
   - "Accepted" only means Windows took the job.
4. **Look at the paper.** Check:
   - all text is readable and black;
   - nothing is cut off at the left or right edge;
   - amounts line up on the right;
   - the cut comes after the footer.
5. Answer _Did the test receipt come out correctly?_
   - **Yes:** the printer shows as "Printer test confirmed".
   - **No:** go to Troubleshooting.
6. **Settings › Receipt layout:** if an edge is clipped, add 1–3 mm of left or right margin. Check the actual-size preview and print another test.
   - The defaults are 80 mm paper, 72 mm printable width, 2 mm top, 4 mm bottom.
   - Use _Large_ text if staff find the receipt hard to read.

## 4. Acceptance tests (record results in WINDOWS_VERIFICATION §D)

Run these on a **test PC or with test data**, not during trading.

| Test                                                       | Expected                                                                                                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Normal sale                                                | Receipt prints within a few seconds; Sale saved panel shows "Receipt: sent to printer".                                            |
| Long bill (≥ 30 lines, long medicine names)                | One continuous strip; names wrap; no clipped amounts; no blank tail; one cut.                                                      |
| Printer switched off / USB unplugged, complete a sale      | Sale saved; "Receipt: print failed" or "check the paper" shown. Switch on, then press **Print again**: prints once.                |
| Paper out, then cover open                                 | Same as above. Note exactly what the driver reports.                                                                               |
| Reprint from Sales history                                 | Prints "REPRINT · COPY 2" with the original amounts. No new sale appears.                                                          |
| App killed while printing (Task Manager, **test PC only**) | After restart the receipt shows "Check the paper". It is never printed again by itself. Choose "It printed" or "It did not print". |
| Wrong printer selected / driver removed                    | Settings shows "Printer not found"; sales still save; receipts wait.                                                               |

## Troubleshooting

| Symptom                                                    | What to check                                                                                                                                         |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| "The selected receipt printer is not installed in Windows" | The name changed or the driver was removed. Reinstall the driver, Refresh, choose it again.                                                           |
| "Windows could not print the receipt"                      | Power, paper, cover, USB cable. Open the Windows print queue and clear stuck jobs. Restart the _Print Spooler_ service if jobs never leave the queue. |
| "The printer did not answer in time … check the paper"     | The spooler or printer hung. Look at the paper before printing again. The app will not reprint by itself.                                             |
| Edges cut off                                              | Add left/right margin in Receipt layout; check the driver's paper width is 80 mm (72 mm printable).                                                   |
| Long receipt split into pieces or lots of blank paper      | Set the driver's paper size to the long roll size (e.g. 3276 mm) and "cut after document".                                                            |
| Faint print                                                | Paper upside down or poor-quality paper; try _Large_ text; check the driver's print density / darkness setting.                                       |

## What is not covered (M2B-1)

- Cash drawer kick.
- Raw ESC/POS mode.
- Urdu or bilingual receipts (D-13).
- Logo images.
- FBR invoice fields (D-02).
- Nothing extra for returns: since M2B-2, return receipts ("RETURN · CASH REFUND") print through the same printer and queue (W-48).
