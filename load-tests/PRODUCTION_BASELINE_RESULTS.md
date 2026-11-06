# Executed production low-impact baseline

Executed from local Docker/k6, not the Lightsail host. Latest owner instruction explicitly required the production fallback <=0.1 target requests/s instead of a 600-user ramp. Normal hostname routing/TLS, no hosts/DNS override, no WAF/CDN bypass; two previously verified exact static Nginx assets only. No writes, retries, redirects, large media or dynamic workflows. Local watchdog lease/control requests are excluded from all target totals below.

One arrival every ten seconds, one VU, 120 seconds. A minimum request-start gate and jitter can skip scheduled slots rather than catch up; achieved throughput is reported rather than pretending all twelve slots ran. No automatic load increase. The generator was removed at completion.

| Metric                               | Observed             |
| ------------------------------------ | -------------------- |
| requests                             | 6                    |
| successful                           | 6                    |
| failed                               | 0                    |
| statuses                             | {'200': 6}           |
| achieved_target_rps                  | 0.055832908618539095 |
| actual_k6_duration_seconds           | 107.46350402399999   |
| p50_ms                               | 178.1017405          |
| p95_ms                               | 393.1596365          |
| p99_ms                               | 449.28958570000003   |
| average_ms                           | 224.74054433333333   |
| peak_cpu_sample_percent              | 5.733944954128445    |
| minimum_ram_available_gib            | 2.5624618530273438   |
| maximum_nonavailable_ram_gib         | 1.1816825866699219   |
| peak_iowait_percent                  | 0.4830917874396135   |
| swap_pages                           | 0                    |
| pg_peak_client_connections           | 1                    |
| maria_peak_connections               | 2                    |
| watchdog_stop                        | Monitoring stale     |
| k6_exit                              | 105                  |
| elapsed_seconds_including_postchecks | 110.09               |
| configured_peak_vus                  | 1                    |

Concurrent HTTP requests were bounded to one. This is not a 500–600-user mixed workload. Request percentiles use very few static responses and are descriptive only. HTTP request duration excludes connection/TLS setup. No timeout/connection failure is inferred as zero unless present in the target failure/status metrics above. CPU figures are sampled interval peaks, not continuous instantaneous maxima. Nonavailable RAM includes caches/kernel/shared workloads and is not pharmacy RAM consumption.

## Database and other-site observations

Read-only PostgreSQL snapshots include the monitoring client itself; MariaDB counters include monitoring connections. Correlate full samples in [evidence](audit-evidence/production-baseline-result.json). PG locks/deadlocks, MariaDB slow-query/exhaustion counters, FPM queues, Nginx active connections and incremental privacy-preserving all-site performance log were monitored. No query profiling/extensions or configuration tuning were enabled. Query-duration distributions and pool-specific wait timing remain unavailable.

Watchdog independently stopped/allowed the owned generator based on fresh telemetry and a short lease before each iteration. It aborts on stale/lost monitoring, CPU/RAM/swap/I/O/load pressure, database connection pressure, FPM queueing, failed service state, new 5xx or >2s durations in the shared log. Target non200, timeout or >2s duration also aborts. A 130-second external limit bounds execution. No production service was stopped by the watchdog.

Successful completion and no observed new errors cannot prove all sites healthy: sites without natural traffic have no positive request evidence. WordPress page rendering, Next SSR and Node dynamic paths were not synthetically exercised. Cloudflare hit/origin attribution is unknown; no cache hit was invented. Live Lightsail burst credits and Node event-loop telemetry were unavailable; this narrow fallback does not certify the full monitoring specification or sustainable capacity. Status-only FPM probes use independent listeners.

## Conclusion

This is evidence for the observed light static baseline only. It cannot establish capacity for 10–30 pharmacies, 600 users, database-heavy traffic or emergency recovery. Keep existing server for light evaluation; heavier production increases require a separate reviewed scope. No paid upgrade or optimization follows automatically. Historical 500-request failures remain unresolved and are not overwritten by this result.
