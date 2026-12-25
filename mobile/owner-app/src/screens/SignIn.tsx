import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { ApiError, OwnerApi, normaliseServer } from '../api';
import type { OwnerMe } from '../api';
import { C, F, R } from '../theme';
import { Button, FadeIn, GradientCard, T } from '../ui';

const KEY = 'pharmapro.owner.signin';

/** Sign in with the owner web dashboard account; two-step code when the account has one. */
export function SignIn({ onDone }: { onDone: (api: OwnerApi, me: OwnerMe) => void }) {
  const [server, setServer] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [mfa, setMfa] = useState<{ api: OwnerApi; challenge: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    // Only the server address and e-mail are remembered (never the password).
    SecureStore.getItemAsync(KEY)
      .then((v) => {
        if (!v) return;
        const saved = JSON.parse(v) as { server: string; email: string };
        setServer(saved.server);
        setEmail(saved.email);
      })
      .catch(() => undefined);
  }, []);

  const submit = async () => {
    setMessage(null);
    setBusy(true);
    try {
      if (mfa) {
        const me = await mfa.api.verifyMfa(mfa.challenge, code);
        onDone(mfa.api, me);
        return;
      }
      let base: string;
      try {
        base = normaliseServer(server);
      } catch {
        setMessage(
          'Enter the HTTPS dashboard address only, for example https://pharmapro.example.pk',
        );
        return;
      }
      const api = new OwnerApi(base);
      const r = await api.login(email.trim(), password);
      await SecureStore.setItemAsync(
        KEY,
        JSON.stringify({ server: base, email: email.trim() }),
      ).catch(() => undefined);
      if (r.kind === 'mfa') setMfa({ api, challenge: r.challenge });
      else onDone(api, r.me);
    } catch (e) {
      setMessage(e instanceof ApiError ? e.message : 'Sign-in failed. Try again.');
    } finally {
      setBusy(false);
      setPassword('');
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: C.canvas }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={{ padding: 18, paddingTop: 24, gap: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        <FadeIn>
          <GradientCard
            kind="night"
            style={{
              padding: 26,
              borderRadius: R.xl,
              minHeight: 205,
              justifyContent: 'space-between',
            }}
          >
            <View style={st.logo}>
              <T w="bold" size={18} color={C.night}>
                P
              </T>
            </View>
            <View>
              <T w="light" size={34} color={C.white}>
                PharmaPro
              </T>
              <T w="semibold" size={34} color={C.white}>
                Owner
              </T>
              <T size={13} color="#A8A29E" style={{ marginTop: 8 }}>
                Review sales, inventory and purchasing with your owner account.
              </T>
            </View>
          </GradientCard>
        </FadeIn>
        <FadeIn delay={120} style={st.form}>
          {mfa ? (
            <>
              <T w="semibold" size={18}>
                Two-step verification
              </T>
              <T color={C.muted}>
                Enter the 6-digit code from your authenticator app, or a recovery code.
              </T>
              <Field label="Code" value={code} onChange={setCode} autoFocus />
            </>
          ) : (
            <>
              <T w="semibold" size={18}>
                Sign in
              </T>
              <Field
                label="Dashboard address"
                value={server}
                onChange={setServer}
                placeholder="pharmapro.example.pk"
                keyboard="url"
              />
              <Field label="E-mail" value={email} onChange={setEmail} keyboard="email-address" />
              <Field label="Password" value={password} onChange={setPassword} secure />
            </>
          )}
          {message && (
            <View accessibilityRole="alert" style={st.alert}>
              <T w="medium" size={13} color={C.bad}>
                {message}
              </T>
            </View>
          )}
          <Button label={mfa ? 'Verify' : 'Sign in'} busy={busy} onPress={() => void submit()} />
          {mfa && (
            <Button
              label="Back"
              kind="ghost"
              onPress={() => {
                setMfa(null);
                setCode('');
              }}
            />
          )}
        </FadeIn>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  secure,
  keyboard = 'default',
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  secure?: boolean;
  keyboard?: 'default' | 'email-address' | 'url' | 'number-pad';
  autoFocus?: boolean;
}) {
  return (
    <View style={{ gap: 6 }}>
      <T w="medium" size={13} color={C.muted}>
        {label}
      </T>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={C.subtle}
        secureTextEntry={secure}
        keyboardType={keyboard}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        style={st.input}
      />
    </View>
  );
}

const st = StyleSheet.create({
  logo: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: C.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  form: { backgroundColor: C.surface, borderRadius: R.xl, padding: 20, gap: 14 },
  input: {
    height: 50,
    borderRadius: R.sm + 2,
    backgroundColor: C.canvas,
    paddingHorizontal: 16,
    fontFamily: F.medium,
    fontSize: 15,
    color: C.ink,
  },
  alert: { backgroundColor: C.badSoft, borderRadius: R.sm, padding: 12 },
});
