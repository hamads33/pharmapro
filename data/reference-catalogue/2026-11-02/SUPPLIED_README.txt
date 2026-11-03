Pakistan medicine catalogue — full joined CSV

Data researched through 2 November 2026; CSV exported 3 November 2026.
22,297 rows; 17,468 medicine variants; 21,709 pack variants.
One row per exact pack and historical price observation. Repeated medicine names
are expected; do not discard them as duplicates.

UTF-8 with BOM, CSV header, standard quoted fields. Unknown is the exact literal
\N, never zero. Registration numbers and stable IDs are text.
All monetary amounts are integer paisa (100 paisa = PKR 1).
Nested ingredients, per-field evidence, source records, review issues, verification
checks and proposed enrichments are JSON strings inside CSV cells.

All existing medicine, pack and price records are included. Linked seller/supplier
information is repeated with its price record. DRAP prices have no seller assigned.
Unmatched seller listings have not been promoted into medicines or price records.
The previous source/review packages retain those unmatched research candidates and
standalone distributor contacts.

Batch 02 findings are included by stable ID. A corroborated field does not certify
all fields on a medicine. Proposed enrichments remain in a separate JSON column
and have not silently overwritten the baseline facts. The stored Artecxin formula
retains lumefantrine 120 mg; the conflicting retailer quantity is flagged.

No inventory, purchases, batches, expiry dates or sales are generated. No buying
prices were established: documented_buying_price_paisa remains null. Prices and
verification dates are historical observations, not a fresh live-price check.
