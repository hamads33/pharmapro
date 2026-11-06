# M7A current execution evidence

Date: 2026-11-06. Branch `claude/pensive-maxwell-kq62v1`; candidate is the commit containing this evidence, parent `47eb1f2b2c5dbcb966dabcaf377d5d603ec5b759`. [Source fingerprints](SOURCE_SHA256.json) hash UTF-8/LF source content so Windows checkout line endings do not alter identity. The commit resolves the complete candidate identity. Historical audit totals are not added to these results.

Environment: Windows 11 Pro x64 10.0.26200, Node 24.19.0, pnpm 10.28.0, disposable PostgreSQL 16.15 in localhost Docker port 55436, actual local SQLite and TLS. Only generated test data was used. TEST_DATABASE_URL points to the disposable fixture, never a production database. Electron 41.10.7 runtime reused from the existing local build cache; new source was built with electron-vite. This is a software test runtime, not certification of a freshly signed installer. Browser tests use installed Chrome 156.0.8078.80 through PW_CHROMIUM_PATH.

## Final non-overlapping unit/integration selection

| Command at repository root                                                                                                                                                                                      |  Passed | Failed | Skipped | Evidence                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------: | -----: | ------: | ---------------------------------------------------------------------------------------------- |
| `pnpm --filter @pharmapro/desktop exec vitest run --maxWorkers=2 --testTimeout=30000`                                                                                                                           |     362 |      0 |       6 | [desktop](desktop.log)                                                                         |
| `pnpm --filter @pharmapro/api exec vitest run --maxWorkers=2 --testTimeout=30000`                                                                                                                               |      69 |      0 |       4 | [API](api.log)                                                                                 |
| `pnpm --filter @pharmapro/license-server exec vitest run --maxWorkers=2 --testTimeout=30000`                                                                                                                    |      33 |      0 |       2 | [vendor](vendor.log)                                                                           |
| `pnpm --filter @pharmapro/domain --filter @pharmapro/contracts --filter @pharmapro/licensing --filter @pharmapro/reference-catalogue --filter @pharmapro/admin-web -r --workspace-concurrency=1 --no-bail test` |     134 |      0 |       0 | [packages](packages.log): 85 domain, 11 contracts, 23 licensing, 12 reference, 3 owner UI unit |
| `pnpm exec vitest run --config vitest.architecture.config.ts --testTimeout=30000`                                                                                                                               |      17 |      0 |       0 | [architecture and real HTTP support bridge](architecture.log)                                  |
| **Total**                                                                                                                                                                                                       | **615** |  **0** |  **12** | Excludes browser/Electron runs below                                                           |

Six desktop skips are five opt-in benchmark/import-analysis cases and one POSIX-only file-mode test skipped on Windows; API skips comprise two runtime-role tests, one optional performance case and one dump/restore case; vendor skips are two runtime-role tests. Host psql/pg_dump tooling was unavailable and optional benchmark flags were not enabled. PostgreSQL ingestion/recovery tests that do not need those tools did run. Skips are not passes and do not establish deployed least privilege or external disaster recovery.

## Final browser/Electron selection

| Command                                                                       | Passed | Failed | Skipped | Evidence                         |
| ----------------------------------------------------------------------------- | -----: | -----: | ------: | -------------------------------- |
| `pnpm --filter @pharmapro/desktop exec playwright test --reporter=json`       |     69 |      0 |      22 | [desktop](desktop-e2e.json)      |
| `pnpm --filter @pharmapro/admin-web exec playwright test --reporter=json`     |     12 |      0 |       0 | [admin-web](owner-e2e.json)      |
| `pnpm --filter @pharmapro/license-admin exec playwright test --reporter=json` |      6 |      0 |       0 | [license-admin](vendor-e2e.json) |

Desktop used ELECTRON_OVERRIDE_DIST_PATH for the isolated runtime and PHARMAPRO_E2E_SECOND_DISK on D: for the portable-backup scenario. A second local volume is not physical USB acceptance. Owner tests start the real pharmacy API and PostgreSQL; the MFA scenario exercises actual consent grant, banner and revoke. Vendor tests build with VITE_LICENSE_API_URL=http://localhost:4199 and start the real vendor API. Printer/publisher/installer/network adapters remain simulated where indicated in individual tests. This does not prove actual Authenticode, a real installer launch or physical two-PC coordination.

The 22 desktop E2E skips are 19 opt-in screenshot captures, one installed test-data edition check (INSTALLED_TEST_DATA_APP unset), one packaged-app smoke check (PACKAGED_APP unset), and one large-catalogue review (REVIEW_LARGE_DB unset). Their individual annotations are retained in the JSON. No serially skipped downstream failures remain in this final run.

Earlier development runs found a schema-18 E2E expectation after migration 19 and a browser test restart that omitted the explicit nonproduction support fixture configuration. Those fixtures were corrected; the final full runs above supersede those failures. An architecture test initially placed the cross-service test inside vendor runtime source; it was moved to root tests and the architectural boundary rule was retained.

## Static checks and build

`pnpm typecheck`: passed all workspace checks plus root TypeScript. `pnpm lint`: zero errors, four existing console warnings in review/performance tests. `pnpm build`: all workspace builds passed. [Typecheck](typecheck.log), [lint](lint.log), [build](build.log), [vendor test build](vendor-test-build.log). Prettier was applied to changed TypeScript/Markdown; [format output](format.log). SQL is reviewed as SQL rather than processed by an unsupported formatter.

Repository-wide `pnpm format:check` **failed**, reporting 1,491 files, including untouched Windows CRLF checkouts such as `.prettierrc.json` and workflow/configuration files. This is not reported as a passing gate. The [full output](repository-format-check.log) is preserved; a separate [changed-file check](changed-format-check.log) passed for every changed/new TypeScript, TSX, Markdown and JSON file. Broad repository formatting is outside M7A and was not committed.

## Not run and blocked acceptance

Physical Windows hardware: no real scanner, thermal output/cutter/drawer, physical USB, two independent PCs, power interruption, old-PC performance or trusted installer upgrade. These are NOT RUN; [WIN register](../../MASTER_ACCEPTANCE_REGISTER.md) retains individual identifiers and open results. External infrastructure: hosted HTTPS/security headers, monitoring/capacity, off-site backup/PITR/DR/rollback, trusted signing/hosting and Android CI/device acceptance were NOT RUN. A local Windows software pass does not satisfy these gates. No additional failed/not-run cases are silently counted as passes; no Android build or installer acceptance was attempted in M7A.

Production support/update switches remain off. No production deployment, certificate purchase, commercial enforcement or owner release approval occurred. See [security review](../../M7A_SECURITY_REVIEW.md) and [release gate](../../FINAL_RELEASE_GATE.md).
