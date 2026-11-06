> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Pilot checklist: one pharmacy, one counter

**Every item needs a name, a date and evidence.** Do not start billing real customers until sections A to D are complete.

## A. Before installation (owner)

- [ ] Decisions signed off in [DECISIONS_PENDING.md](DECISIONS_PENDING.md):
  - Q-68 (who keeps the USB drives);
  - Q-69 (passphrase custody);
  - prices, tax and returns policy items.
- [ ] Windows PC: Windows 10/11 64-bit, a standard Windows user for the counter, BitLocker if available, and a UPS.
- [ ] Two USB drives for backup rotation.

## B. Installation and hardware (on the pharmacy PC)

- [ ] [WINDOWS_VERIFICATION.md](WINDOWS_VERIFICATION.md) A–J: PASS on a **test** installation first.
- [ ] [HARDWARE_ACCEPTANCE.md](HARDWARE_ACCEPTANCE.md): every scanner and printer row PASS, with photos.
- [ ] Remove the test installation's data, or install to a clean Windows user, for the live installation.

## C. Data and people

- [ ] Administrator account created; cashier accounts created with their own passwords.
- [ ] Catalog entered and checked: prices for each unit (box, strip, tablet) and opening stock with batch and expiry.
  - The DRAP list is reference only; nothing is imported automatically.
- [ ] Pharmacy profile and receipt header correct (check with a test receipt).
- [ ] Staff trained on:
  - scan, payment and receipt;
  - an uncertain print (decide; never reprint blindly);
  - returns;
  - end-of-day.

## D. Backups

- [ ] Recovery passphrase set; written on paper and kept off-site ([BACKUP_ENCRYPTION.md](BACKUP_ENCRYPTION.md)).
- [ ] Set the recovery passphrase **before** the first "Back up now" (without it the USB copy is refused, Q-72). The first backup then shows Main OK and "Second copy: Verified …, encrypted" (different disk).
- [ ] Test restore OK; one `.ppbak` imported on another PC or user (W-68).

## E. Cloud (only after the M4C staging gate)

- [ ] [runbooks/POSTGRES_DEPLOYMENT.md](runbooks/POSTGRES_DEPLOYMENT.md) §5 all ticked, with owner approval of the server.
- [ ] Owner two-step verification enrolled; recovery codes stored safely.
- [ ] Pairing over HTTPS; Compare with cloud says "matches".
- Without the cloud the pilot can still run offline; the dashboard is simply not used.

## F. First two weeks

- [ ] Daily: Settings › Backup shows a backup from today, and the readiness panel shows no red items.
- [ ] Daily: cash counted against Sales history totals.
- [ ] Weekly: USB rotation; Diagnostics › Check stock ledger OK; Compare with cloud OK.
- [ ] Every issue logged with the time and a screenshot. Stop and call support on any stock or money mismatch.
