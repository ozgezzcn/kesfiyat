#!/usr/bin/env node
// Web demo ilk açılış ölçümü (Chromium, Playwright): ağ kaynaklı ve uygulama kaynaklı gecikmeyi ayırmak için.
//   node scripts/demo/perf.mjs --base=<adres> [--runs=3] [--network=none|slow] [--viewport=mobile|desktop] [--json=<dosya>]
//
// - Her "soğuk" deneme yeni, boş bir tarayıcı oturumudur (önbellek, OPFS, IndexedDB yok: örnek veri ilk kez oluşur).
//   Aynı oturumda ikinci açılış "sıcak" denemedir (HTTP önbelleği dolu, veri zaten var).
// - --network=slow: Chrome DevTools ağ kısıtlaması (5 Mbit/s indirme, 1 Mbit/s yükleme, 150 ms gidiş-dönüş).
//   Yerel sunucuya karşı "none" uygulamanın kendi maliyetini, "slow" aynı ağ koşulunda tekrarlanabilir sonucu verir.
// - Ölçülenler: TTFB, ilk boyama (FCP), marka görünümü (statik açılış veya uygulama açılış katmanı), uygulama
//   hazır (soğukta örnek veri + karşılama penceresi; sıcakta açılış katmanı kalkmış, sekmeler görünür), ana iş parçacığında JS süresi, aktarılan veri ve kritik dosyaların indirme aralıkları.
// Hiçbir başlık veya yanıt değiştirilmez; yalnızca gözlem yapılır.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pw = require('playwright-core');

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, ...v]) => [k, v.length ? v.join('=') : 'true']));
const BASE = (args.base ?? '').replace(/\/+$/, '');
if (!BASE) {
  console.error('Kullanım: node scripts/demo/perf.mjs --base=<adres> [--runs=3] [--network=none|slow] [--viewport=mobile|desktop] [--json=<dosya>]');
  process.exit(2);
}
const RUNS = Number(args.runs ?? 3);
const NETWORK = args.network ?? 'none';
const DESKTOP = args.viewport === 'desktop';
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const SLOW = { offline: false, latency: 150, downloadThroughput: (5 * 1024 * 1024) / 8, uploadThroughput: (1 * 1024 * 1024) / 8 };

const KEY = [
  ['html', (u) => new URL(u).pathname === '/'],
  ['js: ana paketler', (u) => /\/(entry|__common|__expo-metro-runtime)-[0-9a-f]+\.js$/.test(u)],
  ['js: _layout', (u) => /\/_layout-[0-9a-f]+\.js$/.test(u)],
  ['font: Inter', (u) => /Inter_\d+\w+\.[0-9a-f]+\.ttf$/.test(u)],
  ['js: SQLite worker', (u) => /\/worker-[0-9a-f]+\.js$/.test(u)],
  ['wasm', (u) => /\.wasm$/.test(u)],
  ['foto: örnek mutfak', (u) => /kitchen\.[0-9a-f]+\.jpg$/.test(u)],
  ['js: ana sayfa rotası', (u) => /\/index-[0-9a-f]+\.js$/.test(u)],
  ['js: yedekleme modülü', (u) => /\/backup-[0-9a-f]+\.js$/.test(u)],
  ['font: Feather ikonları', (u) => /Feather\.[0-9a-f]+\.ttf$/.test(u)],
];

async function openOnce(ctx) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  if (NETWORK === 'slow') {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', SLOW);
  }
  const t0 = Date.now();
  const reqs = [];
  const onStart = (r) => reqs.push({ url: r.url(), start: Date.now() - t0, end: null, frame: r.frame?.() === page.mainFrame() ? 'top' : 'other' });
  const onEnd = (r) => {
    const e = [...reqs].reverse().find((x) => x.url === r.url() && x.end === null);
    if (e) e.end = Date.now() - t0;
  };
  ctx.on('request', onStart);
  ctx.on('requestfinished', onEnd);
  await page.goto(BASE + '/', { waitUntil: 'commit' });
  // Marka görünümü: statik HTML açılışı (#kd-splash) ya da uygulamanın açılış katmanı, ekranda görünür
  const brandAt = page
    .waitForFunction(() => {
      const el = document.querySelector('#kd-splash, [data-testid="launch-overlay"]');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    }, null, { timeout: 90000, polling: 50 })
    .then(() => Date.now() - t0);
  let target = page;
  if (DESKTOP) {
    await page.waitForSelector('iframe', { timeout: 90000 });
    target = page.frames().find((f) => f !== page.mainFrame());
  }
  // Hazır: karşılama penceresi (ilk açılış) ya da açılış katmanı kalkmış ve sekme çubuğu görünür (sıcak açılış)
  await target.waitForFunction(() => !!document.querySelector('[role=alertdialog]') || (!document.querySelector('[data-testid="launch-overlay"]') && document.querySelectorAll('[role=tab]').length > 2), null, { timeout: 90000, polling: 50 });
  const readyAt = Date.now() - t0;
  const brand = await brandAt.catch(() => null);
  const nav = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    return { ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), fcp: fcp ? Math.round(fcp.startTime) : null };
  });
  // Ağdan aktarılan bayt: sayfa, çerçeve VE SQLite worker'ı (worker kendi isteklerini ayrı kaydeder; önbellekten
  // gelen istekler 0 bayt sayılır, böylece aynı dosya iki kez sayılmaz)
  const sumEntries = () => performance.getEntriesByType('resource').concat(performance.getEntriesByType('navigation')).reduce((s, e) => s + (e.transferSize || 0), 0);
  const bytes = await target.evaluate(sumEntries);
  const topBytes = DESKTOP ? await page.evaluate(sumEntries) : 0;
  let workerBytes = 0;
  for (const w of page.workers()) workerBytes += await w.evaluate(sumEntries).catch(() => 0);
  const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  ctx.off('request', onStart);
  ctx.off('requestfinished', onEnd);
  const waterfall = KEY.map(([name, test]) => {
    const hits = reqs.filter((r) => test(r.url));
    if (!hits.length) return { name, count: 0 };
    return { name, count: hits.length, start: Math.min(...hits.map((h) => h.start)), end: Math.max(...hits.map((h) => h.end ?? NaN)) };
  });
  await page.close();
  return {
    ttfb: nav.ttfb,
    fcp: nav.fcp,
    brandVisible: brand,
    load: nav.load,
    sampleDataReady: readyAt,
    mainThreadScriptMs: Math.round((metrics.ScriptDuration ?? 0) * 1000),
    transferMiB: +((bytes + topBytes + workerBytes) / 1048576).toFixed(2),
    requests: reqs.length,
    waterfall,
  };
}

const browser = await pw.chromium.launch({ executablePath: CHROME });
const runs = [];
try {
  for (let i = 1; i <= RUNS; i++) {
    const ctx = await browser.newContext({
      viewport: DESKTOP ? { width: 1440, height: 900 } : { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: !DESKTOP,
      isMobile: !DESKTOP,
      locale: 'tr-TR',
      timezoneId: 'Europe/Istanbul',
    });
    const cold = await openOnce(ctx);
    const warm = await openOnce(ctx).catch((e) => ({ error: String(e.message).split('\n')[0] }));
    await ctx.close();
    runs.push({ run: i, cold, warm });
    const f = (r) => (r.error ? `HATA ${r.error}` : `TTFB ${r.ttfb} ms · FCP ${r.fcp ?? '—'} ms · marka ${r.brandVisible ?? '—'} ms · veri hazır ${r.sampleDataReady} ms · JS ${r.mainThreadScriptMs} ms · ${r.transferMiB} MiB`);
    console.log(`#${i} soğuk: ${f(cold)}`);
    console.log(`#${i} sıcak: ${f(warm)}`);
  }
} finally {
  await browser.close();
}

const med = (xs) => {
  const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) / 2)] : null;
};
const summary = (key) => ({
  ttfb: med(runs.map((r) => r[key].ttfb)),
  fcp: med(runs.map((r) => r[key].fcp)),
  brandVisible: med(runs.map((r) => r[key].brandVisible)),
  sampleDataReady: med(runs.map((r) => r[key].sampleDataReady)),
  mainThreadScriptMs: med(runs.map((r) => r[key].mainThreadScriptMs)),
  transferMiB: med(runs.map((r) => r[key].transferMiB)),
});
const out = { base: BASE, network: NETWORK, viewport: DESKTOP ? 'desktop 1440×900' : 'mobile 390×844', runs: RUNS, at: new Date().toISOString(), median: { cold: summary('cold'), warm: summary('warm') }, detail: runs };
console.log(`[perf] medyan soğuk: ${JSON.stringify(out.median.cold)}`);
console.log(`[perf] medyan sıcak: ${JSON.stringify(out.median.warm)}`);
console.log('[perf] soğuk açılış şelalesi (#1):');
for (const w of runs[0].cold.waterfall) console.log(`  ${w.name.padEnd(24)} ${w.count ? `${String(w.start).padStart(6)} → ${String(w.end).padStart(6)} ms (${w.count})` : '—'}`);
if (args.json) {
  fs.mkdirSync(path.dirname(path.resolve(args.json)), { recursive: true });
  fs.writeFileSync(path.resolve(args.json), JSON.stringify(out, null, 2));
}
