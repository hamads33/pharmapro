import { useState } from 'react';
import { ApiError, post } from '../lib/api';
import { Button } from '../ui';
export function StaffSecurity({
  id,
  onMessage,
  onLink,
  onChanged,
}: {
  id: string;
  onMessage: (m: { ok: boolean; text: string }) => void;
  onLink: (link: string) => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <>
      {[
        { action: 'revoke_sessions', label: 'Revoke sessions' },
        { action: 'reset_password', label: 'Reset password' },
        { action: 'reset_mfa', label: 'Reset MFA' },
      ].map((item) => (
        <Button
          key={item.action}
          disabled={busy}
          onClick={async () => {
            const reason = window
              .prompt(
                `${item.label}: enter a reason and how you verified the staff member (recorded in audit).`,
              )
              ?.trim();
            if (!reason || reason.length < 3) return;
            if (
              item.action === 'reset_mfa' &&
              !window.confirm(
                'Reset this authenticator and revoke all sessions? They must enrol again.',
              )
            )
              return;
            setBusy(true);
            try {
              const r = await post<{ setupToken?: string }>(`/vendor/v1/staff/${id}/security`, {
                action: item.action,
                reason,
              });
              if (r.setupToken) onLink(`${window.location.origin}/#/setup/${r.setupToken}`);
              onMessage({
                ok: true,
                text: `${item.label} completed. Existing sessions have ended.`,
              });
              onChanged();
            } catch (e) {
              onMessage({
                ok: false,
                text: e instanceof ApiError ? e.message : 'Could not change staff security.',
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          {item.label}
        </Button>
      ))}
    </>
  );
}
