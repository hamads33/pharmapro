# Windows hardware verification checklist

Everything in this repository has been built and tested on **Linux in a container** (Electron under Xvfb). Nothing has run on Windows, a real barcode scanner or a receipt printer.

This checklist lists what must be proven on the **actual checkout PC** (or an identical one) before:

- **M1 go-live**: real catalog and stock entry by staff;
- **real billing**: M2 sales;
- **receipt printing**: M2.

Each item says how to check it and what counts as a pass. Record the date, PC model, Windows version and the result next to each item.

Status for every item today: **NOT VERIFIED**.

## A. Runtime and data location (needed for M1 go-live)

| #    | Check                                                                                            | How                                                                                             | Pass when                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| W-01 | App starts on the target Windows version (10/11, x64)                                            | Install the build; launch from Start menu                                                       | Sign-in or first-run screen appears; no console errors in DevTools                                                        |
| W-02 | Built-in `node:sqlite` works in the **Windows** Electron build (Q-06)                            | Settings › Diagnostics after first run                                                          | Schema v2, WAL, foreign keys "Enforced", SQLite version shown                                                             |
| W-03 | Database is created in `%APPDATA%\PharmaPro POS\data\` for the signed-in Windows user            | Explorer                                                                                        | `pharmapro.sqlite`, `-wal`, `-shm` files present; no files in Program Files                                               |
| W-04 | Single instance: a second launch focuses the running window and does not open the database twice | Launch twice                                                                                    | One window; no "database is locked" errors                                                                                |
| W-05 | Antivirus / Windows Defender does not lock or quarantine the database or WAL file                | Post 20 purchases while a full scan runs                                                        | No errors; Diagnostics › Check stock ledger reports no differences                                                        |
| W-06 | Restart while idle and while posting (A-09 groundwork)                                           | (a) Restart Windows normally. (b) Kill the app in Task Manager while posting a 50-line purchase | After restart: either the whole purchase or none of it; ledger check passes; the same draft can be re-posted exactly once |
| W-07 | **Power loss** during a write (`synchronous=FULL`, WAL)                                          | Pull the power cable during a purchase post (UPS removed), on the real disk                     | Database opens; `integrity_check` ok; whole purchase or none. Linux SIGKILL tests do not prove this                       |
| W-08 | Upgrade path                                                                                     | Install the next build over this one                                                            | Pre-upgrade snapshot `pharmapro.pre-upgrade-v2-*.sqlite` created before migration 0003; data intact                       |
| W-09 | Disk-full and read-only folder behaviour                                                         | Fill the disk / deny write on the data folder                                                   | Plain-language error; app does not crash; no partial records                                                              |

## B. Display, input and locale (M1 go-live)

| #    | Check                                                                    | How                                          | Pass when                                                                                                       |
| ---- | ------------------------------------------------------------------------ | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| W-10 | Layout at the real screen size and Windows scaling (100 %, 125 %, 150 %) | Compare with `docs/screenshots/desktop/`     | No clipped totals, buttons or table columns; native title bar does not cover the top bar                        |
| W-11 | Fonts render crisply (bundled Inter, ClearType)                          | Visual check at arm's length                 | Amounts and medicine names readable in daylight                                                                 |
| W-12 | Date inputs and dates show dd/mm/yyyy; times in Pakistan time            | Purchase form, history                       | Matches the wall clock in Pakistan                                                                              |
| W-13 | **PC clock and time zone are correct and stay correct**                  | Compare with phone; set Windows to sync time | Expiry decisions use today's real date (an incorrect PC clock would make expired stock look sellable; see R-08) |
| W-14 | Keyboard layout / Urdu IME does not interfere with typing and scanning   | Switch input language to Urdu, scan and type | Search box receives the exact barcode digits; shortcuts F1–F6 still work                                        |

## C. Barcode scanner (M1 go-live for purchase entry; mandatory before billing)

| #    | Check                                                                                   | How                                      | Pass when                                                                                                                    |
| ---- | --------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| W-15 | USB keyboard-mode scanner sends digits + Enter                                          | Settings › Barcode scanner › "Scan here" | Exact code shown, EAN-13/UPC-A detected, check digit valid                                                                   |
| W-16 | 100 consecutive scans of mixed packs at checkout, scanning as fast as possible (BAR-03) | Checkout                                 | No merged, split or lost scans; repeated scans increment the same line                                                       |
| W-17 | Scan while focus is elsewhere (bill line, payment field, a dialog)                      | Checkout                                 | Characters never land in the wrong field (BAR-02); scan goes to search when nothing else is focused                          |
| W-18 | Scan in Products barcode field and purchase "add line" field                            | Back office                              | Barcode attaches to the selected pack size / adds the right line                                                             |
| W-19 | **2D GS1 DataMatrix packs** (DRAP serialization, PRD §3.5)                              | Scan a serialized pack                   | Today the scanner output (with group separators) is **not** matched to a product. Must be solved before billing (D-04, R-07) |
| W-20 | Scanner suffix/prefix configuration documented                                          | Scanner manual                           | Enter suffix on; no prefix; CapsLock state does not change digits                                                            |

## D. Receipt printer and drawer (before receipt printing, M2)

| #    | Check                                                                | How                                 | Pass when                                                                                       |
| ---- | -------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| W-21 | Chosen printer model, driver vs ESC/POS, 58/80 mm (D-05)             | Install driver                      | Test page prints                                                                                |
| W-22 | Print only after the sale is committed (PRT-03)                      | Unplug the printer, complete a sale | Sale saved; print job shows failed; reprint later prints once and creates no second sale (A-04) |
| W-23 | Out-of-paper, cover open, offline                                    | Simulate each                       | Plain message; sale unaffected; retry works                                                     |
| W-24 | Receipt layout: Urdu/English text (D-13), amounts right-aligned, cut | Print a long sale                   | Readable, nothing cut off                                                                       |
| W-25 | Cash drawer kick (if purchased)                                      | Complete a cash sale                | Drawer opens only after commit                                                                  |

## E. Operations (before go-live)

| #    | Check                                                        | How                                                                                | Pass when                                                                         |
| ---- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| W-26 | Sleep / hibernate / lid close with the app open              | Sleep, wake                                                                        | App resumes; session state correct; no duplicate posts                            |
| W-27 | Windows Update restart policy                                | Configure active hours                                                             | No forced restart during opening hours                                            |
| W-28 | Windows account and disk security (Q-12)                     | Dedicated standard user; BitLocker/device encryption if available; screen lock     | Only staff accounts can open the data folder                                      |
| W-29 | Backup and restore of the database (OPS-01/02, M4)           | Use the documented backup on a test PC                                             | Restored copy passes the ledger check and shows the same stock                    |
| W-30 | Performance on the real PC with the real catalog size (D-07) | Run `PERF=1` benchmark (see `docs/M1_RELEASE_REVIEW.md`) and use the app for a day | Scan → bill line below 100 ms, searches below 300 ms, inventory screens below 1 s |
| W-31 | Installer is signed; SmartScreen does not block (D-14)       | Install on a clean PC                                                              | No "unknown publisher" warning                                                    |
