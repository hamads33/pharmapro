import type {
  AppInfo,
  BackupStatus,
  DeviceStatus,
  LicenseStatus,
  LocalDatabaseStatus,
  Readiness,
  ReadinessItem,
  SyncStatus,
} from '@pharmapro/contracts';

/**
 * Pre-release checklist for an administrator (Settings › Diagnostics). Only what this computer can
 * check right now is ever "passed". Windows, hardware, HTTPS staging and cloud backups stay
 * pending until a person verifies them on the real equipment (docs/WINDOWS_VERIFICATION.md), and
 * production deployment is always reported as prohibited in this build.
 */
export function readiness(input: {
  appInfo: AppInfo;
  database: LocalDatabaseStatus;
  devices: DeviceStatus;
  sync: SyncStatus;
  backup: BackupStatus | null;
  integrity: { stock: number; returns: number } | null;
  /** M5 commercial licence (null in tests of other features). */
  license?: LicenseStatus | null;
  /** The licence could not be read (e.g. Windows data protection unavailable). */
  licenseError?: string;
  now: Date;
}): Readiness {
  const items: ReadinessItem[] = [];
  const add = (i: ReadinessItem) => items.push(i);
  const day = 86_400_000;

  // --- Automated checks (this computer, now) ---
  add(
    input.database.state === 'ready'
      ? {
          id: 'database',
          group: 'automated',
          label: 'Local database',
          state: 'passed',
          detail: `Opens, passes SQLite's quick check, schema version ${input.database.schemaVersion}.`,
        }
      : {
          id: 'database',
          group: 'automated',
          label: 'Local database',
          state: 'attention',
          detail:
            input.database.state === 'error'
              ? input.database.message
              : 'This counter keeps no records; the branch database is on the main counter.',
        },
  );
  add(
    !input.integrity
      ? {
          id: 'ledger',
          group: 'automated',
          label: 'Stock and refund ledger',
          state: 'attention',
          detail: 'Could not be checked: the database is not available.',
        }
      : input.integrity.stock + input.integrity.returns === 0
        ? {
            id: 'ledger',
            group: 'automated',
            label: 'Stock and refund ledger',
            state: 'passed',
            detail: 'Every batch matches its movements; every return matches its refund.',
          }
        : {
            id: 'ledger',
            group: 'automated',
            label: 'Stock and refund ledger',
            state: 'attention',
            detail: `${input.integrity.stock} batch and ${input.integrity.returns} return problems. Settings › Diagnostics › Check stock ledger.`,
          },
  );

  const b = input.backup;
  const latest = b?.backups.find(
    (x) => x.intact && x.check.ok && (x.kind === 'scheduled' || x.kind === 'manual'),
  );
  if (!b || !latest)
    add({
      id: 'backup',
      group: 'automated',
      label: 'Recent local backup',
      state: 'incomplete',
      detail: 'No checked backup yet. Settings › Backup › Back up now.',
    });
  else {
    const age = input.now.getTime() - Date.parse(latest.createdAt);
    add({
      id: 'backup',
      group: 'automated',
      label: 'Recent local backup',
      state:
        age <= Math.max(2 * b.settings.intervalHours * 3_600_000, day) ? 'passed' : 'attention',
      detail: `Latest checked backup ${latest.createdAt} (${b.backups.length} kept in ${b.directory}).${b.lastError ? ` Last problem: ${b.lastError}` : ''}`,
    });
  }
  const tested = b?.backups.find((x) => x.intact && x.restoreTest);
  add(
    tested?.restoreTest?.ok && input.now.getTime() - Date.parse(tested.restoreTest.at) <= 30 * day
      ? {
          id: 'restore',
          group: 'automated',
          label: 'Backup restoration',
          state: 'passed',
          detail: `Verified ${tested.restoreTest.at}: ${tested.file} restored in a separate folder, upgraded to schema ${tested.restoreTest.schemaVersionAfter} and reconciled.`,
        }
      : {
          id: 'restore',
          group: 'automated',
          label: 'Backup restoration',
          state: tested?.restoreTest && !tested.restoreTest.ok ? 'attention' : 'unverified',
          detail:
            tested?.restoreTest && !tested.restoreTest.ok
              ? `The last restore test failed: ${tested.restoreTest.problems.slice(0, 2).join('; ')}`
              : 'Not verified in the last 30 days. Settings › Backup › Test restore on the newest backup.',
        },
  );

  // --- Configuration ---
  add(
    !b?.settings.extraDirectory
      ? {
          id: 'backup_copy',
          group: 'configuration',
          label: 'Second backup copy',
          state: 'incomplete',
          detail:
            'Backups exist only on this PC: a disk failure or theft loses them too. Set an extra folder on a USB drive in Settings › Backup.',
        }
      : !b.encryption.enabled
        ? {
            id: 'backup_copy',
            group: 'configuration',
            label: 'Second backup copy',
            state: 'attention',
            detail: `Refused: no recovery passphrase is set, and copies leaving this PC are never written unencrypted. Nothing is being copied to ${b.settings.extraDirectory}. Set one in Settings › Backup › Recovery passphrase.`,
          }
        : b.extra.sameDevice
          ? {
              id: 'backup_copy',
              group: 'configuration',
              label: 'Second backup copy',
              state: 'attention',
              detail: `${b.settings.extraDirectory} is on the same disk as the main backups: it is not a second copy. Use a USB drive or another disk.`,
            }
          : b.extra.lastError
            ? {
                id: 'backup_copy',
                group: 'configuration',
                label: 'Second backup copy',
                state: 'attention',
                detail: b.extra.lastError,
              }
            : !b.extra.lastSuccessAt ||
                (b.encryption.setAt !== null && b.extra.lastSuccessAt < b.encryption.setAt)
              ? {
                  id: 'backup_copy',
                  group: 'configuration',
                  label: 'Second backup copy',
                  state: 'incomplete',
                  detail: `Set to ${b.settings.extraDirectory}; no encrypted copy written with the current passphrase yet. Press Back up now.`,
                }
              : {
                  id: 'backup_copy',
                  group: 'configuration',
                  label: 'Second backup copy',
                  state: 'passed',
                  detail: `Verified encrypted copy on another disk ${b.extra.lastSuccessAt} (${b.settings.extraDirectory}).`,
                },
  );
  if (b?.extra.plainCopies)
    add({
      id: 'backup_plain_copies',
      group: 'configuration',
      label: 'Old unencrypted copies',
      state: 'attention',
      detail: `${b.extra.plainCopies} unencrypted backup file(s) from an earlier version are still in ${b.settings.extraDirectory}; anyone with the drive can read them. Once an encrypted copy shows "Verified", delete the pharmapro-backup-*.sqlite and .json files there.`,
    });
  add(
    b?.encryption.enabled
      ? {
          id: 'backup_encryption',
          group: 'configuration',
          label: 'Encrypted portable copies',
          state: 'passed',
          detail: `Recovery passphrase set ${b.encryption.setAt}. Keep it written down away from the PC.`,
        }
      : {
          id: 'backup_encryption',
          group: 'configuration',
          label: 'Encrypted portable copies',
          state: 'incomplete',
          detail:
            'No recovery passphrase, so no copy can leave this PC (copies are never written unencrypted). Settings › Backup › Recovery passphrase.',
        },
  );
  add(
    b?.settings.enabled === false
      ? {
          id: 'backup_schedule',
          group: 'configuration',
          label: 'Automatic backups',
          state: 'attention',
          detail: 'Switched off in Settings › Backup.',
        }
      : {
          id: 'backup_schedule',
          group: 'configuration',
          label: 'Automatic backups',
          state: b ? 'passed' : 'incomplete',
          detail: b
            ? `Every ${b.settings.intervalHours} hours while PharmaPro is open; keeps ${b.settings.keepCount}.`
            : 'Backup service not running.',
        },
  );
  add(
    input.sync.phase === 'not_configured'
      ? {
          id: 'sync',
          group: 'configuration',
          label: 'Cloud sync',
          state: 'incomplete',
          detail: 'Not paired with the cloud (needs hosting, decision Q-49).',
        }
      : input.sync.credentialProtection !== 'os'
        ? {
            id: 'sync',
            group: 'configuration',
            label: 'Cloud sync',
            state: 'attention',
            detail: 'Paired with a development credential store, not Windows protection.',
          }
        : input.sync.state === 'ready'
          ? {
              id: 'sync',
              group: 'configuration',
              label: 'Cloud sync',
              state: 'passed',
              detail: input.sync.detail,
            }
          : {
              id: 'sync',
              group: 'configuration',
              label: 'Cloud sync',
              state: 'attention',
              detail: input.sync.detail,
            },
  );

  if (input.licenseError)
    add({
      id: 'license',
      group: 'configuration',
      label: 'Commercial licence',
      state: 'attention',
      detail: `The licence could not be checked: ${input.licenseError}`,
    });
  if (input.license) {
    const l = input.license;
    const usable = ['activated', 'renewal_due'].includes(l.state);
    add({
      id: 'license',
      group: 'configuration',
      label: 'Commercial licence',
      state: usable ? 'passed' : l.commercialUse ? 'attention' : 'incomplete',
      detail: usable
        ? `Activated for ${l.customerName ?? 'this pharmacy'}${l.expiresAt ? ` until ${l.expiresAt.slice(0, 10)}` : ' (lifetime)'}${l.mode === 'advisory' ? '; licensing is not enforced in this build' : ''}.`
        : `${l.state.replace(/_/g, ' ')}${l.mode === 'advisory' ? ' (not enforced in this build)' : ''}. Settings › Licence.`,
    });
    add({
      id: 'license_release',
      group: 'release',
      label: 'Licence enforcement',
      state: l.mode === 'enforce' ? 'unverified' : 'prohibited',
      detail:
        l.mode === 'enforce'
          ? 'Enforcing build: activation, renewal, recovery and emergency continuity must be verified on Windows (docs/M5_RELEASE_REVIEW.md).'
          : 'Advisory build: licences are shown but nothing is blocked, until the owner approves the commercial policy and Windows verification is done (docs/M5_RELEASE_REVIEW.md).',
    });
    add({
      id: 'license_support',
      group: 'release',
      label: 'Licence support contact',
      state: l.support.configured ? 'passed' : 'incomplete',
      detail: l.support.configured
        ? `${l.support.phone} · ${l.support.email} · ${l.support.hours}`
        : 'Not configured: set SUPPORT_CONTACT for this build before a commercial release (DECISIONS Q-79).',
    });
  }

  // --- Windows, hardware, cloud, release: never green from here ---
  add({
    id: 'windows',
    group: 'windows',
    label: 'Windows installation',
    state: 'windows_pending',
    detail:
      input.appInfo.isPackaged && input.appInfo.platform === 'win32'
        ? 'Installed build on Windows: complete docs/WINDOWS_VERIFICATION.md (runtime, DPAPI, backup restore W-57…W-63).'
        : `This is a ${input.appInfo.isPackaged ? 'packaged' : 'development'} build on ${input.appInfo.platform}. Windows verification has not been done (docs/WINDOWS_VERIFICATION.md).`,
  });
  add({
    id: 'scanner',
    group: 'hardware',
    label: 'Barcode scanner (iTech IT-5)',
    state: 'hardware_unverified',
    detail: 'Physical scanner not verified with this app (W-15…W-20).',
  });
  add({
    id: 'printer',
    group: 'hardware',
    label: 'Receipt printer (XP-T80Q)',
    state: 'hardware_unverified',
    detail: `Physical printing not verified (W-21…W-24, W-39…W-47). Current status: ${input.devices.printer.label}.`,
  });
  add({
    id: 'https',
    group: 'cloud',
    label: 'HTTPS staging',
    state: 'unverified',
    detail: input.sync.connection?.apiUrl.startsWith('https://')
      ? `Paired over HTTPS (${new URL(input.sync.connection.apiUrl).host}); staging not signed off (W-52).`
      : 'No HTTPS staging cloud has been verified (W-52, Q-49).',
  });
  add({
    id: 'cloud_backup',
    group: 'cloud',
    label: 'Cloud database backups',
    state: 'unverified',
    detail:
      'Managed PostgreSQL backups / point-in-time recovery and a test restore are operator tasks (Q-57, docs/DISASTER_RECOVERY.md).',
  });
  add({
    id: 'production',
    group: 'release',
    label: 'Production deployment',
    state: 'prohibited',
    detail:
      'Prohibited in this build: needs the items above, owner sign-off and the installer milestone.',
  });
  return { checkedAt: input.now.toISOString(), readyForProduction: false, items };
}
