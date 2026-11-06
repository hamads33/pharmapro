> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# M6 deployment: Option A (main counter PC as branch server), plus the proposed M6B design

**Approved topology (owner, 31 Oct 2026).** The main checkout PC runs the cashier app **and** the branch's authoritative transaction engine. Other checkout PCs are authenticated LAN clients.

**Status.** M6B is **implemented and tested on Linux** as described in [M6B_REPORT.md](M6B_REPORT.md) (engine inside the main PC's app; Windows service still optional). Nothing in it beyond M6B is implemented. Nothing is deployed, no port is opened, and licensing stays advisory.

## Single-counter pharmacies (no change)

- **Nothing to configure.** A pharmacy with one PC does no LAN setup. Its one counter is the branch's main counter, and the app works exactly as in M5.
- **No listening port.** The M6B LAN server is **off** until an administrator adds a second counter and starts pairing.

## Roles of the machines

| Machine                          | Runs                                                                                   | Holds a ledger?                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Main PC (`kind = main`)          | Cashier UI and the branch engine (the existing services) and, from M6B, the LAN server | **Yes**: the only one for the branch                                                  |
| Client counter (`kind = client`) | Cashier UI and an engine client                                                        | **No**: no stock, sales or receipt sequence; at most a display cache of the catalogue |
| Cloud                            | Asynchronous sync and reports                                                          | Projections only, never authoritative for local checkout                              |

## Proposed M6B design

### Engine boundary (keeps Option B possible)

- **A request API.** Introduce `BranchEngine`: a transport-neutral request API (`completeSale`, `completeReturn`, `postPurchase`, `getTransactionStatus`, `lookupProducts`, shift calls) over the **existing** services. There is no second sale implementation.
- **Two transports, one engine.**
  - The **main PC's own UI** calls it in-process (today's IPC).
  - **Client counters** call it over the LAN transport.
- **Every request carries:**
  - `requestId` (idempotency; the sale or return id where one exists);
  - `counterId`;
  - the cashier session token;
  - `shiftId`.
- **Responses** are `committed` (with the stored document), `refused` (a business reason, nothing written) or a transport error.

### Transport security

- **TLS 1.3 over TCP** on one configurable port (proposed default 47820). The main PC has a self-generated key pair, and the certificate is **pinned** at pairing; there is no public CA and no trust in the LAN.
- **Each client has its own Ed25519 device key**, the same kind as M5 device identity. Every request is signed over (requestId, counterId, timestamp, body hash).
- **Replays are refused.** The window is ±2 min plus seen-request ids.
- **Cashier sessions.** Sessions are issued by the engine after sign-in at that counter. They expire after idle or absolute time limits and are bound to the counter.
- **Revocation** (`counters.status = revoked`, already final in M6A) takes effect on the next request.

### Pairing

1. A branch manager or administrator adds a counter on the main PC. This exists in M6A as a `pending` counter.
2. The main PC shows a one-time code (8 digits, valid 10 minutes) and its certificate fingerprint.
3. On the new PC, the installer chooses "Join a branch": it enters the main PC's address, or finds it by optional mDNS discovery, then enters the code.
4. The client sends its public key, signed with the code (a PAKE-style exchange so the code is never sent in clear). The main PC records the key, marks the counter `active`, and the client pins the main PC's certificate.
5. Every pairing and revocation is audited.

### Uncertain outcomes (the cashier is never told "failed" for a sale that may have committed)

- **After the request is sent,** a network error moves the bill to **"Checking…"**. The client retries `getTransactionStatus(saleId)` until it gets a definite answer: committed (print and finish) or not found (safe to retry with the **same** id).
- **The bill cannot be edited** while the outcome is unknown, and its sale id is never reused for different content (the engine already rejects a `payload_hash` mismatch).
- **If the main PC is down,** the bill stays parked as "Outcome unknown". It is resolved on reconnection, and a manager can see every unresolved bill.

### Main PC or LAN unavailable

- **Clients fail closed.** They refuse new sales, returns and purchases with a clear banner such as "Main counter not reachable — sales paused on this counter".
- **What still works:** price lookup from cache (marked as possibly stale), and printing a copy of the last receipt.
- **No local fallback database is ever created.** The pharmacy keeps selling on the main PC, which needs no LAN.

### Shifts, drafts, receipts

- **New tables** (migration 0011, additive):
  - `cashier_shifts` (counter, cashier, opened, closed, opening float, counted cash, variance, approved by);
  - `counter_id` and `shift_id` attribution for new sales, returns and refunds, through side tables or nullable columns, so history keeps meaning "main counter".
- **Drafts** are re-keyed to (counter, cashier). Existing drafts move to the main counter.
- **Receipt numbers.** The sequence stays one per branch, so numbers are unique across the branch with no gaps per counter. The printed receipt shows the counter number. A per-counter format would be a change to approve (Q-84).

### Windows lifecycle

- **Phase 1** (M6B): the engine runs inside the main PC's app. The app must stay open (auto-start at sign-in, tray icon, and "close → minimise" while clients are paired).
- **Phase 2** (optional, Option B-ready): the same engine is packaged as a Windows service, so it runs before anyone signs in.
- **Firewall.** The installer adds an inbound rule for the engine port, restricted to the **Private** network profile and the local subnet, only when LAN mode is enabled. The rule is removed when LAN mode is disabled.
- **Health.** Clients show live connection status: round-trip time, the main PC's name, and the last successful request.

### Power, backups, replacement (no split-brain)

- **UPS on the main PC and the switch or router.** At least 10 minutes, with Windows set to shut down cleanly on low battery. Committed sales are durable (WAL + `synchronous=FULL`).
- **Backups stay on the main PC.** These are the existing daily snapshot, encrypted portable copies (Q-72) and the cloud. Client counters have nothing to back up.
- **Replacing the main PC** is a supervised procedure:
  1. Restore the latest backup on the new PC.
  2. The cloud and engine check the branch identity and the high-water mark; the restore is refused if it is behind the cloud's accepted history without explicit reconciliation (M6E).
  3. Mark the old main counter revoked and the new one main.
  4. Re-pair the clients.
- **There is never automatic promotion of a client to main.**

## Windows LAN acceptance scenarios (to run on two or more physical PCs; NOT TESTED)

| #    | Scenario                                                    | Expected                                                                                        |
| ---- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| L-01 | Pair counter 2 with the code; revoke it; try a sale from it | Paired; then refused "counter revoked"                                                          |
| L-02 | Both counters sell the last unit at the same moment         | Exactly one succeeds; the other gets "out of stock"                                             |
| L-03 | Pull the network cable on counter 2 after pressing Complete | "Checking…", then the definite outcome after reconnection; no duplicate                         |
| L-04 | Restart the main PC during a sale on counter 2              | Counter 2 pauses sales and recovers the outcome; the main PC's own checkout works after restart |
| L-05 | Internet down, LAN up                                       | Both counters sell; cloud sync catches up later                                                 |
| L-06 | Rogue PC on the LAN without pairing                         | Rejected at TLS or signature                                                                    |
| L-07 | Windows firewall on, Private profile                        | Works; on a Public network the port is closed                                                   |
| L-08 | Power cut to the main PC (no UPS) mid-sale                  | After restart: committed sales intact, uncommitted ones absent, client resolves its outcome     |
