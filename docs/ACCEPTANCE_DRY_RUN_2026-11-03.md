> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Acceptance dry run on one machine (2026-11-03)

The owner has one PC, so the multi-PC and failure checks were simulated on a single Linux
machine with real app processes, a real TLS link on localhost and real SQLite files.
**This is evidence, not Windows acceptance**: rows marked "still needs Windows" remain open.

| Checklist row | How it was simulated | Result |
|---|---|---|
| W-08/W-09 LAN pairing and counter sale | Two Electron instances (main + counter) on one machine; pair, open shift, sell (`m6b-lan-counter.spec.ts`) | PASS |
| W-10 Refund at a counter | Engine over real TLS: admin authorises, one refund, attributed to the counter (`engine.test.ts`) | PASS |
| W-11 Cable pulled after Complete | Network cut after the engine received the sale; engine down after recording; main unreachable before sending | PASS: never "failed" for a saved sale; refused when nothing was sent |
| Two counters, last unit | Simultaneous sales; ten counters at once | PASS: one sale for the last unit, unique receipts, exact stock |
| W-05 Power loss (app) | Real app killed with SIGKILL during "Complete sale" at 0, 15, 400 ms; restarted on the same data (`acceptance-dryrun.spec.ts`) | PASS: integrity ok; no half sales; stock balances = ledger; sales moved stock exactly once |
| W-05 Power loss (inside the write) | Child process killed between stock movements, just before COMMIT, right after COMMIT (sales and returns) | PASS: no partial sale/return; retry records once; never refunds twice |
| Printer killed mid-print | App killed while a receipt prints | PASS: receipt "uncertain", sale intact, no automatic reprint |
| W-13 Upgrade in place | Populated v16 database (products, prices, opening stock, 3 sales, khata customer, users, audit) upgraded to current (`upgrade-v18.test.ts`) | PASS: every existing row identical; only new tables added; re-running is a no-op |

## Still needs real Windows PCs
- Actual power cut (disk write cache, NTFS, UPS behaviour), Windows Defender Firewall prompt,
  two physical PCs on a router, the NSIS installer upgrading itself, scanner and printer hardware.
