import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ImageBackground,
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
  ink = '#0A0A0A',
  muted = '#696969';
function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <Text accessible={false} style={{ fontFamily: 'Feather', fontSize: 20, color: ink }}>
      {String.fromCharCode(icons[name])}
    </Text>
  );
}
export default function App() {
  const [fonts, failed] = useFonts({
    Feather: require('./assets/Feather.ttf'),
    Light: require('./assets/Outfit-300.ttf'),
    Heavy: require('./assets/Outfit-700.ttf'),
    Medium: require('./assets/Outfit-500.ttf'),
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
      <SafeAreaView style={{ flex: 1, backgroundColor: '#F5F5F5' }}>
        {!ready || (!fonts && !failed) ? (
          <ActivityIndicator style={{ flex: 1 }} color={ink} />
        ) : route && base ? (
          <Portal base={base} route={route} close={() => setRoute('')} />
        ) : (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: 18,
              paddingVertical: 24,
              gap: 16,
              width: '100%',
              maxWidth: 560,
              alignSelf: 'center',
            }}
          >
            <ImageBackground
              source={require('./assets/night.png')}
              imageStyle={{ borderRadius: 22 }}
              style={{
                padding: 26,
                borderRadius: 22,
                overflow: 'hidden',
                backgroundColor: '#171717',
              }}
            >
              <View
                style={{
                  backgroundColor: 'white',
                  width: 44,
                  height: 44,
                  borderRadius: 14,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ fontFamily: 'Heavy', fontSize: 18, color: ink }}>B</Text>
              </View>
              <Text style={{ fontFamily: 'Light', fontSize: 34, color: 'white' }}>Behtreen</Text>
              <Text style={{ fontFamily: 'Heavy', fontSize: 34, color: 'white' }}>Admin</Text>
              <Text style={{ fontFamily: 'Body', fontSize: 13, color: '#D1D1D1', marginTop: 8 }}>
                Manage clients, licences and devices with your staff account.
              </Text>
            </ImageBackground>
            <View style={{ backgroundColor: 'white', borderRadius: 22, padding: 20, gap: 12 }}>
              <Text style={{ fontFamily: 'Bold', color: ink, fontSize: 18 }}>Sign in</Text>
              <View style={{ gap: 6 }}>
                <Text style={{ fontFamily: 'Body', fontSize: 13, color: '#404040' }}>
                  Licence server
                </Text>
                <TextInput
                  accessibilityLabel="Licence server"
                  placeholder="https://staff.example.pk"
                  placeholderTextColor={muted}
                  keyboardType="url"
                  autoCorrect={false}
                  autoCapitalize="none"
                  value={input}
                  onChangeText={(v) => {
                    setWarning('');
                    setInput(v);
                  }}
                  onSubmitEditing={() => open('overview')}
                  style={{
                    paddingHorizontal: 14,
                    minHeight: 50,
                    fontFamily: 'Body',
                    fontSize: 15,
                    color: ink,
                    backgroundColor: '#F5F5F5',
                    borderRadius: 14,
                  }}
                />
              </View>
              <Text
                accessibilityLiveRegion="polite"
                style={{ fontFamily: 'Body', color: warning ? '#DC2626' : muted, fontSize: 13 }}
              >
                {warning || 'Use the HTTPS address supplied by Behtreen.'}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => open('overview')}
                style={({ pressed }) => ({
                  minHeight: 52,
                  justifyContent: 'center',
                  alignItems: 'center',
                  borderRadius: 999,
                  backgroundColor: pressed ? '#404040' : ink,
                })}
              >
                <Text style={{ fontFamily: 'Bold', fontSize: 15, color: 'white' }}>
                  Continue to sign in
                </Text>
              </Pressable>
            </View>
            {['Client management', 'Operations', 'Publishing'].map((section, index) => (
              <View key={section} style={{ gap: 8 }}>
                <Text style={{ fontFamily: 'Medium', color: muted, fontSize: 14 }}>{section}</Text>
                <View
                  style={{
                    backgroundColor: 'white',
                    borderRadius: 18,
                    borderWidth: 1,
                    borderColor: '#E5E5E5',
                    paddingHorizontal: 18,
                  }}
                >
                  {areas.slice(index * 3, index * 3 + 3).map(([path, title, detail, icon], i) => (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityHint={detail}
                      key={title}
                      onPress={() => open(path)}
                      style={({ pressed }) => ({
                        opacity: pressed ? 0.55 : 1,
                        flexDirection: 'row',
                        gap: 14,
                        alignItems: 'center',
                        minHeight: 58,
                        borderTopWidth: i ? 1 : 0,
                        borderColor: '#E5E5E5',
                      })}
                    >
                      <Icon name={icon} />
                      <Text style={{ flex: 1, fontFamily: 'Medium', color: ink, fontSize: 16 }}>
                        {title}
                      </Text>
                      <Icon name="chevron-right" />
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
