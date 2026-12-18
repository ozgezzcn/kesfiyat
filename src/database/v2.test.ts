/**
 * Şema v2 göçü, tetikleyici geçişleri, müşteri/iş depoları. Gerçek SQLite motoru (node:sqlite).
 */
import { SAMPLE_TODAY, seedSampleData } from '../dev/sampleData';
import { fixedClock } from '../utils/clock';
import { migrate, MIGRATIONS } from './migrations';
import { V1_INITIAL } from './migrations/001_initial';
import { DomainRuleError, type RepoContext } from './repositories/context';
import { changeJobStatus, createCustomer, createJob, findCustomersByPhone, getCustomer, jobHistory, undoStatusChange, updateCustomer, updateJob } from './repositories/core';
import { dashboardSummary, getJobFinance } from './repositories/finance';
import { addPayment, voidPayment } from './repositories/payments';
import { approveQuote, createDraftQuote, rejectQuote, replaceDraftItems, sendQuote } from './repositories/quotes';
import { archiveCustomer, getCustomerDetail, getJobDetail, listCustomerSummaries, listJobSummaries, unarchiveCustomer } from './repositories/views';
import { createTestDatabase } from './testing/nodeDriver';

const clock = fixedClock('2026-12-16T08:20:00.000Z');
let ctx: RepoContext;
let close: () => void;

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock };
  await migrate(t.db);
});
afterEach(() => close());

const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof DomainRuleError ? e.code : e instanceof Error ? e.message : String(e)));

describe('v1 → v2 göçü', () => {
  test('v1 verisi korunur, arama alanları doldurulur, bütünlük temiz', async () => {
    const t = createTestDatabase();
    try {
      await migrate(t.db, [V1_INITIAL]);
      const now = '2026-12-01T10:00:00.000Z';
      await t.db.run("INSERT INTO customers (id, name, phone, district, created_at, updated_at) VALUES ('c1', 'İbrahim IŞIK', '0500 000 00 01', 'Şişli', ?, ?)", [now, now]);
      await t.db.run("INSERT INTO jobs (id, no, customer_id, title, status, created_at, updated_at) VALUES ('j1', 'İŞ-2026-001', 'c1', 'Çağdaş gardırop', 'kesif', ?, ?)", [now, now]);
      await t.db.run("INSERT INTO job_status_history (id, job_id, from_status, to_status, note, at) VALUES ('h1', 'j1', NULL, 'kesif', 'İş oluşturuldu', ?)", [now]);
      await t.db.run("INSERT INTO payments (id, job_id, request_id, kind, method, amount, payment_day, created_at) VALUES ('p1', 'j1', 'r1', 'kapora', 'nakit', 500000, '2026-12-01', ?)", [now]);
      expect(await migrate(t.db, MIGRATIONS.slice(0, 2))).toEqual({ from: 1, to: 2 });
      const c = await t.db.get<{ name: string; search_text: string; phone_digits: string }>("SELECT name, search_text, phone_digits FROM customers WHERE id = 'c1'");
      expect(c).toEqual({ name: 'İbrahim IŞIK', search_text: 'ibrahim isik sisli', phone_digits: '905000000001' });
      expect((await t.db.get<{ search_text: string }>("SELECT search_text FROM jobs WHERE id = 'j1'"))?.search_text).toBe('cagdas gardirop is-2026-001');
      expect((await t.db.get<{ kind: string }>("SELECT kind FROM job_status_history WHERE id = 'h1'"))?.kind).toBe('create');
      expect((await t.db.get<{ amount: number }>("SELECT amount FROM payments WHERE id = 'p1'"))?.amount).toBe(500000);
      expect((await t.db.get<{ integrity_check: string }>('PRAGMA integrity_check'))?.integrity_check).toBe('ok');
      expect(await t.db.all('PRAGMA foreign_key_check')).toEqual([]);
    } finally {
      t.close();
    }
  });

  test('örnek veri finans değerleri v2 sonrası değişmez (158.750,40)', async () => {
    await seedSampleData(ctx);
    const s = await dashboardSummary(ctx, SAMPLE_TODAY);
    expect(s.receivablesTotal).toBe(15875040);
    expect(s.potentialTotal).toBe(3840000);
    expect(s.lateJobs).toBe(2);
    expect(s.activeJobs).toBe(6);
  });
});

describe('teklif durum geçiş tetikleyicileri', () => {
  async function draftWithItem(jobId: string) {
    const q = await createDraftQuote(ctx, { jobId, items: [] });
    await replaceDraftItems(ctx, q.id, [{ description: 'Kalem', qtyMilli: 1000, unit: 'adet', unitPrice: 100000 }]);
    return q.id;
  }
  beforeEach(async () => {
    await createCustomer(ctx, { id: 'c', name: 'Test' });
    await createJob(ctx, { id: 'j', customerId: 'c', title: 'İş' });
    await createJob(ctx, { id: 'k', customerId: 'c', title: 'İş 2' });
  });

  test('Taslak → Gönderildi → Onaylandı', async () => {
    const id = await draftWithItem('j');
    await sendQuote(ctx, id);
    await approveQuote(ctx, id);
    expect((await getJobFinance(ctx, 'j')).finance.total).toBe(120000);
  });

  test('Gönderildi → Reddedildi; reddedilen bakiye doğurmaz, taslağa dönemez', async () => {
    const id = await draftWithItem('j');
    await sendQuote(ctx, id);
    await rejectQuote(ctx, id);
    expect((await getJobFinance(ctx, 'j')).finance.approved).toBe(false);
    expect(await code(ctx.db.run("UPDATE quotes SET status = 'taslak' WHERE id = ?", [id]))).toMatch(/QUOTE_TRANSITION/);
    expect(await code(ctx.db.run("UPDATE quotes SET status = 'onaylandi' WHERE id = ?", [id]))).toMatch(/QUOTE_TRANSITION/);
  });

  test('taslak teklif doğrudan reddedilemez; onaylı teklif gönderildiye geri dönemez', async () => {
    const id = await draftWithItem('j');
    expect(await code(rejectQuote(ctx, id))).toBe('QUOTE_TRANSITION');
    await sendQuote(ctx, id);
    await approveQuote(ctx, id);
    expect(await code(ctx.db.run("UPDATE quotes SET status = 'gonderildi' WHERE id = ?", [id]))).toMatch(/QUOTE_TRANSITION/);
  });

  test('onaylı tutar alanları ve gönderilmiş kalemler değişmez; kilitli teklife kalem taşınamaz', async () => {
    const locked = await draftWithItem('j');
    await sendQuote(ctx, locked);
    await approveQuote(ctx, locked);
    expect(await code(ctx.db.run('UPDATE quotes SET vat_bp = 0 WHERE id = ?', [locked]))).toMatch(/QUOTE_LOCKED/);
    expect(await code(ctx.db.run('UPDATE quote_items SET unit_price = 1 WHERE quote_id = ?', [locked]))).toMatch(/QUOTE_LOCKED/);
    expect(await code(ctx.db.run('DELETE FROM quote_items WHERE quote_id = ?', [locked]))).toMatch(/QUOTE_LOCKED/);
    const other = await draftWithItem('k');
    // Taslaktaki kalemi kilitli teklife taşıma girişimi (v1'de açıktı, v2'de kapalı)
    expect(await code(ctx.db.run('UPDATE quote_items SET quote_id = ?, position = 99 WHERE quote_id = ?', [locked, other]))).toMatch(/QUOTE_LOCKED/);
    expect(await code(ctx.db.run("INSERT INTO quote_items (id, quote_id, position, description, qty_milli, unit, unit_price) VALUES ('x', ?, 50, 'Ek', 1000, 'adet', 1)", [locked]))).toMatch(/QUOTE_LOCKED/);
  });
});

describe('tahsilat geçmişi', () => {
  beforeEach(async () => {
    await createCustomer(ctx, { id: 'c', name: 'Test' });
    await createJob(ctx, { id: 'j', customerId: 'c', title: 'İş' });
    await addPayment(ctx, { jobId: 'j', requestId: 'r1', kind: 'kapora', method: 'nakit', amount: 1000000 });
  });

  test('silinemez; iptal edilebilir; iptal kesindir (ikinci iptal gerekçeyi değiştirmez)', async () => {
    const p = await ctx.db.get<{ id: string }>("SELECT id FROM payments WHERE request_id = 'r1'");
    expect(await code(ctx.db.run('DELETE FROM payments'))).toMatch(/PAYMENT_IMMUTABLE/);
    await voidPayment(ctx, p!.id, 'Yanlış giriş');
    await voidPayment(ctx, p!.id, 'Başka gerekçe');
    expect((await ctx.db.get<{ void_reason: string }>('SELECT void_reason FROM payments WHERE id = ?', [p!.id]))?.void_reason).toBe('Yanlış giriş');
    expect(await code(ctx.db.run("UPDATE payments SET void_reason = 'x' WHERE id = ?", [p!.id]))).toMatch(/PAYMENT_IMMUTABLE/);
  });

  test('iade oluşturulabilir; tahsil edilenden fazla (çift) iade engellenir; aynı istek tek kayıt', async () => {
    await addPayment(ctx, { jobId: 'j', requestId: 'r2', kind: 'iade', method: 'nakit', amount: 600000 });
    expect((await addPayment(ctx, { jobId: 'j', requestId: 'r2', kind: 'iade', method: 'nakit', amount: 600000 })).duplicate).toBe(true);
    expect(await code(addPayment(ctx, { jobId: 'j', requestId: 'r3', kind: 'iade', method: 'nakit', amount: 600000 }))).toBe('REFUND_EXCEEDS');
    await addPayment(ctx, { jobId: 'j', requestId: 'r4', kind: 'iade', method: 'nakit', amount: 400000 });
    expect((await ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM payments WHERE kind = 'iade'"))?.n).toBe(2);
  });
});

describe('müşteri deposu', () => {
  test('oluştur/düzenle, aynı ad serbest, aynı telefon uyarısı', async () => {
    await createCustomer(ctx, { id: 'a', name: '  Ayşe   Kaya ', phone: '0500 000 00 01', district: 'Ataşehir' });
    await createCustomer(ctx, { id: 'b', name: 'Ayşe Kaya' });
    expect((await getCustomer(ctx, 'a'))?.name).toBe('Ayşe Kaya');
    expect((await findCustomersByPhone(ctx, '+90 (500) 000-0001')).map((c) => c.id)).toEqual(['a']);
    expect(await findCustomersByPhone(ctx, '0500 000 00 01', 'a')).toEqual([]);
    await updateCustomer(ctx, 'b', { name: 'Ayşe Kaya (Kadıköy)', phone: '05000000001' });
    expect((await findCustomersByPhone(ctx, '0500 000 00 01', 'a')).map((c) => c.id)).toEqual(['b']);
    expect(await code(createCustomer(ctx, { name: '   ' }))).toBe('INVALID');
  });

  test('aynı kimlikle çift kayıt tek müşteri oluşturur', async () => {
    await createCustomer(ctx, { id: 'x', name: 'Tek' });
    await createCustomer(ctx, { id: 'x', name: 'Tek' });
    expect((await ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM customers'))?.n).toBe(1);
  });

  test('Türkçe arama: İ/i, I/ı, Ş, Ç (aksan duyarsız), Ş, Ç, telefon biçimi; LIKE joker karakterleri etkisiz', async () => {
    await createCustomer(ctx, { id: '1', name: 'İbrahim Yılmaz', phone: '0500 000 00 12' });
    await createCustomer(ctx, { id: '2', name: 'IŞIK Mobilya', district: 'Şişli' });
    await createCustomer(ctx, { id: '3', name: 'Şirinevler Çağdaş İç Mimarlık' });
    await createCustomer(ctx, { id: '4', name: '%50 İndirim_Ltd' });
    const ids = async (search: string) => (await listCustomerSummaries(ctx, { search, filter: 'all', archived: false, today: SAMPLE_TODAY })).rows.map((r) => r.id);
    expect(await ids('ibrahim')).toEqual(['1']);
    expect(await ids('İBRAHİM')).toEqual(['1']);
    expect(await ids('ibrahım')).toEqual(['1']); // Türkçe klavyesiz yazım da bulunur
    expect(await ids('isik')).toEqual(['2']);
    expect(await ids('ışık')).toEqual(['2']);
    expect(await ids('şişli')).toEqual(['2']);
    expect(await ids('ÇAĞDAŞ')).toEqual(['3']);
    expect(await ids('(0500) 000-00')).toEqual(['1']);
    expect(await ids('500 000 00 12')).toEqual(['1']);
    expect(await ids('%')).toEqual(['4']);
    expect(await ids('_')).toEqual(['4']);
  });

  test('filtreler ve sayılar örnek veriyle tutarlı', async () => {
    await seedSampleData(ctx);
    const r = await listCustomerSummaries(ctx, { search: '', filter: 'balance', archived: false, today: SAMPLE_TODAY });
    expect(r.counts.all).toBe(8);
    expect(r.rows.reduce((s, c) => s + c.openBalance, 0)).toBe(15875040);
    expect(r.rows.find((c) => c.id === 'c1')?.openBalance).toBe(6332040);
  });

  test('arşiv: aktif işi/açık bakiyesi olan engellenir; arşiv bakiyeyi ve geçmişi değiştirmez; geri alınır', async () => {
    await seedSampleData(ctx);
    expect(await code(archiveCustomer(ctx, 'c1', SAMPLE_TODAY))).toBe('ARCHIVE_BLOCKED');
    const before = await getCustomerDetail(ctx, 'c7', SAMPLE_TODAY);
    expect(before?.canArchive.ok).toBe(true);
    await archiveCustomer(ctx, 'c7', SAMPLE_TODAY);
    const list = await listCustomerSummaries(ctx, { search: '', filter: 'all', archived: false, today: SAMPLE_TODAY });
    expect(list.rows.some((c) => c.id === 'c7')).toBe(false);
    const archived = await listCustomerSummaries(ctx, { search: '', filter: 'all', archived: true, today: SAMPLE_TODAY });
    expect(archived.rows.map((c) => c.id)).toEqual(['c7']);
    const after = await getCustomerDetail(ctx, 'c7', SAMPLE_TODAY);
    expect(after?.payments).toEqual(before?.payments);
    expect(after?.openBalance).toBe(before?.openBalance);
    expect((await dashboardSummary(ctx, SAMPLE_TODAY)).receivablesTotal).toBe(15875040);
    await unarchiveCustomer(ctx, 'c7');
    expect((await getCustomer(ctx, 'c7'))?.archived_at).toBeNull();
  });
});

describe('iş deposu', () => {
  beforeEach(async () => {
    await createCustomer(ctx, { id: 'c', name: 'Elif Şahin', address: 'Moda Cad. 4', district: 'Kadıköy' });
  });

  test('oluşturma: benzersiz numara, keşif durumu, ilk geçmiş, adres müşteriden kopyalanır', async () => {
    const a = await createJob(ctx, { customerId: 'c', title: ' Mutfak  dolabı ' });
    const b = await createJob(ctx, { customerId: 'c', title: 'Gardırop' });
    expect(a.no).not.toBe(b.no);
    const d = await getJobDetail(ctx, a.id, SAMPLE_TODAY);
    expect(d?.job).toMatchObject({ title: 'Mutfak dolabı', status: 'kesif', address: 'Moda Cad. 4, Kadıköy' });
    expect(d?.history.map((h) => h.kind)).toEqual(['create']);
    await updateCustomer(ctx, 'c', { name: 'Elif Şahin', address: 'Yeni adres' });
    expect((await getJobDetail(ctx, a.id, SAMPLE_TODAY))?.job.address).toBe('Moda Cad. 4, Kadıköy');
  });

  test('çift dokunuş (aynı kimlik) tek iş ve tek numara', async () => {
    const r1 = await createJob(ctx, { id: 'jx', customerId: 'c', title: 'İş' });
    const r2 = await createJob(ctx, { id: 'jx', customerId: 'c', title: 'İş' });
    expect(r2).toEqual({ ...r1, created: false });
    expect((await ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM jobs'))?.n).toBe(1);
    expect((await ctx.db.get<{ last_value: number }>("SELECT last_value FROM number_sequences WHERE kind = 'job'"))?.last_value).toBe(1);
  });

  test('düzenleme ve tarih gün anahtarı olarak saklanır (UTC kayması yok)', async () => {
    const { id } = await createJob(ctx, { customerId: 'c', title: 'İş', dueDay: '2027-01-08' });
    await updateJob(ctx, id, { title: 'TV ünitesi', address: 'Başka', dueDay: '2027-02-01', notes: ' not ' });
    const d = await getJobDetail(ctx, id, SAMPLE_TODAY);
    expect(d?.job).toMatchObject({ title: 'TV ünitesi', address: 'Başka', due_day: '2027-02-01', notes: 'not' });
    const s = await listJobSummaries(ctx, { search: 'tv ünit', filter: 'all', today: SAMPLE_TODAY });
    expect(s.rows.map((r) => r.id)).toEqual([id]);
  });

  test('durum değişikliği + geçmiş; geri alma telafi kaydıdır; eski geri alma yeni değişikliği bozmaz', async () => {
    const { id } = await createJob(ctx, { customerId: 'c', title: 'İş' });
    const first = await changeJobStatus(ctx, id, 'teklif_hazirlandi');
    const second = await changeJobStatus(ctx, id, 'onay_bekliyor');
    expect(await code(undoStatusChange(ctx, id, first.historyId!))).toBe('STALE_UNDO');
    expect((await undoStatusChange(ctx, id, second.historyId!)).restored).toBe('teklif_hazirlandi');
    expect(await code(undoStatusChange(ctx, id, second.historyId!))).toBe('STALE_UNDO');
    const h = await jobHistory(ctx, id);
    expect(h.map((x) => `${x.kind}:${x.to_status}`)).toEqual(['create:kesif', 'change:teklif_hazirlandi', 'change:onay_bekliyor', 'undo:teklif_hazirlandi']);
    expect(await code(ctx.db.run('DELETE FROM job_status_history'))).toMatch(/HISTORY_IMMUTABLE/);
    expect(await code(ctx.db.run("UPDATE job_status_history SET note = 'x'"))).toMatch(/HISTORY_IMMUTABLE/);
  });

  test('Bugün sayacı: termini bugün olan, iptal edilmemiş işler', async () => {
    await createJob(ctx, { customerId: 'c', title: 'Bugün', dueDay: SAMPLE_TODAY });
    const { id } = await createJob(ctx, { customerId: 'c', title: 'İptal', dueDay: SAMPLE_TODAY });
    await changeJobStatus(ctx, id, 'iptal');
    await createJob(ctx, { customerId: 'c', title: 'Yarın', dueDay: '2026-12-17' });
    expect((await dashboardSummary(ctx, SAMPLE_TODAY)).todayJobs).toBe(1);
  });

  test('aynı duruma geçiş geçmiş üretmez', async () => {
    const { id } = await createJob(ctx, { customerId: 'c', title: 'İş' });
    expect((await changeJobStatus(ctx, id, 'kesif')).historyId).toBeNull();
    expect(await jobHistory(ctx, id)).toHaveLength(1);
  });

  test('başarısız transaction kısmi durum bırakmaz', async () => {
    const { id } = await createJob(ctx, { customerId: 'c', title: 'İş' });
    await expect(
      ctx.db.transaction(async (tx) => {
        await tx.run("UPDATE jobs SET status = 'uretimde' WHERE id = ?", [id]);
        throw new Error('yarıda kesildi');
      }),
    ).rejects.toThrow('yarıda kesildi');
    expect((await getJobDetail(ctx, id, SAMPLE_TODAY))?.job.status).toBe('kesif');
  });
});

describe('iş durumu ve finans bağımsızlığı (örnek veri)', () => {
  beforeEach(async () => {
    await seedSampleData(ctx);
  });

  test('işi onaylandı yapmak teklifi onaylamaz; alacak oluşmaz', async () => {
    await changeJobStatus(ctx, 'j40', 'onaylandi');
    const f = await getJobFinance(ctx, 'j40');
    expect(f.finance.approved).toBe(false);
    expect(f.potential).toBe(3840000);
    expect((await dashboardSummary(ctx, SAMPLE_TODAY)).receivablesTotal).toBe(15875040);
  });

  test('tamamlanan işte kalan borç görünür kalır', async () => {
    await changeJobStatus(ctx, 'j41', 'tamamlandi');
    expect((await dashboardSummary(ctx, SAMPLE_TODAY)).receivablesTotal).toBe(15875040);
    const done = await listJobSummaries(ctx, { search: '', filter: 'done', today: SAMPLE_TODAY });
    expect(done.rows.find((r) => r.id === 'j41')?.remaining).toBe(6332040);
  });

  test('iptal edilen işte tahsilat geçmişi korunur', async () => {
    await changeJobStatus(ctx, 'j41', 'iptal');
    const d = await getJobDetail(ctx, 'j41', SAMPLE_TODAY);
    expect(d?.payments.map((p) => p.amount)).toEqual([3000000]);
    expect(d?.finance.finance.netCollected).toBe(3000000);
  });

  test('gecikme sayısı ana sayfa, iş listesi ve filtre sayacında aynı', async () => {
    const s = await dashboardSummary(ctx, SAMPLE_TODAY);
    const late = await listJobSummaries(ctx, { search: '', filter: 'late', today: SAMPLE_TODAY });
    expect(late.rows.map((r) => r.id).sort()).toEqual(['j33', 'j38']);
    expect(late.counts.late).toBe(s.lateJobs);
    expect(late.counts.active).toBe(s.activeJobs);
  });

  test('müşteri arama ile iş arama: müşteri adından iş bulunur', async () => {
    const r = await listJobSummaries(ctx, { search: 'ayşe', filter: 'all', today: SAMPLE_TODAY });
    expect(r.rows.map((x) => x.id)).toEqual(['j41']);
    const n = await listJobSummaries(ctx, { search: 'İŞ-2026-038', filter: 'all', today: SAMPLE_TODAY });
    expect(n.rows.map((x) => x.id)).toEqual(['j38']);
  });
});
