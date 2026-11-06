> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# UX review

## M1 — catalog, inventory and purchasing

**How it was reviewed.**

- The built Electron app was driven by Playwright (`apps/desktop/tests/e2e/screenshots.spec.ts`) under Xvfb on Linux.
- Each run starts from an empty database, completes first-run setup, then seeds a fictional catalog through the **real admin IPC methods** (`tests/e2e/seed.ts`). That means validation, audit and the stock ledger all apply.
- It then walks every new screen. Screenshots are in [`docs/screenshots/desktop/`](screenshots/desktop/) (regenerate with `pnpm screenshots`).

**Not verified:**

- Windows rendering and DPI scaling.
- A physical scanner (scans are typed text + Enter).
- Use by real pharmacy staff.

### Sizes and screens

| Size (content px) | Represents                     | Screens captured                         |
| ----------------- | ------------------------------ | ---------------------------------------- |
| 1024×640          | Window minimum                 | all 16                                   |
| 1366×768          | PRD primary target             | all 16                                   |
| 1366×705          | Maximized on a 1366×768 laptop | 01–05 (setup, checkout states, products) |
| 1600×900          | PRD target                     | all 16                                   |
| 1920×1080         | PRD target                     | all 16                                   |

Screens:

- 01 first-run setup
- 02 checkout ready
- 03 checkout search + 4-line bill
- 04 expired-only item blocked
- 05 products list
- 06 product editor
- 07 purchase entry (scanned lines)
- 08 post confirmation
- 09 inventory by product
- 10 inventory by batch
- 11 adjust stock
- 12 batch history
- 13 opening stock
- 14 users & roles
- 15 activity log
- 16 locked screen

### Workflow walkthrough (automated: `apps/desktop/tests/e2e/m1-workflow.spec.ts`, 10 tests)

| Step                                 | Result                                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fresh install                        | _Create the administrator account_; empty submit shows inline errors; after setup, checkout opens with search focused and "No products in the catalog yet"                            |
| Add product                          | Units Tablet/Strip/Box with integer pack sizes and independent prices; "Use Rs 35.00?" suggestion offered but **not applied** (Q-03); pack barcode assigned to Box                    |
| Duplicate barcode on another product | "Already used by Paramol 500 mg Tablet" before saving; missing pack size → "Enter a whole number"; discarding asks for confirmation                                                   |
| Purchase                             | Scan barcode in the add-line field → line created with **Box (100)**, cursor jumps to Qty; "= 200 tablets" shown live; confirm dialog shows Rs 500.00; detail sheet shows batch B-100 |
| Adjust                               | Remove 3 Tablet, reason Damaged + note; live preview "200 → 197 tablets"; history and activity log both show it                                                                       |
| Checkout                             | Scan → Box line; "paracetamol" + Enter → Strip (default unit, Q-02); unknown barcode → "Barcode not found"; **Complete sale disabled**; stock unchanged (1 Box, 9 Strip, 7 Tablet)    |
| Keyboard                             | Stray typing lands in search; F1 opens shortcuts, Esc returns focus                                                                                                                   |
| Cashier                              | Sign-in with wrong password → one generic message; cashier sees "Viewing only" instead of write buttons; a hand-crafted `saveSupplier` IPC call returns `FORBIDDEN`                   |
| Restart                              | Sign-in required (not setup); purchase still listed                                                                                                                                   |

### Findings and actions (from inspecting the running UI)

| #   | Finding                                                                                                                                              | Action                                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1   | Purchase line grid needed horizontal scrolling at 1024px; line totals were cut off                                                                   | Tightened column widths (min 52rem) and padding; all columns fit at 1024                                 |
| 2   | Product editor "Contains" column truncated the plural ("ta…")                                                                                        | Fixed a width conflict (`w-full` vs `w-16`) in shared inputs; wider column; now "10 tablets 🔒"          |
| 3   | Products list at 1024: medicine names truncated while a mostly-"1" barcode column took space; search placeholder cut off                             | Barcode column hidden below ~1024 content width (the "No barcode" filter remains); shorter placeholder   |
| 4   | Batch table at 1024: two action buttons squeezed the medicine name to "Diclo 5…"                                                                     | Rows open history on click/Enter; the labelled History button appears only on wide screens; Adjust stays |
| 5   | Page headers wrapped the primary action under the description, costing a row at 1024                                                                 | Header keeps title and actions side by side; inventory description shortened                             |
| 6   | Timestamps showed "3:43 am" while the top bar shows "3:43 AM"                                                                                        | One formatter for date-times (Asia/Karachi)                                                              |
| 7   | "Users" table header "Actions" left-aligned over right-aligned buttons                                                                               | Right-aligned                                                                                            |
| 8   | Required-field asterisk was inside the `<label>`, so screen readers announced "Password star"                                                        | Asterisk moved outside the label; `aria-required` carries the meaning                                    |
| 9   | A custom input `id` (brand name) broke its label association                                                                                         | `Field` accepts an explicit id                                                                           |
| 10  | New purchase line did not reliably receive focus after a scan (focus ran before React rendered the row)                                              | The new row autofocuses its Qty field on mount                                                           |
| 11  | **Database bug found by tests:** a first-ever stock decrease on a batch was rejected by SQLite (CHECK evaluated on the would-be-inserted upsert row) | Ledger trigger inserts a zero balance first, then applies the change                                     |
| 12  | Editors reset their state inside effects (lint flagged cascading renders; stale state risk between openings)                                         | Editors remount per opening (`key`) and initialise from props                                            |

### Checked and accepted

- **Checkout is unchanged in layout and speed.**
  - Same search field, result rows, bill panel and keys.
  - The violet strip now reads "Sales not enabled — Catalog and stock are live. The bill is not saved".
  - Scan + Enter performs an immediate lookup instead of waiting for the typing debounce, so fast scanners are not affected.
- **Stock is always shown in pack terms with base units available:**
  - "9 Box, 6 Strip".
  - A tooltip gives "1,860 tablets".
  - Expired stock is shown separately in red ("+50 tablets expired") and is never counted as sellable.
- **Batch status chips are labelled, not only coloured:** "Expired — blocked", "Expires in 71 d", "Sellable", "Empty".
- **Irreversible actions confirm with a summary:** posting a purchase; adjustments preview before → after. Harmless actions (saving a product) do not.
- **Cashier view:**
  - No dead write buttons. A dashed "Viewing only — administrator …" note replaces them.
  - Product details open read-only.
- **Toasts** appear bottom-right for 5 s and never cover the search field. On short screens they can briefly cover the last table row; accepted.

### Known limitations

- At 1024×640 the inventory batch filters wrap to a second row; acceptable at the minimum window size.
- The purchase draft lives in memory until posted (kept while switching screens, lost if the app closes). A saved draft needs a decision about drafts as business records.
- Large catalogs (D-07) have not been measured. Search scans a normalised text column with `LIKE`, which is expected to be fine for a few thousand products. **NOT VERIFIED** on target hardware.

---

# M0 review (historical)

**How it was reviewed:**

- The built Electron app was launched with Playwright's `_electron` driver under Xvfb on Linux, and screenshots were taken of the real running window, resized to each target content size.
- The owner dashboard was served with `vite preview` and captured in Chromium.
- M0 screenshots were moved to [`docs/screenshots/m0-desktop/`](screenshots/m0-desktop/); they show the retired fictional preview catalog.

**Not verified:**

- Real Windows rendering: ClearType, Windows display scaling, native title bar.
- A real barcode scanner and printer.
- Testing with real cashiers.

The scaled sizes below (1280×720 for 150 %) are _simulated_ by setting the window's CSS content size. They are not Windows DPI scaling.

### Sizes inspected

| Size (content px) | Represents                                                  | Desktop screenshots                     |
| ----------------- | ----------------------------------------------------------- | --------------------------------------- |
| 1366×768          | PRD primary target                                          | `1366x768-01…14` (all states and pages) |
| 1366×705          | Maximized window on a 1366×768 laptop (taskbar + title bar) | `1366x705-maximized-01…04`              |
| 1600×900          | PRD target                                                  | `1600x900-01…04`                        |
| 1920×1080         | PRD target                                                  | `1920x1080-01…04`                       |
| 1280×720          | 1920×1080 at 150 % scaling                                  | `1280x720-150pct-01…04`                 |
| 1024×640          | Window minimum (compact layout)                             | `1024x640-min-01…04`                    |

States captured per size:

- `01` empty checkout
- `02` search results plus a 3-line bill
- `03` 9-line bill with a long name, a Rs 14,500 item and an unknown barcode
- `04` payment preview with change due

Additional states at 1366×768:

- shortcuts dialog
- lock screen
- Sales, Inventory, Purchases, Returns, Reports and Sync pages
- Settings › Diagnostics (real DB status)
- Settings › Scanner input test

Dashboard (`screenshots/admin-web/`): overview, sync and API-unreachable states at 1366×768, 1600×900, 1920×1080 and 390×844 (phone).

### Interaction walkthrough (automated: `apps/desktop/tests/e2e/checkout.spec.ts`)

| Step                                                                   | Result                                                                                                           |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| App opens on Checkout with search focused, "Ready to scan" shown       | Pass                                                                                                             |
| Type "para", ↓ to the second result, → to change unit to Tablet, Enter | Line added with the Tablet unit; search cleared and refocused                                                    |
| Scan the same barcode twice (`2900000000014` + Enter)                  | One line, quantity 2 (BAR-03); "Scanned · Updated … × 2"                                                         |
| + button; type quantity 5 + Enter                                      | Quantity updates; focus returns to search (UX-04)                                                                |
| Remove line; Clear bill                                                | Lines removed; empty state; search focused                                                                       |
| Unknown barcode `4006381333931`                                        | "Barcode not found"; nothing added; "Search by name" refocuses search; "Set up new product" disabled with reason |
| Expired-only medicine (`diclo`) + Enter                                | "No eligible stock — only expired batches …"; nothing added                                                      |
| F4 → type 15000 cash                                                   | Change Rs 500.00; **Complete sale disabled** with the M2 explanation; Esc returns to bill and search             |
| Click away, then type letters                                          | Letters land in the search box (no lost scanner input)                                                           |
| F1 → Esc                                                               | Shortcuts dialog opens and closes; focus restored to search                                                      |
| Visit every nav section                                                | Each shows "Not yet implemented" + milestone; Settings › Diagnostics shows the real DB path, WAL, foreign keys   |
| Add item → F6 → F2                                                     | Cart preserved in memory across navigation; Sales still says "No sales recorded"                                 |

### Findings and actions

| #   | Finding (found by inspecting the running UI)                                                                                            | Action                                                                                                                                                     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Capsule products offered a "Tablet" unit                                                                                                | Fixed: the base-unit label comes from the product (Capsule)                                                                                                |
| 2   | Result row stock column truncated "exp. Jun 20…" at 1366                                                                                | Fixed: column widened to 12.5rem, shorter "exp" label                                                                                                      |
| 3   | Top-bar device chips showed only a dot below 1440px, so state relied on colour                                                          | Fixed: state text ("Not set up", "Not verified") shown from 1280px. Below that, dot shapes differ and the full state is in the accessible name and tooltip |
| 4   | At 1024px the cart unit chip and unit price were truncated ("Box · 200 tablet…", "@ Rs 60…")                                            | Fixed: in a narrow cart the unit and price stack under the name; the stepper keeps 32px targets                                                            |
| 5   | **Typed characters were lost** when the cashier clicked away from search and started typing or scanning: focus moved one frame too late | Fixed: synchronous focus in the keydown handler; covered by an E2E test                                                                                    |
| 6   | Payment view showed an amber "Search not focused" warning during a normal step                                                          | Fixed: neutral "Scanning paused during payment"                                                                                                            |
| 7   | Version showed "0.0" (the app was launched via the script, not the app directory)                                                       | Fixed: the E2E launcher starts the app directory like a packaged build; shows v0.1.0                                                                       |
| 8   | Date inputs used US mm/dd/yyyy                                                                                                          | Fixed: Electron locale `en-GB`, so dd/mm/yyyy                                                                                                              |
| 9   | Sync Center heading repeated "not set up"                                                                                               | Fixed                                                                                                                                                      |
| 10  | Dashboard KPI cards stacked one per row on a phone (very long page)                                                                     | Fixed: two per row                                                                                                                                         |
| 11  | Health check crashed on a reachable but un-migrated PostgreSQL (planner resolves the table even in a CASE branch that is not taken)     | Fixed: two-step query; covered by a real-PG test                                                                                                           |

### Checked and accepted

- **Hierarchy at 1366×768:**
  - The search field (56px) is the most prominent control.
  - Total (28px bold) and the dominant "Review payment" button are always visible: the cart list scrolls independently and the totals footer is fixed.
  - With 9 lines at 1366×705 the button stays in view.
- **Long names and large amounts:** "Calcivit-D Forte Effervescent Chewable 600 mg + 400 IU" wraps to two lines in the cart and truncates with a tooltip in results. Rs 33,952.00 and Rs 46,048.00 change fit at every size.
- **No horizontal page scroll** at any size; the dashboard is asserted by test.
- **Honest states:**
  - Printer and Sync show "Not set up" (hollow ring). Scanner shows "Not verified" (amber outline).
  - There is no green "connected" state anywhere.
  - The footer DB status is real data from the main process.
  - Reports and dashboard KPIs show "—", not "Rs 0".
- **Preview marking:**
  - A violet "Checkout preview" strip sits above the search.
  - The footer reads "Preview build (M0) — no sales, stock or receipts are recorded".
  - The payment view carries a "Payment preview" badge.
- **Accessibility basics:**
  - Labelled search combobox with `aria-activedescendant`.
  - Labelled quantity inputs and +/− and Remove buttons.
  - Native `<dialog>` for shortcuts (focus trap, Esc).
  - Visible 2px focus outline.
  - `aria-live` feedback for add/remove messages.
  - Reduced-motion respected.

### Known limitations / to revisit

- A real usability test with cashiers has not been done (PRD §5.1).
- At 1920×1080 the results area is mostly empty for short result lists. That is acceptable, but a later version could add recent or frequent items (needs owner input).
- At 1024px the top bar truncates "Pharmacy profile not set up" and the preview strip text (full text in tooltip/footer). This is acceptable for the minimum size.
- The renderer JS bundle is ~800 kB minified (React, zod, icons). It loads from local disk, so this is not a concern now; measure on target hardware (D-07).
- Windows-specific rendering, DPI scaling and title-bar overlap: **NOT VERIFIED** (no Windows machine available).
