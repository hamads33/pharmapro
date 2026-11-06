# M7–M8 current-state intake and delta plan

Intake: 2026-11-06. Repository `hamads33/pharmapro`, branch `claude/pensive-maxwell-kq62v1`, starting HEAD `9e5ef38b2d0902d017cc6422aaf074ccbe3ccd18`, clean working tree. Historical documentation audit: `47eb1f2`. The [owner-provided master plan](M7_TO_M8_MASTER_PLAN.md) is direction for gated development, not production authorization.

## Evidence and scope

Subsequent owner authorization: M7A `5aa0d08` was provisionally accepted and [M7C preparation](M7C_STAGING_PLAN.md) is now authorized/completed within its planning/local-test scope. The historical intake below remains contextual; no physical acceptance, actual staging deployment or M7D/M8 implementation is implied.

At intake, desktop package version is `0.1.1` in source; that is not proof of the build installed for the owner's smoke test. SQLite migrations run through 0019, pharmacy PostgreSQL through 0007, vendor PostgreSQL through 0004. M7A security state has its own format 1. This follow-up adds pharmacy PostgreSQL 0008 only; no financial/SQLite migration or checkout UI change.

The last completed M7A run at `9e5ef38` had 615 unit/integration passes, 12 skips, and 87 UI/E2E passes with 22 skips. Those are dated historical results, not reruns for the follow-up. Commands, environment and limitations remain in [M7A evidence](evidence/m7a/RESULTS.md). Current follow-up executions are in [follow-up evidence](evidence/m7a-followup/RESULTS.md).

Reviewed authoritative audit/status, decision and acceptance registers, release gate, feature gaps, M7A security/source/tests, M6B and Option A deployment/sync compatibility, printing and installer identity, backup encryption, licensing/update/support architecture. M6B remains implemented; multi-branch consolidation and commercial entitlements are not silently promoted. Android remains separate and unaccepted; no phone or Android CI result is invented.

The new plan reports that the owner personally observed basic scanner and receipt-printer operation on **2026-11-05**. Evidence source is the owner-authored prompt, supplied on November 6. Models, PC, installed build, barcode formats, receipts and failure coverage are not supplied. The owner then directed: **“mark it pending we will do it later then in the extreme end.”** Hardware evidence collection and formal physical execution are therefore deliberately deferred to the end. This does not withdraw the positive smoke report or waive mandatory acceptance.

## First incomplete scope

M7A at `9e5ef38` already implements owner-initiated scoped consent, revoke, MFA, audit, production hard-disable, update freshness/trust/identity and durable maintenance controls. The expanded plan adds a more explicit vendor-request/owner-review workflow and purpose binding. These were not present in that commit. This follow-up closes that software delta before advancing phases:

- Signed vendor request carries the actual operator, purpose, scopes and requested duration, without returning pharmacy records.
- MFA owner reviews the request, can narrow scope/duration, then explicitly approves. A request alone never grants access.
- Approval cannot change the request's operator or purpose, widen scope, extend duration or replay a consumed/expired request.
- Every operational read must match the immutable owner-approved purpose and active time window as well as existing role/tenant/installation/scope checks.
- Existing purpose-less grants are retained but revoked by additive migration; no purpose is invented for the owner. New direct owner-initiated grants remain supported with an explicit purpose.

## Gated backlog at the historical intake

This table records the `5aa0d08` intake. The subsequently authorized M7C preparation is tracked in [M7C_STAGING_PLAN.md](M7C_STAGING_PLAN.md); its deployment remains blocked. The older planning-authorization state below is not the latest status.

| Phase           | Current state / next action                                                                                      | Status                                  | Gate                                                                                      |
| --------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------- |
| Phase 0         | Baseline reconciled; smoke evidence recorded; minimal hardware form prepared                                     | IMPLEMENTED AND TESTED                  | Documentation/source inspection, not hardware validation                                  |
| M7A follow-up   | Vendor request/review and immutable purpose binding; negative and UI regression evidence                         | IMPLEMENTED BUT NOT PHYSICALLY VERIFIED | Review current security report/results; no production enablement                          |
| M7B             | Existing 142 WIN scenarios retained; use the hardware form and recorded models/builds when owner resumes         | BLOCKED BY OWNER DECISION               | Owner deliberately defers physical acceptance to the end; no formal pass                  |
| M7C preparation | Capacity/options, signing/storage costs and custody, staging automation and approval checklist remain to prepare | BLOCKED BY OWNER DECISION               | Separate phase review; no provisioning/spending/deployment authorized                     |
| M7C deployment  | Isolated staging, TLS, runtime roles, off-site restore/monitoring/rollback rehearsal                             | BLOCKED BY EXTERNAL INFRASTRUCTURE      | Approved host/accounts/custody and explicit provisioning authorization                    |
| M7D             | Consolidated gates, training, custody, opening stock and pilot go/no-go                                          | BLOCKED BY OWNER DECISION               | M7A/M7B/M7C evidence and explicit pilot authorization; deferred hardware cannot be waived |
| M8              | Candidate multi-branch, plans, payments, customer sync and optional operational expansions                       | BLOCKED BY OWNER DECISION               | M7D gate plus track-specific decisions and sign-off before coding                         |

V-1a, V-2a, rollout operating subdecisions V-4, commercial limits V-6, production/privacy subdecisions V-7, V-8, D-08 and D-10 remain unresolved where previously recorded. Internal/Pilot/Stable direction, advisory licensing, default-deny support, local-only khata sync and approved Option A topology are preserved. M7A request-workflow authorization is not commercial/privacy or release approval.

No later-phase code, live hardware fault testing, production switches, cloud deployment or purchases are part of this follow-up. Stop for owner review at the M7A follow-up commit. Physical tests remain deferred; the next phase is not silently approved by a passing software test.
