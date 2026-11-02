# Implementation status (vendor platform brief)

| Phase                                                                        | Status                                                                                                                                                     |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Architecture audit and Windows installer identity                         | **Done.** Root cause found (WINDOWS_INSTALLER_IDENTITY.md); identity pinned; per-build versions; regression test. Real-Windows upgrade checks still to do. |
| 2. Vendor Super Admin foundation (5 roles, customer and deployment registry) | Not started. Needs V-5                                                                                                                                     |
| 3. Secure update delivery                                                    | Not started. Blocked on V-1, V-2, V-3 (no unsigned remote updates)                                                                                         |
| 4. Remote commercial controls                                                | Not started. Reuses the M5 signed entitlements; enforcement stays advisory                                                                                 |
| 5. M6 update coordination and release hardening                              | Not started                                                                                                                                                |

Already in place from earlier milestones: M5 licensing (signed entitlements, vendor portal with MFA, append-only audit, not enforced); M6A organisation model; M6B LAN multi-counter with shifts; single-instance lock; verified backups before upgrade migrations.
