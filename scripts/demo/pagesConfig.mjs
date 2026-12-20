// Cloudflare Pages yapılandırması (web demo). Tek kaynak: export.mjs bu içeriği dist-demo/_headers olarak yazar,
// serve.mjs aynı dosyayı okuyup uygular (başlıklar tarayıcıda yapay olarak eklenmez).
//
// Gerekçeler (Expo SDK 58 expo-sqlite web + Cloudflare Pages belgeleri, Aralık 2026):
// - COOP same-origin + COEP credentialless: Expo'nun expo-sqlite web için istediği başlıklar (SharedArrayBuffer).
//   Uygulama yalnızca asenkron SQLite API'sini kullanır; yalıtım olmayan tarayıcıda (ör. COEP credentialless
//   desteklemeyen Safari) da çalışır — tarayıcı testlerinde iki durum ayrı ayrı doğrulanır.
// - CORP same-origin: demo hiçbir kaynağını başka sitelere açmaz.
// - frame-ancestors 'self': demo yalnızca kendi tanıtım sayfasında çerçevelenebilir. X-Frame-Options eklenmez:
//   frame-ancestors varken tarayıcılar onu yok sayar (Firefox her çerçevede konsol uyarısı yazar).
// - Permissions-Policy: (interest-cohort yok: kaldırılmış FLoC özelliği, Chrome her yanıtta uyarı yazıyor) kamera yalnızca bu kökende (fotoğraf çekme dosya seçicisi); mikrofon, konum, ödeme kapalı.
// - Hash'li paket ve varlıklar (/_expo/static, /assets) değişmez: uzun önbellek. index.html önbelleklenmez.
// - _redirects GEREKMEZ: Pages, 404.html olmayan sitede bulunmayan yollar için kök index.html'i döndürür
//   (SPA geri dönüşü; /job/j43 gibi yollar sayfa yenilemede çalışır). "/* /index.html 200" kuralı varlık
//   isteklerini de yakalayabileceği için bilerek eklenmedi.
// - X-Content-Type-Options: nosniff açıkça eklenir: Pages bunu kendisi gönderir, Workers Static Assets göndermez
//   (canlı yanıtlarda doğrulandı, Aralık 2026). Tüm dosyaların türleri doğru olduğu için davranış değişmez.
// - Aynı _headers dosyası Workers Static Assets'te de geçerlidir (scripts/demo/wrangler.jsonc).
// - .wasm için Content-Type eklenmez: Pages standart MIME türünü (application/wasm) kendisi verir; _headers ile
//   eklenen aynı başlık birleştirilip bozulurdu ("Duplicate headers are joined with commas").
export const HEADERS_FILE = `# Keşfiyat web demo — Cloudflare Pages başlıkları (scripts/demo/pagesConfig.mjs tarafından üretilir)
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: credentialless
  Cross-Origin-Resource-Policy: same-origin
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=(), usb=()
  Content-Security-Policy: frame-ancestors 'self'
  X-Content-Type-Options: nosniff

/_expo/static/*
  Cache-Control: public, max-age=31536000, immutable

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/index.html
  Cache-Control: no-cache
`;

// Wrangler `pages deploy` yükleme dışı listesi (wrangler 4.176.0, wrangler-dist/cli.js → validate → IGNORE_LIST):
//   "_worker.js", "_redirects", "_headers", "_routes.json", "functions", "**/.DS_Store", "**/node_modules",
//   "**/.git", ".wrangler"
// Bu yollar statik dosya olarak YÜKLENMEZ (_headers/_redirects ayrıca yapılandırma olarak gönderilir). Dışa aktarım
// denetimi ve yerel sunucu aynı kuralı kullanır; böylece yerel test gerçekten yüklenecek dosya kümesini görür.
const IGNORED_ROOT_ENTRIES = new Set(['_worker.js', '_redirects', '_headers', '_routes.json', 'functions', '.wrangler']);
const IGNORED_ANY_SEGMENT = new Set(['.DS_Store', 'node_modules', '.git']);

/** dist köküne göre göreli yol (ör. "assets/node_modules/x.wasm") Wrangler tarafından yüklenmiyorsa true. */
export function skippedByPagesUpload(relPath) {
  const segs = relPath.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean);
  if (!segs.length) return false;
  if (IGNORED_ROOT_ENTRIES.has(segs[0])) return true;
  return segs.some((s) => IGNORED_ANY_SEGMENT.has(s));
}

/** _headers dosyasını Cloudflare Pages kurallarıyla ayrıştırır: { pattern: RegExp, headers: [name, value][] }[] */
export function parseHeaders(text) {
  const rules = [];
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      const src = raw.trim();
      const re = new RegExp('^' + src.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/:[A-Za-z]\w*/g, '[^/]+') + '$');
      current = { source: src, pattern: re, headers: [] };
      rules.push(current);
      continue;
    }
    const line = raw.trim();
    const i = line.indexOf(':');
    if (current && i > 0) current.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
  }
  return rules;
}

/** Bir yol için geçerli başlıklar. Aynı ad birden çok kuralda varsa Pages gibi virgülle birleştirilir. */
export function headersFor(rules, pathname) {
  const out = new Map();
  for (const r of rules) {
    if (!r.pattern.test(pathname)) continue;
    for (const [k, v] of r.headers) {
      const key = k.toLowerCase();
      out.set(key, out.has(key) ? `${out.get(key)}, ${v}` : v);
    }
  }
  return out;
}
