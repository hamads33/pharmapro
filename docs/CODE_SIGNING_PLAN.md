> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Windows code signing plan (decision V-1: approved in principle, nothing purchased)

**Current M7C supersession:** [current signing prices/eligibility and custody](M7C_COST_AND_SIGNING.md#windows-signing-options), [operations](M7C_OPERATIONS.md) and [approval packet](M7C_DEPLOYMENT_APPROVAL.md) supersede the older secondary-price/validity assumptions below. No certificate purchased or production trust enabled. Current Microsoft Public Trust prerequisites do not list Pakistan; CA/SmartScreen and actual installer acceptance remain open.

## Why

- Windows SmartScreen warns about unsigned installers.
- Authenticode is the only thing that proves to Windows and to customers that a PharmaPro installer comes from our company.
- electron-updater on Windows can check that an update is signed by the same publisher before installing it (`verifyUpdateCodeSignature`). It is **off** in `electron-builder.yml` today because nothing is signed; it must be switched on, together with `signAndEditExecutable`, when signing starts. **Remote automatic updates stay disabled until then.**

## Requirements (as of 2026; verify with the CA before buying)

- **Certificate type:** an Organisation Validated (OV) code-signing certificate in the company's legal name. EV no longer gives new publishers instant SmartScreen reputation (Microsoft changed this in 2024), so OV is enough unless a customer contract requires EV.
- **Private key on certified hardware:** since June 2023 the CA/Browser Forum requires FIPS 140-2 Level 2 (or Common Criteria EAL4+) hardware for every code-signing key. That means a USB token or a cloud HSM; there is no exportable `.pfx` any more.
- **Validity:** at most 460 days since March 2026, so plan a yearly renewal.
- **Validation documents:** company registration (SECP), address and phone verifiable in a public directory, and a named officer.

## Options and approximate yearly cost

| Option                                                | Approx. cost                                      | Key custody                            | Notes                                                                                                                                                                                          |
| ----------------------------------------------------- | ------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Microsoft Artifact Signing (formerly Trusted Signing) | USD 9.99/month (5,000 signatures)                 | Microsoft HSM, identity-validated      | Cheapest and integrates with CI, **but** eligibility has been limited to organisations in certain countries (US/Canada at last report). Check whether a Pakistan-registered company qualifies. |
| Certum cloud OV (SimplySign)                          | about USD 120/year (3-year bundle via a reseller) | Cloud HSM                              | Lowest-cost CA option found; verify with Certum                                                                                                                                                |
| Sectigo OV + USB token                                | about USD 220/year                                | Token in the release manager's custody | Signing needs the physical token (manual step or self-hosted runner)                                                                                                                           |
| DigiCert OV + KeyLocker                               | about USD 400+/year                               | Cloud HSM                              | Premium; good CI integration                                                                                                                                                                   |
| SSL.com OV + eSigner                                  | about USD 450/year (reseller listing)             | Cloud HSM                              | CI-friendly                                                                                                                                                                                    |

Prices are reseller and secondary figures gathered for planning only; confirm before purchase.

## Recommended workflow

1. The **release manager** (a Vendor Super Admin, separated from developers) holds the signing credential: the cloud-HSM login with MFA, or the USB token in a safe.
2. CI builds an **unsigned** installer and its checksum (as today) from a tagged commit.
3. A signing step that only the release manager can approve signs `PharmaPro-POS-Setup-x.y.z.exe` and the app executable with a timestamp (RFC 3161), then re-computes the checksums and the electron-updater metadata.
4. Verification: `signtool verify /pa /v`; install on a clean Windows VM; SmartScreen check.
5. Only then can the release be published to a channel (Phase 3).

**Never:** commit keys or credentials to Git, put them in installers or CI logs, or give them to development agents (including AI agents). Rotation: renew yearly; revoke at the CA immediately if the token or account is compromised (see UPDATE_RECOVERY.md, Phase 3).

## Owner actions needed

1. Choose a CA (recommendation: check Artifact Signing eligibility first, otherwise Certum or Sectigo OV).
2. Prepare company documents.
3. Name the release manager.
