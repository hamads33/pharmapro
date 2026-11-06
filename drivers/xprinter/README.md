> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](../../docs/IMPLEMENTATION_STATUS.md), [audit evidence](../../docs/DOCUMENTATION_AUDIT_REPORT.md), [decisions](../../docs/DECISION_REGISTER.md), and [release gate](../../docs/FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](../../docs/MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

﻿# Xprinter Windows receipt printer driver

Bundled for repeat setup of the PharmaPro XP-T80Q / POS-80 USB receipt printer.

- Installer: `Xprinter.receipt.driver.2025.10.22.01.exe`
- Vendor version: 2025.10.22.01
- Source: https://www.xprintertech.com/download/pos-80 (Windows Driver download)
- Downloaded: 2026-11-05
- Authenticode signature verified as Valid before inclusion; signer: Zhuhai Hena Electronic Technology CO., LTD.
- SHA-256: `FFBB0975AACBD1D9F7BC14D498F7A3081605BE80BA467EAC904CA81F12195A00`

This is an unmodified third-party vendor installer, not PharmaPro source code; vendor ownership and terms apply.

## Setup

1. Connect power and USB, load 80 mm thermal paper, and turn the printer on.
2. Run the included installer. Windows administrator approval may be required.
3. Choose USB and the detected PrinterPOS-80 port (USB001 on the verified PC). Select Xprinter XP-80. Do not assume USB001 on another PC: use its detected port.
4. Finish installation, then open PharmaPro > Settings > Receipt printer. Refresh, select Xprinter XP-80, and save.
5. Print a test receipt and confirm on paper that the rightmost digits, long names, footer and cutter work.
6. Enable automatic receipt printing if wanted. Customize fonts, logo and style under Settings > Receipt layout.

The tested installed driver reports 72 mm printable page width. See ../../TESTING_PRINTER.md for layout and hardware checks. Driver installation is manual and is not run automatically by PharmaPro.
