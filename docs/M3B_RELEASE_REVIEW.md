> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M3B release review: owner web dashboard

Date: 2026-10-21. Environment: Linux container with real PostgreSQL 16, Chromium (Playwright). **No Windows PC, no hosted cloud, no real network or TLS.**

**Scope:** a read-only owner dashboard over the records the checkout PC synchronizes (M3A), with its own sign-in. Nothing in the desktop's sales, stock, returns or sync code was changed. Work stops after M3B: no M4, no deployment, no production migrations.

## 1. Verdict

| Area                                                                | Result               | Evidence                                                                                                                                                |
| ------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner sign-in, sessions, CSRF, lockout, recovery, MFA readiness     | **PASS** in software | `apps/api/src/owner/owner.test.ts` (6 auth tests), dashboard E2E, App unit tests                                                                        |
| Read-only guarantee (no stock or financial writes from the web)     | **PASS**             | Fingerprint (counts and sums of sales, stock balances, movements, sync events, returns) unchanged after calling every report; architecture test DASH-04 |
| Figures equal the source records                                    | **PASS**             | Fixture reconciliation (§4) and real desktop SQLite → HTTP sync → owner reports (§4)                                                                    |
| Stock: on hand vs sellable vs expired vs returned (held), valuation | **PASS**             | `owner.test.ts` inventory tests; E2E                                                                                                                    |
| Stale / inconsistent / offline data shown honestly                  | **PASS**             | Stale and corrupted-projection tests (API + E2E banner on every page)                                                                                   |
| Performance on a large history                                      | **PASS**             | §5: every report p95 ≤ 214 ms on 54,094 sales                                                                                                           |
| Layout at 390×844, 820×1180, 1366×768, 1920×1080                    | **PASS**             | E2E: no horizontal scroll on 8 screens × 4 sizes; 39 screenshots                                                                                        |
| M0–M3A regression                                                   | **PASS**             | §3                                                                                                                                                      |
| Go-live                                                             | **BLOCKED**          | Hosting/TLS/domain (Q-49, Q-59), data approval (Q-50), backups (Q-57); §7                                                                               |

## 2. What was built (coverage of the request)

**Inspected first.** Every figure maps to an existing `store_*` projection column from M3A (`0002_sync.sql`). No fields were added to the desktop or to the sync spec. Historical M1/M2 records reach the cloud through the M3A initial snapshot, so they appear like any other record (tested).

| Requested                                                                                             | Delivered                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Separate owner auth; HTTP-only cookies; CSRF; brute-force protection; authorization on every endpoint | `owner_accounts` (separate from desktop users, whose hashes are never synced); scrypt; `HttpOnly; SameSite=Strict; Secure` cookie, only its hash stored; 8 h idle / 7 d absolute; HMAC CSRF token + `x-requested-with` + Origin check; 5 failures → 15 min lock, 10 attempts / IP / 15 min; `requireOwner` on every report route |
| Recovery and MFA readiness, no insecure shortcuts                                                     | Operator-issued one-time links (hashed, 30 min, single use, end all sessions on use); change password ends other sessions; MFA columns exist and an MFA-enabled account is refused rather than bypassed                                                                                                                          |
| No PostgreSQL credentials in the browser; no remote stock or money writes                             | The browser only calls the owner API. Owner POSTs exist only under `/owner/v1/auth/*`; enforced by test                                                                                                                                                                                                                          |
| Overview                                                                                              | Gross sales, completed sales, refunds (cash vs no-refund counts), net sales, cash in/out/net, daily chart, sellable stock value, expired and disabled value, unvalued batches, products in stock, low/out of stock, expiring ≤ 90 days, expired batches with stock, returned stock held, data health                             |
| Sales reports                                                                                         | History with receipt search, date filter, pagination, detail drawer (lines, batches, payment, change, returns against the sale with original receipt references); day/week/month totals; gross vs refunds vs net; top medicines by revenue and by quantity in base units                                                         |
| Cashier performance only if approved                                                                  | Endpoint returns 403 unless `OWNER_CASHIER_REPORTS=1`; page explains why (Q-50, Q-62)                                                                                                                                                                                                                                            |
| Inventory                                                                                             | Catalog search and filters (in stock, low, out, expired only, disabled); on hand / sellable / not sellable / returned (held); batches; expiring, expired, all batches; movements with type filter; product drawer with batches and recent movements; valuation per product                                                       |
| Purchases and suppliers                                                                               | Invoice list with totals, purchase drawer with lines/batches/costs; suppliers with purchase counts and totals                                                                                                                                                                                                                    |
| Returns (read-only, cash-refund vs no-refund distinct)                                                | Returns list and drawer (kind, original receipt, lines, conditions, stock action, refund); returned stock held and its decisions                                                                                                                                                                                                 |
| Sync visibility                                                                                       | Last data received, latest change stored, initial upload state, last comparison with the PC, device paired/revoked and last contact (labelled "a past contact does not mean the computer is online now"), live checks and integrity counts; banner on every page                                                                 |
| No tax, discount, credit or payment-provider reports                                                  | None built                                                                                                                                                                                                                                                                                                                       |

## 3. Tests run (final, this branch)

| Command                                                                         | Result                                                                                                                        |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck`                              | Pass, Pass (0 problems), Pass                                                                                                 |
| `TEST_DATABASE_URL=… pnpm test`                                                 | domain 58, contracts 11, dashboard 3, API 41 (+1 opt-in benchmark skipped), desktop 188 (+2 opt-in), architecture 9: 310 pass |
| `pnpm build`                                                                    | Pass                                                                                                                          |
| Desktop E2E (`xvfb-run -a`, with `TEST_DATABASE_URL`)                           | **43 passed**, 18 opt-in skipped (unchanged from M3A)                                                                         |
| Dashboard E2E (`apps/admin-web`, real API on :4000 + fresh PostgreSQL database) | **10 passed** (8 real-API, 2 mocked offline/signed-out); 8 consecutive clean runs after the fix below                         |
| `PERF=1` owner-report benchmark                                                 | Pass (§5)                                                                                                                     |

Requested M3B tests and where they are:

| Requested                         | Where                                                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth and unauthorized access      | every report route refuses without a session; cookie flags; wrong password/lockout/no account enumeration; CSRF + Origin; tokens; MFA refusal |
| Read-only guarantees              | counts and sums of sales, stock balances, movements, sync events and returns unchanged after calling every report; DASH-04 static rule        |
| Gross/net reconciliation, refunds | fixture totals; desktop → cloud test                                                                                                          |
| Batch stock, expired, quarantined | batch stock = movements; expired and returned never sellable                                                                                  |
| Valuation                         | weighted cost per batch vs fixture; cost-less receipts counted as unvalued                                                                    |
| Historical data                   | fixture includes records that predate pairing (snapshot path); desktop history uploaded on pairing                                            |
| Stale sync, corrupted projections | stale after 30 min; a payment altered in PostgreSQL makes every response "inconsistent" with the reason                                       |
| Pagination and filtering          | sales paging and search, products/batches/movements filters                                                                                   |
| Invalid ranges, timezone boundary | bad dates, reversed and oversized ranges, oversized pages; a sale at 19:30 UTC counts on the next Karachi day                                 |
| Large data                        | §5                                                                                                                                            |
| Layouts                           | E2E at 4 sizes, keyboard opening of table rows, drawers close with Escape                                                                     |

## 4. Reconciliation results

1. **Generated history through the real ingestion path** (`owner/fixture.ts`): 120 products × 120 days × 18 sales/day, with refunds, inventory-only returns, quarantine decisions, purchases, opening stock with and without cost, adjustments, expired and disabled products. Overview, series (day = week = month sums), top medicines, stock per batch and valuation equal the independently computed expectations to the paisa and base unit.
2. **Real desktop → cloud** (`cloud-sync.review.test.ts`, "M3B: owner dashboard figures …"): the real desktop services create a history in a file SQLite database, the real sync engine uploads it over HTTP, and the owner report figures equal SQLite: sales count and gross, payments, refunds, refund vs inventory-only counts, net cash, and on-hand per product (on hand = sellable + expired).
3. **Corruption:** altering one cloud payment makes the API report `inconsistent` with "Sale AB12-000002: payments do not equal the total", shown in a red banner on every page.

## 5. Performance (opt-in `PERF=1`)

History: 3,000 products, 365 days × 150 sales/day → 54,094 sales, 75,119 sale lines, 80,189 movements, 4,350 batches, 7,664 returns (ingested through the real sync path in 157 s). Ten timed runs after one warm-up, same machine as PostgreSQL:

| Report                        |       p50 ms |       p95 ms |
| ----------------------------- | -----------: | -----------: |
| overview, 30 days             |           58 |           82 |
| overview, 12 months           |          122 |          163 |
| series daily, 12 months       |           42 |           64 |
| series monthly, 12 months     |           43 |           61 |
| sales page 1, 12 months       |           12 |           18 |
| sales last page, 12 months    |          135 |          181 |
| sales receipt search          |           60 |           68 |
| sale detail                   |            2 |            5 |
| top medicines, 12 months      |          184 |          214 |
| products (all / low / search) | 30 / 14 / 21 | 33 / 17 / 26 |
| product detail                |           13 |           18 |
| batches expiring              |            8 |            9 |
| movements, 30 days            |           26 |           39 |
| purchases, 12 months          |          0.6 |          0.8 |
| returns, 12 months            |           23 |           24 |
| returned stock held           |           29 |           34 |
| sync overview                 |            1 |            4 |

All aggregation runs in PostgreSQL; every list is paginated (≤ 100 rows); ranges are capped. Indexes added in `0003_owner_dashboard.sql`: sales by business date and receipt number, returns by business date, movements by time, batches by expiry, purchases by posting time, products by lower-case name. The purchases figure is small because the generated history has few purchase invoices. Deep pages of sales use OFFSET, so the last page (≈ 2,160 pages back) is the slowest list call. Keyset paging is a later option if histories grow by an order of magnitude.

## 6. Screens and UX review

Screenshots: `docs/screenshots/m3b-dashboard/` (8 screens + sale detail at 390×844, 820×1180, 1366×768 and 1920×1080, plus sign-in, stale and inconsistent at 1366×768).

- Same tokens, font and teal accent as the desktop. The sidebar collapses to a menu below 1024 px. Tables scroll inside their card on phones, never the page.
- Money is PKR with paisa (`Rs 40,011.00`), compact on chart axes only. Dates and times are Pakistan time, and "business day" is shown on receipts.
- States: "Loading…" and skeletons, never zeros; empty states say what is missing; offline says the cloud cannot be reached and that billing is not affected; stale is amber; inconsistent is red with the reasons; signed out shows only sign-in.
- Accessibility: the skip link, labelled navigation, tabs and radios with roles, table captions, rows reachable with Tab and opened with Enter or Space, `<dialog>` drawers closed with Escape, an sr-only data table for every chart, focus rings, and status that never relies on colour alone.
- Test flake fixed: about 1 run in 5 failed with `Cannot read properties of null (reading 'address')` when the test restarted the API on port 4000. Listening on `localhost` makes Fastify add an IPv6 secondary server whose address could be null during the restart. The test now binds 127.0.0.1 only. This is a test-harness issue; the product code is unaffected.
- Fixed during review: Enter on a row also pressed the drawer's Close button (the row now prevents the default action). The chart's hidden data table and a fixed-width first render caused horizontal scroll on phones. Long tab rows could widen the page. A chart rendered after a viewport change kept its fallback width.
- Not tested: real users, screen-reader software, Safari/iOS, slow networks.

## 7. Deployment and security blockers (go-live)

1. **Hosting, TLS and domain** (Q-49, Q-59): the dashboard and API must share one registrable domain because the cookie is `SameSite=Strict`. `OWNER_SESSION_SECRET` and Secure cookies are enforced in production.
2. **Data approval** (Q-50) and **cloud backups** (Q-57) from M3A still apply.
3. **Recovery is operator-only** (Q-60). There is no e-mail delivery, and the operator's shell access is part of the trust boundary.
4. **No two-step verification** (Q-61). Recommended before the dashboard is exposed on the internet.
5. Sign-in rate limits are per API process (in memory). Account lockout is in PostgreSQL, so it holds across processes. Behind a load balancer, add a shared limiter.
6. `TRUST_PROXY=1` is needed behind a reverse proxy for per-address limits (as in M3A).
7. Not verified: real TLS, real browsers other than Chromium, behaviour behind a proxy or CDN.

## 8. Not implemented (by instruction or pending a decision)

- Remote editing of stock, prices, sales or returns: none, by design.
- Tax, discount, credit, card/wallet, and payment-provider reports: none (those features do not exist).
- Cashier performance: off until Q-50/Q-62.
- TOTP two-step verification, e-mail recovery, and several owner accounts or roles: not built (Q-60, Q-61).
- CSV/PDF export, profit/margin reports, supplier balances, and a live "PC online" indicator: not built. The cloud cannot observe the PC's unsent changes or whether it is switched on; it shows only the last contact.
- Valuation by FIFO or last cost: not built (Q-63).
- M4 (backups, installer, deployment): not started.
