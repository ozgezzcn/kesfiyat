/**
 * Ölçüden teklif kalemi. SQLite tek kaynak: ölçü değeri editörden değil veritabanından okunur
 * ve ekleme anında yeniden doğrulanır — kaydı tamamlanmamış/eski değerle kalem oluşmaz.
 */
import { MAX_INPUT_KURUS } from '../../domain/money/money';
import { calcQtyMicroOf, MAX_QTY_MICRO, microToMilli, PRICING_UNIT, sourceKey, type PricingMode, type SourceMeasure } from '../../domain/quotes/fromMeasurement';
import { lineAmount, parseItemSource, type QuoteItemSource } from '../../domain/quotes/quote';
import { newId } from '../../utils/ids';
import type { Executor } from '../database';
import { DomainRuleError, mapSqlError, type RepoContext } from './context';
import { insertDraftQuote } from './quotes';

export interface MeasureOption extends SourceMeasure {
  photoTitle: string;
}

export type QuoteTarget =
  | { kind: 'draft'; id: string; no: string; revision: number; itemCount: number }
  | { kind: 'locked'; id: string; no: string; revision: number; status: 'gonderildi' | 'onaylandi' }
  | { kind: 'new' };

const ACTIVE_MEASURES = `SELECT m.id, m.photo_id AS photoId, m.value_mm AS valueMm, m.unit, m.label, p.title AS photoTitle
  FROM measurements m JOIN photos p ON p.id = m.photo_id
  WHERE p.job_id = ? AND p.archived_at IS NULL AND m.archived_at IS NULL AND m.value_mm IS NOT NULL`;

/** İşin etkin ölçüleri (arşivlenmiş fotoğraf/ölçü hariç). Başka işin ölçüsü asla gelmez. */
export function listJobMeasures(ctx: RepoContext, jobId: string): Promise<MeasureOption[]> {
  return ctx.db.all<MeasureOption>(`${ACTIVE_MEASURES} ORDER BY p.created_at, p.rowid, m.created_at, m.rowid`, [jobId]);
}

async function quoteTarget(tx: Executor, jobId: string): Promise<QuoteTarget> {
  const draft = await tx.get<{ id: string; no: string; revision: number; n: number }>(
    "SELECT q.id, q.no, q.revision, (SELECT count(*) FROM quote_items i WHERE i.quote_id = q.id) AS n FROM quotes q WHERE q.job_id = ? AND q.status = 'taslak'",
    [jobId],
  );
  if (draft) return { kind: 'draft', id: draft.id, no: draft.no, revision: draft.revision, itemCount: draft.n };
  const locked = await tx.get<{ id: string; no: string; revision: number; status: 'gonderildi' | 'onaylandi' }>(
    "SELECT id, no, revision, status FROM quotes WHERE job_id = ? AND status IN ('gonderildi','onaylandi') ORDER BY revision DESC LIMIT 1",
    [jobId],
  );
  if (locked) return { kind: 'locked', ...locked };
  return { kind: 'new' };
}

export interface MeasureQuoteContext {
  jobId: string;
  jobNo: string;
  jobTitle: string;
  measure: MeasureOption;
  /** m² için seçilebilecek diğer ölçüler (aynı iş, etkin; önce aynı fotoğraf) */
  others: MeasureOption[];
  target: QuoteTarget;
}

/** "Teklife ekle" sayfası verisi. Ölçü yok/arşivli ise null. */
export async function getMeasureQuoteContext(ctx: RepoContext, measurementId: string): Promise<MeasureQuoteContext | null> {
  return ctx.db.transaction(async (tx) => {
    const head = await tx.get<{ jobId: string; jobNo: string; jobTitle: string }>(
      `SELECT j.id AS jobId, j.no AS jobNo, j.title AS jobTitle FROM measurements m JOIN photos p ON p.id = m.photo_id JOIN jobs j ON j.id = p.job_id
       WHERE m.id = ? AND m.archived_at IS NULL AND p.archived_at IS NULL AND m.value_mm IS NOT NULL`,
      [measurementId],
    );
    if (!head) return null;
    const all = await tx.all<MeasureOption>(`${ACTIVE_MEASURES} ORDER BY p.created_at, p.rowid, m.created_at, m.rowid`, [head.jobId]);
    const measure = all.find((m) => m.id === measurementId);
    if (!measure) return null;
    const rest = all.filter((m) => m.id !== measurementId);
    const others = [...rest.filter((m) => m.photoId === measure.photoId), ...rest.filter((m) => m.photoId !== measure.photoId)];
    return { ...head, measure, others, target: await quoteTarget(tx, head.jobId) };
  });
}

export interface NewMeasureItem {
  jobId: string;
  description: string;
  /** Kesin teklif miktarı (1e-6 birim) */
  qtyMicro: number;
  unitPrice: number;
  source: QuoteItemSource;
  /** Aynı ölçü(ler)den kalem zaten varsa kullanıcı bilerek ekliyor */
  allowDuplicate?: boolean;
}

export type AddItemResult = { status: 'added'; quoteId: string; quoteNo: string; createdQuote: boolean; itemId: string } | { status: 'duplicate'; description: string };

/**
 * Ölçüden kalemi işin taslak teklifine ekler (taslak yoksa oluşturur) — tek transaction.
 * Reddeder: ölçü kaldırılmış/değişmiş (SOURCE_CHANGED), başka işin ölçüsü, tutarsız miktar (INVALID),
 * gönderilmiş/onaylanmış teklif varken taslak yok (QUOTE_LOCKED → önce revizyon).
 */
export async function addMeasurementItem(ctx: RepoContext, it: NewMeasureItem): Promise<AddItemResult> {
  const description = it.description.trim().replace(/\s+/g, ' ');
  if (!description) throw new DomainRuleError('INVALID', 'Kalem adı boş olamaz.');
  if (description.length > 120) throw new DomainRuleError('INVALID', 'Kalem adı en fazla 120 karakter olabilir.');
  const s = it.source;
  const mode = s.mode as PricingMode;
  if (!(mode in PRICING_UNIT)) throw new DomainRuleError('INVALID', 'Fiyatlandırma yöntemi geçersiz.');
  if (!Number.isSafeInteger(it.unitPrice) || it.unitPrice < 0 || it.unitPrice > MAX_INPUT_KURUS) throw new DomainRuleError('INVALID', 'Birim fiyat geçersiz.');
  if (!Number.isSafeInteger(it.qtyMicro) || it.qtyMicro <= 0 || it.qtyMicro > MAX_QTY_MICRO) throw new DomainRuleError('INVALID', 'Miktar geçersiz.');
  const n = mode === 'area' ? 2 : 1;
  if (s.v !== 2 || s.measurementIds.length !== n || s.snapshotMm.length !== n || new Set(s.measurementIds).size !== n || (s.photoIds && s.photoIds.length !== n)) {
    throw new DomainRuleError('INVALID', 'Kaynak ölçüler geçersiz.');
  }
  if (!s.snapshotMm.every((x) => Number.isSafeInteger(x) && x > 0 && x <= 1_000_000)) throw new DomainRuleError('INVALID', 'Kaynak ölçü değeri geçersiz.');
  if (mode === 'count' && (!Number.isSafeInteger(s.count) || s.count < 1)) throw new DomainRuleError('INVALID', 'Adet geçersiz.');
  // Miktar yerel domain katmanında kaynaktan bağımsız yeniden hesaplanır: arayüz hatası yanlış miktar yazamaz.
  const calc = calcQtyMicroOf(mode, s.snapshotMm, s.count);
  if (calc !== s.calcQtyMicro || microToMilli(calc) !== s.calcQtyMilli) throw new DomainRuleError('INVALID', 'Hesaplanan miktar tutarsız.');
  const expected = mode !== 'count' && s.manualQtyMicro != null ? s.manualQtyMicro : calc;
  if (expected !== it.qtyMicro || s.qtyMicro !== it.qtyMicro) throw new DomainRuleError('INVALID', 'Miktar kaynakla tutarsız.');
  const qtyMilli = microToMilli(it.qtyMicro);
  let total = Number.POSITIVE_INFINITY;
  try {
    total = lineAmount({ qtyMilli, qtyMicro: it.qtyMicro, unitPrice: it.unitPrice });
  } catch {
    // aşağıda reddedilir
  }
  if (!Number.isSafeInteger(total) || total > MAX_INPUT_KURUS) throw new DomainRuleError('INVALID', 'Satır toplamı çok büyük.');

  try {
    return await ctx.db.transaction(async (tx) => {
      for (let i = 0; i < s.measurementIds.length; i++) {
        const m = await tx.get<{ value_mm: number | null; job_id: string; photo_id: string; m_arch: string | null; p_arch: string | null }>(
          'SELECT m.value_mm, p.job_id, m.photo_id, m.archived_at AS m_arch, p.archived_at AS p_arch FROM measurements m JOIN photos p ON p.id = m.photo_id WHERE m.id = ?',
          [s.measurementIds[i]],
        );
        if (!m || m.job_id !== it.jobId) throw new DomainRuleError('INVALID', 'Ölçü bu işe ait değil.');
        if (i === 0 && m.photo_id !== s.photoId) throw new DomainRuleError('INVALID', 'Kaynak fotoğraf tutarsız.');
        if (m.m_arch || m.p_arch) throw new DomainRuleError('SOURCE_CHANGED', 'Ölçü kaldırılmış; teklife eklenemez.');
        if (m.value_mm !== s.snapshotMm[i]) throw new DomainRuleError('SOURCE_CHANGED', 'Ölçü değeri değişmiş. Sayfayı kapatıp yeniden açın.');
        if (s.photoIds && s.photoIds[i] !== m.photo_id) throw new DomainRuleError('INVALID', 'Kaynak fotoğraf tutarsız.');
      }
      const target = await quoteTarget(tx, it.jobId);
      if (target.kind === 'locked') {
        throw new DomainRuleError('QUOTE_LOCKED', `${target.no} ${target.status === 'onaylandi' ? 'onaylanmış' : 'gönderilmiş'}; değiştirilemez. Eklemek için revizyon oluşturun.`);
      }
      const q = target.kind === 'draft' ? { id: target.id, no: target.no } : await insertDraftQuote(tx, ctx, { jobId: it.jobId });
      if (!it.allowDuplicate && target.kind === 'draft') {
        const rows = await tx.all<{ description: string; source_json: string | null }>('SELECT description, source_json FROM quote_items WHERE quote_id = ? AND source_json IS NOT NULL', [q.id]);
        const key = sourceKey(s);
        for (const r of rows) {
          const src = parseItemSource(r.source_json);
          if (src && sourceKey(src) === key) return { status: 'duplicate', description: r.description };
        }
      }
      const pos = (await tx.get<{ p: number | null }>('SELECT max(position) AS p FROM quote_items WHERE quote_id = ?', [q.id]))?.p;
      const itemId = newId('qi');
      await tx.run('INSERT INTO quote_items (id, quote_id, position, description, qty_milli, qty_micro, unit, unit_price, source_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        itemId,
        q.id,
        pos == null ? 0 : pos + 1,
        description,
        qtyMilli,
        it.qtyMicro,
        PRICING_UNIT[mode],
        it.unitPrice,
        JSON.stringify(s),
      ]);
      await tx.run('UPDATE quotes SET updated_at = ? WHERE id = ?', [ctx.clock.nowIso(), q.id]);
      return { status: 'added', quoteId: q.id, quoteNo: q.no, createdQuote: target.kind === 'new', itemId };
    });
  } catch (e) {
    if (e instanceof DomainRuleError) throw e;
    return mapSqlError(e);
  }
}
