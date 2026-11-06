> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Vendor platform (Phase 2): roles, staff, customers, deployments

The vendor platform is **our company's** administration of PharmaPro customers, licences and
installations. It is the licensing server (`apps/license-server`) and its portal
(`apps/license-admin`), with its own PostgreSQL database. Pharmacy owners, branch managers and
cashiers never have accounts here (see ROLE_HIERARCHY.md).

## Roles (owner decision V-5)

| Permission                                                                                    | Super Admin | Operations Admin | Support Engineer | Billing/License Manager | Read-Only Auditor |
| --------------------------------------------------------------------------------------------- | :---------: | :--------------: | :--------------: | :---------------------: | :---------------: |
| `platform.read`: customers, licences, devices, deployments (metadata only)                    |      ✓      |        ✓         |        ✓         |            ✓            |         ✓         |
| `audit.read`: vendor audit log                                                                |      ✓      |        ✓         |        –         |           ✓ ¹           |         ✓         |
| `notes.write`: internal customer notes                                                        |      ✓      |        ✓         |        ✓         |            ✓            |         –         |
| `customers.manage`: create and edit organisations, support rep, onboarding and renewal status |      ✓      |        ✓         |        –         |            ✓            |         –         |
| `customers.lifecycle`: suspend, reinstate, archive (reason required)                          |      ✓      |        ✓         |        –         |            –            |         –         |
| `licenses.manage`: issue, renew, terms, suspend, reinstate, revoke, trials, offline files     |      ✓      |        –         |        –         |            ✓            |         –         |
| `devices.manage`: approve transfers, release activations                                      |      ✓      |        –         |        –         |            ✓            |         –         |
| `deployments.manage`: release channel, role, branch and counter labels                        |      ✓      |        ✓         |        –         |            –            |         –         |
| `staff.manage`: create staff, change roles, disable                                           |      ✓      |        –         |        –         |            –            |         –         |

¹ The former `admin` role had the audit log; the migration keeps that access.

- The matrix is defined once, in `apps/license-server/src/auth/permissions.ts`. The server enforces it on every request, and the portal only hides what the server would refuse anyway.
- Two-step verification is mandatory for every vendor account. Sessions last 2 h idle and 12 h at most.

### Migration of existing accounts (`database/license/migrations/0002_vendor_platform.sql`)

| Before (M5) | After              |
| ----------- | ------------------ |
| `owner`     | `super_admin`      |
| `admin`     | `license_manager`  |
| `support`   | `support_engineer` |

## Separation of duties and safeguards

- Only a Super Admin manages staff, and never their own account: no self-promotion, no self-disable.
- Granting Super Admin is a separate audited action (`vendor.staff.granted_super_admin`). Every role or status change ends the target's sessions at once.
- The **database** refuses to demote or disable the last active Super Admin. Staff accounts can never be deleted (audit history); they are disabled.
- Customer lifecycle changes need a reason, are audited and cannot be made through the ordinary edit form.
- Suspending an **organisation** is an account status for our team. It does not change any licence and does not reach pharmacy computers. Licence suspension and revocation remain the signed M5 actions, enforcement stays advisory, and revocation is still final.
- Production release publication is reserved for the Super Admin. It does not exist yet (Phase 3).

## First Super Admin: one-time bootstrap

On the licensing server's shell, by an operator:

```
pnpm --filter @pharmapro/license-server license:admin migrate
pnpm --filter @pharmapro/license-server license:admin bootstrap-super-admin founder@yourcompany.com "Founder Name"
```

- This prints a set-up link that is valid for 30 minutes and works once. The person chooses a password and **must** enrol an authenticator app before seeing anything.
- The command is refused once any Super Admin exists. There are no default or public credentials.
- All later staff are added from the portal (Vendor staff), with a reason, by a Super Admin.

## Deployment registry (foundation)

- A deployment row is created automatically for every activated installation, in the activation's own transaction. It holds the role (main counter / counter / unknown), branch and counter labels, release channel (development / QA / pilot / stable) and update status. It also shows the device's app version and last contact from the licence refresh.
- "Online" means seen in the last 15 minutes and is computed when read. An offline computer is never shown as online.
- "Outdated" means older than the newest version seen in the registry.
- It holds no hardware fingerprints, host names, IP addresses or user names, and no pharmacy records.
- Release channels are **assignments only**. No update is offered or installed (Phase 3, disabled).

## Isolation

- The vendor database holds no pharmacy business tables (sales, payments, customers, khata, stock); a test asserts this. A pharmacy owner's e-mail cannot sign in here.
- Vendor staff see licence and deployment metadata only, never sales, patients or khata. Support access to a customer's operational data is not implemented.

## Tests

- `apps/license-server/src/platform.test.ts` (real PostgreSQL):
  - every role × every permission, by HTTP;
  - staff management and separation of duties;
  - last-super-admin trigger and no deletion;
  - one-time bootstrap;
  - customer lifecycle audit, and the audit staying append-only;
  - deployment registry, online/offline honesty, outdated versions, channel audit;
  - isolation.
- `apps/license-admin/tests/vendor.spec.ts` (portal end to end): Super Admin staff management and the Deployments page, the auditor read-only view, the existing licence flows.
