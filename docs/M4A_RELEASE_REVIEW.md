> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M4A release review: backup, recovery and security hardening

Date: 2026-10-21. Environment: Linux container, real PostgreSQL 16, real file-backed SQLite, Electron 41.10.7 under Xvfb. **No Windows PC, no hosted cloud, no TLS, no physical scanner or printer.**

**Scope.** M4A only. Sales, stock, returns, sync and the approved UI are unchanged except for:

- the new Backup screen (replacing the "Not yet implemented" placeholder);
- the Release readiness list in Diagnostics;
- a restore panel on the "cannot start" screen;
- "Send lost changes again" in Sync Center;
- the owner two-step verification screens.

**Stopped after M4A.** M4B and M4C (installer, deployment) were not started, and nothing was deployed.

## 1. Audit before changes: risk matrix

| #   | Risk (before M4A)                                                                                                                              | Evidence                                                                                                                        | Severity           | M4A change                                                                                                                            | Residual / before Windows deployment                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| R1  | No backups except the automatic pre-upgrade copy, which sat **inside** the live `data` folder                                                  | `local-database.ts` (M3B): `VACUUM INTO join(dataDir, …)`; Settings › Backup was a placeholder                                  | Critical           | Scheduled and manual consistent backups outside `data`, checked, with retention, an extra copy and a restore test                     | Second copy off until configured (Q-68); W-57…W-63          |
| R2  | No restore procedure; a damaged database left the app unusable with no way back                                                                | `initLocalDatabase` returned only a generic error                                                                               | Critical           | `quick_check` at start; restore authorised by the backup's administrator, staged, resumable, keeping the replaced database            | W-60…W-63 on a test PC                                      |
| R3  | Sync credential (DPAPI blob; plain base64 in development) would travel inside any copy of the database                                         | `sync_state.credential`                                                                                                         | High               | Removed from every backup, overwritten (secure_delete + VACUUM); test searches the raw bytes                                          | Re-pairing is required after every restore (documented)     |
| R4  | Cloud restored to an earlier point stopped sync permanently ("contact support")                                                                | engine `cloud_behind`; `sync_state_ack_forward` trigger                                                                         | High               | Administrator-authorised resend of the same events; the database refuses a rewind over pruned events                                  | Beyond 30 days not recoverable automatically (Q-67)         |
| R5  | No cloud backup or test-restore tooling; sync could be mistaken for a backup                                                                   | SYNC_DEPLOYMENT (M3A) only said "back up the database"                                                                          | High               | `sync:admin verify`, `cloud-restore-test.sh` (pg_dump → scratch DB → migrate → verify), backup-vs-cloud comparison, PITR requirements | Provider backups and PITR not provisioned (Q-57)            |
| R6  | Owner account protected by a password only; MFA columns existed but were unusable                                                              | `owner/auth.ts` (M3B)                                                                                                           | High               | TOTP with replay protection, recovery codes, re-authentication for sensitive changes, audited operator reset                          | Optional per account (Q-70)                                 |
| R7  | API ran as the database owner: a compromise could drop tables or disable the event-log immutability triggers                                   | single `DATABASE_URL`                                                                                                           | High               | `roles.sql`: least-privilege runtime role; tested that DDL, trigger disabling and migration-ledger edits are refused                  | Operator must create the role                               |
| R8  | Fastify 5.6.2 (high: auth bypass via malformed URLs, validation bypasses); Electron 38 (end of life; context-isolation and sandbox advisories) | `pnpm audit`                                                                                                                    | High               | Fastify 5.12.7, Electron 41.10.7; all suites re-run                                                                                   | Dev-only advisories remain (vitest/tinypool, braces) (Q-71) |
| R9  | CSRF token compared with `!==` (timing)                                                                                                        | `routes/owner.ts`                                                                                                               | Low                | Constant-time comparison                                                                                                              | —                                                           |
| R10 | Request logs could include new secret fields                                                                                                   | pino redact list                                                                                                                | Medium             | Redacts codes, challenges, tokens, passwords, CSRF header and Set-Cookie                                                              | —                                                           |
| R11 | Test receipt PDFs/PNGs rewritten on every E2E run (noise in source control)                                                                    | `m2b1-printing.spec.ts`                                                                                                         | Low                | Written to `test-results/` unless `SCREENSHOTS=1`; deliberate baselines kept                                                          | —                                                           |
| R12 | Desktop tests depended on the wall clock (failed after 05:00 UTC on the fixture date)                                                          | migration 0003 seeds the clock high-water mark from real time                                                                   | Medium (test only) | Fixtures pin the mark to the fixed test clock                                                                                         | —                                                           |
| R13 | Electron isolation and IPC validation                                                                                                          | `security.ts` (contextIsolation, sandbox, no nodeIntegration); every IPC call zod-validated, access-checked, sender-URL-checked | OK                 | New methods added to the authorization matrix test                                                                                    | Re-verify on Windows                                        |
| R14 | Local file access: database, backups and state live in the Windows user profile                                                                | `%APPDATA%\PharmaPro POS`                                                                                                       | Medium             | Documented; the backup folder is created 0700 and manifests 0600 (POSIX only; on Windows the profile ACLs apply)                      | Shared Windows accounts defeat this (Q-69, W-57)            |
| R15 | In-memory rate limits (per API process)                                                                                                        | `routes/owner.ts`                                                                                                               | Low                | Account lockout is in PostgreSQL; MFA attempts are bounded per challenge and per account                                              | Shared limiter needed behind a load balancer                |

## 2. Delivered

- **Local backup.** Covers every item of the request:
  - consistent while running: a worker thread runs `VACUUM INTO` on a read-only connection, which is WAL-aware;
  - scheduled (default 24 h) and administrator-triggered;
  - stored outside the live folder;
  - a manifest with schema version, app version, sha256, totals and check results;
  - retention by count and size;
  - checks inside the copy;
  - a restore test in a separate temporary folder;
  - never overwrites the active database automatically;
  - status and actionable failure messages (disk full, permission, missing folder, check failed, extra copy failed);
  - no credential in the copy. Staff passwords are scrypt hashes, never plaintext.
- **Disaster recovery.** All eight scenarios are in `docs/DISASTER_RECOVERY.md`, with what is automated, what needs an operator, and what is deliberately not built.
- **Cloud.**
  - Verification CLI, test-restore script, backup comparison, and documented managed backup/PITR requirements.
  - The 30-day local retention is unchanged. Its implications are analysed and tested: resend works within it and is refused beyond it (Q-51, Q-67).
- **Owner MFA.**
  - Secure enrolment (password, then a QR code or key, then confirmation with a working code).
  - Ten recovery codes, shown once.
  - Verification step at sign-in; account lockout.
  - Re-authentication for disable, new codes and password changes.
  - Audited operator reset.
  - Secrets are encrypted and never returned, logged or synchronised.
  - Desktop and cloud authentication stay separate.
- **Readiness checklist** (Settings › Diagnostics, administrators). Its states are passed, needs attention, not configured, Windows verification pending, hardware not verified, not verified, and prohibited. Only the database, ledger, recent backup, restore test and configuration items can show "passed". Production deployment is always "prohibited".

## 3. Tests and evidence (final run on this branch)

| Command                                                      | Result                                                                                                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck`           | Pass, Pass (0 problems), Pass                                                                                          |
| `pnpm test` with `TEST_DATABASE_URL` and `TEST_APP_ROLE_URL` | **344 passed**, 3 opt-in benchmarks skipped: domain 58, contracts 11, dashboard 3, API 55, desktop 208, architecture 9 |
| `pnpm build`                                                 | Pass                                                                                                                   |
| Desktop E2E (`xvfb-run -a`, with `TEST_DATABASE_URL`)        | **46 passed** (incl. 3 new M4A backup/restore/damaged-database), 18 opt-in skipped                                     |
| Dashboard E2E (real API + PostgreSQL)                        | **11 passed** (incl. two-step set-up and sign-in)                                                                      |

M4A tests by requirement:

| Requested                     | Where                                                                                                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backup during database writes | `backup.test.ts`: worker backup while 30 sales commit; the copy is a committed state (payments = totals); E2E W-58 equivalent                                                           |
| Backup corruption detection   | flipped bytes → checksum differs, restore refused; truncated → not intact; a failed in-copy check is discarded with a message                                                           |
| Restore reconciliation        | restore test: open + migrate + ledger + totals vs manifest; applied restore: sales, totals, stock = movements equal the backup                                                          |
| Interrupted recovery          | simulated crash at each phase (verify, move, copy, finish) → next start completes; old database complete (with WAL); no `.restoring` left                                               |
| Damaged database              | zeroed pages → refused before migration → restored with backup admin credentials (unit and E2E)                                                                                         |
| Cloud rollback detection      | real PostgreSQL PITR via template database: `cloud_behind` → wrong password refused → resend → reconcile matches, no duplicate sales; refused beyond retention                          |
| Credential failures           | backup and restore across users: credential never travels, pairing required; DPAPI-unreadable (existing M3A test)                                                                       |
| MFA                           | RFC vector; enrolment; no session from the password; replay; old step; expired challenge; 5 attempts; lockout; recovery-code reuse; re-auth; revocation; operator reset; at-rest checks |
| Authorization                 | IPC matrix incl. 9 new methods; cashier refused; path-traversal backup names refused; DASH-04 covers the MFA routes; least-privilege role                                               |
| Cloud test restore            | `recovery.test.ts`: pg_dump → `cloud-restore-test.sh` → migrations + verify pass; damaged restore flagged                                                                               |
| M0–M3B regression             | all suites above                                                                                                                                                                        |

Screenshots:

- `docs/screenshots/m4a-desktop/` (backup, readiness, restore waiting, damaged database, at 4 sizes);
- `docs/screenshots/m3b-dashboard/*mfa*`.

**Not done.** No destructive or power-cut test was run on any pharmacy PC. Interruptions were simulated in-process at each restore phase. Windows checks W-57…W-63 are written but not run.

## 4. Unresolved risks and production blockers

1. **Windows verification.** W-01…W-63 are not performed, including DPAPI, backup folder permissions, and restore and power-cut tests on a test PC.
2. **Hardware.** The scanner and the XP-T80Q printer are not verified.
3. **Hosting.**
   - No cloud hosting, TLS, domain or HTTPS staging (Q-49, Q-59).
   - No provider backups or PITR, and no monthly test restore yet (Q-57).
   - Production secrets (`OWNER_SESSION_SECRET`, `OWNER_MFA_KEY`) and the least-privilege role are not provisioned.
4. **Data and policy approvals.** Q-50, Q-68 (second backup copy location), Q-69 (backup encryption), Q-70 (MFA mandatory).
5. **Recovery not automated.** A restored desktop older than the cloud (Q-66), and a cloud missing history older than the local 30-day journal (Q-67).
6. **Dev-only dependency advisories** (Q-71).
7. **Production deployment is prohibited** until all of the above are signed off, and until M4B/M4C (installer, pilot) are done.
