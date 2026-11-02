# Pharmacy POS feature-gap review

Compared PharmaPro with what Pakistani retail pharmacies expect from a POS. Each feature is
marked **Built**, **Built in this pass**, or **Needs a decision**. A decision is needed when a
feature changes money handling, the synced data or legal records, so it is not built without
the owner's approval.

## Built (before this pass)

| Area       | What exists                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------- |
| Checkout   | Barcode / GS1 scan, search by brand or generic, units (box / strip / tablet), FEFO batches, held bills, cash change |
| Returns    | Return against a receipt, manager approval, return receipt, returned stock to quarantine                            |
| Purchasing | Suppliers, purchase invoices with batch and expiry, opening stock, stock adjustments                                |
| Inventory  | Stock by batch, low stock, near-expiry and expired batches, stock integrity check                                   |
| Printing   | 80/58 mm thermal receipts, print queue with honest status, reprints marked as copies                                |
| Counters   | Multi-counter LAN (M6B), shifts with opening float and variance approval                                            |
| Owner      | Cloud sync, owner web dashboard with MFA, backups (local, USB, encrypted)                                           |
| Reports    | Overview, sales / stock and expiry / supplier PDFs with logo, A4 invoice                                            |
| Data entry | Built-in DRAP price list, tablet / strip / box template                                                             |
| Accounts   | Roles, branch roles, audit log, lockout, remember me, admin recovery phrase                                         |

## Built in this pass

- **Reorder list** (Reports, administrators). Lists medicines that are out of stock, below their reorder level, or will last under 14 days at the last 30 days' sales rate. Suggests a quantity (30 days of sales, at least twice the reorder level, minus stock on hand). Shows the last supplier and an estimated cost from the last purchase price. Exports as a PDF grouped by supplier.
- **Receipt designer**: logo, header and policy notes, QR code, which lines to show, compact spacing.
- **Customers and credit (khata)** (approved later): customers with credit limits, on-account sales, payments, return credits, append-only ledger. Kept on the pharmacy PC; cloud sync pending decision V-8.

## Needs a decision (not built)

| Feature                                  | Why it needs a decision                                                                                  | Suggested default                                                                                    |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Discounts and price override** (D-10)  | Changes the sale totals, the receipt, returns and cloud reports. D-10 is still open.                     | Percentage or fixed discount per bill, admin or manager approval above a limit, always printed       |
| **Card / JazzCash / Easypaisa payments** | The payment schema and sync are cash-only. Split tender changes the drawer count and the shift variance. | Add the method and a reference number. No gateway integration; the cashier confirms on the terminal. |
| **Controlled-drugs register**            | A legal record. Its format must match what the provincial drug inspector expects.                        | Schedule flag on products. Prescriber, patient and CNIC captured at sale. Printable register.        |
| **Prescriptions**                        | Stores patient data (privacy). Needs retention rules.                                                    | Optional photo or notes per sale, kept locally, never synced                                         |
| **GST / sales tax on receipts**          | Most retail medicines are exempt or tax-inclusive. Rates depend on FBR registration.                     | Off by default. Per-product tax category when the pharmacy is registered.                            |
| **Purchase orders to suppliers**         | The reorder list covers what to buy. Formal POs add a workflow and status.                               | Turn the reorder list into a PO PDF per supplier                                                     |
| **SMS / WhatsApp receipts**              | Needs a paid provider and consent                                                                        | Later, with the cloud                                                                                |

Each row can be built as a separate milestone after approval, using the suggested default.
