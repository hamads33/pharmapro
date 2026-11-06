# Approved monitoring changes applied

Owner explicitly approved the remediation proposal, including configuration changes and graceful reloads. On 2026-11-06 20:32 UTC, root-only rollback backups were saved under `/var/backups/pharmapro-monitoring/20261106T203221Z` before editing.

- Added a private Nginx status listener on **127.0.0.1:19090**, no firewall or public listener changes.
- Enabled nine independent FPM status sockets and loopback-only Nginx FastCGI status routes; all nine returned valid JSON. Existing pool process limits and application code unchanged.
- Added an independent per-vhost performance log with timestamp, site alias, HTTP status, duration and byte count; original logs retained. No request URLs, IP addresses, query strings or cookies in the new log.
- Added daily/10MiB-check/seven-copy compressed log rotation using copytruncate, without signaling services. This is evaluated on the existing rotation schedule, not a continuous size cap; record loss during copytruncate is possible and monitoring must fail closed on truncation.
- Both nginx and PHP-FPM configuration tests passed before graceful reloads. Nginx/FPM/MariaDB/Redis master PIDs were unchanged; no service restart occurred. All inspected services remained active.

Evidence: [apply](audit-evidence/private-monitoring-applied.json), [verify](audit-evidence/private-monitoring-verified.json). Old preflight missing-status statements describe the historical state; this document supersedes those specific findings. The protected original Nginx hash baseline is now intentionally changed by these approved edits; do not describe it as unchanged after this timestamp.

AWS burst metrics, Node event-loop instrumentation and comprehensive query-duration/pool/lock history are still unavailable. No arbitrary Node code injection, new paid service, metrics agent, database setting change or production application deployment was performed. This does not certify the full 600-VU monitoring plan.
