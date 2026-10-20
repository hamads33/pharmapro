# Decisions pending

Items the PRD marks **DEFERRED** (§11), plus questions raised while building M0 and M1. Except for the provisional approvals listed below, nothing here has been decided in code; where the app touches an item it uses a placeholder and cites the ID.

## From PRD §11

| ID   | Open question                                                  | Where M0 references it                                                |
| ---- | -------------------------------------------------------------- | --------------------------------------------------------------------- |
| D-01 | Province / licence type (pharmacy vs medical store)            | Settings › Pharmacy profile "Licence number" hint                     |
| D-02 | FBR POS / digital-invoicing applicability, tax rules           | Cart "Discount / tax: Not configured"; receipt sample                 |
| D-03 | DRAP retailer Track & Trace process and API                    | `Gs1Parser` interface only (`packages/domain/src/barcode.ts`)         |
| D-04 | Scanner model, data mode, GS1 payload handling                 | Scanner status "Not verified"; scan-burst thresholds are placeholders |
| D-05 | Printer model, 58 vs 80 mm, driver vs ESC/POS, cutter          | Printer status "Not set up"; `ReceiptPrinter` interface only          |
| D-06 | Starting product database and stock import format              | Manual product entry and opening stock (no import yet, see Q-18)      |
| D-07 | Catalog size and workstation specs (performance)               | Not measured                                                          |
| D-08 | Cash-only vs card/wallet/split/credit (udhar)                  | Payment preview: "Card / wallet — Not decided (D-08)"                 |
| D-09 | Prescriptions, controlled medicines, qualified-person approval | Not represented                                                       |
| D-10 | Discount limits, pricing policy, return acceptance rules       | Returns page notice; no discount UI; per-unit prices only (Q-03)      |
| D-11 | Supplier ledger depth, opening balances                        | Supplier contact records only; no payables ledger                     |
| D-12 | Cloud host, region, SLA, retention, backup destination         | None; API runs locally only                                           |
| D-13 | English/Urdu UI, bilingual receipts                            | English only; receipt sample notes it                                 |
| D-14 | Installer signing and auto-update                              | No installer yet                                                      |
| D-15 | Dashboard availability and remotely editable settings          | Dashboard is read-only                                                |

## Approved provisionally by the owner (before M1)

| #    | Decision                                                                                                                                   | Implemented as                                                                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q-01 | Keep the existing keyboard map; preserve normal text input and accessibility                                                               | Unchanged F1/F2/F4/F6/Esc/arrows. F-keys never navigate away while another field is being typed in; stray letters on Checkout go to the search box                     |
| Q-02 | A barcode maps to a specific product **and** selling unit; manual search uses the configured default unit; no unit pop-up after every scan | `product_barcodes(code → product_id, unit_id)` with a DB-level guarantee that the unit belongs to the product; each product has a `default_unit_id`                    |
| Q-03 | Box, strip and tablet prices are independent; proportional prices may be offered as editable suggestions, never silently enforced          | Each unit has its own `price_paisa`. The editor shows "Use Rs X?" from the nearest priced unit; nothing changes until clicked. Price changes are kept in price history |

## Still open from M0

| #    | Question                                                                                            | Current placeholder                                                        |
| ---- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Q-04 | **Clear bill** without confirmation. For real bills (M2): confirm, offer undo, or require a reason? | No confirmation (bill is not saved in M1)                                  |
| Q-05 | **Pharmacy and product name.** Confirm "PharmaPro POS" and the pharmacy's display name              | "PharmaPro" / "Pharmacy profile not set up"                                |
| Q-06 | **SQLite driver.** Keep built-in `node:sqlite` or switch to `better-sqlite3` before M2?             | `node:sqlite`, all access via `electron/main/db/*` (see ARCHITECTURE.md)   |
| Q-07 | **Quantity limit per bill line.** 999 is a UI safety cap, not a business rule                       | 999 (bill); purchases/adjustments allow up to 1,000,000 units per line     |
| Q-08 | **Near-expiry and low-stock thresholds**                                                            | Near expiry = 90 days (global constant); low stock = per-product threshold |

## Raised during M1 (need owner input; none blocks M1 writes)

| #    | Question                                                                                                                                                                   | Current behaviour                                                                                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Q-09 | **Password policy.** Is "8+ characters, any characters" acceptable? Should cashiers use a short PIN for fast switching instead?                                            | 8+ characters for every role; scrypt-hashed; 5 failures → 60 s lockout                                            |
| Q-10 | **Expiry eligibility.** Sell through the printed expiry date, or stop N days earlier (some pharmacies stop at month start)?                                                | Eligible through the expiry date (month-only input = last day of month); blocked from the next day                |
| Q-11 | **Lost administrator password.** If the only admin forgets their password there is no in-app recovery. Accept "always keep two admins", or build an offline recovery code? | No recovery path; first-run screen advises adding a second administrator. Admins can reset other users' passwords |
| Q-12 | **Workstation security.** Windows account per staff member, auto-login, disk encryption? The SQLite file is not encrypted                                                  | App-level sign-in only; DB file protected only by Windows file permissions                                        |
| Q-13 | **Idle auto-lock.** Lock the screen after N minutes without activity?                                                                                                      | Manual "Lock" only                                                                                                |
| Q-14 | **Cost and margin.** Should cost be tracked per batch for valuation/margin reports (FIFO vs average)?                                                                      | Purchase and opening-stock costs are stored per line; no valuation or margin calculation                          |
| Q-15 | **Correcting a posted purchase / supplier returns.** Purchases are immutable; mistakes are fixed with audited adjustments. Is a formal "purchase return" document needed?  | Adjustments only                                                                                                  |
| Q-16 | **Opening stock window.** Allow opening-stock entries at any time, or only during initial setup?                                                                           | Allowed any time for admins; every entry is audited with a mandatory source note                                  |
| Q-17 | **Duplicate detection.** Products are unique by brand + strength + dosage form. Is that the right identity (e.g. different manufacturers of the same brand)?               | Enforced uniqueness on (brand, strength, form), case-insensitive                                                  |
| Q-18 | **Catalog import (D-06).** Is there a supplier/distributor product list to import, and in what format?                                                                     | Manual entry only (with "Save & add another", which copies the unit layout)                                       |
