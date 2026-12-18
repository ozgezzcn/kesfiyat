// Uçtan uca kullanıcı senaryosu (36 adım), kısmi yedek akışı ve ekran boyutları. run.mjs yardımcılarını parametre alır
// (döngüsel içe aktarma yok). Örnek veriler KURGUSALDIR; gerçek kullanıcı verisi kullanılmaz.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function scenarioFlows(h) {
  const { V, go, tap, fill, shot, step, settle, seed, addMeasure, button, newContext, resetFlow, makeFixture, FOLDERS, setPage } = h;

  /** Görünür bir öğenin metni (boşluklar atılarak) aranan tutarı içeriyor mu — tutarlar ayrı span'larda olabilir. */
  const visibleHas = (page, needle) =>
    page.evaluate((n) => {
      const want = n.replace(/\s/g, '');
      for (const el of document.querySelectorAll('body *')) {
        const t = (el.textContent || '').replace(/\s/g, '');
        if (!t.includes(want) || t.length > want.length + 80) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false) return true;
      }
      return false;
    }, needle);
  const expectMoney = async (page, needle, where) => {
    for (let i = 0; i < 24; i++) {
      if (await visibleHas(page, needle)) return;
      await page.waitForTimeout(250);
    }
    throw new Error(`${where}: "${needle}" görünmüyor`);
  };
  /** Yedekleme veri özeti satırları (kaynak / geri yüklenen karşılaştırması) */
  const summaryRows = (page) =>
    page.evaluate(() =>
      [...new Set([...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')))].filter((l) =>
        /^(Müşteri|İş|Teklif|Tahsilat kaydı|Fotoğraf kaydı|Orijinali cihazda olan fotoğraf|Eksik orijinal fotoğraf): /.test(l),
      ),
    );

  /**
   * 36 adım, temiz veritabanı. Beklenen tutarlar bağımsız elle hesaplandı:
   *   4,20 m × 3.500 = 14.700 · 3,78 m² × 12.500 = 47.250 · 4 adet × 2.750 = 11.000 · hizmet 3.500 → ara toplam 76.450,00
   *   %5 iskonto 3.822,50 → matrah 72.627,50 · %20 KDV 14.525,50 → GENEL TOPLAM 87.153,00 · %30 kapora 26.145,90
   *   iç maliyet 30.000 + 12.000 + 1.500 + 500 = 44.000 → kâr 72.627,50 − 44.000 = 28.627,50
   *   kapora 26.145,90 + ara 20.000 − iade 2.500 → kalan 43.507,10 → iade iptali → 41.007,10 → kalan ödeme → 0
   */
  async function scenarioFlow(browser, scheme) {
    resetFlow();
    const { ctx, page } = await newContext(browser, { width: 390, height: 844, scheme });
    const S = scheme === 'dark' ? FOLDERS.dark : FOLDERS.light;
    const C = path.join(FOLDERS.critical, `uctan-uca-${scheme}`);
    const tag = `[${scheme}]`;
    const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kesfiyat-e2e-'));
    const CUSTOMER = 'Ayşe Demir';
    const JOB = 'Mutfak tezgâhı ve dolap yenileme';
    let jobId = '';
    let backupFile = '';
    let sourceRows = [];
    const idFromUrl = () => decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);
    const toQuote = async (p = page) => {
      await go(p, `/job/${jobId}`);
      await V(p.getByRole('button', { name: /^Teklif .*Detayı aç$/ })).first().click();
      await settle(p, 1000);
      await V(p.getByText('Kalemler', { exact: true })).last().waitFor();
    };
    const accept = () => page.once('dialog', (d) => void d.accept());
    const listOpen = () => tap(page, 'Liste', 600);
    const listClose = async () => {
      const k = V(page.getByRole('button', { name: 'Kapat', exact: true })).last();
      if (await k.count()) await k.click();
      await settle(page, 500);
    };
    const inList = async (name) => {
      await listOpen();
      const n = await V(page.getByRole('button', { name: `${name} teklife ekle`, exact: true })).count();
      await listClose();
      return n > 0;
    };
    const valueInList = async (re) => {
      await listOpen();
      const n = await V(page.getByText(re)).count();
      await listClose();
      return n > 0;
    };
    try {
      await step(`${tag} 1. ilk açılış (boş veritabanı)`, 'gerçek UI + expo-sqlite web (OPFS)', async () => {
        await go(page, '/');
        await V(page.getByRole('button', { name: 'Müşteri ekle', exact: true })).last().waitFor();
        await shot(page, C, '01', 'ilk-acilis', 'İlk açılış – boş ana sayfa');
      });
      await step(`${tag} 2. firma oluştur`, 'gerçek UI', async () => {
        await tap(page, 'Ayarlar', 900);
        await tap(page, 'Firma bilgileri', 900);
        await fill(page, 'Firma adı', 'Demir Usta Mobilya');
        await fill(page, 'Yetkili adı', 'Kemal Demir');
        await fill(page, 'Telefon', '0500 000 00 12');
        await tap(page, 'Kaydet', 1200);
        await go(page, '/settings');
        await V(page.getByText('Demir Usta Mobilya')).first().waitFor();
      });
      await step(`${tag} 3. tema değiştir (Koyu → Açık → ${scheme === 'dark' ? 'Koyu' : 'Sistem'})`, 'gerçek UI', async () => {
        const bg = () => page.evaluate(() => [...document.querySelectorAll('body *')].map((e) => getComputedStyle(e).backgroundColor).filter((c) => c !== 'rgba(0, 0, 0, 0)').slice(0, 3).join('|'));
        await V(page.getByRole('radio', { name: 'Görünüm: Koyu' })).last().click();
        await settle(page, 600);
        const dark = await bg();
        await V(page.getByRole('radio', { name: 'Görünüm: Açık' })).last().click();
        await settle(page, 600);
        const light = await bg();
        if (dark === light) throw new Error('Tema değişince arka plan değişmedi');
        await V(page.getByRole('radio', { name: scheme === 'dark' ? 'Görünüm: Koyu' : 'Görünüm: Sistem' })).last().click();
        await settle(page, 600);
        await shot(page, S, '14', 'ayarlar', 'Ayarlar – firma, görünüm, yedekleme, sürüm');
      });
      await step(`${tag} 4. müşteri ekle`, 'gerçek UI', async () => {
        await go(page, '/');
        await tap(page, 'Müşteri ekle');
        await fill(page, 'Ad soyad veya firma adı · zorunlu', CUSTOMER);
        await fill(page, 'Telefon', '0500 000 00 10');
        await fill(page, 'Semt / ilçe', 'Üsküdar');
        await tap(page, 'Kaydet', 1200);
        await page.waitForURL(/\/customer\//);
      });
      await step(`${tag} 5. yeni iş`, 'gerçek UI', async () => {
        await tap(page, 'Yeni iş');
        await fill(page, 'İş başlığı · zorunlu', JOB);
        await tap(page, 'İşi oluştur', 1500);
        await page.waitForURL(/\/job\//);
        jobId = idFromUrl();
        await V(page.getByText(JOB)).first().waitFor();
      });
      await step(`${tag} 6. keşif planla`, 'gerçek UI', async () => {
        await go(page, `/job/${jobId}/plan?kind=kesif`);
        await fill(page, 'Saat (isteğe bağlı)', '09:30');
        await tap(page, 'Keşif planla', 1200);
      });
      await step(`${tag} 7. fotoğraf ekle (gerçek mutfak fotoğrafı)`, 'gerçek UI + web dosya bağdaştırıcısı (simülasyon)', async () => {
        await go(page, `/job/${jobId}`);
        await tap(page, 'Fotoğraf ekle', 900);
        const chooser = page.waitForEvent('filechooser');
        await button(page, 'Galeriden seç').click();
        await (await chooser).setFiles(makeFixture());
        await V(page.getByRole('button', { name: 'Ölçü ekle', exact: true })).last().waitFor({ timeout: 30000 });
        await settle(page, 1200);
        const hint = V(page.getByRole('button', { name: 'İpucunu kapat', exact: true })).last();
        if (await hint.count()) await hint.click();
      });
      await step(`${tag} 8. ölçüler 420 / 90 / 72 cm`, 'gerçek UI (fare sürükleme → Gesture Handler web)', async () => {
        await addMeasure(page, '420', 'cm', 'Tezgâh boyu', [0.08, 0.6, 0.92, 0.6]);
        await tap(page, 'Ölçüyü ekle', 900);
        await addMeasure(page, '90', 'cm', 'Tezgâh derinliği', [0.15, 0.25, 0.15, 0.52]);
        await tap(page, 'Ölçüyü ekle', 900);
        await addMeasure(page, '72', 'cm', 'Dolap yüksekliği', [0.85, 0.66, 0.85, 0.95]);
        await tap(page, 'Ölçüyü ekle', 900);
        await tap(page, 'Seç', 400);
        await shot(page, S, '06', 'olcu-editoru', 'Ölçü editörü – gerçek mutfak fotoğrafı, 3 ölçü');
      });
      await step(`${tag} 9. ölçü düzenle, sil, geri al, yinele`, 'gerçek UI', async () => {
        // düzenle: 420 → 425, sonra Geri al → 420
        await listOpen();
        await V(page.getByRole('button', { name: 'Tezgâh boyu düzenle', exact: true })).last().click();
        await settle(page, 600);
        await V(page.getByLabel('Ölçü değeri, cm', { exact: true })).last().fill('425');
        await tap(page, 'Uygula', 900);
        await listClose();
        if (!(await valueInList(/^425 cm$/))) throw new Error('düzenleme sonrası 425 cm yok');
        await tap(page, 'Geri al', 700);
        if (!(await valueInList(/^420 cm$/))) throw new Error('geri al sonrası 420 cm yok');
        // sil → Geri al → Yinele → Geri al
        await listOpen();
        await V(page.getByRole('button', { name: 'Dolap yüksekliği sil', exact: true })).last().click();
        await settle(page, 700);
        await listClose();
        if (await inList('Dolap yüksekliği')) throw new Error('silinen ölçü listede');
        await tap(page, 'Geri al', 700);
        if (!(await inList('Dolap yüksekliği'))) throw new Error('geri alınan ölçü listede yok');
        await tap(page, 'Yinele', 700);
        if (await inList('Dolap yüksekliği')) throw new Error('yinele sonrası ölçü hâlâ listede');
        await tap(page, 'Geri al', 700);
        if (!(await inList('Dolap yüksekliği'))) throw new Error('ikinci geri almada ölçü yok');
      });
      await step(`${tag} 10–12. ölçüden teklif kalemleri: metre, m², adet`, 'gerçek UI', async () => {
        await listOpen();
        await V(page.getByRole('button', { name: 'Tezgâh boyu teklife ekle', exact: true })).last().click();
        await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
        await fill(page, 'Birim fiyat', '3500');
        await tap(page, 'Teklife ekle', 1500);
        await listOpen();
        await V(page.getByRole('button', { name: 'Tezgâh boyu teklife ekle', exact: true })).last().click();
        await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
        await V(page.getByRole('radio', { name: 'm²', exact: true })).last().click();
        await settle(page);
        await V(page.getByRole('radio', { name: /^Tezgâh derinliği · 90 cm/ })).last().click();
        await fill(page, 'Kalem adı', 'Tezgâh yüzeyi (granit)');
        await fill(page, 'Birim fiyat', '12500');
        await settle(page);
        await shot(page, S, '07', 'olcuden-teklif', 'Ölçüden teklif – m² (4,20 × 0,90 = 3,78 m²)');
        await tap(page, 'Teklife ekle', 1500);
        await listOpen();
        await V(page.getByRole('button', { name: 'Dolap yüksekliği teklife ekle', exact: true })).last().click();
        await V(page.getByLabel('Birim fiyat', { exact: true })).last().waitFor();
        await V(page.getByRole('radio', { name: 'Adet', exact: true })).last().click();
        await fill(page, 'Kalem adı', 'Dolap kapağı');
        await fill(page, 'Adet sayısı', '4');
        await fill(page, 'Birim fiyat', '2750');
        await tap(page, 'Teklife ekle', 1500);
      });
      await step(`${tag} 13. manuel hizmet kalemi`, 'gerçek UI', async () => {
        await toQuote();
        await tap(page, 'Kalem ekle', 900);
        await fill(page, 'Kalem adı', 'Söküm ve montaj');
        await V(page.getByText('Hizmet', { exact: true })).last().click();
        await fill(page, 'Adet', '1');
        await fill(page, 'Birim fiyat', '3500');
        await tap(page, 'Teklife ekle', 1200);
        await V(page.getByText('Kalemler', { exact: true })).last().waitFor();
        await settle(page, 700);
        // Görünür sayfa başlığındaki kalem sayısı + 4 kalem adı (arka yığındaki ekranlar sayılmaz)
        const txt = await page.evaluate(() => document.body.innerText);
        if (!/Kalemler\s*\n\s*4\b/.test(txt)) throw new Error('Kalemler başlığında 4 yok');
        for (const n of ['Tezgâh boyu', 'Tezgâh yüzeyi (granit)', 'Dolap kapağı', 'Söküm ve montaj']) await V(page.getByText(n, { exact: true })).last().waitFor();
        await expectMoney(page, '76.450,00', 'ara toplam');
      });
      await step(`${tag} 14–16. iskonto %5, KDV %20, kapora %30`, 'gerçek UI', async () => {
        await V(page.getByRole('button', { name: /^İskonto, KDV ve kapora/ })).last().click();
        await settle(page, 900);
        await V(page.getByText('Yüzde', { exact: true })).last().click();
        await fill(page, 'İskonto oranı', '5');
        await fill(page, 'KDV oranı', '20');
        await fill(page, 'Kapora oranı', '30');
        await tap(page, 'Kaydet', 1200);
        await V(page.getByText('Kalemler', { exact: true })).last().waitFor();
        await expectMoney(page, '87.153,00', 'genel toplam');
        await expectMoney(page, '26.145,90', 'talep edilen kapora');
      });
      await step(`${tag} 17–18. iç maliyet ve kâr`, 'gerçek UI', async () => {
        await V(page.getByRole('button', { name: 'İç maliyet ekle', exact: true })).last().click();
        await settle(page, 900);
        await fill(page, 'Malzeme', '30000');
        await fill(page, 'İşçilik', '12000');
        await fill(page, 'Nakliye', '1500');
        await fill(page, 'Ek giderler', '500');
        await settle(page);
        await expectMoney(page, '28.627,50', 'tahmini kâr (form)');
        await shot(page, S, '09', 'ic-maliyet', 'İç maliyet ve kâr – 44.000 maliyet, kâr 28.627,50');
        await tap(page, 'Kaydet', 1200);
        await V(page.getByText('Kalemler', { exact: true })).last().waitFor();
        await expectMoney(page, '28.627,50', 'tahmini kâr (teklif detayı)');
        await shot(page, S, '08', 'teklif-detayi', 'Teklif detayı – taslak, toplamlar');
      });
      await step(`${tag} 19–20. müşteri önizlemesi + PDF`, 'gerçek UI (web’de PDF paylaşımı yok → açık mesaj; PDF 05-PDF’te üretim şablonuyla)', async () => {
        await tap(page, 'Önizle ve PDF paylaş', 1200);
        await V(page.getByRole('button', { name: 'PDF oluştur ve paylaş', exact: true })).last().waitFor();
        await expectMoney(page, '87.153,00', 'önizleme genel toplam');
        const t = await page.evaluate(() => document.body.innerText);
        for (const secret of ['44.000', '28.627,50', 'Tahmini kâr', 'Kâr marjı', 'İşçilik']) if (t.includes(secret)) throw new Error(`Önizlemede iç bilgi: ${secret}`);
        await shot(page, S, '10', 'pdf-onizleme', 'PDF/müşteri önizlemesi – iç maliyet yok');
        await tap(page, 'PDF oluştur ve paylaş', 1200);
        await V(page.getByText(/PDF paylaşımı web önizlemesinde desteklenmez/)).last().waitFor();
      });
      await step(`${tag} 21–22. gönderildi → müşteri onayladı`, 'gerçek UI + web onay bağdaştırıcısı (window.confirm; native: Alert)', async () => {
        await toQuote();
        accept();
        await tap(page, 'Gönderildi olarak işaretle', 300);
        await V(page.getByText('Teklif gönderildi olarak işaretlendi', { exact: true })).last().waitFor({ timeout: 10000 });
        await settle(page, 800);
        accept();
        await tap(page, 'Müşteri onayladı', 300);
        await V(page.getByText('Teklif onaylandı', { exact: true })).last().waitFor({ timeout: 10000 });
      });
      const payment = async (kind, amount, shotIt) => {
        await go(page, `/payment/new?jobId=${jobId}`);
        await V(page.getByLabel('Tutar', { exact: true })).last().waitFor();
        if (kind) await V(page.getByRole('radio', { name: kind, exact: true })).last().click();
        if (amount) await fill(page, 'Tutar', amount);
        else await V(page.getByText(/^Kalanın tamamı/)).last().click();
        await settle(page);
        if (shotIt) await shot(page, S, '11', 'tahsilat', 'Tahsilat – kapora 26.145,90');
        await tap(page, 'Tahsilatı kaydet', 300);
        await V(page.getByText(/Tahsilat kaydedildi/)).last().waitFor({ timeout: 10000 });
      };
      await step(`${tag} 23. kapora tahsil et`, 'gerçek UI', () => payment('Kapora', '26.145,90', true));
      await step(`${tag} 24. ara ödeme`, 'gerçek UI', () => payment('Ara ödeme', '20.000'));
      await step(`${tag} 25. kısmi iade`, 'gerçek UI', async () => {
        await go(page, '/payments');
        await V(page.getByRole('button', { name: /^Ara ödeme, Nakit, 16 Ara/ })).first().click();
        await settle(page, 900);
        await tap(page, 'İade oluştur', 900);
        await fill(page, 'İade tutarı', '2.500');
        await tap(page, 'İadeyi kaydet', 300);
        await V(page.getByText(/İade kaydedildi/)).last().waitFor({ timeout: 10000 });
        await go(page, `/job/${jobId}`);
        await expectMoney(page, '43.507,10', 'iade sonrası kalan');
      });
      await step(`${tag} 26. iadeyi iptal et`, 'gerçek UI', async () => {
        await go(page, '/payments');
        await V(page.getByRole('button', { name: /^İade, Nakit, 16 Ara/ })).first().click();
        await settle(page, 900);
        await tap(page, 'İptal et', 900);
        await V(page.getByRole('button', { name: 'Hatalı tutar', exact: true })).last().click();
        await V(page.getByRole('checkbox')).last().click();
        await settle(page, 400);
        await tap(page, 'İptal et', 300);
        await V(page.getByText(/^İade iptal edildi · /)).last().waitFor({ timeout: 10000 });
        await go(page, `/job/${jobId}`);
        await expectMoney(page, '41.007,10', 'iade iptali sonrası kalan');
      });
      await step(`${tag} 27. montaj planla`, 'gerçek UI', async () => {
        await go(page, `/job/${jobId}/plan?kind=montaj`);
        await fill(page, 'Saat (isteğe bağlı)', '14:00');
        await settle(page);
        await shot(page, S, '13', 'montaj-planlama', 'Montaj planlama – tarih + saat');
        await tap(page, 'Montaj planla', 1200);
      });
      await step(`${tag} 28. montajı tamamla`, 'gerçek UI', async () => {
        await go(page, `/job/${jobId}/plan?kind=montaj`);
        await tap(page, 'Montaj tamamlandı', 1200);
      });
      await step(`${tag} 29. kalan ödemeyi tahsil et`, 'gerçek UI', () => payment(null, null));
      await step(`${tag} 30. iş tamamlandı`, 'gerçek UI', async () => {
        await go(page, `/job/${jobId}/status`);
        await V(page.getByRole('radio', { name: 'Tamamlandı', exact: true })).last().click();
        await settle(page, 1200);
        await go(page, `/job/${jobId}`);
        await V(page.getByText('Tamamlandı', { exact: true })).first().waitFor();
        await shot(page, S, '04', 'is-detayi', 'İş detayı – tamamlandı, borç kapandı');
      });
      await step(
        `${tag} 31. ana sayfa ve finans bakiyeleri`,
        'gerçek UI',
        async () => {
          await go(page, '/finance');
          await expectMoney(page, '87.153,00', 'finans: bu ay net tahsilat (iptal edilen iade sayılmaz)');
          await V(page.getByText('Tahsil edilecek borç yok.', { exact: true })).last().waitFor();
          await shot(page, S, '12', 'finans', 'Finans – alacak yok, bu ay 87.153,00');
          await go(page, '/');
          await shot(page, S, '01', 'ana-sayfa', 'Ana sayfa – senaryo sonu');
          await go(page, '/customers');
          await shot(page, S, '02', 'musteriler', 'Müşteriler');
          await go(page, '/jobs?filter=all&at=1');
          await shot(page, S, '03', 'isler', 'İşler – tümü');
          await go(page, `/job/${jobId}/photos`);
          await shot(page, S, '05', 'fotograf-galerisi', 'Fotoğraf galerisi');
        },
        { indep: true },
      );
      await step(
        `${tag} 32–33. uygulamayı yeniden aç, veriler korunuyor`,
        'gerçek UI + expo-sqlite web (OPFS) kalıcılık',
        async () => {
          await page.reload({ waitUntil: 'load' });
          await toQuote();
          await expectMoney(page, '87.153,00', 'yeniden açılışta teklif');
          await go(page, '/payments');
          await V(page.getByRole('button', { name: /^Kalan ödeme, Nakit, 16 Ara/ })).first().waitFor();
        },
        { indep: true },
      );
      await step(
        `${tag} 34. eksiksiz yedek (gerçek fotoğraf dosyasıyla)`,
        'gerçek UI + web yedek simülasyonu (tarayıcı belleği, indirme)',
        async () => {
          await go(page, '/settings/backup');
          await V(page.getByLabel('Eksik orijinal fotoğraf: 0')).last().waitFor();
          sourceRows = await summaryRows(page);
          await tap(page, 'Yedek oluştur', 300);
          await V(page.getByText('Yedek oluşturuldu ve doğrulandı', { exact: true })).last().waitFor({ timeout: 60000 });
          await shot(page, S, '15', 'yedekleme', 'Yedekleme – eksiksiz yedek (orijinal fotoğraf dahil)');
          await tap(page, 'Dışa aktar / kaydet', 900);
          const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), button(page, 'Anladım, dışa aktar').click()]);
          backupFile = path.join(dlDir, dl.suggestedFilename());
          await dl.saveAs(backupFile);
          await tap(page, 'Evet, kaydettim', 900);
        },
        { indep: true },
      );
      await step(
        `${tag} 35–36. ayrı temiz çalışma alanına geri yükle ve karşılaştır`,
        'gerçek UI + web yedek simülasyonu (ayrı tarayıcı bağlamı = ayrı depolama)',
        async () => {
          if (!backupFile) throw new Error('yedek dosyası yok (34. adım başarısız)');
          const other = await newContext(browser, { width: 390, height: 844, scheme });
          const p2 = other.page;
          try {
            await go(p2, '/settings/backup');
            await V(p2.getByLabel('Müşteri: 0')).last().waitFor();
            const [fc] = await Promise.all([p2.waitForEvent('filechooser', { timeout: 20000 }), button(p2, 'Yedekten geri yükle').click()]);
            await fc.setFiles(backupFile);
            await V(p2.getByText('Yedek dosyası doğrulandı', { exact: true })).last().waitFor({ timeout: 60000 });
            await tap(p2, 'Devam et', 900);
            await V(p2.getByRole('checkbox', { name: 'Mevcut verilerin değiştirileceğini anladım' })).last().click();
            await tap(p2, 'Değiştir ve geri yükle', 300);
            await V(p2.getByText('Geri yükleme tamamlandı', { exact: true })).last().waitFor({ timeout: 60000 });
            await shot(p2, C, '02', 'eksiksiz-geri-yukleme', 'Ayrı temiz çalışma alanı – eksiksiz geri yükleme tamamlandı');
            await go(p2, '/settings/backup');
            await V(p2.getByLabel(/^Müşteri: [1-9]/)).last().waitFor();
            const restored = await summaryRows(p2);
            if (JSON.stringify(restored) !== JSON.stringify(sourceRows)) throw new Error(`Özet farklı: kaynak ${sourceRows.join(' | ')} · geri yüklenen ${restored.join(' | ')}`);
            await go(p2, `/job/${jobId}`);
            await V(p2.getByText(JOB)).first().waitFor();
            await V(p2.getByText('Tamamlandı', { exact: true })).first().waitFor();
            await toQuote(p2);
            await expectMoney(p2, '87.153,00', 'geri yüklenen teklif');
            await expectMoney(p2, '28.627,50', 'geri yüklenen iç maliyet/kâr');
            await go(p2, '/payments');
            for (const r of [/^Kapora, Nakit, 16 Ara/, /^Ara ödeme, Nakit, 16 Ara/, /^Kalan ödeme, Nakit, 16 Ara/, /^İade, Nakit, 16 Ara/]) await V(p2.getByRole('button', { name: r })).first().waitFor();
            await go(p2, `/job/${jobId}/photos`);
            await p2.waitForFunction(() => [...document.images].some((i) => i.complete && i.naturalWidth > 100), null, { timeout: 20000 });
            await shot(p2, C, '03', 'geri-yuklenen-fotograf', 'Geri yüklenen çalışma alanı – fotoğraf dosyası geldi');
          } finally {
            await other.ctx.close();
            setPage(page);
          }
        },
        { indep: true },
      );
    } finally {
      fs.rmSync(dlDir, { recursive: true, force: true });
      await ctx.close();
    }
  }

  /** Farklı ekran boyutları: risk odaklı temsilî ekranlar (örnek veri). */
  async function viewportsFlow(browser) {
    resetFlow();
    for (const [w, h, scheme] of [
      [320, 568, 'light'],
      [375, 667, 'dark'],
      [430, 932, 'light'],
    ]) {
      const { ctx, page } = await newContext(browser, { width: w, height: h, scheme });
      const F = FOLDERS.small;
      await step(
        `[${w}] temsilî ekranlar`,
        'gerçek UI',
        async () => {
          await go(page, '/');
          await seed(page);
          await go(page, '/');
          await shot(page, F, `${w}-01`, 'ana-sayfa', `Ana sayfa ${w}×${h} (${scheme})`);
          await go(page, '/job/j41');
          await shot(page, F, `${w}-02`, 'is-detayi', `İş detayı ${w}×${h}`);
          await go(page, '/payment/new?jobId=j41');
          await fill(page, 'Tutar', '70.000');
          await settle(page);
          await shot(page, F, `${w}-03`, 'tahsilat-fazla-odeme', `Tahsilat – fazla ödeme uyarısı ${w}×${h}`);
          if (w === 320) {
            await go(page, '/settings/backup');
            await V(page.getByLabel(/^Müşteri: \d+$/)).last().waitFor();
            await shot(page, F, `${w}-04`, 'yedekleme', `Yedekleme ${w}×${h}`);
          }
        },
        { indep: true },
      );
      await ctx.close();
    }
  }

  return { scenarioFlow, viewportsFlow };
}
