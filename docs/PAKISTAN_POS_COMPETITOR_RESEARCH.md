> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

> Current correction: customer records/khata now exist locally, and LAN multi-counter is implemented; multi-branch synchronization/consolidation is not. Competitor feature/price and legal applicability claims below were not revalidated in this audit and do not establish mandatory requirements. See FEATURE_GAP_REVIEW.md for reconciled scope.

# Pakistani pharmacy POS systems: what they have that PharmaPro does not

Research date: 2 November 2026.

**Method.** Web search of Pakistan-focused pharmacy POS products. Most sources are vendor marketing pages. Some vendor sites (hysabone.com, softwaresuggest.com) could not be opened from this session because of its network policy. Feature claims are therefore taken from search summaries and are **unverified**. Ask vendors for a demo before relying on any of them.

## Products looked at

| Product                                   | Type                                                                      | Notable claims                                                                                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Oscar POS** (oscar.pk)                  | Cloud, multi-outlet                                                       | FBR and SRB (Sindh) integration with a tax calculator; customer database; accounting integration; one dashboard for many outlets                                                                          |
| **HysabOne** (hysabone.com)               | Cloud accounting and inventory; pharmacy and pharma-distribution editions | Urdu interface; GST and FBR; batch and expiry alerts; salt/formula (generic) search; customer khata with credit limits and payment reminders; daily profit report. From PKR 3,499 per month, 14-day trial |
| **MediPOS** (Innobrains)                  | Offline Windows and cloud editions                                        | Customer credit ledgers; distributor invoices; supplier payment tracking                                                                                                                                  |
| **OneClickPOS**                           | Offline POS (retail, restaurant, pharmacy)                                | FBR-integrated invoices                                                                                                                                                                                   |
| **ZivoxPOS**                              | POS                                                                       | Several bills open at once (tabs); user roles                                                                                                                                                             |
| **Odoo / ERPNext add-ons**                | ERP modules                                                               | FBR real-time invoice submission with FBR invoice number and QR code on the receipt; PCT (customs tariff) code per product                                                                                |
| **Retail Pro** (Meri Pharmacy case study) | Enterprise retail                                                         | Multi-store chain                                                                                                                                                                                         |

## What PharmaPro already matches or beats

- **Batch and expiry.** Done properly: FEFO picking, near-expiry and expired watch, and quarantine of returned or expired stock.
- **Generic search.** Search by generic (salt) name already works. The built-in DRAP price list covers about 21,000 medicines.
- **Multi-counter and multi-branch.** Offline-first LAN counters with shifts (M6B). Several cloud products need the internet to sell at all.
- **Owner reporting.** Web dashboard with two-step verification, plus the new read-only Android owner app.
- **Backups.** Local, USB and encrypted portable backups, with verified restore. Rarely mentioned by competitors.
- **Several bills at once.** Held bills / drafts are already supported.
- **Receipts and reports.** Branded thermal receipts with QR, A4 invoices, and branded PDF reports (sales, stock, supplier, reorder).

## What they have that PharmaPro does not

Ranked by how often it appeared and how much it matters to a Pakistani pharmacy:

| #   | Feature                                                                                  | Seen in                           | PharmaPro status                                                                            | Notes                                                                                                                                                    |
| --- | ---------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **FBR POS integration** (real-time invoice to FBR; FBR invoice number and QR on receipt) | Oscar, OneClickPOS, Odoo, ERPNext | **Missing**                                                                                 | Needs the FBR POS ID, an access token and a sandbox. Must still sell offline and queue invoices. Owner decision: is the pharmacy an FBR Tier-1 retailer? |
| 2   | **SRB / PRA provincial sales tax**                                                       | Oscar                             | Missing                                                                                     | Linked to #1; depends on the province                                                                                                                    |
| 3   | **Customer khata (credit)** with limits and reminders                                    | HysabOne, MediPOS                 | Missing (already in FEATURE_GAP_REVIEW as "needs a decision")                               | Very common in Pakistani medical stores                                                                                                                  |
| 4   | **Supplier / distributor payables** (what is owed to each distributor, payments made)    | MediPOS, HysabOne                 | Partial: purchases are recorded, but there is no payable balance or payments                | Natural next step after the supplier report                                                                                                              |
| 5   | **Urdu interface and Urdu receipts**                                                     | HysabOne                          | Missing                                                                                     | Receipt rendering already supports any font. Needs an Urdu (Nastaliq/Naskh) font and an RTL layout.                                                      |
| 6   | **Accounting / profit & loss** (daily profit, expenses)                                  | HysabOne, Oscar                   | Partial: sales and cost exist, but there is no profit report or expense entry               | A daily gross-profit report is cheap to add from existing cost data                                                                                      |
| 7   | **Customer database** (regular patients, history)                                        | Oscar                             | Missing                                                                                     | Pairs with #3 and with prescriptions                                                                                                                     |
| 8   | **Non-cash payments** (card, JazzCash, Easypaisa)                                        | Most cloud POS                    | Missing (already in FEATURE_GAP_REVIEW)                                                     |                                                                                                                                                          |
| 9   | **Controlled-substance documentation**                                                   | HysabOne guide                    | Missing (already in FEATURE_GAP_REVIEW)                                                     |                                                                                                                                                          |
| 10  | **DRAP registration check** on products                                                  | HysabOne guide                    | Partial: DRAP data is built in for entry, but there is no check against registration status |                                                                                                                                                          |
| 11  | **Pharma-distribution edition** (wholesale, invoices to pharmacies)                      | HysabOne, MediPOS                 | Out of scope                                                                                | A different business                                                                                                                                     |
| 12  | **Monthly subscription with free trial**                                                 | HysabOne                          | Licensing exists (M5, not enforced)                                                         | Commercial choice                                                                                                                                        |

## Recommended next milestones

1. **Daily profit and expenses report.** Small change, uses existing cost data, no decisions needed.
2. **Supplier payables.** Balance per distributor and payments made; extends purchases.
3. **Customer khata and customer list.** Needs the owner's decision on credit rules.
4. **FBR POS integration.** Needs the owner's FBR registration details and a sandbox. Must queue invoices offline.
5. **Urdu receipt option.** Font plus RTL receipt template; the rest of the UI later.
6. **Non-cash payments.** After the D-10 discount decision, because both change the payment schema.

Items 3–6 change money records, tax or legal documents, so they wait for the owner's approval, as in `docs/FEATURE_GAP_REVIEW.md`.

## Sources

- [Oscar POS: pharmacy FBR/SRB compliant POS](https://oscar.pk/blog/streamline-your-pharmacy-with-oscar-s-fbr-srb-compliant-pos-simplify-manage-grow)
- [Oscar POS: best pharmacy software in Pakistan](https://oscar.pk/blog/the-best-pharmacy-software-in-pakistan)
- [Oscar POS: FBR POS integration guide 2026](https://oscar.pk/blog/fbr-pos-integration-pakistan-guide)
- [Oscar POS: one dashboard for the whole pharmacy](https://oscar.pk/blog/run-your-entire-pharmacy-from-one-dashboard-with-oscar-pos)
- [HysabOne pharmacy](https://hysabone.com/industries/pharmacy/) and [pharma distribution](https://hysabone.com/industries/pharma-distribution/)
- [HysabOne: pharmacy software in Pakistan guide](https://blog.hysabone.com/?p=61)
- [HysabOne: accounting software for retail shops](https://blog.hysabone.com/?p=17)
- [MediPOS on SoftwareSuggest](https://www.softwaresuggest.com/medipos)
- [OneClickPOS on GoodFirms](https://www.goodfirms.co/software/oneclickpos)
- [ZivoxPOS on SourceForge](https://sourceforge.net/software/product/ZivoxPOS/)
- [Odoo POS FBR connector](https://apps.odoo.com/apps/modules/17.0/ol_pos_fbr_connector)
- [Odoo FBR POS (PCT code)](https://apps.odoo.com/apps/modules/17.0/fbr_pos)
- [ERPNext Pakistan FBR digital invoicing](https://ecosire.com/ur/apps/erpnext/pakistan-fbr-digital-invoicing)
- [Retail Pro: Meri Pharmacy case study](https://retailpro.com/include/eng/SuccessStories/Meri-Pharmacy)
