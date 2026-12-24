# Client checks on 24 December

[Results](CLIENT_RETEST.txt) include overlapping reruns. Keep the initial failures in the historical register. Desktop files were unchanged in both repository trees. The harness adds separate test files only in a disposable checkout. The unadapted suite remains dependent on wall-clock dates.

* The original fixture sells on 21 October 2026. Quick picks queries the 30 days preceding Date.now(). In December the sale correctly falls outside that range. The separate fixture binds Date.now only in that case and restores it in finally.
* SQLite journal timestamps used actual UTC while the desktop fixture advanced 75 days. The separate fixture binds the SQLite timestamp expression on that test connection to the simulated date. Every original archive and corruption assertion remains. With the aligned clocks, 24 sales and 22 original cloud cases passed. All 22 also passed against the patched Go Windows executable with the sync adapter.
* The calendar test moved back exactly one month and expected October. The generated test navigates until the original target month appears. The original disabled-day assertion remains. Repeating the portable backup test with PHARMAPRO_E2E_SECOND_DISK pointing to D: exercised creation and restore on separate volumes. All three Electron retests passed. This does not establish physical USB independence.
* The unchanged mobile source from 3bb3282 passed three checks against the patched Linux binary on a newly seeded mobile_test database. The owner comparison passed 36 route subtests, 17 reference subtests and four units.
* In Chrome on loopback, a disposable vendor session seeded after migration opened customers, overview, deployments, transfers, staff, releases, audit and support. Creating Fixture Pharmacy in Lahore navigated to its detail. Searching for a nonexistent customer returned zero records. Sign-out returned to sign-in with zero unrevoked database sessions. This did not exercise the complete MFA enrollment flow or all privileged actions.

## Reproduce

Use an isolated baseline checkout with locked dependencies, built Electron output, and a disposable PostgreSQL TEST_DATABASE_URL with database creation privileges. Set GO_API to the absolute path of the Go cloud executable built for the host. Run the following from the migration root with LEGACY pointing at the disposable checkout and PHARMAPRO_E2E_SECOND_DISK set to a writable second volume. Use a fresh checkout for the original baseline so generated tests are excluded.

```sh
python goapp/bench/desktop.py "$LEGACY" --fixture-clock --legacy
python goapp/bench/desktop.py "$LEGACY" --fixture-clock
python goapp/bench/period_fixture.py "$LEGACY"
cd "$LEGACY/apps/desktop"
pnpm exec vitest run fixture-sales.test.ts legacy-clock.review.test.ts --maxWorkers=1 --minWorkers=1 --testTimeout=120000 --hookTimeout=120000
pnpm exec vitest run go-clock.review.test.ts --maxWorkers=1 --minWorkers=1 --testTimeout=120000 --hookTimeout=120000
pnpm exec playwright test fixture-period.spec.ts m4b-portable-backup.spec.ts --timeout=150000
```
