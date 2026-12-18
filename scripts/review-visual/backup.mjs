// Yedekleme / geri yükleme görsel testleri (web SİMÜLASYON bağdaştırıcısı: tarayıcı belleği, indirme, <input type=file>).
// Dört BAĞIMSIZ senaryo; her biri kendi tarayıcı bağlamında, kendi verisiyle başlar ve birbirinin sonucuna bağlı değildir:
//   A. eksiksiz yedek        — gerçek fotoğraf dosyaları → yedek → dışa aktar → AYRI temiz bağlamda geri yükle → karşılaştır
//   B. eksik orijinalli yedek — amber uyarı, eksik sayısı, ikinci onay, Vazgeç (veri değişmez), onay (eksik bilgisi korunur)
//   C. geçersiz yedek         — bozuk dosya, geçersiz manifest, SHA-256 uyuşmazlığı, desteklenmeyen sürüm, geçersiz arşiv yapısı
//   D. eski biçim             — eski sürümün yazdığı biçimdeki yedek (LEGACY) ve yeni yedek ayrı temiz bağlamlarda geri yüklenir
// Sistem paylaşım penceresi ve native dosya seçici web'de YOKTUR; taklit edilmez. Örnek veriler KURGUSALDIR.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Örnek verideki fotoğraf kayıtlarının dosya yolları (src/dev/sampleData.ts). Dosyaları örnek veride bilerek YOKTUR. */
const SAMPLE_PHOTO_PATHS = ['photos/j41/p1.jpg', 'photos/j43/p3.jpg'];
const PHOTO_KEY = 'kesfiyat.webfs:';
/** Yeni yedek biçimi (src/backup/manifest.ts) */
const DB_ENTRY = 'database/kesfiyat.db';
const BACKUP_FORMAT = 'kesfiyat-backup';
/** Eski sürümlerin yedek biçimi — yalnızca okuma uyumluluğu testi için (src/compat/legacyBrand.ts ile aynı) */
const LEGACY = { format: 'ustacep-backup', dbEntry: 'database/ustacep.db', fileName: 'UstaCep-2026-11-30-0915.ustacep' };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** Örnek verinin fotoğraf kayıtlarına gerçek fotoğraf dosyası yazar (kayıt ↔ dosya tutarlı olur; web fotoğraf deposu). */
export async function putSamplePhotoFiles(page, kitchen) {
  const url = 'data:image/jpeg;base64,' + fs.readFileSync(kitchen).toString('base64');
  await page.evaluate(({ k, paths, url }) => paths.forEach((p) => localStorage.setItem(k + p, url)), { k: PHOTO_KEY, paths: SAMPLE_PHOTO_PATHS, url });
}

// ------------------------------------------------------------------ ustar (yalnızca test dosyası üretmek için)

/** Aynı içeriği eski sürümün yazdığı biçime çevirir: veritabanı girişinin adı ve manifest biçim adı/yolu. */
function toLegacyFormat(buf) {
  const es = readTar(buf);
  const db = es.find((e) => e.name === DB_ENTRY);
  const m = es.find((e) => e.name === 'manifest.json');
  if (!db || !m) throw new Error('yedek beklenen girişleri içermiyor');
  db.name = LEGACY.dbEntry;
  db.header = Buffer.from(db.header);
  db.header.fill(0, 0, 100);
  db.header.fill(0, 345, 500);
  db.header.write(LEGACY.dbEntry, 0, 100, 'latin1');
  const j = JSON.parse(m.data.toString('utf8'));
  if (j.format !== BACKUP_FORMAT) throw new Error(`beklenmeyen biçim: ${j.format}`);
  m.data = Buffer.from(JSON.stringify({ ...j, format: LEGACY.format, database: { ...j.database, path: LEGACY.dbEntry } }), 'utf8');
  return writeTar(es);
}

const BLOCK = 512;
const str = (h, off, len) => h.subarray(off, off + len).toString('latin1').replace(/\0.*$/s, '');

/** .kesfiyat (ustar) → girişler. Başlıklar olduğu gibi tutulur; yalnızca değiştirilen alanlar yeniden yazılır. */
export function readTar(buf) {
  const out = [];
  for (let pos = 0; pos + BLOCK <= buf.length; ) {
    const h = buf.subarray(pos, pos + BLOCK);
    if (h.every((x) => x === 0)) break;
    const prefix = str(h, 345, 155);
    const name = (prefix ? prefix + '/' : '') + str(h, 0, 100);
    const size = parseInt(str(h, 124, 12).trim(), 8);
    out.push({ name, header: Buffer.from(h), data: Buffer.from(buf.subarray(pos + BLOCK, pos + BLOCK + size)) });
    pos += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return out;
}

function sealHeader(h) {
  h.fill(0x20, 148, 156);
  let sum = 0;
  for (const x of h) sum += x;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'latin1');
}

export function writeTar(entries) {
  const parts = [];
  for (const e of entries) {
    const h = Buffer.from(e.header);
    h.write(e.data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'latin1');
    sealHeader(h);
    parts.push(h, e.data, Buffer.alloc((BLOCK - (e.data.length % BLOCK)) % BLOCK));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}

/** Geçersiz yedek çeşitleri: her biri geçerli bir yedekten TEK bir bozulmayla türetilir. */
export const INVALID_CASES = [
  {
    key: 'bozuk-dosya',
    label: 'Bozuk dosya (yedek değil)',
    title: 'Geçersiz yedek dosyası',
    make: () => Buffer.alloc(8192, 7),
  },
  {
    key: 'gecersiz-manifest',
    label: 'Geçersiz manifest (zorunlu alanlar yok)',
    title: 'Geçersiz yedek dosyası',
    detail: /Yedek bilgisi \(manifest\) geçersiz/,
    make: (base) => {
      const es = readTar(base);
      const m = es.find((e) => e.name === 'manifest.json');
      m.data = Buffer.from(JSON.stringify({ format: BACKUP_FORMAT, formatVersion: 1 }), 'utf8');
      return writeTar(es);
    },
  },
  {
    key: 'sha256-uyusmazligi',
    label: 'SHA-256 uyuşmazlığı (veritabanında 1 bayt değişti, boyut aynı)',
    title: 'Yedek dosyası bozuk',
    detail: /Doğrulama özeti tutmuyor/,
    make: (base) => {
      const es = readTar(base);
      const db = es.find((e) => e.name === DB_ENTRY);
      db.data[Math.floor(db.data.length / 2)] ^= 0xff;
      return writeTar(es);
    },
  },
  {
    key: 'yeni-surum',
    label: 'Desteklenmeyen sürüm: daha yeni biçim (formatVersion 99)',
    title: 'Yedek daha yeni bir sürümden',
    make: (base) => {
      const es = readTar(base);
      const m = es.find((e) => e.name === 'manifest.json');
      m.data = Buffer.from(JSON.stringify({ ...JSON.parse(m.data.toString('utf8')), formatVersion: 99 }), 'utf8');
      return writeTar(es);
    },
  },
  {
    key: 'eski-bilinmeyen-surum',
    label: 'Desteklenmeyen sürüm: bilinmeyen biçim sürümü (formatVersion 0)',
    title: 'Geçersiz yedek dosyası',
    detail: /desteklenmeyen biçim sürümü/,
    make: (base) => {
      const es = readTar(base);
      const m = es.find((e) => e.name === 'manifest.json');
      m.data = Buffer.from(JSON.stringify({ ...JSON.parse(m.data.toString('utf8')), formatVersion: 0 }), 'utf8');
      return writeTar(es);
    },
  },
  {
    key: 'gecersiz-arsiv-yapisi',
    label: 'Geçersiz arşiv yapısı (sembolik bağlantı girişi)',
    title: 'Geçersiz yedek dosyası',
    detail: /izin verilmeyen giriş türü/,
    make: (base) => {
      const es = readTar(base);
      const h = Buffer.from(es[0].header);
      h.fill(0, 0, 100);
      h.fill(0, 345, 500);
      h.write('photos/baglanti.jpg', 0, 100, 'latin1');
      h.write('2', 156, 1, 'latin1'); // typeflag 2 = sembolik bağlantı
      h.write(`../../${DB_ENTRY}`, 157, 100, 'latin1');
      es.splice(es.length - 1, 0, { name: 'photos/baglanti.jpg', header: h, data: Buffer.alloc(0) });
      return writeTar(es);
    },
  },
];

// ------------------------------------------------------------------ akışlar

export function backupFlows(h) {
  const { V, go, tap, fill, shot, step, settle, seed, button, newContext, resetFlow, FOLDERS, setPage, kitchen } = h;

  /** Yedekleme veri özeti satırları (aria-label) */
  const summaryRows = (page) =>
    page.evaluate(() =>
      [...new Set([...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')))].filter((l) =>
        /^(Müşteri|İş|Teklif|Tahsilat kaydı|Fotoğraf kaydı|Orijinali cihazda olan fotoğraf|Eksik orijinal fotoğraf): /.test(l),
      ),
    );
  const rowsAt = async (page) => {
    await go(page, '/settings/backup');
    await V(page.getByLabel(/^Müşteri: \d+$/)).last().waitFor();
    return summaryRows(page);
  };
  const sameRows = (a, b, what) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: veri özeti farklı · önce ${a.join(' | ')} · sonra ${b.join(' | ')}`);
  };

  /**
   * Karşılaştırma için ekran metinleri (tam sayfa yüklemesiyle; yığında gizli ekran yok). Ana sayfa, Finans (bekleyen, gecikmiş, onay bekleyen),
   * iş (teklif, tahsilat, plan), tahsilat geçmişi ve fotoğraf (ölçüler) ekranları.
   */
  const FINGERPRINT_ROUTES = ['/', '/finance', '/job/j41', '/job/j35', '/payments', '/photo/p1'];
  const fingerprint = async (page) => {
    const out = {};
    for (const r of FINGERPRINT_ROUTES) {
      await go(page, r);
      await settle(page, 700);
      out[r] = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim());
    }
    return out;
  };
  const sameFingerprint = (a, b, what) => {
    for (const r of Object.keys(a)) if (a[r] !== b[r]) throw new Error(`${what}: ${r} ekranı farklı`);
  };
  const mustContain = (fp, route, needles) => {
    for (const n of needles) if (!fp[route].replace(/\s/g, '').includes(n.replace(/\s/g, ''))) throw new Error(`${route}: "${n}" görünmüyor · ekran: ${fp[route].slice(0, 900)}`);
  };

  /** Web fotoğraf deposundaki (localStorage) dosyaların SHA-256 özetleri */
  const photoHashes = async (page) => {
    const entries = await page.evaluate((k) => {
      const o = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(k)) o[key.slice(k.length)] = localStorage.getItem(key);
      }
      return o;
    }, PHOTO_KEY);
    return Object.fromEntries(
      Object.entries(entries)
        .filter(([, v]) => v)
        .map(([p, v]) => [p, sha(Buffer.from(v.slice(v.indexOf(',') + 1), 'base64'))])
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  };

  const putPhotoFiles = (page) => putSamplePhotoFiles(page, kitchen);

  const chooseFile = async (page, file) => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 20000 }), button(page, 'Yedekten geri yükle').click()]);
    await fc.setFiles(file);
  };
  const exportBackup = async (page, dlDir, nameRe = /^Kesfiyat-2026-12-16-1\d{3}\.kesfiyat$/) => {
    await tap(page, 'Dışa aktar / kaydet', 900);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), button(page, 'Anladım, dışa aktar').click()]);
    if (!nameRe.test(dl.suggestedFilename())) throw new Error('beklenmeyen dosya adı: ' + dl.suggestedFilename());
    const file = path.join(dlDir, dl.suggestedFilename());
    await dl.saveAs(file);
    await V(page.getByText('Yedeği güvenli bir yere kaydettiniz mi?', { exact: true })).last().waitFor();
    return file;
  };
  /** Temiz bağlamda (ayrı depolama = ayrı "telefon") geri yükler; eksiksiz yedek beklenir. */
  const restoreComplete = async (page, file, shots) => {
    await go(page, '/settings/backup');
    await V(page.getByLabel('Müşteri: 0')).last().waitFor();
    await chooseFile(page, file);
    await V(page.getByText('Yedek dosyası doğrulandı', { exact: true })).last().waitFor({ timeout: 60000 });
    if (await V(page.getByText(/^Bu yedek eksik: /)).count()) throw new Error('Eksiksiz yedek önizlemesinde eksik uyarısı');
    await shots?.preview?.();
    await tap(page, 'Devam et', 900);
    if (await button(page, 'Değiştir ve geri yükle').isEnabled()) throw new Error('Açık onay olmadan düğme etkin');
    await shots?.confirm?.();
    await V(page.getByRole('checkbox', { name: 'Mevcut verilerin değiştirileceğini anladım' })).last().click();
    await settle(page);
    await shots?.checked?.();
    await tap(page, 'Değiştir ve geri yükle', 300);
    await V(page.getByText('Geri yükleme tamamlandı', { exact: true })).last().waitFor({ timeout: 60000 });
    await shots?.done?.();
  };

  /** A. Eksiksiz yedek: gerçek fotoğraf dosyaları → yedek → dışa aktar → ayrı temiz bağlamda geri yükle → karşılaştır. */
  async function completeFlow(browser, scheme, { width = 390, height = 844, folder = path.join(FOLDERS.backup, scheme), tag = scheme } = {}) {
    resetFlow();
    const T = `[A eksiksiz ${tag}]`;
    const F = folder;
    const { ctx, page } = await newContext(browser, { width, height, scheme });
    const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kesfiyat-review-'));
    const cdp = await ctx.newCDPSession(page);
    const throttle = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
    let file = null;
    let source = null;
    let srcRows = null;
    let srcHashes = null;
    try {
      await step(`${T} örnek veri + gerçek fotoğraf dosyaları`, 'gerçek UI + test fotoğrafı (kitchen.jpg, CC0)', async () => {
        await go(page, '/');
        await seed(page);
        await putPhotoFiles(page);
        await go(page, '/');
        await tap(page, 'Ayarlar', 900);
        await V(page.getByText('Görünüm', { exact: true })).last().waitFor();
        await shot(page, F, '01', 'ayarlar', 'Ayarlar – firma, görünüm, yedekleme, Hakkında');
        await tap(page, 'Yedekleme ve geri yükleme', 1200);
        await V(page.getByLabel('Eksik orijinal fotoğraf: 0')).last().waitFor();
        await V(page.getByLabel('Orijinali cihazda olan fotoğraf: 2')).last().waitFor();
        await shot(page, F, '02', 'yedek-ana', 'Yedekleme – son yedek yok, veri özeti (2 fotoğraf kaydı, 2 orijinal dosya)');
        srcHashes = await photoHashes(page);
        const want = sha(fs.readFileSync(kitchen));
        if (Object.keys(srcHashes).length !== 2 || Object.values(srcHashes).some((x) => x !== want)) throw new Error('test fotoğrafları yazılamadı');
      });
      await step(`${T} yedek oluşturuluyor → eksiksiz ve doğrulandı`, 'gerçek UI + CPU yavaşlatma (gerçek ilerleme)', async () => {
        await throttle(25);
        await button(page, 'Yedek oluştur').click();
        await page.getByTestId('backup-progress').last().waitFor({ timeout: 15000 });
        await shot(page, F, '03', 'yedek-olusturuluyor', 'Yedek oluşturuluyor – aşama metni, gerçek bayt ilerlemesi, İptal et (CPU x25 yavaşlatılmış)');
        await throttle(1);
        await V(page.getByText('Yedek oluşturuldu ve doğrulandı', { exact: true })).last().waitFor({ timeout: 60000 });
        if (await V(page.getByText('Yedek eksik dosyalarla oluşturuldu.', { exact: true })).count()) throw new Error('eksiksiz yedek eksik gösterildi');
        await shot(page, F, '04', 'yedek-basarili', 'Yedek oluşturuldu ve doğrulandı (2 orijinal fotoğraf dahil) – henüz dışa kaydedilmedi');
      });
      await step(`${T} gizlilik uyarısı → dışa aktar → kaydettiniz mi`, 'gerçek UI (web: indirme)', async () => {
        await tap(page, 'Dışa aktar / kaydet', 900);
        await shot(page, F, '05', 'gizlilik-uyarisi', 'Dışa aktarmadan önce: yedek şifreli değil, SHA-256 koruma değildir');
        await tap(page, 'Vazgeç', 600);
        file = await exportBackup(page, dlDir);
        await shot(page, F, '06', 'kaydettiniz-mi', 'Paylaşım sonrası açık onay (pencere açılması kaydedildi sayılmaz)');
        await tap(page, 'Evet, kaydettim', 900);
        await shot(page, F, '07', 'disa-kaydedildi', 'Dışa kaydedildi (kullanıcı onayıyla)');
        await tap(page, 'Bitti', 900);
        await shot(page, F, '08', 'son-yedek-durumu', 'Son başarılı yedek tarihi ve durum');
        srcRows = await summaryRows(page);
        source = await fingerprint(page);
        mustContain(source, '/job/j41', ['93.320,40', '27.996,12', '30.000,00', '63.320,40']);
        mustContain(source, '/', ['158.750,40', '4.250,00']);
        mustContain(source, '/finance', ['158.750,40', '4.250,00', '38.400,00']);
        mustContain(source, '/photo/p1', ['420 cm', '90 cm', '360 cm', '72 cm']);
      });
      await step(`${T} ayrı temiz bağlamda geri yükle → veri, fotoğraf ve dosya bütünlüğü`, 'gerçek UI + web yedek simülasyonu (ayrı tarayıcı bağlamı = ayrı depolama)', async () => {
        if (!file) throw new Error('yedek dosyası yok');
        const other = await newContext(browser, { width, height, scheme });
        const p2 = other.page;
        try {
          await restoreComplete(p2, file, {
            preview: () => shot(p2, F, '09', 'geri-yukleme-onizleme', 'Temiz cihaz: önizleme – yedek doğrulandı, tarih, firma, sayılar'),
            confirm: () => shot(p2, F, '10', 'geri-yukleme-onay', 'Açık onay – işaretlenmeden düğme pasif'),
            checked: () => shot(p2, F, '11', 'geri-yukleme-onay-isaretli', 'Açık onay işaretlendi'),
            done: () => shot(p2, F, '12', 'geri-yukleme-basarili', 'Geri yükleme tamamlandı – güvenlik yedeği adı'),
          });
          await tap(p2, 'Ana sayfaya git', 1500);
          await shot(p2, F, '13', 'ana-sayfa-geri-yukleme-sonrasi', 'Geri yükleme sonrası ana sayfa (yeni bağlantıdan okundu)');
          sameRows(srcRows, await rowsAt(p2), 'geri yüklenen');
          sameFingerprint(source, await fingerprint(p2), 'geri yüklenen');
          const got = await photoHashes(p2);
          if (JSON.stringify(got) !== JSON.stringify(srcHashes)) throw new Error(`fotoğraf dosyaları farklı: ${JSON.stringify(got)}`);
          await go(p2, '/job/j41/photos');
          await p2.waitForFunction(() => [...document.images].some((i) => i.complete && i.naturalWidth > 100), null, { timeout: 20000 });
          await shot(p2, F, '14', 'geri-yuklenen-fotograf', 'Geri yüklenen cihaz – fotoğraf dosyası geldi (SHA-256 kaynakla aynı)');
        } finally {
          await other.ctx.close();
          setPage(page);
        }
      });
    } finally {
      await throttle(1).catch(() => undefined);
      fs.rmSync(dlDir, { recursive: true, force: true });
      await ctx.close();
    }
  }

  /** B. Eksik orijinalli yedek: amber, sayı, ikinci onay, Vazgeç → veri değişmez, onay → eksik bilgisi korunur. */
  async function partialFlow(browser, scheme) {
    resetFlow();
    const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme });
    const F = path.join(FOLDERS.critical, `kismi-yedek-${scheme}`);
    const T = `[B eksik ${scheme}]`;
    const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kesfiyat-partial-'));
    let file = '';
    let backupRows = null;
    let changedRows = null;
    try {
      await step(`${T} örnek veri (2 fotoğraf kaydı, orijinal dosyaları bilerek yok)`, 'gerçek UI', async () => {
        await go(page, '/');
        await seed(page);
        await go(page, '/settings/backup');
        await V(page.getByLabel('Eksik orijinal fotoğraf: 2')).last().waitFor();
        await shot(page, F, '01', 'veri-ozeti-eksik-orijinal', 'Veri özeti – fotoğraf kaydı / orijinali cihazda olan / eksik ayrı');
        backupRows = await summaryRows(page);
      });
      await step(`${T} eksik yedek: amber uyarı ve sayı, yeşil başarı yok`, 'gerçek UI + web yedek simülasyonu', async () => {
        await tap(page, 'Yedek oluştur', 300);
        await V(page.getByText('Yedek eksik dosyalarla oluşturuldu.', { exact: true })).last().waitFor({ timeout: 60000 });
        await V(page.getByText(/2 fotoğrafın orijinal dosyası yedekte yok\./)).last().waitFor();
        if (await V(page.getByText('Yedek oluşturuldu ve doğrulandı', { exact: true })).count()) throw new Error('Eksik yedekte yeşil tam başarı görünüyor');
        await shot(page, F, '02', 'kismi-yedek-sonucu', 'Yedek eksik dosyalarla oluşturuldu (amber, 2 fotoğraf)');
        file = await exportBackup(page, dlDir);
        await tap(page, 'Evet, kaydettim', 900);
        await tap(page, 'Bitti', 900);
        await V(page.getByText('Son yedek eksik dosyalarla oluşturuldu.', { exact: true })).last().waitFor();
        await shot(page, F, '03', 'son-yedek-eksik-dosyali', 'Yedek ana ekranı – son yedek eksik dosyalı olarak gösterilir');
      });
      await step(`${T} yedekten sonra veri değişikliği (yeni müşteri)`, 'gerçek UI', async () => {
        await go(page, '/');
        await tap(page, 'Müşteri ekle');
        await fill(page, 'Ad soyad veya firma adı · zorunlu', 'Test Müşterisi (yedekten sonra)');
        await tap(page, 'Kaydet', 1200);
        await page.waitForURL(/\/customer\//);
        changedRows = await rowsAt(page);
        if (JSON.stringify(changedRows) === JSON.stringify(backupRows)) throw new Error('veri değişikliği özete yansımadı');
      });
      await step(`${T} önizleme → ikinci onay zorunlu → Vazgeç: mevcut veri değişmedi`, 'gerçek UI + web yedek simülasyonu', async () => {
        await chooseFile(page, file);
        await V(page.getByText('Bu yedek eksik: 2 fotoğrafın orijinal dosyası yedekte yok.', { exact: true })).last().waitFor({ timeout: 60000 });
        if (await V(page.getByText('Yedek dosyası doğrulandı', { exact: true })).count()) throw new Error('Eksik yedek önizlemesinde yeşil doğrulandı');
        await shot(page, F, '04', 'onizleme-eksik-uyari', 'Önizleme – belirgin eksik fotoğraf uyarısı (2)');
        await tap(page, 'Devam et', 900);
        await V(page.getByRole('checkbox', { name: 'Mevcut verilerin değiştirileceğini anladım' })).last().click();
        await settle(page);
        if (await button(page, 'Değiştir ve geri yükle').isEnabled()) throw new Error('İkinci (eksik fotoğraf) onayı olmadan düğme etkin');
        await shot(page, F, '05', 'onay-eksik-fotograf', 'Son onay – eksik fotoğraf tekrar açıklanır, ikinci onay zorunlu');
        await tap(page, 'Vazgeç', 900);
        await V(page.getByText('Bu telefondaki veriler', { exact: true })).last().waitFor();
        sameRows(changedRows, await rowsAt(page), 'Vazgeç sonrası');
        await shot(page, F, '06', 'vazgec-veri-degismedi', 'Vazgeç sonrası – mevcut veri (yedekten sonra eklenen müşteri dahil) değişmedi');
      });
      await step(`${T} iki onayla geri yükle → eksik sayısı sonuçta ve veride korunur`, 'gerçek UI + web yedek simülasyonu', async () => {
        await chooseFile(page, file);
        await V(page.getByText(/^Bu yedek eksik: /)).last().waitFor({ timeout: 60000 });
        await tap(page, 'Devam et', 900);
        await V(page.getByRole('checkbox', { name: 'Mevcut verilerin değiştirileceğini anladım' })).last().click();
        await V(page.getByRole('checkbox', { name: 'Yedekte 2 fotoğrafın eksik olduğunu anladım' })).last().click();
        await settle(page);
        await tap(page, 'Değiştir ve geri yükle', 300);
        await V(page.getByText('Geri yüklendi — 2 fotoğraf eksik', { exact: true })).last().waitFor({ timeout: 60000 });
        if (await V(page.getByText('Geri yükleme tamamlandı', { exact: true })).count()) throw new Error('Eksik geri yükleme tam başarı gibi gösterildi');
        await shot(page, F, '07', 'kismi-geri-yukleme-sonucu', 'Geri yükleme sonucu – eksik fotoğraf sayısı');
        sameRows(backupRows, await rowsAt(page), 'eksik geri yükleme sonrası (yedekteki veri, eksik orijinal: 2)');
        await shot(page, F, '08', 'geri-yukleme-sonrasi-ozet', 'Geri yükleme sonrası veri özeti – eksik orijinal fotoğraf bilgisi korunur');
      });
    } finally {
      fs.rmSync(dlDir, { recursive: true, force: true });
      await ctx.close();
    }
  }

  /** C. Geçersiz yedekler: her çeşit bağımsız adım; her birinde açık hata ve mevcut verinin değişmediği doğrulanır. */
  async function invalidFlow(browser, scheme) {
    resetFlow();
    const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme });
    const F = path.join(FOLDERS.critical, `gecersiz-yedek-${scheme}`);
    const T = `[C geçersiz ${scheme}]`;
    const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kesfiyat-invalid-'));
    let base = null;
    let rows = null;
    let fp = null;
    try {
      await step(`${T} mevcut veri + geçerli temel yedek`, 'gerçek UI + web yedek simülasyonu', async () => {
        await go(page, '/');
        await seed(page);
        await go(page, '/settings/backup');
        await tap(page, 'Yedek oluştur', 300);
        await V(page.getByText('Yedek eksik dosyalarla oluşturuldu.', { exact: true })).last().waitFor({ timeout: 60000 });
        base = fs.readFileSync(await exportBackup(page, dlDir));
        await tap(page, 'Evet, kaydettim', 900);
        rows = await rowsAt(page);
        fp = await fingerprint(page);
      });
      for (const [i, c] of INVALID_CASES.entries()) {
        await step(
          `${T} ${c.label}`,
          'gerçek UI (web: dosya seçici) + Node ile türetilmiş dosya',
          async () => {
            if (c.key !== 'bozuk-dosya' && !base) throw new Error('temel yedek yok (ilk adım başarısız)');
            if (!rows) throw new Error('karşılaştırma için mevcut veri özeti yok');
            const bad = path.join(dlDir, `${c.key}.kesfiyat`);
            fs.writeFileSync(bad, c.make(base));
            await go(page, '/settings/backup');
            await chooseFile(page, bad);
            await V(page.getByText(c.title, { exact: true })).last().waitFor({ timeout: 30000 });
            if (c.detail) await V(page.getByText(c.detail)).last().waitFor({ timeout: 5000 });
            await V(page.getByText('Mevcut verileriniz değişmedi.', { exact: true })).last().waitFor({ timeout: 5000 });
            if (await V(page.getByRole('button', { name: 'Devam et', exact: true })).count()) throw new Error('geçersiz yedek önizlemeye geçti');
            await shot(page, F, String(i + 1).padStart(2, '0'), c.key, `${c.label} – "${c.title}", mevcut veriler değişmedi`);
            sameRows(rows, await rowsAt(page), c.label);
            sameFingerprint(fp, await fingerprint(page), c.label);
          },
          { indep: true },
        );
      }
    } finally {
      fs.rmSync(dlDir, { recursive: true, force: true });
      await ctx.close();
    }
  }

  /** D. Eski sürümün biçimindeki yedek (biçim adı, veritabanı girişi, ad ve uzantı eski) ve yeni yedek: ikisi de ayrı temiz bağlamda geri yüklenir. */
  async function legacyFlow(browser, scheme) {
    resetFlow();
    const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme });
    const F = path.join(FOLDERS.critical, `eski-yedek-adi-${scheme}`);
    const T = `[D dosya adı ${scheme}]`;
    const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kesfiyat-legacy-'));
    const files = {};
    let rows = null;
    try {
      await step(`${T} eksiksiz yedek → Kesfiyat-*.kesfiyat ve aynı içerikten eski biçimli kopya`, 'gerçek UI + web yedek simülasyonu', async () => {
        await go(page, '/');
        await seed(page);
        await putPhotoFiles(page);
        await go(page, '/settings/backup');
        await tap(page, 'Yedek oluştur', 300);
        await V(page.getByText('Yedek oluşturuldu ve doğrulandı', { exact: true })).last().waitFor({ timeout: 60000 });
        files.yeni = await exportBackup(page, dlDir);
        await tap(page, 'Evet, kaydettim', 900);
        files.eski = path.join(dlDir, LEGACY.fileName);
        fs.writeFileSync(files.eski, toLegacyFormat(fs.readFileSync(files.yeni)));
        rows = await rowsAt(page);
      });
      for (const [k, label] of [
        ['eski', `eski biçim ${LEGACY.fileName}`],
        ['yeni', 'yeni biçim Kesfiyat-2026-12-16-….kesfiyat'],
      ]) {
        await step(
          `${T} ${label} → temiz cihazda geri yükleme`,
          'gerçek UI + web yedek simülasyonu (ayrı tarayıcı bağlamı)',
          async () => {
            if (!files[k]) throw new Error('yedek dosyası yok (ilk adım başarısız)');
            const other = await newContext(browser, { width: 390, height: 844, scheme });
            try {
              await restoreComplete(other.page, files[k], {
                done: async () => {
                  await V(other.page.getByText(/Kesfiyat-guvenlik-\d{4}-\d{2}-\d{2}-\d{4}\.kesfiyat/)).last().waitFor({ timeout: 5000 });
                  await shot(other.page, F, k === 'eski' ? '01' : '02', `geri-yukleme-${k}-ad`, `${label} – geri yükleme tamamlandı; güvenlik yedeği yeni adla (Kesfiyat-guvenlik-…)`);
                },
              });
              sameRows(rows, await rowsAt(other.page), label);
            } finally {
              await other.ctx.close();
              setPage(page);
            }
          },
          { indep: true },
        );
      }
    } finally {
      fs.rmSync(dlDir, { recursive: true, force: true });
      await ctx.close();
    }
  }

  return { completeFlow, partialFlow, invalidFlow, legacyFlow };
}
