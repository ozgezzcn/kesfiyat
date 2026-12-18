/**
 * Teklif detayı: kaynak ölçü değişikliği kartı ve aksiyonları (gerçek SQLite). Cihaz sunumu ayrıca denenmelidir.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { RepoProvider } from '../../database/DatabaseProvider';
import { migrate } from '../../database/migrations';
import type { RepoContext } from '../../database/repositories/context';
import { addPhoto, createCustomer, createJob } from '../../database/repositories/core';
import { addMeasurementItem } from '../../database/repositories/measureQuote';
import { applyMeasurementChanges } from '../../database/repositories/photos';
import { quoteItems } from '../../database/repositories/quotes';
import { createTestDatabase } from '../../database/testing/nodeDriver';
import { calcLine, itemSource, type LineDraft } from '../../domain/quotes/fromMeasurement';
import { fixedClock } from '../../utils/clock';
import { QuoteDetailScreen } from './QuoteDetailScreen';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) } }));
jest.mock('../../database/expoDriver', () => ({ openAppDatabase: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
const m = (valueMm: number) => ({ id: 'a', x1: 1, y1: 1, x2: 100, y2: 1, valueMm, unit: 'cm' as const, label: 'Tezgâh boyu' });
let ctx: RepoContext;
let close: () => void;
let quoteId = '';

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
  await migrate(t.db);
  await createCustomer(ctx, { id: 'c', name: 'Test' });
  await createJob(ctx, { id: 'j1', customerId: 'c', title: 'Mutfak' });
  await addPhoto(ctx, { id: 'p1', jobId: 'j1', relativePath: 'photos/j1/p1/original.jpg', title: 'Fotoğraf 1', width: 4000, height: 3000 });
  await applyMeasurementChanges(ctx, 'p1', { upserts: [m(4200)], removals: [] });
  const d: LineDraft = { mode: 'length', primary: { id: 'a', photoId: 'p1', valueMm: 4200, unit: 'cm', label: 'Tezgâh boyu' }, unitPrice: 350_000 };
  const c = calcLine(d);
  if (!c.ok) throw new Error(c.message);
  const r = await addMeasurementItem(ctx, { jobId: 'j1', description: 'Mutfak tezgâhı', unitPrice: 350_000, qtyMicro: c.value.qtyMicro, source: itemSource(d, c.value) });
  if (r.status !== 'added') throw new Error('eklenmedi');
  quoteId = r.quoteId;
  jest.clearAllMocks();
});
afterEach(() => close());

const mount = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <RepoProvider ctx={ctx}>
        <QuoteDetailScreen quoteId={quoteId} />
      </RepoProvider>
    </SafeAreaProvider>,
  );

test('kalem ve toplamlar görünür; kaleme dokununca düzenleme açılır', async () => {
  await mount();
  await screen.findByText('Mutfak tezgâhı');
  expect(screen.getByText('4,20 m × 3.500,00 ₺')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(/Mutfak tezgâhı.*Düzenle/));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/quote/item/[id]', params: { id: expect.any(String) } });
});

test('420 → 450 cm: uyarı önceki/güncel/eski/yeni toplamı gösterir; Güncelle 15.750,00 ₺ yapar', async () => {
  await applyMeasurementChanges(ctx, 'p1', { upserts: [m(4500)], removals: [] });
  await mount();
  await screen.findByText('Kaynak ölçü değişti');
  const body = screen.getByText(/Önceki:/);
  expect(body).toHaveTextContent(/Önceki: 420 cm/);
  expect(body).toHaveTextContent(/Güncel: 450 cm/);
  expect(body).toHaveTextContent(/Eski toplam: 14\.700,00 ₺/);
  expect(body).toHaveTextContent(/Yeni toplam: 15\.750,00 ₺/);
  await fireEvent.press(screen.getByText('Güncelle'));
  await waitFor(async () => expect((await quoteItems(ctx.db, quoteId))[0].qty_micro).toBe(4_500_000));
});

test('Mevcut değeri koru: kalem değişmez, uyarı kaybolur', async () => {
  await applyMeasurementChanges(ctx, 'p1', { upserts: [m(4500)], removals: [] });
  await mount();
  await fireEvent.press(await screen.findByText('Mevcut değeri koru'));
  await waitFor(async () => expect((await quoteItems(ctx.db, quoteId))[0].source_json).toContain('"ackMm":[4500]'));
  expect((await quoteItems(ctx.db, quoteId))[0].qty_micro).toBe(4_200_000);
});
