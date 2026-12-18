/**
 * Açılış geçişi: native splash (app.json → expo-splash-screen) ile aynı sembolü aynı boyut ve konumda çizer,
 * yerleşince native splash'ı gizler (logo kaybolup yeniden çizilmez), "Keşfiyat" ve slogan kısa bir solmayla belirir.
 * - Yapay bekleme yok: uygulama (yazı tipleri + veritabanı) hazır olunca katman hemen solar ve dokunmaları bırakır;
 *   yazı henüz belirmediyse beklenmez.
 * - Hareketi azalt: kayma yok, yalnızca kısa opaklık geçişi.
 * - JS süreci başına bir kez: arka plandan dönüş veya kök yeniden bağlanma geçişi tekrar oynatmaz.
 * - Tema: native splash sistem görünümünü izlediği için katman da sistem görünümünü kullanır.
 */
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Platform, StyleSheet, useColorScheme, View } from 'react-native';

import { BrandSlogan, BrandSymbol, BrandWordmark } from '../../components/brand/BrandMark';
import { dark, light } from '../../theme/tokens';

export const LAUNCH = {
  /** app.json → expo-splash-screen imageWidth ile aynı olmalı (LaunchOverlay.test.tsx denetler) */
  symbol: 140,
  reveal: 260,
  reducedReveal: 120,
  exit: 180,
  reducedExit: 120,
  /** Hazırlık uzarsa (ör. büyük veritabanı) yazının altında ilerleme göstergesi */
  slowHint: 1200,
} as const;

/** Sembol çiziminin alt kenarı (100 birimlik kutuda y = 90,5) + boşluk */
const TEXT_TOP = Math.round(((90.5 - 50) / 100) * LAUNCH.symbol + 24);
const useNative = Platform.OS !== 'web';
let played = false;

export function LaunchOverlay({ ready }: { ready: boolean }) {
  const [active] = useState(() => !played);
  const [gone, setGone] = useState(!active);
  const [reduce, setReduce] = useState<boolean | null>(null);
  const [laidOut, setLaidOut] = useState(false);
  const [slow, setSlow] = useState(false);
  const [reveal] = useState(() => new Animated.Value(0));
  const [fade] = useState(() => new Animated.Value(1));
  const exiting = useRef(false);
  const tone = useColorScheme() === 'dark' ? 'dark' : 'light';
  const c = tone === 'dark' ? dark : light;

  useEffect(() => {
    played = true;
    if (!active) SplashScreen.hide();
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then(
      (v) => alive && setReduce(v),
      () => alive && setReduce(false),
    );
    return () => {
      alive = false;
    };
  }, [active]);

  useEffect(() => {
    if (!laidOut || reduce === null || ready) return;
    Animated.timing(reveal, { toValue: 1, duration: reduce ? LAUNCH.reducedReveal : LAUNCH.reveal, useNativeDriver: useNative }).start();
  }, [laidOut, reduce, ready, reveal]);

  useEffect(() => {
    if (!ready || gone || exiting.current) return;
    exiting.current = true;
    Animated.timing(fade, { toValue: 0, duration: reduce ? LAUNCH.reducedExit : LAUNCH.exit, useNativeDriver: useNative }).start(() => setGone(true));
  }, [ready, gone, reduce, fade]);

  // Katmanın kalkması animasyon bitiş bildirimine bağlı kalmaz (bildirim gelmese de dokunmalar zaten serbest).
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => setGone(true), LAUNCH.exit + 100);
    return () => clearTimeout(t);
  }, [ready]);

  useEffect(() => {
    if (ready || gone) return;
    const t = setTimeout(() => setSlow(true), LAUNCH.slowHint);
    return () => clearTimeout(t);
  }, [ready, gone]);

  if (gone) return null;
  // Kayma yalnızca tercih okunup "hareketi azalt kapalı" ise; tercih bilinmeden kayma uygulanmaz
  const rise = reduce === false ? reveal.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) : 0;
  return (
    <Animated.View
      testID="launch-overlay"
      pointerEvents={ready ? 'none' : 'auto'}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={() => {
        if (laidOut) return;
        setLaidOut(true);
        SplashScreen.hide();
      }}
      style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, opacity: fade }]}
    >
      <View style={{ position: 'absolute', left: '50%', top: '50%', marginLeft: -LAUNCH.symbol / 2, marginTop: -LAUNCH.symbol / 2 }}>
        <BrandSymbol size={LAUNCH.symbol} tone={tone} frame="full" />
      </View>
      <Animated.View testID="launch-brand-text" style={{ position: 'absolute', left: 0, right: 0, top: '50%', marginTop: TEXT_TOP, alignItems: 'center', gap: 12, opacity: reveal, transform: [{ translateY: rise }] }}>
        <BrandWordmark capHeight={29} color={c.text} />
        <BrandSlogan capHeight={12.5} color={c.text2} />
        {slow ? <ActivityIndicator testID="launch-slow" color={c.primary} style={{ marginTop: 16 }} /> : null}
      </Animated.View>
    </Animated.View>
  );
}
