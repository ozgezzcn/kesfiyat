#!/usr/bin/env node
// Web demo varlık doğrulaması — sunucunun GERÇEKTEN döndürdüğü baytlar ve başlıklar üzerinden (tarayıcı gerekmez):
//   node scripts/demo/verify-assets.mjs --base=http://localhost:8086 [--dir=dist-demo] [--json=<dosya>]
//   node scripts/demo/verify-assets.mjs --base=https://ios-check.kesfiyat-demo.pages.dev
//
// Denetimler (her biri ayrı; biri bile başarısızsa çıkış kodu 1):
// - dist içindeki her statik dosya: HTTP 200, gövdenin SHA-256'sı yereldeki dosyayla aynı, HTML olmayan dosyada
//   text/html dönmüyor (eksik dosyaya SPA geri dönüşüyle index.html gelmesi böyle yakalanır).
// - .wasm: Content-Type tam olarak application/wasm, ilk dört bayt 00 61 73 6d, SHA-256 eşleşmesi.
// - SQLite worker'ının istediği wasm adresi dist'te var, Pages'e yüklenen kümede ve sunucudan WASM olarak geliyor.
// - Paketlerde /assets/node_modules/ adresi kalmamış (Wrangler bu klasörü yüklemez).
// - Kök sayfada _headers'taki güvenlik başlıkları sunucudan geliyor (istemci tarafında hiçbir başlık eklenmez).
// - Doğrudan rota (/job/j43) 200 + HTML (SPA geri dönüşü).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { headersFor, parseHeaders, skippedByPagesUpload } from './pagesConfig.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, ...v]) => [k, v.length ? v.join('=') : 'true']));
const BASE = (args.base ?? '').replace(/\/+$/, '');
const DIR = path.resolve(args.dir ?? path.join(ROOT, 'dist-demo'));
if (!BASE) {
  console.error('Kullanım: node scripts/demo/verify-assets.mjs --base=<adres> [--dir=dist-demo] [--json=<dosya>]');
  process.exit(2);
}

const WASM_MAGIC = '0061736d';
const checks = [];
const record = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? '✔' : '✘'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const urlFor = (rel) => (rel === 'index.html' ? `${BASE}/` : `${BASE}/${rel.split('/').map(encodeURIComponent).join('/')}`);

function listFiles(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(dir, p).replace(/\\/g, '/'));
    }
  })(dir);
  return out.sort();
}

async function get(url) {
  const res = await fetch(url, { redirect: 'follow', cache: 'no-store' });
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get('content-type') ?? '', headers: res.headers, body, finalUrl: res.url };
}

const files = listFiles(DIR);
const served = files.filter((f) => f !== '_headers' && f !== '_redirects');
console.log(`[verify-assets] ${BASE}  (yerel: ${path.relative(ROOT, DIR) || DIR}, ${served.length} dosya)`);

// 1) Yükleme kümesi: Wrangler'ın atlayacağı dosya dist'te kalmamalı
const skipped = served.filter((f) => skippedByPagesUpload(f));
record('dist: Wrangler\'ın yüklemeyeceği dosya yok', skipped.length === 0, skipped.length ? `${skipped.length} dosya: ${skipped.slice(0, 3).join(', ')}…` : `${served.length} dosyanın tamamı yüklenir`);

// 2) Paketlerde node_modules adresi
const jsFiles = served.filter((f) => f.endsWith('.js'));
const nmRefs = jsFiles.filter((f) => fs.readFileSync(path.join(DIR, f), 'utf8').includes('/assets/node_modules/'));
record('paketlerde /assets/node_modules/ adresi yok', nmRefs.length === 0, nmRefs.join(', '));

// 3) Worker'ın wasm adresi
const workers = jsFiles.filter((f) => /(^|\/)worker-[0-9a-f]+\.js$/.test(f));
let wasmRel = null;
for (const w of workers) {
  const m = /["'](\/assets\/[^"']+\.wasm)["']/.exec(fs.readFileSync(path.join(DIR, w), 'utf8'));
  if (m) wasmRel = decodeURIComponent(m[1]).replace(/^\//, '');
}
record('SQLite worker wasm adresini içeriyor', !!wasmRel, wasmRel ? `/${wasmRel}` : `worker: ${workers.join(', ') || 'bulunamadı'}`);
if (wasmRel) {
  record('worker wasm adresi dist\'te mevcut ve yüklenen kümede', fs.existsSync(path.join(DIR, wasmRel)) && !skippedByPagesUpload(wasmRel), wasmRel);
}

// 4) Her dosya sunucudan doğru baytlarla
const failures = [];
const wasmResults = [];
let i = 0;
async function worker() {
  while (i < served.length) {
    const rel = served[i++];
    const local = fs.readFileSync(path.join(DIR, rel));
    try {
      const r = await get(urlFor(rel));
      const problems = [];
      if (r.status !== 200) problems.push(`HTTP ${r.status}`);
      if (!rel.endsWith('.html') && /text\/html/i.test(r.type)) problems.push(`HTML döndü (${r.type})`);
      if (sha256(r.body) !== sha256(local)) problems.push(`SHA-256 farklı (${r.body.length} / ${local.length} bayt; ilk baytlar ${r.body.subarray(0, 4).toString('hex')})`);
      if (rel.endsWith('.wasm')) {
        const magic = r.body.subarray(0, 4).toString('hex');
        const ct = r.type.split(';')[0].trim().toLowerCase();
        wasmResults.push({ rel, status: r.status, contentType: r.type, magic, sha256: sha256(r.body), expectedSha256: sha256(local), bytes: r.body.length });
        if (ct !== 'application/wasm') problems.push(`Content-Type "${r.type}"`);
        if (magic !== WASM_MAGIC) problems.push(`ilk dört bayt ${magic} (beklenen ${WASM_MAGIC})`);
      }
      if (problems.length) failures.push(`${rel}: ${problems.join('; ')}`);
    } catch (e) {
      failures.push(`${rel}: ${e.message}`);
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
record(`tüm statik dosyalar sunucudan aynı baytlarla geliyor (${served.length})`, failures.length === 0, failures.slice(0, 8).join(' | '));
for (const w of wasmResults) {
  const ok = w.status === 200 && w.contentType.split(';')[0].trim().toLowerCase() === 'application/wasm' && w.magic === WASM_MAGIC && w.sha256 === w.expectedSha256;
  record(`WASM ${w.rel}`, ok, `HTTP ${w.status}, ${w.contentType || 'Content-Type yok'}, ilk baytlar ${w.magic}, ${w.bytes} bayt, SHA-256 ${w.sha256.slice(0, 16)}…${w.sha256 === w.expectedSha256 ? ' (eşleşiyor)' : ` (beklenen ${w.expectedSha256.slice(0, 16)}…)`}`);
}
if (!wasmResults.length) record('dist\'te .wasm dosyası var', false);

// 5) Güvenlik başlıkları sunucudan
const headersPath = path.join(DIR, '_headers');
if (fs.existsSync(headersPath)) {
  const expected = headersFor(parseHeaders(fs.readFileSync(headersPath, 'utf8')), '/');
  const r = await get(`${BASE}/`);
  const missing = [...expected].filter(([k, v]) => (r.headers.get(k) ?? '') !== v).map(([k, v]) => `${k}: "${r.headers.get(k) ?? '—'}" (beklenen "${v}")`);
  record('kök sayfa: _headers başlıkları sunucudan geliyor', missing.length === 0, missing.length ? missing.join(' | ') : [...expected.keys()].join(', '));
}

// 6) Doğrudan rota
{
  const r = await get(`${BASE}/job/j43`);
  record('doğrudan rota /job/j43: 200 + HTML', r.status === 200 && /text\/html/i.test(r.type), `HTTP ${r.status}, ${r.type}`);
}

const failed = checks.filter((c) => !c.ok);
const summary = { base: BASE, dir: DIR, at: new Date().toISOString(), ok: failed.length === 0, checks, wasm: wasmResults };
if (args.json) {
  fs.mkdirSync(path.dirname(path.resolve(args.json)), { recursive: true });
  fs.writeFileSync(path.resolve(args.json), JSON.stringify(summary, null, 2));
}
console.log(`[verify-assets] ${checks.length - failed.length}/${checks.length} denetim başarılı`);
process.exit(failed.length ? 1 : 0);
