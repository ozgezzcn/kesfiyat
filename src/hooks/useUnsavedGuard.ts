import { usePreventRemove } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';

/**
 * Kaydedilmemiş değişiklik koruması: başlıktaki geri, Android geri tuşu, iOS kaydırarak geri ve "Vazgeç"
 * aynı yoldan geçer (ekran kaldırılmak istendiğinde). Seçenekler: düzenlemeye devam et / değişiklikleri at.
 *
 * Kök neden: `repeat`/`disablePrevention` çağrılırken `preventRemove` prop'u hâlâ `true` kalıyordu.
 * Hook bu durumda korumayı kapatır ama prop değişmedikçe yeniden açmaz (uyarı: "screen is no longer protected").
 * Kaydetme sonrası navigasyon gerçekleşmezse ekran sessizce korumasız kalabilirdi.
 * Çözüm: çıkış izni (`leaving`) aynı işleyicide state'e yazılır; prop ile koruma durumu senkron kalır.
 * "Düzenlemeye devam et" korumayı kapatmaz → ikinci geri denemesinde uyarı yeniden gelir.
 *
 * Dönüş: kaydetme/silme sonrası çıkmadan hemen önce çağrılır.
 */
export function useUnsavedGuard(dirty: boolean): () => void {
  const [leaving, setLeaving] = useState(false);
  const disable = usePreventRemove(dirty && !leaving, ({ repeat }) => {
    Alert.alert('Kaydedilmemiş değişiklikler', 'Çıkarsanız girdiğiniz bilgiler kaybolur.', [
      { text: 'Düzenlemeye devam et', style: 'cancel' },
      {
        text: 'Değişiklikleri at',
        style: 'destructive',
        onPress: () => {
          setLeaving(true);
          repeat();
        },
      },
    ]);
  });
  return useCallback(() => {
    setLeaving(true);
    disable();
  }, [disable]);
}
