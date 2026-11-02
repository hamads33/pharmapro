# Owner decisions

## Decided

| #   | Decision                                                          | Status                                                                                  |
| --- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| V-1 | Organisation-controlled Authenticode certificate                  | Approved in principle; **nothing purchased**. Options and costs in CODE_SIGNING_PLAN.md |
| V-2 | Object storage + CDN, immutable artifacts, authenticated metadata | Approved design; **nothing provisioned**. Costs in UPDATE_HOSTING_PLAN.md               |
| V-3 | electron-updater with the existing NSIS installer                 | Approved subject to verified compatibility; production auto-install disabled            |
| V-5 | Five vendor roles                                                 | **Implemented (Phase 2)**                                                               |

## Pending

| #           | Decision                                                             | Needed for      | Suggested default                                                                                   |
| ----------- | -------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------- |
| V-1a        | Which CA / signing service; who is the release manager               | Phase 3 signing | Check Microsoft Artifact Signing eligibility for a Pakistan company; otherwise Certum or Sectigo OV |
| V-2a        | Cloudflare R2 (recommended) vs Backblaze B2; account owner           | Phase 3 hosting | Cloudflare R2 + CDN                                                                                 |
| V-4         | Release channels and staged-rollout rules                            | Phase 3         | dev / qa / pilot / stable; only the Super Admin publishes to stable                                 |
| V-6         | Commercial plans (counter/branch limits); enforcement stays advisory | Phase 4         | single / multi-counter / multi-branch / enterprise                                                  |
| V-7         | Support access to customer operational data                          | Phase 4         | off; only with customer approval, time-limited, audited                                             |
| V-8         | Sync customers and khata to the cloud and owner app?                 | Owner reports   | Yes, as read-only reports, after a privacy review (customer names and phones)                       |
| D-08 / D-10 | Card / wallet payments; discounts                                    | POS             | see FEATURE_GAP_REVIEW.md                                                                           |
