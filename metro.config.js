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

module.exports = config;
