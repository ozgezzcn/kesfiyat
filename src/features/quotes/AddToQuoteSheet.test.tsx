/**
 * Bileşen + gerçek SQLite (node:sqlite) testi. Yerel sayfa sunumu, klavye ve güvenli alan cihazda ayrıca denenmelidir.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { RepoProvider } from '../../database/DatabaseProvider';
import { migrate } from '../../database/migrations';
import type { RepoContext } from '../../database/repositories/context';
import { addPhoto, createCustomer, createJob } from '../../database/repositories/core';
import { applyMeasurementChanges } from '../../database/repositories/photos';
import { quoteItems } from '../../database/repositories/quotes';
import { createTestDatabase } from '../../database/testing/nodeDriver';
import { usePreferences } from '../../store/preferences';
import { fixedClock } from '../../utils/clock';
import { AddToQuoteSheet } from './AddToQuoteSheet';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) } }));
// Uygulama veritabanı açıcısı (expo-sqlite yerel modülü) yerine gerçek node:sqlite test veritabanı verilir.
jest.mock('../../database/expoDriver', () => ({ openAppDatabase: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
let ctx: RepoContext;
let close: () => void;

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  ctx = { db: t.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
  await migrate(t.db);
  await createCustomer(ctx, { id: 'c', name: 'Test' });
  await createJob(ctx, { id: 'j1', customerId: 'c', title: 'Mutfak' });
  await addPhoto(ctx, { id: 'p1', jobId: 'j1', relativePath: 'photos/j1/p1/original.jpg', title: 'Fotoğraf 1', width: 4000, height: 3000 });
  await applyMeasurementChanges(ctx, 'p1', {
    upserts: [
      { id: 'a', x1: 1, y1: 1, x2: 100, y2: 1, valueMm: 4200, unit: 'cm', label: 'Tezgâh boyu' },
      { id: 'b', x1: 1, y1: 9, x2: 100, y2: 9, valueMm: 900, unit: 'cm', label: 'Tezgâh derinliği' },
    ],
    removals: [],
  });
  jest.clearAllMocks();
});
afterEach(() => close());

const mount = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <RepoProvider ctx={ctx}>
        <AddToQuoteSheet measurementId="a" />
      </RepoProvider>
    </SafeAreaProvider>,
  );

const items = async () => {
  const q = await ctx.db.get<{ id: string }>("SELECT id FROM quotes WHERE job_id = 'j1' AND status = 'taslak'");
  return q ? quoteItems(ctx.db, q.id) : [];
};

describe('Teklife ekle sayfası', () => {
  test('metre: kaynak ve formül görünür; fiyat yokken eklenmez; 3.500 girilince kalem yazılır', async () => {
    await mount();
    expect(await screen.findByText('Tezgâh boyu · 420 cm')).toBeTruthy();
    expect(screen.getByText('420 cm → 4,20 m')).toBeTruthy();
    expect(screen.getByText('KDV hariç')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Teklife ekle'));
    expect(screen.getByText('Birim fiyatı girin.')).toBeTruthy();
    expect(await items()).toEqual([]);
    await fireEvent.changeText(screen.getByLabelText('Kalem adı'), 'Mutfak tezgâhı');
    await fireEvent.changeText(screen.getByLabelText('Birim fiyat'), '3.500');
    await fireEvent.press(screen.getByLabelText('Teklife ekle'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect((await items()).map((i) => [i.description, i.qty_milli, i.unit, i.unit_price])).toEqual([['Mutfak tezgâhı', 4200, 'm', 350000]]);
    expect(usePreferences.getState().toast?.text).toMatch(/taslağına eklendi · 14\.700,00/);
  });

  test('m²: ikinci ölçü seçilmeden eklenmez; seçilince 3,78 m² ve 13.230,00 ₺', async () => {
    await mount();
    await screen.findByText('Tezgâh boyu · 420 cm');
    await fireEvent.press(screen.getByLabelText('m²'));
    await fireEvent.changeText(screen.getByLabelText('Birim fiyat'), '3500');
    await fireEvent.press(screen.getByLabelText('Teklife ekle'));
    expect(screen.getByText('İkinci ölçüyü seçin.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Tezgâh derinliği · 90 cm, Fotoğraf 1'));
    expect(screen.getByText('4,20 m × 0,90 m = 3,78 m²')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Teklife ekle'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    const [it] = await items();
    expect([it.qty_milli, it.unit, JSON.parse(it.source_json ?? '').measurementIds]).toEqual([3780, 'm²', ['a', 'b']]);
  });

  test('elle miktar: rozet görünür, "Ölçüden tekrar hesapla" geri alır; kaynak ölçü değişmez', async () => {
    await mount();
    await screen.findByText('Tezgâh boyu · 420 cm');
    await fireEvent.changeText(screen.getByLabelText('Teklifte kullanılacak miktar'), '4,50');
    expect(screen.getByText(/Elle değiştirildi · ölçülen 4,20 m/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Ölçüden tekrar hesapla'));
    expect(screen.queryByText(/Elle değiştirildi/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Teklifte kullanılacak miktar'), '4,50');
    await fireEvent.changeText(screen.getByLabelText('Birim fiyat'), '3500');
    await fireEvent.press(screen.getByLabelText('Teklife ekle'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    const [it] = await items();
    expect(it.qty_milli).toBe(4500);
    expect(JSON.parse(it.source_json ?? '')).toMatchObject({ calcQtyMilli: 4200, manualQtyMilli: 4500 });
    expect(await ctx.db.get("SELECT value_mm FROM measurements WHERE id = 'a'")).toEqual({ value_mm: 4200 });
  });

  test('adet: varsayılan 1, artır → 3; tam sayı olmayan reddedilir', async () => {
    await mount();
    await screen.findByText('Tezgâh boyu · 420 cm');
    await fireEvent.press(screen.getByLabelText('Adet'));
    expect(screen.getByLabelText('Adet sayısı').props.value).toBe('1');
    await fireEvent.changeText(screen.getByLabelText('Adet sayısı'), '2,5');
    expect(screen.getByText('Adet tam sayı olmalı.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Adet sayısı'), '1');
    await fireEvent.press(screen.getByLabelText('Artır'));
    await fireEvent.press(screen.getByLabelText('Artır'));
    await fireEvent.changeText(screen.getByLabelText('Birim fiyat'), '2500');
    await fireEvent.press(screen.getByLabelText('Teklife ekle'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    const [it] = await items();
    expect([it.qty_milli, it.unit, it.unit_price]).toEqual([3000, 'adet', 250000]);
  });

  test('mükerrer kalemde onay istenir', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await mount();
    await screen.findByText('Tezgâh boyu · 420 cm');
    await fireEvent.changeText(screen.getByLabelText('Birim fiyat'), '100');
    await fireEvent.press(screen.getByLabelText('Teklife ekle'));
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByLabelText('Teklife ekle'));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('Bu ölçüden kalem var', expect.any(String), expect.any(Array)));
    expect(await items()).toHaveLength(1);
    spy.mockRestore();
  });
});
