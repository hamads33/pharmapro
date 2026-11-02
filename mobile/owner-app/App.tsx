import {
  PlusJakartaSans_300Light,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  useFonts,
} from '@expo-google-fonts/plus-jakarta-sans';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { OwnerApi, OwnerMe } from './src/api';
import { Account } from './src/screens/Account';
import { Home } from './src/screens/Home';
import { Sales } from './src/screens/Sales';
import { SignIn } from './src/screens/SignIn';
import { Stock } from './src/screens/Stock';
import { C, R } from './src/theme';
import { T } from './src/ui';

void SplashScreen.preventAutoHideAsync();

type Tab = 'home' | 'sales' | 'stock' | 'account';
const TABS: Array<[Tab, string, string]> = [
  ['home', 'Home', '◉'],
  ['sales', 'Sales', '₨'],
  ['stock', 'Stock', '▦'],
  ['account', 'Account', '●'],
];

export default function App() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_300Light,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });
  useEffect(() => {
    if (fontsLoaded) void SplashScreen.hideAsync();
  }, [fontsLoaded]);
  if (!fontsLoaded) return null;
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const [session, setSession] = useState<{ api: OwnerApi; me: OwnerMe } | null>(null);
  const [tab, setTab] = useState<Tab>('home');

  // When the app comes back to the front, check the session is still valid (8 h limit).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !session) return;
      void session.api.me().then((me) => {
        if (!me) setSession(null);
      }).catch(() => undefined);
    });
    return () => sub.remove();
  }, [session]);

  const signOut = useCallback(() => {
    if (session) void session.api.logout().catch(() => undefined);
    setSession(null);
    setTab('home');
  }, [session]);

  if (!session) return <SignIn onDone={(api, me) => setSession({ api, me })} />;
  const { api, me } = session;
  return (
    <View style={{ flex: 1, backgroundColor: C.canvas }}>
      <View style={{ flex: 1 }} key={tab}>
        {tab === 'home' && <Home api={api} me={me} onOpenStock={() => setTab('stock')} />}
        {tab === 'sales' && <Sales api={api} />}
        {tab === 'stock' && <Stock api={api} />}
        {tab === 'account' && <Account api={api} me={me} onSignOut={signOut} />}
      </View>
      <TabBar tab={tab} onChange={setTab} />
    </View>
  );
}

/** Floating dark pill bar; the active tab's lavender highlight slides between items. */
function TabBar({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  const insets = useSafeAreaInsets();
  const [width, setWidth] = useState(0);
  const index = TABS.findIndex(([k]) => k === tab);
  const x = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    Animated.timing(x, {
      toValue: index,
      duration: 280,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [index, x]);
  const slot = width / TABS.length;
  return (
    <View style={[st.barWrap, { bottom: Math.max(insets.bottom, 12) + 4 }]} pointerEvents="box-none">
      <View style={st.bar} accessibilityRole="tablist" onLayout={(e) => setWidth(e.nativeEvent.layout.width - 12)}>
        {width > 0 && (
          <Animated.View
            style={[
              st.active,
              { width: slot, transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, slot] }) }] },
            ]}
          />
        )}
        {TABS.map(([k, label, icon]) => {
          const on = k === tab;
          return (
            <Pressable
              key={k}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: on }}
              onPress={() => onChange(k)}
              style={st.item}
            >
              <T w="bold" size={16} color={on ? C.night : '#9A9AB0'}>
                {icon}
              </T>
              <T w="semibold" size={11} color={on ? C.night : '#9A9AB0'}>
                {label}
              </T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  barWrap: { position: 'absolute', left: 16, right: 16 },
  bar: {
    flexDirection: 'row',
    backgroundColor: C.night,
    borderRadius: R.pill,
    padding: 6,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  active: { position: 'absolute', top: 6, left: 6, bottom: 6, borderRadius: R.pill, backgroundColor: C.accent },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, gap: 2 },
});
