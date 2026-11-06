> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Update hosting plan (decision V-2: design only, nothing provisioned)

**Current M7C supersession:** [architecture](M7C_STAGING_PLAN.md), [current cost/storage comparison](M7C_COST_AND_SIGNING.md) and [update operations](M7C_OPERATIONS.md) replace the older electron-updater/blockmap and price assumptions below. The implementation is a custom full-installer updater, production-disabled. Historical proposals are retained, not evidence of purchased/provisioned hosting or delta downloads.

## Architecture

```
Release manager ── signed installer + latest.yml + blockmap (immutable, versioned path)
        │                         ▼
        │            Object storage bucket (private write, public read)
        │                         ▼
        │            CDN (HTTPS only)  ◄── desktop: electron-updater fetches latest.yml + files
        ▼
Vendor licensing server ── release channels, rollout %, pause/withdraw (Phase 3/4)
   └─ signed channel manifest (Ed25519, same trust as licences) ──► desktop checks before offering
```

- **Artifacts are immutable:** `releases/<channel>/<version>/PharmaPro-POS-Setup-<version>-x64.exe` plus `.blockmap`, never overwritten. A withdrawn release stops being _offered_; the file stays for audit.
- **electron-updater (V-3):** uses the existing NSIS installer. Its integrity checks are kept as they are: SHA-512 in `latest.yml`, and Authenticode publisher verification of the downloaded installer once signed. Differential (blockmap) downloads keep most updates small.
- **On top, not instead:** the licensing server signs a small channel manifest (version, SHA-512, minimum schema, rollout) with the vendor Ed25519 key. The desktop only lets electron-updater proceed when the manifest is signed by a trusted key and matches. This adds vendor control over who is offered what (channels, staged rollout, withdrawal) without duplicating electron-updater's file integrity check.
- **Fixed URLs:** the update URL is built into the app. Customers cannot set arbitrary URLs.

## Cost estimate (per month)

Assumptions:

- one full installer is about 110 MB and one release a month;
- 70% of updates use a blockmap delta of about 25 MB, 30% download the full installer;
- metadata checks every 4 hours, negligible in size.

That is about 50 MB per installation per month.

| Installations | Data out / month | Cloudflare R2 (+ its CDN)                                                       | Backblaze B2 + Cloudflare CDN | AWS S3 + CloudFront                          | DigitalOcean Spaces + CDN |
| ------------- | ---------------- | ------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------- | ------------------------- |
| 100           | ~5 GB            | **USD 0** (free tier: 10 GB storage, free egress)                               | ~USD 0–1                      | ~USD 1 (CloudFront free tier 1 TB)           | USD 5 (minimum)           |
| 1,000         | ~50 GB           | **~USD 0–1**                                                                    | ~USD 1                        | ~USD 1–5                                     | USD 5                     |
| 10,000        | ~500 GB          | **~USD 1–2** (storage ~5–20 GB × $0.015; egress free; reads ~$0.36 per million) | ~USD 2                        | ~USD 40–45 beyond the free tier (~$0.085/GB) | USD 5 + overage (~USD 10) |

Recommendation: **Cloudflare R2** behind Cloudflare's CDN (zero egress fees, predictable cost, S3-compatible upload). Backblaze B2 is the fallback. Figures are planning estimates from public price lists (2026); confirm before provisioning.

## Not done (needs approval)

- No bucket, CDN or DNS has been created.
- No update URL is built into the app.
- Remote installation is disabled.
