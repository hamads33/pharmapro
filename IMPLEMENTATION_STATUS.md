# Implementation status

**Milestone: M0 — scaffold and design foundation.** Work stops here pending owner review (PRD §12). **M1 has not been started.**

Last updated: 2026-10-20 (Linux container; no Windows hardware available).

## How to run

```bash
pnpm install
pnpm dev:desktop        # Electron cashier app (Linux as root: see README for --no-sandbox)
pnpm dev:api            # http://127.0.0.1:4000/health
pnpm dev:web            # http://localhost:5174
```

The full command list (checks, PostgreSQL setup, E2E, screenshots) is in [`README.md`](README.md).

## Implemented

| Area                    | What actually works                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace               | pnpm monorepo, exact-pinned versions, shared TS/ESLint/Prettier config, root `check` script                                                                                                                                                                                                                                                                                                          |
| Desktop shell           | Electron 38 + React 19 + Tailwind 4. Top status bar, labelled navigation rail (10 sections), status footer, shortcuts dialog (F1), lock-screen visual shell                                                                                                                                                                                                                                          |
| Desktop security        | `contextIsolation`, `sandbox`, no Node in renderer, CSP, blocked navigation/pop-ups/permissions/webviews, single-instance lock                                                                                                                                                                                                                                                                       |
| Typed IPC               | 4 read-only methods (`getAppInfo`, `getDatabaseStatus`, `getDeviceStatus`, `getSyncStatus`). Shared zod contract; sender-origin check; argument rejection; result validation in main and renderer                                                                                                                                                                                                    |
| Local SQLite            | Created under the OS user-data folder (`%APPDATA%\PharmaPro POS\data\pharmapro.sqlite`). WAL, `synchronous=FULL`, foreign keys ON. Migration runner: per-migration transactions, checksums, newer-DB refusal, pre-upgrade `VACUUM INTO` snapshot. Migration `0001_foundation` applied. Status shown in the footer and Settings › Diagnostics                                                         |
| Checkout preview        | Barcode/name/generic search with ranking; keyboard ↑↓ / ←→ unit / Enter / Esc; scan-to-cart via Enter; repeat scans merge; unit choice (Box/Strip/Tablet…); cart quantity stepper and typed quantity; remove; clear; stock-limit and expired-stock blocking; unknown-barcode state; payment preview with exact cash change (integer paisa). **All in memory, clearly marked preview, nothing saved** |
| Other desktop sections  | Sales, Products, Inventory, Purchases, Suppliers, Returns, Reports, Sync Center, Settings: layout shells with empty states, "Not yet implemented · M#" badges, disabled actions with reasons                                                                                                                                                                                                         |
| Settings › Scanner test | Shows exactly what a keyboard-mode scanner typed, the detected format (EAN-13/EAN-8/UPC-A/GS1 element string) and check-digit validity. A diagnostic only, not a scanner certification                                                                                                                                                                                                               |
| Domain package          | Integer-paisa money (parse/format/add/multiply/change), integer unit conversion, GTIN check digit, barcode classification, scanner-burst timing heuristic, Asia/Karachi formatting                                                                                                                                                                                                                   |
| Cloud API               | Fastify 5; zod env validation (no secret echo); `GET /health` (real DB query with timeout, 200 ok / 503 degraded, `not_configured` / `down` / `up`); `GET /health/live`; CORS allow-list                                                                                                                                                                                                             |
| PostgreSQL              | SQL migrations + runner (advisory lock, per-migration transaction, checksums); `pnpm db:pg:migrate`; `0001_foundation` applied to a local PostgreSQL 16                                                                                                                                                                                                                                              |
| Owner dashboard         | Read-only shell: Overview, Sales, Stock, Low stock & expiry, Sync & device. Live API connection status (checking / unreachable / invalid / DB not set up / DB down / online); "Last sync: never" freshness banner; "—" KPI slots; responsive down to phone width                                                                                                                                     |
| Docs                    | `README.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS_PENDING.md`, `docs/UX_REVIEW.md`, screenshots                                                                                                                                                                                                                                                                                                   |

## Stubbed (interfaces or visual shells only, by design)

- **Hardware:** `ReceiptPrinter`, `BarcodeScanSource` and `Gs1Parser` are interfaces. The printer reports "Not set up" and the scanner "Not verified". "Print test receipt" is disabled.
- **Sync:** `getSyncStatus` returns `not_configured` with `pendingEvents: null` (there is no outbox). The API reports sync as `not_implemented`.
- **Auth:**
  - The desktop lock screen is a disabled form.
  - The dashboard shows "Sign-in not yet available".
- **Business screens:** catalog, inventory, purchases, suppliers, returns, sales history and reports are shells. "Complete sale" is disabled.
- **Preview catalog:** 17 fictional medicines in renderer memory (`previewCatalog.ts`). They are never written to SQLite; an architecture test enforces this.

## Tested

Results from the final run on this branch:

| Command                                                               | Result                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                   | Pass                                                                                                                                                                                                                                          |
| `pnpm lint`                                                           | Pass (0 problems)                                                                                                                                                                                                                             |
| `pnpm typecheck`                                                      | Pass (all 6 packages + root)                                                                                                                                                                                                                  |
| `pnpm test` with `TEST_DATABASE_URL` set                              | **80 passed**: domain 20, contracts 4, desktop 35, API 13 (incl. 3 against real PostgreSQL 16), dashboard 3, architecture 5                                                                                                                   |
| `pnpm test` without PostgreSQL                                        | Same, with the 3 real-PG API tests **skipped**                                                                                                                                                                                                |
| `pnpm build`                                                          | Pass (desktop, API, dashboard)                                                                                                                                                                                                                |
| Desktop E2E (`xvfb-run -a pnpm --filter @pharmapro/desktop test:e2e`) | **10 passed**: boot, renderer isolation, DB file + migration, honest device states, full keyboard/scan walkthrough, unknown/expired handling, payment cannot finalize, stray-typing capture, all sections reachable, cart survives navigation |
| Dashboard E2E (`pnpm --filter @pharmapro/admin-web test:e2e`)         | **2 passed**: unreachable API; not-configured DB, navigation, no horizontal scroll                                                                                                                                                            |
| Dev mode                                                              | `electron-vite dev` launched, created and migrated the DB, the renderer loaded with HMR and **no console/CSP errors**, scan-to-cart worked; `dev:api` answered `/health`; `dev:web` served the page                                           |
| Screenshots                                                           | Desktop at 1366×768, 1366×705, 1600×900, 1920×1080, 1280×720, 1024×640; dashboard at 1366×768, 1600×900, 1920×1080, 390×844 (see `docs/UX_REVIEW.md`)                                                                                         |

## Unverified

- **Windows:** nothing has been run on Windows. That includes:
  - the `%APPDATA%` path, the native title bar and DPI scaling, and ClearType;
  - single-instance behaviour;
  - `node:sqlite` on Windows Electron.

  All of it is **NOT VERIFIED**.

- **Barcode scanner:** no physical scanner was tested. Scans were simulated as typed text + Enter. **NOT VERIFIED.**
- **Receipt printer:** no integration exists. **NOT VERIFIED.**
- **Real cashier usability testing:** not done.
- **Performance** with a realistic catalog size on the target PC (D-07): not measured.

## Blocked

- Nothing blocks M0.
- Before M1/M2 starts, these need owner decisions: Q-01 to Q-08 and D-04, D-05, D-06, D-08 and D-10 in `docs/DECISIONS_PENDING.md`.
- Hardware validation needs the purchased scanner/printer and a Windows PC.

## Next milestone

**M1 — local catalog and stock.** It starts only after the owner approves the M0 checkout design and scaffold. It covers:

- SQLite migrations for products, units, barcodes, suppliers, purchases, stock batches and movements;
- admin screens for catalog, opening stock, purchases and adjustments, with audit;
- replacing preview search with real catalog search (read-only at checkout until M2).

**Exact next step:** the owner reviews the running desktop checkout (`pnpm dev:desktop`) and the screenshots in `docs/screenshots/`, then answers Q-01 to Q-03 (key map, scan unit, unit pricing). Those answers shape the M1 schema.
