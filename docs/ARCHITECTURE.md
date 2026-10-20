# Architecture (M0)

This document records the consequential technical choices made while scaffolding M0, and why. Product scope lives in `PRD.md`. Open product decisions are in `DECISIONS_PENDING.md`.

## Monorepo

- **pnpm workspaces** with exact pinned versions (`save-exact`). Internal packages are consumed as **TypeScript source** (`exports` point at `src/*.ts`); each app's bundler compiles them. This avoids a build step and stale `dist/` folders for shared code.
- Versions were chosen for stability, not novelty: Electron 38, React 19.2, Vite 7, Tailwind CSS 4.1, Fastify 5, zod 4, TypeScript 5.9, Vitest 3, ESLint 9, Playwright 1.56. Newer majors existed (TypeScript 7, Vite 8, Electron 44). They were not adopted in a first scaffold.
- One ESLint flat config at the root. Renderer code is **forbidden to import `electron` or `node:*`** (lint rule plus `tests/architecture.test.ts`).

## Desktop (apps/desktop)

```text
Renderer (React, sandboxed, no Node)  --window.pharmacy.*()-->  preload (CJS, contextBridge)
                                                                     │ ipcRenderer.invoke(channel)
Main process  <---------------------------------------------------- ┘
  ├─ ipc.ts       registers ONLY contract channels; checks sender URL; rejects args; zod-validates results
  ├─ db/          node:sqlite connection, migration runner, bundled SQL migrations
  ├─ services/    device + sync status (honest "not configured"), hardware interfaces
  └─ security.ts  BrowserWindow webPreferences, trusted-origin check
```

- **Tooling:** `electron-vite` builds main (ESM), preload (**CommonJS**, required for sandboxed preloads) and renderer (Vite + React + Tailwind v4).
- **Window security:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `webviewTag: false`. New windows are denied. Navigation away from the app origin is blocked, and every permission request is denied. The renderer has a CSP: production allows only bundled code and assets, with `connect-src 'none'`. A single-instance lock keeps a second app copy from opening the same database (C-02).
- **IPC surface (M0):** `getAppInfo`, `getDatabaseStatus`, `getDeviceStatus` and `getSyncStatus`. All are read-only and take no arguments. Channel names and result schemas live in `packages/contracts`. The preload exposes one frozen object with exactly these functions. Unit tests and an Electron E2E test assert this.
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
- **M0 schema:** only `schema_migrations` and `app_meta` (installation id). No business tables yet. Catalog and stock arrive in M1.

### Renderer

- React state only; there is no router dependency, because pages switch on in-memory state.
- **Checkout preview data** (`features/checkout/previewCatalog.ts`) is fictional:
  - Brand names are invented; generic ingredients are real.
  - Barcodes use the GS1 restricted-circulation `2xx` prefix, so they cannot match a real product.
  - It is imported only by the renderer. An architecture test ensures the main process never imports it, so preview data cannot reach SQLite.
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

| Layer                  | Tool                      | What it proves                                                                                                                       |
| ---------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Domain/contracts       | Vitest                    | money/units/barcode rules, contract shape                                                                                            |
| Desktop main           | Vitest (Node)             | migrations: fresh, repeat, rollback, newer-DB refusal, checksum, snapshot; IPC allow-list, sender check, validation; preload surface |
| Desktop renderer logic | Vitest                    | cart reducer (merge scans, stock limits, expired block), search ranking, barcode outcomes                                            |
| Desktop E2E            | Playwright `_electron`    | real app boots; isolation flags; DB file created and migrated; scan/search/keyboard walkthrough; payment preview cannot finalize     |
| API                    | Vitest + `fastify.inject` | config validation; health for none/down/up (real PG); CORS; PG migrations (real PG)                                                  |
| Dashboard              | Vitest + RTL; Playwright  | unreachable / not-configured / invalid states; navigation; no horizontal scroll                                                      |
| Repository             | Vitest                    | renderer import isolation; no preview data in main; secure webPreferences; read-only dashboard; no REAL/FLOAT money columns          |
