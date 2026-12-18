import { usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Animated, { FadeInDown, FadeInUp, FadeOutDown, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';

import { usePreferences } from '../../store/preferences';
import { dark, elevation, light, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { AppText } from './AppText';

/**
 * Kısa bildirim. Konum: bilgi/başarı bildirimi alt eylem çubuğunun ve sekme çubuğunun ÜSTÜNDE
 * (BOTTOM_CLEARANCE) görünür — kaydedip dönülen ekranın başlığını ve geri düğmesini örtmez, alt çubukları da örtmez.
 * Hata bildirimi üstte kalır: form düzenlenirken açık klavye alttaki bildirimi gizlerdi.
 * Metin rengi textInverse: açık temada beyaz/#C62828 (5,6:1), koyu temada #151D1A/#FF7777 (6,7:1). Sabit beyaz koyu temada 2,6:1 idi.
 * iOS: FullWindowOverlay ile açık yerel sayfaların (formSheet/pageSheet) da üstünde görünür.
 * Animasyon sistemdeki "Hareketi azalt" ayarına uyar (Reanimated varsayılanı ReduceMotion.System).
 * Önceki işlemin bildirimi yeni açılan ekranın başlığını/formunu örtmez — kullanıcı başka ekrana geçince kapanır.
 * (Kaydet → geri dön akışında bildirim, aynı işlemin parçası olan ilk rota değişikliğinden sonra görünür kalır.) Dokununca kapanır.
 */
/** Alt eylem çubuğu (≈80 pt) ve sekme çubuğu (≈64 pt) yüksekliğinden fazla: bildirim onların üstünde kalır. */
export const BOTTOM_CLEARANCE = 92;
/** Route changes within this window after a toast appears belong to the action that raised it. */
const SETTLE_MS = 600;

export function ToastHost() {
  const toast = usePreferences((s) => s.toast);
  const hide = usePreferences((s) => s.hideToast);
  const { colors, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const shown = useRef<{ id: number; path: string; settling: boolean } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => hide(toast.id), toast.actionLabel ? 6000 : 3500);
    // The action that raised the toast may still be navigating (save → back). Route changes inside this window
    // belong to that action; later ones mean the user opened another screen. A timer (not Date.now) keeps the
    // rule deterministic under fake or frozen clocks.
    const settle = setTimeout(() => {
      if (shown.current?.id === toast.id) shown.current.settling = false;
    }, SETTLE_MS);
    return () => {
      clearTimeout(t);
      clearTimeout(settle);
    };
  }, [toast, hide]);
  useEffect(() => {
    if (!toast) {
      shown.current = null;
      return;
    }
    const s = shown.current;
    if (!s || s.id !== toast.id) {
      shown.current = { id: toast.id, path: pathname, settling: true };
      return;
    }
    if (pathname === s.path) return;
    if (s.settling) s.path = pathname;
    else hide(toast.id);
  }, [toast, pathname, hide]);
  if (!toast) return null;
  const atTop = toast.tone === 'danger';
  const position = atTop ? { top: insets.top + space[2] } : { bottom: insets.bottom + BOTTOM_CLEARANCE };
  const body = (
    <View pointerEvents="box-none" style={{ position: 'absolute', ...position, left: space[4], right: space[4] }}>
      <Animated.View
        key={toast.id}
        entering={(atTop ? FadeInUp : FadeInDown).duration(180)}
        exiting={(atTop ? FadeOutUp : FadeOutDown).duration(140)}
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        onTouchEnd={toast.actionLabel ? undefined : () => hide(toast.id)}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space[3],
          minHeight: 52,
          paddingLeft: space[4],
          paddingRight: toast.actionLabel ? space[1] : space[4],
          borderRadius: radius.md,
          backgroundColor: toast.tone === 'danger' ? colors.danger : colors.surfaceInverse,
          shadowColor: colors.shadow,
          ...elevation.raised,
        }}
      >
        <AppText variant="subhead" weight="medium" style={{ flex: 1, color: colors.textInverse, paddingVertical: space[3] }}>
          {toast.text}
        </AppText>
        {toast.actionLabel ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={toast.actionLabel}
            onPress={() => {
              hide(toast.id);
              toast.onAction?.();
            }}
            style={{ minHeight: 48, minWidth: 64, paddingHorizontal: space[3], alignItems: 'center', justifyContent: 'center' }}
          >
            <AppText variant="subhead" weight="bold" style={{ color: scheme === 'dark' ? light.primaryText : dark.primary }}>
              {toast.actionLabel}
            </AppText>
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  );
  return Platform.OS === 'ios' ? <FullWindowOverlay>{body}</FullWindowOverlay> : body;
}
