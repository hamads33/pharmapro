import React, { useMemo, useState, useRef, useEffect } from 'react';
import { WebView } from 'react-native-webview';
import { View, Text, Button, Pressable, BackHandler } from 'react-native';
import { allowed } from './routes';
export default function Portal({
  base,
  route,
  close,
}: {
  base: string;
  route: string;
  close: () => void;
}) {
  const source = useMemo(() => ({ uri: base + '/vendor/#/' + route }), [base, route]);
  const [progress, setProgress] = useState(0),
    [error, setError] = useState(false),
    [attempt, retry] = useState(0);
  const ref = useRef<WebView>(null),
    back = useRef(false);
  useEffect(() => {
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (back.current && !error) ref.current?.goBack();
      else close();
      return true;
    });
    return () => handler.remove();
  }, [close, error]);
  useEffect(() => {
    if (error || progress >= 1) return;
    const timer = setTimeout(() => {
      ref.current?.stopLoading();
      setError(true);
    }, 30000);
    return () => clearTimeout(timer);
  }, [error, progress, attempt]);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 10, gap: 10 }}>
        <Pressable
          accessibilityRole="button"
          onPress={close}
          style={{
            paddingHorizontal: 18,
            minHeight: 44,
            justifyContent: 'center',
            backgroundColor: '#0A0A0A',
            borderRadius: 999,
          }}
        >
          <Text style={{ color: 'white', fontFamily: 'Bold' }}>Home</Text>
        </Pressable>
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: 'Bold', color: '#0A0A0A' }}>
          {base}
        </Text>
      </View>
      <View
        style={{
          height: 3,
          width: ((progress === 1 ? 0 : Math.max(5, progress * 100)) + '%') as `${number}%`,
          backgroundColor: '#262626',
        }}
      />
      {error ? (
        <View style={{ padding: 30, gap: 20 }}>
          <Text style={{ fontFamily: 'Body', fontSize: 17 }}>
            Could not open this staff page. Check your connection, server address and staff
            permissions.
          </Text>
          <Button
            title="Return to sign-in"
            onPress={() => {
              back.current = false;
              setProgress(0);
              retry(attempt + 1);
              setError(false);
            }}
          />
        </View>
      ) : (
        <WebView
          ref={ref}
          key={attempt}
          source={source}
          incognito
          cacheEnabled={false}
          thirdPartyCookiesEnabled={false}
          mixedContentMode="never"
          allowFileAccess={false}
          javaScriptCanOpenWindowsAutomatically={false}
          onOpenWindow={() => {}}
          originWhitelist={['*']}
          onShouldStartLoadWithRequest={(request) => allowed(base, request.url)}
          onNavigationStateChange={(s) => {
            back.current = s.canGoBack;
            if (!allowed(base, s.url) && s.url !== 'about:blank') {
              ref.current?.stopLoading();
              setError(true);
            }
          }}
          onLoadProgress={(e) => setProgress(e.nativeEvent.progress)}
          onRenderProcessGone={() => setError(true)}
          onContentProcessDidTerminate={() => setError(true)}
          onError={() => setError(true)}
          onHttpError={(e) => {
            if (e.nativeEvent.statusCode >= 500 || e.nativeEvent.statusCode === 404) setError(true);
          }}
        />
      )}
    </View>
  );
}
