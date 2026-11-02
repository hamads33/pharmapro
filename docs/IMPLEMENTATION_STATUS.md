# Implementation status (2 November 2026)

## Vendor platform programme

| Phase                                           | Status                                                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Windows installer identity                   | **Done.** Root cause found (WINDOWS_INSTALLER_IDENTITY.md); GUIDs pinned; per-build versions; regression test. **Not yet verified on real Windows** (see below).                     |
| 2. Vendor Super Admin foundation                | **Done.** Five roles, staff management, customer lifecycle, deployment registry, one-time bootstrap, audit, authorization and isolation tests, portal pages (VENDOR_SUPER_ADMIN.md). |
| 3. Secure update delivery                       | Not started. Designs only (CODE_SIGNING_PLAN.md, UPDATE_HOSTING_PLAN.md). Remote installation disabled.                                                                              |
| 4. Remote commercial controls                   | Not started. Licence enforcement remains advisory.                                                                                                                                   |
| 5. M6 update coordination and release hardening | Not started.                                                                                                                                                                         |

## Pharmacy product

| Area                                                        | Status                                                                                                                             |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Checkout, returns, purchasing, inventory, printing, backups | Done (M1–M4); Windows hardware acceptance pending (HARDWARE_ACCEPTANCE.md)                                                         |
| Licensing (M5)                                              | Done; **not enforced**                                                                                                             |
| Multi-counter on one branch (M6B)                           | Done (LAN, TLS pairing, shifts)                                                                                                    |
| **Multi-branch synchronisation between branches**           | **Unfinished**: branch identity and branch roles exist (M6A); branches do not exchange stock or records                            |
| **Consolidated multi-branch reports**                       | **Unfinished**: cloud reports cover one installation                                                                               |
| Customers and khata                                         | Done on the pharmacy PC; not synced to the cloud (V-8)                                                                             |
| Owner Android app                                           | Built; CI APK build **succeeded** (run 41387980263, branch `claude/pensive-maxwell-kq62v1-owner-app`); not yet run on a real phone |
| Date-range picker, low-end PC performance pass              | Not started                                                                                                                        |

## Khata accounting (verified by tests)

- Every sale's payments add up to its total. The `account` part is a payment with no cash, so the drawer and cloud count only `cash`.
- Ledger entries cannot be edited or deleted. The balance is the sum of the entries.
- Partial payments are capped at what is owed. Repeating a payment request does nothing.
- A return on a khata sale credits the account (refund method `account`).
- Balances, ledger, payment split and immutability are unchanged after backup and restore (`backup.test.ts`).
- Known representation detail: on a khata sale, `sales.tendered_paisa` holds cash tendered + the account part (its CHECK requires ≥ total). The real cash is the `cash` payment row, which is what the screens, drawer and receipts use.

## Windows checks still required

- **Installer identity:**
  - install build N, then N+1: a single Apps & Features entry and the new version;
  - shortcuts still work and data is kept;
  - reinstall the same version;
  - uninstall then reinstall, with the data kept;
  - an interrupted install;
  - a PC with both the normal and test-data editions.
- Printer, scanner and the LAN two-PC scenarios (M6_DEPLOYMENT_OPTION_A.md).
