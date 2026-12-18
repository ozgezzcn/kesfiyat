/**
 * Açılış dayanıklılığı: veritabanı açılamazsa sonsuz yükleme yok, veri silinmez, “Tekrar dene” çalışır.
 * expo-sqlite yerine gerçek node:sqlite veritabanı; native açılış hatası taklit edilir.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';

import { DatabaseProvider, useRepo } from './DatabaseProvider';
import type { Database } from './database';
import { createTestDatabase } from './testing/nodeDriver';

const mockOpen = jest.fn<Promise<Database>, []>();
jest.mock('./expoDriver', () => ({ openAppDatabase: () => mockOpen() }));
const noRecover = () => Promise.resolve();

function Count() {
  const ctx = useRepo();
  return <Text>{ctx.db.isClosed ? 'kapalı' : 'hazır'}</Text>;
}

function mount(timeoutMs?: number) {
  return render(
    <DatabaseProvider
      timeoutMs={timeoutMs}
      recover={noRecover}
      fallback={<Text>yükleniyor</Text>}
      renderError={(m, retry) => (
        <>
          <Text>{`hata: ${m}`}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Tekrar dene" onPress={retry} />
        </>
      )}
    >
      <Count />
    </DatabaseProvider>,
  );
}

const closers: (() => void)[] = [];
afterEach(() => {
  closers.splice(0).forEach((c) => c());
  mockOpen.mockReset();
  jest.useRealTimers();
});
function okDb() {
  const t = createTestDatabase();
  closers.push(t.close);
  return t.db;
}

test('açılış hatası → hata ekranı; Tekrar dene ile açılır (veri silinmez, yeniden oluşturulmaz)', async () => {
  mockOpen.mockRejectedValueOnce(new Error('SQLITE_CANTOPEN'));
  await mount();
  expect(await screen.findByText('hata: SQLITE_CANTOPEN')).toBeTruthy();
  const db = okDb();
  mockOpen.mockResolvedValueOnce(db);
  await fireEvent.press(screen.getByRole('button', { name: 'Tekrar dene' }));
  expect(await screen.findByText('hazır')).toBeTruthy();
  expect(mockOpen).toHaveBeenCalledTimes(2);
});

test('geçiş hatası (daha yeni şema): bağlantı kapatılır, veri silinmez, hata ekranı gösterilir', async () => {
  const db = okDb();
  await db.exec('CREATE TABLE korunacak (x INTEGER)');
  await db.exec('PRAGMA user_version = 99');
  mockOpen.mockResolvedValueOnce(db);
  await mount();
  expect(await screen.findByText(/^hata: Veritabanı şeması \(99\)/)).toBeTruthy();
  expect(db.isClosed).toBe(true);
});

test('açılış hiç dönmezse sonsuz yükleme yok: süre aşımında hata + Tekrar dene', async () => {
  jest.useFakeTimers();
  mockOpen.mockReturnValueOnce(new Promise<Database>(() => undefined));
  await mount(5_000);
  expect(screen.getByText('yükleniyor')).toBeTruthy();
  await act(async () => {
    jest.advanceTimersByTime(5_001);
  });
  expect(screen.getByText('hata: Veritabanı 5 saniye içinde açılamadı.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeTruthy();
});

test('süre aşımından sonra geç tamamlanan açılışın bağlantısı kapatılır (ikinci canlı bağlantı kalmaz)', async () => {
  jest.useFakeTimers();
  const db = okDb();
  let finish: (d: Database) => void = () => undefined;
  mockOpen.mockReturnValueOnce(new Promise<Database>((res) => (finish = res)));
  await mount(5_000);
  await act(async () => {
    jest.advanceTimersByTime(5_001);
  });
  expect(screen.getByText('hata: Veritabanı 5 saniye içinde açılamadı.')).toBeTruthy();
  await act(async () => finish(db));
  await act(async () => {
    await Promise.resolve();
  });
  expect(db.isClosed).toBe(true);
});

/** Açılış adımlarının (toparlama + veritabanı açma) aynı anda kaç kez çalıştığını sayan kontrollü sahte adımlar */
function startupProbe() {
  const log = { active: 0, max: 0, recoverCalls: 0 };
  const enter = () => {
    log.active += 1;
    log.max = Math.max(log.max, log.active);
  };
  const leave = () => {
    log.active -= 1;
  };
  const gates: (() => void)[] = [];
  const recover = () => {
    log.recoverCalls += 1;
    enter();
    return new Promise<void>((res) => gates.push(res));
  };
  mockOpen.mockImplementation(async () => {
    const db = okDb();
    leave();
    return db;
  });
  return { log, recover, release: (i: number) => gates[i]?.() };
}

function mountWith(recover: () => Promise<void>, timeoutMs: number) {
  return render(
    <DatabaseProvider
      timeoutMs={timeoutMs}
      recover={recover}
      fallback={<Text>yükleniyor</Text>}
      renderError={(m, retry) => (
        <>
          <Text>{`hata: ${m}`}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Tekrar dene" onPress={retry} />
        </>
      )}
    >
      <Count />
    </DatabaseProvider>,
  );
}

const flush = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });

test('süre aşımından sonra Tekrar dene, önceki açılış bitmeden dosyalara dokunmaz; önceki bitince açılır', async () => {
  jest.useFakeTimers();
  const p = startupProbe();
  await mountWith(p.recover, 5_000);
  await act(async () => {
    jest.advanceTimersByTime(5_001);
  });
  expect(screen.getByText(/^hata: /)).toBeTruthy();
  // Kullanıcı Tekrar dene'ye basar; ilk açılış (toparlama) hâlâ sürüyor
  await fireEvent.press(screen.getByRole('button', { name: 'Tekrar dene' }));
  await flush();
  expect(p.log.recoverCalls).toBe(1);
  expect(mockOpen).toHaveBeenCalledTimes(0);
  // İlk açılış geç tamamlanır: bağlantısı kapatılır, ardından ikinci deneme sırayla çalışır
  p.release(0);
  await flush();
  expect(p.log.recoverCalls).toBe(2);
  p.release(1);
  await flush();
  expect(await screen.findByText('hazır')).toBeTruthy();
  expect(p.log.max).toBe(1);
  expect(mockOpen).toHaveBeenCalledTimes(2);
  const first = await (mockOpen.mock.results[0]?.value as Promise<Database>);
  const second = await (mockOpen.mock.results[1]?.value as Promise<Database>);
  expect(first.isClosed).toBe(true);
  expect(second.isClosed).toBe(false);
});

test('önceki açılış hiç bitmezse Tekrar dene sonsuz yükleme göstermez, açık hata verir; bitince yeniden deneme çalışır', async () => {
  jest.useFakeTimers();
  const p = startupProbe();
  await mountWith(p.recover, 5_000);
  await act(async () => {
    jest.advanceTimersByTime(5_001);
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Tekrar dene' }));
  await act(async () => {
    jest.advanceTimersByTime(5_001);
  });
  expect(screen.getByText(/^hata: Önceki açılış denemesi hâlâ sürüyor/)).toBeTruthy();
  expect(p.log.recoverCalls).toBe(1);
  // Asılı kalan açılış sonunda biter → sonraki Tekrar dene normal açılır
  p.release(0);
  await flush();
  await fireEvent.press(screen.getByRole('button', { name: 'Tekrar dene' }));
  await flush();
  p.release(1);
  await flush();
  p.release(2);
  await flush();
  expect(await screen.findByText('hazır')).toBeTruthy();
  expect(p.log.max).toBe(1);
});
