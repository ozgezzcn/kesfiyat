#!/usr/bin/env node
// Keşfiyat otomatik görsel inceleme: gerçek uygulama (Expo Web + React Native Web) + Playwright.
//
//   npm run review:visual -- --flows=quote-light,quote-dark   önerilen: küçük gruplar halinde (düşük bellek)
//   Varsayılan: scenario-light (36 adımlı uçtan uca senaryo). Akış listesi: FLOW_TABLE (bilinmeyen ad verilirse yazdırılır).
//   Örnek: scenario-light, scenario-dark, backup-partial-light, viewports, pdf, quote-light, pay-light, backup-light
//   npm run review:visual -- --only=15,20,quote  yalnızca eşleşen ekranları kaydet (no veya ad parçası)
//   (pdf akışı web sunucusu gerektirmez: üretim teklif şablonu Chromium ile A4 PDF'e basılır)
//   Her çalıştırmanın benzersiz kimliği vardır; rapor (06-QA/00-OZET.txt) YALNIZCA o çalıştırmanın sonuçlarını içerir.
//   npm run review:visual -- --url=http://localhost:8085   çalışan web sunucusunu kullan
//   npm run review:visual -- --headed            tarayıcıyı görünür aç
//
// Kaynak kuralları: tek tarayıcı, sıralı, video/trace kapalı; native Metro 8083 ve diğer projelerin portları
// kullanılmaz; betiğin başlattığı web sunucusu bitince (yalnızca kendi süreç ağacı) kapatılır.
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';

import { backupFlows } from './backup.mjs';
import { portfolioFlows } from './portfolio.mjs';
import { scenarioFlows } from './scenarios.mjs';
import { renderSamplePdfs } from './pdf.mjs';
import { pageQa, tabBarQa } from './qa.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Çıktı klasörü varsayılan olarak proje kökünde (git'e girmez: .gitignore REVIEW-*/). --out= ile ad veya proje
// dışında mutlak yol verilebilir (önerilen: inceleme çıktıları proje dışında tutulur).
const OUT_ARG = args_out() ?? 'REVIEW-KESFIYAT';
const OUT = path.isAbsolute(OUT_ARG) ? OUT_ARG : path.join(ROOT, OUT_ARG);
const OUT_NAME = path.basename(OUT);
const ZIP = `${OUT}.zip`;
// Gerçek mutfak fotoğrafı (CC0, THIRD-PARTY-NOTICES.md) — yalnızca test girdisi, uygulama paketine girmez.
const KITCHEN = path.join(ROOT, 'scripts/review-visual/fixtures/kitchen.jpg');
const RESERVED = new Set([8081, 8082, 8083, 8084, 8090]); // PayMobile, bu uygulamanın native Metro'su, Lexora, bilinmeyen
// Çıktı düzeni: 01-Light · 02-Dark · 03-Small-Screen · 04-Critical-Flows · 05-PDF · 06-QA
const FOLDERS = { light: '01-Light', dark: '02-Dark', small: '03-Small-Screen', critical: '04-Critical-Flows', pay: '04-Critical-Flows/tahsilat', pdf: '05-PDF', qa: '06-QA', backup: '04-Critical-Flows/yedekleme' };
/** Senaryo saati (simüle): 16.12.2026 10:00 İstanbul. Playwright page.clock — Date sabitlenir, zamanlayıcılar çalışır. */
const SCENARIO_AT = '2026-12-16T10:00:00+03:00';
// Akış hazırlık klasörü (geçici; çalıştırma sonunda silinir)
const STAGE_ROOT = path.join(ROOT, '.review-staging');
let STAGE = STAGE_ROOT;

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? 'true']));
const only = args.only ? args.only.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : null;
const flows = new Set((args.flows ?? 'scenario-light').split(',').map((x) => x.trim()));
function args_out() {
  const a = process.argv.find((x) => x.startsWith('--out='));
  return a ? a.slice(6) : null;
}
const needsServer = [...flows].some((f) => f !== 'pdf');

const log = (...m) => console.log('[review]', ...m);
const results = { shots: [], issues: [], console: [], steps: [], failures: [] };
/** Bu çalıştırmanın benzersiz kimliği: rapor YALNIZCA bu çalıştırmanın sonuçlarını içerir. */
const RUN_ID = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '') + '-' + crypto.randomBytes(3).toString('hex');
const runEntries = {};

// ---------------------------------------------------------------- sunucu

const free = (port) =>
  new Promise((res) => {
    const s = net.createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true)));
    s.listen(port, '0.0.0.0');
  });

async function startServer() {
  if (args.url) return { url: args.url.replace(/\/$/, ''), stop: () => {} };
  let port = 8085;
  while (RESERVED.has(port) || !(await free(port))) port++;
  log(`web sunucusu başlatılıyor: port ${port} (boş olduğu doğrulandı)`);
  const child = spawn('npx', ['expo', 'start', '--web', '--port', String(port)], {
    cwd: ROOT,
    shell: true,
    env: { ...process.env, CI: '1', BROWSER: 'none', EXPO_NO_TELEMETRY: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  const url = `http://localhost:${port}`;
  const stop = () => {
    if (child.exitCode !== null) return;
    log(`web sunucusu kapatılıyor (PID ${child.pid}, yalnızca bu süreç ağacı)`);
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-child.pid);
    } catch {
      // zaten kapanmış
    }
  };
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return { url, stop, pid: child.pid };
    } catch {
      // henüz hazır değil
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  stop();
  throw new Error('Web sunucusu 120 sn içinde hazır olmadı');
}

function browserPath() {
  const c = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ];
  return c.find((p) => p && fs.existsSync(p));
}

// ---------------------------------------------------------------- yardımcılar

let BASE = '';
const want = (id, name) => !only || only.some((f) => id === f || id.padStart(2, '0') === f.padStart(2, '0') || name.toLowerCase().includes(f));

async function newContext(browser, { width, height, scheme, at = SCENARIO_AT, reducedMotion = 'reduce' }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    colorScheme: scheme,
    reducedMotion,
    locale: 'tr-TR',
    timezoneId: 'Europe/Istanbul',
    hasTouch: false,
  });
  // expo-sqlite web SharedArrayBuffer ister: HTML belgesine COOP/COEP yalnızca test tarayıcısında eklenir.
  await ctx.route(
    (u) => u.origin === new URL(BASE).origin && !/\.[a-z0-9]+$/i.test(u.pathname),
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.continue();
      const resp = await route.fetch();
      await route.fulfill({ response: resp, headers: { ...resp.headers(), 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'credentialless' } });
    },
  );
  // Geliştirme sürümünün hata balonu (#error-toast) ekran görüntüsünü kapatmasın; hatalar konsoldan rapora yazılır.
  await ctx.addInitScript(() => {
    // + tarayıcının varsayılan odak çerçevesi (native'de yok)
    const css = '#error-toast{display:none !important} input:focus,textarea:focus{outline:none !important}';
    const add = () => document.head && document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
    if (document.head) add();
    else document.addEventListener('DOMContentLoaded', add);
  });
  const page = await ctx.newPage();
  if (at) await page.clock.setFixedTime(new Date(at));
  currentPage = page;
  page.setDefaultTimeout(20000);
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    const t = m.text();
    // Test ortamı gürültüsü: HMR soketi (CI modu), devtools, azaltılmış hareket bilgisi
    if (/Download the React DevTools|ws:\/\/localhost|devtools client|Reduced motion setting/.test(t)) return;
    results.console.push({ where: page.__label ?? '', type: m.type(), text: t.slice(0, 400) });
  });
  page.on('pageerror', (e) => results.console.push({ where: page.__label ?? '', type: 'pageerror', text: e.message.slice(0, 400) }));
  return { ctx, page };
}

const settle = (page, ms = 600) => page.waitForTimeout(ms);

let reloads = 0;
async function go(page, p) {
  const appReady = (timeout) => page.waitForFunction(() => document.querySelectorAll('[role=button],[role=tab]').length > 0, null, { timeout });
  await page.goto(BASE + p, { waitUntil: 'load', timeout: 180000 });
  try {
    await appReady(180000);
  } catch (e) {
    // Paket isteği sunucu tarafında koparsa (net::ERR_CONNECTION_RESET) sayfa boş kalır; uygulama hiç başlamamıştır.
    // Yalnızca bu durumda sayfa BİR kez yeniden yüklenir ve raporlanır; uygulama içi hiçbir doğrulama gevşetilmez.
    if (reloads >= 3 || (await page.evaluate(() => document.querySelectorAll('[role]').length)) > 0) throw e;
    reloads++;
    log(`uyarı: uygulama paketi yüklenemedi (${p}); sayfa bir kez yeniden yükleniyor [toplam ${reloads}]`);
    await page.reload({ waitUntil: 'load', timeout: 180000 });
    await appReady(180000);
  }
  await settle(page, 900);
}

/** Yalnızca görünür öğeler: yığındaki önceki ekranlar DOM'da gizli kalır. */
const V = (l) => l.filter({ visible: true });
const button = (page, name) => V(page.getByRole('button', { name, exact: true })).last();
const field = (page, name) => V(page.getByLabel(name, { exact: true })).last();
async function tap(page, name, ms) {
  await button(page, name).click();
  await settle(page, ms);
}
async function fill(page, name, value) {
  const f = field(page, name);
  await f.click();
  await f.fill(value);
}

async function shot(page, folder, id, name, label) {
  page.__label = `${id}-${name}`;
  if (!want(id, name)) return;
  const dir = path.join(STAGE, folder);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}-${name}.png`);
  await settle(page, 400);
  await page.screenshot({ path: file });
  const issues = [...(await page.evaluate(pageQa)), ...(await page.evaluate(tabBarQa))];
  const vp = page.viewportSize();
  results.shots.push({ file: path.relative(STAGE, file), label, viewport: `${vp.width}x${vp.height}` });
  for (const i of issues) results.issues.push({ screen: path.relative(STAGE, file), ...i });
  log('📸', path.relative(STAGE, file), issues.filter((i) => i.severity === 'hata').length ? `(${issues.filter((i) => i.severity === 'hata').length} hata)` : '');
}

let broken = false;
let currentPage = null;
const resetFlow = () => (broken = false);
/** indep: önceki adım başarısız olsa da çalışan bağımsız kontrol (başarısızlığı sonraki adımları durdurmaz). */
async function step(name, kind, fn, { indep = false } = {}) {
  if (broken && !indep) {
    results.steps.push({ name, kind, ok: false, status: 'atlandı', error: 'önceki adım başarısız olduğu için atlandı' });
    log('⏭', name);
    return;
  }
  try {
    await fn();
    results.steps.push({ name, kind, ok: true, status: 'başarılı' });
    log('✔', name, `[${kind}]`);
  } catch (e) {
    results.steps.push({ name, kind, ok: false, status: 'başarısız', error: String(e.message ?? e).split('\n')[0] });
    results.failures.push(name);
    if (!indep) broken = true;
    if (currentPage) {
      const dir = path.join(STAGE, '_hata-anlari');
      fs.mkdirSync(dir, { recursive: true });
      await currentPage.screenshot({ path: path.join(dir, name.replace(/[^a-z0-9ğüşıöç]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 60) + '.png') }).catch(() => {});
    }
    log('✘', name, String(e.message ?? e).slice(0, 400));
    for (const c of results.console.slice(-8)) log('   konsol:', c.type, c.text.slice(0, 300));
  }
}

/** Test fotoğrafı: gerçek mutfak fotoğrafı (scripts/review-visual/fixtures/kitchen.jpg, CC0). Kopya oluşturulmaz. */
function makeFixture() {
  if (!fs.existsSync(KITCHEN)) throw new Error('scripts/review-visual/fixtures/kitchen.jpg bulunamadı');
  return KITCHEN;
}

/** Editör tuvalinde sürükleyerek ölçü çizgisi (gerçek işaretçi olayları → Gesture Handler web). */
async function drawLine(page, fx1, fy1, fx2, fy2) {
  const box = await canvasBox(page);
  const p = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  const [x1, y1] = p(fx1, fy1);
  const [x2, y2] = p(fx2, fy2);
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(x1 + ((x2 - x1) * i) / 12, y1 + ((y2 - y1) * i) / 12);
  await page.mouse.up();
  await settle(page, 700);
}

async function canvasBox(page) {
  // Fotoğraf görüntüsünün kutusu (en büyük <img>)
  const boxes = await page.locator('img').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height })));
  const b = boxes.sort((a, c) => c.width * c.height - a.width * a.height)[0];
  if (!b || b.width < 50) throw new Error('Editör görseli bulunamadı');
  return b;
}

/**
 * Örnek veri: geliştirici menüsündeki gerçek düğme (yalnızca __DEV__ paketinde var).
 * Geliştirici menüsü girişi ana sayfadan Firma profili ekranına taşındı (ana sayfa düzenini etkilemesin).
 */
async function seed(page) {
  // Ana sayfa avatarı → Ayarlar → Firma bilgileri
  await button(page, 'Ayarlar').click();
  await settle(page, 800);
  await button(page, 'Firma bilgileri').click();
  await settle(page, 800);
  await button(page, 'Geliştirici menüsü').click();
  await V(page.getByRole('button', { name: 'Örnek veriyi yükle', exact: true })).last().click({ timeout: 90000 });
  await V(page.getByText('Örnek veri yüklendi.')).last().waitFor({ timeout: 30000 });
}

async function addMeasure(page, value, unit, name, line) {
  await tap(page, 'Ölçü ekle', 300);
  await drawLine(page, ...line);
  await V(page.getByRole('radio', { name: unit, exact: true })).last().click();
  const input = V(page.getByLabel(`Ölçü değeri, ${unit}`, { exact: true })).last();
  await input.fill(value);
  await field(page, 'Ölçü adı (isteğe bağlı)').fill(name);
}

// ---------------------------------------------------------------- akışlar

async function sampleFlow(browser, scheme, folder) {
  resetFlow();
  const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme });
  const D = scheme === 'dark';
  await step(`[${scheme}] örnek veri yükleme`, 'gerçek UI (geliştirici menüsü)', async () => {
    await go(page, '/');
    if (!D) await shot(page, folder, '02', 'ana-sayfa-ilk-kullanim', 'Ana sayfa – ilk kullanım');
    await seed(page);
    await go(page, '/');
  });
  await step(`[${scheme}] ana ekranlar`, 'gerçek UI', async () => {
    await shot(page, folder, '01', 'ana-sayfa-ornek-veri', 'Ana sayfa – örnek verili');
    await button(page, 'Yeni oluştur').click();
    await settle(page, 900);
    await shot(page, folder, '03', 'yeni-olustur-menusu', 'Yeni oluştur menüsü');
    await go(page, '/customers');
    await shot(page, folder, '04', 'musteri-listesi', 'Müşteri listesi');
    await V(page.getByRole('tab', { name: 'İşler' })).last().click();
    await settle(page);
    await shot(page, folder, '08', 'isler-listesi', 'İşler listesi');
    await V(page.getByRole('tab', { name: 'Finans' })).last().click();
    await settle(page);
    await shot(page, folder, '29', 'finans', 'Finans');
  });
  await step(`[${scheme}] iş ve teklif (örnek veri)`, 'gerçek UI', async () => {
    await go(page, '/job/j41');
    await shot(page, folder, '10', 'is-detayi', 'İş detayı');
    await V(page.getByRole('button', { name: /^Teklif TKL-2026-0041/ })).first().click();
    await settle(page);
    await shot(page, folder, '26', 'teklif-detayi-onayli', 'Teklif detayı – onaylı (kilitli)');
    await page.mouse.wheel(0, 900);
    await settle(page);
    await shot(page, folder, '26b', 'teklif-onayli-maliyet-kar', 'Onaylı teklif – iç maliyet ve kâr');
    await tap(page, 'Önizle ve PDF paylaş', 1200);
    await V(page.getByText('Müşterinin göreceği belge', { exact: false })).last().waitFor();
    await shot(page, folder, '33', 'teklif-onizleme-onayli', 'Teklif önizleme – onaylı (Rev. 2, kilitli anlık görüntü)');
    // Gizlilik: önizlemede iç maliyet / kâr görünmemeli
    const t = await page.evaluate(() => document.body.innerText);
    if (/52\.400|25\.367|Tahmini kâr|Kâr marjı/.test(t.split('Müşterinin göreceği belge').pop())) throw new Error('Önizlemede iç maliyet/kâr görünüyor');
    await go(page, '/company');
    await shot(page, folder, '34', 'firma-profili', 'Firma profili (örnek veri)');
    await go(page, '/job/j41/history');
    await shot(page, folder, '12', 'is-gecmisi', 'İş geçmişi');
    await go(page, '/job/j41/status');
    await shot(page, folder, '11', 'durum-degistirme', 'Durum değiştirme');
    await go(page, '/job/j42');
    await shot(page, folder, '10b', 'is-detayi-teklif-yok', 'İş detayı – teklif yok (Teklif oluştur girişi)');
  });
  await step(`[${scheme}] gönderilmiş teklif + gecikmiş bakiyeli müşteri`, 'gerçek UI', async () => {
    await go(page, '/job/j40');
    await V(page.getByRole('button', { name: /^Teklif TKL-/ })).first().click();
    await settle(page, 900);
    await V(page.getByText('Gönderildi', { exact: true })).first().waitFor();
    await shot(page, folder, '27', 'teklif-gonderildi', 'Gönderilmiş teklif (kilitli; onay/red kararı kullanıcıda)');
    await go(page, '/customer/c5');
    await shot(page, folder, '06', 'musteri-gecikmis-bakiye', 'Gecikmiş bakiyeli müşteri detayı');
  });
  await ctx.close();
}

async function e2eFlow(browser, scheme, folders) {
  resetFlow();
  const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme });
  const L = folders;
  const D = scheme === 'dark';
  const LONG = 'Ayşegül Karaosmanoğlu Çelikbilek İç Mimarlık Ltd. Şti.';
  let fixture;
  await step(`[${scheme}] 1. müşteri oluştur`, 'gerçek UI', async () => {
    await go(page, '/');
    fixture = makeFixture();
    await tap(page, 'Müşteri ekle');
    await fill(page, 'Ad soyad veya firma adı · zorunlu', LONG);
    await fill(page, 'Telefon', '0500 000 00 01');
    await fill(page, 'Semt / ilçe', 'Kadıköy');
    await shot(page, L.main, '05', 'yeni-musteri', 'Yeni müşteri (uzun Türkçe ad)');
    await tap(page, 'Kaydet', 1200);
    await V(page.getByText(LONG)).first().waitFor();
    await shot(page, L.main, '06', 'musteri-detayi', 'Müşteri detayı');
    await tap(page, 'Düzenle');
    await shot(page, L.main, '07', 'musteri-duzenleme', 'Müşteri düzenleme');
    await page.goBack();
    await settle(page);
  });
  await step(`[${scheme}] 2. yeni iş`, 'gerçek UI', async () => {
    await tap(page, 'Yeni iş');
    await fill(page, 'İş başlığı · zorunlu', 'Mutfak tezgâhı ve dolap yenileme');
    await shot(page, L.main, '09', 'yeni-is', 'Yeni iş');
    await tap(page, 'İşi oluştur', 1500);
    await V(page.getByText('Mutfak tezgâhı ve dolap yenileme')).first().waitFor();
  });
  await step(`[${scheme}] 3. test fotoğrafı ekle`, 'gerçek UI + web dosya bağdaştırıcısı (simülasyon)', async () => {
    await tap(page, 'Fotoğraf ekle', 900);
    await shot(page, L.measure, '13', 'fotograf-ekleme', 'Fotoğraf ekleme');
    const chooser = page.waitForEvent('filechooser');
    await button(page, 'Galeriden seç').click();
    await (await chooser).setFiles(fixture);
    await V(page.getByRole('button', { name: 'Ölçü ekle', exact: true })).last().waitFor({ timeout: 30000 });
    await settle(page, 1200);
    const hint = V(page.getByRole('button', { name: 'İpucunu kapat', exact: true })).last();
    await shot(page, L.measure, '15', 'olcu-editoru', 'Ölçü editörü (ilk açılış ipucu)');
    if (await hint.count()) await hint.click();
  });
  await step(`[${scheme}] 4–6. ölçüler 420 / 90 / 72 cm`, 'gerçek UI (fare sürükleme → Gesture Handler web)', async () => {
    await addMeasure(page, '420', 'cm', 'Tezgâh boyu', [0.08, 0.6, 0.92, 0.6]);
    await shot(page, L.measure, '16', 'olcu-degeri-girisi', 'Ölçü değeri girişi');
    await tap(page, 'Ölçüyü ekle', 900);
    await addMeasure(page, '90', 'cm', 'Tezgâh derinliği', [0.15, 0.25, 0.15, 0.52]);
    await tap(page, 'Ölçüyü ekle', 900);
    await addMeasure(page, '72', 'cm', 'Dolap yüksekliği', [0.85, 0.66, 0.85, 0.95]);
    await tap(page, 'Ölçüyü ekle', 900);
    await tap(page, 'Seç', 400);
    await shot(page, L.measure, '17', 'coklu-olcu', 'Çoklu ölçü');
    await tap(page, 'Liste', 700);
    await shot(page, L.measure, '18', 'olcu-listesi', 'Ölçü listesi');
    await V(page.getByRole('button', { name: /^Tezgâh derinliği, 90 cm\. Fotoğrafta göster$/ })).last().click();
    await settle(page, 1000);
    // çift dokunma ile yakınlaştırma (gerçek işaretçi olayı)
    const b = await canvasBox(page);
    await page.mouse.dblclick(b.x + b.width * 0.5, b.y + b.height * 0.35);
    await settle(page, 1000);
    await shot(page, L.measure, '19', 'yakinlastirilmis-editor', 'Yakınlaştırılmış ölçü editörü (listeden odak)');
  });
  await step(`[${scheme}] 7. teklif kalemi – metre`, 'gerçek UI', async () => {
    await tap(page, 'Liste', 600);
    await V(page.getByRole('button', { name: 'Tezgâh boyu teklife ekle', exact: true })).last().click();
    await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
    await fill(page, 'Birim fiyat', '3500');
    await settle(page);
    await shot(page, L.quote, '20', 'teklife-ekle-metre', 'Teklife ekle – metre (420 cm × 3.500 ₺)');
    await tap(page, 'Teklife ekle', 1500);
  });
  await step(`[${scheme}] 8. teklif kalemi – m²`, 'gerçek UI', async () => {
    await tap(page, 'Liste', 600);
    await V(page.getByRole('button', { name: 'Tezgâh boyu teklife ekle', exact: true })).last().click();
    await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
    await V(page.getByRole('radio', { name: 'm²', exact: true })).last().click();
    await settle(page);
    await V(page.getByRole('radio', { name: /^Tezgâh derinliği · 90 cm/ })).last().click();
    await fill(page, 'Kalem adı', 'Tezgâh yüzeyi (granit)');
    await fill(page, 'Birim fiyat', '12500');
    await settle(page);
    await shot(page, L.quote, '21', 'teklife-ekle-metrekare', 'Teklife ekle – m² (4,20 × 0,90 = 3,78 m²)');
    await fill(page, 'Teklifte kullanılacak miktar', '4,10');
    await settle(page);
    await shot(page, L.quote, '23', 'manuel-miktar-duzeltme', 'Manuel miktar düzeltme (fire payı)');
    await tap(page, 'Teklife ekle', 1500);
  });
  await step(`[${scheme}] 9. teklif kalemi – adet`, 'gerçek UI', async () => {
    await tap(page, 'Liste', 600);
    await V(page.getByRole('button', { name: 'Dolap yüksekliği teklife ekle', exact: true })).last().click();
    await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
    await V(page.getByRole('radio', { name: 'Adet', exact: true })).last().click();
    await fill(page, 'Kalem adı', 'Dolap kapağı');
    await fill(page, 'Adet sayısı', '4');
    await fill(page, 'Birim fiyat', '2750');
    await settle(page);
    await shot(page, L.quote, '22', 'teklife-ekle-adet', 'Teklife ekle – adet (4 × 2.750 ₺)');
    await tap(page, 'Teklife ekle', 1500);
  });
  await step(`[${scheme}] mükerrer kalem kontrolü`, 'gerçek UI (onay penceresi web’de yok → mesaj kontrolü)', async () => {
    await tap(page, 'Liste', 600);
    await V(page.getByRole('button', { name: 'Tezgâh boyu teklife ekle', exact: true })).last().click();
    await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
    await fill(page, 'Birim fiyat', '3500');
    await tap(page, 'Teklife ekle', 1500);
    // Native'de "Bu ölçüden kalem var" Alert'i açılır; RN Web Alert göstermez → panel açık kalmalı, yeni kalem oluşmamalı.
    await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
    await shot(page, L.quote, '24', 'mukerrer-kalem-uyarisi', 'Mükerrer kalem – web’de Alert yok (panel açık kalır)');
    await tap(page, 'Vazgeç', 800);
  });
  await step(`[${scheme}] 10. teklif detayı`, 'gerçek UI', async () => {
    await page.goBack(); // editörden iş detayına
    await settle(page, 1000);
    await V(page.getByRole('button', { name: /^Teklif .*Taslak.*Detayı aç$/ })).first().click();
    await settle(page, 1000);
    await V(page.getByText('Tezgâh yüzeyi (granit)')).last().waitFor();
    // mükerrer deneme yeni kalem oluşturmamalı: tam 3 kalem
    const n = await V(page.getByRole('button', { name: /Düzenle$/ })).count();
    if (n !== 3) throw new Error(`Beklenen 3 kalem, bulunan ${n}`);
    await shot(page, L.quote, '25', 'teklif-detayi-taslak', 'Teklif detayı – taslak');
  });
  await step(`[${scheme}] 11. kalem düzenle`, 'gerçek UI', async () => {
    await V(page.getByRole('button', { name: /^Dolap kapağı,.*Düzenle$/ })).last().click();
    await settle(page, 900);
    await fill(page, 'Birim fiyat', '2.900,00');
    await settle(page);
    await shot(page, L.quote, '27', 'kalem-duzenleme', 'Kalem düzenleme');
    await tap(page, 'Kaydet', 1200);
    await V(page.getByText('4 adet × 2.900,00 ₺')).last().waitFor();
  });
  await step(`[${scheme}] 12–14. kaynak ölçü değişikliği, Mevcut değeri koru / Güncelle`, 'gerçek UI', async () => {
    await page.goBack();
    await settle(page, 800);
    await V(page.getByRole('button', { name: /Ölçü editörünü aç$/ })).first().click();
    await settle(page, 1500);
    await tap(page, 'Liste', 600);
    await V(page.getByRole('button', { name: 'Tezgâh boyu düzenle', exact: true })).last().click();
    await settle(page, 600);
    await V(page.getByLabel('Ölçü değeri, cm', { exact: true })).last().fill('450');
    await tap(page, 'Uygula', 1500);
    await tap(page, 'Geri', 1500);
    await V(page.getByRole('button', { name: /^Teklif .*Taslak.*Detayı aç$/ })).first().click();
    await settle(page, 1200);
    await V(page.getByText('Kaynak ölçü değişti')).first().waitFor();
    await shot(page, L.quote, '28', 'kaynak-olcu-degisikligi', 'Kaynak ölçü değişikliği (420 → 450 cm)');
    // metre kalemi: Güncelle (elle miktar yok → onaysız)
    await V(page.getByRole('button', { name: 'Güncelle', exact: true })).first().click();
    await settle(page, 1200);
    await V(page.getByText('4,50 m × 3.500,00 ₺')).last().waitFor();
    // m² kalemi (elle miktarlı): Mevcut değeri koru
    await V(page.getByRole('button', { name: 'Mevcut değeri koru', exact: true })).first().click();
    await settle(page, 1200);
    if (await V(page.getByText('Kaynak ölçü değişti')).last().count()) throw new Error('Uyarı korunduktan sonra kaybolmadı');
    await shot(page, L.quote, '28b', 'kaynak-degisikligi-sonrasi', 'Güncelle + Mevcut değeri koru sonrası');
  });
  await step(`[${scheme}] 15. yeniden yükleme sonrası kalıcılık`, 'gerçek UI + expo-sqlite web (OPFS)', async () => {
    await page.reload({ waitUntil: 'load' });
    await V(page.getByText('Tezgâh yüzeyi (granit)')).last().waitFor({ timeout: 60000 });
    await V(page.getByText('4,50 m × 3.500,00 ₺')).last().waitFor();
    await V(page.getByText('4 adet × 2.900,00 ₺')).last().waitFor();
    if (await V(page.getByText('Kaynak ölçü değişti')).last().count()) throw new Error('Korunan değer yeniden yüklemede tekrar uyarı verdi');
  });
  await step(`[${scheme}] firma profili – ilk kullanım (demo bilgi yazılmaz)`, 'gerçek UI', async () => {
    await go(page, '/');
    await tap(page, 'Ayarlar', 900);
    await tap(page, 'Firma bilgileri', 900);
    const name = await field(page, 'Firma adı').inputValue();
    if (name) throw new Error(`Gerçek kullanıcıya firma adı otomatik yazılmış: ${name}`);
    await shot(page, L.main, '35', 'firma-profili-bos', 'Firma profili – ilk kullanım (boş)');
    await tap(page, 'Kaydet', 600);
    await V(page.getByText('Firma adı gerekli', { exact: false })).last().waitFor();
    await fill(page, 'Firma adı', 'Çelik Usta Mobilya Atölyesi');
    await fill(page, 'Telefon', '0532 000 00 00');
    await fill(page, 'IBAN', 'TR12 3456');
    await tap(page, 'Kaydet', 600);
    await shot(page, L.main, '36', 'firma-profili-dogrulama', 'Firma profili – IBAN doğrulama hatası');
    await fill(page, 'IBAN', '');
    await tap(page, 'Kaydet', 1200);
    await go(page, '/');
  });
  await step(`[${scheme}] fotoğraf galerisi`, 'gerçek UI + web dosya bağdaştırıcısı', async () => {
    await V(page.getByRole('tab', { name: 'İşler' })).last().click();
    await settle(page);
    await V(page.getByRole('button', { name: /Mutfak tezgâhı ve dolap yenileme/ })).first().click();
    await settle(page, 900);
    await tap(page, 'Tümünü gör', 1200);
    await shot(page, L.measure, '14', 'fotograf-galerisi', 'Fotoğraf galerisi');
  });
  void D;
  await ctx.close();
}

/** Teklif yönetimi: yeni taslak, manuel kalem, iskonto/KDV/kapora, bilgiler, iç maliyet, önizleme. */
async function quoteFlow(browser, scheme, folder, { width = 390, height = 844, prefix = '' } = {}) {
  resetFlow();
  const { ctx, page } = await newContext(browser, { width, height, scheme });
  const tag = `[${scheme}${width !== 390 ? ' ' + width : ''}]`;
  const chip = (name) => V(page.getByText(name, { exact: true })).last().click();
  const backToDetail = async () => {
    await V(page.getByText('Kalemler', { exact: true })).last().waitFor({ timeout: 15000 });
    await settle(page, 700);
  };
  await step(`${tag} teklif: örnek veri + yeni taslak (iş detayından)`, 'gerçek UI', async () => {
    await go(page, '/');
    await seed(page);
    await go(page, '/job/j42');
    await shot(page, folder, prefix + '40', 'is-detayi-teklif-olustur', 'İş detayı – Teklif oluştur');
    await tap(page, 'Teklif oluştur', 1500);
    await backToDetail();
    await shot(page, folder, prefix + '41', 'teklif-taslak-bos', 'Yeni taslak teklif (boş)');
  });
  const addManual = async (name, unit, qty, price, shotId) => {
    await tap(page, 'Kalem ekle', 900);
    await fill(page, 'Kalem adı', name);
    await chip(unit);
    await fill(page, unit === 'Adet' || unit === 'Hizmet' ? 'Adet' : 'Miktar', qty);
    await fill(page, 'Birim fiyat', price);
    await settle(page);
    if (shotId) await shot(page, folder, prefix + shotId[0], shotId[1], shotId[2]);
    await tap(page, 'Teklife ekle', 1200);
    await backToDetail();
  };
  await step(`${tag} teklif: manuel kalemler (adet, metre, m², hizmet)`, 'gerçek UI', async () => {
    await addManual('Banyo alt dolabı (80 cm, lake)', 'Adet', '1', '14500', ['42', 'manuel-kalem-adet', 'Manuel kalem – adet']);
    await addManual('Ayna dolabı tabla profili', 'Metre', '2,35', '850');
    await addManual('Duvar paneli (su geçirmez)', 'm²', '3,275', '1.240,50', ['43', 'manuel-kalem-metrekare', 'Manuel kalem – m² (3,275 m² hassas miktar)']);
    await addManual('Söküm ve montaj', 'Hizmet', '1', '3500');
    await shot(page, folder, prefix + '44', 'teklif-taslak-kalemler', 'Taslak teklif – 4 manuel kalem');
  });
  await step(`${tag} teklif: kalem düzenleme`, 'gerçek UI', async () => {
    await V(page.getByRole('button', { name: /^Banyo alt dolabı.*Düzenle$/ })).last().click();
    await settle(page, 900);
    await fill(page, 'Birim fiyat', '15.250,00');
    await settle(page);
    await shot(page, folder, prefix + '44b', 'kalem-duzenleme', 'Kalem düzenleme (manuel kalem)');
    await tap(page, 'Kaydet', 1000);
    await backToDetail();
  });
  await step(`${tag} teklif: iskonto, KDV, kapora`, 'gerçek UI', async () => {
    await V(page.getByRole('button', { name: /^İskonto, KDV ve kapora/ })).last().click();
    await settle(page, 900);
    await chip('Tutar');
    await fill(page, 'İskonto tutarı', '999999');
    await settle(page);
    await shot(page, folder, prefix + '45', 'iskonto-ara-toplami-asiyor', 'İskonto ara toplamı aşamaz (hata)');
    await chip('Yüzde');
    await fill(page, 'İskonto oranı', '5');
    await fill(page, 'Kapora oranı', '30');
    await settle(page);
    await shot(page, folder, prefix + '46', 'iskonto-kdv-kapora', 'İskonto %5 · KDV %20 · kapora %30');
    await fill(page, 'KDV oranı', '0');
    await settle(page);
    await shot(page, folder, prefix + '47', 'kdv-yok', 'KDV uygulanmadı önizlemesi');
    await fill(page, 'KDV oranı', '20');
    await tap(page, 'Kaydet', 1200);
    await backToDetail();
    await V(page.getByText('Talep edilen kapora (%30)', { exact: false })).last().waitFor();
    await page.mouse.wheel(0, 700);
    await settle(page);
    await shot(page, folder, prefix + '48', 'teklif-toplamlar', 'Teklif toplamları ve kapora (tahsilat kaydı değil)');
  });
  await step(`${tag} teklif: müşteriye gösterilecek bilgiler`, 'gerçek UI', async () => {
    await V(page.getByRole('button', { name: /^Teklif tarihi ve geçerlilik/ })).last().click();
    await settle(page, 900);
    await chip('14 gün');
    await fill(page, 'Müşteriye açıklama', 'Ölçüler yerinde teyit edilmiştir. Lake renk: kırık beyaz (numune onaylı).');
    await fill(page, 'Teslimat ve montaj', 'Üretim onaydan sonra 12 iş günü. Montaj 1 gün; söküm dahil.');
    await settle(page);
    await shot(page, folder, prefix + '49', 'teklif-bilgileri', 'Teklif bilgileri – tarih, 14 gün geçerlilik, açıklama');
    await tap(page, 'Kaydet', 200);
    await V(page.getByText('Teklif bilgileri kaydedildi', { exact: true })).last().waitFor({ timeout: 5000 });
    await backToDetail();
    await shot(page, folder, prefix + '49b', 'toast-kayit-sonrasi', 'Kaydetme bildirimi (teklif detayında)');
  });
  await step(`${tag} teklif: iç maliyet ve kâr`, 'gerçek UI', async () => {
    await V(page.getByRole('button', { name: 'İç maliyet ekle', exact: true })).last().click();
    await settle(page, 900);
    // Önceki işlemin bildirimi yeni formu örtmemeli
    if (await V(page.getByText('Teklif bilgileri kaydedildi', { exact: true })).count()) throw new Error('Önceki bildirim yeni formda hâlâ görünüyor');
    await fill(page, 'Malzeme', '9200');
    await settle(page);
    await shot(page, folder, prefix + '50', 'ic-maliyet-eksik', 'İç maliyet – eksik (kâr kesin gösterilmez)');
    await fill(page, 'İşçilik', '4800');
    await fill(page, 'Nakliye', '600');
    await fill(page, 'Ek giderler', '400');
    await fill(page, 'İç not', 'GIZLI-IC-NOT-7731 tedarikçi iskontosu');
    await settle(page);
    await shot(page, folder, prefix + '51', 'ic-maliyet-kar', 'İç maliyet ve kâr – marj ve maliyet üstü ayrı');
    await tap(page, 'Kaydet', 1200);
    await backToDetail();
    await page.mouse.wheel(0, 900);
    await settle(page);
    await shot(page, folder, prefix + '52', 'teklif-detayi-maliyet-karti', 'Teklif detayı – iç maliyet kartı (yalnızca sahibi)');
  });
  await step(`${tag} teklif: önizleme (müşteri belgesi) + gizlilik`, 'gerçek UI', async () => {
    await tap(page, 'Önizle ve PDF paylaş', 1200);
    await V(page.getByText('Müşterinin göreceği belge', { exact: false })).last().waitFor();
    await shot(page, folder, prefix + '53', 'teklif-onizleme', 'Teklif önizleme (beyaz kâğıt, tema bağımsız)');
    const t = (await page.evaluate(() => document.body.innerText)).split('Müşterinin göreceği belge').pop();
    for (const secret of ['GIZLI-IC-NOT-7731', '15.000,00', 'Tahmini kâr', 'Kâr marjı', 'Maliyet üstü']) if (t.includes(secret)) throw new Error(`Önizlemede gizli bilgi: ${secret}`);
    await page.mouse.wheel(0, 1400);
    await settle(page);
    await shot(page, folder, prefix + '54', 'teklif-onizleme-alt', 'Teklif önizleme – toplamlar ve paylaşım metni');
    // Web'de PDF desteklenmez: düğme anlaşılır mesaj vermeli, durum değişmemeli
    await tap(page, 'PDF oluştur ve paylaş', 1200);
    await V(page.getByText('PDF paylaşımı web önizlemesinde desteklenmez', { exact: false })).last().waitFor();
    await shot(page, folder, prefix + '55', 'pdf-web-mesaji', 'PDF – web’de desteklenmez mesajı (native’de sistem paylaşımı)');
    await page.goBack();
    await backToDetail();
    if (!(await V(page.getByText('Taslak', { exact: true })).count())) throw new Error('Paylaşım denemesi sonrası teklif taslak değil');
  });
  await ctx.close();
}

/** Açılış kontrolü: uygulama boş veritabanıyla açılıyor mu (veri hatası ekranı yok). En hafif akış. */
async function smokeFlow(browser) {
  resetFlow();
  const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme: 'light' });
  await step('[smoke] uygulama açılışı', 'gerçek UI', async () => {
    await go(page, '/');
    if (await V(page.getByText('Veriler açılamadı')).count()) throw new Error('Veri hatası ekranı: ' + (await page.evaluate(() => document.body.innerText)).slice(0, 200));
    await shot(page, FOLDERS.light, '00', 'acilis', 'Açılış (boş veritabanı)');
    await page.reload({ waitUntil: 'load' });
    await go(page, '/');
    if (await V(page.getByText('Veriler açılamadı')).count()) throw new Error('Yeniden yüklemede veri hatası');
  });
  await ctx.close();
}

async function smallFlow(browser) {
  resetFlow();
  // Dar ekran (320×568): yalnızca kritik ekranlar. Veri: örnek veri (gerçek UI ile yüklenir).
  const { ctx, page } = await newContext(browser, { width: 320, height: 568, scheme: 'light' });
  const F = FOLDERS.small;
  await step('[320] örnek veri + kritik ekranlar', 'gerçek UI', async () => {
    await go(page, '/');
    await seed(page);
    await go(page, '/');
    await shot(page, F, '01', 'ana-sayfa', 'Ana sayfa 320');
    await go(page, '/job/j41');
    await shot(page, F, '10', 'is-detayi', 'İş detayı 320');
    await V(page.getByRole('button', { name: /^Teklif TKL-2026-0041/ })).first().click();
    await settle(page);
    await shot(page, F, '26', 'teklif-detayi', 'Teklif detayı 320');
    await go(page, '/finance');
    await shot(page, F, '29', 'finans', 'Finans 320');
    await go(page, '/customer/new');
    await shot(page, F, '05', 'yeni-musteri', 'Yeni müşteri 320');
    await go(page, '/customers');
    await shot(page, F, '04', 'musteri-listesi', 'Müşteri listesi 320 (tutar kesilmez)');
    await go(page, '/jobs');
    await shot(page, F, '08', 'isler-listesi', 'İşler listesi 320 (kısa gecikme etiketi)');
    await go(page, '/job/j41');
    await page.mouse.wheel(0, 2000);
    await settle(page);
    await shot(page, F, '10b', 'is-detayi-alt', 'İş detayı 320 – alt bölüm ve eylem çubuğu');
    await go(page, '/company');
    await shot(page, F, '34', 'firma-profili', 'Firma profili 320');
  });
  await step('[320] ölçü editörü – gerçek mutfak fotoğrafı', 'gerçek UI + web dosya bağdaştırıcısı', async () => {
    await go(page, '/job/j42');
    await tap(page, 'Fotoğraf ekle', 900);
    const chooser = page.waitForEvent('filechooser');
    await button(page, 'Galeriden seç').click();
    await (await chooser).setFiles(makeFixture());
    await V(page.getByRole('button', { name: 'Ölçü ekle', exact: true })).last().waitFor({ timeout: 30000 });
    await settle(page, 1200);
    const hint = V(page.getByRole('button', { name: 'İpucunu kapat', exact: true })).last();
    if (await hint.count()) await hint.click();
    await addMeasure(page, '240', 'cm', 'Tezgâh boyu', [0.1, 0.62, 0.9, 0.62]);
    await shot(page, F, '15', 'olcu-editoru', 'Ölçü editörü 320 – gerçek fotoğraf');
    await tap(page, 'Ölçüyü ekle', 900);
    await V(page.getByRole('button', { name: /^Ölçü listesi/ })).last().click();
    await settle(page, 700);
    await V(page.getByRole('button', { name: /teklife ekle$/ })).first().click();
    await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
    await fill(page, 'Birim fiyat', '125000');
    await settle(page);
    await shot(page, F, '20', 'teklife-ekle', 'Teklife ekle 320 (büyük tutar)');
  });
  await ctx.close();
}

// ---------------------------------------------------------------- ana sayfa, finans, planlama ve tahsilat akışları

/** Ana sayfa (boş/dolu, bugünün planı, geciken ödemeler), Finans, geçmiş, planlama, iş/müşteri detayı. */
async function homeFlow(browser, scheme, folder) {
  resetFlow();
  const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme });
  const F = path.join(folder, 'tahsilat-ve-plan');
  await step('[' + scheme + '] ana sayfa boş + örnek veri', 'gerçek UI (geliştirici menüsü)', async () => {
    await go(page, '/');
    await shot(page, F, '01', 'ana-sayfa-bos', 'Ana sayfa – boş (ilk kullanım)');
    await seed(page);
    await go(page, '/');
    await V(page.getByText('Bugünün planı', { exact: true })).last().waitFor();
  });
  await step('[' + scheme + '] ana sayfa dolu: plan + geciken ödemeler', 'gerçek UI', async () => {
    await shot(page, F, '02', 'ana-sayfa-dolu', 'Ana sayfa – dolu (üst: bekleyen, gecikmiş, sayaçlar, hızlı işlemler)');
    await V(page.getByText('Bugünün planı', { exact: true })).last().evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await settle(page);
    await shot(page, F, '03', 'bugunun-plani-siradaki', 'Bugünün planı – SIRADAKİ (10:00 itibarıyla 11:00 montaj), tamamlanan soluk');
    await V(page.getByText('Geciken ödemeler', { exact: true })).last().scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 400);
    await settle(page);
    await shot(page, F, '04', 'geciken-odemeler', 'Ana sayfa – geciken ödemeler');
    await go(page, '/');
    await V(page.getByRole('button', { name: /Bugün/ })).first().click();
    await settle(page, 900);
    await page.waitForURL(/\/jobs/);
    await shot(page, F, '05', 'isler-bugun-filtresi', 'İşler – Bugün filtresi (sayaç bağlantısı)');
  });
  await step('[' + scheme + '] finans', 'gerçek UI', async () => {
    await go(page, '/finance');
    await shot(page, F, '06', 'finans', 'Finans – özet + Kimden ne alacağım?');
    await page.mouse.wheel(0, 700);
    await settle(page);
    await shot(page, F, '07', 'finans-alacaklar', 'Finans – alacak listesi (Tahsil et / Ara / WhatsApp)');
    await V(page.getByRole('tab', { name: /^Geciken/ })).last().click();
    await settle(page);
    await shot(page, F, '08', 'finans-geciken', 'Finans – Geciken filtresi');
    await go(page, '/payments');
    await shot(page, F, '09', 'tahsilat-gecmisi', 'Tahsilat geçmişi (aylara göre, ay neti)');
  });
  await step('[' + scheme + '] iş detayı + planlama', 'gerçek UI', async () => {
    await go(page, '/job/j41');
    await shot(page, F, '10', 'is-detayi-tahsilat', 'İş detayı – bakiye + Tahsilat al');
    await V(page.getByText('Plan', { exact: true })).last().evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await settle(page);
    await shot(page, F, '11', 'is-detayi-plan', 'İş detayı – Keşif/Montaj planı, Termin ve Ödeme vadesi ayrı');
    await go(page, '/job/j41/plan?kind=montaj');
    await shot(page, F, '12', 'montaj-plani-duzenle', 'Montaj planı – mevcut plan (ertele/tamamla/iptal)');
    await go(page, '/job/j38/plan?kind=montaj');
    await fill(page, 'Saat (isteğe bağlı)', '14:00');
    await settle(page);
    await shot(page, F, '13', 'montaj-plani-yeni', 'Montaj planı – yeni (tarih + saat)');
    await tap(page, 'Montaj planla', 1200);
    await go(page, '/job/j38');
    await V(page.getByText('Plan', { exact: true })).last().evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await settle(page);
    await shot(page, F, '14', 'is-detayi-plan-kaydedildi', 'İş detayı – kaydedilen montaj planı');
  });
  await step('[' + scheme + '] borcu kapanmış müşteri', 'gerçek UI', async () => {
    await go(page, '/customer/c7');
    await shot(page, F, '15', 'musteri-borcu-kapali', 'Müşteri detayı – borcu kapanmış (Tahsilat al yok)');
    await go(page, '/customer/c1');
    await shot(page, F, '16', 'musteri-tahsilat-al', 'Müşteri detayı – açık bakiye + Tahsilat al');
  });
  await step('[' + scheme + '] ertesi gün: boş plan', 'gerçek UI + simüle saat', async () => {
    await page.clock.setFixedTime(new Date('2026-12-17T09:00:00+03:00'));
    await go(page, '/');
    await V(page.getByText('Bugünün planı', { exact: true })).last().evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await settle(page);
    await shot(page, F, '17', 'ana-sayfa-plan-bos', 'Ana sayfa – ertesi gün (17.12): bugünün planı gerçek boş durumu');
  });
  await ctx.close();
}

/** Uçtan uca tahsilat: form, kapora, kısmi, fazla ödeme uyarısı, kayıt, geçmiş, detay, iade, iptal. */
async function paymentFlow(browser, scheme) {
  resetFlow();
  const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme });
  const F = path.join(FOLDERS.pay, scheme);
  await step('[' + scheme + '] örnek veri', 'gerçek UI', async () => {
    await go(page, '/');
    await seed(page);
  });
  await step('[' + scheme + '] giriş: iş seçimi + form', 'gerçek UI', async () => {
    await go(page, '/');
    await tap(page, 'Tahsilat al', 900);
    await V(page.getByText('Hangi iş için?', { exact: true })).last().waitFor();
    await shot(page, F, '01', 'is-secimi', 'Tahsilat al – borcu olan iş seçimi (ana sayfadan)');
    await V(page.getByRole('button', { name: /^Ayşe Kaya, Mutfak dolabı/ })).last().click();
    await settle(page, 900);
    await V(page.getByText('Kalanın tamamı', { exact: false })).last().waitFor();
    await shot(page, F, '02', 'form-kapora-karsilandi', 'Tahsilat formu – 93.320,40 / talep 27.996,12 / alınan 30.000 / kalan 63.320,40; kapora önerilmez');
  });
  await step('[' + scheme + '] kısmi + fazla ödeme uyarısı', 'gerçek UI', async () => {
    await fill(page, 'Tutar', '10.000');
    await settle(page);
    await shot(page, F, '03', 'kismi-odeme-canli-kalan', 'Kısmi ödeme – canlı "Kaydedince kalan" 53.320,40');
    await fill(page, 'Tutar', '70.000');
    await settle(page);
    await V(page.getByText('fazla ödeme', { exact: false })).first().waitFor();
    await shot(page, F, '04', 'fazla-odeme-uyarisi', 'Fazla ödeme uyarısı – tutar + açık onay');
    await page.getByRole('button', { name: 'Fazla ödemeyle kaydet' }).last().click();
    await settle(page);
    await shot(page, F, '05', 'fazla-odeme-onaysiz-engellendi', 'Onaysız kaydetme engellendi');
    await fill(page, 'Tutar', '10.000');
    await tap(page, 'Tahsilatı kaydet', 1200);
    await V(page.getByText(/Tahsilat kaydedildi/)).last().waitFor({ timeout: 10000 });
    await shot(page, F, '06', 'kayit-sonrasi-bildirim', 'Kayıt sonrası (commit sonrası bildirim, Geri al)');
  });
  await step('[' + scheme + '] güncellenen ekranlar', 'gerçek UI', async () => {
    await go(page, '/job/j41');
    await shot(page, F, '07', 'is-detayi-guncel', 'İş detayı – yeni bakiye (kalan 53.320,40)');
    await go(page, '/finance');
    await shot(page, F, '08', 'finans-guncel', 'Finans – güncel bekleyen');
    await go(page, '/payments');
    await shot(page, F, '09', 'gecmis', 'Tahsilat geçmişi');
  });
  await step('[' + scheme + '] detay, iade, iptal', 'gerçek UI', async () => {
    await V(page.getByRole('button', { name: /^Ara ödeme, Nakit, 16 Ara/ })).first().click();
    await settle(page, 900);
    await shot(page, F, '10', 'tahsilat-detayi', 'Tahsilat detayı – işlem geçmişi, İade oluştur / İptal et');
    await tap(page, 'İade oluştur', 900);
    await fill(page, 'İade tutarı', '2.500');
    await settle(page);
    await shot(page, F, '11', 'iade-formu', 'İade – seçili tahsilat, iade edilebilir tutar, canlı kalan');
    await tap(page, 'İadeyi kaydet', 1200);
    await V(page.getByText(/İade kaydedildi/)).last().waitFor({ timeout: 10000 });
    await go(page, '/payments');
    await V(page.getByRole('button', { name: /^Ara ödeme, Nakit, 16 Ara/ })).first().click();
    await settle(page, 900);
    await shot(page, F, '12', 'kismi-iadeli-tahsilat', 'Kısmi iadeli tahsilat – bağlı iade, iptal engeli açıklaması');
    await tap(page, 'İptal et', 900);
    await shot(page, F, '13', 'iptal-engellendi-iade-var', 'İptal – önce bağlı iade iptal edilmeli (net eksiye düşmez)');
    await go(page, '/payments');
    await V(page.getByRole('button', { name: /^İade, Nakit, 16 Ara/ })).first().click();
    await settle(page, 900);
    await tap(page, 'İptal et', 900);
    await V(page.getByRole('button', { name: 'Hatalı tutar', exact: true })).last().click();
    await V(page.getByRole('checkbox')).last().click();
    await settle(page);
    await shot(page, F, '14', 'iade-iptal-gerekce', 'İadeyi iptal – gerekçe, sonrası bakiye, onay');
    await tap(page, 'İptal et', 1200);
    await V(page.getByText(/^İade iptal edildi · /)).last().waitFor({ timeout: 10000 });
  });
  await step('[' + scheme + '] kapora: alınmamış / eksik', 'gerçek UI', async () => {
    // Önce bugünkü 10.000 ara ödeme (iadesi iptal edilmiş) gerekçeyle iptal edilir, sonra kapora: net tahsilat 0 olur.
    await go(page, '/payments');
    await V(page.getByRole('button', { name: /^Ara ödeme, Nakit, 16 Ara/ })).first().click();
    await settle(page, 900);
    await tap(page, 'İptal et', 900);
    await V(page.getByRole('button', { name: 'Mükerrer kayıt', exact: true })).last().click();
    await V(page.getByRole('checkbox')).last().click();
    await settle(page, 500);
    await tap(page, 'İptal et', 1200);
    await V(page.getByText(/^Tahsilat iptal edildi · /)).last().waitFor({ timeout: 10000 });
    await shot(page, F, '14b', 'ara-odeme-iptal-sonrasi', 'Ara ödeme gerekçeyle iptal edildi (bildirim + detay)');
    await go(page, '/payments');
    await V(page.getByRole('button', { name: /^Kapora, Havale\/EFT, 12 Ara/ })).first().click();
    await settle(page, 900);
    await tap(page, 'İptal et', 900);
    await V(page.getByRole('button', { name: 'Yanlış iş', exact: true })).last().click();
    await V(page.getByRole('checkbox')).last().click();
    await settle(page, 500);
    await tap(page, 'İptal et', 1200);
    await V(page.getByText(/^Tahsilat iptal edildi · /)).last().waitFor({ timeout: 10000 });
    await go(page, '/payments');
    await shot(page, F, '14c', 'gecmis-iptaller-sonrasi', 'Geçmiş – iptal edilen kayıtlar üstü çizili');
    await go(page, '/payment/new?jobId=j41');
    await V(page.getByText('Alınmamış kapora', { exact: false })).last().waitFor();
    await shot(page, F, '15', 'kapora-alinmamis', 'Kapora alınmamış – "Alınmamış kapora" önerisi');
    await V(page.getByRole('radio', { name: 'Kapora', exact: true })).last().click().catch(() => undefined);
    await fill(page, 'Tutar', '10.000');
    await tap(page, 'Tahsilatı kaydet', 1200);
    await go(page, '/payment/new?jobId=j41');
    await V(page.getByText('Eksik kapora', { exact: false })).last().waitFor();
    await shot(page, F, '16', 'kapora-eksik', 'Eksik kapora – kalan kapora önerisi');
  });
  await ctx.close();
}

/** 320 px: ana sayfa, listeler, finans, tahsilat ve planlama + önceki bulgular (rozet/ikincil bilgi kesilmesi). */
async function small14aFlow(browser) {
  resetFlow();
  const { ctx, page } = await newContext(browser, { width: 320, height: 568, scheme: 'light' });
  const F = path.join(FOLDERS.small, 'tahsilat-ve-plan');
  await step('[320] ana ekranlar', 'gerçek UI', async () => {
    await go(page, '/');
    await seed(page);
    await go(page, '/');
    await shot(page, F, '01', 'ana-sayfa', 'Ana sayfa 320');
    await V(page.getByText('Bugünün planı', { exact: true })).last().evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await settle(page);
    await shot(page, F, '02', 'bugunun-plani', 'Bugünün planı 320');
    await go(page, '/jobs');
    await shot(page, F, '03', 'isler-listesi', 'İşler listesi 320 – durum rozetleri tam');
    await go(page, '/jobs?filter=all&at=1');
    await shot(page, F, '03b', 'isler-listesi-tumu', 'İşler listesi 320 – Tümü');
    await go(page, '/customers');
    await shot(page, F, '04', 'musteri-listesi', 'Müşteri listesi 320 – ilçe ve aktif iş ayrı');
    await go(page, '/finance');
    await shot(page, F, '05', 'finans', 'Finans 320');
    await page.mouse.wheel(0, 600);
    await settle(page);
    await shot(page, F, '05b', 'finans-alacaklar', 'Finans alacakları 320');
    await go(page, '/payment/new?jobId=j41');
    await fill(page, 'Tutar', '70.000');
    await settle(page);
    await shot(page, F, '06', 'tahsilat-formu', 'Tahsilat formu 320 – fazla ödeme uyarısı, kalan + Kaydet görünür');
    await go(page, '/job/j41/plan?kind=montaj');
    await shot(page, F, '07', 'planlama-formu', 'Montaj planı 320');
  });
  await ctx.close();
}

/**
 * Marka (Keşfiyat): açılış geçişi, ana sayfa, Ayarlar → Hakkında, yedekleme; 320 / 390 / 414 px.
 * Açılış kareleri gerçek uygulamadır (React Native Web); "hazır değil" anı yalnızca test tarayıcısında yazı tipi
 * istekleri bekletilerek uzatılır. Native splash bu akışta YOKTUR (web); kare zamanları yaklaşıktır.
 */
async function brandFlow(browser, scheme) {
  resetFlow();
  const main = path.join(scheme === 'light' ? FOLDERS.light : FOLDERS.dark, 'marka');
  const launchDir = path.join('acilis-gecisi', scheme);
  // Sayfa içi ölçüm: yazı bloğunun opaklığı ve dikey kayması her animasyon karesinde kaydedilir
  const sampler = () => {
    const t0 = performance.now();
    const samples = [];
    window.__launchSamples = samples;
    const tick = () => {
      const el = document.querySelector('[data-testid="launch-brand-text"]');
      if (el) {
        const cs = getComputedStyle(el);
        const m = cs.transform.match(/matrix\(([^)]+)\)/);
        samples.push({ t: Math.round(performance.now() - t0), o: +cs.opacity, y: m ? +m[1].split(',')[5] : 0 });
      }
      if (samples.length < 3000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const summarize = (samples, budget) => {
    const first = samples[0];
    const start = samples.find((x) => x.o > 0.01) ?? first;
    const end = samples.find((x) => x.o >= 0.99);
    // görünür karelerdeki kayma (opaklık 0 iken konum kullanıcıya görünmez)
    const maxShift = Math.max(0, ...samples.filter((x) => x.o > 0.01).map((x) => Math.abs(x.y)));
    if (!first || !end) throw new Error('yazı bloğu ölçülemedi');
    if (first.o > 0.05) throw new Error(`yazı görünür başladı (opaklık ${first.o})`);
    const ms = end.t - start.t;
    if (ms > budget) throw new Error(`geçiş ${ms} ms > ${budget} ms`);
    return { ilkOpaklik: first.o, gecisMs: ms, enBuyukKaymaPx: maxShift, kareSayisi: samples.length };
  };
  const measured = {};
  for (const motion of ['no-preference', 'reduce']) {
    // Gerçek saat: animasyon zamanlaması Date'e bağlı; senaryo saati (setFixedTime) bu akışta kullanılmaz
    const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme, reducedMotion: motion, at: null });
    await page.addInitScript(sampler);
    let release = () => undefined;
    const held = new Promise((r) => (release = r));
    await page.route((u) => /Inter_\d+\w*\.ttf/.test(decodeURIComponent(u.href)), async (route) => {
      await held;
      await route.continue();
    });
    // page.screenshot web yazı tiplerini bekler (burada bilerek bekletiliyor): kare doğrudan CDP ile alınır
    const cdp = await ctx.newCDPSession(page);
    const frame = async (id, name, label) => {
      const dir = path.join(STAGE, launchDir);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${id}-${name}.png`);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      results.shots.push({ file: path.relative(STAGE, file), label, viewport: '390x844' });
      log('📸', path.relative(STAGE, file));
    };
    const rm = motion === 'reduce';
    await step(`[${scheme}] açılış geçişi (web${rm ? ', hareketi azalt' : ''}): sembol → yazı + slogan → uygulama`, 'gerçek UI (React Native Web) — native splash değil', async () => {
      await page.goto(BASE + '/', { waitUntil: 'commit', timeout: 180000 });
      const ov = page.locator('[data-testid="launch-overlay"]');
      await ov.waitFor({ state: 'attached', timeout: 180000 });
      if (!rm) await frame('01', 'ilk-kare', 'Açılış katmanı, yakalanan ilk kare (yakalama gecikmesi geçişten uzun olabilir; ölçüm: gecis-olcumu.json)');
      await page.locator('[data-testid="launch-slow"]').waitFor({ state: 'attached', timeout: 5000 });
      await frame(rm ? '04' : '02', rm ? 'hareketi-azalt' : 'yazi-tamam', rm ? 'Hareketi azalt: aynı son görünüm, kayma yok' : 'Yazı ve slogan tam; hazırlık 1,2 sn’yi aşınca ilerleme göstergesi (yapay bekleme değil)');
      const samples = await page.evaluate(() => window.__launchSamples);
      measured[motion] = summarize(samples, rm ? 160 : 320);
      if (rm && measured[motion].enBuyukKaymaPx > 0.01) throw new Error('hareketi azalt açıkken kayma var');
      log('⏱', motion, JSON.stringify(measured[motion]));
      release();
      await ov.waitFor({ state: 'detached', timeout: 60000 });
      await page.waitForFunction(() => document.querySelectorAll('[role=button]').length > 0);
      if (!rm) {
        await settle(page, 600);
        await frame('03', 'uygulama', 'Hazır: katman soldu, uygulama açıldı (boş veri)');
      }
    });
    await ctx.close();
  }
  fs.mkdirSync(path.join(STAGE, launchDir), { recursive: true });
  fs.writeFileSync(path.join(STAGE, launchDir, 'gecis-olcumu.json'), JSON.stringify({ not: 'Tarayıcı içi requestAnimationFrame örneklemesi (React Native Web). Native cihaz ölçümü değildir.', ...measured }, null, 2));
  for (const [w, h, folder] of [[390, 844, main], [414, 896, main], [320, 568, path.join(FOLDERS.small, 'marka', scheme)]]) {
    const { ctx, page } = await newContext(browser, { width: w, height: h, scheme });
    await step(`[${scheme}] ${w} px: ana sayfa, Ayarlar → Hakkında, yedekleme`, 'gerçek UI', async () => {
      await go(page, '/');
      await seed(page);
      await go(page, '/');
      await V(page.getByText('Bugünün planı', { exact: true })).last().waitFor();
      await shot(page, folder, `${w}-01`, 'ana-sayfa', `Ana sayfa ${w} px – tarih satırında küçük A1 sembolü; firma, selamlama ve finans önde`);
      await go(page, '/settings');
      await shot(page, folder, `${w}-02`, 'ayarlar', `Ayarlar ${w} px – üst`);
      await V(page.getByText('Keşiften tahsilata.', { exact: true })).last().evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await settle(page);
      await shot(page, folder, `${w}-03`, 'hakkinda', `Ayarlar → Hakkında ${w} px – logo, slogan, uygulama sürümü`);
      await go(page, '/settings/backup');
      await shot(page, folder, `${w}-04`, 'yedekleme', `Yedekleme ve geri yükleme ${w} px`);
    });
    await ctx.close();
  }
}

async function iphoneFlow(browser) {
  resetFlow();
  const { ctx, page } = await newContext(browser, { width: 414, height: 896, scheme: 'light' });
  const F = FOLDERS.light;
  const shotOrig = shot;
  const shot414 = (p, folder, id, name, label) => shotOrig(p, folder, `414-${id}`, name, label);
  await step('[414] iPhone boyutu ana ekranlar', 'gerçek UI', async () => {
    const shot = shot414;
    await go(page, '/');
    await seed(page);
    await go(page, '/');
    await shot(page, F, '01', 'ana-sayfa', 'Ana sayfa 414 (selamlama + ad)');
    await go(page, '/customers');
    await shot(page, F, '04', 'musteri-listesi', 'Müşteri listesi 414');
    await go(page, '/jobs');
    await shot(page, F, '08', 'isler-listesi', 'İşler listesi 414');
    await go(page, '/job/j41');
    await shot(page, F, '10', 'is-detayi', 'İş detayı 414');
    await go(page, '/finance');
    await shot(page, F, '29', 'finans', 'Finans 414');
  });
  await ctx.close();
}

// ---------------------------------------------------------------- rapor

// ---------------------------------------------------------------- çıktı koruma (manifest)
//
// Her akış önce geçici hazırlık klasörüne (STAGE) yazar. Akışın önceki çalıştırmadan kalan çıktıları her durumda
// kaldırılır. Akış başarılıysa kendi dosyaları kalıcı klasöre (OUT) taşınır; başarısızsa bu denemenin görüntüleri
// 06-QA/_basarisiz-akis-ciktilari/<akış>/, hata anları 06-QA/_hata-anlari/<akış>/ altına yazılır.

const MANIFEST = path.join(OUT, FOLDERS.qa, 'manifest.json');
const readManifest = () => {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  } catch {
    return { flows: {} };
  }
};

function copyInto(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return [];
  const out = [];
  for (const e of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, e.name);
    const d = path.join(dstDir, e.name);
    if (e.isDirectory()) out.push(...copyInto(s, d).map((f) => path.join(e.name, f)));
    else {
      fs.mkdirSync(dstDir, { recursive: true });
      fs.copyFileSync(s, d);
      out.push(e.name);
    }
  }
  return out;
}

async function runFlow(key, fn) {
  const mark = { steps: results.steps.length, shots: results.shots.length, issues: results.issues.length, console: results.console.length, failures: results.failures.length };
  STAGE = path.join(STAGE_ROOT, key);
  resetFlow(); // önceki akışın başarısızlığı bu akışın adımlarını atlatmasın
  removeDir(STAGE);
  fs.mkdirSync(STAGE, { recursive: true });
  log(`▶ akış: ${key}`);
  try {
    await fn();
  } catch (e) {
    results.steps.push({ name: `${key} (akış)`, kind: 'akış', ok: false, status: 'başarısız', error: String(e.message ?? e).split('\n')[0] });
    results.failures.push(key);
  }
  const ok = results.failures.length === mark.failures;
  const m = readManifest();
  const entry = {
    ok,
    runId: RUN_ID,
    at: new Date().toISOString(),
    steps: results.steps.slice(mark.steps),
    shots: results.shots.slice(mark.shots),
    issues: results.issues.slice(mark.issues),
    console: results.console.slice(mark.console),
    ...(key === 'pdf' ? { pdfs: results.pdfs ?? [] } : {}),
  };
  const errDir = path.join(OUT, FOLDERS.qa, '_hata-anlari', key);
  const failDir = path.join(OUT, FOLDERS.qa, '_basarisiz-akis-ciktilari', key);
  removeDir(errDir);
  removeDir(failDir);
  // Önceki çalıştırmanın bu akışa ait çıktıları kaldırılır: yeni rapora eski sonuç karışmaz
  for (const f of m.flows[key]?.files ?? []) fs.rmSync(path.join(OUT, f), { force: true });
  if (ok) {
    const files = [];
    for (const e of fs.readdirSync(STAGE, { withFileTypes: true })) if (e.isDirectory() && e.name !== '_hata-anlari') files.push(...copyInto(path.join(STAGE, e.name), path.join(OUT, e.name)).map((f) => path.join(e.name, f)));
    m.flows[key] = { ...entry, files };
    log(`✔ akış ${key}: ${files.length} dosya kalıcı klasöre alındı`);
  } else {
    copyInto(path.join(STAGE, '_hata-anlari'), errDir);
    // Başarısız akışın bu çalıştırmada alınmış görüntüleri ayrı klasörde (başarılı çıktılarla karışmaz)
    for (const e of fs.readdirSync(STAGE, { withFileTypes: true })) if (e.isDirectory() && e.name !== '_hata-anlari') copyInto(path.join(STAGE, e.name), path.join(failDir, e.name));
    m.flows[key] = { ...entry, files: [] };
    log(`✘ akış ${key} başarısız (çalıştırma ${RUN_ID}); önceki çıktıları kaldırıldı, bu denemenin görüntüleri: ${path.relative(OUT, failDir)}`);
  }
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 2), 'utf8');
  runEntries[key] = m.flows[key];
  if (args.keep !== 'true') removeDir(STAGE);
  return ok;
}

// ---------------------------------------------------------------- rapor

/** Standart görsel QA akış kümesi: bu çalıştırmada yer almayanlar "çalıştırılmayan" olarak raporlanır. */
const STANDARD_FLOWS = ['brand-light', 'brand-dark', 'quote-light', 'quote-dark', 'backup-light', 'backup-dark', 'backup-partial-light', 'backup-partial-dark', 'backup-invalid-light', 'backup-invalid-dark', 'backup-legacy-light', 'backup-legacy-dark', 'scenario-light', 'scenario-dark', 'viewports', 'pdf'];

function writeReport(meta) {
  const flows = Object.entries(runEntries);
  const steps = flows.flatMap(([k, f]) => f.steps.map((x) => ({ ...x, flow: k })));
  const by = (st) => steps.filter((x) => (x.status ?? (x.ok ? 'başarılı' : 'başarısız')) === st);
  const notRun = STANDARD_FLOWS.filter((k) => !runEntries[k]);
  const tl = (k) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 });
  const shots = flows.flatMap(([, f]) => f.shots);
  const issues = flows.flatMap(([k, f]) => f.issues.map((i) => ({ ...i, flow: k })));
  const errs = issues.filter((i) => i.severity === 'hata');
  const consoleAll = flows.flatMap(([k, f]) => f.console.map((c) => ({ ...c, flow: k })));
  const consoleErrs = consoleAll.filter((c) => c.type === 'error' || c.type === 'pageerror');
  const pdfs = runEntries.pdf?.ok ? runEntries.pdf.pdfs : [];
  const failedFlows = flows.filter(([, f]) => !f.ok);
  const allOk = !failedFlows.length && !by('atlandı').length && !notRun.length && !errs.length && !consoleErrs.length;
  const lines = [
    `KEŞFİYAT ${OUT_NAME.replace(/^REVIEW-KESFIYAT-?/, '')} — OTOMATİK GÖRSEL İNCELEME`,
    `Senaryo saati (SİMÜLE, Playwright page.clock): ${SCENARIO_AT}. Gerçek cihaz saati ve gün dönümü native'de ayrıca denenmeli.`,
    `Çalıştırma kimliği: ${RUN_ID} · rapor tarihi: ${new Date().toISOString()}`,
    'Bu rapor YALNIZCA bu çalıştırmanın sonuçlarını içerir (önceki çalıştırmaların sonuçları karışmaz).',
    `Yöntem: Expo Web (React Native Web) + Playwright (${meta.browser}), tek tarayıcı, sıralı. Video/trace kapalı.`,
    'UYARI: Web görüntüsüdür; gerçek iPhone/Android testi değildir. Native jest, performans ve expo-print çıktısı doğrulanmadı.',
    '',
    `SONUÇ: ${allOk ? 'TÜM KONTROLLER BAŞARILI' : 'BAŞARISIZ VEYA EKSİK KONTROL VAR (ayrıntılar aşağıda)'}`,
    `Akış: ${flows.length - failedFlows.length} başarılı · ${failedFlows.length} başarısız · ${notRun.length} çalıştırılmayan (standart kümeden)`,
    `Adım: ${by('başarılı').length} başarılı · ${by('başarısız').length} başarısız · ${by('atlandı').length} atlanan`,
    `Görsel QA hatası: ${errs.length} · konsol hatası: ${consoleErrs.length} (uyarı: ${consoleAll.length - consoleErrs.length})`,
    '',
    'AKIŞLAR:',
    ...flows.map(([k, f]) => `  ${f.ok ? '✔ başarılı ' : '✘ başarısız'} ${k} — ${f.at}${f.ok ? ` · ${f.files.length} dosya` : ''}`),
    ...notRun.map((k) => `  ○ çalıştırılmayan ${k}`),
    '',
    'BAŞARISIZ ADIMLAR:',
    ...(by('başarısız').length ? by('başarısız').map((x) => `  ✘ [${x.flow}] ${x.name}  → ${x.error}`) : ['  (yok)']),
    'ATLANAN ADIMLAR:',
    ...(by('atlandı').length ? by('atlandı').map((x) => `  ⏭ [${x.flow}] ${x.name}  → ${x.error}`) : ['  (yok)']),
    '',
    'TÜM ADIMLAR:',
    ...steps.map((x) => `  ${x.ok ? '✔' : x.status === 'atlandı' ? '⏭' : '✘'} [${x.flow}] ${x.name}  [${x.kind}]${x.ok ? '' : `  → ${x.error}`}`),
    '',
    `Ekran görüntüsü: ${shots.length} · PDF: ${pdfs.length}`,
    `Otomatik QA: ${errs.length} hata, ${issues.length - errs.length} bilgi notu`,
    ...errs.map((i) => `  ✘ [${i.flow}] ${i.screen}: ${i.type} ${i.text ?? ''} ${i.detail ?? ''}`),
    '',
    ...(pdfs.length
      ? [
          'ÖRNEK PDF (üretim şablonu → Chromium page.pdf, A4). Native cihazda expo-print/WebView ile ayrıca doğrulanmalı:',
          ...pdfs.flatMap((p) => [
            `  ${p.problems.length ? '✘' : '✔'} ${p.file} — ${p.label}`,
            `      ${p.pages} sayfa · sayfa başı metin parçası/glif: ${p.pageStats.map((s) => `${s.page}:${s.runs}/${s.glyphs}`).join(' ')} · paylaşım dosya adı: ${p.fileName}`,
            `      paylaşım metni: ${(p.shareText ?? '').split('\n').join(' ⏎ ')}`,
            `      ara ${tl(p.totals.subtotal)} · iskonto ${tl(p.totals.discount)} · matrah ${tl(p.totals.taxBase)} · KDV ${tl(p.totals.vat)} · genel ${tl(p.totals.grandTotal)} · kapora ${tl(p.totals.deposit)}`,
            ...p.problems.map((x) => `      ✘ ${x}`),
            `      kontroller: ${p.checks.join(' · ')}`,
          ]),
          '',
        ]
      : []),
    `Konsol hata/uyarı (bu çalıştırma, tüm akışlar): ${consoleAll.length}`,
    ...[...new Map(consoleAll.map((c) => [c.text.slice(0, 120), c])).values()].slice(0, 40).map((c) => `  [${c.type}] ${c.flow}/${c.where}: ${c.text.slice(0, 200)}`),
  ];
  fs.mkdirSync(path.join(OUT, FOLDERS.qa), { recursive: true });
  fs.writeFileSync(path.join(OUT, FOLDERS.qa, '00-OZET.txt'), lines.join('\n'), 'utf8');
  const json = { runId: RUN_ID, allOk, notRun, flows: runEntries };
  fs.writeFileSync(path.join(OUT, FOLDERS.qa, 'qa-sonuclari.json'), JSON.stringify(json, null, 2), 'utf8');
  fs.writeFileSync(path.join(OUT, FOLDERS.qa, `calistirma-${RUN_ID}.json`), JSON.stringify(json, null, 2), 'utf8');
  return { shots: shots.length, pdfs: pdfs.length, errs: errs.length, consoleErrs: consoleErrs.length, allOk };
}

/** Klasör silme. Windows'ta Türkçe karakterli yolda fs.rmSync sessizce işlemsiz kalabildiği için PowerShell kullanılır. */
function removeDir(p) {
  if (!fs.existsSync(p)) return;
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command', `if (Test-Path -LiteralPath '${p}') { Remove-Item -LiteralPath '${p}' -Recurse -Force }`], { stdio: 'ignore' });
  } else fs.rmSync(p, { recursive: true, force: true });
  if (fs.existsSync(p)) throw new Error(`Silinemedi: ${p}`);
}

/** ZIP önce geçici dosyaya yazılır; başarılıysa eskisinin yerine konur (yarım ZIP oluşmaz). */
function zip() {
  const tmp = ZIP.replace(/\.zip$/, '.tmp.zip');
  if (fs.existsSync(tmp)) fs.rmSync(tmp);
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${OUT}\\*' -DestinationPath '${tmp}' -Force`], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-qr', tmp, '.'], { cwd: OUT });
  }
  fs.renameSync(tmp, ZIP);
}

// ---------------------------------------------------------------- ana akış

const SC = scenarioFlows({ V, go, tap, fill, shot, step, settle, seed, addMeasure, button, newContext, resetFlow, makeFixture, FOLDERS, setPage: (p) => (currentPage = p) });
const BK = backupFlows({ V, go, tap, fill, shot, step, settle, seed, button, newContext, resetFlow, FOLDERS, setPage: (p) => (currentPage = p), kitchen: KITCHEN });
const PF = portfolioFlows({ V, go, tap, fill, shot, step, settle, seed, addMeasure, newContext, resetFlow, kitchen: KITCHEN });
const FLOW_TABLE = {
  'portfolio-light': (b) => PF.portfolioFlow(b, 'light'),
  'portfolio-dark': (b) => PF.portfolioFlow(b, 'dark'),
  'scenario-light': (b) => SC.scenarioFlow(b, 'light'),
  'scenario-dark': (b) => SC.scenarioFlow(b, 'dark'),
  'backup-partial-light': (b) => BK.partialFlow(b, 'light'),
  'backup-partial-dark': (b) => BK.partialFlow(b, 'dark'),
  'backup-invalid-light': (b) => BK.invalidFlow(b, 'light'),
  'backup-invalid-dark': (b) => BK.invalidFlow(b, 'dark'),
  'backup-legacy-light': (b) => BK.legacyFlow(b, 'light'),
  'backup-legacy-dark': (b) => BK.legacyFlow(b, 'dark'),
  viewports: (b) => SC.viewportsFlow(b),
  smoke: (b) => smokeFlow(b),
  'quote-light': (b) => quoteFlow(b, 'light', FOLDERS.light, { prefix: 'teklif-' }),
  'quote-dark': (b) => quoteFlow(b, 'dark', FOLDERS.dark, { prefix: 'teklif-' }),
  'sample-light': (b) => sampleFlow(b, 'light', FOLDERS.light),
  'sample-dark': (b) => sampleFlow(b, 'dark', FOLDERS.dark),
  'quote-small': (b) => quoteFlow(b, 'light', FOLDERS.small, { width: 320, height: 568, prefix: 'teklif-' }),
  small: (b) => smallFlow(b),
  'home-light': (b) => homeFlow(b, 'light', FOLDERS.light),
  'home-dark': (b) => homeFlow(b, 'dark', FOLDERS.dark),
  'pay-light': (b) => paymentFlow(b, 'light'),
  'pay-dark': (b) => paymentFlow(b, 'dark'),
  'small-14a': (b) => small14aFlow(b),
  'backup-light': (b) => BK.completeFlow(b, 'light'),
  'backup-dark': (b) => BK.completeFlow(b, 'dark'),
  'backup-small': (b) => BK.completeFlow(b, 'light', { width: 320, height: 568, folder: path.join(FOLDERS.small, 'yedek'), tag: '320' }),
  iphone: (b) => iphoneFlow(b),
  'brand-light': (b) => brandFlow(b, 'light'),
  'brand-dark': (b) => brandFlow(b, 'dark'),
  'e2e-light': (b) => e2eFlow(b, 'light', { main: FOLDERS.light, measure: path.join(FOLDERS.light, 'olcu'), quote: path.join(FOLDERS.light, 'olcu-teklif') }),
  'e2e-dark': (b) => e2eFlow(b, 'dark', { main: FOLDERS.dark, measure: path.join(FOLDERS.dark, 'olcu'), quote: path.join(FOLDERS.dark, 'olcu-teklif') }),
  pdf: async (b) => {
    await step('örnek PDF’ler (üretim şablonu)', 'Chromium page.pdf — native expo-print değil', async () => {
      results.pdfs = await renderSamplePdfs(b, path.join(STAGE, FOLDERS.pdf));
      const bad = results.pdfs.filter((p) => p.problems.length);
      if (bad.length) throw new Error(`PDF kontrolü başarısız: ${bad.map((p) => p.file + ' → ' + p.problems.join(', ')).join(' | ')}`);
      if (results.pdfs.find((p) => p.file.startsWith('03'))?.pages < 2) throw new Error('34 kalemli PDF tek sayfa');
    });
  },
};
const unknown = [...flows].filter((f) => !FLOW_TABLE[f]);
if (unknown.length) throw new Error(`Bilinmeyen akış: ${unknown.join(', ')} · geçerli: ${Object.keys(FLOW_TABLE).join(', ')}`);

const server = needsServer ? await startServer() : { url: '', stop: () => {} };
BASE = server.url;
let browser;
const exe = browserPath();
try {
  fs.mkdirSync(OUT, { recursive: true });
  browser = await chromium.launch({ executablePath: exe, headless: args.headed !== 'true' });
  log('tarayıcı:', exe ?? 'playwright varsayılanı', '· sunucu:', BASE || '(gerekmedi)');
  for (const key of Object.keys(FLOW_TABLE)) if (flows.has(key)) await runFlow(key, () => FLOW_TABLE[key](browser));
} finally {
  await browser?.close();
  server.stop();
  if (args.keep !== 'true') removeDir(STAGE_ROOT);
}
const sum = writeReport({ browser: exe ? path.basename(exe) : 'chromium' });
zip();
log(`çalıştırma ${RUN_ID}: adım ${results.steps.filter((s) => s.ok).length}/${results.steps.length} · ${sum.shots} görüntü, ${sum.pdfs} PDF, QA hata ${sum.errs}, konsol hatası ${sum.consoleErrs} · ${sum.allOk ? 'TÜMÜ BAŞARILI' : 'BAŞARISIZ/EKSİK VAR'}`);
log('ZIP:', ZIP);
process.exitCode = results.failures.length ? 1 : 0;
