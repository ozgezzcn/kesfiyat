/**
 * Teklif detayı ve taslak kalem işlemleri. Yerel SQLite; harici servis yok.
 * Kalem miktarı ölçü değişince ASLA kendiliğinden değişmez: "Güncelle" veya "Mevcut değeri koru" bilinçli eylemdir.
 */
import type { LengthUnit } from '../../domain/measurements/measurements';
import { MAX_INPUT_KURUS } from '../../domain/money/money';
import { costSummary, type CostSummary, type QuoteCosts } from '../../domain/quotes/costs';
import { calcQtyMicroOf, MAX_QTY_MICRO, microToMilli, refreshPreview, sourceCalcMicro, type PricingMode } from '../../domain/quotes/fromMeasurement';
import { calcQuote, lineAmount, parseItemSource, sourceState, type CustomerQuoteView, type QuoteCalc, type QuoteItemSource, type SourceState } from '../../domain/quotes/quote';
import type { Executor } from '../database';
import { DomainRuleError, mapSqlError, type RepoContext } from './context';
import { discountOf, quoteItems, readQuoteCosts, type QuoteItemRow, type QuoteRow } from './quotes';

export interface SourceMeasureNow {
  id: string;
  label: string;
  unit: LengthUnit;
  /** null: ölçü veya fotoğrafı kaldırılmış */
  valueMm: number | null;
}

export interface DetailItem extends QuoteItemRow {
  source: QuoteItemSource | null;
  /** source_json var ama okunamıyor (bozuk/bilinmeyen sürüm): kalem kayıtlı değeriyle korunur, kullanıcı bilgilendirilir */
  sourceBroken: boolean;
  state: SourceState;
  measures: SourceMeasureNow[];
  lineTotal: number;
  /** Ölçü değiştiyse: güncel ölçüyle yeni miktar ve toplam (birim fiyat aynı) */
  refresh: { calcQtyMicro: number; total: number } | null;
}

export interface QuoteDetail {
  quote: QuoteRow & { job_no: string; job_title: string; customer_name: string };
  items: DetailItem[];
  totals: Pick<QuoteCalc, 'subtotal' | 'discount' | 'taxBase' | 'vat' | 'grandTotal' | 'depositRequested'>;
  editable: boolean;
  /** Yalnızca işletme sahibine (müşteri görünümüne girmez) */
  costs: QuoteCosts;
  cost: CostSummary;
}

async function currentMeasures(tx: Executor, ids: readonly string[]): Promise<SourceMeasureNow[]> {
  const out: SourceMeasureNow[] = [];
  for (const id of ids) {
    const r = await tx.get<{ label: string; unit: LengthUnit; value_mm: number | null; m_arch: string | null; p_arch: string | null }>(
      'SELECT m.label, m.unit, m.value_mm, m.archived_at AS m_arch, p.archived_at AS p_arch FROM measurements m JOIN photos p ON p.id = m.photo_id WHERE m.id = ?',
      [id],
    );
    out.push({ id, label: r?.label ?? 'Kaldırılmış ölçü', unit: r?.unit ?? 'cm', valueMm: r && !r.m_arch && !r.p_arch ? r.value_mm : null });
  }
  return out;
}

export async function getQuoteDetail(ctx: RepoContext, quoteId: string): Promise<QuoteDetail | null> {
  return ctx.db.transaction(async (tx) => {
    const q = await tx.get<QuoteDetail['quote']>(
      `SELECT q.*, j.no AS job_no, j.title AS job_title, c.name AS customer_name FROM quotes q JOIN jobs j ON j.id = q.job_id JOIN customers c ON c.id = j.customer_id WHERE q.id = ?`,
      [quoteId],
    );
    if (!q) return null;
    const rows = await quoteItems(tx, quoteId);
    const editable = q.status === 'taslak';
    const items: DetailItem[] = [];
    for (const r of rows) {
      const source = parseItemSource(r.source_json);
      const measures = source ? await currentMeasures(tx, source.measurementIds) : [];
      const state = sourceState(source, new Map(measures.map((m) => [m.id, m.valueMm])));
      const lt = lineAmount({ qtyMilli: r.qty_milli, qtyMicro: r.qty_micro, unitPrice: r.unit_price });
      const refresh = source && state.kind === 'changed' ? refreshPreview(source, state.currentMm, r.unit_price) : null;
      items.push({ ...r, source, sourceBroken: r.source_json != null && source == null, state, measures, lineTotal: lt, refresh });
    }
    let totals: QuoteDetail['totals'];
    if (q.locked_snapshot) {
      // Kilitli teklif: saklanan anlık görünüm esas (geriye dönük değişmez).
      const v = JSON.parse(q.locked_snapshot) as CustomerQuoteView;
      totals = { subtotal: v.subtotal, discount: v.discount, taxBase: v.taxBase, vat: v.vat, grandTotal: v.grandTotal, depositRequested: v.depositRequested };
    } else {
      totals = calcQuote(
        rows.map((r) => ({ qtyMilli: r.qty_milli, qtyMicro: r.qty_micro, unitPrice: r.unit_price })),
        discountOf(q),
        q.vat_bp,
        q.deposit_bp,
      );
    }
    const costs = await readQuoteCosts(tx, quoteId);
    return { quote: q, items, totals, editable, costs, cost: costSummary(costs, totals.taxBase) };
  });
}

async function draftItem(tx: Executor, itemId: string): Promise<QuoteItemRow & { quote_id: string; status: string }> {
  const r = await tx.get<QuoteItemRow & { quote_id: string; status: string }>(
    'SELECT i.id, i.position, i.description, i.qty_milli, i.qty_micro, i.unit, i.unit_price, i.source_json, i.quote_id, q.status FROM quote_items i JOIN quotes q ON q.id = i.quote_id WHERE i.id = ?',
    [itemId],
  );
  if (!r) throw new DomainRuleError('NOT_FOUND', 'Kalem bulunamadı.');
  if (r.status !== 'taslak') throw new DomainRuleError('QUOTE_LOCKED', 'Gönderilmiş veya onaylanmış teklif değiştirilemez. Yeni revizyon oluşturun.');
  return r;
}

async function writeItem(tx: Executor, ctx: RepoContext, r: { id: string; quote_id: string }, f: { description: string; qtyMicro: number; unitPrice: number; source: QuoteItemSource | null }) {
  const qtyMilli = microToMilli(f.qtyMicro);
  let total = Number.POSITIVE_INFINITY;
  try {
    total = lineAmount({ qtyMilli, qtyMicro: f.qtyMicro, unitPrice: f.unitPrice });
  } catch {
    // aşağıda reddedilir
  }
  if (!Number.isSafeInteger(total) || total > MAX_INPUT_KURUS) throw new DomainRuleError('INVALID', 'Satır toplamı çok büyük.');
  await tx.run('UPDATE quote_items SET description = ?, qty_milli = ?, qty_micro = ?, unit_price = ?, source_json = ? WHERE id = ?', [
    f.description,
    qtyMilli,
    f.qtyMicro,
    f.unitPrice,
    f.source ? JSON.stringify(f.source) : null,
    r.id,
  ]);
  await tx.run('UPDATE quotes SET updated_at = ? WHERE id = ?', [ctx.clock.nowIso(), r.quote_id]);
}

const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DomainRuleError) throw e;
    return mapSqlError(e);
  }
};

/**
 * Taslak kalem düzenleme: ad, birim fiyat, miktar (micro). Ölçü kaynaklı kalemde hesaplanandan farklı miktar
 * "elle değiştirildi" olarak kaynağa yazılır; hesaplanana eşitse elle düzeltme kaldırılır. Kaynak ölçü değişmez.
 */
export async function updateDraftItem(ctx: RepoContext, itemId: string, p: { description: string; unitPrice: number; qtyMicro: number }): Promise<void> {
  const description = p.description.trim().replace(/\s+/g, ' ');
  if (!description) throw new DomainRuleError('INVALID', 'Kalem adı boş olamaz.');
  if (description.length > 120) throw new DomainRuleError('INVALID', 'Kalem adı en fazla 120 karakter olabilir.');
  if (!Number.isSafeInteger(p.unitPrice) || p.unitPrice < 0 || p.unitPrice > MAX_INPUT_KURUS) throw new DomainRuleError('INVALID', 'Birim fiyat geçersiz.');
  if (!Number.isSafeInteger(p.qtyMicro) || p.qtyMicro <= 0 || p.qtyMicro > MAX_QTY_MICRO) throw new DomainRuleError('INVALID', 'Miktar geçersiz.');
  await wrap(() =>
    ctx.db.transaction(async (tx) => {
      const r = await draftItem(tx, itemId);
      const src = parseItemSource(r.source_json);
      let source: QuoteItemSource | null = src;
      if (src) {
        const calc = sourceCalcMicro(src);
        const base: QuoteItemSource = { ...src, v: 2, calcQtyMicro: calc, qtyMicro: p.qtyMicro };
        delete base.manualQtyMicro;
        delete base.manualQtyMilli;
        if (src.mode === 'count') {
          if (p.qtyMicro % 1_000_000 !== 0) throw new DomainRuleError('INVALID', 'Adet tam sayı olmalı.');
          const n = p.qtyMicro / 1_000_000;
          source = { ...base, count: n, calcQtyMicro: p.qtyMicro, calcQtyMilli: microToMilli(p.qtyMicro) };
        } else {
          source = p.qtyMicro === calc ? base : { ...base, manualQtyMicro: p.qtyMicro, manualQtyMilli: microToMilli(p.qtyMicro) };
        }
      }
      await writeItem(tx, ctx, r, { description, qtyMicro: p.qtyMicro, unitPrice: p.unitPrice, source });
    }),
  );
}

export async function removeDraftItem(ctx: RepoContext, itemId: string): Promise<void> {
  await wrap(() =>
    ctx.db.transaction(async (tx) => {
      const r = await draftItem(tx, itemId);
      await tx.run('DELETE FROM quote_items WHERE id = ?', [itemId]);
      await tx.run('UPDATE quotes SET updated_at = ? WHERE id = ?', [ctx.clock.nowIso(), r.quote_id]);
    }),
  );
}

/** "Güncelle": güncel ölçülerle miktar yeniden hesaplanır, anlık kopya yenilenir; elle düzeltme bilinçli olarak kaldırılır. */
export async function refreshItemFromSource(ctx: RepoContext, itemId: string): Promise<void> {
  await wrap(() =>
    ctx.db.transaction(async (tx) => {
      const r = await draftItem(tx, itemId);
      const src = parseItemSource(r.source_json);
      if (!src || (src.mode !== 'length' && src.mode !== 'area')) throw new DomainRuleError('INVALID', 'Bu kalem ölçüden güncellenemez.');
      const now = await currentMeasures(tx, src.measurementIds);
      if (now.some((m) => m.valueMm == null)) throw new DomainRuleError('SOURCE_CHANGED', 'Kaynak ölçü kaldırılmış; kalem mevcut değeriyle korunuyor.');
      const mms = now.map((m) => m.valueMm as number);
      const calc = calcQtyMicroOf(src.mode as PricingMode, mms, 1);
      const next: QuoteItemSource = { ...src, v: 2, snapshotMm: mms, calcQtyMicro: calc, calcQtyMilli: microToMilli(calc), qtyMicro: calc };
      delete next.manualQtyMicro;
      delete next.manualQtyMilli;
      delete next.ackMm;
      await writeItem(tx, ctx, r, { description: r.description, qtyMicro: calc, unitPrice: r.unit_price, source: next });
    }),
  );
}

/** "Mevcut değeri koru": kalem değişmez; bu ölçü değerleri için tekrar uyarılmaz. Sonraki farklı değişiklik yine algılanır. */
export async function keepItemValue(ctx: RepoContext, itemId: string): Promise<void> {
  await wrap(() =>
    ctx.db.transaction(async (tx) => {
      const r = await draftItem(tx, itemId);
      const src = parseItemSource(r.source_json);
      if (!src) throw new DomainRuleError('INVALID', 'Bu kalemin ölçü kaynağı yok.');
      const now = await currentMeasures(tx, src.measurementIds);
      if (now.some((m) => m.valueMm == null)) throw new DomainRuleError('SOURCE_CHANGED', 'Kaynak ölçü kaldırılmış.');
      await tx.run('UPDATE quote_items SET source_json = ? WHERE id = ?', [JSON.stringify({ ...src, ackMm: now.map((m) => m.valueMm as number) }), r.id]);
    }),
  );
}

export interface EditableItem extends QuoteItemRow {
  quote_id: string;
  quote_no: string;
  status: string;
  source: QuoteItemSource | null;
}

export async function getQuoteItem(ctx: RepoContext, itemId: string): Promise<EditableItem | null> {
  const r = await ctx.db.get<QuoteItemRow & { quote_id: string; quote_no: string; status: string }>(
    'SELECT i.id, i.position, i.description, i.qty_milli, i.qty_micro, i.unit, i.unit_price, i.source_json, i.quote_id, q.no AS quote_no, q.status FROM quote_items i JOIN quotes q ON q.id = i.quote_id WHERE i.id = ?',
    [itemId],
  );
  return r ? { ...r, source: parseItemSource(r.source_json) } : null;
}
