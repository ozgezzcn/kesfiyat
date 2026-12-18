/**
 * Geri yüklemenin yazma sınırı — gerçek SQLite dosyası + gerçek disk (Node).
 * Güvenlik yedeğinin anlık görüntüsünden canlı veritabanının değiştirilmesine kadar hiçbir yazma "başarılı" dönmemeli:
 * başarılı dönen her kayıt ya güvenlik yedeğinde ya da sonuçta bulunmalı; geç gelen yazma açık bir hata almalı.
 */
import * as nfs from 'node:fs';

import { DatabaseClosedError } from '../database/database';
import type { RepoContext } from '../database/repositories/context';
import { createCustomer } from '../database/repositories/core';
import { getJobFinance } from '../database/repositories/finance';
import { getPaymentFormData, recordPayment } from '../database/repositories/payments';
import { applyMeasurementChanges } from '../database/repositories/photos';
import { fixedClock } from '../utils/clock';
import { createBackup } from './createBackup';
import { BackupError } from './errors';
import { inspectBackup, type BackupSource } from './restore';
import { confirmRestore } from './service';
import { openLiveApp, seedFull, TODAY, type LiveApp } from './testing/fixtures';
import { nodePlatform, tempRoot } from './testing/nodePlatform';
import type { BackupPlatform, Progress, RestoreStage } from './types';

const roots: string[] = [];
const apps: LiveApp[] = [];
afterEach(() => {
  apps.splice(0).forEach((a) => a.dispose());
  roots.splice(0).forEach((r) => nfs.rmSync(r, { recursive: true, force: true }));
});

async function app(tag: string) {
  const root = tempRoot(tag);
  roots.push(root);
  const a = await openLiveApp(root);
  apps.push(a);
  return a;
}

const src = (p: BackupPlatform, rel: string): BackupSource => ({ name: rel, size: p.fs.size(rel) ?? 0, open: () => p.fs.openRead(rel) });

type Outcome = { ok: true } | { ok: false; code: string };
const errCode = (e: unknown) => (e && typeof e === 'object' && 'code' in e && typeof e.code === 'string' ? e.code : e instanceof Error ? e.name : String(e));
const settle = (p: Promise<unknown>): Promise<Outcome> =>
  p.then(
    () => ({ ok: true as const }),
    (e: unknown) => ({ ok: false as const, code: errCode(e) }),
  );

/** İki müşterili canlı uygulama + kendi yedeği (geri yüklenecek arşiv) + doğrulanmış önizleme */
async function setup(tag: string, platformOf: (base: BackupPlatform) => BackupPlatform = (b) => b) {
  const a = await app(tag);
  await seedFull(a);
  const base = nodePlatform(a.root);
  const archive = await createBackup({ platform: base, live: a.ctx.db });
  const platform = platformOf(base);
  const preview = await inspectBackup({ platform, source: src(base, archive.path) });
  return { a, base, platform, preview };
}

async function count(p: BackupPlatform, rel: string, table: string): Promise<number> {
  const opened = await p.openDb(rel);
  try {
    return (await opened.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))?.n ?? -1;
  } finally {
    await opened.close();
  }
}

async function hasCustomer(p: BackupPlatform, rel: string, id: string): Promise<boolean> {
  const opened = await p.openDb(rel);
  try {
    return (await opened.db.get('SELECT 1 AS x FROM customers WHERE id = ?', [id])) !== null;
  } finally {
    await opened.close();
  }
}

/** Güvenlik yedeğinin içindeki veritabanı sayıları (gerçek arşiv incelenerek) */
async function safetyCounts(p: BackupPlatform, rel: string) {
  return (await inspectBackup({ platform: p, source: src(p, rel) })).facts.counts;
}

function reopenCtx(p: BackupPlatform) {
  return p.openDb(p.dbPath);
}

describe('geri yükleme yazma sınırı', () => {
  test('değiştirme aşamasında gelen yazma başarılı dönmez; hiçbir başarılı kayıt kaybolmaz', async () => {
    const { a, platform, preview } = await setup('late');
    let late: Promise<Outcome> | null = null;
    const r = await confirmRestore({
      platform,
      live: a.live,
      preview,
      pendingWrites: () => 0,
      onProgress: ({ stage }: Progress<RestoreStage>) => {
        if (stage === 'degistiriliyor' && !late) late = settle(createCustomer(a.ctx, { id: 'late', name: 'Late customer' }));
      },
    });
    expect(late).not.toBeNull();
    const outcome = await (late as unknown as Promise<Outcome>);
    expect(outcome).toEqual({ ok: false, code: 'RESTORE_IN_PROGRESS' });
    // Kayıt hiçbir yerde yok ve "başarılı" da dönmedi
    expect(await count(platform, platform.dbPath, 'customers')).toBe(2);
    expect((await safetyCounts(platform, r.safety.path)).customers).toBe(2);
    expect(await hasCustomer(platform, platform.dbPath, 'late')).toBe(false);
  });

  test('anlık görüntüden ÖNCE sıraya girmiş yazma tamamlanır ve güvenlik yedeğinde bulunur', async () => {
    const { a, platform, preview } = await setup('before');
    const early = settle(createCustomer(a.ctx, { id: 'early', name: 'Önce gelen' }));
    const r = await confirmRestore({ platform, live: a.live, preview, pendingWrites: () => 0 });
    expect(await early).toEqual({ ok: true });
    expect((await safetyCounts(platform, r.safety.path)).customers).toBe(3);
    // Geri yüklenen veri yedeğin kendisi (2 müşteri); erken kayıt güvenlik yedeğinde korunuyor
    expect(await count(platform, platform.dbPath, 'customers')).toBe(2);
  });

  test('güvenlik yedeğinin anlık görüntüsü sırasında gelen yazma reddedilir ve yedeğe girmez', async () => {
    let ctx: RepoContext | null = null;
    let during: Promise<Outcome> | null = null;
    const { a, platform, preview } = await setup('during', (base) => ({
      ...base,
      snapshot: (live, dest) => {
        if (ctx && !during) during = settle(createCustomer(ctx, { id: 'during', name: 'Anlık görüntü sırasında' }));
        return base.snapshot(live, dest);
      },
    }));
    ctx = a.ctx;
    const r = await confirmRestore({ platform, live: a.live, preview, pendingWrites: () => 0 });
    expect(await (during as unknown as Promise<Outcome>)).toEqual({ ok: false, code: 'RESTORE_IN_PROGRESS' });
    expect((await safetyCounts(platform, r.safety.path)).customers).toBe(2);
  });

  test('güvenlik yedeği aşamasında tahsilat ve bekleyen ölçü kaydı reddedilir; okumalar çalışır', async () => {
    const { a, platform, preview } = await setup('pay');
    const { finance } = await getJobFinance(a.ctx, 'j1');
    const before = await a.ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM payments');
    let pay: Promise<Outcome> | null = null;
    let measure: Promise<Outcome> | null = null;
    let read: Promise<Outcome> | null = null;
    const r = await confirmRestore({
      platform,
      live: a.live,
      preview,
      pendingWrites: () => 0,
      onProgress: ({ stage }) => {
        if (stage !== 'guvenlik-yedegi' || pay) return;
        pay = settle(recordPayment(a.ctx, { jobId: 'j1', requestId: 'rq-late', kind: 'ara', method: 'nakit', amount: 1_000, day: TODAY, seen: { total: finance.total, netCollected: finance.netCollected }, confirmOverpayment: true }));
        measure = settle(applyMeasurementChanges(a.ctx, 'p1', { upserts: [{ id: 'late-m', x1: 1, y1: 1, x2: 50, y2: 1, valueMm: 999, unit: 'mm', label: 'Geç ölçü' }], removals: [] }));
        read = settle(getPaymentFormData(a.ctx, 'j1'));
      },
    });
    expect(await (pay as unknown as Promise<Outcome>)).toEqual({ ok: false, code: 'RESTORE_IN_PROGRESS' });
    expect(await (measure as unknown as Promise<Outcome>)).toEqual({ ok: false, code: 'RESTORE_IN_PROGRESS' });
    expect(await (read as unknown as Promise<Outcome>)).toEqual({ ok: true });
    expect((await safetyCounts(platform, r.safety.path)).payments).toBe(before?.n);
    expect(await count(platform, platform.dbPath, 'payments')).toBe(before?.n);
  });

  test('güvenlik yedeği alınamazsa canlı veritabanı açık ve yazılabilir kalır', async () => {
    const { a, platform, preview } = await setup('safety-fail', (base) => ({ ...base, snapshot: () => Promise.reject(new Error('disk dolu')) }));
    const e = await confirmRestore({ platform, live: a.live, preview, pendingWrites: () => 0 }).then(
      () => null,
      (x: unknown) => x as BackupError,
    );
    expect(e).toBeInstanceOf(BackupError);
    expect(e?.code).toBe('SAFETY_BACKUP');
    expect(a.ctx.db.isClosed).toBe(false);
    expect(await settle(createCustomer(a.ctx, { id: 'after-fail', name: 'Sonra' }))).toEqual({ ok: true });
    expect((await a.ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM customers'))?.n).toBe(3);
  });

  test('bekleyen fotoğraf yazması güvenlik yedeğinden sonra başlarsa değiştirme başlamaz; veritabanı yazılabilir kalır', async () => {
    const { a, platform, preview } = await setup('import-late');
    let calls = 0;
    const e = await confirmRestore({ platform, live: a.live, preview, pendingWrites: () => (calls++ === 0 ? 0 : 1) }).then(
      () => null,
      (x: unknown) => x as BackupError,
    );
    expect(e?.code).toBe('BUSY');
    expect(a.ctx.db.isClosed).toBe(false);
    expect(await settle(createCustomer(a.ctx, { id: 'after-busy', name: 'Sonra' }))).toEqual({ ok: true });
  });

  test('değiştirme başarısız olursa eski veri geri gelir; yeniden açılan bağlantı yazabilir, eski bağlantı kullanılamaz', async () => {
    const { a, platform, preview } = await setup('rollback', (base) => ({
      ...base,
      openDb: (rel) => (rel === base.dbPath ? Promise.reject(new Error('SQLITE_CANTOPEN')) : base.openDb(rel)),
    }));
    await createCustomer(a.ctx, { id: 'kept', name: 'Korunan' });
    const e = await confirmRestore({ platform, live: a.live, preview, pendingWrites: () => 0 }).then(
      () => null,
      (x: unknown) => x as BackupError,
    );
    expect(e?.code).toBe('RESTORE_FAILED');
    expect(a.ctx.db.isClosed).toBe(true);
    expect(await settle(createCustomer(a.ctx, { id: 'stale', name: 'Eski bağlantı' }))).toEqual({ ok: false, code: 'DatabaseClosedError' });
    const reopened = await reopenCtx(nodePlatform(a.root));
    try {
      const ctx: RepoContext = { db: reopened.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
      expect(await ctx.db.get('SELECT 1 AS x FROM customers WHERE id = ?', ['kept'])).not.toBeNull();
      expect(await settle(createCustomer(ctx, { id: 'after-rollback', name: 'Geri alma sonrası' }))).toEqual({ ok: true });
    } finally {
      await reopened.close();
    }
  });

  test('başarılı geri yüklemeden sonra eski bağlantı reddeder, yeni bağlantı yazabilir', async () => {
    const { a, platform, preview } = await setup('after');
    await confirmRestore({ platform, live: a.live, preview, pendingWrites: () => 0 });
    const stale = await createCustomer(a.ctx, { id: 'stale', name: 'Eski' }).then(
      () => null,
      (x: unknown) => x,
    );
    expect(stale).toBeInstanceOf(DatabaseClosedError);
    const reopened = await reopenCtx(platform);
    try {
      const ctx: RepoContext = { db: reopened.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
      expect(await settle(createCustomer(ctx, { id: 'fresh', name: 'Yeni bağlantı' }))).toEqual({ ok: true });
      expect((await ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM customers'))?.n).toBe(3);
    } finally {
      await reopened.close();
    }
  });

  test('normal yedekleme yazmaları engellemez (mevcut davranış korunur)', async () => {
    const a = await app('normal');
    await seedFull(a);
    let during: Promise<Outcome> | null = null;
    const b = await createBackup({
      platform: nodePlatform(a.root),
      live: a.ctx.db,
      onProgress: ({ stage }) => {
        if (stage === 'veritabani-dogrulama' && !during) during = settle(createCustomer(a.ctx, { id: 'during-backup', name: 'Yedek sırasında' }));
      },
    });
    expect(await (during as unknown as Promise<Outcome>)).toEqual({ ok: true });
    expect(b.manifest.counts.customers).toBe(2);
    expect(await settle(createCustomer(a.ctx, { id: 'after-backup', name: 'Yedekten sonra' }))).toEqual({ ok: true });
  });
});
