import { CounterSection } from '../features/settings/CounterSection';
import { NotificationSettings } from '../features/settings/Notifications';
import { useAuth } from '../lib/auth';
import {
  Boxes,
  Star,
  Hash,
  Bell,
  RefreshCw,
  Building2,
  DatabaseBackup,
  Info,
  KeyRound,
  Network,
  Palette,
  Wallet,
  Printer,
  ReceiptText,
  ScanBarcode,
  ScrollText,
  UserRound,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { classifyBarcode } from '@pharmapro/domain';
import type { AppInfo, DeviceStatus, LocalDatabaseStatus } from '@pharmapro/contracts';
import { FormField } from '../components/FormField';
import { Notice } from '../components/Notice';
import { PageHeader } from '../components/PageHeader';
import { StatusIndicator } from '../components/StatusIndicator';
import { cx } from '../lib/cx';
import {
  ActivityLogSection,
  MyAccountSection,
  RecoveryPhraseCard,
  StockIntegrityCheck,
  UsersSection,
} from '../features/settings/AccountSections';
import {
  PharmacyProfileSection,
  PrinterSection,
  ReceiptLayoutSection,
} from '../features/settings/PrintingSections';
import { AppearanceSection } from '../features/settings/AppearanceSection';
import { UpdatesSection } from '../features/settings/UpdatesSection';
import { BackupSection, ReadinessChecklist } from '../features/settings/BackupSections';
import { OrganizationSection } from '../features/settings/OrganizationSection';
import { BrandingSection } from '../features/settings/BrandingSection';
import { ShiftSection } from '../features/lan/LanPanels';
import { LicenseSection } from '../features/licensing/LicensePanels';
import type { Loadable } from '../lib/useSystemStatus';

export type SettingsSection =
  | 'notifications'
  | 'account'
  | 'users'
  | 'activity'
  | 'organization'
  | 'branding'
  | 'shift'
  | 'profile'
  | 'racks'
  | 'numbering'
  | 'picks'
  | 'receipt'
  | 'scanner'
  | 'printer'
  | 'backup'
  | 'license'
  | 'updates'
  | 'about';

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: LucideIcon }> = [
  { id: 'account', label: 'My account', icon: UserRound },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'users', label: 'Users & roles', icon: Users },
  { id: 'activity', label: 'Activity log', icon: ScrollText },
  { id: 'shift', label: 'Shift & cash drawer', icon: Wallet },
  { id: 'organization', label: 'Organization & branch', icon: Network },
  { id: 'profile', label: 'Pharmacy profile', icon: Building2 },
  { id: 'branding', label: 'Appearance & branding', icon: Palette },
  { id: 'racks', label: 'Racks & shelves', icon: Boxes },
  { id: 'picks', label: 'Quick picks', icon: Star },
  { id: 'numbering', label: 'Receipt numbering', icon: Hash },
  { id: 'receipt', label: 'Receipt layout', icon: ReceiptText },
  { id: 'scanner', label: 'Barcode scanner', icon: ScanBarcode },
  { id: 'printer', label: 'Receipt printer', icon: Printer },
  { id: 'backup', label: 'Backup', icon: DatabaseBackup },
  { id: 'license', label: 'Licence', icon: KeyRound },
  { id: 'updates', label: 'Updates', icon: RefreshCw },
  { id: 'about', label: 'Diagnostics', icon: Info },
];

export function SettingsPage({
  section,
  onSection,
  app,
  database,
  devices,
  onDevicesChanged,
  onProfileChanged,
  onLicenseChanged,
}: {
  section: SettingsSection;
  onLicenseChanged?: () => void;
  onSection: (s: SettingsSection) => void;
  onDevicesChanged: () => void;
  onProfileChanged: () => void;
  app: Loadable<AppInfo>;
  database: Loadable<LocalDatabaseStatus>;
  devices: Loadable<DeviceStatus>;
}) {
  const { isAdmin } = useAuth();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Settings"
        description="Your account, staff, activity log, pharmacy profile, receipt printer, backup, licence and diagnostics."
      />
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Settings sections"
          className="m-3 mr-0 w-60 shrink-0 overflow-y-auto rounded-[16px] bg-surface p-3 shadow-md"
        >
          <ul className="space-y-0.5">
            {SECTIONS.filter(
              (s) => isAdmin || !['notifications', 'racks', 'picks', 'numbering'].includes(s.id),
            ).map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={s.id === section ? 'page' : undefined}
                  onClick={() => onSection(s.id)}
                  className={cx(
                    'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm',
                    s.id === section
                      ? 'bg-accent-50 font-medium text-accent-700'
                      : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
                  )}
                >
                  <s.icon aria-hidden className="size-4" />
                  {s.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="max-w-3xl space-y-4 px-6 py-5">
            {section === 'notifications' && isAdmin && <NotificationSettings />}
            {isAdmin && (section === 'racks' || section === 'picks' || section === 'numbering') && (
              <CounterSection key={section} section={section} />
            )}
            {section === 'profile' && <PharmacyProfileSection onSaved={onProfileChanged} />}
            {section === 'receipt' && <ReceiptLayoutSection onSaved={onDevicesChanged} />}
            {section === 'account' && (
              <div className="space-y-4">
                <MyAccountSection />
                {isAdmin && <RecoveryPhraseCard />}
              </div>
            )}
            {section === 'users' && <UsersSection />}
            {section === 'activity' && <ActivityLogSection />}
            {section === 'scanner' && <ScannerSection devices={devices} />}
            {section === 'printer' && <PrinterSection onChanged={onDevicesChanged} />}
            {section === 'backup' && <BackupSection />}
            {section === 'shift' && <ShiftSection />}
            {section === 'organization' && <OrganizationSection />}
            {section === 'branding' && (
              <>
                <AppearanceSection />
                <BrandingSection />
              </>
            )}
            {section === 'updates' && <UpdatesSection />}
            {section === 'license' && <LicenseSection onChanged={onLicenseChanged} />}
            {section === 'about' && (
              <>
                <DiagnosticsSection app={app} database={database} />
                <ReadinessChecklist />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SectionCard({
  title,
  status,
  children,
}: {
  title: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl bg-surface shadow-md">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {status}
      </div>
      <div className="space-y-4 px-5 py-4">{children}</div>
    </section>
  );
}

function ScannerSection({ devices }: { devices: Loadable<DeviceStatus> }) {
  const [value, setValue] = useState('');
  const [last, setLast] = useState<ReturnType<typeof classifyBarcode> | null>(null);
  const scanner = devices.state === 'loaded' ? devices.value.scanner : null;
  return (
    <SectionCard
      title="Barcode scanner"
      status={
        scanner && (
          <StatusIndicator
            state={scanner.state}
            label={scanner.label}
            className={
              scanner.state === 'ready'
                ? 'text-xs font-medium text-ok-700'
                : 'text-xs font-medium text-warn-700'
            }
          />
        )
      }
    >
      <p className="text-sm text-ink-subtle">{scanner?.detail ?? 'Reading scanner status…'}</p>
      <Notice title="Scanner input test">
        Click the box and scan a barcode. This shows exactly what the scanner typed and whether the
        check digit is valid. This test checks keyboard input only. It cannot verify 2D or GS1
        DataMatrix scanning.
      </Notice>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setLast(classifyBarcode(value));
          setValue('');
        }}
      >
        <FormField
          id="scanner-test"
          label="Scan here"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Waiting for scan…"
          autoComplete="off"
        />
      </form>
      {last && (
        <dl
          className="grid grid-cols-[9rem_1fr] gap-y-1 rounded-lg bg-surface-muted px-4 py-3 text-sm"
          aria-live="polite"
        >
          <dt className="text-ink-subtle">Received</dt>
          <dd className="font-mono break-all">{JSON.stringify(last.raw)}</dd>
          <dt className="text-ink-subtle">Looks like</dt>
          <dd>{last.kind === 'UNKNOWN' ? 'Unrecognized format' : last.kind}</dd>
          <dt className="text-ink-subtle">Check digit</dt>
          <dd>
            {last.kind.startsWith('GS1') || last.kind === 'UNKNOWN'
              ? 'Not applicable'
              : last.checkDigitValid
                ? 'Valid'
                : 'Invalid'}
          </dd>
        </dl>
      )}
    </SectionCard>
  );
}

function DiagnosticsSection({
  app,
  database,
}: {
  app: Loadable<AppInfo>;
  database: Loadable<LocalDatabaseStatus>;
}) {
  const rows: Array<[string, string]> = [];
  if (app.state === 'loaded') {
    rows.push(['App version', app.value.appVersion]);
    rows.push(['Electron', app.value.electronVersion]);
    rows.push(['Platform', app.value.platform]);
    rows.push(['Build', app.value.isPackaged ? 'Installed' : 'Development']);
  }
  if (database.state === 'loaded') {
    const db = database.value;
    rows.push(['Database file', db.path ?? 'Unknown']);
    if (db.state === 'ready') {
      rows.push(['Local database', 'Ready']);
      rows.push(['Journal mode', db.journalMode.toUpperCase()]);
      rows.push(['Foreign keys', db.foreignKeys ? 'Enforced' : 'OFF — problem']);
      rows.push(['SQLite', db.sqliteVersion]);
    } else if (db.state === 'remote') {
      rows.push(['Branch records', `On the main counter (${db.mainAddress}), ${db.branchName}`]);
      rows.push(['This counter', db.counterName]);
    } else {
      rows.push(['Problem', db.message]);
    }
  } else if (database.state === 'failed') {
    rows.push(['Database', database.message]);
  }
  return (
    <SectionCard title="Diagnostics">
      <dl className="divide-y divide-line text-sm" data-testid="diagnostics">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[10rem_1fr] gap-3 py-2">
            <dt className="text-ink-subtle">{k}</dt>
            <dd className="font-medium break-all text-ink" data-selectable>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <StockIntegrityCheck />
    </SectionCard>
  );
}
