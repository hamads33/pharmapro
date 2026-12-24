import { ScrollView, StyleSheet, View } from 'react-native';
import type { OwnerApi, OwnerMe } from '../api';
import { freshnessLabel, relative } from '../format';
import { C, R } from '../theme';
import { Badge, Button, Card, FadeIn, GradientCard, T } from '../ui';
import { useLoad } from '../useLoad';

export function Account({
  api,
  me,
  onSignOut,
}: {
  api: OwnerApi;
  me: OwnerMe;
  onSignOut: () => void;
}) {
  const sync = useLoad(() => api.sync(), [api]);
  const f = sync.data ? freshnessLabel(sync.data.freshness) : null;
  return (
    <ScrollView contentContainerStyle={st.page}>
      <FadeIn>
        <T w="light" size={34}>
          Account
        </T>
      </FadeIn>
      <FadeIn delay={60}>
        <GradientCard kind="lavender" style={{ borderRadius: R.xl, padding: 22, gap: 6 }}>
          <View style={st.avatar}>
            <T w="bold" size={20} color={C.white}>
              {me.account.displayName.slice(0, 1).toUpperCase()}
            </T>
          </View>
          <T w="semibold" size={22} color={C.night}>
            {me.account.displayName}
          </T>
          <T color="#44403C">{me.account.email}</T>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
            <Badge tone={me.mfa.enabled ? 'ok' : 'warn'}>
              {me.mfa.enabled ? 'Two-step verification on' : 'Two-step verification off'}
            </Badge>
          </View>
        </GradientCard>
      </FadeIn>
      <FadeIn delay={120}>
        <Card style={{ gap: 10 }}>
          <T w="semibold" size={16}>
            Checkout computer
          </T>
          {f && <Badge tone={f.tone}>{f.text}</Badge>}
          {sync.data && (
            <>
              <T color={C.muted}>{sync.data.freshness.detail}</T>
              <T size={12} color={C.subtle}>
                Last data{' '}
                {sync.data.freshness.lastBatchAt
                  ? relative(sync.data.freshness.lastBatchAt)
                  : 'never'}{' '}
                ·{' '}
                {sync.data.freshness.lastReconciliation
                  ? sync.data.freshness.lastReconciliation.matched
                    ? 'last check matched'
                    : 'last check found differences'
                  : 'not checked yet'}
              </T>
            </>
          )}
          {sync.data && (
            <>
              <T w="semibold">Last accepted event #{sync.data.freshness.acceptedThroughSeq}</T>
              <T color={C.muted}>
                {sync.data.freshness.initialSyncComplete
                  ? 'Initial sync complete'
                  : 'Initial sync in progress'}
              </T>
              {sync.data.problems?.map((msg, i) => (
                <T key={i} color={C.bad}>
                  {msg}
                </T>
              ))}
            </>
          )}
          <Button label="Check connection" kind="ghost" busy={sync.busy} onPress={sync.reload} />
          {sync.error && <T color={C.bad}>{sync.error}</T>}
        </Card>
      </FadeIn>
      <FadeIn delay={180}>
        <Card style={{ gap: 6 }}>
          <T w="semibold" size={16}>
            Read only
          </T>
          <T color={C.muted}>
            This app shows figures sent by the pharmacy's checkout computer. Prices, stock and sales
            can only be changed at the pharmacy. Change your password or two-step verification in
            the web dashboard.
          </T>
          <T size={12} color={C.subtle} style={{ marginTop: 6 }}>
            Server {api.baseUrl}
          </T>
        </Card>
      </FadeIn>
      <Button label="Sign out" onPress={onSignOut} />
    </ScrollView>
  );
}

const st = StyleSheet.create({
  page: { padding: 18, paddingTop: 16, paddingBottom: 36, gap: 14 },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 18,
    backgroundColor: C.night,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
});
