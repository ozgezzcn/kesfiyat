// Metro varlık eklentisi (transformer.assetPlugins) — YALNIZCA web demo dışa aktarımı (npm run demo:export).
//
// Sorun: Expo, paketlerden gelen varlıkları (expo-sqlite'ın wa-sqlite.wasm dosyası, ikon fontu, expo-router
// görselleri) dışa aktarımda /assets/node_modules/... altına yazar. Wrangler `pages deploy`, yükleme sırasında
// her "node_modules" klasörünü atlar (wrangler-dist/cli.js → IGNORE_LIST "**/node_modules"). Bu dosyalar
// Cloudflare Pages'e hiç yüklenmez; istekleri SPA geri dönüşüyle index.html alır ve WebAssembly derlemesi
// "expected magic word 00 61 73 6d, found 3c 21 64 6f" hatasıyla düşer.
//
// Çözüm: dışa aktarım yolundaki "node_modules" bölümü "vendor" olur. Expo hem paketteki varlık adresini hem
// dosyanın dist içindeki konumunu aynı httpServerLocation değerinden üretir (@expo/metro-config getAssets,
// @expo/cli persistMetroAssets); ikisi birlikte değişir, paket kodu ve node_modules kaynakları değişmez.
// Geliştirme sunucusu (?unstable_path=) ve native dışa aktarımlar etkilenmez: eklenti metro.config.js'te
// yalnızca EXPO_PUBLIC_DEMO_MODE=true iken kaydedilir ve yalnızca ?export_path= adreslerine dokunur.
'use strict';

const EXPORT_PATH = '?export_path=';
const NODE_MODULES_SEGMENT = /(^|\/)node_modules(?=\/|$)/g;
const REPLACEMENT_SEGMENT = 'vendor';

/** "/assets?export_path=/assets/node_modules/x" → "/assets?export_path=/assets/vendor/x" (diğer adresler aynen). */
function rewriteHttpServerLocation(location) {
  const i = location.indexOf(EXPORT_PATH);
  if (i < 0) return location;
  const head = location.slice(0, i + EXPORT_PATH.length);
  const exportPath = location.slice(i + EXPORT_PATH.length);
  return head + exportPath.replace(NODE_MODULES_SEGMENT, `$1${REPLACEMENT_SEGMENT}`);
}

function assetPathPlugin(asset) {
  const httpServerLocation = rewriteHttpServerLocation(asset.httpServerLocation);
  return httpServerLocation === asset.httpServerLocation ? asset : { ...asset, httpServerLocation };
}

module.exports = assetPathPlugin;
module.exports.rewriteHttpServerLocation = rewriteHttpServerLocation;
module.exports.REPLACEMENT_SEGMENT = REPLACEMENT_SEGMENT;
