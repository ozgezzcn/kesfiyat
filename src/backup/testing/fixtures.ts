/**
 * YALNIZCA TEST: geçici klasörde izole “canlı” uygulama verisi (gerçek SQLite dosyası WAL kipinde + gerçek
 * fotoğraf dosyaları). Gerçek kullanıcı verisine dokunulmaz.
 */
import { createHash, randomBytes } from 'node:crypto';
import * as nfs from 'node:fs';
import { dirname, join } from 'node:path';

import { Database } from '../../database/database';
import { migrate } from '../../database/migrations';
import type { RepoContext } from '../../database/repositories/context';
import { addPhoto, createCustomer, createJob, saveCompany, setCustomerArchived } from '../../database/repositories/core';
import { getJobFinance } from '../../database/repositories/finance';
import { addMeasurementItem, listJobMeasures, type MeasureOption } from '../../database/repositories/measureQuote';
import { getPaymentDetail, recordPayment, refundPayment, voidPayment } from '../../database/repositories/payments';
import { applyMeasurementChanges, setPhotoArchived } from '../../database/repositories/photos';
import { approveQuote, sendQuote } from '../../database/repositories/quotes';
import { planEvent } from '../../database/repositories/schedule';
import { createNodeDriver } from '../../database/testing/nodeDriver';
import { calcLine, itemSource, type LineDraft } from '../../domain/quotes/fromMeasurement';
import { fixedClock } from '../../utils/clock';
import type { LiveDatabase } from '../types';

export const TODAY = '2026-12-16';
export const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export interface LiveApp {
  root: string;
  ctx: RepoContext;
  live: LiveDatabase;
  /** Test sonunda bağlantıyı kapatır (zaten kapalıysa bir şey yapmaz) */
  dispose: () => void;
}

/** root/SQLite/kesfiyat.db dosyasını açar (yoksa oluşturur) ve şemayı günceller. */
export async function openLiveApp(root: string): Promise<LiveApp> {
  nfs.mkdirSync(join(root, 'SQLite'), { recursive: true });
  const { driver, close } = createNodeDriver(join(root, 'SQLite', 'kesfiyat.db'));
  const db = new Database(driver);
  await db.exec('PRAGMA journal_mode = WAL');
  await db.exec('PRAGMA foreign_keys = ON');
  await migrate(db);
  return {
    root,
    ctx: { db, clock: fixedClock('2026-12-16T08:20:00.000Z') },
    live: { db, quiesceAndClose: () => db.close() },
    dispose: close,
  };
}

export function writePhotoFile(root: string, rel: string, bytes: number): string {
  const abs = join(root, rel);
  nfs.mkdirSync(dirname(abs), { recursive: true });
  const data = randomBytes(bytes);
  nfs.writeFileSync(abs, data);
  return createHash('sha256').update(data).digest('hex');
}

export function fileSha(root: string, rel: string): string {
  return createHash('sha256').update(nfs.readFileSync(join(root, rel))).digest('hex');
}

const mm = (id: string, valueMm: number, unit: 'mm' | 'cm' | 'm', label: string, x1: number, y1: number, x2: number, y2: number) => ({ id, x1, y1, x2, y2, valueMm, unit, label });

/** Tam veri seti: firma+logo, müşteri+iş, arşivli kayıtlar, fotoğraf+ölçü, 0,699678 m² kalem, onaylı teklif, tahsilat + kısmi iade + iptal, montaj planı. */
export async function seedFull(app: LiveApp): Promise<{ photoShas: Record<string, string>; quoteId: string; paymentId: string; refundId: string; voidedId: string }> {
  const { ctx, root } = app;
  await saveCompany(ctx, { name: 'Örnek Cam Balkon', owner_name: 'Usta Test', phone: '05550000000', logo_data: LOGO, iban: 'TR000000000000000000000000' });
  await createCustomer(ctx, { id: 'c1', name: 'Ayşe Yılmaz', phone: '05000000013' });
  await createCustomer(ctx, { id: 'c2', name: 'Arşivli Müşteri' });
  await createJob(ctx, { id: 'j1', customerId: 'c1', title: 'Cam balkon' });
  await createJob(ctx, { id: 'j2', customerId: 'c2', title: 'Eski iş' });
  const photoShas: Record<string, string> = {};
  for (const [pid, job] of [
    ['p1', 'j1'],
    ['p2', 'j1'],
    ['p3', 'j2'],
  ] as const) {
    const base = `photos/${job}/${pid}`;
    photoShas[`${base}/original.jpg`] = writePhotoFile(root, `${base}/original.jpg`, 300_000 + pid.charCodeAt(1) * 1000);
    photoShas[`${base}/preview.jpg`] = writePhotoFile(root, `${base}/preview.jpg`, 40_000);
    photoShas[`${base}/thumb.jpg`] = writePhotoFile(root, `${base}/thumb.jpg`, 6_000);
    await addPhoto(ctx, { id: pid, jobId: job, relativePath: `${base}/original.jpg`, previewPath: `${base}/preview.jpg`, thumbnailPath: `${base}/thumb.jpg`, title: `Foto ${pid}`, width: 4000, height: 3000, mimeType: 'image/jpeg' });
  }
  await applyMeasurementChanges(ctx, 'p1', { upserts: [mm('w', 1234, 'mm', 'Cam eni', 101.25, 202.5, 3011.75, 204.125), mm('h', 567, 'mm', 'Cam boyu', 90, 300, 95.5, 2500.25)], removals: [] });
  await applyMeasurementChanges(ctx, 'p3', { upserts: [mm('a', 4200, 'cm', 'Tezgâh', 10, 10, 500, 10)], removals: [] });
  await setPhotoArchived(ctx, 'p2', true);

  const all = await listJobMeasures(ctx, 'j1');
  const find = (k: string) => all.find((m) => m.id === k) as MeasureOption;
  const line: LineDraft = { mode: 'area', primary: find('w'), second: find('h'), unitPrice: 1_000_000 };
  const r = calcLine(line);
  if (!r.ok) throw new Error(r.message);
  const add = await addMeasurementItem(ctx, { jobId: 'j1', description: 'Cam', unitPrice: 1_000_000, qtyMicro: r.value.qtyMicro, source: itemSource(line, r.value), allowDuplicate: false });
  if (add.status !== 'added') throw new Error('kalem eklenmedi');
  await sendQuote(ctx, add.quoteId);
  await approveQuote(ctx, add.quoteId);

  const pay = async (amount: number, requestId: string) => {
    const { finance } = await getJobFinance(ctx, 'j1');
    return recordPayment(ctx, { jobId: 'j1', requestId, kind: 'ara', method: 'havale', amount, day: TODAY, seen: { total: finance.total, netCollected: finance.netCollected }, confirmOverpayment: false });
  };
  const p1 = await pay(500_000, 'rq-1');
  const p2 = await pay(10_000, 'rq-2');
  const d = await getPaymentDetail(ctx, p1.id);
  if (!d) throw new Error('tahsilat yok');
  const rf = await refundPayment(ctx, { paymentId: p1.id, requestId: 'rf-1', method: 'nakit', amount: 125_050, day: TODAY, seen: { total: d.finance.total, netCollected: d.finance.netCollected } });
  await voidPayment(ctx, p2.id, 'Yanlış girildi');
  await planEvent(ctx, { jobId: 'j1', kind: 'montaj', day: '2026-12-20', time: '10:30', note: 'Vinç gerekli' });
  await planEvent(ctx, { jobId: 'j1', kind: 'kesif', day: '2026-12-15', time: null });
  await setCustomerArchived(ctx, 'c2', true);
  return { photoShas, quoteId: add.quoteId, paymentId: p1.id, refundId: rf.id, voidedId: p2.id };
}

/** Karşılaştırma için tüm tabloların tam dökümü (ID, ilişki, tutar, anlık görüntü, koordinat, tarih). */
export async function dumpAll(db: Database): Promise<Record<string, unknown[]>> {
  const tables = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const out: Record<string, unknown[]> = {};
  for (const t of tables) out[t.name] = await db.all(`SELECT * FROM ${t.name} ORDER BY rowid`);
  return out;
}
