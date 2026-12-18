import { balanceOf, findRecentDuplicate, jobFinance, monthNetCollected, PaymentDayError, previewAfterPayment, previewAfterVoid, quickAmounts, refundableOf, suggestPayment, validatePaymentDay, type PaymentKind, type PaymentLike } from './payments';

const G = 9332040; // 93.320,40
const DEP = 2799612; // 27.996,12 (%30)
const p = (amount: number, kind: PaymentKind = 'ara', voided = false): PaymentLike => ({ amount, kind, voided });
const B = (ps: PaymentLike[]) => balanceOf(G, ps);

describe('bakiye senaryoları', () => {
  test('kapora yok', () => expect(B([])).toEqual({ paid: 0, balance: G, state: 'unpaid' }));
  test('fazla kapora 30.000 → kalan 63.320,40', () => expect(B([p(3000000, 'kapora')]).balance).toBe(6332040));
  test('eksik kapora 20.000 → partial', () => expect(B([p(2000000, 'kapora')]).state).toBe('partial'));
  test('çoklu kısmi 10.000 + 15.000 + 5.000,50', () => expect(B([p(1000000), p(1500000), p(500050)])).toEqual({ paid: 3000050, balance: 6331990, state: 'partial' }));
  test('çoklu tam ödeme', () => expect(B([p(3000000), p(3000000), p(3332040)]).state).toBe('paid'));
  test('tam ödeme → 0,00 (−0 değil)', () => {
    const b = B([p(G, 'kalan')]);
    expect(b.balance).toBe(0);
    expect(Object.is(b.balance, -0)).toBe(false);
  });
  test('fazla tahsilat', () => expect(B([p(G + 100000)])).toEqual({ paid: G + 100000, balance: -100000, state: 'overpaid' }));
  test('iade 30.000 − 5.000 → alınan 25.000, kalan 68.320,40', () => expect(B([p(3000000, 'kapora'), p(500000, 'iade')])).toEqual({ paid: 2500000, balance: 6832040, state: 'partial' }));
  test('iptal edilen (voided) sayılmaz', () => expect(B([p(3000000, 'kapora', true)]).paid).toBe(0));
  test('hatalı kayıt düzeltme: 30.000 iptal, 3.000 doğru → kalan 90.320,40', () => expect(B([p(3000000, 'kapora', true), p(300000, 'kapora')]).balance).toBe(9032040));
  test('sıfır / negatif / ondalık tutar reddedilir', () => {
    expect(() => B([p(0)])).toThrow();
    expect(() => B([p(-5)])).toThrow();
    expect(() => B([p(1.5)])).toThrow();
  });
});

describe('ayrık finans kavramları', () => {
  const f = jobFinance(G, DEP, [p(3000000, 'kapora'), p(1000000, 'ara'), p(500000, 'iade'), p(700000, 'kalan', true), p(25000, 'diger')]);
  test('her kavram ayrı hesaplanır', () =>
    expect(f).toMatchObject({
      approved: true,
      total: G,
      depositRequested: DEP,
      depositCollected: 3000000,
      interimCollected: 1000000,
      finalCollected: 0,
      otherCollected: 25000,
      refunded: 500000,
      voidedTotal: 700000,
      voidedCount: 1,
      netCollected: 3525000,
      remaining: G - 3525000,
      overpayment: 0,
      state: 'partial',
    }));
  test('fazla tahsilat kalan negatif yazılmaz; ayrı alanda', () => expect(jobFinance(G, DEP, [p(G + 100000)])).toMatchObject({ remaining: 0, overpayment: 100000, state: 'overpaid' }));
  test('onaylı teklif yokken alınan para avanstır, borç yok', () =>
    expect(jobFinance(null, 0, [p(500000, 'kapora')])).toMatchObject({ approved: false, remaining: 0, advanceWithoutQuote: 500000, depositRequested: 0, state: 'none' }));
});

describe('tahsilat önerisi', () => {
  test('onaylı teklif yok → öneri yok', () => expect(suggestPayment(jobFinance(null, 0, [])).primary).toBeNull());
  test('kapora istenmediyse kapora borcu oluşmaz → kalan önerilir', () => {
    const s = suggestPayment(jobFinance(G, 0, []));
    expect(s.primary).toEqual({ kind: 'kalan', amount: G, reason: 'Kalanın tamamı' });
    expect(s.shortcuts.some((x) => x.kind === 'kapora')).toBe(false);
  });
  test('hiç ödeme yok → talep edilen kapora önerilir', () => expect(suggestPayment(jobFinance(G, DEP, [])).primary).toEqual({ kind: 'kapora', amount: DEP, reason: 'Talep edilen kapora' }));
  test('kısmi kapora (20.000) → yalnızca eksik 7.996,12 önerilir', () =>
    expect(suggestPayment(jobFinance(G, DEP, [p(2000000, 'kapora')])).primary).toEqual({ kind: 'kapora', amount: 799612, reason: 'Kapora eksiği' }));
  test('kapora karşılandı (30.000) → tam kapora tekrar önerilmez', () => {
    const s = suggestPayment(jobFinance(G, DEP, [p(3000000, 'kapora')]));
    expect(s.primary).toEqual({ kind: 'kalan', amount: 6332040, reason: 'Kalanın tamamı' });
    expect(s.shortcuts.every((x) => x.kind !== 'kapora')).toBe(true);
  });
  test('kapora "ara ödeme" ile karşılandıysa da tekrar önerilmez', () => expect(suggestPayment(jobFinance(G, DEP, [p(3000000, 'ara')])).primary?.kind).toBe('kalan'));
  test('iade kapora eksiği yaratırsa yalnızca eksik önerilir', () =>
    expect(suggestPayment(jobFinance(G, DEP, [p(3000000, 'kapora'), p(500000, 'iade')])).primary).toEqual({ kind: 'kapora', amount: 299612, reason: 'Kapora eksiği' }));
  test('iptal edilen kapora karşılanmış sayılmaz', () =>
    expect(suggestPayment(jobFinance(G, DEP, [p(3000000, 'kapora', true)])).primary).toEqual({ kind: 'kapora', amount: DEP, reason: 'Talep edilen kapora' }));
  test('borç kapandı → varsayılan yeni tahsilat yok', () => expect(suggestPayment(jobFinance(G, DEP, [p(G, 'kalan')]))).toEqual({ primary: null, shortcuts: [], overpayment: 0 }));
  test('fazla ödeme → öneri yok, fazla tutar ayrı', () => expect(suggestPayment(jobFinance(G, DEP, [p(G + 100000)]))).toEqual({ primary: null, shortcuts: [], overpayment: 100000 }));
  test('öneri kalanı aşmaz (kapora > kalan olamaz)', () => {
    const f = jobFinance(100000, 300000, []); // tutarsız veri savunması
    expect(suggestPayment(f).primary?.amount).toBe(100000);
  });
  test('kısayollar tekrarsız ve kalanı aşmaz', () => {
    const s = suggestPayment(jobFinance(G, DEP, [p(2000000, 'kapora')]));
    const amounts = s.shortcuts.map((x) => x.amount);
    expect(new Set(amounts).size).toBe(amounts.length);
    expect(Math.max(...amounts)).toBeLessThanOrEqual(7332040);
    expect(amounts).toEqual([799612, 7332040, 3666020]);
  });
});

describe('kaydetmeden önce önizleme ve çift kayıt', () => {
  test('kalanı aşan tutar fazla tahsilat uyarısı üretir', () => expect(previewAfterPayment(jobFinance(G, DEP, []), 'kalan', G + 100)).toEqual({ remaining: 0, overpayment: 100, createsOverpayment: true }));
  test('normal tutar', () => expect(previewAfterPayment(jobFinance(G, DEP, []), 'kapora', 3000000)).toEqual({ remaining: 6332040, overpayment: 0, createsOverpayment: false }));
  const now = Date.parse('2026-12-16T11:20:00Z');
  const list = [{ ...p(3000000, 'kapora'), createdAt: '2026-12-16T11:15:00Z' }];
  test('10 dk içinde aynı tutar yakalanır', () => expect(findRecentDuplicate(list, 3000000, now)).not.toBeNull());
  test('farklı tutar veya eski kayıt yakalanmaz', () => {
    expect(findRecentDuplicate(list, 3000001, now)).toBeNull();
    expect(findRecentDuplicate(list, 3000000, now + 6 * 60_000)).toBeNull();
  });
});

describe('hızlı tutarlar, iade sınırı, iptal önizlemesi, tarih, bu ay', () => {
  const q = (f: ReturnType<typeof jobFinance>) => quickAmounts(f).map((x) => `${x.key}:${x.amount}`);
  test('kapora yok (talep 0): kapora önerisi yok', () => expect(q(jobFinance(G, 0, []))).toEqual([`all:${G}`, 'half:4666020']));
  test('alınmamış kapora → eksik kapora → karşılanmış kapora', () => {
    expect(q(jobFinance(G, DEP, []))).toEqual([`deposit:${DEP}`, `all:${G}`, 'half:4666020']);
    expect(q(jobFinance(G, DEP, [p(2000000, 'kapora')]))).toEqual(['depositGap:799612', 'all:7332040', 'half:3666020']);
    expect(q(jobFinance(G, DEP, [p(3000000, 'kapora')]))).toEqual(['all:6332040', 'half:3166020']);
  });
  test('tam ödeme ve fazla ödeme: hiçbir tutar önerilmez; onaysız teklif: öneri yok', () => {
    expect(q(jobFinance(G, DEP, [p(G, 'kalan')]))).toEqual([]);
    expect(q(jobFinance(G, DEP, [p(G + 100000, 'kalan')]))).toEqual([]);
    expect(q(jobFinance(null, 0, []))).toEqual([]);
  });
  test('kalan 1 kuruş: %50 (0,50 → 1 kuruş yuvarlanır) tekrarlanmaz', () => expect(q(jobFinance(G, 0, [p(G - 1, 'ara')]))).toEqual(['all:1']));
  test('iade edilebilir tutar: bağlı geçerli iadeler düşülür; iptal edilmiş tahsilat ve iade kaydı 0', () => {
    expect(refundableOf(p(3000000, 'kapora'), [p(1000000, 'iade'), p(500000, 'iade', true)])).toBe(2000000);
    expect(refundableOf(p(3000000, 'kapora', true), [])).toBe(0);
    expect(refundableOf(p(3000000, 'iade'), [])).toBe(0);
  });
  test('iptal önizlemesi: tahsilat iptali kalanı artırır, iade iptali azaltır; fazla ödeme ayrı', () => {
    const f = jobFinance(G, DEP, [p(3000000, 'kapora'), p(500000, 'iade')]);
    expect(previewAfterVoid(f, p(3000000, 'kapora'))).toEqual({ netCollected: -500000, remaining: G + 500000, overpayment: 0 });
    expect(previewAfterVoid(f, p(500000, 'iade'))).toEqual({ netCollected: 3000000, remaining: 6332040, overpayment: 0 });
    const over = jobFinance(G, 0, [p(G, 'kalan'), p(100000, 'ara')]);
    expect(previewAfterVoid(over, p(100000, 'ara'))).toEqual({ netCollected: G, remaining: 0, overpayment: 0 });
  });
  test('tarih: bugün ve geçmiş kabul, gelecek ve geçersiz red', () => {
    expect(() => validatePaymentDay('2026-12-16', '2026-12-16')).not.toThrow();
    expect(() => validatePaymentDay('2025-01-01', '2026-12-16')).not.toThrow();
    expect(() => validatePaymentDay('2026-12-17', '2026-12-16')).toThrow(PaymentDayError);
    expect(() => validatePaymentDay('2026-13-01', '2026-12-16')).toThrow(PaymentDayError);
  });
  test('bu ay: iptaller hiç sayılmaz, iadeler düşülür; ay ve yıl sınırı', () => {
    const rows = [
      { ...p(1000000, 'ara'), day: '2026-12-31' },
      { ...p(200000, 'iade'), day: '2027-01-01' },
      { ...p(500000, 'kalan', true), day: '2027-01-05' },
      { ...p(300000, 'kapora'), day: '2027-01-31' },
    ];
    expect(monthNetCollected(rows, '2026-12')).toBe(1000000);
    expect(monthNetCollected(rows, '2027-01')).toBe(100000);
    expect(monthNetCollected(rows, '2027-02')).toBe(0);
  });
});
