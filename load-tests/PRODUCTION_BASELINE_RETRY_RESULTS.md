# Executed production low-impact baseline

Executed from local Docker/k6, not the Lightsail host. Latest owner instruction explicitly required the production fallback <=0.1 target requests/s instead of a 600-user ramp. Normal hostname routing/TLS, no hosts/DNS override, no WAF/CDN bypass; two previously verified exact static Nginx assets only. No writes, retries, redirects, large media or dynamic workflows. Local watchdog lease/control requests are excluded from all target totals below.

One arrival every ten seconds, one VU, 120 seconds. A minimum request-start gate and jitter can skip scheduled slots rather than catch up; achieved throughput is reported rather than pretending all twelve slots ran. No automatic load increase. The generator was removed at completion.

| Metric                               | Observed           |
| ------------------------------------ | ------------------ |
| requests                             | 12                 |
| successful                           | 12                 |
| failed                               | 0                  |
| statuses                             | {'200': 12}        |
| achieved_target_rps                  | 0.1000041804497543 |
| actual_k6_duration_seconds           | 119.99498367       |
| p50_ms                               | 180.1725765        |
| p95_ms                               | 438.6894739        |
| p99_ms                               | 439.69813958000003 |
| average_ms                           | 224.6583765        |
| peak_cpu_sample_percent              | 28.38427947598253  |
| minimum_ram_available_gib            | 2.507366180419922  |
| maximum_nonavailable_ram_gib         | 1.2367782592773438 |
| peak_iowait_percent                  | 0.9174311926605505 |
| swap_pages                           | 0                  |
| pg_peak_client_connections           | 1                  |
| maria_peak_connections               | 3                  |
| watchdog_stop                        | None               |
| k6_exit                              | 0                  |
| elapsed_seconds_including_postchecks | 123.06             |
| configured_peak_vus                  | 1                  |

Concurrent HTTP requests were bounded to one. This is not a 500â€“600-user mixed workload. Request percentiles use very few static responses and are descriptive only. HTTP request duration excludes connection/TLS setup. No timeout/connection failure is inferred as zero unless present in the target failure/status metrics above. CPU figures are sampled interval peaks, not continuous instantaneous maxima. Nonavailable RAM includes caches/kernel/shared workloads and is not pharmacy RAM consumption.

## Database and other-site observations

Read-only PostgreSQL snapshots include the monitoring client itself; MariaDB counters include monitoring connections. Correlate full samples in [evidence](audit-evidence/production-baseline-retry-result.json). PG locks/deadlocks, MariaDB slow-query/exhaustion counters, FPM queues, Nginx active connections and incremental privacy-preserving all-site performance log were monitored. No query profiling/extensions or configuration tuning were enabled. Query-duration distributions and pool-specific wait timing remain unavailable.

Watchdog independently stopped/allowed the owned generator based on fresh telemetry and a short lease before each iteration. It aborts on stale/lost monitoring, CPU/RAM/swap/I/O/load pressure, database connection pressure, FPM queueing, failed service state, new 5xx or >2s durations in the shared log. Target non200, timeout or >2s duration also aborts. A 130-second external limit bounds execution. No production service was stopped by the watchdog.

Successful completion and no observed new errors cannot prove all sites healthy: sites without natural traffic have no positive request evidence. WordPress page rendering, Next SSR and Node dynamic paths were not synthetically exercised. Cloudflare hit/origin attribution is unknown; no cache hit was invented. Live Lightsail burst credits and Node event-loop telemetry were unavailable; this narrow fallback does not certify the full monitoring specification or sustainable capacity. Status-only FPM probes use independent listeners.

## Conclusion

This is evidence for the observed light static baseline only. It cannot establish capacity for 10â€“30 pharmacies, 600 users, database-heavy traffic or emergency recovery. Keep existing server for light evaluation; heavier production increases require a separate reviewed scope. No paid upgrade or optimization follows automatically. Historical 500-request failures remain unresolved and are not overwritten by this result.

## Retry monitoring evidence

The full 120-second k6 stage completed, exit 0, without a watchdog abort. This supersedes the earlier interrupted baseline as the latest run, while preserving its historical result. No traffic increase followed.

```json
{
  "monitor_samples": 141,
  "maximum_received_gap_seconds": 2.7040000000270084,
  "maximum_collection_seconds": 0.4568813070654869,
  "pg_deadlocks_max": 0,
  "pg_lock_waits_max": 0,
  "maria_slow_queries_start": "2",
  "maria_slow_queries_end": "2",
  "new_5xx": 0
}
```
