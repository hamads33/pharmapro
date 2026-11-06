> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Role hierarchy

```
Vendor platform (our company) ── licensing database + vendor portal (apps/license-server, apps/license-admin)
└─ Customer organisation (a pharmacy business) ── pharmacy cloud (apps/api) + desktop (SQLite)
   └─ Branch ── Counter ── Cashier session
```

## Vendor roles: our company only

They live **only** in the licensing database (`vendor_admins`). There is no vendor account in any pharmacy database, and the licensing runtime role has no access to pharmacy data (`database/license/roles.sql`).

Implemented in Phase 2 (migration `0002_vendor_platform.sql`; matrix in VENDOR_SUPER_ADMIN.md):

| Role                                               | Migrated from |
| -------------------------------------------------- | ------------- |
| Vendor Super Admin (`super_admin`)                 | `owner`       |
| Vendor Operations Admin (`operations_admin`)       | new           |
| Vendor Support Engineer (`support_engineer`)       | `support`     |
| Vendor Billing/License Manager (`license_manager`) | `admin`       |
| Vendor Read-Only Auditor (`auditor`)               | new           |

MFA is required for vendor sign-in (M5). Every licensing action is written to the append-only `license_audit`.

## Customer roles: one pharmacy business

| Role                       | Where                                                         | Scope                             |
| -------------------------- | ------------------------------------------------------------- | --------------------------------- |
| ORG_ADMIN (pharmacy owner) | cloud owner account (`owner_accounts`, MFA) + desktop `admin` | own organisation only             |
| Branch manager             | desktop `user_branch_roles.branch_manager`                    | assigned branch                   |
| Cashier                    | desktop `user_branch_roles.cashier`                           | assigned branch / counter / shift |

A pharmacy owner can never become a vendor role: they are different tables in different databases, with no promotion path.

## Isolation guarantees

- The vendor sees licence and deployment metadata, **never** pharmacy sales, patients or customers. Support access to operational data is not implemented; it would need customer authorisation, a time limit and an audit trail (Phase 4+).
- Customers see only their own installation's data. The cloud is scoped by `installation_id`, and owner reports read that one installation.
- Enforced in back-end services and database roles, not only in the UI.
