import { Dialog } from './Dialog';
import { Kbd } from './Kbd';
import { Notice } from './Notice';

const SHORTCUTS: Array<{ keys: string[]; action: string; note?: string }> = [
  { keys: ['F1'], action: 'Show this list' },
  { keys: ['F2'], action: 'Go to checkout and focus search' },
  { keys: ['↑', '↓'], action: 'Move through search results' },
  { keys: ['←', '→'], action: 'Change selling unit (box / strip / tablet)' },
  { keys: ['Enter'], action: 'Add highlighted item, or the scanned barcode' },
  { keys: ['F4'], action: 'Review payment', note: 'Completing a sale is not built yet' },
  { keys: ['F6'], action: 'Sales history' },
  { keys: ['Esc'], action: 'Close dialog, leave payment, or clear search' },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Keyboard shortcuts"
      description="Function keys work anywhere except while a dialog is open."
    >
      <Notice tone="preview" className="mb-3">
        Proposed key map — not yet approved by the pharmacy. Typing letters while nothing is focused
        on Checkout goes to the search box, so scanner input is not lost.
      </Notice>
      <table className="w-full text-sm">
        <caption className="sr-only">Keyboard shortcuts</caption>
        <tbody>
          {SHORTCUTS.map((s) => (
            <tr key={s.action} className="border-b border-line last:border-0">
              <td className="w-28 py-2 pr-3 align-top">
                <span className="flex gap-1">
                  {s.keys.map((k) => (
                    <Kbd key={k}>{k}</Kbd>
                  ))}
                </span>
              </td>
              <td className="py-2 text-ink">
                {s.action}
                {s.note && <span className="block text-xs text-ink-subtle">{s.note}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
