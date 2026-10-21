import { useEffect, useState } from 'react';
import { fmt, get } from '../lib/api';
import type { AuditEvent } from '../lib/api';
import { Card } from '../ui';

export function AuditTable({ events }: { events: AuditEvent[] }) {
  return (
    <table className="w-full text-[13px]">
      <thead className="text-left text-xs text-ink-subtle">
        <tr>
          <th className="py-1 font-medium">When</th>
          <th className="font-medium">Who</th>
          <th className="font-medium">Action</th>
          <th className="font-medium">Licence / computer</th>
          <th className="font-medium">Details</th>
        </tr>
      </thead>
      <tbody>
        {events.map((e) => (
          <tr key={e.id} className="border-t border-line align-top">
            <td className="py-1 whitespace-nowrap">{fmt(e.at)}</td>
            <td>{e.by}</td>
            <td className="font-mono text-xs">{e.action}</td>
            <td className="font-mono text-xs">
              {e.licenseId}
              {e.deviceId && <span className="block">{e.deviceId}</span>}
            </td>
            <td className="max-w-80 text-xs break-words text-ink-subtle">
              {Object.keys(e.details).length ? JSON.stringify(e.details) : ''}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function AuditPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  useEffect(() => {
    let alive = true;
    get<{ events: AuditEvent[] }>('/vendor/v1/audit').then(
      (r) => alive && setEvents(r.events),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Audit log</h1>
      <p className="text-sm text-ink-subtle">
        Every licence change, activation, refusal and sign-in. It cannot be edited or deleted.
      </p>
      <Card>
        <AuditTable events={events} />
      </Card>
    </div>
  );
}
