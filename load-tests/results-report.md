# Multi-site 600-user capacity plan — NOT EXECUTED

## Executive result

Validation completed on the local Linux Docker runtime with networking disabled: k6 2.3.0 default dry run completed five no-op iterations, zero HTTP requests and zero network bytes; both shell scripts passed `bash -n` and default validation; two supervisor tests passed (default no-launch and invalid-adapter rejection before spawning k6). `EXECUTE=YES` with the unapproved example configuration was rejected by k6 with exit 107 before traffic. Live permit pacing, complete metric adapters and integrated stop-under-load behavior have **not** been validated. No representative 20-minute run occurred.

The requested new 20-minute test has **not run**. No synthetic requests were sent during this audit/framework task. No services, firewall, database/application settings, process limits or paid resources were changed. No equivalent isolated staging exists. All example domains are disabled and unauthorized; safe dynamic paths are not yet verified. Production is not a substitute for staging.

Fresh read-only sample: CPU ~0.5%, available RAM ~2.46 GiB, I/O wait 0%, load1 0, monitored services active. This is a short nighttime sample, not sustainable capacity. [Evidence](audit-evidence/fresh-health.json).

## Inventory and classification

| Private alias | Observed framework evidence                  | DB evidence                         | Bounded log records |
| ------------- | -------------------------------------------- | ----------------------------------- | ------------------: |
| site-01       | unclassified                                 | unverified                          |                   0 |
| site-02       | PHP, WordPress                               | MariaDB/MySQL configuration present |                 646 |
| site-03       | PHP                                          | unverified                          |                   0 |
| site-04       | PHP, WordPress                               | MariaDB/MySQL configuration present |                 612 |
| site-05       | reverse-proxy; upstream framework unverified | unverified                          |                 663 |
| site-06       | PHP                                          | unverified                          |                   0 |
| site-07       | PHP, WordPress                               | MariaDB/MySQL configuration present |                   1 |
| site-08       | unclassified                                 | unverified                          |                   0 |
| site-09       | PHP                                          | unverified                          |                 515 |
| site-10       | PHP, static-capable                          | unverified                          |                 537 |

Private domains are retained locally at `C:/Users/OGDCL/pharmapro-build-cache/multisite-inventory-private.json` and are intentionally not in Git. Domain tokens/aliases do not equal separate websites. Package-driver presence is not verified DB use; filesystem root markers can miss proxied applications. The inspection found no basis for asserting every requested application class exists. Framework classification and DB dependencies remain incomplete where marked. Source route review is still required; no GET is approved solely from its method. No automatic crawling was performed.

Traffic log summaries include bounded historical status counts and median response bytes where parseable. Tails have different time spans and cannot justify cross-site traffic weights, current error rates or baseline response times. No query strings, request paths, client IPs, records or secrets are published. Public endpoint baseline latency: NOT MEASURED, because this task prohibits synthetic traffic. Typical safe-route payload sizes and CDN hit attribution: unverified.

## Proposed distribution

At 600 peak VUs: WordPress 180, Node 150, Next.js 120, PHP 90, static 60. This is a **proposal**, not a finding. Within each category distribute requests using observed, comparable, approved log windows; no per-site allocation is approved yet. Missing categories require explicit review of renormalized distribution. One primary category per site prevents double-counting PostgreSQL/MariaDB as traffic classes.

Schedule: 0→50 over 3min; →150 over 3min; →300 over 3min; →500 over 3min; →600 over 5min; →0 over 3min. Staging only. Initial shared ceiling proposal 10 RPS, per-site ceiling 2 RPS subject to owner review. The 3–15s think times and rate broker mean 600 active VUs do not equal 600 concurrent HTTP requests. DB transactions/s depends on each verified endpoint and is NOT inferred from HTTP RPS.

## Current execution table

| Required metric                                                           | This task                                                               |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Users/domain, RPS/domain, total requests, endpoints                       | NOT RUN / 0 synthetic requests                                          |
| Average / p50 / p95 / p99, timeouts, failures, successes, peak throughput | NOT MEASURED                                                            |
| Cache hit/miss, CDN vs origin                                             | NOT MEASURED                                                            |
| During-test CPU/RAM/swap/I/O/network                                      | NOT RUN                                                                 |
| Burst-credit behavior                                                     | UNAVAILABLE; no authorized metric access established                    |
| PG/MariaDB active/query-duration/slow/lock/pool/transaction trends        | Not measured for this task; prior read-only baseline is historical only |
| Node event loop / FPM workers / Nginx active connections                  | Required telemetry adapter incomplete                                   |
| Other-site health/latency impact                                          | NOT ESTABLISHED; no synthetic test                                      |
| Sustainable 500–600-user capacity                                         | UNVERIFIED                                                              |

## Historical evidence is separate

The earlier owner-authorized production static burst attempted 500 requests across two sites: 461 HTTP200, 39 failures (7.8%). It was not a 20-minute mixed workload, did not prove all-site availability, and had no reliable during-burst monitoring. Earlier paced generation stopped for stale telemetry. Those results are not reused as a pass for this plan. No origin-bypass strategy from those old scripts is included here.

## Blockers and decisions

- Verify equivalent isolated staging (compute, caches, DB configuration and representative synthetic data) and production isolation; no purchasing/provisioning authorized.
- Review the private domain inventory, classify proxied apps, approve each exact path/domain with written reference; recover comparable traffic weights and payload sizes.
- Establish existing read-only telemetry for burst credits, DB locks/query duration/pools/errors, event loop, FPM, Nginx and protected-site latency/health; no new paid metrics/config changes implied.
- Implement/review a complete adapter and offline test the **new integrated** watchdog/broker, child termination, parent death, deadlines, stale metrics and rate limits. Current framework is prepared but not certified for execution.
- Present final per-site allocation, ceilings, time window, human stop and run configuration for explicit approval. Production separately starts <=2 VUs/0.2 RPS/120s; no auto-ramp.

## Capacity and optimization recommendations

Keep the existing instance for current light private evaluation; no immediate upgrade follows from idle measurements. No measured ranking of resource-heavy application classes exists. WordPress cache effectiveness, uncached PHP worker pressure, Next SSR CPU and database-heavy APIs are hypotheses to measure, not established bottlenecks. Use correlated cache/DB/worker evidence before proposing changes. Review WordPress page caching, PHP-FPM capacity, Nginx cache suitability, conservative Node pools, query/index plans, Next static generation/revalidation and Cloudflare caching as separate changes. Check personalization/cookie and cache invalidation correctness before any cache recommendation is applied.

If representative staging reveals contention or client-isolation/recovery requirements cannot be met, assess separation with a predictable-cost VM vs EC2 using measured sustained CPU/memory/I/O, backup costs and burst headroom. No new infrastructure or production optimization is authorized by this report. Staging completion alone cannot certify production for 600 users.
