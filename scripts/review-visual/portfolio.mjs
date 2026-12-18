// README / portfolyo ekranları: gerçek uygulama (Expo Web + React Native Web), kurgusal örnek veri, gerçek test
// fotoğrafı (kitchen.jpg, CC0). Tarayıcıya CSS veya içerik enjekte edilmez; tüm tutarlar uygulamanın hesabıdır.
// Geliştirici menüsü yalnızca örnek veriyi yüklemek için açılır ve ekran görüntüsüne girmez; her ekran tam sayfa
// yüklemesiyle açılır (toast, yığın artığı yok).
//
// Tek hikâye — Yıldız Ahşap & Mobilya · Zeynep Arslan · İŞ-2026-043 "Mutfak tezgâhı değişimi":
//   fotoğraf p3 üzerinde manuel 420 cm ölçü → TKL-2026-0042 (ölçüden 4,20 m × 3.500,00 = 14.700,00 + söküm 4.500,00)
//   → gönderildi → müşteri onayladı → %30 kapora 6.912,00 tahsil → iş ödeme özeti: kalan 16.128,00
// Akış sırasında her ekranın aynı müşteri ve işe ait olduğu ve tutarlar OTOMATİK doğrulanır.
import path from 'node:path';

import { putSamplePhotoFiles } from './backup.mjs';

const STORY = { customer: 'Zeynep Arslan', jobNo: 'İŞ-2026-043', jobTitle: 'Mutfak tezgâhı değişimi', quoteNo: 'TKL-2026-0042' };
const AMOUNTS = { line: '14.700,00', subtotal: '19.200,00', vat: '3.840,00', total: '23.040,00', deposit: '6.912,00', remaining: '16.128,00' };

export function portfolioFlows(h) {
  const { V, go, tap, fill, shot, step, settle, seed, addMeasure, newContext, resetFlow, kitchen } = h;

  const hideHint = async (page) => {
    const hint = V(page.getByRole('button', { name: 'İpucunu kapat', exact: true })).last();
    if (await hint.count()) await hint.click();
    await settle(page, 400);
  };
  const imageLoaded = (page) => page.waitForFunction(() => [...document.images].some((i) => i.complete && i.naturalWidth > 100), null, { timeout: 20000 });
  const text = (page) => page.evaluate(() => document.body.innerText);
  /** Ekran metninde tüm ifadeler görünene kadar bekler; görünmezse eksikleri bildirir */
  const mustShow = async (page, where, needles) => {
    let t = '';
    for (let i = 0; i < 30; i++) {
      t = await text(page);
      if (needles.every((n) => t.includes(n))) return t;
      await page.waitForTimeout(250);
    }
    throw new Error(`${where}: görünmeyen → ${needles.filter((n) => !t.includes(n)).join(' | ')}`);
  };
  /** Ölçü katmanı (kök Svg) kapsayıcısını tam kaplamalı ve çizgiler fotoğrafın içinde olmalı — CSS müdahalesi yok */
  const overlayCheck = async (page, where) => {
    const r = await page.evaluate(() => {
      const svg = document.querySelector('[data-testid="measure-overlay"]');
      if (!svg) return { error: 'ölçü katmanı yok' };
      const s = svg.getBoundingClientRect();
      const p = svg.parentElement.getBoundingClientRect();
      const img = [...document.images].find((i) => i.naturalWidth > 100).getBoundingClientRect();
      const lines = [...svg.querySelectorAll('line')].map((l) => l.getBoundingClientRect()).filter((b) => b.width + b.height > 4);
      return { s: [s.width, s.height], p: [p.width, p.height], img: [img.left, img.top, img.right, img.bottom], lines: lines.map((b) => [b.left, b.top, b.right, b.bottom]) };
    });
    if (r.error) throw new Error(`${where}: ${r.error}`);
    if (Math.abs(r.s[0] - r.p[0]) > 1 || Math.abs(r.s[1] - r.p[1]) > 1) throw new Error(`${where}: katman ${r.s.join('×')} ≠ kapsayıcı ${r.p.join('×')}`);
    if (r.lines.length < 2) throw new Error(`${where}: görünür ölçü çizgisi ${r.lines.length}`);
    const [l, t, rt, b] = r.img;
    for (const [x1, y1, x2, y2] of r.lines) if (x1 < l - 2 || y1 < t - 2 || x2 > rt + 2 || y2 > b + 2) throw new Error(`${where}: çizgi fotoğraf dışında`);
    return r;
  };

  async function portfolioFlow(browser, scheme) {
    resetFlow();
    const F = path.join('portfolio', scheme);
    const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme });
    const S = (id, name, label) => shot(page, F, id, name, label);
    // Bu akıştaki tüm onay pencereleri (web: window.confirm) kabul edilir; tek kalıcı işleyici, birikme yok
    page.on('dialog', (d) => void d.accept().catch(() => undefined));
    const openQuote = async () => {
      await go(page, '/job/j43');
      await V(page.getByRole('button', { name: /^Teklif .*Detayı aç$/ })).first().click();
      await V(page.getByText('Kalemler', { exact: true })).last().waitFor();
    };
    try {
      await step(`[portfolyo ${scheme}] örnek veri + test fotoğrafı`, 'gerçek UI', async () => {
        await go(page, '/');
        await seed(page);
        await putSamplePhotoFiles(page, kitchen);
        // İpucu bir kez gösterilir: görüntüden önce kapatılır
        await go(page, '/photo/p3');
        await hideHint(page);
      });
      await step(`[portfolyo ${scheme}] düzenli ölçü seti (çakışan etiket yok)`, 'gerçek UI (editörde çizim)', async () => {
        // Örnek verideki 90 cm çizgisi 420 cm çizgisinin ucuyla çakışıyor: kaldırılır (arşiv), yerine tezgâh ile üst
        // dolaplar arasındaki yükseklik editörde gerçek çizimle eklenir.
        await imageLoaded(page);
        await tap(page, 'Liste', 700);
        await V(page.getByRole('button', { name: 'Tezgah yüksekliği sil', exact: true })).last().click();
        await settle(page, 700);
        const close = V(page.getByRole('button', { name: 'Kapat', exact: true })).last();
        if (await close.count()) await close.click();
        await settle(page, 500);
        await addMeasure(page, '60', 'cm', 'Tezgâh arası yükseklik', [0.8, 0.505, 0.8, 0.64]);
        await tap(page, 'Ölçüyü ekle', 900);
        await V(page.getByText('Kaydedildi', { exact: true })).last().waitFor({ timeout: 15000 });
      });
      await step(`[portfolyo ${scheme}] ölçü editörü (katman boyutu ve çizgiler doğrulanır)`, 'gerçek UI', async () => {
        await go(page, '/photo/p3');
        await imageLoaded(page);
        await hideHint(page);
        await settle(page, 600);
        await overlayCheck(page, 'editör 390×844');
        // 420 cm ölçüsü seçili: uç tutamaçları ve alt panel (değer, Teklife ekle) görünür
        // m6: (102, 563) → (1178, 563), 1280 × 853 fotoğraf pikseli; etiketten uzak bir noktasına dokunulur
        const box = await page.evaluate(() => {
          const img = [...document.images].find((i) => i.naturalWidth > 100);
          const r = img.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        });
        await page.mouse.click(box.x + (300 / 1280) * box.w, box.y + (563 / 853) * box.h);
        await V(page.getByRole('button', { name: 'Teklife ekle' })).last().waitFor();
        await settle(page, 800);
        await mustShow(page, 'editör', ['420 cm', '60 cm']);
        await S('02', 'measurement-editor', 'Fotoğraf üzerinde manuel ölçü (420 cm / 60 cm)');
      });
      await step(`[portfolyo ${scheme}] ölçüden teklif kalemi (m², kaydedilmez)`, 'gerçek UI', async () => {
        await tap(page, 'Liste', 700);
        await V(page.getByRole('button', { name: 'Mutfak tezgâhı teklife ekle', exact: true })).last().click();
        await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
        await V(page.getByRole('radio', { name: 'm²', exact: true })).last().click();
        await V(page.getByRole('radio', { name: /^Tezgâh arası yükseklik · 60 cm/ })).last().click();
        await fill(page, 'Kalem adı', 'Tezgâh arası cam panel');
        await fill(page, 'Birim fiyat', '1800');
        await page.evaluate(() => { const el = document.activeElement; if (el instanceof HTMLElement) el.blur(); });
        await page.evaluate(() => document.querySelectorAll('body *').forEach((el) => { if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = 0; }));
        await settle(page, 600);
        await mustShow(page, 'ölçüden teklif', [STORY.jobNo, '420 cm', '2,52 m²', '4.536,00']);
        await S('03', 'measurement-to-quote', 'Ölçüden teklif kalemi: 4,20 m × 0,60 m = 2,52 m²');
        // Bu kalem bilerek EKLENMEZ (sonraki adım tam sayfa yüklemesiyle çıkar): hikâyedeki teklif 2 kalemli kalır
      });
      await step(`[portfolyo ${scheme}] teklif önizleme, gönderildi, müşteri onayladı`, 'gerçek UI + web onay bağdaştırıcısı (window.confirm; native: Alert)', async () => {
        await openQuote();
        await mustShow(page, 'taslak teklif', [STORY.quoteNo, STORY.customer, STORY.jobNo, AMOUNTS.line, AMOUNTS.subtotal, AMOUNTS.vat, '23.040']);
        await tap(page, 'Önizle ve PDF paylaş', 1500);
        await mustShow(page, 'önizleme', [STORY.quoteNo, STORY.customer, AMOUNTS.total, AMOUNTS.deposit]);
        await S('05', 'quote-preview', 'Müşterinin göreceği belge (önizleme)');
        await openQuote();
        await tap(page, 'Gönderildi olarak işaretle', 300);
        await V(page.getByText('Teklif gönderildi olarak işaretlendi', { exact: true })).last().waitFor({ timeout: 10000 });
        await settle(page, 800);
        await tap(page, 'Müşteri onayladı', 300);
        await V(page.getByText('Teklif onaylandı', { exact: true })).last().waitFor({ timeout: 10000 });
      });
      await step(`[portfolyo ${scheme}] iş aşaması: onaya gönderildi → müşteri onayladı`, 'gerçek UI (iş durumu teklif durumundan ayrı tutulur)', async () => {
        for (const label of ['Onaya gönderildi', 'Müşteri onayladı']) {
          await go(page, '/job/j43');
            await tap(page, label, 900);
        }
        await go(page, '/job/j43');
        await mustShow(page, 'iş aşaması', ['Onaylandı · 4/7']);
      });
      await step(`[portfolyo ${scheme}] onaylı teklif`, 'gerçek UI', async () => {
        await openQuote();
        await settle(page, 800);
        // Genel toplam satırı alttaki eylem düğmesinin üstüne gelecek kadar kaydırılır (yalnızca kaydırma)
        await page.evaluate(() => {
          const row = [...document.querySelectorAll('div')].find((d) => d.childElementCount === 0 && d.textContent === 'Genel toplam' && d.getClientRects().length > 0 && d.getBoundingClientRect().height > 0);
          const btn = [...document.querySelectorAll('[role="button"]')].find((b) => /Önizle ve PDF paylaş/.test(b.textContent) && b.getBoundingClientRect().height > 0);
          if (!row || !btn) return;
          let sc = row.parentElement;
          while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
          const delta = row.getBoundingClientRect().bottom + 16 - btn.getBoundingClientRect().top;
          if (sc && delta > 0) sc.scrollTop += delta;
        });
        await settle(page, 500);
        await mustShow(page, 'onaylı teklif', [STORY.quoteNo, STORY.customer, STORY.jobNo, 'Onaylandı', AMOUNTS.line, AMOUNTS.subtotal, AMOUNTS.vat, '23.040']);
        const genel = await page.evaluate(() => {
          const row = [...document.querySelectorAll('div')].find((d) => d.childElementCount === 0 && d.textContent === 'Genel toplam' && d.getClientRects().length > 0 && d.getBoundingClientRect().height > 0);
          const r = row?.getBoundingClientRect();
          return r ? r.bottom <= window.innerHeight - 60 && r.top >= 0 && r.height > 0 : false;
        });
        if (!genel) throw new Error('onaylı teklif: Genel toplam ekranda görünmüyor');
        await S('04', 'quote-details', 'Onaylı teklif: ölçüden gelen kalem 4,20 m × 3.500,00 ₺');
      });
      await step(`[portfolyo ${scheme}] kapora tahsilatı`, 'gerçek UI', async () => {
        await go(page, '/payment/new?jobId=j43');
        await V(page.getByLabel('Tutar', { exact: true })).last().waitFor();
        await V(page.getByRole('radio', { name: 'Kapora', exact: true })).last().click();
        await fill(page, 'Tutar', '6.912,00');
        await page.evaluate(() => { const el = document.activeElement; if (el instanceof HTMLElement) el.blur(); });
        await settle(page, 600);
        await mustShow(page, 'tahsilat formu', [STORY.customer, STORY.jobTitle, AMOUNTS.total, AMOUNTS.deposit]);
        await S('07', 'payment', 'Kapora tahsilatı (talep edilen %30)');
        await tap(page, 'Tahsilatı kaydet', 300);
        await V(page.getByText(/Tahsilat kaydedildi/)).last().waitFor({ timeout: 10000 });
      });
      await step(`[portfolyo ${scheme}] iş ödeme özeti`, 'gerçek UI', async () => {
        await go(page, '/job/j43');
        await V(page.getByText(STORY.jobTitle)).first().waitFor();
        await settle(page, 600);
        // talep edilen kapora ≠ tahsilat: ikisi ayrı satırlarda; kalan = genel toplam − alınan
        const t = await mustShow(page, 'iş ödeme özeti', [STORY.customer, STORY.jobNo, 'Talep edilen kapora', 'Alınan', AMOUNTS.total, AMOUNTS.deposit, '16.128']);
        if (t.includes('Ayşe Kaya') || t.includes('İŞ-2026-041')) throw new Error('iş ekranında başka iş/müşteri');
        await S('06', 'job-details', 'Aynı işin ödeme özeti');
      });
      await step(`[portfolyo ${scheme}] finans`, 'gerçek UI', async () => {
        await go(page, '/finance');
        await V(page.getByText('Onay bekleyen teklifler')).first().waitFor();
        await S('08', 'finance', 'Finans özeti');
      });
      await step(`[portfolyo ${scheme}] ana sayfa`, 'gerçek UI', async () => {
        await go(page, '/');
        await V(page.getByText('Bekleyen tahsilat')).first().waitFor();
        await S('01', 'dashboard', 'Ana sayfa');
      });
      await step(`[portfolyo ${scheme}] montaj planı`, 'gerçek UI', async () => {
        await go(page, '/job/j43/plan?kind=montaj');
        await mustShow(page, 'montaj planı', [STORY.jobTitle]);
        await settle(page, 600);
        await S('09', 'installation-plan', 'Montaj planı');
      });
      await step(`[portfolyo ${scheme}] müşteri`, 'gerçek UI', async () => {
        await go(page, '/customer/c8');
        await mustShow(page, 'müşteri', [STORY.customer, STORY.jobTitle]);
        await S('10', 'customer', 'Müşteri detayı');
      });
      await step(`[portfolyo ${scheme}] yedekleme`, 'gerçek UI (web yedek simülasyonu)', async () => {
        await go(page, '/settings/backup');
        await V(page.getByLabel('Eksik orijinal fotoğraf: 0')).last().waitFor();
        await mustShow(page, 'yedekleme', ['.kesfiyat']);
        await S('11', 'backup', 'Yedekleme ve geri yükleme');
      });
      await step(`[portfolyo ${scheme}] ölçü katmanı: küçük ve yatay ekran`, 'gerçek UI (CSS müdahalesi yok)', async () => {
        for (const [w, hh] of [[320, 568], [844, 390]]) {
          await page.setViewportSize({ width: w, height: hh });
          await go(page, '/photo/p3');
          await imageLoaded(page);
          await settle(page, 600);
          await overlayCheck(page, `editör ${w}×${hh}`);
        }
        await page.setViewportSize({ width: 390, height: 844 });
      });
    } finally {
      await ctx.close();
    }
  }

  return { portfolioFlow };
}
