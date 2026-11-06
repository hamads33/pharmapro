> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](docs/IMPLEMENTATION_STATUS.md), [audit evidence](docs/DOCUMENTATION_AUDIT_REPORT.md), [decisions](docs/DECISION_REGISTER.md), and [release gate](docs/FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](docs/MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Pharmacy POS — Product Requirements Document (Confirmed Scope)

| Field | Value |
|---|---|
| Document | `PRD.md` |
| Version | **0.3 — Cashier-first UI/UX + scaffold execution baseline** |
| Date | **21 October 2026** |
| Market | Pakistan |
| Status | **Approved direction for M0 scaffold only; NOT a functional, compliance or hardware sign-off** |
| Deployment | **One pharmacy, one Windows checkout computer** |
| Research basis | Pakistan pharmacy POS market review and DRAP/FBR public sources (see §13) |

> **Decision rule:** Only the choices explicitly agreed with the project owner are described as **CONFIRMED**. Essential functional requirements inferred from the agreed POS goal are marked **MVP BASELINE**. Unknowns are **DEFERRED**; they must not be invented or silently finalized by developers or Claude Code. A *baseline* is a development scope proposal, not a claim that the business owner separately approved every workflow.

> **Current execution limit:** Build **M0 (scaffold + visual design foundation)** only. Product modules described in this PRD are the design/build target for later milestones, NOT permission to claim a working POS in M0. Do not initiate M1–M4 in the first pass.

## 0. Instructions for Claude Code — START HERE

You are joining an **empty Git repository**. Treat this document as the source of truth for the product and the first milestone. The owner wants a highly usable, modern Windows pharmacy application that *does not look or behave like a dense legacy WinForms POS*. The visual quality and cashier workflow are important acceptance criteria, not a cosmetic follow-up.

**Your immediate task is to IMPLEMENT Milestone M0 only** (see §12): create a real, runnable monorepo scaffold and a polished desktop UI shell, plus the API and read-only owner-dashboard shells. Do not stop at a plan or create screenshots without runnable application code. Do not build imaginary backend behaviors or represent future features as completed.

### 0.1 Working instructions

1. Inspect the repository first. Respect any existing instructions, packages and changes; since this is expected to be empty, only create a fresh structure if it actually is empty. Do not overwrite unrelated files.
2. Read the **confirmed decisions**, **deferred decisions**, **cashier-first UI rules**, **security boundaries**, and **M0 exit criteria** before coding. Follow them throughout.
3. Choose a maintainable TypeScript monorepo with explicit package versions and clear workspace scripts. Explain consequential choices in `docs/ARCHITECTURE.md` rather than silently improvising product scope.
4. Build **Electron + React desktop**, including a typed, narrowly exposed preload IPC boundary; initialize local SQLite and actually run at least one migration. Use a secure BrowserWindow configuration. Never expose unrestricted Node.js/filesystem/database capabilities to the renderer.
5. Build a **Fastify API** with configuration validation and a real health endpoint, and a **PostgreSQL migration foundation** (it may require a documented local DB for actual migration testing). Build a **React owner dashboard shell** with real empty/connection states, not fake production sales.
6. Make the **desktop checkout screen the visual centerpiece**. Prioritize clear scan/search focus, medicine lookup states, cart structure, payment preview and hardware/sync status. Screens without business logic must be visibly marked **Preview / Not yet implemented**, and all primary controls must either work for navigation/preview or be visibly disabled with an explanation.
7. Prefer a restrained, contemporary retail-operations style. **Do not use generic AI dashboards, excessive cards, huge whitespace, heavy gradients, decorative glass effects, randomly colored widgets, crammed WinForms tables or marketing landing-page UI.** The goal is polished, purposeful and efficient, not novelty.
8. Before calling M0 complete, run app build, types, lint and automated checks; launch the desktop and dashboard, inspect screenshots at **1366×768**, **1600×900**, and **1920×1080** where tooling permits; fix overflow, cramped regions, focus defects, empty states, contrast and layout hierarchy. If true Windows/printer testing is unavailable, label it **NOT VERIFIED** instead of pretending.
9. Preserve any repo changes you did not create. Do not push, deploy, purchase hardware, install production services, or move to M1 without explicit instruction. A local commit is optional; remote push requires permission.
10. Write/update `IMPLEMENTATION_STATUS.md` with **implemented**, **stubbed**, **tested**, **unverified**, **blocked**, and **next milestone** sections. Provide exact commands to run desktop, API and web dashboard.

### 0.2 Definition of DONE for this first request

- All three applications **actually start** in development mode, with documented commands.
- Desktop uses a coherent reusable design system; the default landing view is a polished **cashier checkout shell**, not an admin dashboard.
- Navigation and keyboard focus behave coherently with real disabled/stub states.
- SQLite database is created in the correct OS user-data location, schema migrations run, and IPC exposes only allowed typed methods.
- API `/health` returns a deterministic health response (do not report cloud DB healthy if it is disconnected).
- PostgreSQL migration files/tooling are set up and tested if a dev instance is available; otherwise make the limitation explicit.
- Owner web UI is readable and responsive with an **empty/unconnected/stale** presentation instead of fabricated sales, stock or device status.
- Automated checks pass or failures are named with cause; no misleading completion claim.

### 0.3 Expected first-pass response from Claude

At the end, report: repository tree; actual running features; screenshots reviewed and widths; test/build commands and results; what remains only a placeholder; decisions intentionally deferred; and the **exact next step**. Be concise and evidence-based. **Stop after M0.**

## 1. Product summary

Build a **single-pharmacy, single-counter, Windows desktop point-of-sale system** for Pakistan. The cashier must be able to find/scan medicine, complete a sale, save it in a local database and print a receipt **without internet connectivity**. Completed business transactions will synchronize to a secure cloud backend when connectivity is available. The owner can view synchronized business information in a web dashboard.

The application must be reliable during connectivity interruptions. Its first milestone is a **runnable scaffold and approved cashier-first visual foundation**, not completed offline sales or an elaborate multi-store SaaS platform. Live local POS workflows are built later in M1/M2. The interface should be modern, simple and fast for cashiers, distinctly more considered than old WinForms-style pharmacy billing software, without trading away readable medicine information and practical data density.

### 1.1 Confirmed decisions

| ID | Decision | Status |
|---|---|---|
| C-01 | Target **one pharmacy** | CONFIRMED |
| C-02 | **One active checkout desktop/computer** | CONFIRMED |
| C-03 | Windows **desktop application** | CONFIRMED |
| C-04 | Barcode scanner integration for checkout | CONFIRMED |
| C-05 | Thermal receipt printer integration | CONFIRMED |
| C-06 | **Offline-first** billing: usable without internet | CONFIRMED |
| C-07 | SQLite as the workstation's local operational database | CONFIRMED |
| C-08 | Secure cloud API and PostgreSQL for synchronized records | CONFIRMED |
| C-09 | Owner-accessible web admin/reporting dashboard | CONFIRMED from project plan |
| C-10 | No multi-branch, multiple counter or SaaS feature set in v1 | CONFIRMED |

### 1.2 Agreed technical direction (implementation baseline)

- **Desktop:** Electron + React + TypeScript.
- **UI:** Tailwind CSS; reusable accessible UI components.
- **Local storage:** SQLite; accessed through the Electron main process, never directly from React.
- **Cloud:** Node.js/TypeScript API (Fastify preferred) and PostgreSQL.
- **Dashboard:** React + TypeScript, authenticated, primarily read-only in v1.
- **Sync:** Background HTTPS process, durable outbox, safe retries and server-side idempotency.

These are the **selected baseline technologies** for scaffolding, not irreversible decisions about individual packages, ORM, hosting provider or deployment services.

## 2. Users and goals

### Primary users

- **Cashier:** scan/find medicine, manage cart, accept payment, finalize sale, print/reprint receipt.
- **Owner/admin:** manage local products and inventory, review transaction history and inspect synced reports remotely.
- **Stock/purchase operator:** record incoming medicine stock and suppliers; in a small pharmacy this may be the owner.

### Product outcomes

1. Checkout continues when internet/cloud are unavailable.
2. A completed sale is never lost merely because the receipt printer or cloud fails.
3. Medicine stock is traceable, including batch and expiry information where available/required.
4. Barcode and keyboard workflows are fast and predictable.
5. Online dashboard numbers reflect **last synchronized data**, with clear freshness indicators; it must not pretend offline transactions have already arrived.
6. Backups and recovery are independently possible; synchronization alone is not called a backup.

## 3. MVP BASELINE — functional requirements

The following are included as **minimal functional capabilities to make the confirmed POS useful**. Details not yet settled are isolated in §11.

### 3.1 Desktop authentication and roles

| ID | Requirement | Acceptance |
|---|---|---|
| AUTH-01 | Local login works without cloud/network access | Existing authorized user can log in offline |
| AUTH-02 | Admin and cashier permissions separated | Cashier cannot silently perform admin-only inventory edits |
| AUTH-03 | Lock/logout and activity audit | User identity recorded for sales and privileged changes |

### 3.2 Medicine/product catalog

| ID | Requirement | Acceptance |
|---|---|---|
| CAT-01 | Create/edit/disable products | Supports product name, generic name (optional), SKU, barcode(s), unit, selling price |
| CAT-02 | Local product search | Search by name, generic name, SKU or scanned/typed barcode |
| CAT-03 | Unrecognized barcode handling | Cashier can search manually; no invented product or price is created automatically |
| CAT-04 | Multiple selling units | Products can be configured as boxes/strips/tablets etc. with deterministic conversion to a base unit |
| CAT-05 | Product master history | Pricing/master-data modifications are attributable and do not rewrite historical receipts |

**MVP rule:** A medicine's box/strip/tablet quantities use integer conversion factors to a defined atomic base unit. Do not calculate quantities from floating-point approximations.

### 3.3 Inventory, purchasing and expiry

| ID | Requirement | Acceptance |
|---|---|---|
| INV-01 | Initial/opening stock entry | Owner can enter current medicine stock with source/reason |
| INV-02 | Batch-level stock support | Record batch number, expiry date, quantity, purchase cost and product |
| INV-03 | Stock from supplier purchase | Posting received stock increases appropriate batch quantity |
| INV-04 | Sale stock deduction | Finalized sale reduces the selected batch in base units exactly once |
| INV-05 | Expiry controls | Expired batches are blocked from regular checkout; upcoming expiry is visible |
| INV-06 | Stock movement history | Every addition, deduction, return or adjustment has a traceable movement and source |
| INV-07 | Low-stock and expiry views | Owner can identify products to replenish or review |
| INV-08 | Stock adjustment | Admin can correct counts with mandatory reason and audit; no silent overwrite |
| PUR-01 | Supplier records | Store contact and reference details |
| PUR-02 | Purchase entry | Record items, quantities, batch, expiry, costs and supplier invoice reference |

**MVP rule:** Default allocation should prefer the earliest *eligible* expiry (FEFO) when multiple batches exist. Any manual batch change must be attributable. Negative stock is blocked for ordinary sales.

### 3.4 Fast POS checkout

| ID | Requirement | Acceptance |
|---|---|---|
| POS-01 | Scanner-to-cart | Recognized scan resolves product, unit and eligible stock and adds to cart |
| POS-02 | Manual fallback | Product can be found and added without a working scanner |
| POS-03 | Cart operations | Increase/decrease quantity, remove line, review unit price and totals |
| POS-04 | Payment | Cash supported; cash tender and change calculated exactly |
| POS-05 | Sale finalization | Local SQLite commit succeeds before UI reports sale completed |
| POS-06 | Bill history | Search past sales and inspect stored invoice/item snapshots |
| POS-07 | Refund/return | Authorized return references original sale and records separate stock/financial movements |
| POS-08 | Invoice numbering | Stable locally-generated unique receipt/sale identifiers, including during offline operation |

**Money rule:** Store all PKR money in **integer paisa**, not floating-point currency fields. Discounts and tax calculation rules beyond basic configurable amounts are **DEFERRED** for sign-off.

### 3.5 Barcode integration

| ID | Requirement | Acceptance |
|---|---|---|
| BAR-01 | USB HID / keyboard-emulating scanner input | Barcode scanner can be used without vendor-specific SDK for supported barcode data |
| BAR-02 | Scanner and manual input coexist | Focus management does not cause barcode characters to go into unrelated forms |
| BAR-03 | Repeat scans | Repeated scan increments correct cart quantity; no dropped/merged entries |
| BAR-04 | Legacy product barcode support | EAN-13 and common 1D codes work with a test scanner and test labels |
| BAR-05 | 2D/GS1 design readiness | Keep parsing/interface boundary for GS1 DataMatrix; exact hardware/procedure subject to §11 |

**Important research finding:** DRAP published a 2D barcoding and serialization compliance notice dated 8 October 2026, concerning products manufactured/imported effective 9 October 2026. Therefore **do not choose a 1D-only scanner as the recommended new purchase**; prefer a 2D imager able to decode GS1 DataMatrix. Actual retailer workflow, scanner model and mandatory external submission remain deferred to compliance/hardware validation. See §13.

### 3.6 Thermal receipt printing

| ID | Requirement | Acceptance |
|---|---|---|
| PRT-01 | USB thermal printer integration | Print to a selected installed Windows receipt printer |
| PRT-02 | Receipt content | Pharmacy name, receipt number, local date/time, item, unit, quantity, price, subtotal, discount/adjustment if applicable, total, payment, change |
| PRT-03 | Print after commit | Printer is invoked only after local sale is durably saved |
| PRT-04 | Print failure isolation | Offline/out-of-paper/unplugged printer does not invalidate or duplicate sale |
| PRT-05 | Reprint from history | Same sale can be printed again, with recorded reprint attempt |
| PRT-06 | Printer test/settings | Select printer and run sample receipt from settings |

**Deferred:** Exact printer model, driver, 58mm vs 80mm paper width, ESC/POS direct mode vs Windows driver, auto-cutter and cash-drawer behavior. **80mm is recommended**, not yet ordered/confirmed.

### 3.7 Cloud sync and owner dashboard

| ID | Requirement | Acceptance |
|---|---|---|
| SYNC-01 | Offline outbox | Sale-related cloud event persisted in same local transaction as sale |
| SYNC-02 | Network-independent checkout | API, DNS or PostgreSQL outage never blocks ordinary local billing |
| SYNC-03 | Safe retry | Lost responses and duplicate sends produce a single business effect in cloud |
| SYNC-04 | Resume | Sync continues from durable state after app restart/reconnection |
| SYNC-05 | Sync visibility | POS shows queued event count, last success and errors without interrupting cashier |
| SYNC-06 | Device security | HTTPS, authenticated device, revocable cloud credentials |
| DASH-01 | Authenticated owner dashboard | Owner can sign in remotely |
| DASH-02 | Basic views | Synced sales totals/history, stock summary, low-stock/expiry views and sync status |
| DASH-03 | Data freshness | Dashboard explicitly displays last-sync timestamp and stale/offline warnings |
| DASH-04 | Single source of stock writes | Dashboard cannot originate sales, stock adjustments, purchases or refunds in v1 |

**Single-writer principle:** The one desktop machine is the operational author for sales, payments, purchases, returns and stock movements. Web dashboard is a **viewer**, not a competing stock-writing POS.

### 3.8 Backup and diagnostics

| ID | Requirement | Acceptance |
|---|---|---|
| OPS-01 | Consistent SQLite backup | Safe snapshot while application exists/runs; no naive uncoordinated file copy |
| OPS-02 | Restore validation | Restore process documented and exercised against a test copy |
| OPS-03 | Error/log visibility | Printer, database and sync errors diagnosable without exposing secrets |
| OPS-04 | Startup integrity | Database migrations are versioned; failed migration does not silently discard data |

## 4. Core transaction invariants — non-negotiable

1. **Atomic sale:** sale header + lines + payment + batch stock movements + local stock projection + sync outbox event + receipt print-job record are saved in **one local SQLite transaction**.
2. **No double sale from retries:** cloud receives a stable event ID and accepts repeated delivery idempotently.
3. **No silent overwrites:** stock changes are represented as recorded movements, not as blind `stock = value` sync updates.
4. **Historical integrity:** a finalized sale is not edited in place; a return/reversal creates an additional traceable event.
5. **Local success is independent of printing:** printing failure changes print-job status, not sale status.
6. **Local success is independent of internet:** cloud acknowledgment is not a prerequisite to finalize.
7. **No unaccounted negative inventory:** ordinary checkout cannot sell more than locally available eligible quantity.
8. **Money and unit accuracy:** integer paisa and integer base-unit conversions.
9. **Audit:** authorized overrides and adjustments retain user, time, reason and reference.
10. **Recovery:** crash before commit means no finalized sale; crash after commit means sale is recoverable and pending operations resume.

## 5. Cashier-first product design and UX specification

### 5.1 Experience objective and non-goals

**UX vision:** A cashier should feel they are using a modern, precise checkout workstation: confident scanning, near-zero navigation during sales, obvious transaction state, rapid correction, readable totals, and no distraction from inventory/analytics complexity. Avoid a traditional .NET/Windows Forms appearance (tiny labels, cramped modal grids, dozens of evenly weighted buttons, unclear hierarchies), but **do not sacrifice useful data density** in pursuit of a fashionable dashboard.

**Primary operating conditions:** Windows desktop with keyboard, mouse, USB HID barcode scanner, 58/80mm thermal printer, intermittent connectivity; often a 1366×768 or 1600×900 screen. Design for a cashier who may not be technical and may be serving customers in a queue. Strong daylight readability matters more than dark-mode novelty.

**Design priorities, in order:** checkout speed → transactional clarity/correctness → learnability → accessibility → visual polish → decoration. M0 establishes the visual and interaction shell; usability is validated with cashier testing later.

### 5.2 Desktop information architecture

| Screen | Primary user task | Visual treatment in M0 |
|---|---|---|
| Login / lock | Offline account access | Polished sign-in **UI shell**; actual secure offline login is M1/M2 work |
| **Checkout — default** | Scan/search, cart, inspect total, proceed to payment | **High-fidelity interactive preview** only; no completed sales |
| Sales history | Find invoice, inspect, reprint, authorized return | Usable navigation, clear unavailable/empty state |
| Products | Product search, metadata, barcodes, units, pricing | Scalable table/list layout, placeholders without fake stored records |
| Inventory | View batches, expiry, low stock | Table and filter shell; avoid fake quantities |
| Purchases | Receive inventory from suppliers | Structured entry-form shell |
| Suppliers | Find/add supplier details | Table/form shell |
| Returns | Linked refund and stock reversal | Safe action pattern; disabled until implemented |
| Reports | Daily totals and stock summaries | Honest empty state; no invented KPI values |
| Sync Center | Connection, queue, retry diagnostics | Correctly labeled *Not connected / Not configured* until operational |
| Settings | Receipt profile, users, barcode/printer, backup | Organized settings navigation; device test buttons disabled until functional |

**Owner dashboard (v1):** home KPI shells, sales history, stock snapshot, low-stock/expiry, sync status and device freshness. It is **read-only** for stock/financial data; cloud snapshots must say *last synced at* and display stale/unavailable states. M0 must not fabricate sales metrics.

### 5.3 Checkout desktop layout specification

**Information hierarchy at 1366×768:**

1. **Compact top app bar** (not a marketing header): recognizable pharmacy/app name, active cashier (when authenticated), day/date, minimal keyboard shortcut help, small connectivity and printer indicators. Never show a green *Connected* state for unconfigured hardware/cloud.
2. **Restrained navigation rail**: clear icons **with text labels** for Checkout, Sales, Products, Inventory, Purchases, Reports, Settings (secondary screens accessible without cluttering Checkout). Show active page clearly. Prefer a narrow rail / collapsible sidebar; never use an oversized corporate admin sidebar that steals checkout space.
3. **Main product area (~60–65% of available content width; adapt as needed)**: prominent **Scan barcode or search medicine** field, contextual hint, fast results region, sensible no-result/unknown barcode state. If displaying demo products during M0, explicitly label them **Preview data — not saved** and keep them separate from real persistent business storage.
4. **Persistent cart panel (~35–40% of content width)**: meaningful cart row layout (medicine, strength/variant when available, selling unit, quantity, price, line total), legible running total, and **one dominant payment/checkout action**. Include an empty cart state that tells the cashier to scan or search. The cart must not unexpectedly scroll the total/payment button out of reach.
5. **Footer/status region**: subtle app status, keyboard help access, and last sync when real. Printer and sync status must be clearly independent. Use concise plain language.

For the first visual scaffold, demonstrate **cart interaction in memory only** if needed to test hierarchy. Mark the full experience as *Checkout preview — transactions are not saved*. Never persist demo sales, change SQLite inventory or print production receipts.

**Responsive desktop behavior:** optimized for **1366×768**, **1600×900**, **1920×1080** at normal and common Windows display scaling. On narrower widths preserve a clear search/cart/payment hierarchy (allow a deliberate compact layout); do not simply shrink everything or introduce horizontal page scrolling. Check long medicine names and large PKR totals. Product list/grid may scroll independently; fixed UI areas must not overlap Windows frame controls.

### 5.4 Cashier interaction rules

| UX ID | Requirement | Visible acceptance |
|---|---|---|
| UX-01 | Scan/search is the primary control | Prominent search on checkout; one clear scan-ready state, not a hunt through forms |
| UX-02 | Keyboard-first | Enter, Esc, arrows and Tab operate predictably in search dialogs/list items; focus indicators visible |
| UX-03 | Shortcut discoverability | A small shortcut panel/tooltip describes configured mappings and avoids reserved/system keys |
| UX-04 | Focus safety | Do **not** steal focus while cashier is typing price/quantity/payment or confirming a dialog; reacquire search focus deliberately |
| UX-05 | Barcode stream handling | Do not mix scan characters into other inputs; barcode events are recognized only in the intended scanning context; 2D parser extension point exists |
| UX-06 | Search results disambiguation | Visibly distinguish brand/name, generic (when present), strength, pack unit, stock availability and appropriate warnings |
| UX-07 | Cart confidence | Clearly separate product, unit, quantity, per-unit price and line total; change total stays in view |
| UX-08 | Fast corrections | Cart quantity and remove controls have large enough targets and immediate visible response (preview only in M0) |
| UX-09 | Clear state hierarchy | Save/finalize/payment is visually dominant **only when functional**; unavailable controls are disabled with explanatory text |
| UX-10 | Non-disruptive status | Offline/sync/printer states never cover scan input or block checkout UI |
| UX-11 | Error language | Use plain messages: `Barcode not found`, `Printer not configured`, `No eligible stock`, not stack traces |
| UX-12 | Accessibility | Proper field labels, keyboard navigation, semantic buttons, visible focus, strong contrast, screen-reader descriptions for icon controls |
| UX-13 | Readable cash numbers | Right-aligned currency, tabular numerals, explicit `Rs`/`PKR`, consistent decimals, no floating-point display artifacts |
| UX-14 | Empty/async states | Meaningful empty, loading, success, warning and error states; never flash invented numbers or spinner-lock the whole app |
| UX-15 | Confirmation discipline | Avoid modal confirmations for harmless actions; irreversible financial/stock operations must require appropriate checks/authorization when implemented |

**Potential shortcuts — design proposal, NOT yet approved key map:** `F2` focus product search, `F4` payment (only when implemented), `F6` sales history, `Esc` dismiss dialog, `Enter` select search result. Allow customization later if needed. Never hijack operating-system shortcuts or fire shortcuts while typing in another text field.

### 5.5 Pharmacy-specific presentation requirements

- Show medicine **brand + strength + dosage form** where data exists; do not conflate generic ingredient with brand.
- Units must be explicit and understandable: **Box / Strip / Tablet**, etc.; do not bury conversion in a tooltip. When implementation reaches M1/M2, show purchase/sell units clearly.
- Batch choice should be the system's FEFO default. Cashier should not repeatedly choose a batch for every routine scan, but exceptions/availability warnings must be visible and safe.
- Expired stock must never be presented as ordinary available stock. Near-expiry information must be actionable for authorized users without overwhelming the checkout flow.
- No medical advice, dosage recommendations or clinical claims in checkout UX.
- When a barcode is unknown, offer **Search by name** and an authorized product-setup route; never create product or price silently.
- Show return/reprint status without changing original completed sale; M0 may demonstrate the **visual patterns**, not execute returns.

### 5.6 Visual design direction — modern operations software

**Aim:** premium but practical clinical/retail software, closer to contemporary well-designed POS tools than legacy Windows desktop forms. The design should read as a cohesive product, not a component-library demo.

- **Theme:** professional light theme initially, soft off-white/near-white surfaces, dark neutral type, *one restrained teal or deep-blue accent*, gentle separators, consistent semantic status colors. No heavy pink gradients, glassmorphism or decorative hero sections.
- **Typography:** choose one readable modern interface font available/packaged legally (e.g. Inter with correct licensing); clear scale around 13–15px for table/body text, prominent amount typography, avoid microtext. Ensure long pharmacy names and medicine labels truncate/wrap intentionally.
- **Spacing/density:** 4/8px rhythm; compact but not cramped. Use generous spacing for critical inputs/actions and denser rows for transactional tables. Avoid enormous analytics cards.
- **Elevation/shapes:** subtle borders/shadows, restrained rounding; consistent radii; no pill buttons everywhere. Buttons' importance communicates action hierarchy.
- **Contrast:** WCAG AA-oriented text and control design; color is not the only signal for expired/unavailable/offline states.
- **Icons:** one consistent icon family, never icon-only primary navigation or unlabeled action controls. Favor text labels when speed matters.
- **Components:** build reusable `AppShell`, `NavigationRail`, `TopStatusBar`, `MedicineSearch`, `SearchResultRow`, `CartPanel`, `CartLine`, `MoneyAmount`, `PrimaryAction`, `StatusIndicator`, `DataTable`, `EmptyState`, `ConfirmDialog`, `FormField`, `PageHeader`, `DeviceStatus`, `PreviewBadge` etc., without premature abstractions.
- **Microinteractions:** immediate focus/hover/selection feedback; tiny transitions only where helpful. No modal entrance spectacles, gratuitous animation or full-screen splash on every launch.
- **Desktop behavior:** crisp high-DPI rendering, correct resize/min-size, predictable Windows keyboard and mouse conventions; platform chrome must feel deliberate.

### 5.7 Design quality gate for M0

Do not mark UI completed simply because components render. Before submitting the first milestone:

1. Launch Electron desktop shell and owner web shell in development mode. **Inspect actual running UI** via browser/Playwright/Electron-compatible tooling where available. Do not rely only on static code review.
2. Inspect at 1366×768, 1600×900, and 1920×1080. Check search prominence, cart density, sticky total/action, left navigation sizing, clipped text, scroll reachability, empty states, modals and status labels. Capture screenshots if tools permit and reference their paths in status notes.
3. Perform an **interaction walkthrough** with in-memory *preview* data: search, select a result, add multiple rows, update quantity, remove row, empty cart, keyboard navigation, focus return. Preview data must be visibly marked and not inserted into operational records.
4. Inspect error/empty scenarios: no search results; unknown barcode; long names; many cart items; very large subtotal; unconfigured printer; offline cloud; API unreachable. No misleading success or connected states.
5. Ensure sensible semantics, visible focus, accessible labeling, readable contrast, no horizontal clipping and no Windows Forms-like dense unstructured form layout.
6. Revisit any UI with needless clicks to complete the simplest scan-to-cart-to-payment journey. **No functionality claim** until its underlying domain transaction is implemented and tested in M2.

### 5.8 Proposed checkout wireframe (layout guidance, not a literal design to copy)

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Pharmacy POS          Checkout                     Cashier · Sync · Printer │
├────────────┬───────────────────────────────────┬─────────────────────────────┤
│ Checkout   │ [ Scan barcode or search...    ] │ Current bill          0 items│
│ Sales      │                                   ├─────────────────────────────┤
│ Products   │ Result: medicine name / strength  │ Scan items to get started   │
│ Inventory  │ Generic · available · unit        │                             │
│ Purchases  │                                   │                             │
│ Reports    │ Fast relevant list / safe empty   │                             │
│ Settings   │                                   ├─────────────────────────────┤
│            │                                   │ Subtotal          Rs 0.00  │
│            │                                   │ Total             Rs 0.00  │
│            │                                   │ [Checkout – unavailable]    │
├────────────┴───────────────────────────────────┴─────────────────────────────┤
│ Preview only · no sales saved                         Device not configured │
└──────────────────────────────────────────────────────────────────────────────┘
```

This is an organizational starting point. Claude must **design a genuinely polished UI**, not recreate this ASCII layout verbatim or merely use the default shadcn dashboard template.

## 6. Logical data entities (not final DDL)

| Entity | Minimum purpose |
|---|---|
| `pharmacy_settings` | Business name, address/phone, receipt configuration |
| `users`, `roles`, `audit_log` | Offline access and accountability |
| `products`, `product_units`, `product_barcodes` | Catalog, package conversions and scanning |
| `suppliers`, `purchases`, `purchase_items` | Receiving/purchase history |
| `stock_batches`, `stock_movements`, `stock_balances` | Batch/expiry and traceable quantities |
| `sales`, `sale_items`, `payments` | Completed checkout with historical snapshots |
| `returns`, `return_items` | Linked corrections and refunds |
| `print_jobs` | Print/reprint attempts and failure recovery |
| `outbox_events`, `sync_state` | Durable local push queue and server cursor |
| `devices`, `processed_events`, `server_changes` | Secure cloud identity, dedupe and ordered changes |
| `backup_metadata`, `schema_migrations` | Operational restoration and version history |

**Implementation rules:** use locally generated opaque IDs (UUIDs), UTC event timestamps plus Asia/Karachi display, foreign keys and uniqueness constraints. The final schema/API shapes will be detailed in the architecture phase; do not treat these names as frozen migration SQL.

## 7. Sync contract (baseline)

```text
Cashier finalizes sale
   -> validate payment, pricing, batch availability
   -> BEGIN SQLite transaction
   -> insert sale + items + payment
   -> insert stock ledger movements and update projection
   -> insert outbox event + pending print job
   -> COMMIT
   -> UI shows finalized receipt number
   -> request printer (failure must be recoverable)
   -> background sync pushes stable event to cloud
   -> cloud deduplicates and commits business effect
   -> local device records acknowledgment
   -> web dashboard reflects the synchronized result
```

Minimum suggested API boundaries (not frozen URL contracts):

- `POST /sync/push` — idempotent batched desktop events.
- `GET /sync/changes` — ordered server deltas/cursor.
- `GET /dashboard/summary` and authorized report queries.
- `GET /device/health` or equivalent connected-device heartbeat.

**Cloud failure:** leave events pending and retry, do not delete. A permanently invalid event is preserved and surfaced for diagnostic resolution. **Cloud data should not be used to overwrite live local stock quantities.**

## 8. Security and non-functional acceptance targets

| Requirement | Acceptance intent |
|---|---|
| Offline local operation | Normal checkout remains usable with Wi-Fi disabled |
| Local DB reliability | Explicit transaction boundaries; SQLite foreign keys and safe write configuration |
| Desktop process isolation | Renderer has no direct database or arbitrary Node/OS access; narrow typed IPC |
| Secrets | Credentials stored securely; no DB password embedded in React bundle |
| Authentication | Local user credentials hashed; cloud API separately authenticates device and web users |
| Transport | HTTPS for cloud communications |
| Backup | Restore succeeds using documented verified backup procedure |
| Search speed | Practical responsiveness for a real medicine catalog, validated on deployment hardware |
| Scanner reliability | Multiple sequential scans never merge or silently disappear |
| Printer resilience | No duplicate business records when print attempts fail/retry |
| Audit | Stock/return/price privileged changes traceable |
| Reporting | Synced totals reconcilable against the desktop event stream |
| Update safety | No forced reboot/relaunch while cashier is finalizing a sale |

**Performance numbers are not yet confirmed** because deployment PC, realistic catalog size and hardware are unknown. Performance baselines must be measured in a later phase.

## 9. Acceptance scenarios for initial MVP

| Scenario | Pass condition |
|---|---|
| A-01 No internet | Cashier scans, completes and stores sale, prints receipt; outbox shows pending |
| A-02 Reconnect | Pending sale appears once in cloud and dashboard, with correct totals |
| A-03 Lost API response | Retried same event does not produce duplicate sale/payment/stock change |
| A-04 Printer unplugged | Sale saved; failed print retained; reprint later does not create sale |
| A-05 Unknown barcode | No incorrect product is silently substituted; manual search still works |
| A-06 Two batches | Eligible earlier-expiring batch selected; expired batch not selected |
| A-07 Mixed pack units | Box/strip/tablet sales deduct exact expected base-unit count |
| A-08 Insufficient stock | Sale is prevented without a complete finalized transaction |
| A-09 App crash after commit | On restart sale, print status and pending sync are recoverable |
| A-10 Cash refund | Return references original sale and adjusts stock/payments exactly once |
| A-11 Web while desktop offline | Owner sees stale timestamp rather than fabricated live results |
| A-12 Backup restore | Restored test workstation has consistent sale and batch totals |

## 10. Out of scope for v1

- Second POS terminal, LAN multi-counter coordination, multi-branch, reseller or SaaS management.
- Customer online shopping, delivery, mobile POS app, e-commerce or loyalty program.
- Payroll, HR, advanced full accounting/general ledger.
- Automated clinical decision-making, diagnosis or medicine recommendations.
- Direct remote web creation/editing of financial or stock movements.
- FBR live submission, DRAP live Track & Trace submission, or certification **until applicability and interface/onboarding are settled**.
- Integration with a card terminal, bank, wallet provider, cash drawer or customer display until hardware/business decisions are made.

## 11. DEFERRED decisions — no guessing

The scaffold may define *interfaces* or placeholders for these, but no fake business rule, fabricated API or hard-coded regulatory requirement should be introduced.

| ID | Unconfirmed item | Resolution needed before |
|---|---|---|
| D-01 | Pharmacy jurisdiction: Punjab/Sindh/KP/Balochistan/ICT/GB/etc.; pharmacy vs medical-store licence | Finalizing compliance-related sales and record rules |
| D-02 | Tax registration and whether FBR POS or digital invoicing integration applies | Production billing/compliance sign-off |
| D-03 | DRAP retailer-side registration/Track & Trace process and external API access | Actual DRAP integration |
| D-04 | Scanner make/model, data mode, and exact GS1 payload handling | Hardware adapter production certification |
| D-05 | Printer make/model, 58mm vs 80mm, Windows driver/ESC-POS, cutter | Receipt hardware acceptance |
| D-06 | Product database availability and starting stock import format | Data migration |
| D-07 | Exact product catalog size and workstation specifications | Performance acceptance |
| D-08 | Cash-only vs manual card/wallet/bank methods, split payment and credit/udhar | Final payment UX |
| D-09 | Prescription capture, controlled-medicine schedules, qualified-person approval and retention | Compliance-enabled workflow |
| D-10 | Discount limits, tax calculation, pricing policy, returns acceptance rules | Sales-policy sign-off |
| D-11 | Supplier account/payables ledger depth, opening balances | Advanced purchasing/accounts |
| D-12 | Cloud host, region, SLA, retention and backup destination | Cloud deployment |
| D-13 | English/Urdu UI and bilingual receipt requirement | Localization |
| D-14 | Final installer signing/automatic update distribution plan | Release packaging |
| D-15 | Target dashboard availability and permissible remotely edited settings | Remote admin extension |

**Important distinction:** DRAP's public announcement is verified as a **national regulatory development**; that does *not* by itself settle every retailer integration duty or prove which APIs this specific pharmacy must use. Likewise, FBR rules exist, but this individual pharmacy's obligations require its tax classification.

## 12. Delivery phases and FIRST BUILD boundary

| Milestone | Deliverable | Exit criterion |
|---|---|---|
| **M0 — Scaffold + polished design foundation (BUILD NOW)** | Runnable monorepo, secure Electron + React UI with high-fidelity cashier-first preview, typed IPC, SQLite migrations, Fastify API, PostgreSQL migration foundation, owner web shell, shared contracts, tests/docs | Apps boot; checkout shell is visibly polished and keyboard-usable; local DB migration succeeds; API health works; honesty of preview/unconfigured states verified; build/type/lint/test smoke checks recorded |
| M1 — Local catalog/stock | Products, units, barcodes, opening stock, purchases, suppliers, batches, adjustments | Sample inventory entered and reconciled locally |
| M2 — Offline sales/hardware | Scan/search actual catalog, cart, atomic checkout, cash payment, thermal printer, reprints and returns | Acceptance A-01/A-04/A-06–A-10 pass on actual Windows hardware where applicable |
| M3 — Sync/cloud | Durable outbox, secure device authentication, deduplication, cloud projection, dashboard data reads | A-02/A-03/A-11 pass |
| M4 — Hardening/pilot | Backup/restore, security QA, Windows installer, real hardware verification, compliance review | Acceptance suite and all applicable legal/hardware go-live checks pass |

### M0 repo structure (suggested; adjust only with a documented technical reason)

```text
/
├─ PRD.md                         # This document, at repo root
├─ README.md                      # Installation and exact run commands
├─ IMPLEMENTATION_STATUS.md       # What is implemented vs placeholder
├─ package.json                   # Workspace commands
├─ pnpm-workspace.yaml            # If pnpm is chosen
├─ apps/
│  ├─ desktop/
│  │  ├─ electron/                # Main + preload + safe IPC
│  │  └─ src/                     # React desktop renderer
│  ├─ api/                         # Fastify, config, /health
│  └─ admin-web/                   # Owner dashboard shell
├─ packages/
│  ├─ contracts/                   # Shared types & validators
│  ├─ domain/                      # Pure value types/utilities
│  └─ ui/                          # Optional shared UI only where useful
├─ database/
│  ├─ sqlite/migrations/
│  └─ postgres/migrations/
├─ docs/
│  ├─ ARCHITECTURE.md
│  ├─ DECISIONS_PENDING.md
│  └─ UX_REVIEW.md                  # Design validation evidence
└─ tests/                          # Smoke/architecture tests as appropriate
```

### M0 implementation checklist

- [ ] Detect empty vs non-empty repository and proceed without destroying previous work.
- [ ] Set up clean TypeScript workspace, sensible package scripts, shared lint/format/typecheck/testing configuration, and documented prerequisites.
- [ ] Electron main process owns SQLite and privileged functionality; renderer uses `contextIsolation`, sandboxing as supported, no Node integration, and narrow typed IPC methods.
- [ ] SQLite path under user-data folder; enable foreign keys; establish migrations; test DB initialization, migration repeatability and failure handling.
- [ ] Minimal domain type examples (money in integer paisa, base-unit quantity conversion) with real unit tests; no full sales workflow yet.
- [ ] Build desktop shell and every planned navigation entry. Major unfinished pages display their purpose and the **Not yet implemented** state; no fabricated inventory or financial reports.
- [ ] Deliver beautiful, clearly marked **cashier preview** with working *in-memory UI interactions* and manual search example data restricted to preview mode. Focus and empty-cart UX must be demonstrable. Transaction finalization, actual printer integration, and persistent inventory remain disabled.
- [ ] Define typed interfaces/boundaries for future barcode scanning and thermal print service, but do not report hardware working without a real integration test.
- [ ] API boots, validates env, responds to `/health` without inaccurate DB/cloud status. Avoid hard-coding production secrets.
- [ ] PostgreSQL migrations/tooling bootstrapped, without inventing unneeded production tables or pretending server synchronization is implemented.
- [ ] Owner dashboard boots with professional readable shell and honest disconnected/empty states. No arbitrary data edits.
- [ ] Include at least one automated UI/smoke interaction test, plus domain/DB/IPC tests appropriate to scaffold. Run lint, build, typecheck, and tests.
- [ ] Inspect screenshots at target resolutions and write findings/actions in `docs/UX_REVIEW.md`. Label any untested behavior explicitly.
- [ ] Document exact commands to run all applications, current limitations, test results, and all important deferred decisions. **STOP after M0.**

### Explicit M0 exclusions

M0 does **not** deliver: production medicine catalog, batch inventory, real cash sale finalization, real barcode hardware certification, real Windows printer output, queued cloud events, live PostgreSQL reporting, user-account production security, cloud deployment, automatic updates, FBR/DRAP submission, or POS go-live readiness. Future-feature screens may be designed but must not claim operational completion.

### Review process

On completion, the owner first reviews the desktop cashier experience and owner web shell. Only after **M0 design + runnable scaffold approval** should Claude proceed to M1. This prevents a visually poor navigation foundation from spreading into dozens of screens.

## 13. Research evidence and source links

The earlier market review (basis of v0.2; vendor pages listed below) identified capabilities advertised by Pakistani pharmacy POS products: barcode checkout, batch/expiry tracking, generic/brand search, pack/strip billing, inventory, purchase records, offline operation and receipt printing. This informs the **MVP BASELINE**, but individual vendor marketing claims are not treated as a formal product certification or as proof of this project's compliance.

- **Mint POS pharmacy page** (offline, barcode, strip billing, batch/expiry, printing): https://www.mintpos.pk/pos-for/pharmacy
- **CloudPOS pharmacy page** (pharmacy functionality and plans; from the initial research): https://cloudpos.pk/pharmacy-management-software
- **Moneypex POS pricing** (local market commercial models; from initial research): https://moneypex.com/pk/pos/pricing-plan
- **JPharmaPlus** (pharmacy/thermal print/batch features; from initial research): https://jantrah.com/pharmacy-management-software
- **DRAP 8 October 2026 notice page**, referencing 2D serialization effective 9 October: https://www.dra.gov.pk/news_updates/regulatory_updates/general/compliance-of-2d-barcoding-and-serialization-track-trace-system-for-all-manufactured-and-imported-pharmaceutical-products-w-e-f-9th-october-2026/
- **DRAP Track & Trace technical guideline** (for later full hardware/compliance review): https://www.dra.gov.pk/wp-content/uploads/2026/06/Guideline-TT_v2.2.pdf
- **FBR POS legal provisions**: https://www.fbr.gov.pk/pos-legal-provisions/163085/163086
- **FBR digital invoicing legal provisions**: https://www.fbr.gov.pk/di-legal-provisions/173967/173968

The exact vendor prices, third-party device pricing and technical/legal implementation obligations are **not frozen in this PRD**. They require confirmation when procurement, compliance and deployment decisions are made.

---

### Summary of what is ready now

**Ready for Claude Code M0 scaffold:** one Windows POS app, local SQLite, secure cloud API/PostgreSQL, read-only owner dashboard, barcode/thermal printer abstractions, a focused pharmacy checkout UX and well-defined offline integrity boundaries.

**Not decided yet:** specific scanner/printer, province/licence/tax compliance, FBR/DRAP live integrations, exact payments/return policy, catalog migration, hosting and release hardware/performance numbers.

**Change control:** Keep `CONFIRMED`, `MVP BASELINE` and `DEFERRED` visibly separate in subsequent specs and implementation checklists. Do not silently move deferred items into mandatory scope.
