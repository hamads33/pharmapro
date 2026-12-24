# Verification update · 25 December 2026

Implementation 40a0a2af6b93700ef1838d939bbbcf04da735e5d on migration/go-htmx. Use LATEST-SHA256SUMS to identify the current archive. The earlier BUILD-SHA256SUMS and SHA256SUMS identify different binaries used for the two 24-hour runs. Both new Linux builds produced identical binary digests. No release has been published.

## Current measurements

The [new test](../../goapp/bench/isolated/summary.json) uses three separate Unix service users plus a dedicated licensing user, database-specific runtime grants, TLS, production-mode owner settings, secure cookies, real password setup, login and TOTP enrollment. Setup precedes timing. It retains simulated devices, generated records, one PostgreSQL server, a common Nginx proxy and licensing health traffic. A one-second queue wait [returned 55 surge errors](../../goapp/bench/mfa-before/summary.json). A two-second limit with two concurrent reports per store then completed 1481/1481 HTTP requests in 90.012 seconds (16.45/s overall). Concurrent host workloads differed, so the result cannot isolate the effect of this change.

| Phase | Count | p50 / p95 / p99 ms |
|---|---:|---:|
| Routine |225|36 / 153 / 316|
| Surge |1042|406 / 1102 / 1872|
| Recovery |214|37 / 469 / 716|

Idle memory was 198.57 MiB, peak 284.53 MiB and 286.29 MiB including restore. No swap or OOM. Three databases of 13,376,535 bytes each reconciled to 323 sales, 2785 events, 980803 paisa and 19030 stock units per shop. The concurrent dump took 7.86 s. Restore took 11.38 s and matched 2697 events. Recovery latency exceeds the 250 ms rollout guideline. This short test does not qualify the current binary for sustained production use. See [previous endurance measurements](RESOURCE_BENCHMARK.md).

## Checks and scope

* [38 integration tests and four grant checks](LATEST_INTEGRATION.txt) on PostgreSQL 16 passed. Cases include repeated concurrent uploads, conflicting duplicates, rollback, rotation, redaction, owner MFA, licensing and vendor actions. The parser now checks exact input numbers and rejects invalid Unicode and ambiguous duplicate row fields.
* [86 owner cases](LATEST_OWNER.txt) passed excluding parent test containers. Ten units, 36 route cases and 40 differential comparisons against the legacy implementation. [Browser evidence](../../goapp/owner/evidence/browser.csv) covers three trials per view. Median overview transfer fell from 382886 to 79209 bytes. Median ready time increased from 819 to 1162 ms. Reports improved from 658 to 420 ms and sales from 577 to 486 ms. Cold first paint remained slower on Go.
* Chromium vendor testing exercised setup, QR and TOTP, customer creation, trial issue and ten authenticated screens at 375 x 812. Browser smoke testing does not cover all role and action combinations.
* [97 TLS probes](REHEARSAL.txt) match expected public, unauthenticated, disabled and malformed-input responses. No successful authenticated workflow is inferred from these checks. The isolated Go-to-Go upgrade tested Nginx config, SNI mismatch refusal, distinct service identities, graceful shutdown, encrypted backup, truncated-file rejection and restore into four fresh databases. The previous version reopened the databases after the candidate stopped. Data-only dumps matched after rollback. Local rclone storage simulates a destination. Off-site transfer, production systemd operation and historical Node cutover remain unverified.
* [Installer inventory](INSTALLERS.txt) records checksums and static references from the downloaded Windows packages. The standalone installer is unsigned. Three test archives and the mobile archive matched their supplied SHA-256 values. Android package pk.pharmapro.owner 0.1.0 is debug signed. No supported release identity can be inferred from these files. The SDK image download stalled, so no new Android runtime claim is made.

## Reproduction

Start in goapp with the previous and current Linux releases extracted in separate locations. Use Go 1.27.5, Python 3.12 with cryptography, Docker Linux, PowerShell 7 and a clean output directory. The test uses disposable containers. The deployment hold remains in force.

```powershell
docker build -f ops/rehearse.Dockerfile -t pp-rehearsal:local ops
./ops/rehearse.ps1 -Previous $previous -Candidate $candidate
python -B bench/run.py "$candidate/api" 90 3 "$results" "$candidate/licensing" isolated
```

On Linux run sh ops/verify-units.sh "$candidate" to stage the unit definitions under a temporary root. Run sh ops/integration.sh separately. Keep production HTTPS, cookies, MFA and least-privilege grants enabled. See [rollback instructions](MIGRATION_AND_ROLLBACK.md) and [release gates](RELEASE_READINESS.md).

## Historical desktop result

[22/22 cases passed](HISTORICAL_DESKTOP.txt) against the latest cloud executable on Windows with real SQLite and PostgreSQL and a separate checkout at 69910ad301317ff40891d29fc892ac50100b501c. The archive clock adapter described in CLIENT_RETEST.md was used. The recovery script needed a process-local Windows executable shim to forward pnpm arguments to node and the installed pnpm CLI. The original JSON and exit-status assertions were retained. The suite included a 1184-event backlog, archive recovery and the divergent-history report. These checks run the source revision associated with the test archive, without installing or executing the unsigned installer. Desktop and shared package diffs from 44eb5fd are empty.

The archive pharmapro-go-latest-linux-amd64.tar.gz has SHA-256 b158cac3b57d357004214d59f4a35bd376f4b13b4dcd8c2751e29aa7bfaaadd5. Extraction and sha256sum -c SHA256SUMS passed. TypeScript typecheck and ESLint passed with seven console warnings. The current Go scan reported no reachable vulnerabilities. An independent security assessment remains open.
