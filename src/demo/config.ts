/**
 * Web demo modu. Yalnızca web paketinde ve EXPO_PUBLIC_DEMO_MODE=true ile derlendiğinde etkindir:
 *   npm run demo:web      (geliştirme sunucusu)
 *   npm run demo:export   (Cloudflare Pages için üretim çıktısı)
 * Değer derleme anında sabitlenir (__DEV__'e bağlı değildir). iOS/Android paketleri demo modülünü hiç içermez:
 * uygulama yalnızca src/demo/index (native: boş saplama, web: index.web.ts) üzerinden bağlanır.
 */
export const DEMO_MODE = process.env.EXPO_PUBLIC_DEMO_MODE === 'true';

export const DEMO_REPO_URL = 'https://github.com/ozgezzcn/kesfiyat';

export const DEMO_DISCLAIMER = 'Bu bir demo uygulamasıdır. Gerçek müşteri veya finansal bilgilerinizi girmeyin.';

/** Demo sıfırlaması bu sorgu parametresiyle istenir (sayfa yeniden açılır, veritabanı açılmadan önce temizlenir). */
export const DEMO_RESET_PARAM = 'demo-reset';

/** Bu demonun localStorage anahtarları (tümü "kesfiyat." önekli; başka sitelerin anahtarlarına dokunulmaz). */
export const DEMO_KEYS = {
  /** Örnek veri durumu: "pending" (yükleniyor/yarım kaldı) veya yükleme zamanı */
  seed: 'kesfiyat.demo.seed',
  /** Açılış bilgilendirmesi gösterildi */
  notice: 'kesfiyat.demo.notice',
} as const;

/** Masaüstü tanıtım sayfasının telefon önizlemesi (CSS piksel) */
export const DEMO_PHONE = { width: 390, height: 844 } as const;
