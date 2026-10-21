# PharmaPro — pharmacy POS (Pakistan)

Offline-first point of sale for **one pharmacy with one Windows checkout computer**, with a cloud API and a read-only owner dashboard. The product scope is defined in [`PRD.md`](PRD.md).

> **Current state: M4B complete in code, M4C prepared (not deployed).** Offline cash sales with batches, expiry and FEFO (M1–M2A); printing to the confirmed **Xprinter XP-T80Q** through the Windows driver, never silently reprinting an uncertain receipt (M2B-1); returns with authorisation and quarantine (M2B-2); idempotent background sync to PostgreSQL with reconciliation (M3A); a read-only owner dashboard (M3B); local backups, staged restore, disaster recovery and owner two-step verification (M4A); encrypted portable backups, honest second-copy status, mandatory owner MFA in production, a supervised recovery report, a durable sync-history archive and a Windows installer (M4B); a PostgreSQL / nginx / backup / point-in-time-recovery deployment kit tested only locally (M4C). **Nothing has been verified on a real Windows PC, scanner, printer or server, and nothing is deployed.** **Cloud sync is not a backup.** Status: [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md); gate: [`docs/FINAL_RELEASE_GATE.md`](docs/FINAL_RELEASE_GATE.md); open owner decisions: [`docs/DECISIONS_PENDING.md`](docs/DECISIONS_PENDING.md).

## Repository layout

```text
apps/
  desktop/      Electron + React app: checkout and sales, catalog, inventory, purchasing (main process owns SQLite, auth and authorization)
  api/          Fastify cloud API: /health, sync (/sync/v1), owner reports and sign-in (/owner/v1), operator CLI, PostgreSQL migrations
  admin-web/    React owner dashboard (read-only reports, owner sign-in)
packages/
  contracts/    Shared zod schemas: desktop IPC (methods, access levels, inputs/outputs) + API health
  domain/       Pure utilities: integer-paisa money, unit conversion, barcodes + GS1 scan parsing, expiry dates, FEFO, PKT time
  ui/           Shared Tailwind v4 design tokens + bundled Inter font
database/
  sqlite/migrations/     Desktop schema migrations (bundled into the app)
  postgres/migrations/   Cloud schema migrations
deploy/         Server kit (M4C, never run on a real server yet): capacity check, PostgreSQL setup, systemd, nginx, WAL/nightly backups, PITR drill, monitoring
scripts/        Operator recovery tools (cloud restore test, compare a desktop backup with the cloud, drill ingest)
docs/           ARCHITECTURE, DECISIONS_PENDING, release reviews M1–M4C, FINAL_RELEASE_GATE, DISASTER_RECOVERY, BACKUP_ENCRYPTION, HARDWARE_ACCEPTANCE,
                WINDOWS_VERIFICATION, PILOT_CHECKLIST, SYNC_DEPLOYMENT, runbooks/ (POSTGRES_DEPLOYMENT, ROLLBACK), PRINTER_SETUP, UX_REVIEW, screenshots/
tests/          Repository-wide architecture tests
```

## Prerequisites

- Node.js **22.13+** (uses the built-in `node:sqlite`); pnpm **10** (`corepack enable`)
- Windows 10/11 for the real target. Development also works on Linux/macOS.
- Optional: PostgreSQL 14+ for the API database and its migration tests.

```bash
pnpm install
```

pnpm downloads the Electron binary during install. This is the only dependency allowed to run an install script, besides esbuild.

## Run the three applications (development)

| App                 | Command            | URL / window                                   |
| ------------------- | ------------------ | ---------------------------------------------- |
| Desktop cashier app | `pnpm dev:desktop` | Electron window (renderer dev server on :5173) |
| Cloud API           | `pnpm dev:api`     | http://127.0.0.1:4000/health                   |
| Owner dashboard     | `pnpm dev:web`     | http://localhost:5174                          |

- **Desktop:** on first launch, create the administrator account; sign in on later launches. The SQLite database is created at `%APPDATA%\PharmaPro POS\data\pharmapro.sqlite` on Windows (`~/.config/PharmaPro POS/data/` on Linux). In development you can isolate it with `PHARMAPRO_USER_DATA_DIR=<dir>`. On Linux as root (containers), run `pnpm --filter @pharmapro/desktop exec electron-vite dev -- --no-sandbox`.
- **API:** copy `apps/api/.env.example` to `apps/api/.env`. Without `DATABASE_URL` the API starts and `/health` honestly reports `database: not_configured` (HTTP 503, `status: degraded`).
- **Receipt printer:** Settings › Receipt printer lists the printers installed in Windows; see [`docs/PRINTER_SETUP.md`](docs/PRINTER_SETUP.md) for the XP-T80Q driver. Without a printer, start the desktop with `PHARMAPRO_SIMULATED_PRINTER=1` for a clearly labelled simulated printer (development builds only; ignored when packaged).
- **Dashboard:** reads `VITE_API_BASE_URL` (default `http://localhost:4000`). With the API stopped it shows "Cloud API unreachable".

### PostgreSQL (local development and tests)

```bash
createuser -P pharmapro          # password: pharmapro (local dev only)
createdb -O pharmapro pharmapro
createdb -O pharmapro pharmapro_test
DATABASE_URL=postgres://pharmapro:pharmapro@127.0.0.1:5432/pharmapro pnpm db:pg:migrate
```

## Checks

```bash
pnpm format:check     # Prettier
pnpm lint             # ESLint (typescript-eslint, react-hooks, renderer import restrictions)
pnpm typecheck        # tsc for every package + root tests
pnpm test             # vitest: domain, contracts, desktop main/preload/cart, API, dashboard, architecture
pnpm test:pg          # API tests including real-PostgreSQL migration + health tests
TEST_DATABASE_URL=postgres://pharmapro:pharmapro@127.0.0.1:5432/pharmapro_test pnpm test   # also runs the M3A sync tests (real PostgreSQL; the role needs CREATEDB)
pnpm build            # all apps
pnpm test:e2e         # Playwright: Electron walkthrough + dashboard (needs a display; use xvfb-run on Linux)
pnpm screenshots      # regenerate docs/screenshots (desktop M1 set at 5 sizes, M2A, M2B-1 and M2B-2 sets at 4, receipt PDFs, dashboard at 4)
pnpm check            # format + lint + typecheck + test + build

# Release-review extras (see docs/M1_RELEASE_REVIEW.md and docs/M2A_RELEASE_REVIEW.md)
PERF=1 pnpm --filter @pharmapro/desktop exec vitest run electron/main/review/catalog-perf   # 6,000 products + 1,000 sales
PERF=1 PERF_DB_DIR=/tmp/big pnpm --filter @pharmapro/desktop exec vitest run electron/main/review/catalog-perf
REVIEW_LARGE_DB=/tmp/big xvfb-run -a pnpm --filter @pharmapro/desktop exec playwright test review-ui   # in-app latency
# M3A sync benchmark (needs the PERF_DB_DIR database above and PostgreSQL):
PERF=1 PERF_DB_DIR=/tmp/big TEST_DATABASE_URL=postgres://… pnpm --filter @pharmapro/desktop exec vitest run electron/main/review/sync-perf
# Cloud operator commands (server side):
pnpm --filter @pharmapro/api sync:admin pair | devices | revoke <id|active> | status | rejected
pnpm --filter @pharmapro/api sync:admin owner-invite <email> "<name>" | owner-reset <email> | owner-reset-mfa <email> "<reason>" | owner-disable <email>
pnpm --filter @pharmapro/api sync:admin verify            # read-only check of a cloud database (exit 1 on problems)
# M4A recovery tooling (docs/DISASTER_RECOVERY.md):
ADMIN_URL=postgres://…/postgres scripts/recovery/cloud-restore-test.sh dump.pgc [desktop-backup.sqlite]
DATABASE_URL=postgres://… pnpm exec tsx scripts/recovery/compare-backup.ts backup.sqlite
# M4C point-in-time recovery drill on scratch clusters it creates (never a live server):
sudo -u postgres env PATH="$PATH" deploy/backup/pitr-drill.sh
# M4B backup benchmark (opt-in, on the catalog-perf database):
PERF=1 PERF_DB_DIR=/tmp/big PHARMAPRO_INSECURE_SECRET_STORE=1 pnpm --filter @pharmapro/desktop exec vitest run electron/main/review/backup-perf
# Least-privilege role test (create a LOGIN role first; see database/postgres/roles.sql):
TEST_APP_ROLE_URL=postgres://role:pass@127.0.0.1:5432/ TEST_DATABASE_URL=postgres://… pnpm --filter @pharmapro/api exec vitest run src/db/roles
# M3B owner dashboard E2E against the real API and PostgreSQL (without TEST_DATABASE_URL only the offline/signed-out checks run; SCREENSHOTS=1 refreshes docs/screenshots/m3b-dashboard):
TEST_DATABASE_URL=postgres://… pnpm --filter @pharmapro/admin-web test:e2e
# M3B owner-report benchmark (PERF_PRODUCTS / PERF_DAYS / PERF_SALES_PER_DAY to resize):
PERF=1 TEST_DATABASE_URL=postgres://… pnpm --filter @pharmapro/api exec vitest run src/owner/owner-perf
```

On a headless Linux machine, prefix the E2E commands with `xvfb-run -a`.

## Production builds

- `pnpm --filter @pharmapro/desktop build` produces `apps/desktop/out/` and runs with `electron apps/desktop`.
- **Windows installer (M4B):** `pnpm --filter @pharmapro/desktop dist:win` → `apps/desktop/dist-installer/PharmaPro-POS-Setup-<version>-x64.exe` (NSIS, per-user, keeps data on uninstall). On Linux it needs Wine (64 + 32-bit) and `xvfb-run -a`. It is **unsigned** and has **not been run on Windows**; verify with [`docs/WINDOWS_VERIFICATION.md`](docs/WINDOWS_VERIFICATION.md) §J.
- `pnpm --filter @pharmapro/api build` produces `apps/api/dist/`. Run it with `pnpm --filter @pharmapro/api start`. Server deployment: [`docs/runbooks/POSTGRES_DEPLOYMENT.md`](docs/runbooks/POSTGRES_DEPLOYMENT.md) (requires written authorisation for the target server).
- `pnpm --filter @pharmapro/admin-web build` produces static files in `apps/admin-web/dist/`.
