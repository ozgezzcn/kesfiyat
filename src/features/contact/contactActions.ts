/**
 * Arama / WhatsApp / harita: yalnızca kullanıcının dokunuşuyla ilgili uygulamayı açar.
 * Otomatik arama yapılmaz, mesaj metni eklenmez. Açılamazsa anlaşılır bildirim gösterilir.
 */
import { Linking, Platform } from 'react-native';

import { guardExternalAction, type ExternalActionKind } from '../../demo';
import { mapsUrl, telUrl, whatsappUrl } from '../../domain/customers/customers';
import { usePreferences } from '../../store/preferences';

function toast(text: string) {
  usePreferences.getState().showToast({ text, tone: 'danger' });
}

async function open(url: string | null, missing: string, failed: string, kind: ExternalActionKind) {
  if (!url) {
    toast(missing);
    return;
  }
  // Web demo: kurgusal müşteriler aranmaz / mesaj atılmaz; neden açıkça gösterilir (native'de etkisiz).
  if (guardExternalAction(kind)) return;
  try {
    await Linking.openURL(url);
  } catch {
    toast(failed);
  }
}

export function callPhone(phone: string) {
  return open(telUrl(phone), 'Telefon numarası kayıtlı değil.', 'Arama başlatılamadı. Bu cihaz arama yapamıyor olabilir.', 'call');
}

/** wa.me bağlantısı: WhatsApp yüklü değilse tarayıcıda WhatsApp sayfası açılır. */
export function openWhatsApp(phone: string) {
  return open(whatsappUrl(phone), 'WhatsApp için geçerli bir telefon numarası gerekli.', 'WhatsApp açılamadı.', 'whatsapp');
}

export function openMaps(address: string) {
  const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'other';
  return open(mapsUrl(address, platform), 'Adres kayıtlı değil.', 'Harita uygulaması açılamadı.', 'maps');
}
