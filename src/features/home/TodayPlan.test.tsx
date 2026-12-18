/**
 * Bugünün planı zaman akışı (gerçek SQLite, örnek veri: 08:30 keşif tamamlandı, 11:00 montaj, 15:30 keşif).
 * Saat yerel "HH:MM" olarak verilir; saat dilimi dönüşümü yapılmaz.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { RepoProvider } from '../../database/DatabaseProvider';
import { migrate } from '../../database/migrations';
import type { RepoContext } from '../../database/repositories/context';
import { listDayPlan } from '../../database/repositories/schedule';
import { createTestDatabase } from '../../database/testing/nodeDriver';
import { SAMPLE_TODAY, seedSampleData } from '../../dev/sampleData';
import { fixedClock } from '../../utils/clock';
import { TodayPlan } from './TodayPlan';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));
jest.mock('../../database/expoDriver', () => ({ openAppDatabase: jest.fn() }));
jest.mock('../contact/contactActions', () => ({ callPhone: jest.fn(), openMaps: jest.fn(), openWhatsApp: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
let ctx: RepoContext;
let close: () => void;

beforeEach(async () => {
  const t = createTestDatabase();
  close = t.close;
  // Saat 10:00 (yerel) gibi davranmak için plan saatleri doğrudan "now" ile verilir; DB saati yalnızca kayıt zamanı.
  ctx = { db: t.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
  await migrate(t.db);
  jest.clearAllMocks();
});
afterEach(() => close());

const mount = async (time: string) => {
  const items = await listDayPlan(ctx, SAMPLE_TODAY);
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <RepoProvider ctx={ctx}>
        <TodayPlan items={items} day={SAMPLE_TODAY} now={{ day: SAMPLE_TODAY, time }} />
      </RepoProvider>
    </SafeAreaProvider>,
  );
};

test('gerçek boş durum: sahte etkinlik yok', async () => {
  await mount('10:00');
  expect(screen.getByText('Bugün planlı keşif veya montaj yok')).toBeTruthy();
});

describe('örnek gün', () => {
  beforeEach(async () => {
    await seedSampleData(ctx);
  });

  test('saat sıralı; 10:00 iken SIRADAKİ 11:00 montaj; tamamlanan işaretli', async () => {
    await mount('10:00');
    const times = screen.getAllByText(/^\d\d:\d\d$/).map((n) => n.props.children as string);
    expect(times).toEqual(['08:30', '11:00', '15:30']);
    expect(screen.getAllByText('SIRADAKİ')).toHaveLength(1);
    expect(screen.getByLabelText(/^11:00, Montaj, .*SIRADAKİ$/)).toBeTruthy();
    expect(screen.getByLabelText(/^08:30, Keşif, .*Tamamlandı$/)).toBeTruthy();
  });

  test('saat 12:00: montajın saati geçti, SIRADAKİ 15:30 keşif', async () => {
    await mount('12:00');
    expect(screen.getByLabelText(/^11:00, Montaj, .*Gecikti$/)).toBeTruthy();
    expect(screen.getByLabelText(/^15:30, Keşif, .*SIRADAKİ$/)).toBeTruthy();
  });

  test('İşe git iş detayını açar; Tamamla planı kapatır (iş durumu değişmez)', async () => {
    await mount('10:00');
    const jobBefore = await ctx.db.get<{ status: string }>("SELECT status FROM jobs WHERE id = 'j35'");
    await fireEvent.press(screen.getAllByLabelText(/: işe git$/)[0]);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/job/[id]', params: { id: 'j35' } });
    await fireEvent.press(screen.getByLabelText(/^Montaj tamamlandı olarak işaretle/));
    await waitFor(async () => expect((await listDayPlan(ctx, SAMPLE_TODAY)).find((e) => e.job_id === 'j35')?.status).toBe('done'));
    expect(await ctx.db.get<{ status: string }>("SELECT status FROM jobs WHERE id = 'j35'")).toEqual(jobBefore);
  });
});

describe('gecikme ayrımı', () => {
  beforeEach(async () => {
    await seedSampleData(ctx);
  });

  test('saati geçmiş ve tamamlanmamış plan "Gecikti"; gelecekteki ilk plan SIRADAKİ kalır', async () => {
    await mount('16:00');
    expect(screen.getByLabelText(/^11:00, Montaj, .*Gecikti$/)).toBeTruthy();
    expect(screen.getByLabelText(/^15:30, Keşif, .*Gecikti$/)).toBeTruthy();
    expect(screen.queryByText('SIRADAKİ')).toBeNull();
    // tamamlanan gecikmiş sayılmaz
    expect(screen.getByLabelText(/^08:30, Keşif, .*Tamamlandı$/)).toBeTruthy();
  });

  test('saatsiz plana yapay gecikme atanmaz', async () => {
    await ctx.db.run("UPDATE job_events SET time = NULL WHERE job_id = 'j42'");
    await mount('23:00');
    expect(screen.getByLabelText(/^Saat yok, Keşif, Banyo dolabı/).props.accessibilityLabel).not.toMatch(/Gecikti/);
    expect(screen.getByLabelText(/^Saat yok, Keşif, Banyo dolabı.*SIRADAKİ$/)).toBeTruthy();
  });
});
