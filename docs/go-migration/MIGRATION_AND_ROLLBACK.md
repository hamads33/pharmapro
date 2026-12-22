# Migration gate

Do not cut over. The following procedure is for an isolated rehearsal.

1. Record release identifiers, existing API hostnames, SSL trust, client versions, device enrollment, sync high-water marks, signing key IDs and current migration checksums.
2. Back up and restore an isolated snapshot. Compare api verify results with the existing sync verification CLI. Reconcile receipts, sale lines, payments, returns, allocations, batch balances, audit and licensing data. Stop on any unexplained difference.
3. Quiesce writes at the proxy, drain and stop the current server. Retain its binary, web assets, environment and secrets. Let POS terminals queue offline. Never allow both servers to write concurrently.
4. Run only backward-compatible, reviewed migrations. Restore least-privilege grants. Start the candidate on an internal port with the same database and secrets. Test health and authorization, then atomically change proxy upstreams while preserving paths, hostnames and cookies. Test a bounded client canary and reconcile before reopening.
5. On regression, block writes and drain Go. Snapshot the latest database and compare its ledger and acknowledged sequence with the preceding snapshot. For a proven compatible schema, start the old service against the latest database and route back after verification. Do not restore the earlier dump and lose intervening writes. If compatibility or integrity is uncertain, keep writes paused and recover to a separate cluster with WAL and a verified reconciliation plan. No destructive downgrade is authorized.
