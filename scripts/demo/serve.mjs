#!/usr/bin/env node
// Web demo üretim çıktısını (dist-demo) Cloudflare Pages statik sunumuna yakın şekilde yerelde sunar:
//   npm run demo:serve                  (varsayılan port 8086; doluysa sonraki boş port)
//   npm run demo:serve -- --port=8087 --dir=<klasör> --no-headers --all-files
// - Başlıklar YALNIZCA çıktıdaki _headers dosyasından okunur (Pages kuralları: desen, splat, birleştirme).
//   --no-headers: _headers uygulanmaz (COOP/COEP olmayan barındırma ve Safari benzeri yalıtımsız durum testi).
// - Yalnızca Wrangler'ın Pages'e GERÇEKTEN yüklediği dosyalar sunulur (pagesConfig.mjs → skippedByPagesUpload; ör.
//   node_modules klasörleri yüklenmez). Böyle bir dosya istenirse Pages gibi SPA geri dönüşü (index.html) döner.
//   --all-files: bu süzme kapatılır (yalnızca karşılaştırma için).
// - Yol çözümü: dosya → <yol>.html → <yol>/index.html → (404.html yoksa) kök index.html, durum 200 (Pages SPA geri dönüşü).
// - Varsayılan MIME türleri; .wasm → application/wasm. X-Content-Type-Options: nosniff (Pages varsayılanı).
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { headersFor, parseHeaders, skippedByPagesUpload } from './pagesConfig.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? 'true']));
const DIR = path.resolve(args.dir ?? path.join(ROOT, 'dist-demo'));
const RESERVED = new Set([8081, 8082, 8083, 8084, 8090]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

if (!fs.existsSync(path.join(DIR, 'index.html'))) {
  console.error(`[demo:serve] ${DIR} içinde index.html yok. Önce: npm run demo:export`);
  process.exit(1);
}
const headersPath = path.join(DIR, '_headers');
const rules = args['no-headers'] === 'true' || !fs.existsSync(headersPath) ? [] : parseHeaders(fs.readFileSync(headersPath, 'utf8'));
const has404 = fs.existsSync(path.join(DIR, '404.html'));
const uploadFilter = args['all-files'] !== 'true';

function resolveFile(pathname) {
  const safe = path.normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  const base = path.join(DIR, safe);
  if (!base.startsWith(DIR)) return null;
  for (const c of [base, `${base}.html`, path.join(base, 'index.html')]) {
    if (!fs.existsSync(c) || !fs.statSync(c).isFile() || /[/\\]_(headers|redirects)$/.test(c)) continue;
    if (uploadFilter && skippedByPagesUpload(path.relative(DIR, c))) continue;
    return c;
  }
  return null;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let file = resolveFile(url.pathname);
  let status = 200;
  if (!file) {
    if (has404) {
      file = path.join(DIR, '404.html');
      status = 404;
    } else file = path.join(DIR, 'index.html'); // SPA geri dönüşü
  }
  const hdr = headersFor(rules, url.pathname);
  // Pages: index.html için kurallar "/index.html" yoluna da uygulanır (SPA geri dönüşünde istenen yol geçerlidir)
  res.statusCode = status;
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [k, v] of hdr) res.setHeader(k, v);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
});

const free = (port) =>
  new Promise((r) => {
    const s = net.createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true)));
    s.listen(port, '0.0.0.0');
  });

let port = Number(args.port ?? 8086);
while (RESERVED.has(port) || !(await free(port))) port++;
server.listen(port, () => console.log(`[demo:serve] http://localhost:${port}  (${path.relative(ROOT, DIR) || DIR}${rules.length ? ', _headers uygulanıyor' : ', _headers UYGULANMIYOR'}${uploadFilter ? ', Pages yükleme kümesi' : ', TÜM dosyalar'})`));
