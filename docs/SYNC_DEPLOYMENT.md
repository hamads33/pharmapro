> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Cloud sync (M3A–M4C): deployment, configuration and security assumptions

**Status:** built and tested on Linux with real PostgreSQL 16 and file-backed SQLite. **Not verified on Windows** (DPAPI credential storage, Windows networking, proxies, antivirus); see [`WINDOWS_VERIFICATION.md`](WINDOWS_VERIFICATION.md) §G. **Cloud sync is not a backup** and not a disaster-recovery solution: the desktop cannot be restored from the cloud, and backups of the desktop (M4A/M4B, [`BACKUP_ENCRYPTION.md`](BACKUP_ENCRYPTION.md)) and of the cloud database ([`runbooks/POSTGRES_DEPLOYMENT.md`](runbooks/POSTGRES_DEPLOYMENT.md) §4) are separate. **Nothing has been deployed to a real server yet.** The step-by-step server procedure, with the `deploy/` scripts, is [`runbooks/POSTGRES_DEPLOYMENT.md`](runbooks/POSTGRES_DEPLOYMENT.md); this page is the configuration reference.

## What runs where

| Part                               | Runs on                              | Holds                                                                                                                                              |
| ---------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop app (Electron)             | The pharmacy's checkout PC (Windows) | The operational SQLite database (source of truth) and the sync journal; its own device token (DPAPI-encrypted). **No** cloud database credentials. |
| Cloud API (`apps/api`, Fastify)    | A server you operate                 | `DATABASE_URL` (PostgreSQL). Exposes `/health` and `/sync/v1/*`.                                                                                   |
| PostgreSQL 16                      | Managed or self-hosted               | `sync_*` (devices, event log, diagnostics) and `store_*` (projections).                                                                            |
| Owner dashboard (`apps/admin-web`) | Static site                          | Nothing; reads `/health` (freshness only in M3A; business pages are M3B).                                                                          |

## Deploying the cloud side

1. **PostgreSQL 16**, a database and a role that owns it. Enable encrypted connections to the database if it is not on the same host.
2. **API environment** (`apps/api/.env`, see `.env.example`):
   - `NODE_ENV=production`, `DATABASE_URL=postgres://…` (required in production), `HOST`, `PORT`;
   - `CORS_ORIGINS=https://dashboard.example.com` (dashboard origins; GET, plus POST for owner sign-in only);
   - `OWNER_SESSION_SECRET` (32+ random characters) and `OWNER_COOKIE_SECURE=1` (both required in production);
   - `OWNER_MFA_KEY` (32+ random characters, different from the session secret, never changed; required in production) — encrypts owner authenticator secrets;
   - `OWNER_MFA_REQUIRED` — always on in production (`0` is refused at start-up, Q-70): the owner must enrol two-step verification before any report opens;
   - `TRUST_PROXY=1` **only** when your own reverse proxy terminates TLS in front of the API.
3. **Migrate** as the database owner: `pnpm db:pg:migrate` (advisory-locked, checksummed; `0002_sync`, `0003_owner_dashboard`, `0004_owner_mfa`, `0005_rate_limits`). Then apply `database/postgres/roles.sql` (**again after every migration**: it grants the app role access to new tables such as `api_attempt_limits`) and run the API as the least-privilege role it grants (row access only: no DDL, cannot disable the event-log triggers). Tested in `apps/api/src/db/roles.test.ts`.
4. **TLS:** put the API behind HTTPS with a certificate the Windows PC trusts (e.g. a reverse proxy with a public CA certificate). The desktop refuses `http://` in installed builds and refuses redirects.
5. **Build & start:** `pnpm --filter @pharmapro/api build` then `node dist/server.js` (or `pnpm --filter @pharmapro/api start`) under a process supervisor.
6. **Back up the PostgreSQL database**: WAL archiving + nightly dumps + weekly base backups (`deploy/backup/`), point-in-time recovery ≥ 14 days, an off-site copy, and a monthly `scripts/recovery/cloud-restore-test.sh`; see `docs/DISASTER_RECOVERY.md`. Sync is not a backup of the PC. If the cloud is ever restored to an older point, the desktop detects that it lost acknowledged changes and **stops** ("cloud behind"); an administrator then uses Sync Center › Send lost changes again, which also works beyond 30 days from the local archive (Q-67). Do not delete or re-pair.

## Owner dashboard (M3B)

1. Serve `apps/admin-web/dist/` over HTTPS on the **same registrable domain** as the API (e.g. `dashboard.example.com` and `api.example.com`). The sign-in cookie is `SameSite=Strict`, so a dashboard on another domain cannot sign in. Build it with `VITE_API_BASE_URL=https://api.example.com`.
2. Create the owner account on the server: `pnpm --filter @pharmapro/api sync:admin owner-invite owner@example.com "Owner name"`. It prints a one-time link (30 minutes); replace `<dashboard address>` and give it to the owner over a trusted channel. The owner chooses a password of at least 12 characters.
3. Forgotten password: `sync:admin owner-reset <email>` (new one-time link; using it ends every existing session). Lost or leaving: `sync:admin owner-disable <email>` (sessions end at once).
4. Two-step verification (TOTP) is in Account › Two-step verification; sign-in then needs a code or a one-time recovery code. Phone and recovery codes lost: `sync:admin owner-reset-mfa <email> "<reason>"` after confirming identity (audited). There is no e-mail delivery (Q-60).

## Pairing the checkout PC (once)

1. On the server: `pnpm --filter @pharmapro/api sync:admin pair` → prints `ABCD-EFGH-JKLM`, valid 15 minutes, one use.
2. Give the code to the pharmacy administrator over a trusted channel (phone call, in person).
3. On the checkout PC, signed in as an administrator: **Sync Center** → Cloud address `https://…`, Pairing code, Name → **Pair with the cloud**.
4. The existing history uploads in the background (progress bar "Initial upload of existing records"). Checkout keeps working. When "Waiting to send" reaches 0, press **Compare with cloud**: it must say "The cloud matches this computer".

Only one checkout installation per cloud database is accepted; pairing a different installation is refused.

## Operating

| Task                                                  | Command / place                                                                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Freshness, last reconciliation                        | `sync:admin status`, `GET /sync/v1/status`, `/health` `checks.sync`, dashboard › Sync & data health                                                                |
| List devices                                          | `sync:admin devices`                                                                                                                                               |
| Revoke the device (lost/stolen PC, leaked credential) | `sync:admin revoke active` (immediate). Then, on the PC: Sync Center › Disconnect, and pair again with a new code: history continues from where the cloud stopped. |
| Rotate the credential                                 | Desktop: Sync Center › Replace credential (administrator).                                                                                                         |
| Investigate refused events                            | `sync:admin rejected` (cloud) — the events also stay on the desktop until resolved.                                                                                |

## Limits and retention

| Limit                     | Value                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Events per upload         | 500 (≤ ~1.5 MB per request; server body limit 2 MB)                                                                                                     |
| One event's row data      | 64 KB                                                                                                                                                   |
| Request timeout (desktop) | 30 s                                                                                                                                                    |
| Retry backoff             | 5 s doubling to 5 min, ±20 % jitter; refused events every 15 min; revoked / cloud-behind / installation mismatch: no automatic retry                    |
| Pairing                   | code valid 15 min, single use; 5 failed attempts per 15 min per client address and overall (kept in PostgreSQL; survives restarts)                      |
| Desktop journal           | acknowledged events leave the live journal after 30 days and are moved to the local append-only archive (Q-67); unacknowledged events are never deleted |
| Owner sign-in limits      | per account: 5 failures (password or code) → 15 min lock; per address: 10 sign-ins / 30 codes / 10 token uses per 15 min, kept in PostgreSQL            |
| Cloud event log           | kept indefinitely (immutable); retention is an owner decision (Q-51)                                                                                    |
| Data considered stale     | no batch for 30 minutes                                                                                                                                 |

## Security assumptions (must hold for the guarantees to hold)

1. The API is reachable only over HTTPS with a valid certificate; the TLS proxy is under your control.
2. The Windows account that runs PharmaPro is not shared with untrusted people (DPAPI binds the credential to that account; anyone who can run code as that user can use the credential).
3. The server operator who creates pairing codes and revokes devices is trusted; the CLI requires shell access to the server with `DATABASE_URL`.
4. The PostgreSQL credentials never leave the server; nothing on the desktop can query PostgreSQL directly.
5. A copy of the desktop database restored on another PC carries the same `installation_id`; only the active, paired device can upload. Moving to a new PC follows [`DISASTER_RECOVERY.md`](DISASTER_RECOVERY.md) §2 / §8a; a restored PC older than the cloud is checked with the dry-run report first (Q-66).
6. Local timestamps in events come from the PC clock (guarded since M2A, not trusted for security); the cloud records its own `received_at`.

## Personal data sent to the cloud

User display names and roles (not usernames, passwords or lockout state), the names of people who recorded/authorised actions, supplier contact details, audit-log summaries/details (failed sign-in, failed authorisation and lock-out entries are **not** sent, because they quote what was typed as a user name), return reason notes. No customer identities are stored by PharmaPro. Whether this is acceptable, where the cloud may be hosted and for how long data is kept are owner decisions (Q-50, Q-51).
