import { Alert } from 'react-native';

import { DEMO_MODE } from '../../demo/config';

/**
 * YALNIZCA WEB. Native uygulamada kullanılmaz (confirmDialog.ts → sistem Alert'i).
 * - Web demo: native ile aynı düğmelerle erişilebilir onay penceresi (Alert.alert web demoda bu pencereye bağlıdır,
 *   bkz. src/demo/WebDialogHost.web.tsx).
 * - Görsel QA sürümü: React Native Web Alert göstermez; tarayıcının onay penceresi kullanılır.
 */
export function confirmDialog(title: string, body: string, cta: string, onConfirm: () => void, destructive = false): void {
  if (DEMO_MODE) {
    Alert.alert(title, body, [
      { text: 'Vazgeç', style: 'cancel' },
      { text: cta, style: destructive ? 'destructive' : 'default', onPress: onConfirm },
    ]);
    return;
  }
  if (typeof window !== 'undefined' && typeof window.confirm === 'function' && window.confirm(`${title}\n\n${body}`)) onConfirm();
}
