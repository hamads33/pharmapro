> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](../IMPLEMENTATION_STATUS.md), [audit evidence](../DOCUMENTATION_AUDIT_REPORT.md), [decisions](../DECISION_REGISTER.md), and [release gate](../FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](../MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Runbook: rollback

**The desktop is the source of truth and works offline.** No cloud rollback can lose a sale that the PC still holds.

## API release rollback

1. Run `sudo systemctl stop pharmapro-api`.
2. Point `/opt/pharmapro/current` at the previous release directory.
3. Run `sudo systemctl start pharmapro-api`, then check `/health`.
4. **Schema:** migrations are forward-only.
   - If the new release ran a migration that the old code cannot read, restore the pre-deploy dump (below) instead of running old code on the new schema.
   - Take `pg_dump -Fc` **before every migration**.

## Cloud database rollback (restore)

1. Stop the API.
2. Restore one of these into a **new** database name, never over the existing one:
   - the pre-deploy dump: `pg_restore -d pharmapro_restored …`;
   - a PITR target.
3. Re-apply `database/postgres/roles.sql` to it as the migrator (grants are not always carried by a restore), then run `sync:admin verify` against it.
4. Switch `DATABASE_URL`, then start the API.
5. The desktop reports `cloud_behind`. Follow [DISASTER_RECOVERY.md](../DISASTER_RECOVERY.md) §7: "Send lost changes again". The §8 archive covers events older than 30 days.
6. Keep the old database read-only until Compare with cloud says "matches".

## Undeploying from a shared server

1. `systemctl disable --now pharmapro-api`.
2. Remove the PharmaPro nginx site file, run `nginx -t`, then reload.
3. Drop `pharmapro` and its roles only after a final dump has been archived.
4. The other websites, MariaDB and DNS are never part of this procedure.

## Desktop rollback

1. Reinstall the previous installer. It keeps the data, because `deleteAppDataOnUninstall: false` is set.
2. An older app refuses a database that a newer version upgraded. In that case restore the automatic pre-upgrade backup ([DISASTER_RECOVERY.md](../DISASTER_RECOVERY.md) §9).
