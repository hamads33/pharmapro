> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](../IMPLEMENTATION_STATUS.md), [audit evidence](../DOCUMENTATION_AUDIT_REPORT.md), [decisions](../DECISION_REGISTER.md), and [release gate](../FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](../MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Runbook: PostgreSQL + API deployment (M4C staging, later production)

**Status: NOT EXECUTED on any real server.** Every script below was tested only on a local disposable PostgreSQL 16 and nginx 1.24 in the development container.

**Rules:**

- The target named so far is an AWS Lightsail instance that already runs websites and MariaDB.
  - **Do not install anything there** until step 0 passes and the owner or operator has authorised it in writing.
  - Never touch the existing websites, MariaDB, DNS or other services.
- PostgreSQL is the only cloud database. Never MySQL or MariaDB.

## 0. Go / no-go (read-only)

1. Run `bash deploy/capacity-check.sh > capacity-$(date +%F).txt` on the candidate server. It changes nothing.
2. Thresholds:
   - at least 1.2 GB of available RAM;
   - at least 10 GB of free disk;
   - 5-minute load below 0.7 × CPUs.
3. If it says NO-GO, use a separate small instance or a managed PostgreSQL instead.
4. Record the decision, the date and the approver in `docs/evidence/`.
5. Decide the hostnames (e.g. `api.<domain>`, `owner.<domain>`) and who changes DNS. **The DNS change is the owner's or operator's action.**

## 1. Install (authorised only)

```bash
sudo apt-get install postgresql-16 nginx certbot python3-certbot-nginx   # Ubuntu 24.04 versions
sudo cp deploy/postgres/pharmapro.conf /etc/postgresql/16/main/conf.d/    # small memory, WAL archive, local only
sudo cat deploy/postgres/pg_hba.pharmapro.conf   # merge by hand ABOVE the generic lines
sudo systemctl restart postgresql
sudo -u postgres deploy/postgres/setup.sh --authorized             # roles + DB + /etc/pharmapro/*.env (600)
```

`setup.sh` is idempotent. It creates:

- `pharmapro_migrator`, which owns the schema and is used only for migrations;
- `pharmapro_app`, the runtime role, with row privileges only and NOINHERIT.

## 2. API

1. Build with `pnpm install --frozen-lockfile && pnpm --filter @pharmapro/api build`, then copy it to `/opt/pharmapro/<release>` with `/opt/pharmapro/current` symlinked to it (run as the `pharmapro` system user).
2. Create `/etc/pharmapro/api.env` (mode 600, owner root; systemd reads it before starting the service as `pharmapro`) with the `DATABASE_URL` line from `/etc/pharmapro/app-db.env` (the **app** role, never the migrator) and:
   - `NODE_ENV=production`;
   - `OWNER_SESSION_SECRET` and `OWNER_MFA_KEY`: two different values, each from `openssl rand -base64 48`;
   - `OWNER_COOKIE_SECURE=1`;
   - `TRUST_PROXY=1`;
   - `CORS_ORIGINS=https://owner.<domain>`.
3. Two-step verification is mandatory in production (`OWNER_MFA_REQUIRED` cannot be 0).
4. Migrate as the migrator, then (**after every migration**) grant the runtime role its row privileges. Without the second command the API, which connects as `pharmapro_app`, cannot use new tables:

   ```bash
   sudo bash -c 'set -a; . /etc/pharmapro/migrator.env; cd /opt/pharmapro/current &&
     pnpm db:pg:migrate && psql "$DATABASE_URL" -v app_role=pharmapro_app -f database/postgres/roles.sql'
   ```

5. Install the service: `sudo cp deploy/systemd/pharmapro-api.service /etc/systemd/system/ && sudo systemctl enable --now pharmapro-api`. It listens on 127.0.0.1:4000 and runs hardened.

## 3. HTTPS (nginx)

1. Install `deploy/nginx/pharmapro.conf` as a **new** site file. Do not edit the existing sites.
2. Run `sudo nginx -t`.
3. Run `sudo certbot --nginx -d api.<domain> -d owner.<domain>`.
4. Then `sudo systemctl reload nginx`. Use reload, not restart, to keep the existing websites up.

**Check:**

- `curl -I https://api.<domain>/health` returns 200 with HSTS and nosniff headers.
- `http://` redirects with 301.
- The desktop pairing refuses plain http.

## 4. Backups and monitoring

1. Install cron entries as the postgres user:
   - `deploy/backup/nightly-backup.sh` nightly;
   - `deploy/monitoring/check.sh` every 5 minutes.
2. Install `deploy/backup/wal-archive.sh` as `/usr/local/bin/pharmapro-wal-archive` (the `archive_command` in `pharmapro.conf` calls it).
3. Install `deploy/logrotate/pharmapro`.
4. Set `OFFSITE_CMD` so dumps leave the server.
5. **Before any real data,** run `deploy/backup/pitr-drill.sh` on the server. It uses scratch clusters on ports 55432/55433. Then do one real restore of a nightly dump into a scratch database.

## 5. Staging acceptance (M4C gate)

- [ ] HTTPS with a trusted certificate.
- [ ] The desktop pairs over HTTPS from the pharmacy network.
- [ ] 50 sales are synced, and Compare with cloud says "matches".
- [ ] The owner enrols two-step verification, and the dashboard shows the same totals.
- [ ] `sync:admin verify` is OK.
- [ ] The nightly dump and WAL are archived and copied off-site.
- [ ] The PITR drill passes on the server.
- [ ] Monitoring alerts when the API is stopped.
- [ ] The rollback (ROLLBACK.md) has been rehearsed once.
