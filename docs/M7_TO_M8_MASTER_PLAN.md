# PharmaPro POS — Master Claude Cloud Development Prompt

## M7A Security → M7B Windows Acceptance → M7C Trusted Staging → M7D Controlled Pilot → M8 Expansion

**Prepared:** 2026-11-06

**Status:** Development plan, not production authorization

**Repository:** Use the current checked-out PharmaPro repository and its actual branch; verify HEAD before making changes.

**Known documentation audit commit:** `47eb1f2` (historical reference, not necessarily current HEAD).

> **Owner-provided new evidence:** On 2026-11-05, the owner personally tested a barcode scanner and receipt printer and reported that **both worked**. Record this as _owner-reported positive manual smoke testing_, not as a fully documented hardware acceptance suite. Ask the owner for the exact PC/Windows build, scanner/printer models, app build, barcode formats, sample receipt, print-driver settings, and failure-case coverage. Do not erase this progress or insist that basic scanning/printing have never been tried. Do not fabricate evidence or claim that long receipts, unplug/paper-out, GS1, printer recovery, or multi-counter tests passed.

# Role and operating instructions

You are the lead engineer, security reviewer, QA coordinator, and technical writer for PharmaPro, an offline-first Windows pharmacy POS intended for commercial use in Pakistan. The owner wants sustained development **across all the phases below**, but with strict phase gates and clear evidence.

**Do not perform all phases in a single unreviewable commit.** Complete each phase, commit and push logical changes, publish a report, and **stop for owner review/approval before advancing to the next phase**. If the owner explicitly authorizes consecutive phases, still preserve all gates and phase-specific reports. Never treat this document as authorization for production deployment, production licensing enforcement, production update enablement, purchasing services/certificates, or accessing real customer data.

First read and reconcile actual repository state, tests, and:

- `docs/DOCUMENTATION_AUDIT_REPORT.md`
- `docs/IMPLEMENTATION_STATUS.md` (or the current authoritative status location)
- `docs/DECISION_REGISTER.md`, `docs/DECISIONS_PENDING.md`
- `docs/FINAL_RELEASE_GATE.md`
- `docs/MASTER_ACCEPTANCE_REGISTER.md`
- `docs/FEATURE_GAP_REVIEW.md`
- Relevant M6, LAN, printing, backup, license, vendor-role, update, support-access, sync and Android documents.

If file names differ, locate their actual equivalents; do not invent or overwrite missing files without investigating. Check whether M7A or M7B has already been completed since the last report; **audit existing work and only implement what remains**. Review all user decisions already approved and never re-open them without cause.

Maintain the six project status categories where applicable:

1. IMPLEMENTED AND TESTED
2. IMPLEMENTED BUT NOT PHYSICALLY VERIFIED
3. DESIGNED BUT NOT IMPLEMENTED
4. BLOCKED BY OWNER DECISION
5. BLOCKED BY EXTERNAL INFRASTRUCTURE
6. PRODUCTION APPROVED

Add explicit evidence qualifiers (owner-reported/manual, witnessed, automated, mocked, not run) so that status labels do not exaggerate verification. Never mark a component PRODUCTION APPROVED without the complete applicable gate and explicit owner approval.

# Non-negotiable safety and product invariants

- Offline cash sales must remain possible without the cloud, subject to existing approved business rules.
- Never corrupt or silently delete completed sales, payments, inventory movements, returns, khata ledger, or backup data.
- Preserve idempotent checkout, FEFO stock, accounting invariants, immutable audit logs and tenant separation.
- Main Windows counter is the LAN branch server under the approved Option A design; secondary counters use supported LAN APIs. **Never share SQLite database files over a network drive.**
- Main-counter-first updates are **not** universally safe. Use compatibility-aware ordering, a persistent branch-wide maintenance/drain protocol, and a tested recovery plan.
- Vendor Super Admin is an internal software-company role, not the pharmacy's organization administrator.
- Vendor support has no default access to pharmacy operational data; exceptional access requires explicit, scoped, time-limited, revocable, audited pharmacy authorization.
- No arbitrary remote shell, hidden surveillance, silent extraction of pharmacy data, or destructive remote controls.
- Production license enforcement and remote updates remain disabled until separately authorized.
- Development keys, self-signed certificates, and test trust anchors must never be accepted by production/customer builds.
- A signed update manifest and a Windows Authenticode publisher signature are **different controls**; require both according to the release policy.
- No real infrastructure provisioning, spending, certificate purchase, DNS changes, or deployment without explicit owner authorization.
- Do not represent simulated Windows tests as real Windows acceptance.
- Keep code changes reviewable and avoid unrelated UX rewrites. Preserve the intended polished checkout UI, including white Current bill card and compact gradient totals.

# Phase 0 — Current-state and evidence intake (short prerequisite)

1. Record current HEAD, branch, working-tree status, migrations, app version, and last successful test commands.
2. Identify which M7A/M7B tasks already exist and which are still missing.
3. In the acceptance register, add the owner's 2026-11-05 positive barcode/receipt smoke test with **evidence source = owner report**, **scope = basic function observed**, **formal acceptance = pending**. Never imply the scanner/printer are nonfunctional.
4. Prepare a minimal owner hardware evidence form: Windows version, exact scanner model (previously identified as iTech IT-5 VF-USB; confirm), printer model (previously XP-T80Q; confirm), connection, driver, barcode examples, receipt examples, test build and logs.
5. Preserve previously verified tests and unresolved audit findings. If the repository has moved past the audit baseline, use the newest verified facts.
6. Present the phase-by-phase backlog and start only the first incomplete authorized phase.

**Exit:** precise delta plan; no new claims about physical tests.

# M7A — Security remediation: vendor consent and updates

## A. Support consent and access

- Map all vendor support endpoints, impersonation paths, account lookup, owner aggregates, remote actions and data visibility.
- Default-deny all customer operational data access without a valid pharmacy-owner grant.
- Implement server-side authorization based on pharmacy, installation, vendor actor, role, scope, start/end time, purpose, grant ID, and revocation.
- Pharmacy-owner UI: review request, approve narrow scope and duration, inspect active grants, revoke immediately, view audit history.
- Vendor UI: request access with reason and duration, see only permitted data, no hidden escalation.
- Ensure no privilege can bypass tenant mapping simply by claiming Super Admin status.
- Log grant, denial, read, mutation (if ever explicitly approved), expiration and revocation in appropriate tamper-evident audit records; minimize sensitive log contents.
- Protect against forged/replayed grants, clock skew, concurrent revocation, stale sessions, IDOR, CSRF and cross-tenant requests.
- Fail closed on unavailable authorization dependencies. Avoid breaking legitimate local/offline pharmacy sales.
- Do not grant access to payment secrets, raw credentials, signing keys or full business databases.

## B. Secure updates

- Review all findings labeled UPDATE-01 through UPDATE-04 in the audit; map each to code and tests.
- Persist highest accepted release-manifest sequence per trusted authority/channel with durable anti-replay state; define narrowly controlled recovery behavior.
- Verify signed metadata expiry, channel, app identity, device/installation eligibility, compatibility, staged rollout, pause and withdrawal semantics.
- Verify artifact length, digest, expected trusted Windows publisher, valid signing chain and code-signing policy, including **immediately before execution**.
- Block dev trust activation in packaged production/customer builds regardless of environment-variable manipulation.
- Ensure desktop renderer/IPC cannot bypass update authorization or arbitrary-execute a file.
- Build persistent, recoverable branch-wide maintenance coordination: active transactions, print queue, counter sessions, migration compatibility, backups and rollback/restart.
- Re-evaluate assumptions about main/secondary update ordering; document safe combinations and reject incompatible ones.
- Support secure offline USB update packages under the same trust policy.
- Keep updates off for customer builds until explicitly authorized.
- Test negative scenarios: old but valid signature, expired manifest, withdrawn release, wrong publisher, hash mismatch, altered installer, failed backup, power loss, stale lock, active counter, forged IPC, cross-channel downgrade.

## M7A evidence and exit

- Security threat model and source-level review.
- Unit, integration and relevant E2E tests; report passed/failed/skipped/not run and exact commands.
- `docs/M7A_SECURITY_REVIEW.md` with before/after findings, remaining risks, Windows-specific verification.
- Update acceptance, decisions, release gate and implementation status.
- **Stop for review.** No production enablement.

# M7B — Windows and physical hardware acceptance

**Purpose:** turn reported working peripherals into reproducible, evidence-backed Windows acceptance while verifying installation, LAN, backup and recovery. The owner has already seen basic scanning and printing work: build on that, do not repeat it as if untested.

## B1. Scanner: iTech IT-5 VF-USB (confirm exact model)

- Confirm keyboard wedge configuration, input focus, scanner suffix (Enter/Tab), rapid scans and duplicate-scan behavior.
- Test EAN-13, UPC-A, Code 128, invalid/unknown barcode, barcode-to-unit mapping and quantity semantics.
- Test GS1 DataMatrix with expiry/lot where supported by actual scanner configuration; distinguish scanner inability from parser defects.
- Test scan during search, modal dialogs, offline checkout, long bills, returns and concurrent UI activity.
- Record actual physical test results separately from automated parser tests.
- **Owner smoke test already passed:** preserve this evidence; formal edge-case acceptance remains open.

## B2. Printer: XP-T80Q (confirm exact model)

- Confirm Windows driver, printer name, USB interface, paper width, print scaling, margins and actual receipt layout.
- Test short and long receipts, item wrapping, discounts/tax fields where supported, returns, duplicate/reprint markers and amount totals.
- Test printer offline/unplugged, paper out, jam, cancellation, duplicate-click prevention, retry semantics, queued/uncertain print outcomes and recovery.
- Confirm receipt totals match persisted sales and never trigger duplicate sale settlement.
- Test cutter and cash drawer only if supported hardware is available; mark otherwise blocked, not passed.
- Capture physical sample/photo and driver settings.
- **Owner smoke test already passed:** basic printing works; formal fault and long-receipt acceptance remains open.

## B3. Windows installation and upgrade

- Verify NSIS installer identity, upgrade in place, start menu, uninstall, shortcuts, app-data preservation, code-signing warnings and test-data edition separation.
- Test clean install, upgrade from a real prior build, reinstall, uninstall, interrupted installation, app process running during upgrade, rollback/recovery.
- Verify data migration/backup, Windows Defender/SmartScreen behavior and that the app cannot silently overwrite another edition.
- No destructive tests on the owner's only real pharmacy dataset.

## B4. Two physical Windows PCs and LAN

- Main counter hosts branch service; secondary counter connects via approved LAN API, never shared SQLite.
- Verify discovery/pairing, firewall prompts, local authentication, concurrent checkout and inventory consistency.
- Test Ethernet disconnect/reconnect, IP change, main-counter shutdown, restart, power failure, clock skew, stale locks, duplicate request and interrupted payment/print.
- Test counter shifts and reconciliation, backup ownership, service restart, access revocation and version compatibility.
- Provide a Windows step-by-step operator test script; if Claude lacks access to both PCs, mark **awaiting physical operator execution**.

## B5. Backups and recovery

- Encrypted USB `.ppbak`, wrong password, corrupt file, removable-media disconnect, DPAPI/permissions, cross-PC restore and fresh-device recovery.
- Test restore into isolated disposable profiles; validate accounting totals and stock/khata invariants before/after.
- Rehearse main-counter loss and recovery; explicitly document RPO/RTO observed, not invented.

## B6. Older PC performance

- Measure cold start, catalog import/search, checkout response, idle CPU/RAM, large receipts and two-counter activity on actual Windows specifications.
- Optimize measurable bottlenecks without weakening financial correctness.
- Include DRAP catalogue performance; distinguish CI/Linux numbers from Windows results.

## M7B evidence and exit

- `docs/M7B_WINDOWS_ACCEPTANCE_REPORT.md` with test IDs, hardware/build/environment, steps, actual outcome, operator name, logs/photos, and unresolved blockers.
- Automated test harness and physical operator scripts.
- Explicit labels: PASS (observed), FAIL, BLOCKED, NOT RUN, OWNER-REPORTED SMOKE PASS.
- Do not assert physical acceptance from mocks, screenshots alone or unexecuted scripts.
- **Stop for review.** Do not require repeating basic scanner/printing proof if existing evidence is adequate; focus on missing cases.

# M7C — Trusted staging infrastructure (preparation first; provisioning only after owner authorization)

## C1. Decision and cost preparation

- Review existing AWS Lightsail hosting of websites/MariaDB; do not assume capacity for POS services.
- Provide deployment options: isolated staging VM versus safely isolated services on existing Lightsail; assess RAM/CPU/disk, attack surface, backups and operating cost.
- Compare Cloudflare R2 and Backblaze B2 for immutable signed installer artifacts, delivery costs, lifecycle, bandwidth, account ownership and deployment volumes of 100/1,000/10,000; use current quoted prices with date and sources if internet is available, otherwise mark estimates provisional.
- Identify account owner, release manager, domain/subdomain, billing approval, security responsibilities and certificate path.
- Explain self-signed dev certificates versus commercially trusted Authenticode certificates; compare OV/other applicable signing options and SmartScreen implications.
- Research MSIX/Store separately; do not replace NSIS without an explicit architecture decision.
- Produce a written provisioning approval checklist and estimated recurring spend. **No purchases or deployment yet.**

## C2. Staging implementation, only if separately authorized

- Separate vendor licensing/release database and pharmacy cloud data; enforce tenant/installation isolation.
- HTTPS/TLS, least-privilege PostgreSQL users, secret rotation, environment separation, firewall/network rules, MFA, restricted admin access, request limits and structured logs.
- Automated encrypted off-site backups and verified restore drills; retention and access controls.
- Monitoring for API availability, sync lag, backup failures, storage, certificate expiry, release distribution, security events and audit gaps.
- Artifact storage with write-once or versioned immutable releases and restrictive publish permissions; verify immutability at the storage layer, not just in database records.
- Controlled Internal/Pilot/Stable channels and independent Stable approval, staged rollout, withdrawal and rollback/recovery.
- Validate signed development release pipeline with clearly non-production trust.
- End-to-end staging scenarios: device pairing, activation, offline sales, reconnect/sync, owner dashboard, backup/restore, support consent, update checks, failed update and recovery.
- Document repeatable infrastructure-as-code where feasible, without committing secrets.

## M7C evidence and exit

- `docs/M7C_STAGING_PLAN.md` and, only if deployed with approval, `docs/M7C_STAGING_VALIDATION.md`.
- Exact account ownership, estimated/actual costs, environment topology, backup restore evidence, security findings and rollback instructions.
- If owner approval is absent, finish planning and automation artifacts and mark provisioning **BLOCKED BY OWNER DECISION**.
- **Stop for review.** No production deployment.

# M7D — Controlled pilot readiness and explicit go/no-go

- Re-run the complete current test matrix, including desktop, backend, licensing, vendor portal, web/Android where relevant, real PostgreSQL and E2E; account for every skip and any rerun.
- Verify release identity, trusted signing, install/upgrade, scanner/printing, two-PC LAN, support consent, anti-replay updates, backup restore and staging security.
- Conduct disposable-data recovery and rollback rehearsals.
- Verify opening stock, purchase/returns/khata workflows, shift reconciliation and staff role boundaries.
- Prepare operator training, quick reference, daily closing checklist, backup custody, escalation, incident response, support contact and privacy/consent documents.
- Define limited pilot scope: pharmacy count, counters, version, supported features, support hours, rollback, data protection, success criteria, stop conditions and feedback channel.
- List known limitations (e.g., card/wallet payments, discounts, taxes, branch sync, controlled-drug features) transparently. Check applicable legal/tax requirements with qualified local advisers; do not claim regulatory compliance by inference.
- Produce `docs/M7D_PILOT_GO_NO_GO.md` with every mandatory gate and owner sign-off.
- **No live pharmacy pilot without explicit owner authorization.** Production release remains prohibited until separately approved.

# M8 — Future expansion (planning now; coding only after M7D gate)

Prioritize by real pilot evidence, business value, data integrity, regulatory requirements and implementation risk. Do not assume all competitor gaps must be built.

Candidate tracks:

1. **M8A Multi-branch:** branch-scoped data exchange, stock transfers, offline conflict policies, consolidated reports and branch permissions. Design conflict resolution and audit before coding.
2. **M8B Commercial entitlements:** advisory-to-enforced plan transition only after explicit owner approval; Single Counter, Multi-Counter, Multi-Branch, Enterprise with configurable limits and graceful offline behavior. Never block data export, backups, returns or recovery.
3. **M8C Financial/payment workflows:** discounts and overrides (D-10), mixed-tender cash/card/JazzCash/Easypaisa (D-08), partial refunds and original-tender allocation, supplier payables, expenses/profit reports. Require approved accounting policies before implementation.
4. **M8D Customer/khata cloud sync:** encrypted tenant-isolated sync, privacy approval, owner-app access policy, conflict resolution, ledger integrity; keep local-only until V-8 approval.
5. **M8E Compliance/operations:** controlled-drug register, prescription handling and retention, tax/GST/FBR/provincial integrations subject to verified legal requirements, purchase orders, Urdu/receipts, reference-catalogue update mechanism and optional messaging.
6. **M8F Commercial polish:** accessible checkout UI, receipt layout, installer onboarding, diagnostics, documentation and supportability.

Before each M8 track: create a requirements/decision document, security and migration impact assessment, explicit acceptance criteria, regression plan and owner sign-off. No unapproved commercial policy assumptions.

# Owner decisions and blockers to surface

Maintain the decision register without silently resolving these:

- V-1a: trusted signing provider, account owner and release manager.
- V-2a: Cloudflare R2 versus B2 and account owner.
- V-4: channel/rollout rules; prior direction Internal/Pilot/Stable and staged rollout must be reflected.
- V-6: plan entitlements and limits; prior direction advisory only.
- V-7: consent-based support access; prior direction no access by default.
- V-8: customer/khata cloud sync; prior direction local-only until privacy/security approval.
- D-08: card/wallet/split tender.
- D-10: discounts and price overrides.
- Mixed cash/khata refund allocation and discounted/taxed return policy.

Record decisions already approved in prior project records as approved, not pending, and identify any remaining subdecisions.

# Cross-phase engineering and reporting requirements

At each phase:

1. Inspect HEAD and changes since last accepted milestone.
2. Write implementation plan with risks and tests.
3. Make minimal, maintainable, security-conscious code changes.
4. Preserve backward compatibility or document tested migrations.
5. Run lint/typecheck/unit/integration/E2E and targeted adversarial tests as relevant.
6. Separate Linux CI, Windows automated, Windows physical, and owner-reported smoke evidence.
7. Report exact commands, versions, commit, pass/fail/skip/not-run and flaky reruns.
8. Update status, decisions, acceptance register, architecture and release gate.
9. Commit and push to the approved development branch with clean working tree.
10. Provide a concise phase report: done, evidence, unresolved blockers, decisions needed, next recommended phase.
11. **STOP for owner review before the next phase.**

**Begin now:** perform Phase 0 evidence intake, determine whether M7A has already been completed, then execute only the first incomplete authorized milestone. Preserve the owner's successful scanner and receipt-printer smoke test in the audit trail. Never claim production or pilot readiness without explicit gates and approval.
