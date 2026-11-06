> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](../IMPLEMENTATION_STATUS.md), [audit evidence](../DOCUMENTATION_AUDIT_REPORT.md), [decisions](../DECISION_REGISTER.md), and [release gate](../FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](../MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M6 architecture decision records

Status of each record: **Accepted** (approved by the owner on 31 Oct 2026 as "Option A", or implemented in M6A) or **Proposed** (for review before M6B–M6E).

## ADR-M6-01: one branch, one database, one writer (Accepted)

**Context.** Since M1, every transaction has been recorded in one local SQLite database:

- serialised with `BEGIN IMMEDIATE`;
- protected by immutable-ledger triggers;
- numbered by one receipt sequence;
- journalled for the cloud in the same transaction.

The single-instance lock in `index.ts` guarantees one process writes it.

**Decision.** A branch's database belongs to exactly one branch and has exactly one writer: the **branch transaction engine**.

- The branch is recorded as `branches.is_local = 1`; the schema allows exactly one.
- Every existing sale, stock movement, purchase and return belongs to that branch **because it is in that database**. No `branch_id` is written into historical rows.
- Other branches can be _registered_ (for user assignment, and later transfers and reporting), but this database never transacts for them.

**Consequences.**

- No ledger is ever merged by overwriting.
- Cross-branch consolidation happens in the cloud, from separate event streams (ADR-M6-05).
- A SQLite file is never shared over SMB, and counters never keep an independent copy (ADR-M6-02).

## ADR-M6-02: Option A, the main checkout PC hosts the branch engine (Accepted, owner-approved)

**Decision.**

- **Main PC.** The branch's main checkout PC runs both the cashier app and the authoritative branch transaction engine. Its counter is `counters.kind = 'main'`, and a unique index allows only one non-revoked main counter per branch.
- **Other counters.** Additional counters (`kind = 'client'`) are LAN clients of that engine (M6B). They hold no ledger.
- **Single-counter pharmacies.** These keep exactly today's behaviour: the main counter _is_ the only counter, and no LAN setup is needed.
- **Portability to Option B.** The engine boundary is the existing service layer (`SalesService`, `ReturnsService`, `PurchasingService`, …) behind a transport-neutral request API. A dedicated server (Option B) can host the same engine later without changing ledger semantics.
- **No automatic failover.** If the main PC is down, client counters **fail closed** for stock-changing work. Recovery is a supervised procedure (see [M6_DEPLOYMENT_OPTION_A.md](../M6_DEPLOYMENT_OPTION_A.md)), never split-brain.

## ADR-M6-03: stable, deterministic identifiers (Accepted)

**Identifier format.** Identifiers are prefixed, immutable and never display names:

- `org_…`, `br_…` and `ctr_…`;
- user ids stay UUIDs.

**Upgraded installations.** The defaults created for an existing installation derive from its `installation_id`:

- `org_<iid>`;
- `br_<iid>`;
- `ctr_<iid>`.

So the same database always upgrades to the same identities. This holds after a restore of the pre-upgrade backup, and when the cloud compares later.

**New branches and counters.** These get random ids (`br_<uuid>` and `ctr_<uuid>`).

**Branch code.** The branch code of an upgraded installation is its existing **receipt prefix**, so every printed receipt number keeps its meaning.

**Enforced by triggers.** Codes, ids, ownership and the local flags cannot be updated. Organizations, branches and counters can never be deleted:

- branches are deactivated;
- counters are revoked, and revocation is final.

## ADR-M6-04: branch-scoped authorization (Accepted)

**Roles.**

| Role                       | Stored as                                   | Scope                             |
| -------------------------- | ------------------------------------------- | --------------------------------- |
| Organization administrator | `users.role = 'admin'` (unchanged column)   | Every branch, implicitly; no rows |
| Branch manager             | `user_branch_roles.role = 'branch_manager'` | One row per branch                |
| Cashier                    | `user_branch_roles.role = 'cashier'`        | One row per branch                |

**Why not rebuild the users table.** `users` is referenced by nine tables and synced to the cloud. Rebuilding it to widen its `role` CHECK would be a destructive table rebuild. Branch roles therefore live in a new table, and the unchanged `users.role` keeps every existing permission check valid.

**Rules.**

- **Sign-in.** A non-administrator without a role at this database's branch cannot sign in here. The refusal is audited as `auth.branch_denied`.
- **Branch managers** can:
  - rename their branch;
  - add, rename and revoke client counters;
  - grant or remove _cashier_ access at their branch.

  Appointing or removing a branch manager, registering or deactivating branches, and renaming the organization need an administrator.

- **Denials are audited** (`auth.authorization_failed`). The check runs before the change's transaction, so the audit row is never rolled back with it.
- **Visibility.** Branch staff see only branches they are authorised for.

**Not changed in M6A.** Existing administrator-only screens (products, purchases, stock, users) stay organization-administrator-only. Delegating some of them to branch managers is decision Q-83.

## ADR-M6-05: cloud sync stays single-branch until M6D (Accepted for M6A, design Proposed)

**Today's cloud.** The cloud schema is single-tenant by construction:

- `sync_installation_single` allows exactly one installation;
- `sync_devices_one_active` allows one active device;
- `store_*` projections are keyed by local ids only.

**M6A.** M6A therefore changes **nothing** that is synced:

- the new tables are not in `SYNC_TABLES`;
- the new `app_meta` key is outside the synced filter;
- the migration adds no journal rows (tested).

An upgraded installation keeps syncing exactly as before.

**M6D (proposed).**

- Branch-scoped event streams, keyed by (organization, branch, installation) with per-stream checkpoints.
- `store_*` gains `organization_id` and `branch_id` in an additive cloud migration, with the existing single installation back-filled to its deterministic `org_`/`br_` ids.
- Organization-wide read models are built from the streams, with no cross-branch ordering assumed.
- Freshness is shown per branch.

See [M6_SYNC_COMPATIBILITY.md](../M6_SYNC_COMPATIBILITY.md).
