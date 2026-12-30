import { z } from 'zod';

/**
 * Local backup, restore and release-readiness contracts (M4A). A backup is a consistent SQLite
 * copy outside the live database folder with a JSON manifest beside it. "Checked" means the copy
 * passed SQLite's integrity check and the ledger checks inside the copy; "restore tested" means it
 * was additionally opened, upgraded and reconciled in a separate temporary folder.
 */

/** Only names the app itself writes; anything else (paths, ..) is refused. */
export const BACKUP_FILE_PATTERN =
  /^pharmapro-backup-\d{8}-\d{6}-[a-z-]+(?:-v\d+)?(?:-\d+)?\.sqlite$/;
export const BackupFileName = z
  .string()
  .regex(BACKUP_FILE_PATTERN, 'Choose a backup from the list');

export const BackupKind = z.enum(['scheduled', 'manual', 'pre-upgrade', 'pre-restore', 'imported']);
export type BackupKind = z.infer<typeof BackupKind>;

export const BackupSummary = z.object({
  schemaVersion: z.number().int(),
  installationId: z.string().nullable(),
  ackedSeq: z.number().int(),
  latestSeq: z.number().int(),
  users: z.number().int(),
  activeAdmins: z.number().int(),
  products: z.number().int(),
  batches: z.number().int(),
  sales: z.number().int(),
  salesTotalPaisa: z.number().int(),
  paymentsPaisa: z.number().int(),
  returns: z.number().int(),
  refundsPaisa: z.number().int(),
  movements: z.number().int(),
  stockOnHandBase: z.number().int(),
  lastReceiptNo: z.string().nullable(),
  lastSaleAt: z.string().nullable(),
});
export type BackupSummary = z.infer<typeof BackupSummary>;

export const RestoreTest = z.object({
  at: z.string(),
  ok: z.boolean(),
  schemaVersionAfter: z.number().int(),
  problems: z.array(z.string()),
});
export type RestoreTest = z.infer<typeof RestoreTest>;

export const BackupEntry = z.object({
  file: z.string(),
  kind: BackupKind,
  createdAt: z.string(),
  appVersion: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string(),
  credentialRemoved: z.boolean(),
  summary: BackupSummary.nullable(),
  check: z.object({
    at: z.string(),
    ok: z.boolean(),
    integrity: z.array(z.string()),
    problems: z.array(z.string()),
  }),
  restoreTest: RestoreTest.nullable(),
  /** Second copy (Settings › Backup › extra folder), when one was made and verified. */
  extraCopy: z.string().nullable(),
  /** False when the file no longer matches its manifest (changed or damaged since). */
  intact: z.boolean(),
});
export type BackupEntry = z.infer<typeof BackupEntry>;

export const BackupSettings = z.object({
  enabled: z.boolean(),
  intervalHours: z.number().int().min(1).max(168),
  keepCount: z.number().int().min(2).max(365),
  maxTotalMb: z.number().int().min(50).max(1_048_576),
  extraDirectory: z.string().nullable(),
});
export type BackupSettings = z.infer<typeof BackupSettings>;

export const SaveBackupSettingsInput = z.object({
  enabled: z.boolean(),
  intervalHours: z.coerce.number().int().min(1, 'At least 1 hour').max(168, 'At most 7 days'),
  keepCount: z.coerce.number().int().min(2, 'Keep at least 2').max(365),
  maxTotalMb: z.coerce.number().int().min(50, 'At least 50 MB').max(1_048_576),
  extraDirectory: z
    .string()
    .trim()
    .max(500)
    .transform((v) => (v === '' ? null : v))
    .nullable(),
});

export const BackupStatus = z.object({
  /** Folder holding the backups (outside the live database folder). */
  directory: z.string(),
  settings: BackupSettings,
  running: z.boolean(),
  lastAttemptAt: z.string().nullable(),
  lastSuccessAt: z.string().nullable(),
  lastError: z.string().nullable(),
  nextDueAt: z.string().nullable(),
  totalBytes: z.number().int(),
  backups: z.array(BackupEntry),
  /** A restore chosen by an administrator, applied when the app restarts. */
  pendingRestore: z
    .object({ file: z.string(), stagedAt: z.string(), stagedBy: z.string() })
    .nullable(),
  /** The last restore applied at startup on this computer. */
  lastRestore: z
    .object({
      file: z.string(),
      appliedAt: z.string(),
      previousDatabaseKeptAt: z.string(),
    })
    .nullable(),
  /** Portable encryption (Q-69): copies to the extra folder are encrypted with the passphrase. */
  encryption: z.object({ enabled: z.boolean(), setAt: z.string().nullable() }),
  /** Second copy (Q-68). sameDevice: the extra folder is on the same disk (no real redundancy). */
  extra: z.object({
    lastSuccessAt: z.string().nullable(),
    lastError: z.string().nullable(),
    sameDevice: z.boolean().nullable(),
    /**
     * Unencrypted `.sqlite` backups found in the extra folder (written before Q-72); null when
     * the folder is not set or cannot be read (e.g. the USB drive is not plugged in).
     */
    plainCopies: z.number().int().min(0).nullable(),
  }),
  /** Plain-language explanation when backups cannot run (e.g. the database did not open). */
  note: z.string().nullable(),
});
export type BackupStatus = z.infer<typeof BackupStatus>;

export const BackupFileInput = z.object({ file: BackupFileName });

/**
 * Replacing the live database is authorised with an ACTIVE ADMINISTRATOR ACCOUNT FROM THE BACKUP
 * itself (works even when the current database is damaged and nobody can sign in), and requires
 * typing RESTORE. It is applied at the next start, never while the app is running.
 */
export const StageRestoreInput = z.object({
  file: BackupFileName,
  username: z.string().trim().min(1, 'Enter an administrator user name'),
  password: z.string().min(1, 'Enter the password'),
  confirm: z.literal('RESTORE', { error: 'Type RESTORE to confirm' }),
});

/** Recovery passphrase for encrypted copies: re-authenticated, never stored or logged. */
export const SetBackupPassphraseInput = z
  .object({
    currentPassword: z.string().min(1, 'Enter your password'),
    passphrase: z.string().min(12, 'Use at least 12 characters').max(256),
    confirm: z.string(),
  })
  .refine((v) => v.passphrase === v.confirm, {
    message: 'The passphrases do not match',
    path: ['confirm'],
  });

/** Imports an encrypted (.ppbak) backup from a USB drive or another PC into the backup folder. */
export const ImportBackupInput = z.object({
  path: z
    .string()
    .trim()
    .min(3)
    .max(1000)
    .regex(/\.ppbak$/i, 'Choose an encrypted Behtreen POS backup (.ppbak)'),
  passphrase: z.string().min(1, 'Enter the recovery passphrase').max(256),
});

/** Sync recovery after the cloud database was restored to an earlier point (admin + password). */
export const ResendToCloudInput = z.object({
  password: z.string().min(1, 'Enter your password'),
  confirm: z.literal(true),
});

export const ReadinessState = z.enum([
  'passed', // checked automatically on this computer, now
  'attention', // checked and failing: needs action
  'incomplete', // configuration not done yet
  'windows_pending', // must be verified on the pharmacy's Windows PC (WINDOWS_VERIFICATION.md)
  'hardware_unverified', // physical device not yet confirmed working
  'unverified', // not verified at all yet
  'prohibited', // deliberately blocked
]);
export type ReadinessState = z.infer<typeof ReadinessState>;

export const ReadinessItem = z.object({
  id: z.string(),
  group: z.enum(['automated', 'configuration', 'windows', 'hardware', 'cloud', 'release']),
  label: z.string(),
  state: ReadinessState,
  detail: z.string(),
});
export type ReadinessItem = z.infer<typeof ReadinessItem>;

export const Readiness = z.object({
  checkedAt: z.string(),
  /** Never true in this build: production deployment is prohibited until sign-off. */
  readyForProduction: z.literal(false),
  items: z.array(ReadinessItem),
});
export type Readiness = z.infer<typeof Readiness>;
