import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import * as SecureStore from 'expo-secure-store';
import { areas, server } from './src/routes';
import icons from './src/feather.json';
import Portal from './src/Portal';
const key = 'behtreen.vendor.origin',
  green = '#093E36',
  muted = '#586962';
function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <Text accessible={false} style={{ fontFamily: 'Feather', fontSize: 20, color: green }}>
      {String.fromCharCode(icons[name])}
    </Text>
  );
}
export default function App() {
  const [fonts, failed] = useFonts({
    Feather: require('./assets/Feather.ttf'),
    Body: require('./assets/Outfit-400.ttf'),
    Bold: require('./assets/Outfit-600.ttf'),
  });
  const [input, setInput] = useState(''),
    [ready, setReady] = useState(false),
    [route, setRoute] = useState(''),
    [warning, setWarning] = useState('');
  const base = server(input);
  useEffect(() => {
    if (Platform.OS === 'web') {
      setReady(true);
      return;
    }
    SecureStore.getItemAsync(key)
      .then((v) => setInput(server(v || '') || ''))
      .catch(() => setWarning('Enter the staff address again.'))
      .finally(() => setReady(true));
  }, []);
  function open(path: string) {
    if (!base) {
      setWarning('Enter the HTTPS address supplied by Behtreen.');
      return;
    }
    if (Platform.OS === 'web') {
      window.location.assign(base + '/vendor/#/' + path);
      return;
    }
    SecureStore.setItemAsync(key, base).catch(() =>
      setWarning('Address could not be saved on this device.'),
    );
    setRoute(path);
  }
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#F4F6F3' }}>
        {!ready || (!fonts && !failed) ? (
          <ActivityIndicator style={{ flex: 1 }} color={green} />
        ) : route && base ? (
          <Portal base={base} route={route} close={() => setRoute('')} />
        ) : (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              padding: 20,
              gap: 14,
              width: '100%',
              maxWidth: 640,
              alignSelf: 'center',
            }}
          >
            <View style={{ backgroundColor: green, borderRadius: 24, padding: 23, gap: 10 }}>
              <Text
                style={{ fontFamily: 'Bold', color: '#CCFA8E', letterSpacing: 2, fontSize: 12 }}
              >
                BEHTREEN / STAFF
              </Text>
              <Text style={{ fontFamily: 'Bold', color: 'white', fontSize: 32 }}>
                Admin workspace
              </Text>
              <Text style={{ fontFamily: 'Body', color: '#D3EAE3', fontSize: 15, lineHeight: 21 }}>
                Use your staff account and verification code. Your role determines what you can
                change.
              </Text>
            </View>
            <Text style={{ fontFamily: 'Bold', fontSize: 16, color: green }}>Licence server</Text>
            <TextInput
              accessibilityLabel="Licence server"
              placeholder="https://your-staff-server"
              placeholderTextColor="#6B7975"
              keyboardType="url"
              autoCorrect={false}
              autoCapitalize="none"
              value={input}
              onChangeText={(v) => {
                setWarning('');
                setInput(v);
              }}
              style={{
                padding: 15,
                fontFamily: 'Body',
                fontSize: 16,
                color: green,
                backgroundColor: 'white',
                borderRadius: 14,
                borderWidth: 1,
                borderColor: '#C7D4CF',
              }}
            />
            <Text
              accessibilityLiveRegion="polite"
              style={{ fontFamily: 'Body', color: warning ? '#A73319' : muted, fontSize: 14 }}
            >
              {warning || 'Only use a server address confirmed by Behtreen.'}
            </Text>
            <View style={{ backgroundColor: 'white', borderRadius: 20, paddingHorizontal: 16 }}>
              {areas.map(([path, title, detail, icon], i) => (
                <Pressable
                  accessibilityRole="button"
                  key={title}
                  onPress={() => open(path)}
                  style={({ pressed }) => ({
                    opacity: pressed ? 0.55 : 1,
                    flexDirection: 'row',
                    gap: 12,
                    alignItems: 'center',
                    paddingVertical: 15,
                    borderTopWidth: i ? 1 : 0,
                    borderColor: '#EEF1ED',
                  })}
                >
                  <View style={{ backgroundColor: '#E6F4ED', padding: 11, borderRadius: 14 }}>
                    <Icon name={icon} />
                  </View>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={{ fontFamily: 'Bold', color: green, fontSize: 17 }}>{title}</Text>
                    <Text style={{ fontFamily: 'Body', color: muted, fontSize: 14 }}>{detail}</Text>
                  </View>
                  <Icon name="chevron-right" />
                </Pressable>
              ))}
            </View>
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
