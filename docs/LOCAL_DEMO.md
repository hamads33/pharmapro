> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Local demo access

Started on 5 November 2026. This preview uses generated data, separate from the pharmacy's desktop database.

## Owner dashboard

- Address: http://localhost:5174
- E-mail: `owner@pharmapro.test`
- Password: `PharmaDemo!2026`
- Role: owner, with read-only reports.
- Data: 30 medicines and 360 sales over the last 30 business days.
- MFA is optional in this local development configuration. No authenticator or recovery codes were enrolled.

The desktop application keeps its own existing accounts; they were not reset.

## Local PostgreSQL

- Host: `127.0.0.1`
- Port: `55439`
- Demo database: `pharmapro_demo_local`
- Username: `pharmapro_review`
- Password: `pharmapro_review_local`
- Container: `pharmapro-review-postgres-20261105`

These credentials are for local demo and test data only. PostgreSQL and the API bind to loopback. The API is at http://127.0.0.1:4000/health. Use the dashboard's `localhost` address above so it shares the API's cookie site.

## Running and restarting

The dashboard and compiled API run as background Node processes. Their logs are in `C:\Users\OGDCL\pharmapro-build-cache\web-*.log`. API configuration is in the Git-ignored `apps/api/.env`.

After a restart, start the existing database container, then run the API and dashboard in separate terminals:

```powershell
docker start pharmapro-review-postgres-20261105
cd C:\Users\OGDCL\pharmapro
npx --yes pnpm@10.28.0 --filter @pharmapro/api start
```

```powershell
cd C:\Users\OGDCL\pharmapro
npx --yes pnpm@10.28.0 --filter @pharmapro/admin-web dev --host 127.0.0.1
```

The owner login was verified in a headless Edge browser against the real local API and database.

## Vendor Super Admin dashboard

- Address: http://localhost:5175
- E-mail: `superadmin@pharmapro.test`
- Password: `SuperDemo!2026`
- Role: Super Admin.
- First sign-in requires authenticator enrollment: scan the QR code and enter the current 6-digit code. Keep the authenticator key safe; a Super Admin or server operator can reset MFA if access is lost.
- Separate database: `pharmapro_vendor_demo_local` on the same local PostgreSQL host and port.
- Vendor API: http://localhost:4100
- Three demo pharmacies, three demo licences and one demonstration PC. Local-only signing key stays outside the repository.
- Configuration: `apps/license-server/.env` (Git-ignored). Logs: `C:\Users\OGDCL\pharmapro-build-cache\vendor-*.log`

Password login was verified in Edge; authenticator enrollment is left for you. Restart with `npx --yes pnpm@10.28.0 --filter @pharmapro/license-server start` and, in another terminal, `npx --yes pnpm@10.28.0 --filter @pharmapro/license-admin dev --host 127.0.0.1`.

## Updated console controls

The Super Admin console now uses top navigation, with branding settings, audited read-only staff/owner support sessions, staff security controls and per-PC restriction/unpairing. See [SUPER_ADMIN_FEATURES.md](SUPER_ADMIN_FEATURES.md) for scope and delivery requirements.

An additional local staff account is available: `support@pharmapro.test` / `SupportDemo!2026` (Support Engineer; authenticator enrollment required at first sign-in). The temporary UI review Super Admin is disabled after verification. Owner support for Demo Shifa Pharmacy is connected to the local owner API using a separate server-only key; the other demo customers are deliberately not connected.
