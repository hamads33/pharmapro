# Backup encryption and the second copy (Q-68, Q-69)

## What is encrypted

| Copy                   | Where                                          | Encrypted?                                                                                 |
| ---------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Main backups           | `%APPDATA%\PharmaPro POS\backups` on the PC    | No. Plain SQLite, protected by the Windows user profile, the same as the live database     |
| Second copy (`.ppbak`) | The folder chosen in Settings › Backup (a USB) | **Yes**, once a recovery passphrase is set. Without a passphrase no second copy is written |

**File format (`.ppbak`, format 1):**

- **Passphrase to key:** scrypt (N = 2^17, r = 8, p = 1, random 16-byte salt), then HKDF-SHA256 gives a separate key for every file.
- **Data:** AES-256-GCM in 1 MiB chunks. Every chunk is bound to the file header, its position and a "last chunk" flag, so chunks cannot be reordered, dropped or cut off without detection.
- **Wrong passphrase or damage:** a key check tells "wrong passphrase" apart from "damaged file".
- **Where the key lives:** the passphrase is never stored. The derived key is kept on the PC, protected by Windows (DPAPI), so scheduled copies run unattended. It is removed from every backup, so the backup alone never contains it.

## Setting it up (administrator)

1. Plug in the USB drive. In Settings › Backup, choose a folder on it as the **extra folder**.
2. Under **Recovery passphrase**, enter at least 12 characters and confirm with your own password.
   - Use a long sentence nobody can guess.
   - Write it on paper and keep it **away from the PC and the USB drive**, for example at the owner's home.
   - **Without it, the USB copies cannot be opened. Nobody, including the developer, can recover them.**
3. Click **Back up now**. The status must show "Second copy: OK" on a **different disk**.
   - If it says "same disk as the main backups", the copy is **not** redundancy: losing that disk loses both.
4. Take the USB drive home or to another safe place. Bring it back for the next copy. The owner decides the rotation under Q-68.

**The copy fails closed.** It refuses rather than writing anything unsafe when:

- the USB is unplugged (no folder is created on the PC's own disk instead);
- there is too little free space;
- the key cannot be read.

The main backup is unaffected, and the status shows the error.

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

- **Automated tests:** `services/backup/portable.test.ts` (8 tests) cover:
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
