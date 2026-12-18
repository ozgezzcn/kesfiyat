/**
 * Arama / WhatsApp / harita: yalnızca kullanıcının dokunuşuyla ilgili uygulamayı açar.
 * Otomatik arama yapılmaz, mesaj metni eklenmez. Açılamazsa anlaşılır bildirim gösterilir.
 */
import { Linking, Platform } from 'react-native';

import { mapsUrl, telUrl, whatsappUrl } from '../../domain/customers/customers';
import { usePreferences } from '../../store/preferences';

function toast(text: string) {
  usePreferences.getState().showToast({ text, tone: 'danger' });
}

async function open(url: string | null, missing: string, failed: string) {
  if (!url) {
    toast(missing);
    return;
  }
  try {
    await Linking.openURL(url);
  } catch {
    toast(failed);
  }
}

export function callPhone(phone: string) {
  return open(telUrl(phone), 'Telefon numarası kayıtlı değil.', 'Arama başlatılamadı. Bu cihaz arama yapamıyor olabilir.');
}

/** wa.me bağlantısı: WhatsApp yüklü değilse tarayıcıda WhatsApp sayfası açılır. */
export function openWhatsApp(phone: string) {
  return open(whatsappUrl(phone), 'WhatsApp için geçerli bir telefon numarası gerekli.', 'WhatsApp açılamadı.');
}

export function openMaps(address: string) {
  const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'other';
  return open(mapsUrl(address, platform), 'Adres kayıtlı değil.', 'Harita uygulaması açılamadı.');
}
