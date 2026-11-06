> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](docs/IMPLEMENTATION_STATUS.md), [audit evidence](docs/DOCUMENTATION_AUDIT_REPORT.md), [decisions](docs/DECISION_REGISTER.md), and [release gate](docs/FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](docs/MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

> Current audit: receipt designer/logo regression code and current Electron software tests exist. Physical printer acceptance was not performed by this audit. Raw ESC/POS, drawer kick, amount-in-words and CODE128 remain unimplemented; an installed driver note alone does not close hardware acceptance.

﻿# Receipt designer verification

Settings > Receipt layout lets administrators choose Modern or Classic (bordered table), section font sizes, logo width, receipt-only PNG/JPEG/WebP upload, margins, header alignment, header/policy notes, QR, and compact spacing. Save layout persists locally. Uploaded logos are resized to 384 px maximum and converted to black/white. Reset design restores defaults; existing branding is unchanged.

The Classic style follows the supplied receipt reference with serif text, bordered Description/Qty/Price/Total columns, and larger Net Total/Paid/Change. It does not yet add amount-in-words or a CODE128 barcode.

Automated checks use an isolated database and simulated printer, never the live pharmacy sales database. Run `corepack pnpm --filter @pharmapro/desktop build`, then `corepack pnpm --filter @pharmapro/desktop exec playwright test m2b1-printing.spec.ts`.

Hardware confirmation after deploying the updated build:

1. Choose Xprinter XP-80 on USB001. Use an 80 mm roll; this installed driver reports a 72 mm page. The new receipt adapts to the available width instead of forcing an 80 mm body.
2. Choose Classic and start with 12 px Products and 17 px Grand total. Upload your logo, inspect preview, and save.
3. Print a sample. Confirm full rightmost digits, complete long names, footer and cut. The renderer reserves 10 mm extra feed for print-layout rounding.
4. Test a long invoice and a large amount on paper. Confirm no missing rows or totals. Do not create fake sales in the live database for testing.
5. Confirm the new build is running: the older installed v0.1.1 does not contain these new controls.

Printing still uses the existing Electron/Windows driver transport. This change is receipt customization and clipping protection, not the earlier requested raw ESC/POS engine.
