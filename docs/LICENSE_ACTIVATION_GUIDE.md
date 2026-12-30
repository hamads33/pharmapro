> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Activating Behtreen POS (for pharmacies)

Each pharmacy computer is activated with its own licence. Your medicines, sales and other records stay on your computer; activation sends only an installation id, the licence key, the app version and the computer name you choose.

## First start

Behtreen POS first shows **Activate Behtreen POS**. You will need either a **licence key** (`PPRO-XXXXX-…`) or a **licence file** (`.pplic`) from Behtreen POS support.

**With internet.** On the **Licence key** tab, type the key (capitals, spaces and dashes do not matter), optionally name the computer ("Counter 1"), then select **Activate**.

**Without internet.**

1. On the **Activation file (offline)** tab, select **Create activation request**.
2. Copy the text, or save it as a file, and send it to Behtreen POS support (e-mail, WhatsApp or USB).
3. When you receive the `.pplic` file, select **Choose licence file…**, or paste its contents.

**Trial.** Ask support for a trial key and use it the same way. Everything you enter during the trial is kept when you buy a licence.

After activation, select **Continue to pharmacy set-up** and create the administrator account as usual.

> In the current pilot version licensing is **not enforced**. You may select "Continue without activating"; the screen says so.

## Messages you may see

| Message                                          | What to do                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| "This licence key was not accepted"              | Check the key for typing mistakes, or call support                                                                                    |
| "Already active on another computer"             | If this computer replaces the old one, use **Replacement computer** to request a transfer                                             |
| "This licence file belongs to another computer"  | Create the activation request on **this** computer and send that one                                                                  |
| "A trial has already been used on this computer" | Ask support for a licence                                                                                                             |
| "Renewal due" / "grace period"                   | Behtreen POS works normally. Contact support to renew before the date shown                                                              |
| "Emergency period"                               | Behtreen POS still works until the date shown. Renew now                                                                                 |
| "Expired" / "Suspended" / "Cancelled"            | New sales and purchases pause. Your records, reports, returns and backups keep working. An administrator renews in Settings › Licence |

A sale that was already started when the licence ended can be completed, and the cashier's open shift may finish.

## Later

- **Settings › Licence** shows who the licence is for, the end date, the installation id (quote it to support) and the last online check.
- **Check for renewal now** asks Behtreen POS for the latest status.
- **Changing the computer's date does not extend a licence.** Keep Windows time correct.
