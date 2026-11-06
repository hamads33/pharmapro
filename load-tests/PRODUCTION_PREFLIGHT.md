# Production preflight follow-up

Owner authorizes production as the location and authorizes completing the checks. This resolves the former staging-location decision for a **small separately bounded production validation**, not a 600-VU automatic production ramp. The 600-VU script remains staging-only; production guardrails are unchanged.

Audit UTC: 2026-11-06T20:30:35Z. Read-only sampling CPU 0.2–2.81%, minimum available RAM 2.47 GiB, max I/O wait 0.1%, swap-in/out 0 pages. Database counters and capability evidence: [production-preflight.json](audit-evidence/production-preflight.json). Existing Nginx configuration still matches its protected baseline. Two exact static assets were reverified from configuration and filesystem only; no domain was probed. Current static-target authorization derives from the owner's explicit production instructions; dynamic routes are not inferred approved/safe.

## Verified missing observability

- No active `stub_status` directive in inspected Nginx configuration.
- No active `pm.status_path` or `pm.status_listen` directive in inspected FPM pool configurations.
- No `$request_time` field in inspected Nginx configuration.
- No active recognized CloudWatch-agent/Prometheus/Grafana/Netdata/Datadog unit; other per-user or custom monitoring remains possible but unverified.
- AWS CLI absent in inspected command path, no authorized Lightsail metric integration established.
- Node event-loop exporter not established; no process environment or inspector was accessed.

CPU/RAM alone cannot satisfy the requested complete watchdog. No fabricated zeros or monitoring-complete flag were supplied. **No synthetic traffic was generated.**

## Concrete remediation proposal — not applied

1. Use existing Lightsail Metrics read-only access for burst percentage/history. Prefer an approved existing account connection or operator-supplied dated metric export; no new paid custom metrics. A static screenshot can inform baseline review but cannot supply a live watchdog stream.
2. Review a loopback-only Nginx status listener with access restricted to local monitoring, plus a separate privacy-preserving performance log containing timestamp/status/request duration/site alias only. Preserve existing logs. Validate config, review backup/rollback, and obtain explicit config/reload authorization before applying. No public status page or firewall opening.
3. Review FPM status on a restricted dedicated local status listener; determine whether the installed pool supports it and whether a reload is needed. It must not compete with normal public request handling or disclose requests publicly. Explicit config/reload authorization required.
4. Inventory the exact Node processes and check for existing event-loop metrics without enabling an inspector. If absent, propose application-scoped instrumentation separately; no arbitrary production code injection or restart.
5. Complete the read-only DB adapter for connection headroom, lock/query duration, transaction error and existing pool telemetry. Do not enable extensions, general query logging or slow-query config changes implicitly. Treat unavailable history as unavailable.
6. Integrate the generator-local telemetry adapter and test supervisor/permit behavior offline, including loss of each signal and clean termination. Establish positive per-site passive health/latency evidence before launch. Where inactive sites have no passive samples, propose expressly authorized minimal probes of reviewed endpoints; do not assume an empty log proves health.

These changes may require production config edits/reloads or instrumentation. The current request permits read-only preflight and prohibits unapproved service/settings changes; none were performed. After the specific remediation is reviewed/authorized and verified, propose <=2 production VUs, <=0.2 target RPS, 120 seconds on exact safe targets, with no automatic increase. Historical 7.8% failure burst results are not a pass or a reason to bypass missing telemetry.
