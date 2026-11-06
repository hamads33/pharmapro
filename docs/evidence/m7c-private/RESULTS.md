# Private staging validation — 2026-11-06

Candidate: application base `14f462fc8fd6defc5141ba62777d316d2a98d222` plus Zod 4.6.7 dependency patch in the commit containing this evidence. The artifact manifest identifies the actual deployed archive; the base commit alone does not contain the patch.

Environment: Windows host Node 24.19, pnpm workspace, disposable local PostgreSQL 16.15 fixture; deployed Ubuntu 24.04 / Node 22.23.3 / isolated PostgreSQL 16.15. Execution used the fixture TEST_DATABASE_URL, not an existing server database.

| Command/check                                                                         | Passed | Failed | Skipped |
| ------------------------------------------------------------------------------------- | -----: | -----: | ------: |
| `pnpm -r --workspace-concurrency=1 test`                                              |    601 |      0 |      12 |
| Root `pnpm exec vitest run --config vitest.architecture.config.ts` architecture suite |     17 |      0 |       0 |
| Total unit/integration                                                                |    618 |      0 |      12 |
| Live isolated Chrome sign-in pages                                                    |      2 |      0 |       0 |

See archived logs for exact suite output. Workspace/root typecheck, lint (four existing console warnings) and four deployed app builds passed. Runtime npm audit: zero known advisories in the selected production tree, not the full desktop/dev dependency tree.

Skipped: four restricted-role fixtures, pg_dump restore, owner opt-in benchmark, five desktop opt-in performance/import cases, one POSIX permissions case on Windows. Separate deployed denial probes do not relabel these skips as passes. Full fixture browser/Electron suites were not run for this deployment.

Deployment evidence records four active loopback-only services, schema health, disabled operational support, runtime-role denials, six protected services unchanged and existing Nginx hashes unchanged. Fifteen anonymized existing-site routing probes returned nine 200, five 301 and one 302; TLS verification bypass in those local routing probes is not certificate acceptance.

Measured idle footprint: approximately 138 MiB service memory and 187 MiB staging directories; approximately 2.51 GiB RAM available and 57.79 GiB disk free. Ten-second idle CPU sample is not peak capacity certification.

Local encrypted logical backup/decryption/archive-list checks passed. Full restore, recurring scheduling, R2 upload/download, off-host key custody, WAL/PITR, alert delivery and disaster recovery: NOT RUN / blocked by owner account/custody decisions or external infrastructure. R2 is selected for backups; the owner has not created a Cloudflare account.

Windows installer/hardware/power-loss/two-PC acceptance: intentionally deferred to final testing, not inferred from Linux services or mocks. Preserve EVID-OWNER-001/002 positive scanner/printer owner reports. Production/public acceptance remains prohibited until all mandatory gates and explicit owner authorization pass.

Source fingerprints use LF-normalized bytes. Archived console logs are UTF-8 with ANSI controls and trailing whitespace removed; original private logs remain outside Git.
