/**
 * Sürümlü şema geçişleri. Her geçiş tek transaction içinde çalışır ve PRAGMA user_version'ı aynı
 * transaction'da günceller: ya tamamı uygulanır ya hiçbiri (hata → ROLLBACK, veri korunur).
 * Kurallar: yalnızca eklenir, eski geçiş asla değiştirilmez; veri silen geçiş yazılmaz.
 */
import type { Database } from '../database';
import { V1_INITIAL } from './001_initial';
import { V2_CUSTOMERS_JOBS } from './002_customers_jobs';
import { V3_PHOTOS } from './003_photos';
import { V4_QUOTE_QTY_MICRO } from './004_quote_qty_micro';
import { V5_QUOTE_DOCUMENTS } from './005_quote_documents';
import { V6_PAYMENTS_SCHEDULE } from './006_payments_schedule';
import type { Migration } from './types';

export type { Migration };

export const MIGRATIONS: readonly Migration[] = [V1_INITIAL, V2_CUSTOMERS_JOBS, V3_PHOTOS, V4_QUOTE_QTY_MICRO, V5_QUOTE_DOCUMENTS, V6_PAYMENTS_SCHEDULE];
export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export class SchemaTooNewError extends Error {}

export async function migrate(db: Database, migrations: readonly Migration[] = MIGRATIONS): Promise<{ from: number; to: number }> {
  // foreign_keys transaction içinde değiştirilemez; her bağlantı açılışında ayarlanır.
  await db.exec('PRAGMA foreign_keys = ON');
  const row = await db.get<{ user_version: number }>('PRAGMA user_version');
  const from = row?.user_version ?? 0;
  const latest = migrations.length ? migrations[migrations.length - 1].version : 0;
  if (from > latest) {
    // Daha yeni bir uygulama sürümünün şeması: dokunma, veriyi koru.
    throw new SchemaTooNewError(`Veritabanı şeması (${from}) bu uygulama sürümünden (${latest}) yeni.`);
  }
  for (const m of migrations) {
    if (m.version <= from) continue;
    await db.transaction(async (tx) => {
      for (const sql of m.statements) await tx.exec(sql);
      if (m.run) await m.run(tx);
      await tx.exec(`PRAGMA user_version = ${m.version}`);
    });
  }
  const fk = await db.get<{ foreign_keys: number }>('PRAGMA foreign_keys');
  if (fk?.foreign_keys !== 1) throw new Error('Yabancı anahtar denetimi açılamadı');
  return { from, to: Math.max(from, latest) };
}
