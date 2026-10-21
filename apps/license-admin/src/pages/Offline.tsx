import { useState } from 'react';
import { ApiError, downloadLicense, post } from '../lib/api';
import { Area, Button, Card, Field, Message } from '../ui';

/** Offline activation: answer a pharmacy's request text with a signed licence file. */
export function OfflinePage({ canWrite }: { canWrite: boolean }) {
  const [request, setRequest] = useState('');
  const [licenseId, setLicenseId] = useState('');
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-xl font-semibold">Offline activation</h1>
      <Card>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-muted">
          <li>Confirm who the customer is and which licence the computer should get.</li>
          <li>Paste the activation request text (starts with “PPRQ1.”) the pharmacy sent you.</li>
          <li>Send the downloaded .pplic file back. It works only on that computer.</li>
        </ol>
        {!canWrite && (
          <Message m={{ ok: false, text: 'Your role is read-only: ask a licensing admin.' }} />
        )}
        <Area label="Activation request" value={request} onChange={setRequest} rows={5} mono />
        <Field
          label="Licence id (needed when the request has no licence key)"
          value={licenseId}
          onChange={setLicenseId}
          placeholder="lic_…"
          mono
        />
        <Button
          variant="primary"
          disabled={!canWrite || !request.trim()}
          onClick={async () => {
            setM(null);
            try {
              const r = await post<{ license: { payload: string }; reused: boolean }>(
                '/vendor/v1/offline-activations',
                {
                  request: request.trim(),
                  ...(licenseId.trim() ? { licenseId: licenseId.trim() } : {}),
                },
              );
              downloadLicense(r.license, `PharmaPro-licence-${Date.now()}`);
              setM({
                ok: true,
                text: r.reused
                  ? 'This request was already answered; the same licence file was downloaded again.'
                  : 'Licence file created and downloaded. Send it to the pharmacy.',
              });
            } catch (err) {
              setM({
                ok: false,
                text: err instanceof ApiError ? err.message : 'Could not create the licence file.',
              });
            }
          }}
        >
          Create licence file
        </Button>
        <Message m={m} />
      </Card>
    </div>
  );
}
