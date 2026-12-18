import { router, type Href } from 'expo-router';

/**
 * Güvenli geri dönüş. Ekran derin bağlantıyla veya doğrudan URL ile açıldıysa yığında önceki ekran yoktur;
 * çıplak router.back() o durumda "The action 'GO_BACK' was not handled by any navigator" hatası verir ve
 * kullanıcı kayıttan sonra aynı ekranda kalır. Geçmiş yoksa anlamlı bir üst ekrana geçilir (replace: geri
 * tuşu kaydedilmiş formu yeniden açmaz).
 */
export function goBack(fallback: Href = '/'): void {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
