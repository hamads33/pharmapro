> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Backup encryption and the second copy (Q-68, Q-69)

## What is encrypted

| Copy         | Where                                          | Encrypted?                                                                                                                                                                                                                                       |
| ------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Main backups | `%APPDATA%\PharmaPro POS\backups` on the PC    | No. Plain SQLite. Folder and files are private to the Windows user (POSIX 0700/0600; on Windows the %APPDATA% ACL). Use BitLocker against disk theft                                                                                             |
| Second copy  | The folder chosen in Settings › Backup (a USB) | **Always (`.ppbak`)**. Q-72: without a recovery passphrase (or when this PC cannot read its key) **no copy is written**; Settings › Backup and the readiness list say "Refused" and how to fix it. Sales and the main backups are never affected |

**File format (`.ppbak`, format 1):**

- **Passphrase to key:** scrypt (N = 2^17, r = 8, p = 1, random 16-byte salt), then HKDF-SHA256 gives a separate key for every file.
- **Data:** AES-256-GCM in 1 MiB chunks. Every chunk is bound to the file header, its position and a "last chunk" flag, so chunks cannot be reordered, dropped or cut off without detection.
- **Wrong passphrase or damage:** a key check tells "wrong passphrase" apart from "damaged file".
- **Where the key lives:** the passphrase is never stored. The derived key is kept on the PC, protected by Windows (DPAPI), so scheduled copies run unattended. It is removed from every backup, so the backup alone never contains it.

## Protecting the PC itself (unencrypted main backups)

The live database and the main backups on the PC are not encrypted by PharmaPro. Their protection is:

1. **Windows account.** The counter uses a standard Windows user with a password. The backups live in that user's `%APPDATA%`, whose permissions allow only that user, SYSTEM and Administrators. PharmaPro never widens them; on Linux/macOS it forces folder 0700 and files 0600 (tested).
2. **BitLocker** (Windows 10/11 Pro; "Device encryption" on Home) against a stolen PC or disk. Check with `manage-bde -status C:` → "Protection On". Store the BitLocker recovery key away from the PC.
3. Do not copy plain `.sqlite` backups anywhere else; use the encrypted second copy.

The checks are WINDOWS_VERIFICATION W-57 and W-71.

## Setting it up (administrator)

1. Plug in the USB drive. In Settings › Backup, choose a folder on it as the **extra folder**.
2. Under **Recovery passphrase**, enter at least 12 characters and confirm with your own password.
   - Use a long sentence nobody can guess.
   - Write it on paper and keep it **away from the PC and the USB drive**, for example at the owner's home.
   - **Without it, the USB copies cannot be opened. Nobody, including the developer, can recover them.**
3. Click **Back up now**. The status must show "Second copy: OK" on a **different disk**.
   - If it says "same disk as the main backups", the copy is **not** redundancy: losing that disk loses both.
4. Take the USB drive home or to another safe place. Bring it back for the next copy. The owner decides the rotation under Q-68.

**The copy fails closed (Q-72: never unencrypted).** It refuses rather than writing anything unsafe when:

- **no recovery passphrase is set:** nothing is written and the drive is not touched. Settings › Backup shows "Second copy: Refused — set a recovery passphrase" and the readiness list shows "Second backup copy: Refused";
- the key cannot be read (for example the database was copied to another Windows user): set the passphrase again on this PC;
- the USB is unplugged (no folder is created on the PC's own disk instead);
- there is too little free space;
- encryption or the read-back check fails, or the copy is interrupted. The unfinished `.ppbak.partial` is removed at once, or by the next backup after a power cut. It only ever holds encrypted bytes.

In every case sales and the main backup on the PC continue normally. The status shows the reason, and no "Verified" is shown for the second copy. A copy recorded before the current passphrase was set does not count as protected.

**Upgrading from a version that wrote plain copies.** Older versions wrote a plain `pharmapro-backup-*.sqlite` (plus `.json`) to the drive when no passphrase was set. PharmaPro never deletes them itself; Settings › Backup and the readiness item "Old unencrypted copies" count them. Once the second copy shows "Verified …, encrypted", delete those plain files from the drive. They can still be restored the old way if ever needed ([DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) §2). Backups already on the PC are unchanged and still restorable.

## Restoring on a new PC

See [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) §8a.

1. On the first screen choose **Restore a backup instead**.
2. Choose the `.ppbak` file and enter the passphrase.
3. Restore using the backup's administrator account.

## Changing the passphrase (rotation)

1. Set a new passphrase in Settings › Backup. New copies use it from then on.
2. **Copies already on the USB still need the OLD passphrase.**
   - Keep the old passphrase until every old copy has been replaced, then destroy it.
   - Or run **Back up now** and delete the old `.ppbak` files once the new copy shows OK.
3. Change it immediately if the passphrase may have been seen by someone else.

## Rotating offsite copies

Suggested procedure; the owner must approve it (Q-68):

1. Use two USB drives, A and B. Keep one at the pharmacy and the other off-site.
2. **Weekly:** swap them, then run **Back up now** on the drive just brought in.
3. **Monthly:** on a spare PC or user account, import the newest `.ppbak` to prove it opens with the passphrase (WINDOWS_VERIFICATION W-61 / W-66).

## Evidence

- **Q-72 tests** (`portable.test.ts`, "copies leaving the PC are never unencrypted", 7 tests): missing passphrase (drive untouched; scheduled backups and sales continue), unreadable key, disconnected USB, failed encryption (partial removed, no success shown), interrupted copy (killed copy and power-cut leftovers cleaned; the drive is scanned for SQLite plaintext during the copy), successful encrypted copy recovered on another PC, and old plaintext copies or successes never shown as protected.
- **Automated tests:** `services/backup/portable.test.ts` (Q-68/Q-69 part) cover:
  - the round trip;
  - a wrong passphrase;
  - tampered, truncated and reordered chunks;
  - bounded KDF parameters;
  - the key not being in the backup;
  - a same-disk copy;
  - a missing USB;
  - free space.
- **Desktop E2E:** `m4b-portable-backup.spec.ts`.
- **Benchmark:** a 112 MB database is backed up and given a verified encrypted copy in 2.8 s (Linux).
- **Not tested:** DPAPI and real USB drives on Windows are **NOT TESTED** (WINDOWS_VERIFICATION §J).
