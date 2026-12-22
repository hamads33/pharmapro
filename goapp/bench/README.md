# Disposable constrained API benchmark

Use a Linux Docker engine with cgroup v2 and Python 3.12 on the host. Build from goapp using Linux Go 1.27.5.

```sh
CGO_ENABLED=0 go build -buildvcs=false -trimpath -o /tmp/fixture-api .
python3 bench/run.py /tmp/fixture-api 60 3 /tmp/three
python3 bench/run.py /tmp/fixture-api 30 1 /tmp/one
```

Each run starts one temporary PostgreSQL 16 Alpine container with a shared 512 MiB budget, zero additional swap, and a CPU quota of one core. Each Go process has its own database, database owner credential, port bound to host loopback, and random session and MFA secrets. The harness applies migrations, inserts fixture identities, and sends 300 sales per instance through the actual sync endpoint in three batches of 300 events. It checks that other shops reject the first shop's session and vice versa in a ring. Secrets expire with the container. This test uses database owner grants, a shared Unix account, injected test sessions and test mode without interactive MFA or TLS. Never use this setup for production.

One external Python worker per shop issues a request every 250 ms with no catch-up bursts. The ten-request cycle covers pages, filtered HTMX fragments, reports, JSON, status and a three-event sale sync. Each sale has one item, a single cash payment and a total of 10,000 paisa. The dataset omits stock, returns and purchases. After five idle seconds the harness reads memory.current, then starts timed traffic. Halfway through traffic it dumps shop1 and checks the archive directory with pg_restore. The final checks verify event counts, acknowledged sequence, integrity issues and agreement of sales, items and payments in each database. No full restore is performed.

Each output directory contains per-request latency including loopback transport and connection setup, sampled cgroup counters, and a summary. Peak is a lifetime high-water mark including startup, database initialization, seed and backup. Cgroup memory includes page cache. CPU use is the difference in usage_usec divided by elapsed microseconds. The sampler is inside the cgroup. The host OS, Docker VM overhead, Nginx, licensing, browser execution, password hashing and full client behavior are outside this measurement. This short run cannot establish complete system capacity or endurance.

The checked-in runs used Windows Python 3.12 outside Docker Desktop and a Linux amd64 binary built under Ubuntu WSL. Python time.monotonic on this host has coarse granularity, visible in the latency samples. The observed quantiles are approximate, not sub-millisecond measurements. Requests use fresh HTTP connections and do not fetch static assets. The database image ID and executable SHA-256 are in each summary. The dump and archive listing include Docker command overhead. The three-instance CPU counter increased by 20.713 seconds over the 59 sampled whole seconds inside the traffic interval, approximately 35.1% of the one-core quota. Cumulative throttled time increased by 1.792 seconds over that interval. The lifetime counters also include initial synchronized upload pressure.

## Extended run

Use the same build command for the API. The extended harness also needs the Python cryptography package and the local nginx:1.27-alpine Docker image with its PCRE2 library filename libpcre2-8.so.0.12.0. It copies only the executable and that library to the temporary database container and uses a generated TLS certificate pinned by the test client.

```sh
CGO_ENABLED=0 go build -buildvcs=false -trimpath -o /tmp/fixture-license ./license
python3 -B bench/run.py /tmp/fixture-api 60 3 /tmp/extended /tmp/fixture-license
```

The optional fifth argument turns on HTTPS and restore testing. A license binary adds a separate vendor database with four migrations and an ephemeral signing key. The eleventh request in each cycle hits its database-backed health endpoint. This measures a mostly idle licensing process, not activations or refresh signatures. The temporary Nginx routes are for the fixture only. The shared Unix account and generated credentials are unsuitable for a deployment or a security isolation test. Owner sessions now use 43-character URL-safe values to match the legacy cookie validator. The earlier plain HTTP measurements used 64-character hex test cookies with the earlier API build.

After traffic, the harness restores the concurrent dump to a new database and compares its ordered event hash list checksum, sequence boundaries and sale, line and payment totals against the corresponding prefix of the active store. Peak during restore is reported separately from the initial measured peak. The dump uses fixture records only and is destroyed with the container. No live systems or production signing keys are involved.

Additional manual samples under extended were taken with docker exec during traffic. pss.csv reads each service process's Rss and Pss from /proc/PID/smaps_rollup as postgres, pressure.txt records /sys/fs/cgroup pressure, I/O and CPU counters, and database.csv samples pg_stat_database, pg_database_size and the cluster WAL position. Timestamps use epoch seconds. These files are single observations, not peaks. WAL position is not WAL growth. Docker exec sampling also consumes resources inside the quota.


## Phased stress and endurance profiles

Run with a fresh output directory and the same Linux binaries and TLS dependencies as above. Keep the external test generator awake and ensure Docker has adequate local disk for PostgreSQL and its WAL. Endurance is a separate explicit invocation.

```sh
python3 -B bench/run.py /tmp/fixture-api 60 3 /tmp/stress /tmp/fixture-license phased
python3 -B bench/run.py /tmp/fixture-api 86400 3 /tmp/endurance /tmp/fixture-license phased
```

The phased profiles stream observations to CSV and heartbeat JSON Lines. Each phase uses a capped latency histogram with 1 ms buckets, plus a response-code counter. Only the fixture journal for the current upload is retained in memory. The sampled cgroup CSV is copied from the disposable container after traffic. An interrupted run may leave only the last flushed request and heartbeat records. The test does not resume interrupted sessions.

Each installation uses one device and one owner. The seed uploads a cashier, 40 products, 40 units, 40 batches, 40 opening entries, 40 opening movements and 300 two-line sales spread over 30 days. Each subsequent sale has two items, two movements, two allocations, one payment and the sale itself. Quantities vary and every fourth sale has a discount. Before timing starts, each device submits an intentional sequence gap and checks the expected sequence. It then uploads the corrected batch and resubmits after a simulated lost response, requiring the retry to be entirely duplicates. The fixture checks another store rejects its cookie. Final checks compare accepted and event counts, all sale, line, allocation and movement counts, individual and aggregate payment and line amounts, and the expected balances of all 40 stock batches.

The short profile compresses time, with one worker per shop making a request every 400 ms, including one sale roughly every four seconds. In endurance the corresponding intervals are five seconds and four minutes, modeling about 360 sales per store per day. At midpoint the stress window adds five closed-loop readers per shop for 20 seconds in the short profile and 120 seconds in endurance. These readers send new requests as soon as prior responses finish. All three shops continue syncing, with one concurrent shop1 dump at midpoint. No catch-up storm is generated after a slow response. The short profile's final 20 seconds return to three workers. Quantiles classify requests by start time. The stress test records non-200 statuses separately. Routine and recovery phases require successful responses. A write failure aborts the test. This is a controlled rate surge and retry exercise, not a crash or power-loss simulation.

This fixture does not exercise direct customer traffic, mobile hardware, browser JS execution, licensing activations, overnight desktop disconnection, refunds or purchases. The stress result cannot substitute for 24 hours of measurements.
In the endurance configuration, each shop also has a distinct base price. The 60-second stress run uses the same price schedule in all stores to compare their workload.

The Go 1.27.5 revision uses the licensing migrator to create the ledger and distinct runtime roles with database-specific roles.sql grants. The historical results above used owner grants. Test data generation and reconciliation still use elevated fixture access.
