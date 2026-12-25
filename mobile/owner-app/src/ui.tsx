import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { StyleProp, TextStyle, ViewStyle } from 'react-native';
import { C, F, GRADIENTS, R, shadow } from './theme';

export function T({
  children,
  style,
  w = 'regular',
  size = 14,
  color = C.ink,
  lines,
}: {
  children: ReactNode;
  style?: StyleProp<TextStyle>;
  w?: keyof typeof F;
  size?: number;
  color?: string;
  lines?: number;
}) {
  return (
    <Text
      numberOfLines={lines}
      style={[
        { fontFamily: F[w], fontSize: size, color, letterSpacing: size >= 26 ? -0.6 : 0 },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** Fades and lifts its children in once, for a smooth, premium entrance. */
export function FadeIn({
  children,
  delay = 0,
  style,
}: {
  children: ReactNode;
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, {
      toValue: 1,
      duration: 160,
      delay: Math.min(60, delay),
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [v, delay]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: v,
          transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function GradientCard({
  kind,
  children,
  style,
}: {
  kind: keyof typeof GRADIENTS;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <LinearGradient
      colors={GRADIENTS[kind] as unknown as [string, string]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[s.gradient, style]}
    >
      {children}
    </LinearGradient>
  );
}

export function Pill({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [
        s.pill,
        active && s.pillOn,
        pressed && { transform: [{ scale: 0.96 }] },
      ]}
    >
      <T w="semibold" size={13} color={active ? C.white : C.muted}>
        {label}
      </T>
    </Pressable>
  );
}

export function Segmented<K extends string>({
  value,
  options,
  onChange,
}: {
  value: K;
  options: Array<[K, string]>;
  onChange: (k: K) => void;
}) {
  return (
    <View style={s.segment} accessibilityRole="tablist">
      {options.map(([k, label]) => (
        <Pill key={k} label={label} active={k === value} onPress={() => onChange(k)} />
      ))}
    </View>
  );
}

export function Badge({
  tone,
  children,
}: {
  tone: 'ok' | 'warn' | 'bad' | 'accent';
  children: ReactNode;
}) {
  const map = {
    ok: [C.okSoft, C.ok],
    warn: [C.warnSoft, C.warn],
    bad: [C.badSoft, C.bad],
    accent: [C.accentSoft, C.accentInk],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={[s.badge, { backgroundColor: bg }]}>
      <T w="semibold" size={11} color={fg}>
        {children}
      </T>
    </View>
  );
}

export function Button({
  label,
  onPress,
  busy,
  kind = 'primary',
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  kind?: 'primary' | 'ghost';
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        kind === 'ghost' && s.buttonGhost,
        pressed && { transform: [{ scale: 0.98 }], opacity: 0.92 },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={kind === 'primary' ? C.white : C.ink} />
      ) : (
        <T w="semibold" size={15} color={kind === 'primary' ? C.white : C.ink}>
          {label}
        </T>
      )}
    </Pressable>
  );
}

/** Vertical bars that grow in from the bottom; the last bar (latest day) is highlighted. */
export function Bars({
  values,
  labels,
  height = 120,
}: {
  values: number[];
  labels?: string[];
  height?: number;
}) {
  const grow = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    grow.setValue(0);
    Animated.timing(grow, {
      toValue: 1,
      duration: 650,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [grow, values]);
  const max = Math.max(1, ...values);
  return (
    <View>
      <View style={[s.bars, { height }]}>
        {values.map((v, i) => (
          <View key={i} style={s.barSlot}>
            <Animated.View
              style={{
                width: '70%',
                borderRadius: 6,
                backgroundColor: i === values.length - 1 ? C.accent : C.accentSoft,
                height: grow.interpolate({
                  inputRange: [0, 1],
                  outputRange: [2, Math.max(2, (v / max) * height)],
                }),
              }}
            />
          </View>
        ))}
      </View>
      {labels && (
        <View style={s.barLabels}>
          <T size={11} color={C.subtle}>
            {labels[0]}
          </T>
          <T size={11} color={C.subtle}>
            {labels[labels.length - 1]}
          </T>
        </View>
      )}
    </View>
  );
}

export function Loading() {
  return (
    <View
      accessible
      accessibilityLabel="Loading records"
      accessibilityState={{ busy: true }}
      style={{ paddingVertical: 18, gap: 12 }}
    >
      <ActivityIndicator color={C.accent} />
      {[0, 1, 2].map((i) => (
        <View
          key={i}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            backgroundColor: 'white',
            borderRadius: 16,
            padding: 16,
          }}
        >
          <View style={{ height: 34, width: 34, borderRadius: 12, backgroundColor: '#ECEEF2' }} />
          <View style={{ flex: 1, gap: 7 }}>
            <View
              style={{
                height: 10,
                width: i === 1 ? '48%' : '68%',
                borderRadius: 6,
                backgroundColor: '#E7E9EE',
              }}
            />
            <View
              style={{ height: 8, width: '32%', borderRadius: 5, backgroundColor: '#F0F1F4' }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card style={{ alignItems: 'flex-start', gap: 10 }}>
      <T w="semibold" size={15}>
        Could not load
      </T>
      <T color={C.muted}>{message}</T>
      <Button label="Try again" kind="ghost" onPress={onRetry} />
    </Card>
  );
}

export const s = StyleSheet.create({
  card: {
    borderColor: C.line,
    borderWidth: 1,
    backgroundColor: C.surface,
    borderRadius: R.lg,
    padding: 18,
    ...shadow,
  },
  gradient: { borderRadius: R.lg, padding: 18 },
  pill: { paddingHorizontal: 14, minHeight: 42, justifyContent: 'center', borderRadius: R.pill },
  pillOn: { backgroundColor: C.night },
  segment: {
    flexDirection: 'row',
    backgroundColor: C.surface,
    borderRadius: R.pill,
    padding: 4,
    alignSelf: 'flex-start',
    ...shadow,
  },
  badge: {
    borderRadius: R.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: 'flex-start',
  },
  button: {
    height: 52,
    borderRadius: R.pill,
    backgroundColor: C.night,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  buttonGhost: { backgroundColor: C.canvas, height: 44 },
  bars: { flexDirection: 'row', alignItems: 'flex-end' },
  barSlot: { flex: 1, alignItems: 'center' },
  barLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
});
