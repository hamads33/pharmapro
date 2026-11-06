> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Running well on older computers

Measured in a Linux container (4 cores, 16 GB). **An old Windows PC has not been measured yet**;
the checks at the end are the acceptance steps for that.

| Change (Nov 2026) | Effect |
|---|---|
| Screens other than Sale load on first visit (code splitting) | Start-up script 1.46 MB → 859 KB (−41%) |
| No `backdrop-filter` blur behind dialogs | Removes a costly GPU effect on integrated graphics |
| Windows "Show animations" off → no movement (`prefers-reduced-motion`) | No animation cost on slow PCs |
| Reference catalogue: compiled SQLite + FTS5, opened read-only | Search 2.3 ms median; first-start preparation 0.6 s, in the background |
| Prepared-statement cache and foreign-key indexes (earlier) | Import 46.7 s → 11.0 s; completing a sale 230 → 27 ms (max) |
| Fonts are loaded only when used | Inter files are never fetched unless a theme chooses Inter |
| Density setting (Settings › Appearance: Compact / Comfortable / Large) | Fits small screens; larger text for older eyes |

Owner web app: 304 KB of JavaScript in total, same shared fonts and tokens.

## Acceptance on an old PC (to run on Windows)

1. Reference machine: Windows 10 64-bit, 4 GB RAM, dual-core CPU from ~2015, HDD or SATA SSD.
2. Cold start to the Sale screen: record seconds (target under 8 s on an HDD).
3. Scan 20 items and complete the sale: no visible lag between scans.
4. Product search with 20,000 products: results while typing.
5. Memory after one hour of sales: record Task Manager working set.
6. Turn off "Show animations in Windows" and confirm nothing moves.
