> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M4C review: PostgreSQL staging preparation

**Status: prepared, NOT DEPLOYED.**

- No real server was touched.
- Nothing was installed on the AWS Lightsail instance, which hosts websites and MariaDB.
- No DNS, MariaDB, website or service was changed.

## Deployment kit (`deploy/`)

| File                                                          | Purpose                                                                                                   | Tested where                                                                                                              |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `capacity-check.sh`                                           | Read-only go/no-go report for a candidate server                                                          | Local container                                                                                                           |
| `postgres/setup.sh`                                           | Roles (migrator / least-privilege app), database, env files at mode 600; needs `--authorized`; idempotent | Local PostgreSQL 16: run twice, migrations, API health OK                                                                 |
| `postgres/pharmapro.conf`, `pg_hba…`                          | Small-memory settings, WAL archiving, local-only access                                                   | Config reviewed; archive used by the drill                                                                                |
| `systemd/pharmapro-api.service`                               | Hardened service, 512 MB limit                                                                            | Not run (no systemd in the container)                                                                                     |
| `nginx/pharmapro.conf`                                        | TLS, HTTP→HTTPS, security headers, SPA routing                                                            | `nginx -t`; loopback TLS with a self-signed certificate: HTTP/2 200, 301 redirect, SPA route 200                          |
| `backup/wal-archive.sh`, `nightly-backup.sh`, `pitr-drill.sh` | WAL archive, dumps + weekly base backups, PITR drill                                                      | **Drill PASS** on scratch clusters (`docs/evidence/m4c-pitr-drill.txt`): 67 of 160 sales at T, verify OK, dump restore OK |
| `monitoring/check.sh`, `logrotate/`                           | Health, disk, backup age; log rotation                                                                    | Reviewed                                                                                                                  |

**Bug found and fixed by the drill:**

1. WAL retention by file age deleted a base backup's start segment. Retention now uses `pg_archivecleanup` keyed to the base backup's `START_WAL`.
2. Sync batches could split a sale. Fixed in the desktop engine.

## Gate status

| Item                               | Status                                                         |
| ---------------------------------- | -------------------------------------------------------------- |
| Scripts and runbooks               | **PASS** (local)                                               |
| Server capacity measured           | **NOT TESTED** (needs the operator to run `capacity-check.sh`) |
| Server installation                | **BLOCKED** (needs written authorisation)                      |
| HTTPS with a trusted certificate   | **NOT TESTED** (needs DNS and a server)                        |
| PITR on the real server            | **NOT TESTED**                                                 |
| Off-site backup copy               | **NOT TESTED** (`OFFSITE_CMD` destination not chosen)          |
| Desktop to staging sync over HTTPS | **NOT TESTED**                                                 |

## Runbooks

- [runbooks/POSTGRES_DEPLOYMENT.md](runbooks/POSTGRES_DEPLOYMENT.md)
- [runbooks/ROLLBACK.md](runbooks/ROLLBACK.md)
- [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md)
