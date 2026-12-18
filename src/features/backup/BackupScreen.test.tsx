/**
 * Yedekleme ekranı (RN bileşen testi, gerçek SQLite dosyası + gerçek disk; Node). Sistem paylaşım penceresi ve
 * dosya seçici SAHTE (mock): native pencereler bu testin kapsamı dışında.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createBackup } from '../../backup/createBackup';
import type { BackupSource } from '../../backup/restore';
import type { BackupDevice } from '../../backup/service';
import { dumpAll, openLiveApp, seedFull, type LiveApp } from '../../backup/testing/fixtures';
import { nodePlatform, tempRoot } from '../../backup/testing/nodePlatform';
import type { BackupPlatform } from '../../backup/types';
import { RepoProvider, type DataControl } from '../../database/DatabaseProvider';
import type { RepoContext } from '../../database/repositories/context';
import { usePreferences } from '../../store/preferences';
import { BackupScreen } from './BackupScreen';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) }, usePreventRemove: jest.fn() }));
jest.mock('../../database/expoDriver', () => ({ openAppDatabase: jest.fn() }));
const mockEnv: { platform: BackupPlatform | null; device: BackupDevice | null } = { platform: null, device: null };
jest.mock('../../backup/expoPlatform', () => ({
  appBackupPlatform: () => mockEnv.platform,
  get appBackupDevice() {
    return mockEnv.device;
  },
}));

jest.setTimeout(30_000);
const metrics = { frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
const roots: string[] = [];
const apps: LiveApp[] = [];
let app: LiveApp;
let device: { pickBackupFile: jest.Mock; canShare: jest.Mock; shareFile: jest.Mock; simulated: boolean };

beforeEach(async () => {
  const r = tempRoot('ui');
  roots.push(r);
  app = await openLiveApp(r);
  apps.push(app);
  await seedFull(app);
  mockEnv.platform = nodePlatform(r);
  device = { pickBackupFile: jest.fn(async () => null), canShare: jest.fn(async () => true), shareFile: jest.fn(async () => undefined), simulated: false };
  mockEnv.device = device;
  usePreferences.setState({ toast: null });
});
afterEach(() => {
  apps.splice(0).forEach((a) => a.dispose());
  roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true }));
});

function mount(ctx: RepoContext = app.ctx, control?: DataControl) {
  const c: DataControl = control ?? { live: () => app.live, reload: jest.fn(async () => undefined) };
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <RepoProvider ctx={ctx} control={c}>
        <BackupScreen />
      </RepoProvider>
    </SafeAreaProvider>,
  );
}

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));

test('özet: son yedek yok, sayılar ve yaklaşık boyut', async () => {
  await mount();
  expect(await screen.findByText('Henüz yedek alınmadı')).toBeTruthy();
  expect(screen.getByLabelText('Müşteri: 2')).toBeTruthy();
  expect(screen.getByLabelText('İş: 2')).toBeTruthy();
  expect(screen.getByLabelText('Fotoğraf kaydı: 3')).toBeTruthy();
  expect(screen.getByLabelText('Orijinali cihazda olan fotoğraf: 3')).toBeTruthy();
  expect(screen.getByLabelText('Eksik orijinal fotoğraf: 0')).toBeTruthy();
  expect(screen.getByLabelText(/^Yaklaşık boyut: [\d,]+ MB$/)).toBeTruthy();
});

test('yedek oluştur → başarı; gizlilik uyarısı paylaşımdan ÖNCE; paylaşım penceresi “kaydedildi” sayılmaz', async () => {
  await mount();
  await screen.findByLabelText('Müşteri: 2', {}, { timeout: 10_000 });
  await press('Yedek oluştur');
  expect(await screen.findByText('Yedek oluşturuldu ve doğrulandı', {}, { timeout: 15_000 })).toBeTruthy();
  expect(screen.getByText('Henüz dışa kaydedilmedi')).toBeTruthy();
  await press('Dışa aktar / kaydet');
  expect(screen.getByText('Yedek dosyası şifreli değildir')).toBeTruthy();
  expect(device.shareFile).not.toHaveBeenCalled();
  await press('Anladım, dışa aktar');
  await waitFor(() => expect(device.shareFile).toHaveBeenCalledTimes(1));
  expect(await screen.findByText('Yedeği güvenli bir yere kaydettiniz mi?')).toBeTruthy();
  await press('Hayır / emin değilim');
  expect(screen.getByText('Henüz dışa kaydedilmedi')).toBeTruthy();
  await press('Dışa aktar / kaydet');
  await press('Anladım, dışa aktar');
  await screen.findByText('Evet, kaydettim');
  await press('Evet, kaydettim');
  expect(await screen.findByText('Dışa kaydedildi (sizin onayınızla)')).toBeTruthy();
});

test('çift dokunma: ilk dokunuştan sonra düğme işlem bitene kadar yok, tek yedek oluşur (eşzamanlı ikinci istek servis testinde BUSY)', async () => {
  await mount();
  await screen.findByLabelText('Müşteri: 2', {}, { timeout: 10_000 });
  await press('Yedek oluştur');
  expect(screen.queryByRole('button', { name: 'Yedek oluştur' })).toBeNull();
  await screen.findByText('Yedek oluşturuldu ve doğrulandı', {}, { timeout: 15_000 });
  expect(mockEnv.platform?.fs.list('backups').filter((n) => n.endsWith('.kesfiyat'))).toHaveLength(1);
});

test('dosya seçimi iptal: ana görünümde kalır', async () => {
  await mount();
  await screen.findByLabelText('Müşteri: 2', {}, { timeout: 10_000 });
  await press('Yedekten geri yükle');
  await waitFor(() => expect(device.pickBackupFile).toHaveBeenCalled());
  expect(screen.getByRole('button', { name: 'Yedek oluştur' })).toBeTruthy();
});

test('geçersiz yedek: açık hata, mevcut veri değişmedi', async () => {
  const bad = tempRoot('ui-bad');
  roots.push(bad);
  writeFileSync(`${bad}/x.kesfiyat`, Buffer.alloc(4096, 3));
  const p = nodePlatform(bad);
  device.pickBackupFile.mockResolvedValue({ name: 'x.kesfiyat', size: 4096, open: () => p.fs.openRead('x.kesfiyat') } satisfies BackupSource);
  await mount();
  await screen.findByLabelText('Müşteri: 2', {}, { timeout: 10_000 });
  await press('Yedekten geri yükle');
  expect(await screen.findByText('Geçersiz yedek dosyası')).toBeTruthy();
  expect(screen.getByText('Mevcut verileriniz değişmedi.')).toBeTruthy();
});

test('geri yükleme: önizleme → açık onay (işaretlenmeden düğme pasif) → tamamlandı; bağlantı yeniden açılır', async () => {
  // kaynak: başka bir telefondaki yedek
  const srcRoot = tempRoot('ui-src');
  roots.push(srcRoot);
  const other = await openLiveApp(srcRoot);
  apps.push(other);
  await seedFull(other);
  await other.ctx.db.run("UPDATE customers SET name = 'Yeni Telefondaki Ad' WHERE id = 'c1'");
  const sp = nodePlatform(srcRoot);
  const b = await createBackup({ platform: sp, live: other.ctx.db, now: () => new Date(2026, 11, 15, 9, 30) });
  device.pickBackupFile.mockResolvedValue({ name: b.fileName, size: b.size, open: () => sp.fs.openRead(b.path) } satisfies BackupSource);
  const reload = jest.fn(async () => undefined);
  await mount(app.ctx, { live: () => app.live, reload });
  await screen.findByLabelText('Müşteri: 2', {}, { timeout: 10_000 });
  await press('Yedekten geri yükle');
  expect(await screen.findByText('Yedek dosyası doğrulandı', {}, { timeout: 15_000 })).toBeTruthy();
  expect(screen.getByLabelText('Yedek tarihi: 15 Aralık 2026, 09:30')).toBeTruthy();
  expect(screen.getByLabelText('Firma: Örnek Cam Balkon')).toBeTruthy();
  expect(screen.getAllByText('Mevcut verileriniz seçilen yedekteki verilerle değiştirilecek.').length).toBe(1);
  await press('Devam et');
  const go = screen.getByRole('button', { name: 'Değiştir ve geri yükle' });
  expect(go).toBeDisabled();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Mevcut verilerin değiştirileceğini anladım' }));
  expect(screen.getByRole('button', { name: 'Değiştir ve geri yükle' })).toBeEnabled();
  await press('Değiştir ve geri yükle');
  expect(await screen.findByText('Geri yükleme tamamlandı', {}, { timeout: 20_000 })).toBeTruthy();
  expect(reload).toHaveBeenCalledTimes(1);
  expect(app.ctx.db.isClosed).toBe(true);
  const re = await openLiveApp(app.root);
  apps.push(re);
  expect(await dumpAll(re.ctx.db)).toEqual(await dumpAll(other.ctx.db));
});

test('eksik orijinalle yedek: yeşil tam başarı YOK, amber kısmi uyarı ve ayrı sayılar; ana ekranda kalıcı', async () => {
  rmSync(join(app.root, 'photos/j1/p2/original.jpg'));
  await mount();
  expect(await screen.findByLabelText('Eksik orijinal fotoğraf: 1', {}, { timeout: 10_000 })).toBeTruthy();
  await press('Yedek oluştur');
  expect(await screen.findByText('Yedek eksik dosyalarla oluşturuldu.', {}, { timeout: 15_000 })).toBeTruthy();
  expect(screen.queryByText('Yedek oluşturuldu ve doğrulandı')).toBeNull();
  expect(screen.getByLabelText('Fotoğraf kaydı: 3')).toBeTruthy();
  expect(screen.getByLabelText('Yedeklenen orijinal fotoğraf: 2')).toBeTruthy();
  expect(screen.getByLabelText('Eksik orijinal fotoğraf: 1')).toBeTruthy();
  await press('Bitti');
  expect(await screen.findByText('Son yedek eksik dosyalarla oluşturuldu.', {}, { timeout: 10_000 })).toBeTruthy();
});

test('eksik yedekten geri yükleme: önizleme uyarısı, onayda ikinci açık onay zorunlu, sonuçta eksik sayısı', async () => {
  const srcRoot = tempRoot('ui-srcp');
  roots.push(srcRoot);
  const other = await openLiveApp(srcRoot);
  apps.push(other);
  await seedFull(other);
  rmSync(join(srcRoot, 'photos/j1/p1/original.jpg'));
  const sp = nodePlatform(srcRoot);
  const b = await createBackup({ platform: sp, live: other.ctx.db });
  device.pickBackupFile.mockResolvedValue({ name: b.fileName, size: b.size, open: () => sp.fs.openRead(b.path) } satisfies BackupSource);
  await mount();
  await screen.findByLabelText('Müşteri: 2', {}, { timeout: 10_000 });
  await press('Yedekten geri yükle');
  expect(await screen.findByText('Bu yedek eksik: 1 fotoğrafın orijinal dosyası yedekte yok.', {}, { timeout: 15_000 })).toBeTruthy();
  expect(screen.queryByText('Yedek dosyası doğrulandı')).toBeNull();
  expect(screen.getByLabelText('Yedekteki orijinal fotoğraf: 2')).toBeTruthy();
  await press('Devam et');
  expect(screen.getByText('1 fotoğrafın orijinal dosyası yedekte yok.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Mevcut verilerin değiştirileceğini anladım' }));
  expect(screen.getByRole('button', { name: 'Değiştir ve geri yükle' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Yedekte 1 fotoğrafın eksik olduğunu anladım' }));
  expect(screen.getByRole('button', { name: 'Değiştir ve geri yükle' })).toBeEnabled();
  await press('Değiştir ve geri yükle');
  expect(await screen.findByText('Geri yüklendi — 1 fotoğraf eksik', {}, { timeout: 20_000 })).toBeTruthy();
  expect(screen.queryByText('Geri yükleme tamamlandı')).toBeNull();
  expect(screen.getByLabelText('Geri yüklenen orijinal fotoğraf: 2')).toBeTruthy();
  expect(screen.getByLabelText('Eksik orijinal fotoğraf: 1')).toBeTruthy();
});
