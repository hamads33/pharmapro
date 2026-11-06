> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](../../docs/IMPLEMENTATION_STATUS.md), [audit evidence](../../docs/DOCUMENTATION_AUDIT_REPORT.md), [decisions](../../docs/DECISION_REGISTER.md), and [release gate](../../docs/FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](../../docs/MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Development signing (isolated, zero cost)

Development-only keys for testing secure updates end to end. **Never** use these for customer builds.

1. `New-DevCodeSigningCert.ps1 -ExportPfx D:\pp-dev-keys\dev-codesign.pfx` (Windows, PowerShell)
   → self-signed code-signing certificate in `Cert:\CurrentUser\My` only; prints its thumbprint.
2. `node scripts/dev-signing/new-dev-release-key.mjs D:\pp-dev-keys dev2026 https://license.dev.example <thumbprint>`
   → Ed25519 release key (`rel_dev_…`) and the public `dev-update-trust.json`.
3. Licence server (development): `LICENSE_RELEASE_KEY_FILE`, `LICENSE_RELEASE_KID`.
4. Test PC: `PHARMAPRO_UPDATE_TRUST=development`, `PHARMAPRO_UPDATE_TRUST_FILE=…\dev-update-trust.json`.

Both scripts refuse to write keys inside the repository. Customer builds trust **no** release key
(`PRODUCTION_RELEASE_KEYS = {}`), so remote updates stay disabled. Windows will show
"Unknown publisher" for development-signed installers; that is expected (see
`docs/CODE_SIGNING_PLAN.md`).
