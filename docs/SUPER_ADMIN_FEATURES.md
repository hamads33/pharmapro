> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Super Admin console — November 2026

Local portal: http://localhost:5175. Existing demo Super Admin credentials are unchanged; see [LOCAL_DEMO.md](LOCAL_DEMO.md).

## Console and company identity

- Full-width light header and compact top navigation, replacing the sidebar.
- Visible account identity and logout at the top; mobile navigation supports Escape.
- Overview of customer pharmacies, active licences, paired PCs and renewals due.
- Company branding: PharmaPro name, tagline, logo, support e-mail and website. Changes persist in the vendor database and appear on sign-in and the console. Only a Super Admin can change them.
- Logout handles network failures honestly; a failed request keeps the current session visible with an error. Logout also works during authenticator enrollment.

## Customer computers

Open **Customers → a pharmacy → Computers**.

- **Restrict PC** pauses new setup/sales/purchases for that one installation using a signed, device-bound entitlement. A reason and explicit confirmation are required.
- **Remove restriction** restores that installation at its next licence check. It does not reinstate a separately suspended/revoked licence.
- **Unpair PC** releases the licence activation slot for a replacement. A reason and customer identity verification are required. It does not delete the pharmacy database or revoke the separate cloud-sync enrolment.
- The table shows the desktop version, last contact, and configured restriction reason. A configured restriction is a requested server state; the UI does not claim that an offline PC has already applied it.
- Restricted computers retain access to records, reports, backups and returns. Retrying an already-recorded sale/purchase remains idempotent.

**Delivery:** desktop **0.1.1+** checks for signed status changes every five minutes and shortly after launch. It must be activated against a configured licensing server with a trusted signing key. Offline PCs receive changes after reconnecting; there is no claim of instant offline control. Older advisory builds need upgrading. The standard release policy still has no production signing keys or deployed server URL: those must be configured for a real rollout. Local tests use separate development keys.

## Impersonation and support

- **Vendor staff:** open **Team & access → Impersonate**. A full MFA-authenticated Super Admin session, an active non-Super-Admin target and a support reason are required.
- **Pharmacy owners:** open **Customers → a pharmacy → View as pharmacy owner**. Select an active owner from that customer's explicitly configured owner API. The current owner support scope is a read-only 30-day overview; it is not an owner password reset or a general write-capable owner session.
- Both modes last at most 15 minutes, show an impersonation banner, block vendor mutations on the server, disallow nesting, and provide **Return to Super Admin**.
- Start, read and end actions retain the real operator in audit records. Owner data is fetched through signed short-lived, customer-bound requests with one-use nonces and is not copied into the vendor database.
- Each pharmacy owner API must be linked explicitly in server configuration. An unconfigured customer is refused; selecting a customer never grants access to another customer's API.
- Support access ends on logout, expiry, operator revocation or target unavailability. The target's password, MFA and ordinary sessions are not changed by impersonation.

## Staff and existing platform controls

Super Admins can create staff, set roles, disable/enable accounts, revoke sessions, issue one-time password reset links, and reset MFA after identity verification. Self-security resets are refused. Security actions require a reason and are audited. Existing customer lifecycle, licence issuance/renewal/terms/status, transfer decisions, offline activation, deployment channels, release management and audit views remain available according to role permissions.

## Schema and verification

- Vendor migration `0004_company_support`: company identity, support context and installation restriction metadata.
- Owner API migration `0006_support_access`: support-request replay prevention.
- Desktop version `0.1.1`: signed restriction enforcement and shorter background refresh interval.
- Tests cover branding persistence and invalid input, permission denial, support expiry/nesting/write refusal, session revocation/reset audit, per-PC restriction/restore/release, signed version capability, owner tenant binding, signature/expiry/replay checks and desktop advisory-mode enforcement.
- Browser walkthroughs cover the actual local vendor/owner API bridge, both support modes, PC control forms, branding persistence, mobile layout and logout failure/success. Additional repeatable portal tests cover responsive navigation and the support banner/exit.

Verified results: 32 licensing-server tests passed (2 restricted-role tests skipped), 61 owner/sync API tests passed (4 role/performance/drill tests skipped), 19 desktop licensing tests, 23 licensing-library tests, 16 architecture/schema checks, and all 6 portal browser tests passed. Workspace type checks and lint passed; four pre-existing console warnings remain in catalogue review tests. The manual browser integration walkthrough against the running local APIs also passed for both support targets and PC controls.

The rebuilt installer is `C:\Users\OGDCL\pharmapro-build-cache\desktop-0.1.1\PharmaPro-POS-Setup-0.1.1-x64.exe`. Its production trust/server configuration remains unset, as described above; it is not a deployed licensing service.

Physical customer PCs, production deployment, trusted production signing keys and immediate push delivery are not part of this local preview. Remote code execution, database deletion and write-capable financial impersonation were not added.
