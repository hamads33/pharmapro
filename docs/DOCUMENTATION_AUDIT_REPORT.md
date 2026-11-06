# Implementation and documentation audit report

Audit date: 2026-11-06. Source baseline **b47d07d** on **claude/pensive-maxwell-kq62v1**. No product implementation, migrations, licensing policy or production configuration was changed. This audit updates documentation and records current evidence. **Production remains prohibited.**

Current M7A follow-up: [security review](M7A_SECURITY_REVIEW.md) and [current test evidence](evidence/m7a/RESULTS.md). Production remains prohibited; historical audit results below retain their original baseline.

## Historical audit executive summary

Subsequent M7C preparation: [security closure/canonical UPDATE-ID crosswalk](M7C_SECURITY_CLOSURE.md), [read-only host assessment and staging plan](M7C_STAGING_PLAN.md), [current costs](M7C_COST_AND_SIGNING.md), and [new local evidence](evidence/m7c/RESULTS.md). Historical findings/results below retain their original context. Owner provisionally accepted M7A; preparation/read-only inspection is authorized, deployment is not. No all-findings-closed or production approval is inferred.

1. PharmaPro has an offline Electron POS with catalog/units/barcodes, purchasing/stock/expiry/FEFO, cash sales, local customer credit, returns/quarantine, print queue/designer/logos, local reports/PDFs, backups/recovery/reference catalogue, branch identity and LAN counters/shifts/returns. It also has a pharmacy cloud API/read-only owner web dashboard and a separate vendor licensing/admin/release platform.
2. Current Windows software tests exercise real SQLite, PostgreSQL 16 and localhost TLS. The selected final unit/service/architecture runs have **590 passed, 0 failed, 12 skipped**; this is a non-overlapping selection of runs listed below, not all attempts added together. Initial timeout failures are retained. Browser/Electron results are separate and include an initial full-desktop failure followed by a successful targeted two-volume rerun.
3. Physical scanner/printer/USB/DPAPI-user-boundary/installer-upgrade/two-PC/power-loss/old-PC acceptance remains unverified. Windows software execution today does not prove any of those physical scenarios. Installer identity assertions and OS execution are different evidence.
4. Signing provider/release manager, storage/account ownership, production rollout rules, commercial plans, operational support consent, customer sync/privacy, external noncash tender, discounts and licensing defaults still lack the required approval evidence. Q-83–Q-91 are already recorded approved; approval is not implementation completion.
5. Hosted cloud/licensing/updates, domain/TLS, monitoring/capacity/off-site backup/server PITR/rollback and production signing/trust remain blocked by infrastructure and operator approval. Android is on a separate branch; native/device and CI artifact evidence is not current acceptance.
6. Multi-branch inventory/streams/consolidation, complete per-branch counter plans, customer-ledger cloud sync, tax/discount/noncash integrations, legal patient/controlled-drug workflows and several optional competitor opportunities are genuinely unfinished. They are not automatically mandatory requirements.
7. Commercial release is prevented by missing acceptance and authorization, unfinished advertised-scope decisions, production trust/infrastructure gaps, and support/update security limitations below. No feature is PRODUCTION APPROVED.

## Authority, method and limits

[IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) is the feature/milestone evidence matrix; [DECISION_REGISTER.md](DECISION_REGISTER.md) is the complete decision authority; [MASTER_ACCEPTANCE_REGISTER.md](MASTER_ACCEPTANCE_REGISTER.md) uniquely qualifies historical Windows tests; [FINAL_RELEASE_GATE.md](FINAL_RELEASE_GATE.md) governs release. All use only the six requested categories. Partial scope and unverified evidence are explicitly described separately, never converted into a completion claim.

Reviewed all 64 tracked Markdown/text documentation artifacts at the baseline, source composition/IPC contracts, business services and authorization, the 18 SQLite/6 pharmacy PostgreSQL/4 vendor PostgreSQL migrations, relevant tests and complete fetched Git history. Recovered historical decisions from `5ea15ab`, before vendor-platform documents replaced the Q register. Code path latest commits are computed in the implementation matrix; historic reports are linked to that matrix and their original results are retained. No AGENTS.md exists in this repository.

This is a bounded implementation/release audit, not a formal proof of every line, a penetration-test certification, legal/compliance advice, or certification of third-party infrastructure. No fresh legal/product-price web research was performed; historic competitor/regulatory claims are treated as unverified applicability, not current legal facts. No business owner decision was inferred from a code default, author comment or test pass. No production server or pharmacy database was used for testing.

## Resolved documentation conflicts

| Conflict                                    | Evidence-backed correction                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M6B “not started”                           | SQLite 0011, `lan/engine-server.ts`, `client.ts`, `client-handlers.ts`, `services/shifts.ts`, TLS/SQLite engine tests and two-instance E2E implement a branch engine, pairing, shifts, recovery and counter returns. Latest LAN change `cbae902`; foundational commits `5ea15ab`, `929ab24`, `d2a0eff`, `26f838e`. Physical two-PC acceptance remains open.                                                                                                                                |
| Khata “missing”                             | SQLite 0015 and `services/customers.ts`, sales/returns/shifts plus CustomersPage implement credit limits, ledger, payments and account refunds. Foundational `f83f20d`/`4f4a26b`; financial regressions in `236fea9`. Tested ledger sum, cash/account split, cap/overpayment refusals, idempotency payload conflicts, safe integer bounds, drawer ownership and immutability. Local identity/ledger sync is absent.                                                                        |
| MFA “missing”                               | Owner auth/TOTP/routes + PostgreSQL 0004/0005; vendor VendorAuth/full-session flow + licensing schema. `50227fd` introduced owner MFA, `1cff0c8` production requirement; current suites exercise lockout/recovery/replay/enrollment/production-off refusal. Desktop sign-in itself is password-based, not MFA.                                                                                                                                                                             |
| Logos/PDF exports “missing”                 | SQLite 0012/0014, receipt format and logo processing, `documents.ts`, signed-in `exportDocument` handler with admin-only stock/supplier/reorder branches and hidden Chromium `printToPDF`. `3b08e62` expands receipt-only logo/designer regression. Current receipt E2E exercises logo persistence/HTML pipeline. `documents.spec.ts` exports five actual PDFs and checks `%PDF-`; it sets branding.logo to null, so it does not prove branded-logo pixels or all-page visual correctness. |
| Updates “not started”                       | `d621913`/`e4aacbc` introduce signed manifests, release service, update integration/UI. `236fea9` adds installer concurrency/post-backup checks. Main desktop composes controller/service/Authenticode and backup/launch adapters; admin IPC and Settings expose operations. Production trust is empty, default disabled, only development install mode exists. Not production-ready; see security findings.                                                                               |
| Support “unimplemented”                     | `236fea9` adds Super Admin operational read bridge, staff impersonation, configured customer API connection and signed request. PostgreSQL vendor 0004 and pharmacy 0006 hold context/nonces; real DB test verifies signature/tenant/expiry/replay/refused action. Consent design is not implemented.                                                                                                                                                                                      |
| Custom dates/low-PC pass “not started”      | `9acbb30` implements custom report/sales ranges; `129b055` styles calendar; statement cache, SQLite 0016 indexes and screen lazy-loading exist. Real old-PC measurements remain missing.                                                                                                                                                                                                                                                                                                   |
| Android “built” treated as current checkout | Remote `origin/claude/pensive-maxwell-kq62v1-owner-app` at `3bb3282` contains `mobile/owner-app` and Android workflow; current branch contains neither. Source-only inspection confirms API client, MFA challenge handling, screens and tests, but does not prove current build/device behavior.                                                                                                                                                                                           |

## Financial and authorization findings

Khata records balance as append-only ledger sum rather than an editable stored total. Sale payments sum to the sale total; drawer/reporting must use `method='cash'`, not historical `sales.tendered_paisa`, which includes account tender for its schema constraint. Admin alone sets credit limits/adjusts balances; cashier may create zero-credit customers. Service tests exercise replay mismatches, overpayment, overflow and another cashier's open shift. Migration triggers reject ledger edits/deletes; backups preserve ledger/payment split.

Important policy boundary: a refund for any sale having an account-payment portion is entirely credited to the account (`returns.ts`), including mixed cash/account sales. This is existing behavior, not an owner-approved policy inferred by this audit; assess paid-off/over-credit cases and approve the intended workflow before commercial acceptance. Nonzero discount/tax returns are explicitly refused pending allocation policy. General licence advisory mode does not disable signed per-installation restrictions: those reach the same new-work gate separately.

IPC authorizes against main-process sessions, input/output contracts and trusted sender frames. LAN checks counter-bound sessions/revocation and role/service rules. Branch identity/membership exists; Q-83 delegation of all intended admin screens is not complete. Cloud projection schema intentionally enforces one installation and active device per pharmacy database (`sync_installation_single`/`sync_devices_one_active`); owner report queries are not row-filtered multi-tenant queries. Separate database/configuration per customer is essential.

## Security-focused vendor support review

| Question                | Observed behavior and limit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does access exist?      | Yes. Vendor `/support/owner/accounts`, `/start`, `/view` call the configured pharmacy `/owner/v1/support/read`. Distinct staff impersonation views internal vendor roles; it is not customer consent.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Which roles?            | `staff.manage` and `startImpersonation` both restrict creation to active full-session Super Admin. Operations, support_engineer, license_manager and auditor do not receive this permission. Vendor full sessions require MFA enrollment/challenge. Possession of the server-to-server HMAC secret itself is a privileged service capability; the pharmacy endpoint does not independently check a vendor login.                                                                                                                                                                                                              |
| Customer authorization? | **Not enforced.** No customer-created grant, scope selection, revocation endpoint or pharmacy-PC consent banner is checked by this bridge. Environment connection configuration plus operator reason is not customer approval. V-7 remains blocked.                                                                                                                                                                                                                                                                                                                                                                           |
| Time bound?             | Vendor support context expires after 15 minutes and cannot nest. Each server-to-server payload lasts 30 seconds, API rejects expiry or more than 60 seconds ahead, and records a unique nonce. Staff/owner context is cleared when expired/unavailable. This limits request/session lifetime, not consent lifetime.                                                                                                                                                                                                                                                                                                           |
| Audit?                  | Start/end logged in vendor license_audit; common `sessionOf` logs staff read paths; pharmacy endpoint logs accounts/overview operator, reason, customer and readOnly flag in owner_audit. `/support/owner/view` bypasses common `sessionOf` and calls auth.session directly: each overview read is not separately logged in vendor `support.read`, although the owner API audits it. Dual-sided per-action audit is therefore incomplete.                                                                                                                                                                                     |
| Data accessible?        | Active owner IDs, email and display name (up to 100 accounts), and 30-day aggregate overview from the connected pharmacy database. No arbitrary SQL, raw database export, screen control, customer khata table or operational write action is exposed by these routes. Aggregates still disclose operational data.                                                                                                                                                                                                                                                                                                            |
| Cross-tenant isolation? | Signed customerId must equal configured OWNER_SUPPORT_CUSTOMER_ID; vendor maps customer to fixed URL+secret (HTTPS or loopback) and verifies chosen owner against returned account list. Existing test rejects wrong customer/signature/owner/replay/action. It does **not** prove all connection mappings are correct or prevent a privileged misconfiguration routing one customer's label to another customer's DB. No grant-to-installation binding or complete two-customer end-to-end bridge test was found. No arbitrary cross-tenant exploit was demonstrated; absence of an exploit is not a guarantee of isolation. |

**Release-blocking finding SUPPORT-01:** operational support must not be enabled commercially until customer consent/revocation, grant/tenant binding, complete audit and deployment mapping acceptance are resolved. The design's “vendor never sees pharmacy records” promise is false for configured support reads and is superseded. No security feature is implemented as part of this audit.

## Secure-update review and remaining boundaries

Implemented: Ed25519 release manifests, channel/rollout/compatibility checks, SHA-512 and exact size, Authenticode adapter, signed release metadata history, server artifact read-back/hash verification, author-separated Stable publish, pause/withdraw, admin Settings/IPC, offline package verification, maintenance window and pre-upgrade backup. Service tests use real SQLite/crypto but fake installer bytes, fetch, publisher, backup and launch adapters. Production object probe uses HTTPS; tests inject a probe (or intentionally null). Tests do not execute an actual signed installer.

**UPDATE-01 (integration):** `index.ts` returns into `startCounterMode` before creating UpdateService; `lan/client-handlers.ts` explicitly rejects update methods as unavailable. Protocol/maintenance helper tests are not an integrated updater for every extra checkout PC. Counter updates and branch-wide sequence acceptance remain unfinished.

**UPDATE-02 (freshness):** manifests have a sequence field but desktop `check`/offline verification do not persist/compare a highest accepted sequence or impose a manifest expiry. `decideOffer` checks installed version and current manifest flags, not signed-state freshness. An older still-signed manifest for a newer-than-installed version can replay earlier rollout/pause/withdraw state. This is a source-review limitation, not an executed network exploit; production acceptance must exercise stale signed metadata.

**UPDATE-03 (quiescence):** production composition hardcodes paymentInProgress=false because sale writes are synchronous. Print/LAN blockers are rechecked after asynchronous backup and concurrent installer calls are guarded. That is not a persistent branch maintenance lock: after installer spawn there is a 500 ms delayed quit and no demonstrated backend refusal of new work throughout that interval. Do not equate mocked blocker tests with physical branch quiescence certification.

**UPDATE-04 (delivery):** UpdateMode has only disabled/development, PRODUCTION_RELEASE_KEYS empty, production publisher/feed absent. Actual implementation launches NSIS through a custom service, not the proposed electron-updater dependency. Published artifact hosting, trusted signing, Windows Authenticode end-to-end and real upgrade/recovery remain open. This audit leaves production remote updates disabled.

## Current test execution

All current runs reference baseline `b47d07d`; audit edits only change docs. Host: Windows 11 Pro 10.0.26200 x64, Node v24.19.0, pnpm 10.28.0, Vitest 3.2.7, Playwright 1.56.1, Electron runtime version file 41.10.7. Google Chrome 156.0.8078.80 was used for web reruns. PostgreSQL 16.15: isolated `postgres:16-alpine` Docker container `pharmapro-audit-20261106`, loopback port 55436, fresh per-test databases. No tests target the pharmacy database. Runtime dependencies were relinked after the repository move using frozen lockfile installation; no lockfile/product change. Logs are UTF-8 normalized, ANSI-stripped and hashed in [evidence manifest](evidence/audit-2026-11-06/manifest.json).

Base environment command prefix: temporary pnpm shim directory added to PATH. PG tests set TEST_DATABASE_URL to the disposable audit server, not a production URL. No TEST_APP_ROLE_URL/host psql/pg_dump/pg_restore tooling was configured. Commands below run from repository root.

| Selected final software scope            | Command                                                                                                                                                      |  Passed | Failed | Skipped | Evidence               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------: | -----: | ------: | ---------------------- |
| Domain                                   | `pnpm --filter @pharmapro/domain test` (executed within recursive command below)                                                                             |      85 |      0 |       0 | unit.log               |
| Contracts                                | `pnpm --filter @pharmapro/contracts test` (recursive)                                                                                                        |      11 |      0 |       0 | unit.log               |
| Licensing library                        | `pnpm --filter @pharmapro/licensing test` (recursive)                                                                                                        |      23 |      0 |       0 | unit.log               |
| Reference compiler/research              | `pnpm --filter @pharmapro/reference-catalogue test` (recursive)                                                                                              |      12 |      0 |       0 | unit.log               |
| Owner dashboard unit                     | `pnpm --filter @pharmapro/admin-web test` (recursive)                                                                                                        |       3 |      0 |       0 | unit.log               |
| Desktop with PostgreSQL                  | `pnpm --filter @pharmapro/api --filter @pharmapro/license-server --filter @pharmapro/desktop --workspace-concurrency=1 --no-bail test` (desktop result only) |     347 |      0 |       6 | postgres.log           |
| API with PostgreSQL, one worker          | `pnpm --filter @pharmapro/api exec vitest run --maxWorkers=1 --testTimeout=30000 --hookTimeout=30000`                                                        |      61 |      0 |       4 | api-rerun.log          |
| Vendor with PostgreSQL, one worker       | `pnpm --filter @pharmapro/license-server exec vitest run --maxWorkers=1 --testTimeout=30000 --hookTimeout=30000`                                             |      32 |      0 |       2 | vendor-rerun.log       |
| Root architecture/sync schema            | `pnpm exec vitest run --config vitest.architecture.config.ts --testTimeout 30000`                                                                            |      16 |      0 |       0 | architecture-rerun.log |
| Selected non-overlapping software totals | No duplicate attempts or placeholder echo scripts counted                                                                                                    | **590** |  **0** |  **12** | See individual logs    |

Initial recursive command: `pnpm -r --no-bail test`; domain/reference/licensing/contracts/web unit outcomes above come from this run. API initial health timeout and PostgreSQL suites' initial five API/one vendor timeouts are retained, not silently reclassified as passes. Root initial run: 15 passed, 1 timed out at 5 seconds; controlled 30-second rerun: 16 passed. API initial PG: 56 passed/5 failed/4 skipped; vendor initial PG: 31 passed/1 failed/2 skipped. This is evidence of test-environment/default-timeout sensitivity; product test assertions were not changed to obtain the rerun results.

| Browser/Electron execution                         | Command                                                                                             | Passed | Failed | Skipped | Evidence                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -----: | -----: | ------: | -------------------------------------------------------------- |
| Desktop full Electron walkthrough                  | `pnpm --filter @pharmapro/desktop exec playwright test --reporter=json`                             |     67 |      1 |      23 | [result](evidence/audit-2026-11-06/desktop-full-e2e.json)      |
| Portable backup targeted rerun (D: test volume)    | `pnpm --filter @pharmapro/desktop exec playwright test m4b-portable-backup.spec.ts --reporter=json` |      2 |      0 |       0 | [result](evidence/audit-2026-11-06/portable-rerun.json)        |
| Owner dashboard browser tests                      | `pnpm --filter @pharmapro/admin-web exec playwright test --reporter=json`                           |     12 |      0 |       0 | [result](evidence/audit-2026-11-06/owner-web-rerun.json)       |
| Vendor browser tests (API URL configured at build) | `pnpm --filter @pharmapro/license-admin exec playwright test --reporter=json`                       |      6 |      0 |       0 | [result](evidence/audit-2026-11-06/vendor-web-configured.json) |

The full desktop suite initially failed its “USB” second-copy assertion because the default Windows temp folder and backup folder were both on C:. The app correctly reported same disk/not redundancy. Setting PHARMAPRO_E2E_SECOND_DISK to a disposable D: test folder reran the two-case portable-backup suite successfully; this is simulated second-volume evidence, **not** real USB/hardware redundancy acceptance. The full-suite original 1 failure/23 skips remains the full-run result; the targeted rerun is not added to it as an invented fresh full-suite pass. Optional screenshots/packaged smoke/performance tests remained skipped; serial dependents skipped after the portable failure were exercised only where the targeted rerun states so.

Electron download timed out. For local E2E only, copied the existing unpacked 41.10.7 runtime into a separate audit runtime directory without its pharmacy app archive, using its default_app archive and current source build. The packaged executable name initially caused early-exit launch errors; renaming the copied runtime to electron.exe enabled isolated developer-app tests. No live app/runtime files were changed. This runtime reuse is not independently authenticated upstream binary provenance or installer acceptance; it is explicitly a local software-test limitation.

Web first attempts could not find Playwright's bundled browser (owner 0 passed/3 failed/9 skipped; vendor 0/3/3); reruns use installed Google Chrome via PW_CHROMIUM_PATH. Vendor first Chrome run used default API port 4100 while the test server uses 4199 (2 passed/1 failed/3 skipped). Rebuilt only the generated portal bundle with VITE_LICENSE_API_URL=http://localhost:4199 for the final recorded run. Screenshot output redirected outside the repository. Owner web includes mocked network suites; real API evidence comes from API/online suites, not those mocks.

Other checks: `pnpm typecheck` passed across workspace and root; `pnpm lint` passed with four pre-existing console warnings in catalogue benchmark tests; `pnpm build` passed all workspace production builds. Canonical document formatting passed Prettier; `git diff --check` passed. Documentation validation checked all seven deliverables, 117 decision IDs, 142 unique WIN IDs, local canonical links and preservation of all 58 non-canonical historical Markdown bodies, with no errors ([validation evidence](evidence/audit-2026-11-06/documentation-validation.json)). No installer was installed/upgraded, production deploy run, certificate purchased, enforcement enabled, or production remote update attempted.

### Skipped, not run and blocked evidence

- Selected software skips: desktop 6 (one POSIX permission case intentionally skipped on Windows plus five opt-in benchmarks), API 4 (two host-psql restricted-role cases, one host dump/restore case, one opt-in benchmark), vendor 2 host-psql restricted-role cases. Skips are not passes. Echo-only package scripts are not tests.
- Not run: native Android build/tests on separate branch, actual-phone installation/login, full Windows installer identity/upgrade execution, production Authenticode signing/install, host-tools least-privilege role verification, target-server PITR/restore/capacity/monitoring/rollback, optional full performance/packaged-smoke/screenshot runs.
- Blocked by Windows hardware/environment: physical scanner/printer, USB unplug/full/media custody, DPAPI across real users/PCs, Windows permissions/BitLocker acceptance, two physical LAN PCs/router, mains failure/UPS, target old-PC timings. Automated Windows tests do not close these rows.
- Blocked by external infrastructure: authorized staging/licensing servers/domains/TLS, trusted signing certificate/production keys, artifact bucket/CDN/ownership, off-site backup/alert target and live recovery rehearsal. Local PostgreSQL was available and tested, so it is not reported as unavailable infrastructure.
- Android source inspected through Git at `3bb3282`: mobile API/MFA/screens/test files and `.github/workflows/owner-app-android.yml` exist; workflow emits debug-signed sideload/testing APK, not Play Store release. Attempt to independently retrieve jobs for historical run 41387980263 through GitHub connector returned HTTP 404 (not proof that CI failed). CI success/artifact provenance remains unverified; device acceptance remains open.

## Decision-register reconciliation

117 unique definitions: Q-01–Q-91, D-01–D-15 plus D-05a, and V-1–V-8 plus V-1a/V-2a. Current baseline register had lost the Q definitions; `5ea15ab` recovers them all. Complete fields include current/historical position, approval provenance, owner (unnamed where not documented), category, dependencies, unresolved impact and source references. No missing Q definition was replaced with an invented answer. Approval dates/status distinguish provisional Q-01–Q-03, explicit Q-72, recorded Q-83–Q-91 and unapproved licensing defaults. V-3's proposed electron-updater choice is preserved as conditional and distinguished from the actual custom implementation.

## Acceptance identifier reconciliation

142 unique WIN rows preserve source-qualified W/S/P/L test definitions from detailed Windows, short acceptance, licensing, hardware and LAN documents. Bare reused W IDs are not identifiers for new evidence. Original file/row aliases survive; full scanned W-reference index is retained. Some licensing rows duplicate scenarios, deliberately preserved to avoid losing provenance. Tests without sufficient historical steps explicitly require a finalized protocol before a pass. Physical actual result remains NOT RUN/unverified, and simulation evidence is separate. The final gate adds unique Desktop/Cloud/Vendor/Android/Commercial identifiers and release procedures.

## Historical documents and residual scope

No historical milestone report or dated result was deleted or rewritten as a fresh result. Notices explicitly supersede current-readiness claims, and the M6 plan/competitor review/printing notes point to the reconciled matrix. Existing obsolete v2/v3 Windows expectations are historical examples; canonical register uses current v18 where appropriate. Missing referenced documents `docs/REFERENCE_RESEARCH.md` and `docs/UPDATE_MAINTENANCE_WINDOW.md` are not evidence of implemented acceptance; current reference/update findings replace reliance on those missing links.

This milestone intentionally does not remediate product-security gaps, complete M6C–M6E, revalidate statutory applicability, procure infrastructure or approve commercial policy. Those remain reviewable work items rather than implied completed features. A production authorization must identify exact commit/artifacts, accepted scope, environment and owner sign-off after mandatory gates pass.

## Baseline documentation inventory

Each artifact below was included in the text/status/reference scan. Historical milestone/detail documents were read in context of later source/test evidence; they do not override the canonical matrix. Binary screenshots/PDFs/driver packages are not text implementation proof.

- `IMPLEMENTATION_STATUS.md`
- `PRD.md`
- `README.md`
- `TESTING_PRINTER.md`
- `data/reference-catalogue/2026-11-02/SUPPLIED_README.txt`
- `docs/ACCEPTANCE_DRY_RUN_2026-11-03.md`
- `docs/ARCHITECTURE.md`
- `docs/BACKUP_ENCRYPTION.md`
- `docs/CODE_REVIEW_2026-11-05.md`
- `docs/CODE_SIGNING_PLAN.md`
- `docs/DECISIONS_PENDING.md`
- `docs/DISASTER_RECOVERY.md`
- `docs/FEATURE_GAP_REVIEW.md`
- `docs/FINAL_RELEASE_GATE.md`
- `docs/HARDWARE_ACCEPTANCE.md`
- `docs/IMPLEMENTATION_STATUS.md`
- `docs/LICENSE_ACTIVATION_GUIDE.md`
- `docs/LICENSE_ADMIN_GUIDE.md`
- `docs/LICENSE_RECOVERY.md`
- `docs/LOCAL_DEMO.md`
- `docs/M1_RELEASE_REVIEW.md`
- `docs/M2A_RELEASE_REVIEW.md`
- `docs/M2B1_RELEASE_REVIEW.md`
- `docs/M2B2_RELEASE_REVIEW.md`
- `docs/M3A_RELEASE_REVIEW.md`
- `docs/M3B_RELEASE_REVIEW.md`
- `docs/M4A_RELEASE_REVIEW.md`
- `docs/M4B_WINDOWS_HARDWARE_REVIEW.md`
- `docs/M4C_STAGING_RELEASE_REVIEW.md`
- `docs/M5_ENFORCEMENT_READINESS.md`
- `docs/M5_LICENSE_SECURITY.md`
- `docs/M5_LICENSE_TEST_REPORT.md`
- `docs/M5_LICENSING_ARCHITECTURE.md`
- `docs/M5_RELEASE_REVIEW.md`
- `docs/M6A_MIGRATION_REPORT.md`
- `docs/M6B_REPORT.md`
- `docs/M6_ARCHITECTURE_AUDIT.md`
- `docs/M6_DEPLOYMENT_OPTION_A.md`
- `docs/M6_MIGRATION_PLAN.md`
- `docs/M6_SYNC_COMPATIBILITY.md`
- `docs/PAKISTAN_POS_COMPETITOR_RESEARCH.md`
- `docs/PERFORMANCE_IMPORT_AND_CHECKOUT.md`
- `docs/PERFORMANCE_OLD_PCS.md`
- `docs/PHASE3_DESIGNS.md`
- `docs/PILOT_CHECKLIST.md`
- `docs/PRINTER_SETUP.md`
- `docs/PROJECT_MAP.md`
- `docs/REFERENCE_CATALOGUE.md`
- `docs/ROLE_HIERARCHY.md`
- `docs/SUPER_ADMIN_FEATURES.md`
- `docs/SYNC_DEPLOYMENT.md`
- `docs/TEST_DATA_BUILD.md`
- `docs/UPDATE_HOSTING_PLAN.md`
- `docs/UX_REVIEW.md`
- `docs/VENDOR_SUPER_ADMIN.md`
- `docs/WINDOWS_ACCEPTANCE_CHECKLIST.md`
- `docs/WINDOWS_INSTALLER_IDENTITY.md`
- `docs/WINDOWS_VERIFICATION.md`
- `docs/adr/ADR-M6.md`
- `docs/evidence/m4c-pitr-drill.txt`
- `docs/runbooks/POSTGRES_DEPLOYMENT.md`
- `docs/runbooks/ROLLBACK.md`
- `drivers/xprinter/README.md`
- `scripts/dev-signing/README.md`
