# Shared Lightsail: Phase 1 audit and controlled test proposal

**Disposition: AUDIT COMPLETE; LOAD TEST NOT AUTHORIZED OR RUN.**

Audit captured 2026-11-06 19:53 UTC (2026-11-07 00:53 Pakistan time), with a supplementary read-only sample shortly afterward. Repository source reviewed at `4815012695b6ef5aefa96433a05d9b7257c077a3`; deployed application is base `14f462f` plus its Zod patch, archive identified in [M7C validation](M7C_STAGING_VALIDATION.md). This report proposes later phases; it does not authorize them.

## Executive assessment

The existing 4 GB shared server is a reasonable **candidate for further controlled staging evaluation**, not a certified 10/20/30-pharmacy deployment. Short nighttime sampling found substantial resource headroom, but no busy-hour history, trustworthy unrelated-site latency baseline or Lightsail burst-credit history was obtained. No synthetic HTTP traffic, load generator, software installation, production configuration/data change, restart, cache clearing, migration or paid AWS action occurred.

Keep the current instance for private staging while collecting evidence. There is no measured reason to buy EC2 or upgrade immediately. Reconsider separation before a pharmacy pilot if monitoring/isolation/recovery gates cannot be met or realistic staging synchronization degrades shared workloads. Backup/DR remains a separate release gate: local encrypted backups do not substitute for R2 off-site restore verification.

The earlier request to simplify credentials/disable MFA was not executed. Existing security settings remain unchanged; this task authorizes Phase 1 only.

## Read-only measurements

Six five-second `/proc` samples (approximately 30 seconds), bounded process/config/log inspection, two DB counter snapshots, existing `iostat` and `vmstat` commands. Supplemental throttle deltas cover five seconds; interval disk data covers one second. These are narrow observations, not peak, throughput, network bandwidth or storage speed benchmarks.

| Metric               | Observation                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| CPU                  | 2 logical CPUs; busy 0.2–0.4%, mean ~0.32%                                                                |
| I/O wait             | 0–0.1%                                                                                                    |
| CPU steal            | 0–0.1%; not a Lightsail credit measurement                                                                |
| Load 1/5/15 min      | 1-minute 0.06–0.09; 5-minute 0.03; 15-minute 0.00                                                         |
| Memory               | 3.74 GiB total; minimum sampled available ~2.48 GiB                                                       |
| Swap                 | 2 GiB configured; ~240 KiB occupied, no sampled swap-in/out                                               |
| Root storage         | 77 GiB displayed total, 19 GiB used, 58 GiB available, 25% used                                           |
| Inodes               | 3% used                                                                                                   |
| Network ens5         | ~516–1,047 bytes/s received; ~144–361 bytes/s transmitted, including audit SSH traffic                    |
| NVMe interval sample | No reads/writes in the one-second iostat interval; not a disk-speed test                                  |
| Pressure             | CPU/memory avg10 0.00; I/O avg10 0.02                                                                     |
| Uptime               | About 12 weeks, 6 days                                                                                    |
| Journal errors       | No error-priority records in bounded last-30-minute query; not proof that application logs are error-free |

All six protected existing services remain active and retain predeployment PID/start timestamps. Existing `/etc/nginx` hashes match the protected baseline. Process RSS includes shared pages; do not sum PostgreSQL worker RSS as unique memory. Cgroup figures are separate observations, not reservations or capacity forecasts.

### Applications and process management

Nginx is active; Apache is inactive. Configuration contains 17 server-name tokens, including aliases/default names, **not 17 proven independent applications**. Upstreams include loopback TCP and Unix sockets, plus other configured upstream syntax; no unrelated upstream was contacted. Client names/hostnames and command lines are excluded from evidence.

Systemd manages the observed application units. There is one existing Node application process (~116.5 MiB RSS), PHP-FPM workers, another PHP worker/service, MariaDB (~325.6 MiB RSS), Redis and the existing Nginx process family. PharmaPro adds two Node API processes (~73.6/74.1 MiB RSS), private PostgreSQL workers and a separate Nginx proxy. No PM2 or supervisorctl executable was found in the inspected root command path; that does not prove no per-user installation exists. Worker/site count and tenant mapping are not inferred from process count. See anonymized [service/process evidence](evidence/shared-server-phase1/audit.json) and [supplement](evidence/shared-server-phase1/supplement.json).

The four staging service cgroups total approximately 105 MiB in the supplementary snapshot (memory accounting can fall as idle pages are reclaimed; earlier 136–138 MiB snapshots remain historical). No automatic restarts were reported for inspected units. Staging API cgroups have historical CPU quota throttling counters; **all four had zero additional throttling in the five-second follow-up**. Cumulative throttling is not evidence of current sustained contention or AWS credit exhaustion.

### Database connections

| Counter                                 | Before |  After | Interpretation                                             |
| --------------------------------------- | -----: | -----: | ---------------------------------------------------------- |
| PostgreSQL pg_stat_activity entries     |      6 |      6 | Includes background processes; not six client connections  |
| PostgreSQL numbackends                  |      1 |      1 | Audit connection included; idle API pools may have expired |
| PostgreSQL active                       |      1 |      1 | Monitoring query itself included                           |
| PostgreSQL max / superuser reserve      | 30 / 3 | 30 / 3 | Per-server settings, no changes made                       |
| PostgreSQL deadlocks                    |      0 |      0 | Cumulative counter                                         |
| MariaDB Threads_connected / running     |  2 / 1 |  2 / 1 | Audit client included                                      |
| MariaDB max_connections                 |     50 |     50 | Unchanged                                                  |
| MariaDB peak used                       |      9 |      9 | Historical, not current load                               |
| MariaDB connection-exhaustion errors    |      0 |      0 | No increase                                                |
| MariaDB aborted connects / slow queries |  1 / 2 |  1 / 2 | Historical values; not new failures                        |

No query texts, records, credentials or database changes were collected. Read-only counter queries still consume a brief DB connection and increment monitoring/query counters.

### Existing errors and observability gaps

Seven bounded access-log tails were inspected (up to 256 KiB/2,000 lines each). Two contain **six and five historical 5xx entries**; their time spans differ and some lines can be partial at the tail boundary. This is not a current 5xx rate. File lengths and bounded tail results were unchanged during the 30-second sample. No claim is made that every existing site was serving healthy traffic: low/no traffic provides no positive health evidence.

No explicit request-time fields were found by the bounded parser. Other log formats may encode timing differently; response-time coverage is **unverified**. No current HTTP average/p50/p95/p99, status distribution, throughput or timeout results were generated. Prior 13–16 ms health checks are historical and are not this audit's measurements. No synthetic probes were sent to unrelated sites or PharmaPro.

AWS CLI is absent in the inspected command path; account/API access was not established and no AWS metric requests were attempted. Lightsail CPU burst minutes/percentage, sustained CPU history, CPU-credit recovery and bandwidth allowance remain unverified. Use the existing instance Metrics console/read-only account access later, without creating custom metrics/resources. [AWS burst-capacity guidance](https://docs.aws.amazon.com/lightsail/latest/userguide/viewing-instance-burst-capacity.html).

## Exact proposed target and side effects

There is **no configured public PharmaPro HTTPS hostname**. The measured deployment exposes only loopback ports: PostgreSQL 55432, cloud API 14400, vendor API 14100, private owner HTTPS 19443 and vendor HTTPS 19444. Existing Nginx inspection agrees with the private deployment record. Public DNS was not enumerated; a public routable target must not be invented.

Proposed baseline allowlist, subject to explicit approval: **GET `https://localhost:19443/health/live`**, through a dedicated verified SSH tunnel from a separate Linux test machine. This tests only the private cloud service/proxy/tunnel path, not public Internet delivery. The certificate is private/self-signed: configure a scoped test trust bundle for the verified staging certificate; no global TLS bypass. If a public endpoint is preferred, domain/HTTPS deployment needs separate approval first. No traffic to vendor port, root pages, static assets, login or sync endpoints is proposed in the first stage.

Source confirms Fastify Node backend and Vite/React frontends, not an assumed Next.js deployment. No new endpoint is needed:

| Route                       | Behavior / first-stage disposition                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| GET `/health/live`          | Static alive JSON, no DB/auth/external call; proposed first target                                                              |
| GET `/health`               | DB schema SELECTs and sync freshness SELECTs; no business writes identified, but more dependency work; separately approve later |
| GET `/sync/v1/status`       | Freshness read; not needed for baseline                                                                                         |
| GET `/sync/v1/device`       | Bearer auth updates last_seen_at and may promote rotated credentials; **not strictly read-only**                                |
| POST `/sync/v1/enroll`      | Pairing/device writes and attempt counters; excluded                                                                            |
| POST `/sync/v1/batches`     | Ingest transaction writes events, stock projections and batch/sequence state; excluded                                          |
| POST `/sync/v1/rotate`      | Credential mutation; excluded                                                                                                   |
| POST `/sync/v1/reconcile`   | Authenticated path updates device metadata even if reconciliation queries read; excluded                                        |
| Owner/vendor authentication | Session, lockout and audit writes; excluded                                                                                     |

Evidence: [health route](../apps/api/src/routes/health.ts), [sync routes](../apps/api/src/routes/sync.ts), [sync service](../apps/api/src/sync/service.ts), [freshness](../apps/api/src/sync/reconcile.ts). No background job or external integration is invoked in `/health/live`; ordinary access logging and resource use still occur. Both APIs use `pg.Pool`, max 5, 3-second connect timeout and 30-second idle timeout: [cloud](../apps/api/src/db/pool.ts), [vendor](../apps/license-server/src/db/pool.ts). This is not a claim that arbitrary dashboard/report requests are cheap.

## Proposed k6 execution design — not installed or executed

The current computer is Windows; a Linux laptop/separate generator and its access are not yet established. Never install or run k6 on this Lightsail instance. No Grafana Cloud run or paid infrastructure is proposed.

| Separate stage | Ceiling        | Duration  | Request ceiling | Permission                                          |
| -------------- | -------------- | --------- | --------------: | --------------------------------------------------- |
| Baseline       | 1 / 10 seconds | 2 minutes |              12 | Explicit plan/start approval still required         |
| Gentle         | 1 / 5 seconds  | 3 minutes |              36 | Fresh review and explicit approval after baseline   |
| Moderate       | 1 / 2 seconds  | 3 minutes |              90 | Fresh review and explicit approval; never automatic |

Use one `constant-arrival-rate` scenario per separately approved invocation: rate 1 with timeUnit 10s, 5s or 2s; `preAllocatedVUs: 1`, `maxVUs: 1`. One iteration contains exactly one GET, no unrestricted VU loop. Delayed/overlapping iterations are dropped, not caught up or retried; dropped iterations are reported and trigger review. k6 arrival-rate scheduling is documented by [Grafana](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/).

One immutable allowlisted scheme/host/port/path/method, no user-controlled URL/query, zero redirects, no retries, no resource discovery or browser asset loading, no setup/teardown HTTP calls. Use small/discarded response bodies, short 3-second timeout and TLS validation. Random initial phase/jitter must never shorten the stage's minimum request-start spacing; a local monotonic gate skips a slot rather than burst-catching-up. Record all scheduled/dropped iterations. Configuration validation rejects rate above 0.5 RPS and multiple scenarios/targets.

Report raw sanitized per-request durations, count/status/timeout outcomes, achieved RPS and avg/p50/p95/p99. With only 12 baseline requests, percentiles are descriptive and statistically weak. No pharmacy capacity is inferred from liveness performance.

### Independent watchdog and verification contract

**NOT IMPLEMENTED OR VERIFIED in this Phase 1 task; therefore execution is blocked.** A k6 threshold by itself is insufficient. Before execution approval, prepare and review a separate local supervisor/watchdog on the Linux generator, with read-only SSH sampling of the host. Do not deploy an agent/service or grant new DB privileges implicitly.

The supervisor owns only the exact child k6 process group. Sample host counters every 2 seconds; DB counters and bounded incremental passive logs every 5 seconds, using persistent SSH where possible. No HTTP polling of unrelated websites. Keep fixed allowlisted existing units, log inode/offset/rotation tracking and no raw URL/body/query output. Close DB clients immediately after counter queries. Limit every remote command; stale or malformed telemetry fails closed.

| Stop signal              | Proposed deterministic handling                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CPU >65%                 | Continuous 15-second elapsed window                                                                                                                          |
| Available RAM <1 GiB     | Immediate on first valid sample                                                                                                                              |
| Swap in/out              | Two consecutive intervals with nonzero page activity; major spike immediate                                                                                  |
| I/O wait >10%            | Continuous 15-second elapsed window                                                                                                                          |
| 1-minute load >1.5       | Continuous 30-second elapsed window                                                                                                                          |
| Target 5xx >1%           | Abort on first 5xx at these small sample counts; do not wait for denominator growth                                                                          |
| Target latency p95 >2s   | Rolling 30-second window, minimum 3 completions, two consecutive evaluations; any timeout aborts immediately; no p95 claim before samples exist              |
| Unrelated-site unhealthy | Existing passive monitor failure, protected unit failure/restart, new correlated 5xx or known existing health alert; conservative immediate stop             |
| DB exhaustion            | Any increment of MariaDB exhaustion errors, explicit PG too-many-clients/pool-timeout signal; also conservatively stop before capacity at 80% usable slots   |
| Monitoring unreliable    | Missing/invalid/stale required sample >5s; unknown unrelated-site health baseline, lost SSH, unreadable/rotated log without recovery, lost DB counter stream |

Stop actions: immediately stop scheduling/signal only k6's recorded child process group; bounded 1-second grace then kill **only that generator group** if necessary, record reason, retain monitoring during cool-down and report. No production PID signal or service restart. Human Ctrl+C and a documented local stop command must target the generator only. Local hard wall-time limit caps baseline at 125 seconds. Parent-death protection and a heartbeat/lease must prevent orphaned generation if the watchdog/supervisor dies; no child may continue unsupervised.

Verify offline using prerecorded/synthetic telemetry and a harmless dummy child, not production traffic: every threshold boundary and persistence window, fail-safe parsing, stale data, SSH loss, DB denial, log rotation, unrelated-service failure, stopped/crashed watchdog, parent death, Ctrl+C and hard timeout. Prove the exact child stops, unrelated dummy processes survive, and no catch-up requests occur. Live host telemetry must be validated without k6 before the first approval checkpoint. Retain test evidence and exit codes. If any required observability signal cannot be made reliable without unapproved configuration changes, do not run.

### Protecting existing sites and preflight

Passive protection currently lacks positive per-site latency/health coverage. Unchanged log bytes cannot prove site health. Identify/approve the exact protected inventory and existing monitor/log sources; review the historical 5xx cases and recovery. If there is no suitable passive health source, remain blocked until an expressly approved minimal read-only health check or separately approved observability change supplies it. Do not silently add probes or change access-log formats.

Immediately before every separately approved stage: verify host/path/TLS and source/deployed read-only behavior; verify no generator/other load test; establish 5 minutes passive pre-baseline with conservative headroom (CPU <30%, available RAM >1.5 GiB, no swap churn, low I/O wait, load <0.75, DB capacity reserve); review burst-credit/peak history; confirm off-hours window, reliable watchdog, human stop access, bounded SSH/query overhead and approvals. If current production activity is elevated, defer. Continue passive sampling through the test and at least 2 minutes afterward. Report before/during/after separately. Do not automatically advance stages.

## Synchronization realism — later isolated-data design only

| Pharmacies | One cycle / 5 minutes | One cycle / 15 minutes | Measured capacity |
| ---------- | --------------------: | ---------------------: | ----------------- |
| 10         |        0.033 cycles/s |         0.011 cycles/s | Unverified        |
| 20         |        0.067 cycles/s |         0.022 cycles/s | Unverified        |
| 30         |        0.100 cycles/s |         0.033 cycles/s | Unverified        |

These are arithmetic averages, not requests/s, concurrency or capacity measurements. One cycle can require multiple calls and batches; correlated reconnects/catch-up, transaction size, pharmacy datasets and report queries dominate. The weekly visitor estimate does not describe peaks.

Use distinct synthetic identities/datasets only in the private staging DBs after separate write-test approval and verified restore protection; never customer sales/inventory/invoices/records. The existing sync topology is one installation per cloud store, not proven multi-tenant hosting for 30 pharmacies: [migration](../database/postgres/migrations/0002_sync.sql), [enrollment service](../apps/api/src/sync/service.ts). Resolve tenant/routing architecture and number of per-store pools before a realistic 10/20/30-client test; do not mix 30 pharmacies into the single-store DB or infer tenant isolation from load results.

Derive sanitized payload size/event-count percentiles from approved representative synthetic workflows, not invented 'typical' data. Model random initial phase and independent uniform 5–15 minute intervals, per-client serial processing, normal incremental acknowledgements and measured response-processing time, explicit network-delay assumptions at the generator (never change server network shaping), separate preapproved enrollment/auth phase, bounded at-most-one retry with random backoff counted against the global rate ceiling, and no retry storm/catch-up burst. Include DB transaction/query timing through existing safe telemetry or separately approved staging instrumentation; no production profiling extension/config changes. Model 10, then 20, then 30 only with distinct approvals and stop gates; no write-heavy scenario on shared production resources without separate explicit scope approval.

## Recommendation and current blockers

1. Keep current 4 GB Lightsail for private evaluation. No immediate paid upgrade is justified by this sample.
2. Measure realistic sync/reporting, burst history, protected-site observability and recovery before tuning anything. Pool size/quotas are observations, not an instruction to change production settings.
3. Prefer separation if business-critical client isolation, concurrent reporting/catch-up, monitoring gaps or noisy-neighbor risk cannot meet acceptance limits; compare a separate predictable-cost VM against EC2 only with measured workload and an approved budget.
4. Upgrade/separate only on sustained busy-hour resource trends, DB saturation, latency/error impact or reliability requirements. No assertion that 30 pharmacies fit this server.

Blocking execution: explicit approval of plan/first stage and off-hours window; Linux generator identity; exact private-tunnel target approval or separately approved public HTTPS; scoped certificate trust; reliable per-site passive health/latency coverage; historical 5xx triage; burst/peak history; implemented and offline-verified watchdog with human stop access; fresh preflight headroom. No test approval is implied by this report.

## Execution results

| Item                                     | Result                                                               |
| ---------------------------------------- | -------------------------------------------------------------------- |
| Synthetic requests / load tests          | **0 / NOT RUN**                                                      |
| k6 / watchdog runtime                    | NOT INSTALLED, NOT RUN, NOT VERIFIED                                 |
| HTTP avg/p50/p95/p99, error/timeout rate | NOT MEASURED                                                         |
| Other-site latency/availability change   | NOT ESTABLISHED; no synthetic probes and insufficient passive timing |
| Controlled sync simulation               | NOT RUN; writes and topology separately gated                        |
| 10/20/30-pharmacy capacity               | PROJECTION ONLY / UNVERIFIED                                         |

Evidence: [main audit](evidence/shared-server-phase1/audit.json), [supplement](evidence/shared-server-phase1/supplement.json). Collector sources are archived alongside them for review; they are bounded read-only collectors, not load-test/watchdog implementations. No production approval, credentials/MFA change or deployment follows from this audit.
