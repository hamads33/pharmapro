# M7A expanded-plan follow-up evidence

Date: 2026-11-06. Branch `claude/pensive-maxwell-kq62v1`; source candidate is the commit containing this evidence, parent `9e5ef38b2d0902d017cc6422aaf074ccbe3ccd18`. Canonical source hashes: [SOURCE_SHA256.json](SOURCE_SHA256.json). [Intake/delta plan](../../M7_PHASE0_INTAKE.md) records the requested scope and hardware deferral. Earlier M7A totals remain historical and are not added to this selection.

Environment: Windows 11 Pro x64 10.0.26200, Node 24.19.0, pnpm 10.28.0, local Docker PostgreSQL 16.15 in an isolated loopback test container. TEST_DATABASE_URL was the disposable fixture, with generated per-suite databases/schemas; no real pharmacy records were used. Chrome 156.0.8078.80 was selected using PW_CHROMIUM_PATH. Source desktop version is 0.1.1, SQLite schema 19, pharmacy PostgreSQL schema 8 after this migration, vendor schema 4, update security format 1. This does not identify the owner's November 5 installed build.

## Current non-overlapping tests

| Command from repository root                                                                 |  Passed | Failed | Skipped | Evidence                                            |
| -------------------------------------------------------------------------------------------- | ------: | -----: | ------: | --------------------------------------------------- |
| `pnpm --filter @pharmapro/api exec vitest run --maxWorkers=2 --testTimeout=30000`            |      72 |      0 |       4 | [API](api.log)                                      |
| `pnpm --filter @pharmapro/license-server exec vitest run --maxWorkers=2 --testTimeout=30000` |      33 |      0 |       2 | [vendor](vendor.log)                                |
| `pnpm exec vitest run --config vitest.architecture.config.ts --testTimeout=30000`            |      17 |      0 |       0 | [architecture + real HTTP bridge](architecture.log) |
| `pnpm --filter @pharmapro/admin-web test`                                                    |       3 |      0 |       0 | [owner web unit](web-unit.log)                      |
| **Current unit/integration total**                                                           | **125** |  **0** |   **6** | No historical desktop/package counts included       |

Four skips are restricted-runtime PostgreSQL role cases (two pharmacy, two vendor), one optional owner performance case and one pg_dump/restore case. Host psql/pg_dump tooling remains unavailable. Skips do not prove deployed least privilege, performance or disaster recovery.

| Browser command                                                               | Passed | Failed | Skipped | Evidence                      |
| ----------------------------------------------------------------------------- | -----: | -----: | ------: | ----------------------------- |
| `pnpm --filter @pharmapro/admin-web exec playwright test --reporter=json`     |     12 |      0 |       0 | [owner-e2e](owner-e2e.json)   |
| `pnpm --filter @pharmapro/license-admin exec playwright test --reporter=json` |      7 |      0 |       0 | [vendor-e2e](vendor-e2e.json) |

The owner MFA/browser case uses the actual PostgreSQL-backed pharmacy API and a genuinely HMAC-signed incoming request, then reviews, approves and revokes through the UI. The root bridge test uses a real vendor HTTP call to a separately hosted local pharmacy API and separate PostgreSQL databases. Vendor browser results include real-server licensing workflows and **three mocked-transport shell/UI cases**, including the new request-form payload/no-operational-read assertion. Mocked UI evidence is not server authorization evidence; real bridge/API tests establish that boundary separately. Vendor E2E build used VITE_LICENSE_API_URL=http://localhost:4199.

New adversarial coverage: changed purpose/operator, widening scope, extending requested duration, expired/replayed requests, simultaneous approval (exactly one success), missing purpose, future-start grant, bounded request submission, immutable request/purpose rows, exact tenant mapping, denied vendor roles, both audits, and migration of existing purpose-less consent with preserved owner/history. Existing support revocation/MFA/CSRF/replay and financial-read-only suites remain included.

Development reruns: the new migration test initially expected a string count where the configured PostgreSQL parser returns a number; that test assertion was corrected. The new mocked request UI test initially timed out on an exact label query containing the required marker; it now uses the textbox's accessible name. The final full affected-suite runs above passed, with no flaky retry counted as a new pass. Earlier lint errors for unused test destructuring were corrected.

## Build and static checks

`pnpm typecheck`: all workspace and root checks passed. `pnpm lint`: zero errors, four existing console warnings. A full `pnpm build` passed; the affected web/vendor builds and final pharmacy API build were also run after subsequent source changes. [Typecheck](typecheck.log), [lint](lint.log), [full build](build.log), [web/vendor builds](web-build.log), [final API build](api-build.log), [vendor E2E build](vendor-test-build.log). Changed-file Prettier check is recorded separately. Repository-wide formatting was not rerun: its pre-existing M7A Windows-checkout failure remains recorded in the historical evidence.

## Not run and deliberately deferred

Desktop/Electron and unchanged domain/licensing/reference packages were **not rerun in this follow-up**; their last completed baseline results remain at 9e5ef38. No checkout, updater, LAN or SQLite product source changed. Current API/cloud and architecture suites do exercise the new pharmacy migration and business read-only boundaries. This is a relevant affected-scope regression, not a claim that the entire product matrix was re-executed.

Physical scanner/printer details and formal Windows acceptance are **pending at the owner's explicit request until the end**. The owner-reported November 5 smoke success is preserved in EVID-OWNER-001/002; no independent physical pass is asserted. No real installer/Authenticode, two-PC, USB, DPAPI boundary, power failure or older-PC test was run. Hosted staging, signing/storage provisioning, Android build/device, pilot and commercial production approval were not run or authorized. These remain separate gates; software passes do not waive them.

Production support/update paths remain disabled. No provisioning, spending, production enforcement, operational support access to live records, pharmacy feature development or M7C/M7D/M8 implementation was performed. Stop for owner review after this M7A follow-up.
