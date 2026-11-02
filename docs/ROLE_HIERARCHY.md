# Role hierarchy

```
Vendor platform (our company) ── licensing database + vendor portal (apps/license-server, apps/license-admin)
└─ Customer organisation (a pharmacy business) ── pharmacy cloud (apps/api) + desktop (SQLite)
   └─ Branch ── Counter ── Cashier session
```

## Vendor roles: our company only

They live **only** in the licensing database (`vendor_admins`). There is no vendor account in any pharmacy database, and the licensing runtime role has no access to pharmacy data (`database/license/roles.sql`).

| Target role (brief)            | Today (M5)                 | Phase 2                                                           |
| ------------------------------ | -------------------------- | ----------------------------------------------------------------- |
| VENDOR_SUPER_ADMIN             | `owner`                    | rename/map; sole holder of signing-key and release-publish rights |
| Vendor Operations Admin        | `admin`                    | split from owner                                                  |
| Vendor Support Engineer        | `support` (read and notes) | keep; no licence issue or revoke                                  |
| Vendor Billing/License Manager | (part of `admin`)          | new role: issue, renew, revoke licences                           |
| Vendor Read-Only Auditor       | none                       | new role: read and audit only                                     |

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
