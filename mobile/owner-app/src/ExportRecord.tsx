import { useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';
import { Icon } from './Icon';
import { T } from './ui';
import { C } from './theme';
import { documentHtml, type OwnerRecord } from './ownerDocument';

// Browsers expose Save as PDF through the system dialog.
function saveInBrowser(html: string) {
  const popup = window.open('', '_blank');
  if (!popup) throw new Error('Popup blocked');
  popup.opener = null;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.onafterprint = () => popup.close();
  popup.focus();
  popup.print();
}

export function ExportRecord({ record }: { record: OwnerRecord }) {
  const web = Platform.OS === 'web';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  async function run() {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    try {
      const html = documentHtml(record);
      if (web) {
        saveInBrowser(html);
        return;
      }
      const [Print, Sharing, FS] = await Promise.all([
        import('expo-print'),
        import('expo-sharing'),
        import('expo-file-system'),
      ]);
      if (!(await Sharing.isAvailableAsync())) {
        setError('PDF sharing is unavailable on this device.');
        return;
      }
      const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
      try {
        await Sharing.shareAsync(uri, {
          mimeType: 'application/pdf',
          UTI: 'com.adobe.pdf',
          dialogTitle: 'Share owner report',
        });
      } finally {
        // Android may finish the chooser before the receiving app reads the URI.
        const remove = () => FS.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
        if (Platform.OS === 'android') setTimeout(() => void remove(), 60_000);
        else await remove();
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      if (!/cancel/i.test(message))
        setError(
          message === 'Popup blocked'
            ? 'Allow pop-ups for this dashboard to save a PDF.'
            : message === 'Incomplete document' || message.startsWith('Invalid ')
              ? 'This report is incomplete. Refresh the record and try again.'
              : 'Unable to export this report. Check your sharing service and try again.',
        );
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy }}
        accessibilityLabel={web ? 'Save PDF' : 'Share PDF'}
        disabled={busy}
        onPress={() => void run()}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 16,
          paddingVertical: 12,
          borderRadius: 18,
          backgroundColor: C.surface,
          opacity: pressed ? 0.55 : 1,
        })}
      >
        {busy ? (
          <ActivityIndicator size="small" color={C.ink} />
        ) : (
          <Icon name="file-text" size={19} />
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <T w="semibold" size={15}>
            {busy ? 'Preparing PDF…' : web ? 'Save PDF' : 'Share PDF'}
          </T>
          <T color={C.subtle} size={12}>
            {web
              ? 'Choose Save as PDF in the system dialog'
              : 'Owner report · Includes transaction details'}
          </T>
        </View>
        <Icon name={web ? 'download' : 'share'} size={17} />
      </Pressable>
      {!!error && (
        <T size={13} color={C.bad}>
          {error}
        </T>
      )}
    </View>
  );
}
