> **December 2026 release update.** See the [current PharmaPro handover](CURRENT_HANDOVER.md) for the Go/HTMX deployment, enforced Windows activation, validation evidence and remaining release gates.

> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M5 release review: commercial licensing

**Verdict: implemented and tested on Linux with real PostgreSQL and real SQLite files. NOT ready to enforce licences in a production release.**

Installed builds ship in **advisory** mode (nothing blocked), with **no production signing key** and **no licensing server URL**. Production deployment remains prohibited. See [FINAL_RELEASE_GATE.md](FINAL_RELEASE_GATE.md).

The enforcement-readiness pass, the adopted commercial defaults and the full pre-release checklist are in [M5_ENFORCEMENT_READINESS.md](M5_ENFORCEMENT_READINESS.md).

## Scope delivered

| Requirement                                                                                                                                                  | Delivered                                                           | Where                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Licence models: trial, monthly, annual, lifetime; suspended, revoked, expired, grace, emergency continuity                                                   | Yes                                                                 | `packages/licensing/src/state.ts`, `apps/license-server/src/licensing/service.ts` |
| Explicit terms (validity, devices, branches, grace policy); multi-device and multi-branch ready without a redesign                                           | Yes (`max_devices`, `max_branches`)                                 | `database/license/migrations/0001_licensing.sql`                                  |
| No prices, no payment processing                                                                                                                             | Yes                                                                 | —                                                                                 |
| Vendor portal: customers, notes, history, devices, renewal dates, search and filters; issue, trial, renew, convert, suspend, revoke, transfer, limits, audit | Yes                                                                 | `apps/license-admin`                                                              |
| Vendor security: separate auth, mandatory MFA, roles, rate limits, secure sessions, CSRF, audit, no private keys in the UI                                   | Yes                                                                 | `apps/license-server/src/auth`, `routes/vendor.ts`                                |
| Desktop activation screen before setup; online, offline file, trial, transfer request, support, licence info                                                 | Yes                                                                 | `apps/desktop/src/features/licensing`                                             |
| Device identity with proof of possession; no MAC, host or disk identifiers                                                                                   | Yes (DPAPI software protection; TPM not built, Q-77)                | `services/licensing/license-service.ts`                                           |
| Versioned signed format, key rotation, multiple trusted keys                                                                                                 | Yes                                                                 | `packages/licensing`                                                              |
| Online endpoints: activate, refresh (status, renewal, revocation), transfer request                                                                          | Yes; idempotent and transactional                                   | `routes/public.ts`                                                                |
| Offline challenge-response                                                                                                                                   | Yes                                                                 | `request.ts`, vendor portal "Offline activation"                                  |
| Explicit offline states, clock-rollback protection, business data never touched                                                                              | Yes                                                                 | §5 of [M5_LICENSING_ARCHITECTURE.md](M5_LICENSING_ARCHITECTURE.md)                |
| Separation from pharmacy data, backups and sync                                                                                                              | Yes (tested)                                                        | Licence files outside SQLite; architecture tests                                  |
| Isolated development and test mode, not a production bypass                                                                                                  | Yes (`PHARMAPRO_LICENSE_*` ignored when packaged; pinned by a test) | `index.ts`, `policy.ts`                                                           |
| Documentation                                                                                                                                                | Yes                                                                 | the M5 and LICENSE_* documents                                                    |

## Verification status

| Item                                                                                                                                                                                        | Status                           | Evidence                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------ |
| Signature, tamper, wrong-key, rotation, states, clock, keys                                                                                                                                 | **PASS** (automated)             | `packages/licensing` (14 tests)                        |
| Server: activation, idempotency, concurrency, trials, renewal, suspension, revocation, transfer, offline, vendor auth and MFA, roles, CSRF, rate limits, audit, key checks, least privilege | **PASS** (real PostgreSQL)       | `apps/license-server` (18 tests)                       |
| Desktop: copy and tamper scenarios, clock, sequence, gate, data isolation, shift continuity (trusted time), lifetime, restart and restore, support contact                                  | **PASS** (real files and SQLite) | `license-service.test.ts` (18 tests)                   |
| Desktop E2E, enforce mode against a real licensing server                                                                                                                                   | **PASS** (Linux, Xvfb)           | `m5-licensing.spec.ts` (3 tests)                       |
| Vendor portal E2E against a real licensing server                                                                                                                                           | **PASS** (Chromium)              | `apps/license-admin/tests` (3 tests)                   |
| Existing financial, inventory, returns, backup, printer and sync regressions                                                                                                                | **PASS**                         | [M5_LICENSE_TEST_REPORT.md](M5_LICENSE_TEST_REPORT.md) |
| Windows DPAPI device key, real reinstall, Windows reinstall, real copy to another PC                                                                                                        | **NOT TESTED**                   | No Windows PC                                          |
| Licensing server over HTTPS on a real host                                                                                                                                                  | **NOT TESTED**                   | Not deployed (Q-78)                                    |
| Production signing key, offline key backup, rotation drill                                                                                                                                  | **NOT DONE**                     | Owner and vendor task                                  |

## Gates before enforcing licences in a release

1. The owner records approval of the adopted defaults Q-73…Q-82 (at least Q-73, Q-74, Q-75 and Q-82) and supplies the support contact (Q-79).
2. The licensing server is deployed with HTTPS on an authorised host (Q-78), with a separate database and least-privilege role ([runbooks/POSTGRES_DEPLOYMENT.md](runbooks/POSTGRES_DEPLOYMENT.md) applies analogously, with `database/license`).
3. The production signing key is generated on the server, backed up offline, registered and activated, and its public key added to `PRODUCTION_TRUSTED_KEYS`.
4. On a Windows PC (W-73…W-80 below), all PASS:
   - activation online and offline;
   - renewal, grace and emergency continuity (simulate with short test licences);
   - suspension and revocation via refresh;
   - app reinstall keeps the licence;
   - a copy of `%APPDATA%` to another Windows user or PC needs activation;
   - a Windows reinstall followed by transfer or release;
   - clock rollback;
   - a server outage (activated PC unaffected).
5. Then set `LICENSE_ENFORCEMENT = 'enforce'` and `LICENSE_SERVER_URL`, rebuild, re-run every suite and the Windows checks, and obtain written owner approval.

## Windows checks (add to WINDOWS_VERIFICATION)

| #    | Check                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------- |
| W-73 | Fresh install shows "Activate PharmaPro"; "Key protection: Windows data protection"                                                   |
| W-74 | Online activation with a test key; offline activation by file; wrong key and other-computer file refused clearly                      |
| W-75 | Uninstall and reinstall: same installation id, still activated, no extra activation used                                              |
| W-76 | Copy `%APPDATA%\PharmaPro POS` to another Windows user or PC: "Not activated", new installation id                                    |
| W-77 | Windows date moved back after expiry: still expired, rollback warning                                                                 |
| W-78 | Vendor suspends, then "Check for renewal now": banner; new sales blocked (enforce test build only); records, backups and returns work |
| W-79 | Licensing server stopped: activated PC sells normally; refresh shows a calm error                                                     |
| W-80 | Reinstall Windows: transfer request or vendor release, then activation; backup restore separately                                     |

## Risks

- **Local enforcement can be patched** by a determined attacker, because Electron can be reverse-engineered. Mitigations: code signing (Q-82) and keeping commercial value in services. See [M5_LICENSE_SECURITY.md](M5_LICENSE_SECURITY.md).
- **DPAPI keys can be extracted** by an administrator of the PC. TPM-backed keys are not built (Q-77).
- **Offline revocation is delayed** until reconnection or expiry; lifetime licences never expire (Q-76).
- **The default terms are proposals, not policy** (Q-73).
