> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Architecture (M0 – M5, with the M4C deployment kit)

This document records the consequential technical choices made in M0 (scaffold), M1 (local catalog, inventory and purchasing) M2A (offline checkout and sales engine), M2B-1 (Windows thermal receipt printing), M2B-2 (returns and refunds) and M3A (offline-first cloud database sync), and why. Product scope lives in `PRD.md`. Open product decisions are in `DECISIONS_PENDING.md`.

## Monorepo

- **pnpm workspaces** with exact pinned versions (`save-exact`). Internal packages are consumed as **TypeScript source** (`exports` point at `src/*.ts`); each app's bundler compiles them. This avoids a build step and stale `dist/` folders for shared code.
- Versions were chosen for stability, not novelty: Electron 38, React 19.2, Vite 7, Tailwind CSS 4.1, Fastify 5, zod 4, TypeScript 5.9, Vitest 3, ESLint 9, Playwright 1.56. Newer majors existed (TypeScript 7, Vite 8, Electron 44). They were not adopted in a first scaffold.
- One ESLint flat config at the root. Renderer code is **forbidden to import `electron` or `node:*`** (lint rule plus `tests/architecture.test.ts`).

## Desktop (apps/desktop)

```text
Renderer (React, sandboxed, no Node)   window.pharmacy.<method>(input?)  ->  { ok, data } | { ok:false, error }
        │                                                         ▲
        ▼ preload (CJS, contextBridge): one function per method, forwards at most ONE input
Main process
  ├─ ipc.ts        dispatch(): trusted-frame check → zod input validation → access check against the
  │                main-process session (public / signed_in / admin) → handler → zod output validation
  ├─ handlers.ts   wires each contract method to a service; no business logic
  ├─ services/     auth, catalog, suppliers, purchasing, inventory, sales, drafts, clock, profile,
  │                printing/ (driver boundary, Windows-driver adapter, queue), ledger
  │                (only stock writer), audit, devices (interfaces only), sync (outbox count only)
  ├─ db/           node:sqlite connection, migration runner, query/transaction helpers, migrations
  └─ security.ts   BrowserWindow webPreferences, trusted-origin check
```

- **Tooling:** `electron-vite` builds main (ESM), preload (**CommonJS**, required for sandboxed preloads) and renderer (Vite + React + Tailwind v4).
- **Window security:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `webviewTag: false`. New windows are denied. Navigation away from the app origin is blocked, and every permission request is denied. The renderer has a CSP: production allows only bundled code and assets, with `connect-src 'none'`. A single-instance lock keeps a second app copy from opening the same database (C-02).
- **IPC surface:** 76 methods declared once in `packages/contracts` (`IPC_METHODS` = channel + access level, `IPC_SCHEMAS` = zod input/output). Every call returns an envelope `{ ok: true, data } | { ok: false, error: { code, message, fieldErrors? } }`.
  - `public`: app/db/device/sync status, `getAuthState`, `setupFirstAdmin` (works only while no user exists), `signIn`.
  - `signed_in`: catalog/stock/purchase/sales reads, checkout lookup, **completing a cash sale**, the user's own bill draft, clock status, receipt printing (print, retry, reprint, resolve an uncertain print, list jobs), the pharmacy profile (read), own password, sign-out. There is no price-override or discount method at all (D-10).
  - `admin`: every catalog/stock/purchase write (`saveProduct`, `saveSupplier`, `postPurchase`, `recordOpeningStock`, `postAdjustment`), user management, audit log, stock integrity check, `confirmClock`, printer setup/settings/preview/test print/confirmation and the pharmacy profile (write).
  - Inputs are validated in the main process even though the renderer validates too. Unexpected errors are logged in main and reported as a generic `INTERNAL` message (no stack traces, UX-11).
  - Tests cover the full matrix: signed-out callers reach only public methods; a cashier is `FORBIDDEN` on every admin method and nothing is written; a deactivated user loses access on the next call.
- **Packaging (M4B):** electron-builder NSIS x64 installer (`electron-builder.yml`): per-user, no elevation, `deleteAppDataOnUninstall: false`, everything bundled by electron-vite (no runtime `node_modules`). Development switches (`PHARMAPRO_USER_DATA_DIR`, simulated printer, insecure secret store, http sync, E2E hooks) are ignored when `app.isPackaged` (packaged smoke test). **Not configured:** code signing (no certificate), Electron fuses, auto-update.

### Local database

- **Driver: Node's built-in `node:sqlite`** (in Electron 38's Node 22, SQLite 3.50).
  - _Why:_ no native addon, so no per-Electron-ABI rebuild, no `electron-rebuild` in CI, and the same driver in Vitest (plain Node) and in Electron. This removes the most common source of broken Electron + SQLite setups on Windows.
  - _Trade-off:_ `node:sqlite` is still marked experimental upstream (a startup `ExperimentalWarning` is printed). All access is wrapped in `electron/main/db/sqlite.ts`, so moving to `better-sqlite3` later is a contained change. Kept for M2A per the review recommendation (Q-06); Windows checks W-02/W-06/W-07/W-32 are the acceptance gate.
- **Location:** `app.getPath('appData')/PharmaPro POS/data/pharmapro.sqlite` (Windows: `%APPDATA%\PharmaPro POS\data\`). Tests override this with `PHARMAPRO_USER_DATA_DIR`, which packaged builds ignore.
- **Connection pragmas:** `journal_mode=WAL`, `synchronous=FULL` (durability of completed sales over write speed), `foreign_keys=ON` and `busy_timeout=5000`.
- **Migrations:** `database/sqlite/migrations/NNNN_name.sql`, bundled at build time via `import.meta.glob`.
  - Each migration runs in its own `BEGIN IMMEDIATE` transaction. A failure rolls it back and the app shows a plain-language error instead of crashing.
  - SHA-256 checksums detect edited history.
  - A database written by an unknown, newer version is refused rather than modified.
  - Before upgrading an existing database, a consistent snapshot is taken with `VACUUM INTO` (not a raw file copy).
  - **Table rebuilds (M2B-2):** a migration whose first lines contain `-- migrate:foreign-keys-off` runs with `PRAGMA foreign_keys=OFF` (set outside the transaction, as SQLite requires) so a referenced table can be rebuilt the documented way (create new → copy → drop → rename). Before COMMIT the runner runs `PRAGMA foreign_key_check` and rolls back if any reference is broken; foreign keys are switched back on in all cases.
- **Schema:** `0001_foundation` (M0: `schema_migrations`, `app_meta`), `0002_catalog_inventory` (M1), `0003_sales` (M2A), `0004_printing` (M2B-1), `0005_returns` (M2B-2) and `0006_sync_journal` (M3A, generated). See _Catalog and stock model_ and _Sales engine_ below.

### Offline authentication and roles (AUTH-01..03)

- **Credentials:** scrypt (N=2^15, r=8, p=1, 16-byte salt, 32-byte key) from Node's `crypto`; stored as `scrypt$N$r$p$salt$hash` so parameters can be raised later. No native addon. Verification uses `timingSafeEqual`; unknown usernames spend the same hashing time.
- **First run:** with zero users the app shows _Create the administrator account_. `setupFirstAdmin` checks "no users" inside the same transaction as the insert, so it can never create a second "first" admin.
- **Session:** held only in the main process (one session; one counter, C-02). The renderer never sends a user id or role. Each IPC call re-reads the user row, so deactivation takes effect immediately. _Lock_ signs out and shows the sign-in screen; a new sign-in remounts the workspace, so the next person does not inherit the previous bill.
- **Lockout:** 5 consecutive failures lock the account for 60 s (persisted, audited). One generic message for bad username or password.
- **Roles:** `admin` (all writes, users, activity log) and `cashier` (sign in, checkout lookup, read catalog/stock/purchases). The last active admin cannot be deactivated; nobody can deactivate themselves. Admins can reset staff passwords (audited).
- **Known limit:** the SQLite file itself is not encrypted. Someone with Windows-account or disk access could edit it outside the app; triggers and the audit log protect against application bugs, not a hostile local administrator. Windows account security and BitLocker are the protection (WINDOWS_VERIFICATION W-71; BACKUP_ENCRYPTION.md); the same holds for the main backups.

### Catalog and stock model (migration 0002)

```text
products ─┬─ product_units (integer base_units_per_unit, own price_paisa; exactly one base unit)
          ├─ product_barcodes (code PK → product + unit of THAT product)
          └─ product_price_history (append-only)
suppliers ── purchases ── purchase_items ──┐
opening_stock_entries ─────────────────────┼─▶ stock_movements (append-only ledger) ──trigger──▶ stock_balances (CHECK ≥ 0)
stock_adjustments ─────────────────────────┘          │
stock_batches (product + batch_no unique, one expiry) ◀┘
users ── audit_log (append-only)
```

Rules enforced by the database itself (tested in `db/schema.test.ts`), not only by services:

| Rule                                                                                         | Mechanism                                                                           |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Money in integer paisa, quantities in integer base units                                     | `STRICT` tables with `INTEGER` columns; architecture test forbids REAL/FLOAT        |
| One base unit per product; pack factors ≥ 1                                                  | partial unique index on `base_units_per_unit = 1`; `CHECK`                          |
| Sellable unit has a price                                                                    | `CHECK (is_sellable = 0 OR price_paisa IS NOT NULL)`                                |
| Barcode unique and bound to a unit of the same product                                       | `code` primary key; composite FK `(unit_id, product_id)`                            |
| Default unit belongs to the product                                                          | deferred composite FK                                                               |
| Batch number has one expiry per product; batch identity immutable                            | `UNIQUE (product_id, batch_no)`; update/delete triggers                             |
| Stock never negative                                                                         | `stock_balances.quantity_base CHECK (≥ 0)`, maintained only by the movement trigger |
| Movement's running balance is correct                                                        | trigger aborts on `balance_after_base` mismatch                                     |
| Ledger, posted purchases, opening stock, adjustments, audit log, price history are immutable | `BEFORE UPDATE/DELETE` triggers raise                                               |

Service-level rules (with field-level error messages):

- A unit's pack size is **locked once stock was recorded in that unit**, and the base unit cannot be replaced once it exists; removing a unit deactivates it. History keeps both the unit quantity and the base quantity.
- Duplicate products (same brand + strength + form, case-insensitive) and duplicate SKUs are refused.
- Purchases: supplier must be active; invoice number unique per supplier; invoice date not in the future; batches already expired cannot be received; a known batch number with a different expiry is refused.
- Opening stock: an expired batch may be counted only with an explicit acknowledgement; it is never eligible for sale.
- Adjustments: reason code + note (≥ 3 chars) required; reasons are tied to direction (_damaged/lost/expired disposal_ only remove, _found_ only adds); never below zero.
- **Transactions and idempotency:** each posting (purchase, opening stock, adjustment) runs in one `BEGIN IMMEDIATE` transaction together with its movements and audit entry. The client generates a `requestId` once per form; re-sending the same request returns the original result (`alreadyPosted`/`alreadyRecorded`), and re-using it with different content is a `CONFLICT`. Tests force a mid-transaction failure and verify nothing is left behind.
- **Eligibility and FEFO:** "today" is the Asia/Karachi calendar date. A batch is eligible through its expiry date (Q-10). `allocateFefo()` in `@pharmapro/domain` picks earliest eligible expiry first; M1 uses it for tests and M2 will use it at sale time.
- **Checkout lookup (read-only):** `checkoutLookup` first tries an exact barcode (→ product **and** unit, Q-02); then a GS1 element string (2D DataMatrix, see below) or a GTIN stored in another length (EAN-13 vs GTIN-14/UPC-A); then reports unknown barcodes without guessing (CAT-03); then ranks name/generic/strength matches (brand prefix > brand contains > generic). Results include only sold, priced units and eligible (non-expired) stock. A lookup never writes.

### Sales engine (migration 0003, M2A)

```text
renderer bill (saleId from the moment the bill starts)
   │ saveCheckoutDraft (debounced 300 ms; flushed before Lock)  ──▶ sale_drafts (one per user)
   │ completeSale { saleId, lines[price seen, pinned batch, packs], cash tendered, expected total }
   ▼
SalesService.complete — ONE BEGIN IMMEDIATE transaction:
   replay check (same saleId: same payload → original sale; different → CONFLICT)
   owner check (a draft held by another user → FORBIDDEN)
   clock guard (PC clock went back → BLOCKED)
   validate lines against the CURRENT catalog (price changed → CONFLICT, never re-priced)
   totals in integer paisa; expected total must match; cash ≥ total
   allocate: pinned lines from their scanned batch, other lines FEFO over what is left
   receipt counter +1  ──▶ sales ── sale_items (snapshots) ── sale_allocations ──▶ stock_movements(kind 'sale', −qty)
                              ├─ sale_item_codes (GTIN + serial, UNIQUE)              └─trigger─▶ stock_balances (≥ 0)
                              ├─ payments (cash, tendered, change)
                              ├─ print_jobs (status pending, frozen receipt JSON)
                              └─ outbox_events (sale.completed, pending, frozen JSON)
   delete the draft; audit 'sale.complete'
```

- **Atomicity:** every row above is written in the same transaction, or none is. Tests kill a real process (SIGKILL) between stock movements, just before `COMMIT` and right after it: nothing partial survives, and a retry with the same `saleId` completes exactly once.
- **Idempotency:** the client generates `saleId` when the bill starts and keeps it through drafts, locks and restarts. `sales.id` is that id, so a double click, a lost IPC answer or a retry after a crash returns the stored sale (`alreadyCompleted: true`) with zero writes. Two OS processes completing the same id at once record it once (test).
- **Line snapshots:** brand, strength, form, generic name, unit label, pack factor, base-unit plural and unit price are copied into `sale_items`; later catalog edits never change a past sale. `CHECK`s enforce `base_quantity = quantity × factor` and `line_total = quantity × unit price`; the header enforces `total = subtotal − discount + tax` (both 0 in M2A) and `change = tendered − total ≥ 0`.
- **FEFO and pinned batches:** unpinned lines use `allocateFefo` (earliest eligible expiry first, spanning batches when needed). Lines from a 2D scan carry the batch printed on the pack and are sold from that batch only. Lines of the same product never count the same stock twice. Expired batches are never allocated; the refusal message says how much stock is expired.
- **Receipt numbers:** `<prefix>-<6-digit counter>`, e.g. `7C54-000123`. The prefix is the first 4 hex digits of this installation's random id; the counter lives in `sequences` and moves only inside the sale transaction, so refused or rolled-back sales leave **no gaps**. A trigger forbids moving it backwards. Format is provisional (Q-19).
- **Immutability:** `sales`, `sale_items`, `sale_allocations`, `sale_item_codes` and `payments` refuse UPDATE/DELETE. `print_jobs` and `outbox_events` keep their payload forever; only delivery fields (status, attempts, errors, timestamps) may change. Movement kinds are constrained: `sale` must be negative, `opening`/`purchase` positive.
- **Print jobs:** a `pending` job (copy 1) with the frozen receipt document — including a snapshot of the pharmacy identity — is written with every sale. Printing happens afterwards (see _Receipt printing_).
- **Outbox:** one `sale.completed` event per sale (`UNIQUE(event_type, aggregate_id)`), ordered by `seq`, with a self-contained JSON payload (lines, allocations, serials, payment). Nothing sends it until M3; `getSyncStatus` reports the real pending count while the state stays `not_configured`.
- **Drafts (unfinished bills):** one row per user in `sale_drafts`, keyed by the user and holding the `saleId`. Saved on every change (debounced), flushed before Lock (the lock is refused if the bill cannot be saved), restored at sign-in with prices and stock refreshed (lines whose product is no longer sold are dropped and listed). Another user signing in sees only "X has an unfinished bill" and can neither read, overwrite, discard nor complete it (service checks + tests). Completing a sale deletes its draft in the same transaction; a late debounced save of a completed bill is refused. Clearing a bill on purpose asks for confirmation and is audited (`sale.draft_discard`).
- **Clock guard:** `app_meta.clock_high_water_utc` is advanced by every audited action (never moved back except by `confirmClock`). If the PC clock is more than **10 minutes behind** it, completing sales returns `BLOCKED` and checkout shows "Sales paused" until an administrator confirms the clock (audited with the previous value and a note). **Limits:** offline there is no trusted time. The guard cannot detect a clock that was already wrong before the first record, nor a forward jump (which only makes stock look expired sooner, the safe direction); after a forward mistake is corrected, the guard pauses sales until an admin confirms. Windows automatic time sync (W-13) remains the primary control.
- **GS1 / 2D DataMatrix:** `parseScan` in `@pharmapro/domain` is a pure, separately tested adapter. It accepts 1D codes and GS1 element strings with a symbology prefix (`]d2`, `]C1`, `]Q3`, `]e0`), FNC1 as ASCII 29, or the bracketed human-readable form. It extracts GTIN (01), expiry (17, `00` day = month end), batch (10) and serial (21), validates the GTIN check digit and refuses unknown AIs, over-long fields, duplicate AIs with different values and variable fields that may have swallowed a missing separator. The catalog then requires: the GTIN matches a barcode (any of its 14/13/12/8-digit spellings); the batch was received for that product with the **same** expiry; the pack is not expired; the serial was not already sold. Any failure is a `scan_problem` with a reason, never a guess. Keyboard-wedge scanners usually send the group separator as **Ctrl+]**, which the search box converts to ASCII 29.
- **Roles:** cashiers and admins complete sales. Prices come only from the catalog (no override path exists); stock adjustments remain admin-only.

### Receipt printing (migration 0004, M2B-1)

Confirmed hardware: **Xprinter XP-T80Q**, USB, 80 mm paper, Windows. **Physical printing is not verified** (no Windows PC or printer in the build environment); see `docs/PRINTER_SETUP.md` and `WINDOWS_VERIFICATION.md` §D.

```text
renderer ──IPC──▶ PrintService (main) ──▶ PrinterDriver
  (asks only)       │ print_jobs / print_attempts      ├─ ElectronPrinterDriver: installed Windows driver,
                    │ printer_settings / pharmacy_profile│   hidden sandboxed window, page = 80 mm × content height
                    └─ receiptHtml() (@pharmapro/domain)  └─ SimulatedPrinterDriver: tests / dev only
```

- **Boundary:** the renderer never touches OS printing. It calls IPC methods (`printJob`, `reprintSale`, `previewReceipt`, …); the main process renders, prints and records. The preview is the exact HTML document sent to the driver, shown in a sandboxed `srcdoc` iframe without scripts.
- **Receipt layout:** `receiptHtml()` in `@pharmapro/domain` is pure and unit-tested.
  - **Content:** pharmacy identity; receipt no.; Pakistan date/time; cashier; numbered items with wrapped names and a right-aligned, non-wrapping amount column (tabular digits); TOTAL; cash; change; item/unit count; footer; "REPRINT · COPY n" / "TEST RECEIPT · NOT A SALE" banners.
  - **Ink:** black only.
  - **Escaping:** every user string is HTML-escaped.
  - **Settings:** 80/58 mm, printable width (72 mm for XP-T80Q), whole-mm margins, normal/large text.
- **Windows driver adapter:**
  1. Loads the HTML in a hidden, sandboxed `BrowserWindow`.
  2. Measures the content.
  3. Calls `webContents.print({ silent: true, deviceName, pageSize: { width: 80 mm, height: content + 1 mm }, margins: none })`.

  The result is one continuous page with no page breaks. It **refuses an empty or unknown printer name**, because Chromium would otherwise silently use the Windows default printer. Raw ESC/POS was not implemented (DECISIONS D-05a). The same page preparation renders to PDF in the review E2E to check width, wrapping and single-page output.

- **Lifecycle** (`print_jobs.status`): `pending → processing → completed | failed | uncertain`.
  - **Claim, then print, then record.** The claim (status `processing`, attempt +1, an open `print_attempts` row) is committed **before** the driver is called. The result is recorded in a second transaction afterwards.
  - **Crash.** A crash, power loss or a failed result write leaves `processing`. At startup, and before any queue operation, such jobs become **`uncertain`**: "may or may not have printed — check the paper".
  - **No silent retry.** `uncertain` and `failed` jobs are **never retried automatically**. A person presses _Print again_, or answers _It printed_ / _It did not print_ (audited).
  - **Timeout.** A driver that does not answer within 45 s is also `uncertain`.
  - **Repeated requests.** Driver calls are serialised: one receipt at a time. Repeated requests for one job are refused while it is queued or printing.
  - **Database guards.** Triggers keep payloads frozen, forbid deleting jobs and attempts, and keep a `completed` job completed.
- **Reprints** are new jobs (`sale_reprint`, copy ≥ 2) carrying the **original** payload. They require the original to be completed.
  - **Idempotent:** keyed by a client request id, so a double click makes one copy.
  - **Audited:** each reprint writes `receipt.reprint`.
  - **Never touches sales:** they never write to sales, payments or stock (those tables are immutable anyway). Tests compare row counts before and after.
- **Auto-print:** after `completeSale` commits (and only for a new sale, not an idempotent replay), the handler starts the print in the background. The sale response does not wait for the printer. The panel polls the job status. Pending jobs left from earlier runs are **not** printed automatically at startup.
- **Honest status:**
  - **not set up:** no printer is chosen.
  - **error:** the printer is not installed, the printer list cannot be read, the last print failed, or a receipt is uncertain.
  - **not verified:** a printer is chosen but nobody has confirmed a test print on paper.
  - **ready ("Printer test confirmed"):** only after an administrator confirmed a test receipt on paper on that printer, and the latest attempt was accepted.
  - **Simulated:** the simulated printer is always labelled as such and can never be confirmed.
- **Limits:**
  - Driver "completed" means the spooler accepted the job, not that paper came out.
  - Electron 38 reports neither printer status nor the default printer on Windows.
  - Some failures (paper out) may only appear as a job stuck in the Windows queue. This surfaces as the 45 s timeout ("check the paper").
  - All of this must be characterised on the real XP-T80Q (W-23, W-45).

### Returns and refunds (migration 0005, M2B-2)

- **Separate immutable records; the sale never changes.** One return = one `BEGIN IMMEDIATE` transaction writing `returns` (header, return no. `PREFIX-R000001` from its own gapless sequence), `return_items` (snapshot copied from the ORIGINAL `sale_items`: names, unit, base units, unit price), `return_allocations` (which sold batch allocation each returned base unit is attributed to), `return_item_codes` (returned GS1 serials), `refunds` (cash; only for `kind = 'refund'`), `quarantine_lots`, optional immediate `dispose` dispositions, a `return_receipt` print job, a `return.completed` outbox event (pending; not sent before M3) and audit rows. All return tables have no-update/no-delete triggers.
- **Never more returned than sold:** service checks per line plus DB triggers `return_items_within_sold` (per sale line, across all returns; also checks product and unit match) and `return_allocations_within_sold` (per sold batch allocation). `return_item_codes.sale_item_code_id` is UNIQUE, so a serial can be returned once.
- **Deterministic provenance:** `allocateReturn()` (`@pharmapro/domain`) attributes a return to the sale's own allocations in sale (FEFO) order — expiry, batch no., id — skipping what earlier returns already took. A multi-batch sale returned in parts always gives the same answer.
- **Money:** refund per line = quantity × original unit price in integer paisa (M2A sales have no rounding, discount or tax). The renderer sends `expectedRefundPaisa`; a mismatch is `CONFLICT`. Sales with a discount or tax are `BLOCKED` until Q-38 is decided. `inventory_only` returns have no refund row and `refund_paisa = 0` (CHECK).
- **Idempotency:** the client generates `returnId` when the form opens. The payload hash excludes the id, the confirmation flag and the password; a repeat returns the saved return (`alreadyCompleted`), a different payload with the same id is `CONFLICT`. Proven in-process, with two OS processes, and with SIGKILL mid-transaction / before COMMIT / after COMMIT.
- **Authorisation:** every return needs an administrator: `{mode:'self'}` for a signed-in admin, or `{mode:'administrator', username, password}` checked by `AuthService.verifyAdministrator` (same scrypt timing protection and lockout as sign-in; failures audited as `auth.authorization_failed`). `recorded_by` and `authorized_by` are both stored; when they differ the authoriser gets a `return.authorize` audit row.
- **Quarantine, not stock.** Returned goods never touch `stock_balances`. A `quarantine_lots` row is held per returned allocation. Only an administrator can record a disposition (`dispose`, `return_to_supplier`, `release_to_stock`). A release:
  - requires the owner policy flag `app_meta.returns_release_enabled = '1'` (default `'0'`; switching it on requires the admin to confirm owner approval, audited) — otherwise `BLOCKED`;
  - is refused (`CONFLICT`) for opened / damaged / expired / not-inspected lots, serialized lots (also a DB trigger), expired batches and disabled products;
  - requires all four inspection checks, stores them as JSON, and appends a positive `return_release` stock movement (new movement kind; `stock_movements` was rebuilt in 0005 to allow it, with `qty > 0` enforced). Each disposition is idempotent by `requestId`.
- **Printing:** return receipts reuse the M2B-1 queue (`print_jobs` rebuilt with `return_id` and kinds `return_receipt` / `return_reprint`; copy numbers are per document). `returnReceiptHtml()` renders "RETURN · CASH REFUND" or "RETURN · NO REFUND". A print failure never affects the return.
- **Reconciliation:** `checkStockIntegrity` now also returns `returnsProblems` (over-returns, refund ≠ lines or payment record, provenance ≠ quantity, quarantine and release movements that do not add up).

### Cloud sync (M3A): change capture, upload, guarantees

**Source of truth.** Local SQLite stays the operational source of truth. Only the desktop originates inventory and financial changes; the cloud stores what the desktop sent and never edits it; the dashboard is read-only. The renderer has no network or database access to the cloud; the main process talks HTTPS to the API, and the desktop holds **no cloud database credentials**, only its own device token.

**Data coverage (audit).** Every business table was inventoried before writing sync code. The existing `outbox_events` (M2A/M2B-2) only carried `sale.completed` and `return.completed`; catalog, suppliers, purchases, opening stock, adjustments, batches, movements, dispositions, price history, users and audit were not covered. M3A therefore does not build on the outbox; it captures **rows**:

| Synced (28 tables, `SYNC_TABLES` in `packages/contracts/src/sync.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Not synced (and why)                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| users (id, display name, role, active, timestamps only), products, product_units, product_barcodes (incl. deletes), product_price_history, suppliers, stock_batches, purchases, purchase_items, opening_stock_entries, stock_adjustments, stock_movements, sales, sale_items, sale_allocations, sale_item_codes (without the raw scan text), payments, returns, return_items, return_allocations, return_item_codes, refunds, quarantine_lots, quarantine_dispositions, audit_log, outbox_events (content only), pharmacy_profile, app_meta (`receipt_prefix`, `returns_release_enabled` only) | `users.username`, `password_hash`, `failed_attempts`, `locked_until` (credentials/lockout); `payload_hash` columns (local idempotency); `sale_drafts` (unfinished bills); `stock_balances` (derived — the cloud recomputes); `sequences`, `schema_migrations`; print jobs/attempts/printer settings (this PC's hardware); other `app_meta` keys (clock guard) |

**Change capture = a journal written by triggers.** Migration `0006_sync_journal.sql` is **generated** from `SYNC_TABLES` by `scripts/sync-schema.ts` (a test fails if the committed file drifts). For every synced table an `AFTER INSERT` trigger (and `AFTER UPDATE` / `AFTER DELETE` for mutable tables) inserts into `sync_journal(seq AUTOINCREMENT, event_id, table_name, op, row_key, data JSON, origin, created_at)` **inside the same transaction as the business write**: a sale and its journal rows commit or roll back together, no service code was changed, and future write paths are covered automatically. Update triggers fire only when a synced column other than `updated_at` changes (a failed sign-in does not create a users event). Journal rows are immutable; only acknowledged rows can be pruned (trigger); `acked_seq` can only move forward to an existing event (trigger).

**Initial sync of existing installations (snapshot + replay).** The same migration first inserts one `snapshot` event per existing row of every synced table (dependency order, then primary key), then records `snapshot_through_seq`. Because the migration runs in one `BEGIN IMMEDIATE` transaction on a single-writer database, the snapshot is a consistent checkpoint, and every later change is captured live after it. The upload is therefore a deterministic replay with these guarantees: (1) every row that existed at upgrade time is sent exactly once as a snapshot event with its original id, receipt/return number and amounts; (2) every later change is sent in commit order; (3) nothing is regenerated or recomputed (no new invoice numbers, no recomputed movements). The upload is resumable: progress is just `acked_seq`. A pre-upgrade `VACUUM INTO` copy is taken as for every migration. Measured: 123,766 snapshot rows in ~1 s.

**Upload protocol (`/sync/v1`, protocol 1, table spec 1).** The engine (`services/cloud/engine.ts`, main process) reads ≤ 500 events / ≤ 1.5 MB in `seq` order and POSTs them with `Authorization: Bearer <deviceId>.<secret>`. Event: `{seq, eventId, table, op, key, data, origin, createdAt}`. The cloud (`apps/api/src/sync/service.ts`):

- validates the envelope and **every row against the table spec** (strict columns, types, safe integers, ≤ 64 KB per event, op allowed for the table, key = row key); identifiers in SQL come only from the spec, so a payload cannot address another table or column;
- ingests the batch in **one PostgreSQL transaction**, locking the installation row (concurrent retries serialise);
- requires **contiguous sequences**: a batch may overlap what is stored (retries) but not leave a gap (`409 sequence_gap` with `expectedSeq`); within a batch seqs must be consecutive;
- treats overlapping events as duplicates only if their SHA-256 payload hash is identical; a different payload under a stored seq or event id is `409 event_conflict`;
- writes the immutable `sync_events` log (no update/delete trigger) and projects into `store_<table>`: immutable tables insert once (a later different version is a conflict), mutable tables upsert only when the incoming `seq` is newer, deletes apply only to older versions;
- commits, then answers `acceptedThroughSeq`. The desktop advances `acked_seq` **only** from this answer, in one local transaction (and marks the M2A/M2B-2 outbox events of that range `sent`).

Retry and failure handling: lost response → resend → duplicates recognised → one effect. Network down / 5xx / timeout (30 s) → `offline`, exponential backoff 5 s → 5 min ±20 %. Rejected / conflicting / unsupported-version events → kept locally, recorded server-side in `sync_rejected_events`, retried every 15 min, shown with what to do. Revoked or unknown credential, cloud behind the desktop's acknowledgements (e.g. cloud restored from an old backup), installation mismatch → stop, no automatic retry. The engine is single-flight, yields between batches (`setImmediate`), uses timers that never keep the app alive, and touches SQLite only for a few small statements per batch: measured checkout p95 11.5 ms while uploading 140k events (2,030 events/s).

**Cloud consistency.** Stock balances are **never taken from the desktop**: `store_batch_balances` is computed in the cloud from accepted movements; if a movement's `balance_after_base` disagrees, or a batch would go negative, or movements arrive out of id order, a row is written to `sync_integrity_issues` (the data is flagged, never silently corrected). Returned stock stays in `store_quarantine_*`, separate from batch balances. Replays never change historical effects (immutable inserts, hash-checked duplicates).

**Reconciliation.** "Compare with cloud" (Sync Center) works only when nothing is pending: the desktop computes 17 metrics from SQLite in one read transaction (counts and sums of sales, sale lines, payments, returns, refunds, movements, on-hand stock from the _operational_ `stock_balances`, a SHA-256 digest of every non-zero batch balance, quarantine held, purchases, products, batches, audit) and the cloud computes the same metrics independently from the projections in one `REPEATABLE READ` snapshot, plus cloud-only identities (sale total = payments; lines = subtotal and count; refund = lines = payment record; batch balance = movement sum and ≥ 0; dispositions ≤ lot; event count = acknowledged seq; no integrity issues). Results are stored on both sides. `GET /sync/v1/status` and `/health` report `not_enrolled | receiving | stale | revoked | inconsistent`, `initialSyncComplete` and the last reconciliation, so the dashboard can never present partial or inconsistent data as current (stale after 30 min without data).

**Device security.**

- Pairing: an operator runs `pnpm --filter @pharmapro/api sync:admin pair` on the server → one-time code `XXXX-XXXX-XXXX` (~60 bits, 15 min, single use, only its hash stored). An administrator enters the cloud address and code in the Sync Center. Pairing attempts are rate-limited (5 failures / 15 min per address and overall).
- One pharmacy, one checkout installation: the first pairing binds the cloud to the desktop's `installation_id`; a different installation is refused; only one device may be active (unique index).
- Device secret: 256-bit random, only SHA-256 stored server-side, constant-time comparison; every request is authenticated; a revoked device is refused immediately (also re-checked inside the ingestion transaction).
- On the desktop the token is stored encrypted with Electron `safeStorage` (**Windows DPAPI**, bound to the Windows user). Linux "basic_text" storage counts as unavailable; packaged builds refuse to pair without OS protection. Development/tests may use a clearly labelled insecure store (`PHARMAPRO_INSECURE_SECRET_STORE=1`, ignored when packaged).
- HTTPS is required (`http://` only to loopback in development, `PHARMAPRO_ALLOW_HTTP_SYNC=1`, ignored when packaged); redirects are refused; URLs with credentials/query are refused.
- Rotation: `POST /sync/v1/rotate` issues a pending secret; the old one keeps working until the new one is first used, which promotes it — a crash in between never locks the device out. Revocation: `sync:admin revoke active`. Re-pairing after revocation continues the same stream (`expectedSeq`).
- Sync endpoints expose no generic database or file access; the only unauthenticated endpoints are pairing (rate-limited) and freshness status (no business data).

### Backup and recovery (M4A, migration 0007)

- **Backups** (`services/backup/`).
  - `VACUUM INTO` from a read-only SQLite connection in a **worker thread**, so checkout keeps committing. WAL mode gives the copy exactly the committed state, including pages still in `-wal`.
  - The copy goes to `<userData>/backups` (outside `data`) as `.partial`. The sync credential is removed with `secure_delete` and `VACUUM` (no bytes left in free pages), and the copy is switched to journal mode DELETE.
  - The copy is then checked: `integrity_check`, `foreign_key_check`, stock = movements, sales = payments, returns = refunds. Only after that is it renamed into place, with a JSON manifest (sha256, size, schema version, totals).
  - Scheduled (interval, default 24 h) and manual. Retention by count and size never deletes the newest checked or restore-tested copy, a staged restore, or files the app did not write. An optional verified extra copy goes to another folder. `backup_settings` holds the settings and last outcome (local only, never synced).
- **Restore test.**
  1. Copy into a new temp folder and verify the checksum.
  2. Open it as the app would, migrating with the current migrations.
  3. Reconcile the ledger and compare totals with the manifest.
  4. Record the result in the manifest.
- **Restore.**
  - Staged by an active administrator _of the backup_ (verified against the copy) plus typing `RESTORE`. This works even when the live database is damaged. Five wrong attempts lock for 5 minutes.
  - Applied at the next start, before the database opens (`restore-apply.ts`), in recorded, resumable phases. The live DB and its `-wal`/`-shm` are _moved_ to `replaced-databases/<time>`.
  - The live database is never replaced while the app runs, and never deleted.
- **Startup.**
  - `PRAGMA quick_check` refuses a damaged file before any migration. The renderer's "cannot start" screen shows the reason and a restore panel (public IPC: status, stage, cancel, restart).
  - Pre-upgrade copies go to the backup folder. The upgrade does not run if the copy cannot be written.
- **Cloud rollback recovery.**
  - `acked_seq` may move back only through an armed `rewind_to` in the same transaction, and only if every event in the range is still in the journal (trigger).
  - `resendToCloud` (admin + password) asks the cloud for its `acceptedThroughSeq` and rewinds; the same events are sent again.
  - Re-pairing already refuses a cloud that is ahead of the desktop.
- **Backup privacy (M4B).** The backup folder is created/tightened to 0700 and every backup and manifest is 0600 on POSIX; on Windows the per-user `%APPDATA%` ACL applies (Node cannot set ACLs).
- **Encrypted second copy (M4B, migration 0008, Q-68/Q-69).** `portable-crypto.ts` runs in a worker: scrypt (N=2^17, r=8, p=1) → master key; HKDF-SHA256 per file; AES-256-GCM in 1 MiB chunks with the header hash, chunk index and last-chunk flag as AAD; a key-check HMAC separates a wrong passphrase from damage; KDF parameters are bounded on decrypt. The master key is stored DPAPI-protected in `backup_settings.encryption_key` and removed from every backup. Q-72: a copy leaving the PC is never unencrypted. Without a passphrase or a readable key the copy is refused before the drive is touched; stale `.ppbak.partial` files from an interrupted copy are removed by the next run; plaintext `.sqlite` copies left by older versions are counted (`extra.plainCopies`, readiness `backup_plain_copies`) but never deleted by the app; a success recorded before the current passphrase does not count as a protected copy. The copy fails closed when the key is unreadable or the USB folder's parent is missing, and is never called redundancy when on the same device (`stat.dev`). `importEncrypted` (public IPC, first-run screen) decrypts to `.partial`, inspects it and only then adds it as an `imported` backup; restoring still needs the backup's administrator.
- **Sync history archive (M4B, migration 0009, Q-67).** Pruning moves acknowledged events older than 30 days into `sync_journal_archive` (gzip JSON + SHA-256, append-only by trigger) in the same transaction. `resendToCloud` restores missing events from it inside one transaction after checking the checksum, that the archive holds exactly `from_seq..to_seq` once each with distinct event ids, and that any event still in the journal has the same id; otherwise it refuses and changes nothing.
- **Sync batching (M4B).** A full upload batch is trimmed to end before the last `sales`/`returns` header, so a sale or return and its lines always travel in one batch.
- **Readiness** (`services/readiness.ts`, Settings › Diagnostics). Only checks made on this computer can pass. Windows, hardware, HTTPS staging and cloud backups stay pending, and production is always "prohibited".

### Renderer

- React state only; there is no router dependency, because pages switch on in-memory state.
- **Sync Center** (`pages/SyncCenterPage.tsx`): live status (2 s local poll), pending changes, last success, acknowledged/latest sequence, initial-upload progress, actionable errors, Sync now, Compare with cloud, and admin-only pairing / credential replacement / disconnect. The status bar chip and footer follow the background sync.
- **Feature folders:** `features/checkout`, `products`, `suppliers`, `purchases`, `inventory`, `sales`, `printing`, `returns` (New return / Saved returns / Returned stock), `settings`, `shared` (product picker, expiry parsing). Shared UI primitives live in `components/` (`ListTable`, `Dialog` with `center`/`sheet` variants, form fields with inline errors, `ConfirmDialog`, `Toast`, `Chip`, `AdminOnly`).
- **Data access:** `lib/bridge.ts` (`call()` returns the envelope) and `lib/useIpcQuery.ts` (reloads on input change, keeps previous data while loading, ignores stale answers). Editors are remounted with a `key` per opening instead of resetting state in effects.
- **M0 preview catalog removed.** Checkout now reads the SQLite catalog via `checkoutLookup`; an architecture test asserts the preview file is gone and the renderer contains no SQL.
- **Role-aware UI:** cashiers see read-only screens with an "Administrator only" note in place of write buttons; the main process enforces the same rule independently.
- Cart math uses `@pharmapro/domain`: integer paisa and integer base-unit conversion. The cart reducer is pure and unit-tested. Since M2A the bill carries its `saleId`, pinned batches and scanned packs; `useCheckoutSession` owns draft persistence, completion, the clock status and the last completed sale (shown until the next scan).
- Keyboard model:
  - Global F-keys: F1 shortcuts, F2 search, F4 payment (cash field focused; Enter completes), F6 sales. F6 never navigates away while another input is being edited. F4 reads the live bill, so a scan immediately followed by F4 is never ignored.
  - Stray printable keys on Checkout are redirected **synchronously** into the search box, so scanner characters are not lost.
  - Other inputs never have focus stolen from them.

## Cloud API (apps/api)

- Fastify 5.
  - `config.ts` validates the environment with zod. Errors name the variable but never echo values, so secrets do not reach logs.
  - Production requires `DATABASE_URL`.
- `GET /health/live` is liveness only.
- `GET /health` actually queries PostgreSQL with a timeout:
  - It returns `200 ok` only when the DB answers. Otherwise it returns `503 degraded` with `not_configured`, or with `down` plus a generic message.
  - Connection strings and stack traces are never returned.
  - `checks.sync` reports data freshness (M3A) or `not_configured`.
- CORS allows only the configured dashboard origins, with credentials, `GET`, and `POST` (owner sign-in, password and two-step verification endpoints only).
- **PostgreSQL migrations:** plain SQL in `database/postgres/migrations`, run by `src/db/migrate.ts`. It uses a session advisory lock, runs each migration in its own transaction, and verifies checksums. The CLI is `pnpm db:pg:migrate`. `0002_sync.sql` (M3A, generated from `SYNC_TABLES`) adds the sync tables and `store_*` projections with indexes on every `*_id` column.
- **Sync routes** (`src/routes/sync.ts`): `POST /sync/v1/enroll`, `POST /sync/v1/batches` (2 MB body limit), `GET /sync/v1/device`, `POST /sync/v1/rotate`, `POST /sync/v1/reconcile`, `GET /sync/v1/status`. Operator CLI: `src/admin-cli.ts` (`pair`, `devices`, `revoke`, `status`, `rejected`). bigint columns are parsed as safe JavaScript numbers.
- **No ORM** was introduced. The PRD does not freeze one, and plain SQL keeps the M3 sync schema explicit. Revisit if query volume grows.
- **Owner routes** (`src/routes/owner.ts`, M3B), all `Cache-Control: no-store`:
  - Session: `POST /owner/v1/auth/login | logout | password-token | change-password`, `GET /owner/v1/auth/me`. These are the only owner writes; an architecture test fails if another appears.
  - Reports (GET only, each in one `READ ONLY REPEATABLE READ` transaction, so every figure on a page comes from one snapshot): `overview`, `sales[/:id]`, `reports/series`, `reports/top-medicines`, `reports/cashiers` (403 unless `OWNER_CASHIER_REPORTS=1`), `inventory/products[/:id]`, `inventory/batches`, `inventory/movements`, `purchases[/:id]`, `suppliers`, `returns[/:id]`, `quarantine`, `sync`. Ranges are validated (dates, from ≤ to, ≤ 1,100 days, daily series ≤ 400 days), pages are bounded (≤ 100 rows), and all sums are computed in PostgreSQL in integer paisa.
- **Owner auth** (`src/owner/auth.ts`, migration `0003_owner_dashboard.sql`): separate `owner_accounts` (never the desktop users or their hashes); scrypt passwords of ≥ 12 characters; a 256-bit session value in an `HttpOnly; SameSite=Strict; Secure` cookie, only its SHA-256 stored; 8 h idle / 7 d absolute expiry; CSRF token = HMAC(`OWNER_SESSION_SECRET`, session) in `x-csrf-token`, plus a required `x-requested-with` header and Origin check on every POST; lock after 5 failures for 15 minutes and 10 sign-in attempts per address per 15 minutes (per-address limits are kept in PostgreSQL, `0005_rate_limits.sql`, so restarts do not reset them; addresses are stored hashed); generic error for unknown accounts; one-time setup/reset tokens (hash stored, 30 minutes) issued by the operator CLI; `owner_audit` records sign-ins, failures, lockouts, password changes.
- **Reporting rules** (`src/owner/reports.ts`): days are the desktop's Karachi `business_date`; refunds count on the return's business date; net = gross − cash refunds; inventory-only returns are counted but move no money. Sellable = batch not expired on Karachi today and product active; returned stock is held in quarantine lots and is never on hand or sellable. Valuation = weighted-average receipt cost per batch × on hand, rounded per batch; batches with a cost-less receipt are reported as unvalued. Every response carries data status: freshness from M3A, overridden to "inconsistent" when the live accounting checks (cached 60 s) fail.
- **Owner two-step verification (M4A, `0004_owner_mfa.sql`, `owner/totp.ts`).**
  - RFC 6238 TOTP (SHA-1, 30 s, 6 digits, ±1 step); the last used step is stored, so a code works once.
  - Secrets are AES-256-GCM encrypted with `OWNER_MFA_KEY`. Ten recovery codes are stored as HMAC hashes.
  - Sign-in with MFA on: the password yields a 5-minute, 5-attempt challenge (`/auth/mfa/verify`). Wrong codes count toward the account lockout, and a correct password alone does not reset that count (M4B).
  - Mandatory in production (Q-70, `OWNER_MFA_REQUIRED`): until the owner enrols, report routes answer 403 `mfa_enrollment_required` and the dashboard shows the enrolment gate; disabling MFA is refused.
  - Enable needs the password plus a working code. Disable, new recovery codes and password change need the password AND a code.
  - Enabling or disabling revokes other sessions. Operator reset is CLI-only and audited.
- **Least privilege (`database/postgres/roles.sql`).** The API runs as a role with row privileges only (no DDL, cannot disable triggers, cannot change `schema_migrations`); migrations run as the owner.
- **Cloud verification (`sync/verify.ts`).** `sync:admin verify` and `scripts/recovery/` (pg_dump test restore into a scratch DB, desktop-backup comparison). `recoveryReport` (Q-66) compares a desktop backup's journal with the cloud's event log and returns `same_history | cloud_has_newer_records | cloud_missing_records | histories_diverged | different_installation`, always with `activationAllowed: false`.
- **Durable attempt limits (`routes/attempt-limiter.ts`, M4B).** One atomic upsert per failure into `api_attempt_limits(bucket, sha256(key), hits, until)`; used for owner sign-in, two-step codes, password tokens and device pairing. In-memory fallback only without a database.
- **Security headers** on every response (nosniff, frame-deny, no-referrer, CSP `default-src 'none'` for API responses); HSTS only when `OWNER_COOKIE_SECURE` is on.
- **Deployment kit (`deploy/`, M4C).** Not run on a real server: see `docs/runbooks/POSTGRES_DEPLOYMENT.md`.
- Build: esbuild bundles to `dist/`. Runtime dependencies stay in `node_modules`.

## Organization, branches and counters (M6A)

- **One branch, one writer.** Each desktop database belongs to exactly one branch (`branches.is_local`) and is that branch's only writer. Under the approved Option A, it runs on the main checkout PC.
- **Ownership by location.** Existing records belong to the branch because they live in its database.
- **Roles.** Organization administrators (`users.role = admin`) work at every branch; branch managers and cashiers work only where `user_branch_roles` grants it.
- **Cloud sync is unchanged until M6D.**

See [adr/ADR-M6.md](adr/ADR-M6.md) and [M6_DEPLOYMENT_OPTION_A.md](M6_DEPLOYMENT_OPTION_A.md).

## Commercial licensing (M5)

Full description: [M5_LICENSING_ARCHITECTURE.md](M5_LICENSING_ARCHITECTURE.md); security: [M5_LICENSE_SECURITY.md](M5_LICENSE_SECURITY.md).

- `packages/licensing`: signed entitlement format v1 (Ed25519 over exact payload bytes), device identity, licence keys, offline requests, licence states, clock guard. No private key; architecture tests forbid signing code in the desktop.
- `apps/license-server` + `database/license`: a separate Fastify app and PostgreSQL database (vendor admins with mandatory TOTP, customers, licences, installations, activation requests, transfers, append-only audit). The pharmacy cloud API cannot reach it and vice versa.
- `apps/license-admin`: vendor-only portal.
- Desktop: `services/licensing` (device key via the same SecretStore as sync, files under `<userData>/license`, gate in `handlers.ts` for setup / new sales / new purchases only), IPC `getLicenseStatus`, `activateLicenseOnline`, `createActivationRequest`, `importLicense`, `requestLicenseTransfer`, `refreshLicense`; error code `LICENSE_REQUIRED`. Build-time policy in `services/licensing/policy.ts` (installed builds: advisory).

## Owner dashboard (apps/admin-web)

- Vite + React 19 + Tailwind 4, sharing tokens with the desktop through `@pharmapro/ui/theme.css`. Static files; it talks only to the owner API with `credentials: 'include'` and never holds a database credential.
- Hash router (`src/lib/router.ts`) keeps filters, pages and the open drawer in the URL. `useQuery` keeps the last result visible while reloading.
- Pages: Overview, Sales (history + receipt drawer), Reports (day/week/month, top medicines, cashiers placeholder), Inventory (medicines, expiry, movements, product drawer), Purchases (+ suppliers), Returns (+ returned stock), Sync & data health, Account (change password).
- A data-health banner on every page polls `/owner/v1/sync` each minute: red for inconsistent, amber for stale or revoked. "Last contact" is never presented as "online".
- Pakistan time and PKR everywhere (`src/lib/format.ts`); no figures are shown offline, signed out or while loading (skeletons only).
- Read-only by construction: the API client has only `apiGet` and `apiPost`, and `apiPost` is allowed only for `/owner/v1/auth/*` (architecture test DASH-04).

## Design system

- Tokens in `packages/ui/src/theme.css`:
  - Off-white canvas, white surfaces, cool neutrals, and one deep-teal accent (`accent-600 #0e766b`, 5.6:1 on white).
  - Semantic ok/warn/danger colours, and a distinct violet reserved for "Preview".
- The Inter variable font is bundled locally (SIL OFL 1.1) because the desktop must work offline.
- Status indicators differ in **shape**, not just colour: hollow ring for not set up, half-filled amber for not verified, solid for ready, ringed red for error. There is deliberately **no "connected" state** in the shared contract.

## Testing layers

| Layer                  | Tool                                                                     | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain/contracts       | Vitest                                                                   | money/units/barcode rules; expiry parsing (MM/YYYY → month end), Karachi "today", FEFO; contract shapes; every write method is admin-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Desktop main           | Vitest (Node, real in-memory SQLite + real migrations + real dispatcher) | migrations; DB-level invariants; auth (hashing, first-run, lockout, roles, resets); full authorization matrix; catalog rules (barcode uniqueness, unit locks, price history); checkout lookup; purchase posting, idempotency, duplicate invoice, expired/batch-expiry refusal, rollback on invalid line and on a forced mid-transaction DB failure; opening stock; adjustments; FEFO against real batches; ledger reconciliation                                                                                                                                                                                                                                                    |
| Desktop renderer logic | Vitest                                                                   | bill reducer against real-catalog types; product form conversion and price suggestions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Desktop E2E            | Playwright `_electron`                                                   | first-run setup → product with units/prices/barcode → duplicate barcode refused → supplier → scanned purchase posted → stock by batch → audited adjustment → checkout barcode/name lookup (read-only) → cashier sees no write controls and a hand-made IPC write is `FORBIDDEN` → data survives restart                                                                                                                                                                                                                                                                                                                                                                             |
| API                    | Vitest + `fastify.inject`                                                | config validation; health for none/down/up (real PG); CORS; PG migrations (real PG)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Dashboard              | Vitest + RTL; Playwright (real API + PostgreSQL)                         | sign-in gate; sign-in, sales, reports, inventory, purchases, returns, keyboard access, stale/inconsistent banners, sign-out; no horizontal scroll at 4 sizes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| M2A sales              | Vitest + Playwright                                                      | FEFO and cross-batch sales, pack conversion, insufficient/expired stock with zero writes, gapless receipts, payment maths, price/total conflicts, idempotent and concurrent completion (in-process and two OS processes), SIGKILL mid-sale / before commit / after commit, draft isolation and crash survival, v2→v3 upgrade, DB-level immutability, audit attribution, clock rollback, GS1 pinned batches and serials; ledger fuzz includes sales; E2E walkthrough of the cashier flow                                                                                                                                                                                             |
| M2B-1 printing         | Vitest + Playwright                                                      | receipt formatting (content, escaping, wrapping rules, reprint/test banners, format validation); queue lifecycle with a simulated driver: auto-print after commit, failure + manual retry, repeated requests, serial order, timeout → uncertain, resolve printed / not printed, restart recovery (in-process and SIGKILLed child process), pending jobs not auto-printed at startup, DB failure during claim and during result recording, idempotent reprints of the original payload, authorization and audit, honest health; v3→v4 upgrade; E2E of settings, preview, auto print, failure, uncertain, reprint, cashier rights; Chromium print-to-PDF of real and 40-line receipts |
| M2B-2 returns          | Vitest + Playwright                                                      | full/partial/mixed-unit/multi-batch returns, prior partial returns, remaining-quantity limit, expected-refund conflict, idempotent replay and conflict, concurrent same/different returns, forced DB failure rollback, admin authorisation (self, counter credentials, non-admin credentials, lockout), inventory-only returns, quarantine and dispositions (policy off, condition, expiry, serial, inspection, idempotent, over-quantity), GS1 serial return and duplicate refusal, discount/tax block, raw-SQL attacks, return receipt print/reprint/failure; SIGKILL and two-process tests for returns; v4→v5 upgrade; E2E walkthrough and screenshots at four sizes             |
| M3A cloud sync         | Vitest (real PostgreSQL 16 + file-backed SQLite) + Playwright            | generated-schema drift; v5→v6 snapshot upgrade; API: pairing, rate limit, idempotent/overlapping/gap/out-of-order/conflicting batches, malicious and malformed events, version mismatch, auth/revocation, rotation, concurrent retries, mid-ingestion crash, cloud stock flags; end-to-end engine ↔ HTTP API: initial sync of history, offline sales, lost responses, cloud crash + restart, SIGKILL before send / after cloud answer, two uploader processes, cloud restored from older backup, revocation and re-pairing, rotation, tamper detection, multi-day backlog, reconciliation; opt-in benchmark; Sync Center E2E + screenshots                                          |
| M1 release review      | Vitest + Playwright                                                      | seeded randomized ledger reconciliation (≈1,800 ops); SIGKILL crash recovery on a real DB file; hostile input and write attribution; opt-in 6,000-product benchmark and in-app scan latency; UI-preservation invariants at four sizes (see `docs/M1_RELEASE_REVIEW.md`)                                                                                                                                                                                                                                                                                                                                                                                                             |
| Repository             | Vitest                                                                   | renderer import isolation; main never imports renderer code; preview catalog removed; renderer writes no SQL; secure webPreferences; read-only dashboard; no REAL/FLOAT money columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
