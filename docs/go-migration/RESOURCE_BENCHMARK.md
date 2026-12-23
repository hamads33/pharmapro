# Resource measurements

The evidence does not establish reliable operation on a 512 MiB VPS. The Linux cgroup limits services to 536870912 bytes, one CPU quota and zero swap. The host kernel, Docker VM overhead and generator are outside the budget. Host contention affects elapsed time. See [fixture instructions](../../goapp/bench/README.md) and adjacent raw CSV and JSON files.

| Profile | Seconds | HTTP 200 / total | requests/s attempted | idle / peak MiB | p50 / p95 / p99 ms |
|---|---:|---:|---:|---:|---:|
| one |30.203|120/120|3.97|85.21 / 96.88|47 / 94 / 156|
| three |60.234|713/713|11.84|157.46 / 180.48|47 / 109 / 156|
| extended |60.484|647/647|10.70|169.13 / 201.84|78 / 250 / 875|
| bounded routine |30|223/223|7.43|194.21 / 357.68 across phases|46 / 145 / 442|
| bounded surge |30|764/1046|34.87|same run|401 / 1119 / 3439|
| bounded recovery |30.488|207/209|6.86|same run|43 / 459 / 989|

The first two tests ran APIs and PostgreSQL with a simple three-event sale and an early nonrepresentative session fixture. Extended used corrected cookies, three pharmacies, shared PostgreSQL, Nginx TLS and licensing health checks. CPU averaged 52.1% with 13.2 s throttled. Each database was about 11 MB. Dump took 2.891 s during traffic. Restore took 18.453 s with peak 230.50 MiB and verified 930 events, 310 sales and 3,100,000 paisa.

The phased test seeded 300 sales per shop, 40 products, stock and two-line discounted transactions. With 18 clients the first surge had two 503s and one timeout in 199 requests. A subsequent run aborted on a write timeout. After limiting active report queries to two per instance and waiting up to 200 ms, bounded completed with 282 surge and two recovery 503s. Recovery failed its acceptance test. No cgroup OOM. All three stores matched 323 sales, 2785 events, 980803 paisa and 19030 units each. Database sizes were 13376535, 13360151 and 13401111 bytes. The concurrent dump took 9.361 s. Restore verified 2705 events in 7.843 s with overall peak 372.38 MiB. See [bounded summary](../../goapp/bench/bounded/summary.json).

The one-second admission timeout was evaluated on candidate 8a3d3fd and the patched build below. The test uses synthetic sessions and elevated fixture database access. Active licensing, native device use, large historical data, host services and an entire operating system still need sizing.

## Matched Windows application processes

[Raw comparison](COMPARISON.txt) records before and after optimization in order. Each process served 120 calls with identical results against 720 sales, gross 5332200 and refunds 308900 paisa. After optimization, Node 24.19.0 reached 6.75 requests/s at 95.32 / 98.50 MiB idle / sampled peak RSS, 5.95 s startup and 100 / 428 / 827 ms p50 / p95 / p99. Go reached 9.05 requests/s at 12.78 / 24.73 MiB, 0.98 s startup and 58 / 360 / 956 ms. Zero errors. Go tail latency was worse. Concurrent builds make the timings noisy. These are process measurements without the database or proxy.

## Patched Go 1.27.5 with runtime grants

[Measured result](../../goapp/bench/patched/summary.json) for build b9d44be. All 2383 requests succeeded in 90.243 seconds, 26.41/s overall. Idle 195.42 MiB, peak 289.15 MiB during traffic and 309.85 MiB including restore. Zero swap and no OOM. The 30-second surge drove CPU throttling. The cumulative throttled counter can include multiple threads. The host also ran development workloads.

| Phase | HTTP successes | p50 / p95 / p99 ms |
|---|---:|---:|
| Routine |222/222|31 / 99 / 136|
| Surge |1940/1940|217 / 492 / 683|
| Recovery |221/221|36 / 222 / 411|

The simultaneous dump took 4.221 s. Restore took 8.538 s and matched 2705 events. Stores one and three each matched 323 sales, 2785 events, 980803 paisa, 19030 units and 13327383 database bytes. Store two matched 324 sales, 2793 events, 982718 paisa, 19028 units and 13335575 database bytes. Scheduling accounts for one extra sale. The earlier aborted setup used direct vendor SQL without the migration ledger. The successful test used both real migrators and role grants.

## Completed endurance measurements, 23–24 December 2026

**The patched build sustained this workload under the shared 512 MiB and one CPU service quota.** Both runs used separate Docker cgroups on the same Windows development host and overlapped. Each group ran three pharmacy processes with separate databases, one PostgreSQL cluster, TLS Nginx and a licensing process serving health checks. Each shop used one owner and one device. Routine work was one request per shop every five seconds with a sale every four minutes. At midpoint 15 additional closed-loop readers ran for 120 seconds during a shop one dump. The three stores used different base prices. Synthetic sessions, small databases and a shared OS user limit extrapolation to real installations. No full VPS or active licensing capacity claim follows.

| 24-hour metric | Earlier build | Patched with runtime grants |
|---|---:|---:|
| Duration s |86400.039|86400.063|
| HTTP successes / attempts |62486 / 62486|62732 / 62732|
| Average requests/s |0.7232|0.7261|
| Overall p50 / p95 / p99 ms |33.75 / 199.92 / 306.17|30.36 / 198.04 / 291.72|
| Idle / peak MiB including restore |181.95 / 229.18|195.21 / 268.93|
| CPU mean including setup |3.17%|3.12%|
| Throttle counter increase s |763.599|636.653|
| Swap bytes / OOM events |0 / 0|0 / 0|
| Backup / restore s |7.025 / 7.775|5.615 / 8.430|

Patched routine p95/p99 was 87/308 ms over 25842 requests. Surge reached 92.09 requests/s with p95/p99 of 227/308 ms across 11051 requests. Recovery p95/p99 was 49/79 ms over 25839 requests. Maximum gap for any shop was 5.096 seconds. No requests timed out.

Each shop ended with 661 sales including seed records, 5489 events and 18017 stock units. Payments reconciled at 2203247, 2401547 and 2599847 paisa respectively. Patched databases occupied 16497687, 16489495 and 16489495 bytes. Both restores matched 4049 events, projections and stock at snapshot time. See [patched summary](../../goapp/bench/secure24/summary.json) and [earlier summary](../../goapp/bench/endurance24/summary.json). Raw timestamps, requests and memory counters are alongside each summary. The harness verifies database contents before writing the summary. Recheck the saved observations from repository root with these commands.

```sh
python goapp/bench/verify24.py goapp/bench/secure24 docs/go-migration/BUILD-SHA256SUMS
python goapp/bench/verify24.py goapp/bench/endurance24 docs/go-migration/SHA256SUMS
```
