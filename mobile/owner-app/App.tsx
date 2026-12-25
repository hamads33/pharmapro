import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { AppState, BackHandler, Pressable, View, ScrollView } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { OwnerApi, OwnerMe } from './src/api';
import type { RangeId } from './src/format';
import { Demands } from './src/screens/Demands';
import { Notifications } from './src/screens/Notifications';
import { Home } from './src/screens/Home';
import { Sales } from './src/screens/Sales';
import { Stock } from './src/screens/Stock';
import { Reports, Purchasing } from './src/screens/Business';
import { Account } from './src/screens/Account';
import { SignIn } from './src/screens/SignIn';
import { C } from './src/theme';
import { Card, T } from './src/ui';
import { Icon, type IconName } from './src/Icon';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);
const tabs: [string, string, IconName][] = [
  ['home', 'Overview', 'grid'],
  ['sales', 'Sales', 'shopping-bag'],
  ['stock', 'Stock', 'box'],
  ['reports', 'Reports', 'bar-chart-2'],
  ['more', 'More', 'menu'],
];
const groups: [string, [string, string, IconName][]][] = [
  [
    'Purchasing',
    [
      ['demands', 'Supplier demands', 'clipboard'],
      ['purchases', 'Purchase invoices', 'file-text'],
      ['suppliers', 'Suppliers', 'truck'],
    ],
  ],
  [
    'Sales & inventory',
    [
      ['returns', 'Returns & refunds', 'corner-up-left'],
      ['held', 'Held stock', 'archive'],
      ['movements', 'Stock movements', 'repeat'],
      ['expiring', 'Expiry watch', 'clock'],
    ],
  ],
  [
    'Preferences',
    [
      ['notifications', 'Alerts & reminders', 'bell'],
      ['account', 'Account & sync', 'user'],
    ],
  ],
];
export default function App() {
  const [ready, error] = useFonts({
    Outfit_300Light: require('./assets/Outfit-300.ttf'),
    Outfit_400Regular: require('./assets/Outfit-400.ttf'),
    Outfit_500Medium: require('./assets/Outfit-500.ttf'),
    Outfit_600SemiBold: require('./assets/Outfit-600.ttf'),
    Outfit_700Bold: require('./assets/Outfit-700.ttf'),
    Feather: require('./assets/Feather.ttf'),
  });
  useEffect(() => {
    if (ready || error) void SplashScreen.hideAsync();
  }, [ready, error]);
  if (!ready && !error) return null;
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={{ flex: 1, backgroundColor: C.canvas }}>
        <Main />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
function Main() {
  const [session, setSession] = useState<{ api: OwnerApi; me: OwnerMe } | null>(null);
  const [range, setRange] = useState<RangeId>('30d');
  const [history, setHistory] = useState(['home']);
  const page = history[history.length - 1] ?? 'home';
  const reset = useCallback(() => {
    setSession(null);
    setRange('30d');
    setHistory(['home']);
  }, []);
  const open = (next: string) => setHistory((h) => (next === h[h.length - 1] ? h : [...h, next]));
  const back = () => setHistory((h) => h.slice(0, -1));
  useEffect(() => {
    if (!session) return;
    const { api } = session;
    api.onExpired = reset;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active')
        void api
          .me()
          .then((next) => {
            if (next) setSession((s) => (s?.api === api ? { api, me: next } : s));
          })
          .catch(() => undefined);
    });
    return () => {
      api.onExpired = undefined;
      sub.remove();
    };
  }, [session?.api, reset]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (history.length <= 1) return false;
      back();
      return true;
    });
    return () => sub.remove();
  }, [history]);
  if (!session) return <SignIn onDone={(api, me) => setSession({ api, me })} />;
  const { api, me } = session;
  const active = ['low', 'out', 'expiring', 'expired', 'movements'].includes(page)
    ? 'stock'
    : ['returns', 'held'].includes(page)
      ? 'sales'
      : tabs.some((t) => t[0] === page)
        ? page
        : 'more';
  const signOut = () => {
    api.onExpired = undefined;
    void api.logout().catch(() => undefined);
    reset();
  };
  return (
    <View style={{ flex: 1, width: '100%', maxWidth: 780, alignSelf: 'center' }}>
      {(history.length > 2 || (history.length === 2 && !tabs.some((t) => t[0] === page))) && (
        <Pressable
          accessibilityRole="button"
          onPress={back}
          style={{
            flexDirection: 'row',
            paddingHorizontal: 16,
            alignItems: 'center',
            gap: 6,
            minHeight: 44,
          }}
        >
          <Icon name="arrow-left" size={17} />
          <T w="semibold">Back</T>
        </Pressable>
      )}
      <View key={page} style={{ flex: 1 }}>
        {page === 'home' ? (
          <Home range={range} setRange={setRange} api={api} me={me} open={open} />
        ) : active === 'sales' ? (
          <Sales range={range} setRange={setRange} api={api} initial={page} />
        ) : active === 'stock' ? (
          <Stock api={api} initial={page} />
        ) : page === 'reports' ? (
          <Reports initial={range} api={api} me={me} />
        ) : page === 'demands' ? (
          <Demands api={api} me={me} />
        ) : page === 'notifications' ? (
          <Notifications api={api} me={me} />
        ) : page === 'account' ? (
          <Account api={api} me={me} onSignOut={signOut} />
        ) : page === 'purchases' || page === 'suppliers' ? (
          <Purchasing api={api} initial={page} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 18, gap: 16 }}>
            <T size={30} w="semibold">
              More
            </T>
            {groups.map(([title, links]) => (
              <View key={title} style={{ gap: 8 }}>
                <T w="medium" color={C.subtle}>
                  {title}
                </T>
                <Card style={{ paddingVertical: 0 }}>
                  {links.map(([route, label, icon], i) => (
                    <Pressable
                      key={route}
                      accessibilityRole="button"
                      onPress={() => open(route)}
                      style={({ pressed }) => ({
                        opacity: pressed ? 0.55 : 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 14,
                        minHeight: 58,
                        borderTopColor: C.line,
                        borderTopWidth: i ? 1 : 0,
                      })}
                    >
                      <Icon name={icon} />
                      <T size={16} w="medium" style={{ flex: 1 }}>
                        {label}
                      </T>
                      <Icon name="chevron-right" color={C.subtle} size={18} />
                    </Pressable>
                  ))}
                </Card>
              </View>
            ))}
            <T color={C.subtle}>Signed in as {me.account.displayName} · Owner access</T>
          </ScrollView>
        )}
      </View>
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: 'row',
          backgroundColor: C.surface,
          borderTopWidth: 1,
          borderColor: C.line,
          paddingVertical: 7,
          paddingHorizontal: 5,
        }}
      >
        {tabs.map(([key, label, icon]) => (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: active === key }}
            onPress={() => setHistory(key === 'home' ? ['home'] : ['home', key])}
            style={{
              flex: 1,
              gap: 3,
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: 54,
            }}
          >
            <View
              style={{
                borderRadius: 22,
                paddingVertical: 3,
                paddingHorizontal: 15,
                backgroundColor: key === active ? C.ink : 'transparent',
              }}
            >
              <Icon name={icon} size={19} color={key === active ? C.white : C.subtle} />
            </View>
            <T
              w={active === key ? 'semibold' : 'regular'}
              size={12}
              color={active === key ? C.ink : C.subtle}
            >
              {label}
            </T>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
