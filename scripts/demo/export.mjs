#!/usr/bin/env node
// Web demo üretim çıktısı (Cloudflare Pages statik dağıtımı):  npm run demo:export
//   1. EXPO_PUBLIC_DEMO_MODE=true ile `expo export -p web` (önbellek temizlenir: ortam değişkeni pakete gömülür)
//   2. index.html: mobil görünüm (viewport-fit=cover, dinamik yükseklik), açıklama ve tema rengi; statik açılış
//      görünümü ve açılış dosyalarının ön yüklemesi (scripts/demo/startupHtml.mjs)
//   3. _headers (scripts/demo/pagesConfig.mjs)
//   4. Denetim: kaynak haritası yok, 25 MiB üstü dosya yok, Wrangler'ın yüklemeyeceği (node_modules vb.) dosya yok,
//      paketlerde /assets/node_modules/ adresi yok, SQLite wasm dosyası gerçekten WASM; dosya sayısı ve boyut raporu
//   Paket varlıkları /assets/vendor/ altına yazılır: metro.config.js → scripts/demo/assetPathPlugin.js
// Çıktı: dist-demo/ (git'e girmez). Bu betik hiçbir yere yükleme yapmaz.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { HEADERS_FILE, skippedByPagesUpload } from './pagesConfig.mjs';
import { buildStartupHtml } from './startupHtml.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'dist-demo');
const log = (...m) => console.log('[demo:export]', ...m);

fs.rmSync(OUT, { recursive: true, force: true });
log('expo export -p web (EXPO_PUBLIC_DEMO_MODE=true)…');
// Sabit komut (kullanıcı girdisi yok); Windows'ta npx.cmd için kabuk gerekir
const r = spawnSync('npx expo export -p web --output-dir dist-demo --clear', {
  cwd: ROOT,
  shell: true,
  stdio: 'inherit',
  env: { ...process.env, EXPO_PUBLIC_DEMO_MODE: 'true', CI: '1', EXPO_NO_TELEMETRY: '1', NODE_ENV: 'production' },
});
if (r.status !== 0) process.exit(r.status ?? 1);

// ---------------------------------------------------------------- index.html
const indexPath = path.join(OUT, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
const description = 'Keşfiyat interactive demo — photo-based measurements, quotes, payments and installation planning for tradespeople. Runs in your browser with fictional sample data.';
const head = [
  '<meta name="description" content="' + description + '" />',
  '<meta name="theme-color" content="#F6F8F7" media="(prefers-color-scheme: light)" />',
  '<meta name="theme-color" content="#101416" media="(prefers-color-scheme: dark)" />',
  '<meta name="color-scheme" content="light dark" />',
  '<meta property="og:title" content="Keşfiyat — Interactive Demo" />',
  '<meta property="og:description" content="' + description + '" />',
  // Dinamik görünüm yüksekliği (mobil tarayıcı araç çubukları), lastik kaydırma ve çift dokunma yakınlaştırması kapalı
  '<style id="kesfiyat-demo">html,body{overscroll-behavior:none;-webkit-text-size-adjust:100%;text-size-adjust:100%}@supports (height:100dvh){html,body{height:100dvh}}body{background:#F6F8F7;touch-action:manipulation}@media (prefers-color-scheme:dark){body{background:#101416}}input:focus,textarea:focus{outline:none}</style>',
].join('\n    ');
html = html
  .replace('<html lang="en">', '<html lang="tr">')
  .replace(/<title>[^<]*<\/title>/, '<title>Keşfiyat — Interactive Demo</title>')
  .replace(/<meta name="viewport"[^>]*\/>/, '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />')
  .replace('</head>', `  ${head}\n  </head>`);
// Örnek veri işareti uygulamadaki tanımdan okunur (src/demo/config.ts → DEMO_KEYS.seed)
const seedKey = /seed:\s*'([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'src/demo/config.ts'), 'utf8'))?.[1];
if (!seedKey) throw new Error('src/demo/config.ts içinde DEMO_KEYS.seed bulunamadı');
const startup = buildStartupHtml(OUT, ROOT, { seedKey });
const ROOT_DIV = '<div id="root"></div>';
if (html.split(ROOT_DIV).length !== 2) throw new Error('index.html içinde tek bir <div id="root"></div> bekleniyor');
html = html.replace('</head>', `  ${startup.head.join('\n    ')}\n  </head>`).replace(ROOT_DIV, `${ROOT_DIV}\n    ${startup.body}`);
log(`açılış: statik görünüm + ${startup.head.filter((h) => h.startsWith('<link')).length} ön yükleme bağlantısı + rota/worker/fotoğraf betiği`);
if (!html.includes('viewport-fit=cover') || !html.includes('kesfiyat-demo') || !html.includes('id="kd-splash"')) throw new Error('index.html beklenen biçimde değil');
fs.writeFileSync(indexPath, html);

// ---------------------------------------------------------------- Cloudflare Pages
fs.writeFileSync(path.join(OUT, '_headers'), HEADERS_FILE);

// ---------------------------------------------------------------- denetim
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else files.push({ rel: path.relative(OUT, p).replace(/\\/g, '/'), size: fs.statSync(p).size });
  }
})(OUT);
const maps = files.filter((f) => f.rel.endsWith('.map'));
if (maps.length) throw new Error(`Kaynak haritası çıktıda: ${maps.map((m) => m.rel).join(', ')}`);
const big = files.filter((f) => f.size > 25 * 1024 * 1024);
if (big.length) throw new Error(`Cloudflare Pages 25 MiB sınırını aşan dosya: ${big.map((b) => b.rel).join(', ')}`);
if (files.length > 20000) throw new Error('Cloudflare Pages ücretsiz plan 20.000 dosya sınırı aşıldı');
// Wrangler `pages deploy` node_modules, .git, functions vb. yolları yüklemez; böyle bir dosya canlıda index.html'e düşer.
const notUploaded = files.filter((f) => f.rel !== '_headers' && skippedByPagesUpload(f.rel));
if (notUploaded.length) throw new Error(`Wrangler bu dosyaları Pages'e yüklemez: ${notUploaded.map((f) => f.rel).join(', ')}`);
const nmRefs = files.filter((f) => f.rel.endsWith('.js') && fs.readFileSync(path.join(OUT, f.rel), 'utf8').includes('/assets/node_modules/'));
if (nmRefs.length) throw new Error(`Paketlerde /assets/node_modules/ adresi kaldı: ${nmRefs.map((f) => f.rel).join(', ')}`);
const wasm = files.filter((f) => f.rel.endsWith('.wasm'));
if (!wasm.length) throw new Error('SQLite wasm dosyası çıktıda yok');
for (const w of wasm) {
  const magic = fs.readFileSync(path.join(OUT, w.rel)).subarray(0, 4).toString('hex');
  if (magic !== '0061736d') throw new Error(`${w.rel} WASM değil (ilk baytlar ${magic})`);
  log(`wasm: /${w.rel} (${w.size} bayt)`);
}
const total = files.reduce((a, f) => a + f.size, 0);
const js = files.filter((f) => f.rel.endsWith('.js')).reduce((a, f) => a + f.size, 0);
const report = {
  createdAt: new Date().toISOString(),
  files: files.length,
  totalBytes: total,
  jsBytes: js,
  largest: [...files].sort((a, b) => b.size - a.size).slice(0, 8),
};
log(`${files.length} dosya, toplam ${(total / 1024 / 1024).toFixed(2)} MiB (JS ${(js / 1024 / 1024).toFixed(2)} MiB)`);
for (const f of report.largest) log(`  ${(f.size / 1024).toFixed(0).padStart(6)} KiB  ${f.rel}`);
log('hazır: dist-demo/ (kökte index.html ve _headers)');
