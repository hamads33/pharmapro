> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Licence administration guide (vendor staff)

For PharmaPro **vendor** staff using the licensing portal (`apps/license-admin`). Pharmacies never use this portal and have no account on it.

## Accounts and roles

| Role      | Can do                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `owner`   | Everything below, plus see the vendor admin list. Admin accounts and signing keys are managed with the server CLI                                         |
| `admin`   | Customers, licences (issue, renew, convert, suspend, reinstate, revoke, change limits), computers (release, licence files), transfers, offline activation |
| `support` | Read everything, add internal notes. Cannot issue or change licences                                                                                      |

**Accounts are created from the server shell:**

```bash
pnpm --filter @pharmapro/license-server license:admin create-admin ali@vendor.example "Ali Raza" admin
```

1. Send the printed one-time link (valid 30 minutes) to the person in person or by phone.
2. They choose a password (at least 14 characters).
3. They **must** set up an authenticator app before seeing anything.

**Lost phone:** `license:admin reset-mfa <email> "<reason>"`. **Leaver:** `license:admin disable-admin <email>`. Both end the person's sessions immediately.

## Everyday tasks

**New customer.** Customers › New customer. Business name is required; contact details are optional.

**Issue a licence or trial.**

1. On the customer page, choose the type (trial, monthly, annual or lifetime).
2. Set the validity in days. Empty uses the proposed defaults: trial 14, monthly 31, annual 365.
3. Set the computers and branches allowed.
4. Select **Issue**.

**The key is shown once.** Give it to the pharmacy by phone or in person. Only its hash is stored, so if it is lost, issue a new licence and revoke the old one.

**Online activation** needs nothing from you: the pharmacy types the key. The computer appears under the licence, with its installation id and name.

**Offline activation.**

1. The pharmacy sends the request text (starts with `PPRQ1.`).
2. Go to Offline activation and paste it.
3. Give the licence id if their request has no key.
4. Select **Create licence file** and send the downloaded `.pplic` back.

The same request always gives the same file. The file works only on that computer.

**Renewal.**

1. Enter a reason and the number of days, then select **Renew**.
2. Online computers pick it up at their next daily check, or immediately with Settings › Licence › Check for renewal now.
3. For offline computers, select **Licence file** next to the computer and send that file.

**Trial → paid.** Use **Convert** on the same licence. The activated computer and all of the pharmacy's data stay as they are.

**Suspend, reinstate, revoke.**

- A reason is required for each.
- Suspension can be undone; **revocation cannot**.
- Computers learn of the change at their next online check. Fully offline computers do not learn of it until they reconnect or their licence term ends.

**Change the number of computers** with **Change limit**. You cannot go below the number currently active.

**Transfer requests** (a replacement computer asked for the licence):

1. Verify the customer's identity, for example by calling the registered number.
2. Record how you verified them.
3. Approve.

Approval releases the old computer; the pharmacy then activates the new one with the same key.

**Release a computer without a request** (stolen or destroyed PC): use **Release…** next to it, giving a reason and the identity check. Follow [LICENSE_RECOVERY.md](LICENSE_RECOVERY.md).

**Audit log.** Every change, activation, refusal and sign-in is recorded with who did it. It cannot be edited.

## Rules

- Never send a licence key or licence file to anyone other than the verified customer.
- Never move a licence without a recorded identity check.
- Never promise that a revocation reaches an offline computer immediately.
- Monthly: run `license:admin purge` (privacy retention) and check that signing-key backups are readable.
