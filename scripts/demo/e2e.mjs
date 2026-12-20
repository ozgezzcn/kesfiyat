// Web demo uçtan uca testi — ÜRETİM çıktısı (dist-demo) üzerinde, gerçek yerel HTTP sunucusu (serve.mjs) ile.
// Güvenlik başlıkları test tarayıcısında EKLENMEZ: sunucu dist-demo/_headers dosyasını uygular (Cloudflare Pages
// ile aynı kurallar). Başlıksız çalışma ayrıca denenir (--no-headers: çapraz köken yalıtımı olmayan tarayıcı).
// Tek tarayıcı, sıralı akışlar; her akıştan sonra tarayıcı kapatılır.
//
//   npm run demo:export
//   node scripts/demo/e2e.mjs --out=<klasör> [--browsers=chromium,webkit,firefox] [--only=main,desktop,...]
//   node scripts/demo/e2e.mjs --base=https://<canlı adres> --out=<klasör>   (CANLI: yerel sunucu başlatılmaz; başlıklar
//     ve dosyalar yayın sunucusundan gelir; başlıksız yerel akış çalışmaz. dist-demo, yayınlanan çıktıyla aynı olmalı)
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const pw = require('playwright-core');

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? 'true']));
const OUT = path.resolve(args.out ?? path.join(ROOT, 'dist-demo-e2e'));
const BROWSERS = (args.browsers ?? 'chromium,webkit,firefox').split(',');
const ONLY = args.only ? args.only.split(',') : null;
const want = (k) => !ONLY || ONLY.includes(k);
const LIVE = args.base ? args.base.replace(/\/+$/, '') : null;
fs.mkdirSync(OUT, { recursive: true });

const results = { target: LIVE ?? 'yerel serve.mjs (dist-demo)', startedAt: new Date().toISOString(), steps: [], shots: [], console: [], metrics: {}, browsers: {} };
const log = (...a) => console.log('[e2e]', ...a);

// SQLite wasm beklentisi dist-demo'dan okunur: worker'ın istediği adres ve dosyanın SHA-256'sı.
const DIST = path.join(ROOT, 'dist-demo');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function expectedWasm() {
  const dir = path.join(DIST, '_expo/static/js/web');
  for (const f of fs.readdirSync(dir).filter((n) => /^worker-[0-9a-f]+\.js$/.test(n))) {
    const m = /["'](\/assets\/[^"']+\.wasm)["']/.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (m) return { pathname: m[1], sha256: sha256(fs.readFileSync(path.join(DIST, decodeURIComponent(m[1]).slice(1)))) };
  }
  throw new Error('dist-demo worker dosyasında wasm adresi bulunamadı');
}

// ---------------------------------------------------------------- sunucu

function startServer(extra = []) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(ROOT, 'scripts/demo/serve.mjs'), ...extra], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    const t = setTimeout(() => reject(new Error('sunucu başlamadı')), 15000);
    p.stdout.on('data', (d) => {
      const m = /http:\/\/localhost:(\d+)/.exec(String(d));
      if (m) {
        clearTimeout(t);
        resolve({ url: `http://localhost:${m[1]}`, stop: () => p.kill() });
      }
    });
    p.stderr.on('data', (d) => process.stderr.write(d));
    p.on('exit', (c) => c && reject(new Error(`sunucu çıktı: ${c}`)));
  });
}

// ---------------------------------------------------------------- tarayıcı

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));

async function launch(name) {
  const type = pw[name];
  const opts = { headless: true };
  if (name === 'chromium' && CHROME) opts.executablePath = CHROME;
  const b = await type.launch(opts);
  results.browsers[name] = { version: b.version(), executable: name === 'chromium' && CHROME ? path.basename(CHROME) : 'playwright' };
  return b;
}

let BASE = '';
let currentPage = null;

async function context(browser, { width, height, scheme = 'light', mobile = false, name }) {
  const isChromium = browser.browserType().name() === 'chromium';
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    colorScheme: scheme,
    locale: 'tr-TR',
    timezoneId: 'Europe/Istanbul',
    hasTouch: mobile,
    // Firefox "isMobile" desteklemez; dokunma + dar görünüm yine mobil düzeni açar
    ...(mobile && browser.browserType().name() !== 'firefox' ? { isMobile: true } : {}),
    reducedMotion: 'reduce',
  });
  // İşletim sisteminin yazdırma penceresi otomasyonla kapatılamaz (headless Firefox'ta sayfayı kilitler). Yalnızca
  // print() çağrısı kaydedilir; belgenin içeriği ve çağrının yapıldığı ayrıca doğrulanır. Başka hiçbir API değişmez.
  await ctx.addInitScript(() => {
    window.print = () => {
      try {
        window.top.__printCalls = (window.top.__printCalls || 0) + 1;
      } catch {
        // farklı köken: sayılmaz
      }
    };
  });
  const page = await ctx.newPage();
  page.__label = name;
  page.__chromium = isChromium;
  page.setDefaultTimeout(25000);
  attachConsole(page, name);
  currentPage = page;
  return { ctx, page };
}

function attachConsole(page, where) {
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    const t = m.text();
    if (/Download the React DevTools/.test(t)) return;
    results.console.push({ where, type: m.type(), text: t.slice(0, 300) });
  });
  page.on('pageerror', (e) => results.console.push({ where, type: 'pageerror', text: e.message.slice(0, 300) }));
}

const settle = (p, ms = 500) => p.waitForTimeout(ms);
const V = (l) => l.filter({ visible: true });
const button = (p, name) => V(p.getByRole('button', { name, exact: true })).last();
const field = (p, name) => V(p.getByLabel(name, { exact: true })).last();
async function tap(p, name, ms = 500) {
  await button(p, name).click();
  await settle(p, ms);
}
async function fill(p, name, value) {
  const f = field(p, name);
  await f.click();
  await f.fill(value);
}
const bodyText = (p) => p.locator('body').innerText();
async function expectText(p, needle, where, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const t = await bodyText(p).catch(() => '');
    if (typeof needle === 'string' ? t.includes(needle) : needle.test(t)) return;
    await p.waitForTimeout(250);
  }
  throw new Error(`${where}: "${needle}" görünmüyor`);
}
async function expectNoText(p, needle, where) {
  const t = await bodyText(p);
  if (t.includes(needle)) throw new Error(`${where}: "${needle}" görünmemeliydi`);
}

/** Uygulama hazır: demo rozeti veya herhangi bir sekme görünür (frame: iframe içi). */
async function appReady(p, timeout = 60000) {
  await p.waitForFunction(() => document.querySelectorAll('[role=button],[role=tab]').length > 2, null, { timeout });
  await settle(p, 400);
}
async function go(p, route) {
  await p.goto(BASE + route, { waitUntil: 'load' });
  await appReady(p);
}
/** Web demo onay penceresinde (role=alertdialog) düğmeye basar. */
async function dialogPress(p, label) {
  const d = V(p.locator('[role=alertdialog]')).last();
  await d.waitFor({ timeout: 10000 });
  await d.getByRole('button', { name: label, exact: true }).click();
  await settle(p, 500);
}
async function dismissWelcome(p) {
  const d = V(p.locator('[role=alertdialog]')).last();
  await d.waitFor({ timeout: 15000 });
  const t = await d.innerText();
  if (!t.includes('Bu bir demo uygulamasıdır. Gerçek müşteri veya finansal bilgilerinizi girmeyin.')) throw new Error('karşılama penceresinde uyarı metni yok');
  await d.getByRole('button', { name: 'Anladım', exact: true }).click();
  await settle(p, 400);
}

async function shot(p, folder, name, label) {
  const dir = path.join(OUT, folder);
  fs.mkdirSync(dir, { recursive: true });
  await settle(p, 350);
  const file = path.join(dir, `${name}.png`);
  await p.screenshot({ path: file });
  const vp = p.viewportSize();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => 0);
  results.shots.push({ file: path.relative(OUT, file), label, viewport: `${vp.width}x${vp.height}`, horizontalOverflowPx: overflow });
  if (overflow > 1) results.steps.push({ name: `yatay taşma: ${name}`, ok: false, error: `${overflow}px` });
}

let broken = false;
async function step(name, fn, { indep = false } = {}) {
  if (broken && !indep) {
    results.steps.push({ name, ok: false, status: 'atlandı' });
    log('⏭', name);
    return;
  }
  const t0 = Date.now();
  try {
    await fn();
    results.steps.push({ name, ok: true, ms: Date.now() - t0 });
    log('✔', name, `${Date.now() - t0} ms`);
  } catch (e) {
    const msg = String(e?.message ?? e).split('\n')[0];
    results.steps.push({ name, ok: false, error: msg });
    if (!indep) broken = true;
    log('✘', name, msg);
    if (currentPage) {
      const dir = path.join(OUT, '08-QA', 'hata-anlari');
      fs.mkdirSync(dir, { recursive: true });
      await currentPage.screenshot({ path: path.join(dir, name.replace(/[^a-z0-9ğüşıöç]+/gi, '-').slice(0, 70) + '.png') }).catch(() => {});
    }
  }
}

// ---------------------------------------------------------------- ölçü editörü

async function photoBox(p) {
  const boxes = await p.locator('img').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height })));
  const b = boxes.sort((a, c) => c.width * c.height - a.width * a.height)[0];
  if (!b || b.width < 50) throw new Error('Editör görseli bulunamadı');
  return b;
}
/** Çizgi sürükleme: Chromium mobilde gerçek dokunma olayları (CDP), diğerlerinde fare. */
async function drag(p, from, to) {
  const n = 12;
  if (p.__chromium && p.__touch) {
    const cdp = await p.context().newCDPSession(p);
    const tp = (x, y) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(...from) });
    for (let i = 1; i <= n; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(from[0] + ((to[0] - from[0]) * i) / n, from[1] + ((to[1] - from[1]) * i) / n) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  } else {
    await p.mouse.move(...from);
    await p.mouse.down();
    for (let i = 1; i <= n; i++) await p.mouse.move(from[0] + ((to[0] - from[0]) * i) / n, from[1] + ((to[1] - from[1]) * i) / n);
    await p.mouse.up();
  }
  await settle(p, 700);
}
async function drawFraction(p, [fx1, fy1, fx2, fy2]) {
  const b = await photoBox(p);
  await drag(p, [b.x + b.width * fx1, b.y + b.height * fy1], [b.x + b.width * fx2, b.y + b.height * fy2]);
}
const measureCount = async (p) => {
  const l = await V(p.getByRole('button', { name: /^Ölçü listesi, \d+ ölçü$/ })).last().getAttribute('aria-label');
  return Number(/(\d+)/.exec(l)[1]);
};
async function expectCount(p, n, where) {
  for (let i = 0; i < 20; i++) {
    if ((await measureCount(p)) === n) return;
    await settle(p, 200);
  }
  throw new Error(`${where}: ölçü sayısı ${await measureCount(p)}, beklenen ${n}`);
}
async function addMeasure(p, value, unit, name, line) {
  await tap(p, 'Ölçü ekle', 300);
  await drawFraction(p, line);
  await V(p.getByRole('radio', { name: unit, exact: true })).last().click();
  await V(p.getByLabel(`Ölçü değeri, ${unit}`, { exact: true })).last().fill(value);
  await field(p, 'Ölçü adı (isteğe bağlı)').fill(name);
  await tap(p, 'Ölçüyü ekle', 900);
}
const listOpen = (p) => tap(p, 'Liste', 600);
async function listClose(p) {
  const k = V(p.getByRole('button', { name: 'Kapat', exact: true })).last();
  if (await k.count()) await k.click();
  await settle(p, 400);
}
async function closeHint(p) {
  const h = V(p.getByRole('button', { name: 'İpucunu kapat', exact: true })).last();
  if (await h.count()) await h.click();
}

// ---------------------------------------------------------------- akışlar

const CUSTOMER = 'Deniz Kaya';
const JOB = 'Banyo tezgâhı';

/** 14 akışın ana zinciri (mobil, dokunmatik). */
async function mainFlow(browser, tag, { folder = '03-Mobile-Light', shots = true } = {}) {
  broken = false;
  const B = browser.browserType().name();
  const { ctx, page } = await context(browser, { width: 390, height: 844, mobile: true, name: `${B}-mobil` });
  page.__touch = true;
  let jobId = '';
  // Tarayıcının (SQLite worker'ı) gerçekten indirdiği wasm yanıtları: adres, durum, tür, ilk baytlar, SHA-256
  const wasmSeen = [];
  ctx.on('response', async (r) => {
    if (!/\.wasm(\?|$)/.test(r.url())) return;
    const entry = { url: r.url(), status: r.status(), type: r.headers()['content-type'] ?? '' };
    try {
      const b = await r.body();
      Object.assign(entry, { magic: b.subarray(0, 4).toString('hex'), sha256: sha256(b), bytes: b.length });
    } catch (e) {
      entry.error = String(e.message).split('\n')[0];
    }
    wasmSeen.push(entry);
  });
  const S = (f, n, l) => (shots ? shot(page, f, n, l) : Promise.resolve());
  try {
    // Veritabanı OPFS ister. Desteklemeyen tarayıcıda (ör. Windows için Playwright WebKit) sonsuz yükleme yerine
    // açık mesaj beklenir; uygulama akışları bu tarayıcıda çalıştırılamaz ve öyle raporlanır.
    await page.goto(BASE + '/favicon.ico');
    const opfs = await page.evaluate(() => navigator.storage.getDirectory().then(() => true, () => false));
    results.metrics[`${B} OPFS (navigator.storage.getDirectory)`] = opfs ? 'var' : 'YOK';
    if (!opfs) {
      await step(`${tag} OPFS yok: sonsuz yükleme yerine açık mesaj`, async () => {
        await page.goto(BASE + '/', { waitUntil: 'load' });
        await expectText(page, 'Origin Private File System', 'OPFS mesajı', 20000);
        await shot(page, '08-QA', `${B}-opfs-yok-mesaji`, `${B}: depolama yok mesajı`);
      });
      results.steps.push({ name: `${tag} uygulama akışları`, ok: false, status: 'atlandı', error: 'bu tarayıcı yapısında OPFS çalışmıyor (gerçek Safari 17+ desteklenir; gerçek cihazda doğrulanmadı)' });
      return;
    }
    await step(`${tag} 1. ilk açılış: örnek veri + karşılama uyarısı`, async () => {
      const t0 = Date.now();
      await page.goto(BASE + '/', { waitUntil: 'load' });
      await V(page.locator('[role=alertdialog]')).last().waitFor({ timeout: 60000 });
      const firstOpenMs = Date.now() - t0;
      const net = await page.evaluate(() => performance.getEntriesByType('resource').concat(performance.getEntriesByType('navigation')).reduce((s, e) => s + (e.transferSize || 0), 0));
      results.metrics[`${B} ilk açılış (karşılama penceresi görünene dek)`] = `${firstOpenMs} ms, ağ ${(net / 1024 / 1024).toFixed(2)} MiB`;
      if (shots) await shot(page, folder, '01-karsilama', 'İlk açılış: demo uyarısı');
      await dismissWelcome(page);
      await expectText(page, 'DEMO', 'demo rozeti');
      await expectText(page, 'Bekleyen tahsilat', 'ana sayfa');
      const iso = await page.evaluate(() => globalThis.crossOriginIsolated);
      results.metrics[`${B} crossOriginIsolated (gerçek _headers)`] = String(iso);
      await S(folder, '02-ana-sayfa', 'Ana sayfa (örnek veri)');
    });
    await step(`${tag} SQLite wasm: doğru adres, HTTP 200, application/wasm, 00 61 73 6d, SHA-256`, async () => {
      const exp = expectedWasm();
      const want = new URL(exp.pathname, BASE).href;
      if (!wasmSeen.length) throw new Error('tarayıcı hiç .wasm isteği yapmadı');
      const bad = wasmSeen.filter((w) => w.url !== want || w.status !== 200 || w.type.split(';')[0].trim() !== 'application/wasm' || w.magic !== '0061736d' || w.sha256 !== exp.sha256);
      results.metrics[`${B} SQLite wasm yanıtı`] = wasmSeen.map((w) => `${new URL(w.url).pathname} → HTTP ${w.status}, ${w.type}, ilk baytlar ${w.magic}, ${w.bytes} bayt, SHA-256 ${w.sha256 === exp.sha256 ? 'eşleşiyor' : `FARKLI (${w.sha256})`}${w.error ? `, ${w.error}` : ''}`).join(' | ');
      if (bad.length) throw new Error(`beklenmeyen wasm yanıtı: ${JSON.stringify(bad[0])} (beklenen ${exp.pathname}, SHA-256 ${exp.sha256.slice(0, 16)}…)`);
    });
    await step(`${tag} 2. örnek iş: Zeynep Arslan — Mutfak tezgâhı değişimi`, async () => {
      await go(page, '/job/j43');
      await expectText(page, 'Zeynep Arslan', 'iş detayı');
      await expectText(page, 'Mutfak tezgâhı değişimi', 'iş detayı');
      await S(folder, '03-ornek-is', 'Örnek iş detayı');
      await go(page, '/quote/q43');
      for (const m of ['14.700,00', '19.200,00', '3.840,00', '23.040,00', '6.912,00']) await expectText(page, m, 'örnek teklif');
      await S('06-Quote-Payment', `${B}-01-ornek-teklif`, 'Örnek teklif: 19.200 + KDV 3.840 = 23.040, kapora 6.912');
      await go(page, '/photo/p3');
      await closeHint(page);
      await expectCount(page, 2, 'örnek fotoğraf ölçüleri');
      await S('05-Measurement', `${B}-01-ornek-olcu`, 'Örnek fotoğraf ve 420 cm ölçü');
    });
    await step(`${tag} 3. yeni müşteri`, async () => {
      await go(page, '/');
      await tap(page, 'Müşteri ekle', 700);
      await fill(page, 'Ad soyad veya firma adı · zorunlu', CUSTOMER);
      await fill(page, 'Telefon', '0500 000 00 10');
      await fill(page, 'Semt / ilçe', 'Kadıköy');
      await tap(page, 'Kaydet', 1000);
      await page.waitForURL(/\/customer\//);
    });
    await step(`${tag} 4. yeni iş`, async () => {
      await tap(page, 'Yeni iş', 700);
      await fill(page, 'İş başlığı · zorunlu', JOB);
      await tap(page, 'İşi oluştur', 1200);
      await page.waitForURL(/\/job\//);
      jobId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);
      await expectText(page, JOB, 'yeni iş');
    });
    await step(`${tag} 5. örnek fotoğraf (kamera izni istenmez)`, async () => {
      let camera = false;
      page.on('filechooser', () => (camera = true));
      await tap(page, 'Fotoğraf ekle', 800);
      await S(folder, '04-fotograf-secenekleri', 'Fotoğraf ekleme seçenekleri');
      await V(page.getByRole('button', { name: /^Örnek mutfak fotoğrafı/ })).last().click();
      await V(page.getByRole('button', { name: 'Ölçü ekle', exact: true })).last().waitFor({ timeout: 30000 });
      await settle(page, 900);
      await closeHint(page);
      if (camera) throw new Error('örnek fotoğrafta dosya seçici açıldı');
    });
    await step(`${tag} 6. yeni ölçü: çiz, değer, cm/mm/m, düzenle, tutamaç, geri al/yinele`, async () => {
      await addMeasure(page, '420', 'cm', 'Tezgâh boyu', [0.08, 0.62, 0.92, 0.62]);
      await expectCount(page, 1, 'ilk ölçü');
      await addMeasure(page, '600', 'mm', 'Evye dolabı', [0.2, 0.3, 0.2, 0.55]);
      await addMeasure(page, '0,72', 'm', 'Dolap yüksekliği', [0.85, 0.66, 0.85, 0.95]);
      await expectCount(page, 3, 'üç ölçü');
      await expectText(page, '600 mm', 'mm etiketi');
      await expectText(page, '0,72 m', 'm etiketi');
      await tap(page, 'Geri al', 600);
      await expectCount(page, 2, 'geri al');
      await tap(page, 'Yinele', 600);
      await expectCount(page, 3, 'yinele');
      await tap(page, 'Geri al', 600);
      await expectCount(page, 2, 'ikinci geri al');
      // değer düzenleme: 420 → 425 → Geri al
      await listOpen(page);
      await V(page.getByRole('button', { name: 'Tezgâh boyu düzenle', exact: true })).last().click();
      await settle(page, 500);
      await V(page.getByLabel('Ölçü değeri, cm', { exact: true })).last().fill('425');
      await tap(page, 'Uygula', 800);
      await listClose(page);
      await expectText(page, '425 cm', 'düzenleme');
      await tap(page, 'Geri al', 700);
      await expectText(page, '420 cm', 'düzenlemeyi geri al');
      // tutamaç: çizgiyi seç, sağ ucu sürükle; çizgi konumu değişir, değer korunur
      await tap(page, 'Seç', 300);
      const b = await photoBox(page);
      await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.62);
      await settle(page, 500);
      const x2 = () => page.locator('[data-testid=measure-overlay] line').first().getAttribute('x2').then(Number);
      const before = await x2();
      await drag(page, [b.x + b.width * 0.92, b.y + b.height * 0.62], [b.x + b.width * 0.97, b.y + b.height * 0.66]);
      const after = await x2();
      if (!(after > before + 3)) throw new Error(`tutamaç sürüklenmedi (${before} → ${after})`);
      await expectText(page, '420 cm', 'tutamaç sonrası değer');
      await S('05-Measurement', `${B}-02-olcu-editoru`, 'Ölçü editörü: cm/mm ölçüler, seçili çizgi tutamaçları');
    });
    await step(`${tag} 7. ölçüden teklif kalemi (420 cm × 3.500 ₺/m)`, async () => {
      await listOpen(page);
      await V(page.getByRole('button', { name: 'Tezgâh boyu teklife ekle', exact: true })).last().click();
      await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
      await fill(page, 'Birim fiyat', '3500');
      await settle(page, 300);
      await expectText(page, '14.700,00', 'kalem önizleme');
      await S('05-Measurement', `${B}-03-teklife-ekle`, 'Ölçüden teklif kalemi: 4,20 m × 3.500 = 14.700');
      await tap(page, 'Teklife ekle', 1300);
    });
    await step(`${tag} 8. teklif: söküm/montaj kalemi, toplamlar üretim finans motorundan`, async () => {
      await go(page, `/job/${jobId}`);
      await V(page.getByRole('button', { name: /^Teklif .*Detayı aç$/ })).first().click();
      await V(page.getByText('Kalemler', { exact: true })).last().waitFor();
      await tap(page, 'Kalem ekle', 800);
      await fill(page, 'Kalem adı', 'Söküm ve montaj');
      await V(page.getByText('Hizmet', { exact: true })).last().click();
      await fill(page, 'Adet', '1');
      await fill(page, 'Birim fiyat', '4500');
      await tap(page, 'Teklife ekle', 1200);
      for (const m of ['19.200,00', '3.840,00', '23.040,00', '6.912,00']) await expectText(page, m, 'yeni teklif');
      await S('06-Quote-Payment', `${B}-02-yeni-teklif`, 'Yeni teklif: ara toplam 19.200, KDV 3.840, genel 23.040');
    });
    await step(`${tag} 9. PDF önizleme (yazdır / PDF olarak kaydet)`, async () => {
      await tap(page, 'Önizle ve PDF paylaş', 1000);
      await expectText(page, '23.040,00', 'önizleme');
      await S('06-Quote-Payment', `${B}-03-musteri-onizleme`, 'Müşteri önizlemesi');
      await tap(page, 'PDF oluştur ve paylaş', 1500);
      const frame = page.locator('iframe[data-testid=quote-print-frame]');
      await frame.waitFor({ state: 'attached', timeout: 10000 });
      await page.waitForFunction(() => window.__printCalls > 0, null, { timeout: 8000 });
      const html = await frame.getAttribute('srcdoc');
      if (!html.includes('23.040,00') || !html.includes('Söküm ve montaj')) throw new Error('PDF belgesinde tutar/kalem yok');
      for (const secret of ['Tahmini kâr', 'Kâr marjı', 'İç maliyet']) if (html.includes(secret)) throw new Error(`PDF'te iç bilgi: ${secret}`);
      if (shots) {
        const pdf = await ctx.newPage();
        await pdf.setViewportSize({ width: 794, height: 1123 });
        await pdf.setContent(html, { waitUntil: 'load' });
        await shot(pdf, '06-Quote-Payment', `${B}-04-pdf-belgesi`, 'PDF belgesi (yazdırılan üretim şablonu)');
        await pdf.close();
      }
    });
    await step(`${tag} 10. gönder → onay (web onay penceresi) → kapora 6.912,00 → kalan 16.128,00`, async () => {
      await go(page, `/job/${jobId}`);
      await V(page.getByRole('button', { name: /^Teklif .*Detayı aç$/ })).first().click();
      await V(page.getByText('Kalemler', { exact: true })).last().waitFor();
      await tap(page, 'Gönderildi olarak işaretle', 400);
      await shot(page, '08-QA', `${B}-web-onay-penceresi`, 'RN Alert yerine erişilebilir web onay penceresi');
      const d = V(page.locator('[role=alertdialog]')).last();
      await d.getByRole('button').last().click();
      await expectText(page, 'Teklif gönderildi olarak işaretlendi', 'gönderildi');
      await settle(page, 600);
      await tap(page, 'Müşteri onayladı', 400);
      await V(page.locator('[role=alertdialog]')).last().getByRole('button').last().click();
      await expectText(page, 'Teklif onaylandı', 'onay');
      await go(page, `/payment/new?jobId=${jobId}`);
      await V(page.getByRole('radio', { name: 'Kapora', exact: true })).last().click();
      await fill(page, 'Tutar', '6.912,00');
      await settle(page, 300);
      await S('06-Quote-Payment', `${B}-05-tahsilat`, 'Kapora tahsilatı 6.912,00');
      await tap(page, 'Tahsilatı kaydet', 300);
      await expectText(page, /Tahsilat kaydedildi/, 'tahsilat');
      await go(page, `/job/${jobId}`);
      await expectText(page, '16.128,00', 'kalan');
      await S('06-Quote-Payment', `${B}-06-is-finansi`, 'İş: tahsil 6.912, kalan 16.128');
    });
    await step(`${tag} 11. montaj planı (tarayıcı tarih seçici)`, async () => {
      await go(page, `/job/${jobId}/plan?kind=montaj`);
      const day = await page.evaluate(() => {
        const d = new Date(Date.now() + 7 * 864e5);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      });
      const input = V(page.locator('input[type=date]')).last();
      await input.fill(day);
      await settle(page, 300);
      await fill(page, 'Saat (isteğe bağlı)', '10:00');
      await S(folder, '05-montaj-plani', 'Montaj planı: tarih + saat');
      await tap(page, 'Montaj planla', 1200);
      await go(page, `/job/${jobId}`);
      await expectText(page, '10:00', 'montaj saati');
      await expectText(page, /Montaj/, 'montaj');
    });
    await step(`${tag} 12. sayfa yenileme: değişiklikler kalıcı, örnek veri çoğalmaz`, async () => {
      const seedBefore = await page.evaluate(() => localStorage.getItem('kesfiyat.demo.seed'));
      await page.reload({ waitUntil: 'load' });
      await appReady(page);
      await expectText(page, '16.128,00', 'yenileme sonrası kalan');
      await expectText(page, JOB, 'yenileme sonrası iş');
      const seedAfter = await page.evaluate(() => localStorage.getItem('kesfiyat.demo.seed'));
      if (!seedBefore || seedBefore !== seedAfter || seedBefore === 'pending') throw new Error(`örnek veri işareti değişti: ${seedBefore} → ${seedAfter}`);
      await go(page, '/customers');
      const t = await bodyText(page);
      const count = (s) => t.split(s).length - 1;
      if (count('Zeynep Arslan') !== 1) throw new Error(`Zeynep Arslan ${count('Zeynep Arslan')} kez listelendi`);
      if (count(CUSTOMER) !== 1) throw new Error(`${CUSTOMER} ${count(CUSTOMER)} kez listelendi`);
      // fotoğraf dosyası da kalıcı (IndexedDB): editör görseli yüklenir
      await go(page, '/photo/p3');
      const ok = await page.locator('img').evaluateAll((els) => els.some((e) => e.naturalWidth >= 1000));
      if (!ok) throw new Error('örnek fotoğraf yenilemeden sonra yüklenmedi');
    });
    await step(`${tag} dış eylemler: arama/WhatsApp açılmaz, açıklama gösterilir`, async () => {
      await go(page, '/customers');
      let popup = false;
      page.on('popup', () => (popup = true));
      const url = page.url();
      await V(page.getByRole('button', { name: 'Zeynep Arslan ara', exact: true })).first().click();
      await expectText(page, 'Arama demoda kapalı', 'arama');
      await dialogPress(page, 'Tamam');
      await V(page.getByRole('button', { name: 'Zeynep Arslan WhatsApp', exact: true })).first().click();
      await expectText(page, 'WhatsApp demoda kapalı', 'whatsapp');
      await dialogPress(page, 'Tamam');
      if (popup || page.url() !== url) throw new Error('dış bağlantı açıldı');
    }, { indep: true });
    await step(`${tag} ikinci sekme: sonsuz yükleme yok, açık mesaj`, async () => {
      const second = await ctx.newPage();
      attachConsole(second, `${B}-ikinci-sekme`);
      await second.goto(BASE + '/', { waitUntil: 'load' });
      await expectText(second, 'başka bir sekmede açık', 'ikinci sekme', 20000);
      await shot(second, '08-QA', `${B}-ikinci-sekme`, 'Aynı tarayıcıda ikinci sekme: açık mesaj');
      await second.close();
    }, { indep: true });
    await step(`${tag} 14. yalıtım: ayrı tarayıcı oturumu kendi verisini görür`, async () => {
      const other = await context(browser, { width: 390, height: 844, mobile: true, name: `${B}-ayri-oturum` });
      await other.page.goto(BASE + '/customers', { waitUntil: 'load' });
      await dismissWelcome(other.page);
      await expectText(other.page, 'Zeynep Arslan', 'ayrı oturum örnek veri');
      await expectNoText(other.page, CUSTOMER, 'ayrı oturum');
      await other.ctx.close();
      currentPage = page;
    }, { indep: true });
    await step(`${tag} 13. demo sıfırlama (Ayarlar)`, async () => {
      await go(page, '/settings');
      await expectText(page, 'Bu bir demo uygulamasıdır', 'ayarlar demo notu');
      await S(folder, '06-ayarlar-demo', 'Ayarlar: demo bölümü');
      await V(page.getByRole('button', { name: 'Demo verilerini sıfırla', exact: true })).last().click();
      await dialogPress(page, 'Sıfırla');
      await dismissWelcome(page);
      await go(page, '/customers');
      await expectText(page, 'Zeynep Arslan', 'sıfırlama sonrası örnek veri');
      await expectNoText(page, CUSTOMER, 'sıfırlama sonrası');
      const theme = await page.evaluate(() => Object.keys(localStorage).filter((k) => !k.startsWith('kesfiyat.')));
      results.metrics[`${B} sıfırlama sonrası demo dışı anahtarlar`] = JSON.stringify(theme);
    });
    await step(`${tag} konsolda hata ve uyarı yok (console.error/warn, sayfa hatası)`, async () => {
      // İzinli: yalnızca tarayıcı motorunun desteklemediği standart özellik bildirimleri (WebKit)
      const known = /Cross-Origin-Embedder-Policy header value 'credentialless' is not supported|Viewport argument key "interactive-widget" not recognized/;
      const errs = results.console.filter((c) => c.where === page.__label && !known.test(c.text));
      if (errs.length) throw new Error(`${errs.length} kayıt: ${errs.slice(0, 3).map((c) => `${c.type}: ${c.text}`).join(' | ')}`);
    }, { indep: true });
  } finally {
    await ctx.close();
  }
}

/** Masaüstü tanıtım sayfası: telefon çerçevesinde gerçek uygulama. */
async function desktopFlow(browser) {
  broken = false;
  for (const [w, h] of [[1440, 900], [1366, 768], [1920, 1080]]) {
    for (const scheme of ['light', 'dark']) {
      if (w !== 1440 && scheme === 'dark' && w !== 1366) continue;
      const { ctx, page } = await context(browser, { width: w, height: h, scheme, name: `masaustu-${w}-${scheme}` });
      const folder = scheme === 'light' ? '01-Desktop-Light' : '02-Desktop-Dark';
      try {
        await step(`masaüstü ${w}×${h} ${scheme}: tanıtım + telefonda uygulama`, async () => {
          const t0 = Date.now();
          await page.goto(BASE + '/', { waitUntil: 'load' });
          await V(page.getByText('From measurements to payments.')).first().waitFor();
          const frame = page.frameLocator('iframe');
          await frame.locator('[role=alertdialog]').last().waitFor({ timeout: 60000 });
          results.metrics[`masaüstü ${w}×${h} ilk açılış`] = `${Date.now() - t0} ms`;
          await frame.getByRole('button', { name: 'Anladım', exact: true }).click();
          await settle(page, 800);
          const geo = await page.evaluate(() => {
            const r = document.querySelector('iframe').getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, iso: crossOriginIsolated, lang: document.documentElement.lang };
          });
          if (geo.bottom > geo.h + 1 || geo.top < 0) throw new Error(`telefon görünüm dışına taşıyor: ${JSON.stringify(geo)}`);
          if (geo.sw > geo.w + 1 || geo.sh > geo.h + 1) throw new Error(`sayfa kaydırma çubuğu: ${JSON.stringify(geo)}`);
          if (geo.lang !== 'en') throw new Error('tanıtım sayfası lang=en değil');
          const cap = await V(page.getByText(/^Fictional sample data/)).first().boundingBox();
          if (!cap || cap.y + cap.height > h) throw new Error(`demo uyarı metni görünüm dışında: ${JSON.stringify(cap)}`);
          await shot(page, folder, `${w}x${h}-01-tanitim`, `Masaüstü tanıtım ${w}×${h} ${scheme}`);
          if (w === 1440) {
            await V(page.getByRole('button', { name: /^Measure on a photo/ })).first().click();
            await frame.getByRole('button', { name: 'Ölçü ekle', exact: true }).last().waitFor({ timeout: 20000 });
            await settle(page, 900);
            const hint = frame.getByRole('button', { name: 'İpucunu kapat', exact: true });
            if (await hint.count()) await hint.last().click();
            await shot(page, folder, `${w}x${h}-02-olcu`, 'Try it → Measure on a photo');
            if (scheme === 'light') {
              // fare tekerleğiyle yakınlaştırma (web)
              const img = frame.locator('img').last();
              const b0 = await img.boundingBox();
              await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
              for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -240);
              await settle(page, 600);
              const b1 = await img.boundingBox();
              if (!(b1.width > b0.width * 1.3)) throw new Error(`tekerlekle yakınlaştırma çalışmadı (${b0.width} → ${b1.width})`);
              await shot(page, '05-Measurement', 'desktop-yakinlastirma', 'Masaüstü: fare tekerleğiyle yakınlaştırma');
              await frame.getByRole('button', { name: 'Görünümü sıfırla', exact: true }).last().click().catch(() => {});
            }
            await V(page.getByRole('button', { name: /^Turn it into a quote/ })).first().click();
            await frame.getByText('Kalemler', { exact: true }).last().waitFor();
            await settle(page, 700);
            await shot(page, folder, `${w}x${h}-03-teklif`, 'Try it → Turn it into a quote');
            await V(page.getByRole('button', { name: /^Plan the installation/ })).first().click();
            await frame.getByLabel('Saat (isteğe bağlı)', { exact: true }).last().waitFor();
            await shot(page, folder, `${w}x${h}-04-montaj`, 'Try it → Plan the installation');
            if (scheme === 'light') {
              // tema: tanıtım + uygulama birlikte değişir
              await page.getByRole('radio', { name: 'Dark theme' }).click();
              await settle(page, 900);
              const bgs = await page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector('iframe').contentDocument.body).backgroundColor]);
              const dark = (c) => c.match(/\d+/g).slice(0, 3).map(Number).reduce((a, b) => a + b, 0) < 200;
              results.metrics['tema değiştirme (tanıtım, uygulama)'] = bgs.join(' | ');
              await shot(page, '02-Desktop-Dark', `${w}x${h}-05-tema-degisti`, 'Light→Dark: tanıtım ve uygulama birlikte');
              await page.getByRole('radio', { name: 'Light theme' }).click();
              await settle(page, 500);
              if (!dark(bgs[1])) throw new Error(`uygulama koyu temaya geçmedi: ${bgs}`);
              // GitHub bağlantısı: yeni sekme, noopener
              const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: 8000 }), V(page.getByRole('button', { name: 'GitHub Repository', exact: true })).click()]);
              results.metrics['GitHub bağlantısı'] = popup.url();
              await popup.close();
              // Reset Demo
              await V(page.getByRole('button', { name: 'Reset Demo', exact: true })).click();
              await shot(page, '08-QA', 'desktop-reset-onay', 'Reset Demo onayı (İngilizce)');
              await dialogPress(page, 'Reset demo');
              await frame.locator('[role=alertdialog]').last().waitFor({ timeout: 60000 });
              await frame.getByRole('button', { name: 'Anladım', exact: true }).click();
              await frame.getByText('Bekleyen tahsilat').first().waitFor();
            }
          }
        });
      } finally {
        await ctx.close();
      }
    }
  }
}

/** Mobil koyu tema + duyarlı genişlikler + yatay. */
async function responsiveFlow(browser) {
  broken = false;
  const sizes = [[320, 568], [375, 812], [390, 844], [414, 896], [430, 932], [844, 390]];
  for (const scheme of ['dark']) {
    const { ctx, page } = await context(browser, { width: 390, height: 844, scheme, mobile: true, name: 'mobil-koyu' });
    try {
      await step('mobil koyu tema ekranları', async () => {
        await page.goto(BASE + '/', { waitUntil: 'load' });
        await dismissWelcome(page);
        for (const [route, n, l] of [['/', '01-ana-sayfa', 'Ana sayfa'], ['/job/j43', '02-ornek-is', 'Örnek iş'], ['/quote/q43', '03-teklif', 'Teklif'], ['/photo/p3', '04-olcu', 'Ölçü editörü'], ['/payments', '05-tahsilatlar', 'Tahsilatlar'], ['/settings', '06-ayarlar', 'Ayarlar']]) {
          await go(page, route);
          await closeHint(page);
          await shot(page, '04-Mobile-Dark', n, `${l} (koyu)`);
        }
      });
    } finally {
      await ctx.close();
    }
  }
  const { ctx, page } = await context(browser, { width: 390, height: 844, mobile: true, name: 'duyarli' });
  try {
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await dismissWelcome(page);
    for (const [w, h] of sizes) {
      await step(`duyarlı ${w}×${h}`, async () => {
        await page.setViewportSize({ width: w, height: h });
        for (const [route, n] of [['/', 'ana'], ['/quote/q43', 'teklif'], ['/photo/p3', 'olcu'], ['/job/j43', 'is']]) {
          await go(page, route);
          await closeHint(page);
          if (route === '/' || w === 320 || w === 844 || w === 430) await shot(page, '07-Responsive', `${w}x${h}-${n}`, `${w}×${h} ${n}`);
          else {
            const o = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
            if (o > 1) throw new Error(`${route}: ${o}px yatay taşma`);
          }
        }
        // alt gezinme (sekme ekranında) görünür ve dokunulabilir
        await go(page, '/');
        const tabs = await V(page.getByRole('tab')).count();
        if (w < 600 && tabs < 3) throw new Error('alt gezinme görünmüyor');
      }, { indep: true });
    }
    await step('klavye: sayı alanı odakta, form kaydırılabilir', async () => {
      await page.setViewportSize({ width: 390, height: 500 }); // klavye açıkken kalan yükseklik
      await go(page, '/payment/new?jobId=j41');
      await field(page, 'Tutar').click();
      await field(page, 'Tutar').fill('1000');
      const btn = V(page.getByRole('button', { name: 'Tahsilatı kaydet', exact: true })).last();
      await btn.scrollIntoViewIfNeeded();
      if (!(await btn.isVisible())) throw new Error('kaydet düğmesine ulaşılamıyor');
      await shot(page, '07-Responsive', '390x500-klavye-acik', 'Klavye açıkken (390×500) tahsilat formu');
    }, { indep: true });
  } finally {
    await ctx.close();
  }
}

/** Çapraz köken yalıtımı olmadan (COOP/COEP yok): ör. COEP credentialless desteklemeyen tarayıcılar. */
async function noHeadersFlow(browser) {
  broken = false;
  const { ctx, page } = await context(browser, { width: 390, height: 844, mobile: true, name: 'basliksiz' });
  try {
    await step('başlıksız sunucu: yalıtımsız çalışma, kalıcılık', async () => {
      await page.goto(BASE + '/', { waitUntil: 'load' });
      await dismissWelcome(page);
      const iso = await page.evaluate(() => crossOriginIsolated);
      results.metrics['başlıksız: crossOriginIsolated'] = String(iso);
      if (iso) throw new Error('beklenmedik şekilde yalıtılmış');
      await go(page, '/quote/q43');
      await expectText(page, '23.040,00', 'teklif');
      await go(page, '/customers');
      await tap(page, 'Müşteri ekle', 600).catch(async () => go(page, '/customer/new'));
      await fill(page, 'Ad soyad veya firma adı · zorunlu', 'Yalıtımsız Test');
      await tap(page, 'Kaydet', 1000);
      await page.reload({ waitUntil: 'load' });
      await go(page, '/customers');
      await expectText(page, 'Yalıtımsız Test', 'yenileme sonrası');
    });
  } finally {
    await ctx.close();
  }
}

// ---------------------------------------------------------------- çalıştır

const server = LIVE ? { url: LIVE, stop: () => {} } : await startServer(['--port=8086']);
BASE = server.url;
log(LIVE ? 'CANLI adres' : 'sunucu', BASE, LIVE ? '(başlıklar ve dosyalar yayın sunucusundan)' : '(dist-demo/_headers uygulanıyor)');
try {
  for (const name of BROWSERS) {
    let browser;
    try {
      browser = await launch(name);
    } catch (e) {
      results.browsers[name] = { error: String(e.message).split('\n')[0] };
      log('tarayıcı açılamadı:', name, results.browsers[name].error);
      continue;
    }
    try {
      if (want('main')) await mainFlow(browser, `[${name}]`, { shots: name === 'chromium', folder: '03-Mobile-Light' });
      if (name === 'chromium') {
        if (want('desktop')) await desktopFlow(browser);
        if (want('responsive')) await responsiveFlow(browser);
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.stop();
}
if (want('noheaders') && !LIVE) {
  const s2 = await startServer(['--port=8087', '--no-headers']);
  BASE = s2.url;
  const browser = await launch('chromium');
  try {
    await noHeadersFlow(browser);
  } finally {
    await browser.close();
    s2.stop();
  }
}

// Tüm oturumlar (mobil, masaüstü, duyarlı, ikinci sekme, ayrı oturum): konsolda hata ve uyarı yok
{
  const known = /Cross-Origin-Embedder-Policy header value 'credentialless' is not supported|Viewport argument key "interactive-widget" not recognized/;
  const bad = results.console.filter((c) => !known.test(c.text));
  results.steps.push(bad.length ? { name: 'tüm oturumlarda konsol temiz (hata/uyarı yok)', ok: false, error: `${bad.length} kayıt: ${bad.slice(0, 3).map((c) => `[${c.where}] ${c.type}: ${c.text}`).join(' | ')}` } : { name: 'tüm oturumlarda konsol temiz (hata/uyarı yok)', ok: true });
  log(bad.length ? '✘' : '✔', 'tüm oturumlarda konsol temiz', bad.length ? `${bad.length} kayıt` : '');
}
results.finishedAt = new Date().toISOString();
const ok = results.steps.filter((s) => s.ok).length;
const fail = results.steps.filter((s) => !s.ok);
fs.mkdirSync(path.join(OUT, '08-QA'), { recursive: true });
fs.writeFileSync(path.join(OUT, '08-QA', 'e2e-results.json'), JSON.stringify(results, null, 2));
const md = [
  '# Keşfiyat web demo — uçtan uca test sonucu',
  '',
  `Çalışma: ${results.startedAt} → ${results.finishedAt}`,
  LIVE ? `Hedef: CANLI yayın ${LIVE} (başlıklar ve dosyalar yayın sunucusundan; test tarayıcısında hiçbir başlık eklenmedi)` : `Sunucu: scripts/demo/serve.mjs, dist-demo/_headers uygulanarak (başlıklar test tarayıcısında eklenmedi)`,
  '',
  `**${ok} başarılı, ${fail.length} başarısız/atlandı**`,
  '',
  '## Tarayıcılar',
  ...Object.entries(results.browsers).map(([k, v]) => `- ${k}: ${v.error ? `açılamadı — ${v.error}` : `${v.version} (${v.executable})`}`),
  '',
  '## Adımlar',
  ...results.steps.map((s) => `- ${s.ok ? '✔' : s.status === 'atlandı' ? '⏭' : '✘'} ${s.name}${s.ms ? ` (${s.ms} ms)` : ''}${s.error ? ` — ${s.error}` : ''}`),
  '',
  '## Ölçümler',
  ...Object.entries(results.metrics).map(([k, v]) => `- ${k}: ${v}`),
  '',
  `## Tarayıcı konsolu (hata/uyarı: ${results.console.length})`,
  ...results.console.slice(0, 60).map((c) => `- [${c.where}] ${c.type}: ${c.text}`),
  '',
  'Not: Gerçek cihaz testi yapılmadı; mobil akışlar dokunmatik emülasyonlu masaüstü tarayıcı motorlarıyla çalıştırıldı.',
].join('\n');
fs.writeFileSync(path.join(OUT, '08-QA', 'E2E-RAPORU.md'), md);
log(`${ok} başarılı, ${fail.length} başarısız/atlandı →`, path.join(OUT, '08-QA'));
process.exit(fail.length ? 1 : 0);
