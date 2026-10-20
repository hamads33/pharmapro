# Decisions pending

Items the PRD marks **DEFERRED** (§11), plus questions raised while building M0. Nothing below has been decided in code. Where the scaffold touches one, it shows a placeholder and cites the ID.

## From PRD §11

| ID   | Open question                                                  | Where M0 references it                                                |
| ---- | -------------------------------------------------------------- | --------------------------------------------------------------------- |
| D-01 | Province / licence type (pharmacy vs medical store)            | Settings › Pharmacy profile "Licence number" hint                     |
| D-02 | FBR POS / digital-invoicing applicability, tax rules           | Cart "Discount / tax: Not configured"; receipt sample                 |
| D-03 | DRAP retailer Track & Trace process and API                    | `Gs1Parser` interface only (`packages/domain/src/barcode.ts`)         |
| D-04 | Scanner model, data mode, GS1 payload handling                 | Scanner status "Not verified"; scan-burst thresholds are placeholders |
| D-05 | Printer model, 58 vs 80 mm, driver vs ESC/POS, cutter          | Printer status "Not set up"; `ReceiptPrinter` interface only          |
| D-06 | Starting product database and stock import format              | Products empty state                                                  |
| D-07 | Catalog size and workstation specs (performance)               | Not measured                                                          |
| D-08 | Cash-only vs card/wallet/split/credit (udhar)                  | Payment preview: "Card / wallet — Not decided (D-08)"                 |
| D-09 | Prescriptions, controlled medicines, qualified-person approval | Not represented                                                       |
| D-10 | Discount limits, pricing policy, return acceptance rules       | Returns page notice; no discount UI                                   |
| D-11 | Supplier ledger depth, opening balances                        | Suppliers empty state                                                 |
| D-12 | Cloud host, region, SLA, retention, backup destination         | None; API runs locally only                                           |
| D-13 | English/Urdu UI, bilingual receipts                            | English only; receipt sample notes it                                 |
| D-14 | Installer signing and auto-update                              | No installer yet                                                      |
| D-15 | Dashboard availability and remotely editable settings          | Dashboard is read-only                                                |

## Raised during M0 (need owner input before M1/M2)

| #    | Question                                                                                                                                                                      | Current placeholder                                                                                           |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Q-01 | **Keyboard map.** Approve or change F1 help, F2 search, F4 payment, F6 sales, Esc back/clear, ←/→ unit (PRD §5.4 lists them as proposals)                                     | Implemented as proposed and labelled "Proposed key map" in the app                                            |
| Q-02 | **What unit a barcode scan adds.** Pack barcodes usually identify a box, but many sales are strips or tablets. Should a scan add the box, the product's default unit, or ask? | Preview: the barcode maps to its pack unit (Box); name search uses the product's default unit (usually Strip) |
| Q-03 | **Can the price per strip/tablet be derived from the box price?** Or is it set per unit?                                                                                      | Preview: each unit has its own price                                                                          |
| Q-04 | **Clear bill** without confirmation (harmless in preview). For real bills: confirm, offer undo, or require a reason?                                                          | No confirmation in preview                                                                                    |
| Q-05 | **Pharmacy and product name.** The app is called "PharmaPro POS" after the repository. Confirm the product name and the pharmacy's display name                               | "PharmaPro" / "Pharmacy profile not set up"                                                                   |
| Q-06 | **SQLite driver.** Keep built-in `node:sqlite` (no native build) or switch to `better-sqlite3` (more mature) before M2?                                                       | `node:sqlite`, wrapped in one module (see ARCHITECTURE.md)                                                    |
| Q-07 | **Quantity limit per line.** 999 is a UI safety cap, not a business rule                                                                                                      | 999                                                                                                           |
| Q-08 | **Low-stock and near-expiry thresholds** (e.g. 90 days)                                                                                                                       | Preview flags only; dashboard label says "90 days" as a placeholder                                           |
