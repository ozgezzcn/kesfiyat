/**
 * YALNIZCA WEB (görsel inceleme sürümü): React Native Web Alert penceresi göstermez; onay gerektiren işlemler
 * tarayıcının onay penceresiyle yapılır. Native uygulamada kullanılmaz (confirmDialog.ts → sistem Alert'i).
 */
export function confirmDialog(title: string, body: string, _cta: string, onConfirm: () => void): void {
  if (typeof window !== 'undefined' && typeof window.confirm === 'function' && window.confirm(`${title}\n\n${body}`)) onConfirm();
}
