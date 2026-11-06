> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Licence recovery and device replacement

**Two separate steps.** Moving a **licence** to another computer and moving the pharmacy's **records** are separate operations. Neither ever overwrites the other.

- **Records** move with a backup: [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) §2 and §8a.
- **Licences** move with a transfer or a supervised release.

| Situation                                                 | Licence                                                                                                                                                     | Records                                                             |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| App reinstalled, or pharmacy database deleted or restored | Nothing to do: same computer identity (kept in `%APPDATA%\PharmaPro POS\license`)                                                                           | Restore from backup if needed                                       |
| Same PC repaired, Windows **not** reinstalled             | Nothing to do                                                                                                                                               | —                                                                   |
| Windows reinstalled on the same PC                        | The device key is lost (Windows data protection), so the computer needs activation: request a transfer from it, or the vendor releases the old installation | Restore the backup (encrypted `.ppbak` from USB, or a plain backup) |
| New PC, old PC still working                              | On the new PC: **Replacement computer** › request transfer. The vendor verifies and approves; the old PC learns it was released at its next online check    | Back up the old PC; restore on the new one                          |
| Old PC broken, stolen or destroyed                        | Vendor: **Release…** the old computer, recording the identity check; then the new PC activates with the key                                                 | Restore the latest USB/`.ppbak` backup                              |
| Computer offline for a long time                          | Keeps working until the licence term, grace and emergency end. Revocations and transfers reach it only when it reconnects                                   | —                                                                   |
| Clock was set wrongly far in the future                   | Fix the Windows time, then **Check for renewal now** (or load a new licence file from the vendor): the signed server time resets the licence clock          | Settings › Diagnostics clock confirmation (existing)                |

## Supervised vendor recovery (original computer unavailable)

1. **Verify the customer.** Call back on the registered phone number. Check the business name, the city and the last five characters of the licence key, which the vendor can see.
2. Record the check in the **identity check** field and the reason ("Hard disk failed", "Stolen; police report no. …").
3. Release the old computer, or approve the transfer request. Both are audited and cannot be erased.
4. The customer activates the new computer: online with the key, or by offline file.
5. If the "lost" computer ever reappears and goes online, it is told it was released. Its records remain readable.

## Emergency continuity (proposed policy; owner approval pending, Q-73)

- **After expiry:** a 30-day grace period with normal operation, then 7 days of emergency continuity with urgent warnings.
- **Only after both** do new sales and purchases pause, and only in a build that enforces licensing.
- **Nothing is ever deleted or blocked** in records, backups, exports, returns, reports, sync or restore.
- **If the licensing server is down:** already-activated pharmacies are unaffected, because their licence is verified offline. Renewals can be delivered as files from the vendor portal or CLI.
