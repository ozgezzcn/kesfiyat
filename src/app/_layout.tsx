import { useFonts } from 'expo-font';
import { Stack } from 'expo-router/stack';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppText } from '../components/ui/AppText';
import { Button } from '../components/ui/Button';
import { ToastHost } from '../components/ui/Toast';
import { DatabaseProvider, useRepo } from '../database/DatabaseProvider';
import { DEMO_SHOWCASE, DemoDialogsOnly, DemoOverlays, DemoShowcase, demoDatabaseHooks, describeStartupError } from '../demo';
import { LaunchOverlay } from '../features/launch/LaunchOverlay';
import { recoverPhotos } from '../features/photos/usePhotoImport';
import { space } from '../theme/tokens';
import { useTheme } from '../theme/useTheme';

// Native splash, açılış katmanı yerleşene kadar kalır (LaunchOverlay gizler). Bileşen içinde çağrılırsa geç kalabilir.
SplashScreen.preventAutoHideAsync().catch(() => undefined);
SplashScreen.setOptions({ duration: 150, fade: true });

function Centered({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space[6], gap: space[3], backgroundColor: colors.bg }}>{children}</View>;
}

function DbError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Centered>
      <AppText variant="title3" weight="semibold">
        Veriler açılamadı
      </AppText>
      <AppText tone="secondary" style={{ textAlign: 'center' }}>
        Kayıtlarınız silinmedi. Tekrar deneyin; sorun sürerse uygulamayı tamamen kapatıp yeniden açın.
      </AppText>
      <Button label="Tekrar dene" icon="refresh-cw" onPress={onRetry} />
      <AppText variant="footnote" tone="tertiary" style={{ textAlign: 'center' }}>
        {message}
      </AppText>
    </Centered>
  );
}

/** Açılışta bir kez: yarım kalmış fotoğraf içe aktarmalarını (yalnızca ".pending" işaretli klasörler) toparlar. */
function PhotoRecovery() {
  const ctx = useRepo();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    recoverPhotos(ctx).catch(() => undefined);
  }, [ctx]);
  return null;
}

/** Veritabanı açılışı sonuçlandı (hazır veya hata): açılış katmanı kalkabilir. */
function Settled({ onSettled }: { onSettled: () => void }) {
  useEffect(() => onSettled(), [onSettled]);
  return null;
}

/** İçerik yüksekliğinde yerel sayfa: tutamaç, aşağı kaydırarak ve arka plana dokunarak kapanır. */
function sheet(bg: string) {
  return { presentation: 'formSheet', sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true, sheetCornerRadius: 20, contentStyle: { backgroundColor: bg } } as const;
}

export default function RootLayout() {
  const { colors, scheme } = useTheme();
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular: require('../../assets/fonts/Inter_400Regular.ttf'),
    Inter_500Medium: require('../../assets/fonts/Inter_500Medium.ttf'),
    Inter_600SemiBold: require('../../assets/fonts/Inter_600SemiBold.ttf'),
    Inter_700Bold: require('../../assets/fonts/Inter_700Bold.ttf'),
  });
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.bg).catch(() => undefined);
  }, [colors.bg]);

  const ready = fontsLoaded || !!fontError;
  const [dbSettled, setDbSettled] = useState(false);
  const settle = useCallback(() => setDbSettled(true), []);
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaProvider>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        {!ready ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : DEMO_SHOWCASE && DemoShowcase ? (
          // Yalnızca web demo, masaüstü: tanıtım sayfası. Veritabanını açmaz; uygulama telefon önizlemesinde çalışır.
          <>
            <DemoShowcase />
            <Settled onSettled={settle} />
          </>
        ) : (
          <DatabaseProvider
            fallback={
              <Centered>
                <ActivityIndicator color={colors.primary} />
              </Centered>
            }
            recover={demoDatabaseHooks?.beforeOpen}
            afterOpen={demoDatabaseHooks?.afterOpen}
            renderError={(m, retry) => (
              <>
                <DbError message={describeStartupError(m)} onRetry={retry} />
                {DemoDialogsOnly ? <DemoDialogsOnly /> : null}
                <Settled onSettled={settle} />
              </>
            )}
          >
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="new" options={sheet(colors.surface)} />
              <Stack.Screen name="job/[id]/status" options={sheet(colors.surface)} />
              <Stack.Screen name="photo/add" options={sheet(colors.surface)} />
              <Stack.Screen name="quote/add-item" options={sheet(colors.surface)} />
              <Stack.Screen name="photo/[id]" options={{ gestureEnabled: false, animation: 'fade', contentStyle: { backgroundColor: colors.editorBg } }} />
              <Stack.Screen name="dev/index" />
            </Stack>
            <PhotoRecovery />
            <ToastHost />
            {DemoOverlays ? <DemoOverlays /> : null}
            <Settled onSettled={settle} />
          </DatabaseProvider>
        )}
      </SafeAreaProvider>
      <LaunchOverlay ready={ready && dbSettled} />
    </GestureHandlerRootView>
  );
}
