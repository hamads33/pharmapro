> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Phase 3 designs (owner decisions V-1a … V-8)

Status legend: **Designed only** unless stated. Nothing here is deployed, purchased or enforced.

## 1. Cloudflare R2 for installers (V-2a) — cost model

Assumptions: installer ≈ 120 MB (app + 111 MB reference catalogue compressed by NSIS to ≈ 45 MB;
budget 120 MB to be safe), 1 release per month, every deployment downloads every release once,
plus 1 manifest check per computer per hour. Prices: R2 published list prices (storage
USD 0.015/GB-month, Class A USD 4.50/million, Class B USD 0.36/million, **no egress fee**);
**re-check current prices before budgeting**. Free tier (10 GB, 1 M Class A, 10 M Class B per
month) ignored below to stay conservative.

| Deployments | Downloads/month (GB) | Storage (12 releases kept) | Manifest reads/month | Est. USD/month |
|---|---|---|---|---|
| 100 | 12 GB (egress free) | 1.4 GB → ≈ 0.02 | 72,000 → ≈ 0.03 | **< 1** |
| 1,000 | 120 GB (free) | 1.4 GB → ≈ 0.02 | 720,000 → ≈ 0.26 | **< 1** |
| 10,000 | 1.2 TB (free) | 1.4 GB → ≈ 0.02 | 7.2 M → ≈ 2.60 | **≈ 3** |

Manifests are served by the licence server (`/updates/v1/manifest/:channel`), not R2, so the
R2 read count above is an upper bound. Controls: separate upload credentials (CI only, scoped
to the bucket, rotated), public read through a custom domain, immutable keys
(`/<channel>/<version>/<file>`), object lock where available; publication is a separate,
two-person step on the licence server (implemented: Stable needs a second Super Admin), and the
server re-reads and hashes the stored object before publishing (implemented).

## 2. Code signing (V-1a revised: zero cost now)

- **Now (implemented):** development-only Ed25519 release key and self-signed code-signing
  certificate (`scripts/dev-signing/`), isolated trust file, production trust empty.
- **Self-signed limits:** Windows shows *Unknown publisher*; SmartScreen warns ("Windows
  protected your PC") on download; the cert must never be added to customers' Trusted Root.
  It proves nothing to customers — only that our own pipeline works end to end.
- **Later (needs approval and purchase):** an OV code-signing certificate on a hardware token or
  cloud HSM (required by CA/B Forum rules since 2023). Options to compare at purchase time:
  DigiCert, Sectigo, SSL.com (eSigner cloud signing suits CI), GlobalSign. EV no longer gives
  instant SmartScreen reputation; OV builds reputation with download volume.
- **No redesign needed:** `UpdateConfig.publisher` already holds thumbprints with
  `requireTrustedRoot`; production adds the OV thumbprint(s) with `requireTrustedRoot: true`,
  and a production release key id (`rel_prod_…`, never `rel_dev_`) in `PRODUCTION_RELEASE_KEYS`.
- **Release-manager workflow:** CI builds unsigned → release manager signs on the token/HSM
  (never in CI logs, never in Git) → upload to R2 → create release (Operations) → publish to
  Internal/Pilot → a *different* Super Admin publishes to Stable → staged rollout → pause/withdraw
  if needed (all implemented server-side and audited).

## 3. Microsoft Store / MSIX — assessment

Electron apps can be packaged as MSIX and distributed through the Store (free signing by
Microsoft, automatic updates). **Not recommended now** for PharmaPro:
- MSIX runs in a container with a virtualised file system; our SQLite database, backups to
  other drives/USB and the reference copy need careful `runFullTrust` + broad file access.
- Store updates install whenever Windows decides; we need maintenance-window control on the
  main counter (pharmacy cannot have the branch engine restart mid-sale).
- The LAN engine listens on a port; MSIX needs a firewall capability declaration and still
  prompts; behaviour differs from our NSIS per-machine install.
- The NSIS installer identity (upgrade GUID) must be preserved for existing installations;
  moving them to MSIX is a migration project.
Revisit for a "single counter, no LAN" edition if Store distribution becomes important.

## 4. Multi-counter update sequencing and maintenance window (implemented)

Compatibility-based, not "main first": releases compatible with the branch's LAN protocol
install in any order; protocol-breaking releases are offered only inside an approved
maintenance window, to the whole branch. Main counter never restarts with counters connected
outside a window. See `packages/licensing/src/release.ts` (`decideOffer`).

## 5. Commercial plans (V-6) — advisory only

Plans are vendor configuration, not code constants: `{ code, name, maxCounters, maxBranches,
features[] }` for Single Counter, Multi-Counter, Multi-Branch, Enterprise, with **no prices in
code**. The desktop shows "This licence covers N counters; M are paired" as information only.
**No enforcement** (owner instruction). Not yet implemented.

## 6. Vendor support access (V-7)

Default: vendor staff see licence/deployment metadata only, never pharmacy records. Exceptional
access requires a **customer-created grant** on the pharmacy computer (administrator signs in,
chooses scope: diagnostics / database copy / screen session; duration ≤ 24 h), shown as a
persistent banner, revocable at any time, and recorded in the pharmacy's audit log and the vendor
audit log. No hidden remote access, no background tunnel. Not implemented.

## 7. Customers and khata in the cloud (V-8)

Customers and credit stay **local** (implemented). Future sync: encrypted per tenant (pharmacy
key, not vendor-readable), separate from sales sync, opt-in per pharmacy; reports must label
"local receivables (this computer)" separately from any cloud figure. **Not activated.**
