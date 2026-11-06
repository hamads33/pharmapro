> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Project map for upcoming changes

Reviewed against commit 236fea9 on 2026-11-05. This is a source-oriented map, not a production-readiness certification.

## Applications and ownership

- `apps/desktop`: Electron main process, sandboxed preload, React 19/Tailwind renderer. `electron/main/index.ts` composes local database, authentication, licensing, cloud sync, backups, printers, updates and LAN mode. `handlers.ts` connects contracts to services. `src/App.tsx` controls setup/sign-in/activation and lazy-loaded feature screens.
- `apps/api`: Fastify pharmacy cloud API with PostgreSQL. `src/app.ts` registers sync, owner reporting/authentication and support routes. Pharmacy data originates at the desktop; cloud reporting is a projection.
- `apps/admin-web`: read-only owner React dashboard; session/authentication actions are its ordinary writes.
- `apps/license-server`: separate vendor service and PostgreSQL schema for licensing, staff permissions, customers/deployments, releases and support. Separate from pharmacy business data.
- `apps/license-admin`: vendor portal, mandatory MFA, permission-based navigation and operations.
- The documentation mentions an Android owner app on another branch. It is not an application in this checkout.

## Shared packages

- `packages/domain`: money, unit/pack arithmetic, FEFO, expiry, Karachi dates, barcodes/scans, returns and receipts.
- `packages/contracts`: Zod-validated IPC/API inputs and outputs, authorization metadata, sync table specification and limits.
- `packages/licensing`: licence/release formats and cryptographic verification helpers.
- `packages/reference-catalogue`: compiles committed medicine CSV data into a read-only reference SQLite bundle; research/reconciliation tools are separate from automatic product creation.
- `packages/ui`: shared UI resources.

## Critical write paths

Renderer → preload bridge → `ipc.ts` validation/session/access checks → `handlers.ts` → business services → SQLite. Renderer never imports Node/Electron or writes SQL. Main never imports renderer implementation.

`services/sales.ts` completes a bill in one SQLite transaction: immutable sale snapshots, FEFO/pinned batch allocation, stock movements, cash/account payment records, receipt job, journal/outbox, draft removal and audit. Client sale IDs plus a stable payload hash provide replay safety. A changed payload with the same ID conflicts. Prices and allocations are validated by the service.

`services/ledger.ts` appends stock movements. Database triggers update balances and reject negative stock. Quantities use whole base units; money uses integer paisa. `services/returns.ts` preserves original-sale provenance and limits return quantities; returned goods enter quarantine before any explicit release.

`services/customers.ts` derives khata balances from an append-only ledger. Cash drawer/reporting must use cash payment rows: the historical sales tendered field includes the account portion. Preserve default-field omission in sale hashes so older requests can replay after upgrades.

## Data evolution and recovery

- `database/sqlite/migrations`: 18 migrations in this checkout; `electron/main/db/migrate.ts` checks contiguous numbering and SHA-256 checksums, rejects newer/modified migration histories and applies migrations transactionally. Add migrations; do not rewrite applied ones.
- `database/postgres/migrations`: pharmacy cloud schema and projections.
- `database/license/migrations`: independent vendor schema.
- Backups/restores: `services/backup/`. Staged restore runs before opening the database, verifies checksums, preserves replaced database/WAL/SHM files and resumes from recorded phases. Never replace a failed database with a fresh empty one silently.
- Desktop data uses the fixed `PharmaPro POS` application-data folder; Linux default is `~/.config/PharmaPro POS`.

## Synchronisation and LAN

`packages/contracts/src/sync.ts` defines the ordered desktop-to-cloud protocol. SQLite triggers freeze changes into `sync_journal` in the business transaction. `services/cloud/engine.ts` uploads asynchronously and acknowledges only after durable cloud commit. `apps/api/src/sync/service.ts` handles transactional ingestion and replay. Archive/reconciliation/recovery paths are part of this system. Customer/khata records are not included in the existing cloud feature scope.

`electron/main/lan/` supports multiple counters against one branch engine, rather than independent stock databases merging later. TLS 1.3 certificates are pinned at pairing, with code-derived HMAC proofs. Main-counter availability, shift ownership, protocol compatibility and request replay must be considered when changing checkout. Branch identity/roles do not imply cross-branch stock exchange or consolidated reporting is implemented.

## Release constraints

- Windows production and test-data installer identities are permanent and separate. Preserve `electron-builder.yml`, `electron-builder.test-data.yml`, GUIDs, product names, data folder and per-user install behavior. `installer-identity.test.ts` protects these.
- Linux build additions use `electron-builder.linux.yml` and `dist:linux`; Windows commands remain unchanged.
- `services/licensing/policy.ts`: general licensing is advisory; production public-key map and server URL are empty. Explicit signed installation restrictions have separate enforcement. Do not infer that all restrictions are advisory.
- Customer remote updates default to disabled without production release trust. Existing update logic includes Windows Authenticode assumptions; Linux packaging alone does not establish a Linux update delivery system.
- Hardware printing/scanning, Windows upgrades, real LAN PCs and production deployment still require practical verification. Documentation test counts are historical evidence, not results from this computer.

## Verification strategy

Use pinned pnpm 10.28.0 and Node >=22.13 (built-in SQLite). `pnpm install --frozen-lockfile` installs dependencies and Electron. `pnpm --filter @pharmapro/desktop dist:linux` builds Linux artifacts. `dist:win` remains the Windows path.

For changes, select affected service/domain/contract tests, migration upgrade tests when schema changes, and relevant Electron Playwright workflows. Root `tests/architecture.test.ts` checks process isolation, integer storage, read-only owner dashboard, licensing boundaries and release policy. `tests/sync-schema.test.ts` checks generated sync schema consistency. API/licence integration tests need PostgreSQL. Packaged smoke tests use `PACKAGED_APP` and temporary user data, exercising packaged behavior rather than development overrides.

## Documentation reliability

Start with code and tests, then `docs/FINAL_RELEASE_GATE.md`, `docs/IMPLEMENTATION_STATUS.md`, PRD and feature runbooks. README and older milestone reports describe earlier scope; the status document also calls some update/support work unfinished although implementation files exist. Confirm behavior and trust configuration before relying on a status label.

## Local verification on 2026-11-05

- Desktop production bundle: passed; reference bundle compiled 17,468 medicines.
- Desktop type checking: passed.
- Desktop Vitest: 326 passed, 27 skipped (38 passed test files, 6 skipped).
- Root architecture and sync schema checks: 16 passed.
- Windows installer identity checks: 3 passed (also included in desktop run).
- Packaged Linux Playwright smoke: passed using isolated temporary data. Ubuntu rejected the unpacked executable's unprivileged sandbox helper; a temporary launcher added `--no-sandbox` for this test only. This does not establish normal installed sandbox operation. No system sandbox policy was changed.
- Electron 41.10.7 download required a curl fallback; archive SHA-256 matched the pinned Electron package's checksums before extraction.
- Windows installer configuration files and pnpm lockfile unchanged. No Windows installer was rebuilt or tested on this Linux computer.
- PostgreSQL integration suites and physical hardware acceptance were not run in this session.

## Ubuntu display adjustment

The local Ubuntu display reported devicePixelRatio 1.25; the reference density screenshots use 1.0. A Linux-only `--ui-scale=80` launch option compensates through Electron page zoom while retaining native Wayland rendering. Accepted values are 75–150; absent/invalid values keep 100%. Windows ignores this option. The local `~/.local/bin/pharmapro-preview` launcher and Desktop shortcut use 80%; remove the option to restore ordinary OS-scaled layout. This is a local preference, not a claim of exact parity with an unprovided Windows screenshot. Existing AppImage/deb artifacts predate this adjustment; the unpacked executable has been rebuilt.
