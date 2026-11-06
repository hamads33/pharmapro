> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Test-data installer (DRAP price list)

**Purpose: testing only.** This installer starts with a real product catalogue taken from DRAP's public price list (<https://e.dra.gov.pk/public/price>), instead of an empty one.

## What it is

- **The same app, a separate installation.** It installs as **PharmaPro POS Test Data** (app id `pk.pharmapro.pos.testdata`) and keeps its data in `%APPDATA%\PharmaPro POS Test Data`. It never opens, changes or backs up a real pharmacy's `PharmaPro POS` data, and both can be installed side by side.
- **What is imported.** On first-time setup (creating the administrator), the catalogue is imported in the background. Products appear within about a minute.
  - Each DRAP row becomes one product:
    - **Name:** the DRAP product name.
    - **Generic name** and **Manufacturer:** as listed by DRAP.
    - **Pack size:** stored in the _strength_ field.
    - **SKU:** `DRAP-<registration number>`.
    - **Price:** one sellable unit, **Pack**, at the DRAP retail price.
  - Rows repeating a name and pack size are skipped (crawl of 22 Oct 2026: 21,671 rows → 20,855 products, 816 repeats skipped).
- **What is not imported.** No stock, suppliers, barcodes or sales. Record opening stock or a purchase before selling.
- **Prices may be out of date.** They are DRAP's published retail prices on the crawl date (`retrievedAt` in the file) and may change. Do not use them as a pharmacy's real price list without checking them.

## Rebuilding the data

```sh
python3 -I scripts/drap-crawl.py /tmp/drap 1084        # polite, resumable; last page number from the site
python3 -I scripts/drap-to-catalog.py /tmp/drap apps/desktop/test-data/drap-catalog.json
pnpm --filter @pharmapro/desktop dist:win:test-data     # or the "installer-test-data" CI job
```

The normal installer (`dist:win`, `electron-builder.yml`) never contains the catalogue. An architecture test enforces this.
