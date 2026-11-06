> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Performance: DRAP import and checkout (Phase 3, checkpoint 1)

Profiled before changing anything, with the same dataset and machine (Linux CI container, file-backed SQLite with production settings WAL + synchronous=FULL). The Windows runner was not re-measured locally; the next Windows CI run shows the effect there.

## What the profile showed

1. **Statements were prepared on every call.** `one/all/run` called `db.prepare(sql)` each time. Preparing an INSERT also compiles the table's sync triggers. This was about half the CPU time per product.
2. **Missing foreign-key indexes.** Inserting a product makes SQLite look for child rows that reference it. `product_units(product_id)` and `product_price_history(product_id)` had no usable index (only partial ones), so **each insert scanned the whole child table**, and imports got slower as the catalogue grew. `product_barcodes(unit_id, product_id)` had the same gap.
3. **Not the cause:** disk commits (about 1.4 s of 28 s), page-cache size (±10%, noise), JSON parsing (0.4 s) and validation.

## Changes

- `db/query.ts`: a per-connection prepared-statement cache (least recently used, at most 500 statements). SQLite re-prepares a cached statement by itself after a schema change.
- Migration `0016_foreign_key_indexes.sql`: three plain indexes, additive, no data change.
- Crash-test harness: kill points now count statement executions instead of prepares, so they still fire with cached statements. All 13 crash tests pass.

Correctness is unchanged: the same 20,855 products are imported and the same 816 rows are skipped as duplicates, before and after.

## Benchmarks (same data, same machine)

| Measurement                                      | Before                  | After                                  |
| ------------------------------------------------ | ----------------------- | -------------------------------------- |
| Full DRAP import, 21,671 rows (`IMPORT_BENCH=1`) | **46.7 s** (447 rows/s) | **11.0 s** (1,888 rows/s), 4.2× faster |
| Product save, CPU per row (`IMPORT_SPLIT=1`)     | 1.32 ms                 | 0.24 ms                                |
| Process memory at the end of import              | 335 MB                  | 225 MB                                 |
| Complete sale, 5 lines: p50 / p95 / max          | 6.5 / 20.2 / 230 ms     | 4.2 / 17.9 / 27 ms                     |
| Checkout name search: p50 / p95 / max            | 5.0 / 13.5 / 44 ms      | 4.5 / 6.9 / 11.7 ms                    |
| Save product: p50 / p95                          | 2.5 / 4.7 ms            | 1.2 / 2.2 ms                           |
| Post purchase, 50 lines: p50 / p95               | 46.8 / 124 ms           | 26.6 / 45 ms                           |

The checkout rows come from `PERF=1 PERF_PRODUCTS=3000`. The statement cache alone accounts for that difference, since the indexes were present in both runs.

## Still open

- **Re-measure on Windows** (CI runner, and a real old PC with an HDD). Expect a large gain there too, because the scans and prepares were the cost; this is not yet measured.
- The import still runs on the main process in 50 ms slices. A worker thread would remove even that, but is not needed at current speeds.
- No measurements yet of memory and CPU at idle on old hardware. They belong in the Windows acceptance run (WINDOWS_ACCEPTANCE_CHECKLIST.md).
