/**
 * Cihaz üstü alan/SQLite duman testi (yalnızca geliştirme menüsü). Salt okunur: veriye yazmaz.
 * Aynı fonksiyon Node testinde de çalışır; cihazda Hermes + expo-sqlite üzerinde çalıştırılması asıl amaçtır.
 */
import type { Database } from '../database/database';
import { LATEST_SCHEMA_VERSION } from '../database/migrations';
import { formatMoney, mulDivHalfUp } from '../domain/money/money';
import { newId } from '../utils/ids';

export interface SmokeResult {
  name: string;
  ok: boolean;
  detail: string;
}

export async function runNativeSmoke(db: Database): Promise<SmokeResult[]> {
  const out: SmokeResult[] = [];
  const check = async (name: string, fn: () => Promise<{ ok: boolean; detail: string }> | { ok: boolean; detail: string }) => {
    try {
      out.push({ name, ...(await fn()) });
    } catch (e) {
      out.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  };
  await check('JS motoru', () => ({ ok: true, detail: 'HermesInternal' in globalThis ? 'Hermes' : 'Hermes değil' }));
  await check('BigInt', () => {
    const v = BigInt(999999999999) * BigInt(10000);
    return { ok: typeof BigInt === 'function' && v.toString() === '9999999999990000', detail: v.toString() };
  });
  await check('Yuvarlama (BigInt)', () => {
    const v = mulDivHalfUp(7777770, 2000, 10000);
    return { ok: v === 1555554, detail: String(v) };
  });
  await check('Tutar biçimi', () => {
    const s = formatMoney(9332040);
    return { ok: s === '93.320,40 ₺', detail: s };
  });
  await check('Büyük tutar', () => {
    const s = formatMoney(999999999999);
    return { ok: s === '9.999.999.999,99 ₺', detail: s };
  });
  await check('Negatif tutar', () => {
    const s = formatMoney(-409300);
    return { ok: s === '−4.093,00 ₺', detail: s };
  });
  await check('UUID', () => {
    const id = newId('x');
    return { ok: /^x_[0-9a-f-]{36}$/i.test(id), detail: id };
  });
  await check('SQLite sürümü', async () => {
    const r = await db.get<{ v: string }>('SELECT sqlite_version() AS v');
    return { ok: !!r?.v, detail: r?.v ?? '—' };
  });
  await check('foreign_keys', async () => {
    const r = await db.get<{ foreign_keys: number }>('PRAGMA foreign_keys');
    return { ok: r?.foreign_keys === 1, detail: String(r?.foreign_keys) };
  });
  await check('Şema sürümü', async () => {
    const r = await db.get<{ user_version: number }>('PRAGMA user_version');
    return { ok: r?.user_version === LATEST_SCHEMA_VERSION, detail: `${r?.user_version} (beklenen ${LATEST_SCHEMA_VERSION})` };
  });
  await check('integrity_check', async () => {
    const r = await db.get<{ integrity_check: string }>('PRAGMA integrity_check');
    return { ok: r?.integrity_check === 'ok', detail: r?.integrity_check ?? '—' };
  });
  return out;
}
