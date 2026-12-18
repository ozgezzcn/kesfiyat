import { Alert } from 'react-native';

/** Onay penceresi (native: sistem Alert'i). Web görsel inceleme sürümünde confirmDialog.web.ts kullanılır. */
export function confirmDialog(title: string, body: string, cta: string, onConfirm: () => void, destructive = false): void {
  Alert.alert(title, body, [
    { text: 'Vazgeç', style: 'cancel' },
    { text: cta, style: destructive ? 'destructive' : 'default', onPress: onConfirm },
  ]);
}
