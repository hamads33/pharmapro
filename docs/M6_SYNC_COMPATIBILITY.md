> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M6 cloud sync compatibility

## M6A: no protocol change

| Item                                                                                                    | Effect on sync                                                                                              |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| New tables `organizations`, `branches`, `counters`, `user_branch_roles`                                 | Not in `SYNC_TABLES`: not captured, not uploaded                                                            |
| New `app_meta` key `organization_model_version`                                                         | Outside the synced filter (`receipt_prefix`, `returns_release_enabled`)                                     |
| New audit actions (`branch.*`, `counter.*`, `org.*`, `staff.branch_role_changed`, `auth.branch_denied`) | Uploaded like every audit row (generic `store_audit_log`); they contain names and codes, never credentials  |
| Upgrade itself                                                                                          | Adds **no** journal rows (tested), so the acknowledged sequence and the reconciliation counts are unchanged |
| Older cloud API                                                                                         | Unchanged; accepts an upgraded desktop as before (`local_schema_version` is informational)                  |

An installation enrolled before M6A keeps syncing to its existing cloud database without any action.

## Single-tenant assumptions in the cloud today

- `sync_installation_single`: one installation per cloud database.
- `sync_devices_one_active`: one active device.
- `store_*` primary keys are local ids. Two branches could collide on generated ids only by UUID collision, but nothing records _which_ branch a row came from.
- Owner dashboard queries read every `store_*` row.

## Proposed M6D design (for review)

1. **Additive PostgreSQL migration.**
   - Add `organizations` and `branches` tables.
   - Add `organization_id` and `branch_id` to `sync_installation`, `sync_devices` and every `store_*` table.
   - Back-fill the existing single installation with its deterministic `org_<iid>` and `br_<iid>`.
   - Then replace the single-installation index with a uniqueness rule _per branch_.
2. **Streams.** One event stream per (branch, installation) with its own `accepted_through_seq`. Duplicate events are refused by `event_id` (exists). There is no ordering across streams.
3. **Ledgers are never merged by overwriting.** Organization read models are sums of per-branch projections; inter-branch transfers are reconciled from dispatch and receipt events of both branches (M6C/M6D).
4. **Freshness first.** Every consolidated report shows each branch's last accepted batch time. A branch older than a threshold makes the total "provisional".
5. **Isolation tests.** For every owner and report endpoint: another organization's rows and unauthorised branches are invisible.
6. **Schema compatibility.**
   - The desktop sends `protocol_version`. A pre-M6D desktop is treated as the organization's single branch.
   - A new desktop talking to an old cloud stays in single-branch mode.
