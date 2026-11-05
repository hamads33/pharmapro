import { ArrowRight, Building2, KeyRound, Monitor, CalendarClock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, get, fmtDate } from '../lib/api';
import { Card, Message, Pill } from '../ui';
interface Overview {
  customers: number;
  activeLicenses: number;
  activeComputers: number;
  renewalsDue: number;
  recentCustomers: Array<{
    id: string;
    businessName: string;
    city: string;
    status: string;
    createdAt: string;
  }>;
}
export function OverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void get<Overview>('/vendor/v1/overview').then(
      (r) => {
        if (alive) setData(r);
      },
      (e) => {
        if (alive) setError(e instanceof ApiError ? e.message : 'Could not load overview.');
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-accent-600">
          Your business at a glance
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Platform overview</h1>
        <p className="mt-2 text-sm text-ink-subtle">
          Customers, licences and computers across your pharmacy network.
        </p>
      </div>
      {error && <Message m={{ ok: false, text: error }} />}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Customer pharmacies', key: 'customers', icon: Building2, path: '/customers' },
          { label: 'Active licences', key: 'activeLicenses', icon: KeyRound, path: '/customers' },
          {
            label: 'Paired computers',
            key: 'activeComputers',
            icon: Monitor,
            path: '/deployments',
          },
          {
            label: 'Renewals in 30 days',
            key: 'renewalsDue',
            icon: CalendarClock,
            path: '/customers',
          },
        ].map((tile) => (
          <a
            key={tile.key}
            href={`#${tile.path}`}
            className="rounded-2xl border border-line bg-surface p-5 shadow-sm transition hover:border-accent-600"
          >
            <div className="flex items-center justify-between text-ink-subtle">
              <span className="text-sm">{tile.label}</span>
              <tile.icon className="size-5 text-accent-600" aria-hidden />
            </div>
            <p className="mt-4 text-3xl font-semibold tabular-nums">
              {data
                ? data[
                    tile.key as keyof Pick<
                      Overview,
                      'customers' | 'activeLicenses' | 'activeComputers' | 'renewalsDue'
                    >
                  ]
                : '—'}
            </p>
          </a>
        ))}
      </div>
      <Card title="Recently added pharmacies">
        <div className="divide-y divide-line">
          {data?.recentCustomers.map((c) => (
            <a href={`#/customer/${c.id}`} key={c.id} className="flex items-center gap-3 py-4">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-50 text-accent-700">
                <Building2 className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{c.businessName}</p>
                <p className="text-xs text-ink-subtle">
                  {c.city || 'City not set'} · {fmtDate(c.createdAt)}
                </p>
              </div>
              <Pill value={c.status} />
              <ArrowRight className="size-4 text-ink-subtle" aria-hidden />
            </a>
          ))}
          {data?.recentCustomers.length === 0 && (
            <p className="py-6 text-sm text-ink-subtle">
              No pharmacies yet. Add your first customer to get started.
            </p>
          )}
          {!data && !error && (
            <p className="py-6 text-sm text-ink-subtle" role="status">
              Loading your platform…
            </p>
          )}
        </div>
        <a
          href="#/customers"
          className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-accent-700"
        >
          View all customers
          <ArrowRight className="size-4" aria-hidden />
        </a>
      </Card>
    </div>
  );
}
