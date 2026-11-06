# Distributed website capacity framework

Default mode validates configuration and generates **zero HTTP traffic**, including no permit-broker calls. No current domains are enabled. Example `.invalid` hostnames are placeholders, not authorized targets. Do not use this framework to repeat previous production bursts.

## Environment and approval boundaries

The 20-minute 500–600-VU schedule is **isolated staging only**. No equivalent staging copy of all hosted applications exists or has been verified. PharmaPro's private deployment shares the production host; it is not an isolated equivalent environment. Existing local containers are not evidence of equivalent data/cache/DB/CPU/RAM configuration. No paid resources were provisioned.

Before execution: verify separate host/network/DB/credentials from production, matching 2-vCPU/4-GB limits, representative synthetic data, cache settings and database parameters; record evidence and explicit approval. A manual JSON flag is an assertion requiring independent review, not technical isolation proof. No configuration flag authorizes itself.

Discover frameworks from deployed manifests/source, not labels. Review each GET's implementation for writes, session/audit side effects, external calls and large responses. Record owner-approved domain, exact query-free path, authorization reference and read-only review. Check DNS/CDN routing without origin overrides. Do not bypass Cloudflare/WAF/cache or security controls. Do not fetch admin/login/checkout/uploads/cron/webhooks, forms or large media. Search requires explicit side-effect review and a separately reviewed exact path design; generic query inputs are intentionally unsupported.

## Proposed staging distribution

| Category    | Share | Peak VUs |
| ----------- | ----: | -------: |
| WordPress   |   30% |      180 |
| Node        |   25% |      150 |
| Next.js SSR |   20% |      120 |
| PHP         |   15% |       90 |
| Static      |   10% |       60 |

This is the requested starting proposal, not measured traffic weights. A site has one primary category; DB and cache technologies are attributes, avoiding double counting. Missing categories are renormalized and explicitly reported. With all categories enabled the above counts are exact. Category stages scale to 50,150,300,500,600,0 aggregate VUs over 3,3,3,3,5,3 minutes. Rounding at intermediate stages can differ slightly by category. `totalUsers` scales the peak up to 600; `durationScale` scales stage durations up to 2x. Production ignores ramps and permits at most 2 VUs/0.2 RPS for 120 seconds; every later change requires separate approval.

Within each category site and endpoint selection is weighted. Weights must come from comparable time windows of approved access logs, excluding bots/monitoring, failed requests and non-target activity. Bounded historical tails are not valid weights. Per-request selection makes expected request weights, not fixed users per domain; report achieved distribution rather than claiming deterministic per-domain user allocation. Active VUs include think time, broker-denied waits and requests. They are not simultaneous HTTP requests or DB transactions.

Each iteration sleeps a random 3–15s, then requests one exact endpoint if it obtains a permit. No retries, redirects, browser asset discovery or cache-bypass headers. One synchronous request per VU bounds connections to active VUs; TLS remains verified. The shared local watchdog broker spaces target permits globally and per site, with zero accumulated burst tokens. Defaults: 10 target RPS aggregate, 2 per example domain. Denials reduce throughput; requests are never caught up. Broker controls _permit issuance_: scheduling between permit and GET can shift actual wire-start spacing; hard network packet shaping is not claimed. Control-plane broker traffic must be excluded from application RPS/error statistics.

Use conservative ceilings first. At 600 VUs and average 9s think time, unconstrained demand could approach 67 RPS before latency; a 10-RPS cap intentionally suppresses it. Report permit denials and achieved load. Such a run tests 600 paced sessions under a cap, not unrestricted 600-user workload. Raise staging caps only through reviewed plans.

## Validation without traffic

```bash
bash load-tests/monitoring.sh
bash load-tests/watchdog.sh
python3 load-tests/watchdog.py --config load-tests/targets.example.json
K6_NO_USAGE_REPORT=true k6 run load-tests/k6-multi-site.js
```

No `EXECUTE=YES` means no HTTP calls. Default k6 scenarios each perform one no-op iteration. Local k6 usage telemetry is disabled. Do not add CLI `--vus`/`--stage` overrides or externally change scenario configuration.

## Independent watchdog

`monitoring.sh sample` is a bounded `/proc` collector intended for verified SSH; it **does not return complete telemetry**. It labels unavailable fields and cannot pass the watchdog's launch gate. No monitoring agent/configuration was installed. A reviewed generator-local executable supplied to `--telemetry` must issue read-only authenticated monitoring queries and emit one complete JSON object with the exact fields validated in `watchdog.py`. It must not print secrets, domains, database queries or customer rows.

Required fields include CPU/RAM/swap/I/O/load/network, existing Lightsail burst percentage, PostgreSQL/MariaDB used connection fractions, Node event-loop delay, PHP-FPM worker utilization, Nginx connections, new 5xx count, rolling target p95, protected-site health and DB exhaustion. All must have reliable availability; timestamp <5s old. `monitoring_complete=true` is a reviewed adapter assertion, not inferred from low CPU. Query/lock/pool/error telemetry must accompany the run evidence. No automatic fallback or invented zero values for unavailable data.

Current gaps: no scoped CloudWatch/Lightsail account access, no established event-loop exporter, no verified FPM/Nginx status sources, no reliable per-site positive health/latency baseline. Query duration/lock-wait/pool metrics are unverified. Enabling extensions/status routes/custom metrics/config changes is not authorized. If existing metrics cannot supply the adapter, remain blocked and obtain a separate observability plan approval.

Conservative stops: CPU >65% for 15s; RAM <1 GiB; swap activity in two samples; I/O wait >10% immediately; load >1.5 for 20s; burst capacity <20%; DB fraction >=80%; new 5xx, p95>2s, Node loop>100ms, FPM busy>=80%, protected health failure, invalid/stale/unavailable monitoring. These are intentionally stricter than the requested maximum production thresholds. First target timeout, 5xx, 429 or >2s request also aborts k6. Signal only the owned k6 process group, never server services. Parent-death protection, 1s TERM-to-KILL escalation and wall-time deadline bound generation. Ctrl+C stops the owned child. Stale broker refuses permits even while a telemetry command is blocked. A restarted broker cannot silently resume a run.

The supervisor serves only loopback on the generator; do not publish its port. Only one broker/test per generator port and one generator per approved run. Run on a Linux test machine, never the Lightsail host. A per-domain rate limit shared across multiple origins/subdomains needs combined configuration review; no multi-generator coordination exists.

## Execution gate — illustration only, NOT approved now

```bash
# Run only after reviewed adapter, target approvals, isolated staging and stop-path rehearsal.
CONFIRM=RUN-isolated-staging bash load-tests/watchdog.sh run   --execute --config /private/approved-targets.json   --telemetry /private/reviewed-readonly-adapter --evidence-dir /private/new-run
```

Keep private configs/results outside Git. `watchdog.py` owns k6 and injects execution/permit configuration. Do not launch traffic directly or bypass the broker. CPU/burst/recovery/other-site baselines must be established before the run, with 5-minute pre/post passive windows. Verify supervisor exit, stale telemetry, all threshold windows, Ctrl+C, child exit, hard deadline and unrelated-process survival in an offline environment before approval. Earlier dummy-process tests do not certify this new integrated framework.

## Reporting and optimization

See `results-report.md`. Raw k6 JSON includes target and broker traffic: filter `scope=target`, group by site/category/endpoint, retain failures/zero-duration requests, calculate timeout/connection error codes, and correlate timestamped infrastructure samples. Record peak rolling throughput and measured VU series, successful counts and error denominators. `http_req_duration` excludes connection setup; also retain blocked/connect/TLS/wait timing. Cache headers are observations, not origin hit proof; unknown is not MISS. Origin request attribution needs existing edge/origin logs and access authorization. No DNS/hosts overrides bypass the CDN.

Recommend cache/query/worker optimizations only after measurements. Do not automatically apply WordPress caching, PHP worker changes, Nginx cache, DB pool/index/query tuning, Next static generation or CDN changes. Connection-pool growth can worsen DB contention. Capacity claims require representative dynamic work, not static health traffic.

Technical reference: [Grafana scenario executors](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/). Ramping VUs alone does not enforce aggregate RPS; the independent broker supplies explicit shared pacing.
