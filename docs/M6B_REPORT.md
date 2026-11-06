> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M6B report: branch transaction engine and LAN counters (Option A)

**Scope.** Under the approved Option A, the main checkout PC hosts the branch's only ledger; extra checkout PCs sell through it over the LAN. Built and tested in this repository on Linux. **Not run on Windows PCs or a real LAN** (scenarios L-01…L-08 below). Nothing is deployed, and licensing stays advisory.

## What was built

| Area                      | Implementation                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration 0011 (additive) | `cashier_shifts` (one open per counter; final once closed); `sale_attribution` / `return_attribution`, written inside the sale/return transaction and refused for a shift that is not open; `counter_drafts` per (counter, cashier); `lan_counter_certs`; `lan_pairing_codes`; `engine_requests`; variance threshold Rs 500 (Q-87)                                                  |
| Shifts (Q-87)             | Open with the cash in the drawer. Expected cash = opening cash + cash sales − cash refunds of the shift. Close with the counted cash; a difference above Rs 500 needs a manager (administrator or branch manager, username and password) and a note. The main counter may sell without a shift (unchanged single-counter behaviour); LAN counters must open one                     |
| Branch engine             | `BranchEngineServer`: HTTPS (TLS 1.3 only) on port 47820 (Q-85), serving **only** checkout calls through the **same services** as the main counter: lookup, drafts, complete sale, sale/list, profile, clock, shift, receipt print, transaction status. Purchases, stock, products, users, returns, backups and settings stay on the main counter                                   |
| Transport security        | Self-signed ECDSA P-256 certificates on both sides, **pinned by SHA-256 fingerprint**; no CA, no trust in the LAN. Private keys protected by Windows DPAPI. Unknown certificates get nothing but pairing                                                                                                                                                                            |
| Pairing                   | One-time 10-character code (≈ 50 bits), valid 10 minutes, at most 5 wrong attempts, plus a per-address limit. Both sides derive `scrypt(code, main certificate)` and exchange HMAC proofs bound to both certificates, so a machine in the middle can neither pair nor learn the code. Pairing activates the pending counter; re-pairing (replacement PC) ends the old PC's sessions |
| Sessions                  | Issued by the engine at sign-in on a counter, bound to that counter; idle 4 h, absolute 14 h; re-checked on every call (deactivated users, removed branch roles and revoked counters stop at once)                                                                                                                                                                                  |
| Idempotency               | Sales by sale id (existing); shift calls by request id (`engine_requests`: same id + same body = same answer; different body = refused)                                                                                                                                                                                                                                             |
| Lost answers              | The counter resolves an unanswered sale by its id (`transactionStatus`), then resends with the **same** id if it was not recorded; if the main counter stays unreachable: **OUTCOME_UNKNOWN** ("do not hand over the goods yet; press Complete again later; it can never be recorded twice"), never "failed"                                                                        |
| Fail closed               | Main counter unreachable: no sale is attempted; "nothing was saved". No local fallback database on a counter                                                                                                                                                                                                                                                                        |
| Receipts                  | Printed on the counter's own Windows printer; the job and its attempts are recorded in the branch print queue (uncertain if the counter never reports back). Receipt numbers are one branch-wide sequence (Q-84). Return receipts are printed on the main counter                                                                                                                   |
| Counter mode              | A paired PC starts without opening any local database, backups or cloud sync. Same screens; checkout, shift and receipt calls go to the engine; other screens say "done on the main counter". Footer shows the link state                                                                                                                                                           |
| UI                        | First-run "Is this an extra checkout PC?" join form; Settings › Organization & branch › Extra checkout counters (on/off, add, pairing code, remove); Settings › Shift & cash drawer; footer connection indicator                                                                                                                                                                    |

## Tests

New:

- `services/shifts.test.ts` (8): single-counter unchanged; expected cash with sales and refunds; variance approval; one shift per counter; LAN counters need a shift; a sale after shift close refused whole; revoked counter; per-counter drafts.
- `lan/engine.test.ts` (16, real TLS + SQLite): pairing; wrong codes and lockout; MITM and certificate pin; rogue and revoked counters; least privilege; session binding and revocation; request-id replay; **two counters selling the last unit**; **ten counters at once** (unique consecutive receipts, exact stock); **double submit**; **lost answer after commit**; **engine restart after commit (OUTCOME_UNKNOWN, then completed exactly once)**; main unreachable before sending; **shift closed while a sale is pending**; remote receipt printed and timed-out-as-uncertain.
- E2E `m6b-lan-counter.spec.ts`: two real app instances (main + joined counter) over TLS on 127.0.0.1.

## Not tested (needs Windows PCs on a LAN)

| #    | Scenario                                                             |
| ---- | -------------------------------------------------------------------- |
| L-01 | Pair counter 2 with the code; remove it; try a sale from it          |
| L-02 | Both counters sell the last unit at the same moment                  |
| L-03 | Pull the network cable on counter 2 after pressing Complete          |
| L-04 | Restart the main PC during a sale on counter 2                       |
| L-05 | Internet down, LAN up                                                |
| L-06 | Unpaired PC on the LAN                                               |
| L-07 | Windows Defender Firewall prompt: allow on **Private** networks only |
| L-08 | Power cut to the main PC mid-sale (UPS recommended, Q-91)            |

## Known limits

- **Main PC must be running PharmaPro** (the engine runs inside the app; a Windows service is a later option, Q-86). No automatic failover (by design).
- **Returns can be recorded from a counter** (Nov 2026): the administrator authorises at the counter; the refund is attributed to that counter and its shift; a retried request never refunds twice; the return receipt prints on the counter's printer. Returned-stock dispositions, the returns policy and **purchases stay main-counter only**.
- **Branch-manager delegation of admin screens (Q-83)** arrives with M6C (stock) — still organization-admin only.
- **Counter licences** are not yet counted (M6E).
