import type { OrganizationStructure } from '@pharmapro/contracts';
import { Chip } from '../../components/Chip';
import { Notice } from '../../components/Notice';
import { useState } from 'react';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { CounterConnections } from '../lan/LanPanels';

const ROLE_LABEL: Record<NonNullable<OrganizationStructure['access']['role']>, string> = {
  org_admin: 'Organization administrator (all branches)',
  branch_manager: 'Branch manager',
  cashier: 'Cashier',
};

/**
 * Organization, this computer's branch and counters (M6A). Read-only here: branch and counter
 * administration screens, LAN pairing and transfers arrive with M6B–M6D.
 */
export function OrganizationSection() {
  const org = useIpcQuery('getOrganization', undefined);
  const [updated, setUpdated] = useState<OrganizationStructure | null>(null);
  if (org.status === 'error')
    return (
      <Notice tone="warning" title="Organization">
        {org.error.message}
      </Notice>
    );
  const s = updated ?? org.data;
  if (!s) return null;
  const local = s.branches.find((b) => b.id === s.localBranchId);
  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-line bg-surface" data-testid="organization">
        <div className="border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">Organization &amp; branch</h2>
        </div>
        <dl className="grid grid-cols-[12rem_1fr] gap-y-2 px-5 py-4 text-sm">
          <dt className="text-ink-subtle">Organization</dt>
          <dd>{s.organization.name}</dd>
          <dt className="text-ink-subtle">This computer’s branch</dt>
          <dd>
            {local ? `${local.name} (code ${local.code})` : '—'}{' '}
            <span className="text-ink-subtle">— receipt numbers start with this code</span>
          </dd>
          <dt className="text-ink-subtle">Your role here</dt>
          <dd>{s.access.role ? ROLE_LABEL[s.access.role] : 'Not authorised'}</dd>
          <dt className="text-ink-subtle">Counters</dt>
          <dd>
            <ul className="space-y-1">
              {s.counters
                .filter((c) => c.branchId === s.localBranchId)
                .map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2">
                    <span>
                      {c.name} (no. {c.code})
                    </span>
                    {c.kind === 'main' && (
                      <Chip tone="accent">Main PC — keeps the branch records</Chip>
                    )}
                    {c.isLocal && <Chip>This computer</Chip>}
                    {c.status !== 'active' && (
                      <Chip tone={c.status === 'revoked' ? 'danger' : 'warn'}>
                        {c.status === 'pending' ? 'Not connected yet' : 'Revoked'}
                      </Chip>
                    )}
                  </li>
                ))}
            </ul>
          </dd>
          {s.branches.length > 1 && (
            <>
              <dt className="text-ink-subtle">Other branches</dt>
              <dd>
                {s.branches
                  .filter((b) => !b.isLocal)
                  .map((b) => `${b.name} (${b.code}${b.status === 'inactive' ? ', inactive' : ''})`)
                  .join(', ')}
              </dd>
            </>
          )}
        </dl>
        <p className="border-t border-line px-5 py-3 text-[13px] text-ink-subtle">
          This computer keeps the records for its branch.
        </p>
      </section>
      <CounterConnections org={s} onChanged={setUpdated} />
    </div>
  );
}
