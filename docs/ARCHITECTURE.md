# Architecture (M0 + M1)

This document records the consequential technical choices made in M0 (scaffold) and M1 (local catalog, inventory and purchasing), and why. Product scope lives in `PRD.md`. Open product decisions are in `DECISIONS_PENDING.md`.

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
  ├─ services/     auth, catalog, suppliers, purchasing, inventory, ledger (only stock writer), audit
  ├─ db/           node:sqlite connection, migration runner, query/transaction helpers, migrations
  └─ security.ts   BrowserWindow webPreferences, trusted-origin check
```

- **Tooling:** `electron-vite` builds main (ESM), preload (**CommonJS**, required for sandboxed preloads) and renderer (Vite + React + Tailwind v4).
- **Window security:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `webviewTag: false`. New windows are denied. Navigation away from the app origin is blocked, and every permission request is denied. The renderer has a CSP: production allows only bundled code and assets, with `connect-src 'none'`. A single-instance lock keeps a second app copy from opening the same database (C-02).
- **IPC surface:** 30 methods declared once in `packages/contracts` (`IPC_METHODS` = channel + access level, `IPC_SCHEMAS` = zod input/output). Every call returns an envelope `{ ok: true, data } | { ok: false, error: { code, message, fieldErrors? } }`.
  - `public`: app/db/device/sync status, `getAuthState`, `setupFirstAdmin` (works only while no user exists), `signIn`.
  - `signed_in`: catalog/stock/purchase reads, checkout lookup, own password, sign-out.
  - `admin`: every write (`saveProduct`, `saveSupplier`, `postPurchase`, `recordOpeningStock`, `postAdjustment`, user management, audit log, stock integrity check).
  - Inputs are validated in the main process even though the renderer validates too. Unexpected errors are logged in main and reported as a generic `INTERNAL` message (no stack traces, UX-11).
  - Tests cover the full matrix: signed-out callers reach only public methods; a cashier is `FORBIDDEN` on every admin method and nothing is written; a deactivated user loses access on the next call.
- **Electron fuses / code signing / auto-update** are not configured. They belong with installer packaging (M4, D-14).

### Local database

- **Driver: Node's built-in `node:sqlite`** (in Electron 38's Node 22, SQLite 3.50).
  - _Why:_ no native addon, so no per-Electron-ABI rebuild, no `electron-rebuild` in CI, and the same driver in Vitest (plain Node) and in Electron. This removes the most common source of broken Electron + SQLite setups on Windows.
  - _Trade-off:_ `node:sqlite` is still marked experimental upstream (a startup `ExperimentalWarning` is printed). All access is wrapped in `electron/main/db/sqlite.ts`, so moving to `better-sqlite3` later is a contained change. **Revisit before M2** when sales depend on it.
- **Location:** `app.getPath('appData')/PharmaPro POS/data/pharmapro.sqlite` (Windows: `%APPDATA%\PharmaPro POS\data\`). Tests override this with `PHARMAPRO_USER_DATA_DIR`, which packaged builds ignore.
- **Connection pragmas:** `journal_mode=WAL`, `synchronous=FULL` (durability of completed sales over write speed), `foreign_keys=ON` and `busy_timeout=5000`.
- **Migrations:** `database/sqlite/migrations/NNNN_name.sql`, bundled at build time via `import.meta.glob`.
  - Each migration runs in its own `BEGIN IMMEDIATE` transaction. A failure rolls it back and the app shows a plain-language error instead of crashing.
  - SHA-256 checksums detect edited history.
  - A database written by an unknown, newer version is refused rather than modified.
  - Before upgrading an existing database, a consistent snapshot is taken with `VACUUM INTO` (not a raw file copy).
- **Schema:** `0001_foundation` (M0: `schema_migrations`, `app_meta`) and `0002_catalog_inventory` (M1). See _Catalog and stock model_ below.

### Offline authentication and roles (AUTH-01..03)

- **Credentials:** scrypt (N=2^15, r=8, p=1, 16-byte salt, 32-byte key) from Node's `crypto`; stored as `scrypt$N$r$p$salt$hash` so parameters can be raised later. No native addon. Verification uses `timingSafeEqual`; unknown usernames spend the same hashing time.
- **First run:** with zero users the app shows _Create the administrator account_. `setupFirstAdmin` checks "no users" inside the same transaction as the insert, so it can never create a second "first" admin.
- **Session:** held only in the main process (one session; one counter, C-02). The renderer never sends a user id or role. Each IPC call re-reads the user row, so deactivation takes effect immediately. _Lock_ signs out and shows the sign-in screen; a new sign-in remounts the workspace, so the next person does not inherit the previous bill.
- **Lockout:** 5 consecutive failures lock the account for 60 s (persisted, audited). One generic message for bad username or password.
- **Roles:** `admin` (all writes, users, activity log) and `cashier` (sign in, checkout lookup, read catalog/stock/purchases). The last active admin cannot be deactivated; nobody can deactivate themselves. Admins can reset staff passwords (audited).
- **Known limit:** the SQLite file itself is not encrypted. Someone with Windows-account or disk access could edit it outside the app; triggers and the audit log protect against application bugs, not a hostile local administrator. Windows account security / disk encryption are deployment concerns (see DECISIONS_PENDING Q-12).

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
- **Checkout lookup (read-only):** `checkoutLookup` first tries an exact barcode (→ product **and** unit, Q-02), then reports unknown barcodes without guessing (CAT-03), then ranks name/generic/strength matches (brand prefix > brand contains > generic). Results include only sold, priced units and eligible (non-expired) stock. Nothing is written; the bill remains in renderer memory.

### Renderer

- React state only; there is no router dependency, because pages switch on in-memory state.
- **Feature folders:** `features/checkout`, `products`, `suppliers`, `purchases`, `inventory`, `settings`, `shared` (product picker, expiry parsing). Shared UI primitives live in `components/` (`ListTable`, `Dialog` with `center`/`sheet` variants, form fields with inline errors, `ConfirmDialog`, `Toast`, `Chip`, `AdminOnly`).
- **Data access:** `lib/bridge.ts` (`call()` returns the envelope) and `lib/useIpcQuery.ts` (reloads on input change, keeps previous data while loading, ignores stale answers). Editors are remounted with a `key` per opening instead of resetting state in effects.
- **M0 preview catalog removed.** Checkout now reads the SQLite catalog via `checkoutLookup`; an architecture test asserts the preview file is gone and the renderer contains no SQL.
- **Role-aware UI:** cashiers see read-only screens with an "Administrator only" note in place of write buttons; the main process enforces the same rule independently.
- Cart math uses `@pharmapro/domain`: integer paisa and integer base-unit conversion. The cart reducer is pure and unit-tested.
- Keyboard model:
  - Global F-keys: F1 shortcuts, F2 search, F4 payment, F6 sales. F6 never navigates away while another input is being edited.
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
  - Sync is reported as `not_implemented`.
- CORS allows only the configured dashboard origins, with `GET` only.
- **PostgreSQL migrations:** plain SQL in `database/postgres/migrations`, run by `src/db/migrate.ts`. It uses a session advisory lock, runs each migration in its own transaction, and verifies checksums. The CLI is `pnpm db:pg:migrate`. M0 creates only `schema_migrations` and `service_metadata`; sync tables are designed in M3.
- **No ORM** was introduced. The PRD does not freeze one, and plain SQL keeps the M3 sync schema explicit. Revisit if query volume grows.
- Build: esbuild bundles to `dist/`. Runtime dependencies stay in `node_modules`.

## Owner dashboard (apps/admin-web)

- Vite + React + Tailwind, sharing tokens with the desktop through `@pharmapro/ui/theme.css`.
- Polls the real `/health` every 30 s. It reads 503 bodies, because they describe what is down, and validates them with the shared zod schema.
- It shows only empty, unconnected and stale states. KPI slots show "—" (meaning no data), never invented zeros. There are no write calls; an architecture test enforces this (DASH-04).
- Authentication (DASH-01) is **not implemented**. The shell displays "Sign-in not yet available". There is no data to protect yet.

## Design system

- Tokens in `packages/ui/src/theme.css`:
  - Off-white canvas, white surfaces, cool neutrals, and one deep-teal accent (`accent-600 #0e766b`, 5.6:1 on white).
  - Semantic ok/warn/danger colours, and a distinct violet reserved for "Preview".
- The Inter variable font is bundled locally (SIL OFL 1.1) because the desktop must work offline.
- Status indicators differ in **shape**, not just colour: hollow ring for not set up, half-filled amber for not verified, solid for ready, ringed red for error. There is deliberately **no "connected" state** in the shared contract.

## Testing layers

| Layer                  | Tool                                                                     | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain/contracts       | Vitest                                                                   | money/units/barcode rules; expiry parsing (MM/YYYY → month end), Karachi "today", FEFO; contract shapes; every write method is admin-only                                                                                                                                                                                                                                                                                        |
| Desktop main           | Vitest (Node, real in-memory SQLite + real migrations + real dispatcher) | migrations; DB-level invariants; auth (hashing, first-run, lockout, roles, resets); full authorization matrix; catalog rules (barcode uniqueness, unit locks, price history); checkout lookup; purchase posting, idempotency, duplicate invoice, expired/batch-expiry refusal, rollback on invalid line and on a forced mid-transaction DB failure; opening stock; adjustments; FEFO against real batches; ledger reconciliation |
| Desktop renderer logic | Vitest                                                                   | bill reducer against real-catalog types; product form conversion and price suggestions                                                                                                                                                                                                                                                                                                                                           |
| Desktop E2E            | Playwright `_electron`                                                   | first-run setup → product with units/prices/barcode → duplicate barcode refused → supplier → scanned purchase posted → stock by batch → audited adjustment → checkout barcode/name lookup (read-only) → cashier sees no write controls and a hand-made IPC write is `FORBIDDEN` → data survives restart                                                                                                                          |
| API                    | Vitest + `fastify.inject`                                                | config validation; health for none/down/up (real PG); CORS; PG migrations (real PG)                                                                                                                                                                                                                                                                                                                                              |
| Dashboard              | Vitest + RTL; Playwright                                                 | unreachable / not-configured / invalid states; navigation; no horizontal scroll                                                                                                                                                                                                                                                                                                                                                  |
| M1 release review      | Vitest + Playwright                                                      | seeded randomized ledger reconciliation (≈1,800 ops); SIGKILL crash recovery on a real DB file; hostile input and write attribution; opt-in 6,000-product benchmark and in-app scan latency; UI-preservation invariants at four sizes (see `docs/M1_RELEASE_REVIEW.md`)                                                                                                                                                          |
| Repository             | Vitest                                                                   | renderer import isolation; main never imports renderer code; preview catalog removed; renderer writes no SQL; secure webPreferences; read-only dashboard; no REAL/FLOAT money columns                                                                                                                                                                                                                                            |
