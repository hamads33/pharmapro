# Production: 100 paced sessions, capped at 1 target RPS

**STOPPED EARLY after 63.76 seconds:** k6 aborted with `Watchdog unavailable` (exit 108). The generator-local lease/control request failed its availability check. The independent supervisor recorded no resource stop; its null reason does not mean the run completed. Telemetry delivery gaps stayed below 2.57 seconds, but this does not diagnose the local lease failure. All 56 target requests returned HTTP 200. No higher stage ran.

Owner accepted the specific 100-session / 1-RPS test. Run from local Docker, two verified read-only static endpoints, normal HTTPS routing/TLS, no origin override or redirects, no retries or database writes. Both sites were previously authorized. No 200â€“600-user stage was launched.

100 k6 constant VUs for a maximum 120 seconds, each with 3â€“15 second randomized think time. An independent shared lease server grants at most one target permit every 1.01 seconds. Denied permits do not generate target requests and return to think time. Control-plane local HTTP requests are excluded from target metrics. Permits bound issue timing, not packet-level simultaneous starts; actual target RPS is reported. This measures 100 paced sessions under a restrictive throughput cap, not 100 simultaneous transactions or uncapped browsing.

| Metric                               | Observed           |
| ------------------------------------ | ------------------ |
| actual_peak_vus                      | 100                |
| duration_seconds                     | 63.755415436       |
| requests                             | 56                 |
| successful_http200                   | 56                 |
| failed                               | 0                  |
| status_distribution                  | {'200': 56}        |
| achieved_target_rps                  | 0.8783567578853726 |
| p50_ms                               | 169.8635515        |
| p95_ms                               | 195.04867725       |
| p99_ms                               | 441.4575552        |
| average_ms                           | 181.43105457142858 |
| peak_cpu_sample_percent              | 17.68707482993197  |
| minimum_available_ram_gib            | 2.516796112060547  |
| peak_nonavailable_ram_gib            | 1.2273483276367188 |
| peak_iowait_percent                  | 1.0204081632653061 |
| swap_pages                           | 0                  |
| postgres_peak_connections            | 1                  |
| mariadb_peak_connections             | 2                  |
| postgres_lock_waits_max              | 0                  |
| postgres_deadlocks_max               | 0                  |
| maria_slow_query_delta               | 0                  |
| new_passive_5xx                      | 0                  |
| maximum_monitor_delivery_gap_seconds | 2.562999999965541  |
| k6_exit                              | 108                |
| watchdog_stop                        | None               |

The watchdog retained its resource/telemetry/error stops and 130-second hard limit, with thirty fresh samples before starting and post-run samples afterward. Remote collector obtains aggregate CPU/memory/swap/I/O/load, Nginx/FPM status, PostgreSQL/MariaDB counters and incremental site-alias performance records. It never stops production services. End-of-test interrupted sleeping iterations are expected under a fixed-duration constant-VU stage and are not HTTP failures.

CPU is sampled whole-host busy percentage, not attributable exclusively to this test; nonavailable memory includes all workloads/caches. DB connection counts include monitoring queries. No pool-specific query profiling or burst-credit/event-loop metrics were available. Existing-site passive observations only cover received requests; absent traffic is not proof of health. Static requests do not exercise WordPress/PHP rendering, Next SSR, Node business logic or pharmacy sync.

This result does not justify 600 users or an infrastructure upgrade. The current server can only be assessed for this observed bounded workload; historical burst failures remain unresolved. No automatic load increase follows. Detailed sanitized evidence is in [production-100-session-result.json](audit-evidence/production-100-session-result.json). Private domain logs remain outside Git.
