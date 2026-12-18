/**
 * Tahsilat paneli (gerçek SQLite, örnek senaryo İŞ-2026-041: 93.320,40 / kapora talebi 27.996,12 / alınan 30.000).
 * Web/Node ortamında RN bileşen testi; native klavye ve sheet davranışı cihazda ayrıca denenmelidir.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { RepoProvider } from '../../database/DatabaseProvider';
import { migrate } from '../../database/migrations';
import type { RepoContext } from '../../database/repositories/context';
import { getJobFinance } from '../../database/repositories/finance';
import { getPaymentFormData, recordPayment, voidPayment } from '../../database/repositories/payments';
import { createTestDatabase } from '../../database/testing/nodeDriver';
import { formatMoney } from '../../domain/money/money';
import { SAMPLE_TODAY, seedSampleData } from '../../dev/sampleData';
import { usePreferences } from '../../store/preferences';
import { fixedClock } from '../../utils/clock';
import { PaymentForm } from './PaymentForm';
import { VoidPaymentScreen } from './VoidPaymentScreen';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) }, usePreventRemove: () => jest.fn() }));
jest.mock('../../database/expoDriver', () => ({ openAppDatabase: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
let ctx: RepoContext;
let close: () => void;

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
  await migrate(t.db);
  await seedSampleData(ctx);
  usePreferences.setState({ toast: null });
  jest.clearAllMocks();
});
afterEach(() => close());

const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <RepoProvider ctx={ctx}>{node}</RepoProvider>
  </SafeAreaProvider>
);

async function mountForm(jobId = 'j41', refundOf?: string) {
  const data = await getPaymentFormData(ctx, jobId);
  if (!data) throw new Error('iş yok');
  return render(wrap(<PaymentForm data={data} today={SAMPLE_TODAY} onReload={jest.fn()} initialRefundOf={refundOf} />));
}

const remainingShown = () => screen.getByLabelText(/^Kaydedince kalan/);

test('bakiye satırları ve kapora karşılandığı için kapora önerisi yok', async () => {
  await mountForm();
  expect(screen.getByText(formatMoney(9_332_040))).toBeTruthy();
  expect(screen.getByText(formatMoney(2_799_612))).toBeTruthy();
  expect(screen.getAllByText(formatMoney(6_332_040)).length).toBeGreaterThan(0);
  expect(screen.queryByText(/Alınmamış kapora|Eksik kapora/)).toBeNull();
  expect(screen.getByText(`Kalanın tamamı · ${formatMoney(6_332_040)}`)).toBeTruthy();
  expect(screen.getByText(`Kalanın %50’si · ${formatMoney(3_166_020)}`)).toBeTruthy();
});

test('canlı kalan: 10.000,00 yazınca kaydedince kalan 53.320,40 olur', async () => {
  await mountForm();
  await fireEvent.changeText(screen.getByLabelText('Tutar'), '10.000,00');
  expect(remainingShown()).toHaveTextContent(formatMoney(5_332_040));
});

test('hatalı tutar: kaydetmez, Türkçe hata gösterir', async () => {
  await mountForm();
  await fireEvent.changeText(screen.getByLabelText('Tutar'), '12,345');
  await fireEvent.press(screen.getByText('Tahsilatı kaydet'));
  expect(screen.getAllByText(/kuruş|geçerli|tutar/i).length).toBeGreaterThan(0);
  expect((await getJobFinance(ctx, 'j41')).finance.netCollected).toBe(3_000_000);
  expect(router.back).not.toHaveBeenCalled();
});

test('hızlı tutar "Kalanın tamamı" → kaydet: borç kapanır, commit sonrası geri döner ve bildirim gösterir', async () => {
  await mountForm();
  await fireEvent.press(screen.getByText(`Kalanın tamamı · ${formatMoney(6_332_040)}`));
  expect(remainingShown()).toHaveTextContent(formatMoney(0));
  await fireEvent.press(screen.getByText('Tahsilatı kaydet'));
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  const { finance } = await getJobFinance(ctx, 'j41');
  expect(finance).toMatchObject({ netCollected: 9_332_040, remaining: 0, overpayment: 0 });
  expect((await getPaymentFormData(ctx, 'j41'))!.payments.find((p) => p.amount === 6_332_040)?.kind).toBe('kalan');
  expect(usePreferences.getState().toast?.text).toMatch(/Tahsilat kaydedildi/);
});

test('fazla ödeme: açık onay olmadan kaydedilmez; onayla kaydedilir', async () => {
  await mountForm();
  await fireEvent.changeText(screen.getByLabelText('Tutar'), '70.000');
  expect(screen.getByText(`${formatMoney(667_960)} fazla ödeme`)).toBeTruthy();
  await fireEvent.press(screen.getByText('Fazla ödemeyle kaydet'));
  expect(screen.getByText('Kaydetmek için yukarıdaki uyarıyı onaylayın.')).toBeTruthy();
  expect((await getJobFinance(ctx, 'j41')).finance.netCollected).toBe(3_000_000);
  await fireEvent.press(screen.getByText('Fazla ödeme olarak kaydetmeyi onaylıyorum'));
  await fireEvent.press(screen.getByText('Fazla ödemeyle kaydet'));
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  expect((await getJobFinance(ctx, 'j41')).finance.overpayment).toBe(667_960);
});

test('kapora alınmamış işte "Alınmamış kapora" önerilir', async () => {
  const data = await getPaymentFormData(ctx, 'j41');
  const p = data!.payments.find((x) => x.kind === 'kapora');
  await voidPayment(ctx, p!.id, 'Test');
  await mountForm();
  expect(screen.getByText(`Alınmamış kapora · ${formatMoney(2_799_612)}`)).toBeTruthy();
});

test('iade: seçili tahsilattan iade edilebilir tutar aşılırsa engellenir; tamamı iade edilir', async () => {
  const data = await getPaymentFormData(ctx, 'j41');
  const p = data!.payments.find((x) => x.kind === 'kapora')!;
  await mountForm('j41', p.id);
  expect(screen.getByText('İadeyi kaydet')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('İade tutarı'), '40.000');
  expect(screen.getByText(`En fazla ${formatMoney(3_000_000)} iade edilebilir.`)).toBeTruthy();
  await fireEvent.press(screen.getByText(`Tamamı · ${formatMoney(3_000_000)}`));
  await fireEvent.press(screen.getByText('İadeyi kaydet'));
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  expect((await getJobFinance(ctx, 'j41')).finance).toMatchObject({ netCollected: 0, remaining: 9_332_040 });
});

test('panel açıkken bakiye değişirse (eşzamanlı kayıt) kayıt yapılmaz, güncel durum istenir', async () => {
  const onReload = jest.fn();
  const data = await getPaymentFormData(ctx, 'j41');
  await render(wrap(<PaymentForm data={data!} today={SAMPLE_TODAY} onReload={onReload} />));
  await recordPayment(ctx, { jobId: 'j41', requestId: 'other', kind: 'ara', method: 'nakit', amount: 100_000, day: SAMPLE_TODAY, seen: { total: 9_332_040, netCollected: 3_000_000 }, confirmOverpayment: false });
  await fireEvent.changeText(screen.getByLabelText('Tutar'), '5.000');
  await fireEvent.press(screen.getByText('Tahsilatı kaydet'));
  await waitFor(() => expect(onReload).toHaveBeenCalled());
  expect(router.back).not.toHaveBeenCalled();
  expect((await getJobFinance(ctx, 'j41')).finance.netCollected).toBe(3_100_000);
});

describe('gerekçeli iptal', () => {
  test('gerekçe ve onay olmadan iptal edilmez; işlem sonrası bakiye önceden gösterilir', async () => {
    const data = await getPaymentFormData(ctx, 'j41');
    const p = data!.payments.find((x) => x.kind === 'kapora')!;
    await render(wrap(<VoidPaymentScreen id={p.id} />));
    await screen.findByText('İptal sonrası');
    expect(screen.getAllByText(formatMoney(9_332_040)).length).toBeGreaterThan(0);
    await fireEvent.press(screen.getAllByText('İptal et').at(-1)!);
    expect(screen.getByText('İptal gerekçesini yazın veya seçin.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Mükerrer kayıt'));
    await fireEvent.press(screen.getByText('Kaydın silinmeyeceğini, iptal edildi olarak kalacağını anladım'));
    await fireEvent.press(screen.getAllByText('İptal et').at(-1)!);
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    const d = await getPaymentFormData(ctx, 'j41');
    expect(d!.payments.find((x) => x.id === p.id)).toMatchObject({ voided: 1, void_reason: 'Mükerrer kayıt' });
  });
});

test('tür elle seçilmediyse: kısmi tutar "Ara ödeme", kalanı kapatan tutar "Kalan ödeme" kaydedilir', async () => {
  await mountForm();
  await fireEvent.changeText(screen.getByLabelText('Tutar'), '10.000');
  expect(screen.getByRole('radio', { name: 'Ara ödeme', checked: true })).toBeTruthy();
  await fireEvent.press(screen.getByText('Tahsilatı kaydet'));
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  const data = await getPaymentFormData(ctx, 'j41');
  expect(data!.payments.find((p) => p.amount === 1_000_000)?.kind).toBe('ara');
});

test('doğrudan bağlantıyla açılan formda kayıt: GO_BACK yerine iş detayına geçer', async () => {
  (router.canGoBack as jest.Mock).mockReturnValueOnce(false);
  await mountForm();
  await fireEvent.changeText(screen.getByLabelText('Tutar'), '1.000');
  await fireEvent.press(screen.getByText('Tahsilatı kaydet'));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith({ pathname: '/job/[id]', params: { id: 'j41' } }));
  expect(router.back).not.toHaveBeenCalled();
});
