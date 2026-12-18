/**
 * Kamera / galeri. Özel kamera ekranı yok; sistem seçicisi kullanılır.
 * - Kamera izni gerektiği anda istenir; reddedilirse açıklama + (kalıcı redde) Ayarlar seçeneği çağıran tarafta.
 * - Galeri: sistem seçicisi (iOS PHPicker / Android Photo Picker) izin gerektirmez; sınırlı erişimde de çalışır.
 * - İptal hata değildir.
 */
import * as ImagePicker from 'expo-image-picker';

import { outcomeFromPicker, permissionOutcome, type PickOutcome } from './photoImport';

const OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  allowsEditing: false,
  allowsMultipleSelection: false,
  quality: 1,
  exif: true,
};

export async function pickPhoto(source: 'camera' | 'library'): Promise<PickOutcome> {
  try {
    if (source === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      const denied = permissionOutcome(perm);
      if (denied) return denied;
      return outcomeFromPicker(await ImagePicker.launchCameraAsync(OPTIONS));
    }
    return outcomeFromPicker(await ImagePicker.launchImageLibraryAsync(OPTIONS));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/simulator|not available|unavailable/i.test(msg)) return { kind: 'error', message: 'Bu cihazda kamera kullanılamıyor. Galeriden seçebilirsiniz.' };
    return { kind: 'error', message: 'Fotoğraf alınamadı. Tekrar deneyin.' };
  }
}
