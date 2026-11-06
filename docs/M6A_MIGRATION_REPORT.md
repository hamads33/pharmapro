> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M6A migration, compatibility and test report

**Scope.** M6A only:

- the organization, branch and counter model;
- branch-scoped identities and authorization;
- the backward-compatible migration;
- the sync compatibility analysis;
- documentation.

M6B–M6E are **not** implemented. Nothing is deployed, no LAN port is opened, and licensing stays advisory.

## What changed

| Area                     | Change                                                                                                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite                   | Migration **0010_organization** (schema v10): `organizations` (exactly one), `branches` (exactly one `is_local`), `counters` (one main per branch, one local), `user_branch_roles`; identity and no-delete triggers; deterministic defaults |
| Desktop services         | `OrganizationService`: structure, rename the organization, register, rename and deactivate branches, add, rename and revoke counters, grant and remove branch roles; branch-scoped permission resolver                                      |
| Sign-in                  | Staff must hold a role at this database's branch (`auth.branch_denied` audited); administrators everywhere; new users get the cashier role here                                                                                             |
| IPC                      | 9 methods (`getOrganization`, `renameOrganization`, `createBranch`, `renameBranch`, `setBranchActive`, `createCounter`, `renameCounter`, `revokeCounter`, `setUserBranchRole`), signed-in, permission checked in the main process           |
| UI                       | Settings › **Organization & branch** (read-only): organization, this branch and its code, your role, counters (main PC, this computer, pending or revoked)                                                                                  |
| Cloud, licensing, backup | **Unchanged**                                                                                                                                                                                                                               |

## Migration behaviour (existing single-counter installation)

| Before                                                    | After                                                                                                                                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One database, receipt prefix e.g. `3F2A`                  | Organization `org_<installation id>`, named after the pharmacy profile; branch `br_<installation id>` with **code `3F2A`**; main counter `ctr_<installation id>` "Counter 1" |
| Administrators                                            | Organization administrators (all branches), with no extra rows                                                                                                               |
| Cashiers                                                  | Cashier at this branch (one row each)                                                                                                                                        |
| Sales, stock, purchases, returns, refunds, audit, journal | **Byte-for-byte unchanged** (every pre-existing table dumped before and after in the test)                                                                                   |
| Receipt `3F2A-000001…`                                    | Unchanged; the next sale continues the same sequence (tested)                                                                                                                |
| Sync journal                                              | No new rows; the acknowledged sequence is unchanged (tested)                                                                                                                 |

**Safety.**

- **Backup first.** A pre-upgrade backup is written first; if it fails, the upgrade is not started (existing runner).
- **One transaction.** The migration runs in one transaction. A failure leaves schema v9 untouched (tested by removing the receipt prefix so that the branch cannot be created).
- **Rollback limitation.** There is no down-migration. To return to an M5 build, restore the pre-upgrade backup; records made after the upgrade exist only in v10. Older builds refuse to open a newer database rather than corrupting it.

## Tests

**New in M6A:**

- `services/organization.test.ts` (11 tests):
  - upgrade from v9 with real history (sale, return, opening stock, profile, cashier): additive and unchanged, deterministic ids, receipt continuity, migrated cashier signs in;
  - atomic failure stays at v9;
  - fresh install;
  - identity triggers;
  - revocation final and main counter protected;
  - local branch cannot be deactivated;
  - sign-in refused outside authorised branches (audited);
  - cashier denied every change (5 denials audited);
  - branch manager limits;
  - administrators implicit and removing a role ends access;
  - new staff authorised here.
- IPC authorization matrix extended to the 9 new methods.
- E2E `m6a-organization.spec.ts` (real Electron app).

**Fixed during M6A (pre-existing, date-dependent):** `cloud-sync.review.test.ts` › Q-67 aged the clock to a fixed 21 Nov 2026. The journal rows are stamped by SQLite's real clock, so after 22 Oct nothing was old enough to archive. It now ages 31 days from the later of the start date and today. The failure reproduced on the previous commit, and the test passes after the fix.

**Results (Linux container, real PostgreSQL 16, real SQLite files):**

| Suite                        | Result                                        |
| ---------------------------- | --------------------------------------------- |
| Licensing core               | 14 passed                                     |
| Domain                       | 58 passed                                     |
| Contracts                    | 11 passed                                     |
| Licence server (PostgreSQL)  | 18 passed                                     |
| Owner dashboard unit         | 3 passed                                      |
| API (PostgreSQL)             | 63 passed, 1 skipped (opt-in benchmark)       |
| Desktop unit and integration | **263 passed**, 3 skipped (opt-in benchmarks) |
| Architecture                 | 16 passed                                     |
| **Total**                    | **446 passed, 0 failed**                      |
| Desktop E2E (Electron, Xvfb) | **56 passed**, 20 skipped (opt-in), 0 failed  |
| Owner dashboard E2E          | 12 passed                                     |
| Vendor licensing portal E2E  | 3 passed                                      |

Lint, typecheck, format and build: clean.

**Not tested:** Windows hardware. The M6A upgrade will run in the Windows CI job (unit tests and the desktop E2E suite on `windows-latest`), but not on a pharmacy PC.

## Known limits of M6A (by design)

- **Single-process engine.** Counters are records only: a second checkout PC cannot connect yet (M6B).
- **No branch dimension on stock or prices** (M6C). **Cloud and reports are single-branch** (M6D).
- **Remote branches are registered locally only.** They are not synced, and the cloud does not know them until M6D.
- **Admin-only screens are not delegated** to branch managers (Q-83).
