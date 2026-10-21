import {
  Building2,
  DatabaseBackup,
  Info,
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
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import { Notice } from '../components/Notice';
import { PageHeader } from '../components/PageHeader';
import { StatusIndicator } from '../components/StatusIndicator';
import { cx } from '../lib/cx';
import {
  ActivityLogSection,
  MyAccountSection,
  StockIntegrityCheck,
  UsersSection,
} from '../features/settings/AccountSections';
import type { Loadable } from '../lib/useSystemStatus';

export type SettingsSection =
  | 'account'
  | 'users'
  | 'activity'
  | 'profile'
  | 'receipt'
  | 'scanner'
  | 'printer'
  | 'backup'
  | 'about';

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: LucideIcon }> = [
  { id: 'account', label: 'My account', icon: UserRound },
  { id: 'users', label: 'Users & roles', icon: Users },
  { id: 'activity', label: 'Activity log', icon: ScrollText },
  { id: 'profile', label: 'Pharmacy profile', icon: Building2 },
  { id: 'receipt', label: 'Receipt', icon: ReceiptText },
  { id: 'scanner', label: 'Barcode scanner', icon: ScanBarcode },
  { id: 'printer', label: 'Receipt printer', icon: Printer },
  { id: 'backup', label: 'Backup', icon: DatabaseBackup },
  { id: 'about', label: 'Diagnostics', icon: Info },
];

export function SettingsPage({
  section,
  onSection,
  app,
  database,
  devices,
}: {
  section: SettingsSection;
  onSection: (s: SettingsSection) => void;
  app: Loadable<AppInfo>;
  database: Loadable<LocalDatabaseStatus>;
  devices: Loadable<DeviceStatus>;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Settings"
        description="Your account, staff, activity log, devices and diagnostics."
      />
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Settings sections"
          className="w-56 shrink-0 overflow-y-auto border-r border-line bg-surface p-2"
        >
          <ul className="space-y-0.5">
            {SECTIONS.map((s) => (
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
            {section === 'profile' && <ProfileSection />}
            {section === 'receipt' && <ReceiptSection />}
            {section === 'account' && <MyAccountSection />}
            {section === 'users' && <UsersSection />}
            {section === 'activity' && <ActivityLogSection />}
            {section === 'scanner' && <ScannerSection devices={devices} />}
            {section === 'printer' && <PrinterSection devices={devices} />}
            {section === 'backup' && (
              <Placeholder title="Backup" milestone="M4">
                Consistent snapshots of the local database to a chosen location, with a tested
                restore procedure. Cloud sync is not a backup.
              </Placeholder>
            )}
            {section === 'about' && <DiagnosticsSection app={app} database={database} />}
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
    <section className="rounded-xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {status}
      </div>
      <div className="space-y-4 px-5 py-4">{children}</div>
    </section>
  );
}

function Placeholder({
  title,
  milestone,
  children,
}: {
  title: string;
  milestone: string;
  children: ReactNode;
}) {
  return (
    <SectionCard
      title={title}
      status={
        <span className="text-xs font-medium text-warn-700">Not yet implemented · {milestone}</span>
      }
    >
      <p className="text-sm text-ink-subtle">{children}</p>
    </SectionCard>
  );
}

function ProfileSection() {
  return (
    <SectionCard
      title="Pharmacy profile"
      status={<span className="text-xs font-medium text-warn-700">Not yet implemented · M1</span>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Pharmacy name"
          placeholder="As printed on receipts"
          disabled
          className="sm:col-span-2"
        />
        <FormField label="Phone" placeholder="03xx-xxxxxxx" disabled />
        <FormField
          label="Licence number"
          placeholder="Pending D-01"
          disabled
          hint="Licence type depends on province (D-01)."
        />
        <FormField label="Address" placeholder="Street, city" disabled className="sm:col-span-2" />
      </div>
      <div className="flex justify-end">
        <Button variant="primary" disabled>
          Save profile
        </Button>
      </div>
    </SectionCard>
  );
}

function ReceiptSection() {
  return (
    <SectionCard
      title="Receipt layout"
      status={<span className="text-xs font-medium text-warn-700">Not yet implemented · M2B</span>}
    >
      <p className="text-sm text-ink-subtle">
        80 mm paper is recommended but not confirmed (D-05). Urdu/bilingual receipts are pending
        D-13. Tax lines depend on FBR applicability (D-02).
      </p>
      <div className="mx-auto w-72 rounded-md border border-dashed border-line-strong bg-surface-muted p-4 font-mono text-[11px] leading-4 text-ink-muted">
        <p className="text-center font-semibold">SAMPLE — NOT A RECEIPT</p>
        <p className="text-center">[Pharmacy name]</p>
        <p className="text-center">[Address · Phone]</p>
        <p className="my-1 border-t border-dashed border-line-strong" />
        <p>Receipt [number] · [date time]</p>
        <p className="my-1 border-t border-dashed border-line-strong" />
        <p>[Medicine strength]</p>
        <p className="flex justify-between">
          <span>[qty] x [unit] @ [price]</span>
          <span>[total]</span>
        </p>
        <p className="my-1 border-t border-dashed border-line-strong" />
        <p className="flex justify-between font-semibold">
          <span>TOTAL</span>
          <span>[Rs]</span>
        </p>
        <p className="flex justify-between">
          <span>Cash / Change</span>
          <span>[Rs] / [Rs]</span>
        </p>
      </div>
    </SectionCard>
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
            className="text-xs font-medium text-warn-700"
          />
        )
      }
    >
      <p className="text-sm text-ink-subtle">{scanner?.detail ?? 'Reading scanner status…'}</p>
      <Notice title="Scanner input test">
        Click the box and scan a barcode. This shows exactly what the scanner typed and whether the
        check digit is valid. It does not certify the scanner; 2D / GS1 DataMatrix decoding is
        pending D-04.
      </Notice>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setLast(classifyBarcode(value));
          setValue('');
        }}
      >
        <FormField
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

function PrinterSection({ devices }: { devices: Loadable<DeviceStatus> }) {
  const printer = devices.state === 'loaded' ? devices.value.printer : null;
  return (
    <SectionCard
      title="Receipt printer"
      status={
        printer && (
          <StatusIndicator
            state={printer.state}
            label={printer.label}
            className="text-xs font-medium text-ink-muted"
          />
        )
      }
    >
      <p className="text-sm text-ink-subtle">{printer?.detail ?? 'Reading printer status…'}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled>
          Choose printer
        </Button>
        <Button variant="secondary" disabled>
          Print test receipt
        </Button>
        <span className="text-xs text-ink-subtle">
          Available once printing is built (M2B) and a printer is chosen. Sales already save their
          receipts as pending print jobs.
        </span>
      </div>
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
    rows.push(['App version', `${app.value.appVersion} (${app.value.milestone})`]);
    rows.push(['Electron', app.value.electronVersion]);
    rows.push(['Platform', app.value.platform]);
    rows.push(['Build', app.value.isPackaged ? 'Installed' : 'Development']);
  }
  if (database.state === 'loaded') {
    const db = database.value;
    rows.push(['Database file', db.path ?? 'Unknown']);
    if (db.state === 'ready') {
      rows.push([
        'Schema version',
        `v${db.schemaVersion} · ${db.appliedMigrations.map((m) => `${m.version} ${m.name}`).join(', ')}`,
      ]);
      rows.push(['Journal mode', db.journalMode.toUpperCase()]);
      rows.push(['Foreign keys', db.foreignKeys ? 'Enforced' : 'OFF — problem']);
      rows.push(['SQLite', db.sqliteVersion]);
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
