> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Built-in Pakistan medicine reference catalogue

## What ships

Every desktop installer contains one searchable offline reference at
`resources/reference/catalogue.sqlite` plus its manifest. The 2026-11-03 release combines the
2026-11-02 supplied catalogue with the October 22 and November 3 DRAP snapshots. It preserves
existing medicine and pack IDs, adds six medicine variants and consolidates 184 duplicate
price observations. Reviewers can trace unmatched or ambiguous rows in
[`review.json`](../data/reference-catalogue/2026-11-03/review.json).

| Entity | Count |
|---|---:|
| Medicine variants retained | 17,474 |
| Held for identity review and excluded from selection | 127 |
| Searchable medicine variants | 17,347 |
| Pack variants | 21,715 |
| Dated price observations | 22,119 |
| Linked source records | 64,773 |
| Rows quarantined during compilation | 0 |

From the repository root, run `python scripts/merge_catalogue.py` to regenerate the joined
CSV and validation report from local sources. Run `node apps/desktop/scripts/build-reference.mjs`
to compile and verify the bundle. Normal installer builds perform this second step automatically.

Discrepancies: the joined CSV does not contain unlinked review issues, unmatched seller candidates or
standalone distributor contacts. Those are in archives that were **not supplied**:
`Pakistan_Medicine_Catalogue_2026-11-02.zip`, `Pakistan_Medicine_Multisource_Verification_Batch_02.zip`
(incl. `pending_urls.json`), `…_Source_Evidence.zip`, `…_SQLite.zip`.

## Design

- `packages/reference-catalogue`: streaming RFC 4180 reader (BOM, quotes, embedded newlines,
  UTF-8 split across chunks, `\N` = null), entity reconstruction by stable ID with conflict
  quarantine (first kept, never last-row-wins), deterministic SQLite compiler (FTS5 index),
  read-only query API. Same input → byte-identical bundle.
- Batch-02 verification columns are stored **per pack** (they carry pack-level checks).
- Desktop `ReferenceService`: validates manifest + SHA-256 + SQLite quick_check + counts, copies
  into user data, switches with an atomic rename of `active.json`; a corrupt new bundle never
  replaces the working one; repeat starts are no-ops. Runs after the window opens; checkout never
  waits for it and never depends on it.
- Pharmacy DB migration `0018_reference_links`: product ↔ exact reference pack (one-to-one,
  audited). Additive only: products, units, prices, stock, history untouched.
- Products › Add product › **Medicine reference**: search (brand, generic, company,
  registration), form filter, medicine detail (formula with amounts, listed manufacturer vs
  marketing company, packs, DRAP retail vs seller prices with basis and dates, sources, open
  review issues, existing links), **Use this pack**.

## Data rules enforced in code

- Strength comes only from the medicine's strength; pack text is never placed in strength;
  liquid container volume stays on the pack.
- Units: documented unit kind as base; inner unit only when the hierarchy is confirmed with a
  count; a "Pack" unit only when the total count is documented. No strips inferred.
- The pharmacy can accept a published DRAP price for an eligible exact pack or enter its own
  selling price. Prices start blank. Loading the reference creates no stock, batches or sales.
- Reviewed findings (e.g. Artecxin 062802 lumefantrine 120 mg, retailer conflict flagged) are kept.

## Measurements (Linux container, 4 cores; not an old Windows PC)

First-start activation 582 ms (background); later starts 1 ms; search median 2.3 ms, worst 23.5 ms.

## Not done yet

- Online research / verification batches (see `docs/REFERENCE_RESEARCH.md` when added).
- Windows installer build and old-hardware timing.
- Reference updates between installer releases (currently: a new installer carries a new bundle).
