> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Windows acceptance checklist

Run on real Windows PCs. Record evidence (screenshots, exported logs) for every step.
**Pass only if every expected result is observed.** Linux tests do not count.

## Environment
- Main PC: Windows 10 22H2 or 11, 4 GB+ RAM. Counter PC(s): same LAN. Thermal printer (80 mm) with
  Windows driver. USB barcode scanner (keyboard wedge, Enter suffix). UPS on the main PC.
- Installer: `PharmaPro-POS-Setup-<version>-x64.exe` from CI (note the run number and SHA-256).

## Test data
- Fresh install: create the administrator; add 3 products from **Products › Add product ›
  Medicine reference** (one tablet, one syrup, one injection) with your own prices; record
  opening stock.

| # | Area | Steps | Expected | Evidence | Pass/Fail |
|---|---|---|---|---|---|
| W-01 | Install | Run installer as a normal user | Installs; Start-menu shortcut; app opens on Sale | Screenshot | |
| W-02 | Offline reference | Disconnect internet; Products › Add product › Medicine reference; search "panadol" | Results appear; detail shows packs and DRAP price as reference only | Screenshot | |
| W-03 | Scanner | Scan a product barcode on Sale | Line added once; search refocused | Video | |
| W-04 | Printer | Complete a cash sale | Receipt prints once; reprint marks COPY | Photo of receipts | |
| W-05 | Power loss | Pull power during "Complete sale" | After restart: sale either saved once or not at all; stock consistent | Sales list + stock | |
| W-06 | Backup | Settings › Backup › Back up now; test restore | Backup verified; restore test passes | Screenshot | |
| W-07 | Activation | Activate the licence online and offline (request file) | Status Active; offline request round-trip works | Screenshot | |
| W-08 | LAN pairing | Main: enable counters, pairing code; Counter: join | Counter shows "connected to main" | Screenshot | |
| W-09 | LAN sale | Sell on counter; receipt on counter's printer | Sale on main's Sales list attributed to counter | Screenshot | |
| W-10 | LAN return | Refund on counter with admin credentials | One refund, attributed to counter; receipt prints at counter | Screenshot | |
| W-11 | LAN failure | Unplug counter cable after Complete | Counter never says "failed" for a saved sale; resolves on reconnect | Video | |
| W-12 | Firewall | First LAN enable | Windows prompt; allow Private only | Screenshot | |
| W-13 | Upgrade in place | Install the next version over the old | Data, prices, users, licence retained; schema upgraded; no duplicate products | Before/after counts | |
| W-14 | Old PC speed | See docs/PERFORMANCE_OLD_PCS.md | Within targets | Timings | |
| W-15 | Dark/large themes | Settings › Appearance › Midnight, Large | Readable everywhere; receipts still black on white | Screenshots | |

## Recovery
If a step fails: export logs (Settings › Diagnostics), keep the database backup, note the
installer SHA-256 and the step number, and report. Do not continue to W-13 after a failed W-05.
