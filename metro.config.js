// Expo varsayılan Metro ayarı + expo-sqlite web gereksinimleri (yalnızca geliştirme sunucusu).
// - .wasm: expo-sqlite web (wa-sqlite) varlığı
// - COOP/COEP başlıkları: web'de SharedArrayBuffer için gerekli. Native paketlere etkisi yoktur.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

config.resolver.assetExts.push('wasm');

config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  return middleware(req, res, next);
};

// Web demo dışa aktarımı (EXPO_PUBLIC_DEMO_MODE=true): Wrangler/Cloudflare Pages "node_modules" klasörlerini
// yüklemez; paket varlıkları /assets/vendor/... altına yazılır. Ayrıntı: scripts/demo/assetPathPlugin.js.
// Native ve normal web paketlerinde eklenti kaydedilmez.
if (process.env.EXPO_PUBLIC_DEMO_MODE === 'true') {
  config.transformer.assetPlugins = [...(config.transformer.assetPlugins ?? []), require.resolve('./scripts/demo/assetPathPlugin')];
}

module.exports = config;
