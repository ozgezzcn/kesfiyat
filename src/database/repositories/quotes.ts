/**
 * Teklif kayıtları. Taslak düzenlenir; gönderilen/onaylanan kilitlenir (uygulama + veritabanı tetikleyicisi).
 * Kilitlenirken müşteri görünümünün anlık kopyası (locked_snapshot) saklanır: ölçü veya ayar sonradan
 * değişse de gönderilmiş/onaylanmış toplam değişmez.
 */
import { addDays, daysBetween, isDayKey, type DayKey } from '../../domain/dates/dates';
import { MAX_INPUT_KURUS } from '../../domain/money/money';
import { COST_KEYS, EMPTY_COSTS, validateCosts, type QuoteCosts } from '../../domain/quotes/costs';
import { MAX_QTY_MICRO, microToMilli } from '../../domain/quotes/fromMeasurement';
import {
  calcQuote,
  lineAmount,
  parseItemSource,
  revisionPlan,
  safeLogo,
  toCustomerQuoteView,
  type CustomerCompanyInfo,
  type CustomerPartyInfo,
  type CustomerQuoteView,
  type Discount,
  type QuoteItemSource,
  type QuoteStatus,
} from '../../domain/quotes/quote';
import { newId } from '../../utils/ids';
import type { Executor } from '../database';
import { DomainRuleError, mapSqlError, type RepoContext } from './context';
import { nextNumber } from './core';

export interface QuoteRow {
  id: string;
  job_id: string;
  no: string;
  revision: number;
  status: QuoteStatus;
  quote_day: DayKey;
  valid_until_day: DayKey | null;
  discount_type: 'pct' | 'amount' | null;
  discount_value: number;
  vat_bp: number;
  deposit_bp: number;
  terms: string;
  notes: string;
  delivery_terms: string;
  internal_notes: string;
  locked_snapshot: string | null;
  sent_at: string | null;
  approved_at: string | null;
  superseded_by: string | null;
}

export interface QuoteItemInput {
  description: string;
  qtyMilli: number;
  /** Kesin miktar (1e-6); şema v4 öncesi kalemlerde yok */
  qtyMicro?: number | null;
  unit: string;
  unitPrice: number;
  source?: QuoteItemSource | null;
}

export interface QuoteItemRow {
  id: string;
  position: number;
  description: string;
  qty_milli: number;
  qty_micro: number | null;
  unit: string;
  unit_price: number;
  source_json: string | null;
}

export function discountOf(q: Pick<QuoteRow, 'discount_type' | 'discount_value'>): Discount {
  if (q.discount_type === 'pct') return { type: 'pct', bp: q.discount_value };
  if (q.discount_type === 'amount') return { type: 'amount', kurus: q.discount_value };
  return null;
}

async function loadQuote(tx: Executor, id: string): Promise<QuoteRow> {
  const q = await tx.get<QuoteRow>('SELECT * FROM quotes WHERE id = ?', [id]);
  if (!q) throw new DomainRuleError('NOT_FOUND', 'Teklif bulunamadı.');
  return q;
}

export function quoteItems(tx: Executor, quoteId: string): Promise<QuoteItemRow[]> {
  return tx.all<QuoteItemRow>('SELECT id, position, description, qty_milli, qty_micro, unit, unit_price, source_json FROM quote_items WHERE quote_id = ? ORDER BY position', [quoteId]);
}

async function insertItems(tx: Executor, quoteId: string, items: readonly QuoteItemInput[]): Promise<void> {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    await tx.run('INSERT INTO quote_items (id, quote_id, position, description, qty_milli, qty_micro, unit, unit_price, source_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      newId('qi'),
      quoteId,
      i,
      it.description,
      it.qtyMilli,
      it.qtyMicro ?? null,
      it.unit,
      it.unitPrice,
      it.source ? JSON.stringify(it.source) : null,
    ]);
  }
}

export interface NewDraft {
  id?: string;
  jobId: string;
  items?: QuoteItemInput[];
  discount?: Discount;
  vatBp?: number;
  depositBp?: number;
  /** Geliştirme örnek verisi için sabit numara */
  no?: string;
}

/** İşte zaten taslak varsa onu döndürür (iki taslak oluşmaz). */
export async function createDraftQuote(ctx: RepoContext, d: NewDraft): Promise<{ id: string; no: string }> {
  return ctx.db.transaction((tx) => insertDraftQuote(tx, ctx, d));
}

/** Transaction içinde: işin açık taslağını döner, yoksa şirket varsayılanlarıyla oluşturur. */
export async function insertDraftQuote(tx: Executor, ctx: RepoContext, d: NewDraft): Promise<{ id: string; no: string }> {
  const existing = await tx.get<{ id: string; no: string }>("SELECT id, no FROM quotes WHERE job_id = ? AND status = 'taslak'", [d.jobId]);
  if (existing) return existing;
  const company = await tx.get<{ default_vat_bp: number; default_deposit_bp: number; quote_valid_days: number; quote_terms: string }>(
    'SELECT default_vat_bp, default_deposit_bp, quote_valid_days, quote_terms FROM company WHERE id = 1',
  );
  const today = ctx.clock.today();
  const no = d.no ?? (await nextNumber(tx, 'quote', Number(today.slice(0, 4))));
  const id = d.id ?? newId('q');
  const now = ctx.clock.nowIso();
  const disc = d.discount ?? null;
  await tx.run(
    `INSERT INTO quotes (id, job_id, no, revision, status, quote_day, valid_until_day, discount_type, discount_value, vat_bp, deposit_bp, terms, created_at, updated_at)
     VALUES (?, ?, ?, 1, 'taslak', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      d.jobId,
      no,
      today,
      addDays(today, company?.quote_valid_days ?? 14),
      disc?.type ?? null,
      disc ? (disc.type === 'pct' ? disc.bp : disc.kurus) : 0,
      d.vatBp ?? company?.default_vat_bp ?? 2000,
      d.depositBp ?? company?.default_deposit_bp ?? 3000,
      company?.quote_terms ?? '',
      now,
      now,
    ],
  );
  await insertItems(tx, id, d.items ?? []);
  return { id, no };
}

/** Taslağın kalemlerini değiştirir. Kilitli teklifte hem burada hem veritabanında reddedilir. */
export async function replaceDraftItems(ctx: RepoContext, quoteId: string, items: readonly QuoteItemInput[]): Promise<void> {
  try {
    await ctx.db.transaction(async (tx) => {
      const q = await loadQuote(tx, quoteId);
      if (q.status !== 'taslak') throw new DomainRuleError('QUOTE_LOCKED', 'Gönderilmiş veya onaylanmış teklif değiştirilemez. Yeni revizyon oluşturun.');
      await tx.run('DELETE FROM quote_items WHERE quote_id = ?', [quoteId]);
      await insertItems(tx, quoteId, items);
      await tx.run('UPDATE quotes SET updated_at = ? WHERE id = ?', [ctx.clock.nowIso(), quoteId]);
    });
  } catch (e) {
    if (e instanceof DomainRuleError) throw e;
    mapSqlError(e);
  }
}

const LOCKED_MSG = 'Gönderilmiş veya onaylanmış teklif değiştirilemez. Yeni revizyon oluşturun.';
const isBp = (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= 10000;

/**
 * Taslağın iskonto/KDV/kapora koşulları. Kilitli teklifte veritabanı tetikleyicisi de reddeder.
 * İskonto ara toplamı aşamaz; oranlar %0–100; tutarlar tam sayı kuruş.
 */
export async function updateDraftPricing(ctx: RepoContext, quoteId: string, p: { discount: Discount; vatBp: number; depositBp: number }): Promise<void> {
  if (!isBp(p.vatBp)) throw new DomainRuleError('INVALID', 'KDV oranı %0 ile %100 arasında olmalı.');
  if (!isBp(p.depositBp)) throw new DomainRuleError('INVALID', 'Kapora oranı %0 ile %100 arasında olmalı.');
  const d0 = p.discount;
  if (d0?.type === 'pct' && !isBp(d0.bp)) throw new DomainRuleError('INVALID', 'İskonto oranı %0 ile %100 arasında olmalı.');
  if (d0?.type === 'amount' && (!Number.isSafeInteger(d0.kurus) || d0.kurus < 0 || d0.kurus > MAX_INPUT_KURUS)) throw new DomainRuleError('INVALID', 'İskonto tutarı geçersiz.');
  try {
    await ctx.db.transaction(async (tx) => {
      const q = await loadQuote(tx, quoteId);
      if (q.status !== 'taslak') throw new DomainRuleError('QUOTE_LOCKED', LOCKED_MSG);
      if (d0?.type === 'amount') {
        const items = await quoteItems(tx, quoteId);
        const sub = calcQuote(items.map((i) => ({ qtyMilli: i.qty_milli, qtyMicro: i.qty_micro, unitPrice: i.unit_price })), null, 0).subtotal;
        if (d0.kurus > sub) throw new DomainRuleError('INVALID', 'İskonto ara toplamdan büyük olamaz.');
      }
      const d = p.discount;
      await tx.run('UPDATE quotes SET discount_type = ?, discount_value = ?, vat_bp = ?, deposit_bp = ?, updated_at = ? WHERE id = ?', [
        d?.type ?? null,
        d ? (d.type === 'pct' ? d.bp : d.kurus) : 0,
        p.vatBp,
        p.depositBp,
        ctx.clock.nowIso(),
        quoteId,
      ]);
    });
  } catch (e) {
    if (e instanceof DomainRuleError) throw e;
    mapSqlError(e);
  }
}

/** Belgede görünen firma bilgisi (allowlist). Firma kaydı yoksa boş alanlar. */
async function companyInfo(tx: Executor): Promise<CustomerCompanyInfo> {
  const c = await tx.get<{ name: string; owner_name: string; phone: string; email: string; address: string; tax_office: string; tax_no: string; iban: string; logo_data: string }>(
    'SELECT name, owner_name, phone, email, address, tax_office, tax_no, iban, logo_data FROM company WHERE id = 1',
  );
  return {
    name: c?.name ?? '',
    ownerName: c?.owner_name ?? '',
    phone: c?.phone ?? '',
    email: c?.email ?? '',
    address: c?.address ?? '',
    taxOffice: c?.tax_office ?? '',
    taxNo: c?.tax_no ?? '',
    iban: c?.iban ?? '',
    logo: safeLogo(c?.logo_data),
  };
}

async function jobParty(tx: Executor, jobId: string): Promise<{ customer: CustomerPartyInfo; jobNo: string; jobTitle: string }> {
  const r = await tx.get<{ name: string; phone: string; address: string; job_no: string; job_title: string }>(
    'SELECT c.name, c.phone, c.address, j.no AS job_no, j.title AS job_title FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.id = ?',
    [jobId],
  );
  return { customer: { name: r?.name ?? '', phone: r?.phone ?? '', address: r?.address ?? '' }, jobNo: r?.job_no ?? '', jobTitle: r?.job_title ?? '' };
}

/**
 * Müşteri görünümü (allowlist). Kilitlenirken bu nesne olduğu gibi saklanır: firma ve müşteri bilgisi
 * sonradan değişse de gönderilmiş/onaylanmış belge değişmez. İç maliyet/not bu fonksiyona hiç okunmaz.
 */
async function customerView(tx: Executor, q: QuoteRow): Promise<CustomerQuoteView> {
  const items = await quoteItems(tx, q.id);
  const party = await jobParty(tx, q.job_id);
  return toCustomerQuoteView({
    no: q.no,
    revision: q.revision,
    date: q.quote_day,
    validUntil: q.valid_until_day,
    customerName: party.customer.name,
    items: items.map((it) => ({ description: it.description, qtyMilli: it.qty_milli, qtyMicro: it.qty_micro, unit: it.unit, unitPrice: it.unit_price })),
    discount: discountOf(q),
    vatBp: q.vat_bp,
    depositBp: q.deposit_bp,
    terms: q.terms,
    company: await companyInfo(tx),
    customer: party.customer,
    jobNo: party.jobNo,
    jobTitle: party.jobTitle,
    notes: q.notes,
    deliveryTerms: q.delivery_terms,
  });
}

/**
 * Müşteriye giden belge modeli (önizleme, PDF, paylaşım metni). Kilitli teklifte anlık görünüm esas;
 * Şema v5 öncesi anlık görünümde olmayan belge alanları (firma/müşteri adresi vb.) güncel kayıttan tamamlanır —
 * tutarlar ve kalemler her zaman anlık görünümden gelir.
 */
export async function getQuoteDocument(ctx: RepoContext, quoteId: string): Promise<{ view: CustomerQuoteView; status: QuoteStatus; legacySnapshot: boolean } | null> {
  return ctx.db.transaction(async (tx) => {
    const q = await tx.get<QuoteRow>('SELECT * FROM quotes WHERE id = ?', [quoteId]);
    if (!q) return null;
    if (!q.locked_snapshot) return { view: await customerView(tx, q), status: q.status, legacySnapshot: false };
    const snap = JSON.parse(q.locked_snapshot) as CustomerQuoteView;
    if (snap.v === 2) return { view: snap, status: q.status, legacySnapshot: false };
    const party = await jobParty(tx, q.job_id);
    const view: CustomerQuoteView = {
      ...snap,
      company: await companyInfo(tx),
      customer: { ...party.customer, name: snap.customerName || party.customer.name },
      jobNo: party.jobNo,
      jobTitle: party.jobTitle,
      notes: q.notes,
      deliveryTerms: q.delivery_terms,
      discountType: q.discount_type,
      discountBp: q.discount_type === 'pct' ? q.discount_value : null,
    };
    return { view, status: q.status, legacySnapshot: true };
  });
}

export interface QuoteInfoInput {
  quoteDay: DayKey;
  validUntilDay: DayKey | null;
  notes: string;
  terms: string;
  deliveryTerms: string;
}

/** Taslak bilgileri: tarih, geçerlilik ve müşteriye görünen açıklamalar. */
export async function updateQuoteInfo(ctx: RepoContext, quoteId: string, p: QuoteInfoInput): Promise<void> {
  if (!isDayKey(p.quoteDay)) throw new DomainRuleError('INVALID', 'Teklif tarihi geçersiz.');
  if (p.validUntilDay !== null && (!isDayKey(p.validUntilDay) || daysBetween(p.quoteDay, p.validUntilDay) < 0)) throw new DomainRuleError('INVALID', 'Geçerlilik tarihi teklif tarihinden önce olamaz.');
  const clean = (t: string, max: number, label: string) => {
    const v = t.replace(/\r\n/g, '\n').trim();
    if (v.length > max) throw new DomainRuleError('INVALID', `${label} en fazla ${max} karakter olabilir.`);
    return v;
  };
  const notes = clean(p.notes, 2000, 'Açıklama');
  const terms = clean(p.terms, 2000, 'Ödeme koşulları');
  const delivery = clean(p.deliveryTerms, 2000, 'Teslimat açıklaması');
  try {
    await ctx.db.transaction(async (tx) => {
      const q = await loadQuote(tx, quoteId);
      if (q.status !== 'taslak') throw new DomainRuleError('QUOTE_LOCKED', LOCKED_MSG);
      await tx.run('UPDATE quotes SET quote_day = ?, valid_until_day = ?, notes = ?, terms = ?, delivery_terms = ?, updated_at = ? WHERE id = ?', [
        p.quoteDay,
        p.validUntilDay,
        notes,
        terms,
        delivery,
        ctx.clock.nowIso(),
        quoteId,
      ]);
    });
  } catch (e) {
    if (e instanceof DomainRuleError) throw e;
    mapSqlError(e);
  }
}

export const MANUAL_UNITS = ['adet', 'm', 'm²', 'hizmet'] as const;
export type ManualUnit = (typeof MANUAL_UNITS)[number];

export interface ManualItemInput {
  description: string;
  unit: ManualUnit;
  qtyMicro: number;
  unitPrice: number;
}

/** Elle kalem (ölçü kaynağı yok). Adet/hizmet tam sayı; m/m² 6 ondalığa kadar. Taslağın sonuna eklenir. */
export async function addManualItem(ctx: RepoContext, quoteId: string, p: ManualItemInput): Promise<string> {
  const description = p.description.trim().replace(/\s+/g, ' ');
  if (!description) throw new DomainRuleError('INVALID', 'Kalem adı boş olamaz.');
  if (description.length > 120) throw new DomainRuleError('INVALID', 'Kalem adı en fazla 120 karakter olabilir.');
  if (!MANUAL_UNITS.includes(p.unit)) throw new DomainRuleError('INVALID', 'Birim geçersiz.');
  if (!Number.isSafeInteger(p.qtyMicro) || p.qtyMicro <= 0 || p.qtyMicro > MAX_QTY_MICRO) throw new DomainRuleError('INVALID', 'Miktar geçersiz.');
  if ((p.unit === 'adet' || p.unit === 'hizmet') && p.qtyMicro % 1_000_000 !== 0) throw new DomainRuleError('INVALID', 'Adet tam sayı olmalı.');
  if (!Number.isSafeInteger(p.unitPrice) || p.unitPrice < 0 || p.unitPrice > MAX_INPUT_KURUS) throw new DomainRuleError('INVALID', 'Birim fiyat geçersiz.');
  const qtyMilli = microToMilli(p.qtyMicro);
  let total = Number.POSITIVE_INFINITY;
  try {
    total = lineAmount({ qtyMilli, qtyMicro: p.qtyMicro, unitPrice: p.unitPrice });
  } catch {
    // aşağıda reddedilir
  }
  if (!Number.isSafeInteger(total) || total > MAX_INPUT_KURUS) throw new DomainRuleError('INVALID', 'Satır toplamı çok büyük.');
  const id = newId('qi');
  try {
    await ctx.db.transaction(async (tx) => {
      const q = await loadQuote(tx, quoteId);
      if (q.status !== 'taslak') throw new DomainRuleError('QUOTE_LOCKED', LOCKED_MSG);
      const pos = await tx.get<{ n: number | null }>('SELECT max(position) AS n FROM quote_items WHERE quote_id = ?', [quoteId]);
      await tx.run('INSERT INTO quote_items (id, quote_id, position, description, qty_milli, qty_micro, unit, unit_price, source_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)', [
        id,
        quoteId,
        (pos?.n ?? -1) + 1,
        description,
        qtyMilli,
        p.qtyMicro,
        p.unit,
        p.unitPrice,
      ]);
      await tx.run('UPDATE quotes SET updated_at = ? WHERE id = ?', [ctx.clock.nowIso(), quoteId]);
    });
  } catch (e) {
    if (e instanceof DomainRuleError) throw e;
    mapSqlError(e);
  }
  return id;
}

/**
 * İş için düzenlenebilir taslak: açık taslak varsa o; kilitli (gönderilmiş/onaylı/reddedilmiş) geçerli teklif varsa
 * ondan revizyon; hiç teklif yoksa yeni teklif. İkinci bir teklif numarası açılmaz.
 */
export async function ensureDraftForJob(ctx: RepoContext, jobId: string): Promise<{ id: string; kind: 'existing' | 'revision' | 'new' }> {
  const found = await ctx.db.transaction(async (tx) => {
    const job = await tx.get<{ id: string }>('SELECT id FROM jobs WHERE id = ?', [jobId]);
    if (!job) throw new DomainRuleError('NOT_FOUND', 'İş bulunamadı.');
    const draft = await tx.get<{ id: string }>("SELECT id FROM quotes WHERE job_id = ? AND status = 'taslak'", [jobId]);
    if (draft) return { id: draft.id, kind: 'existing' as const };
    const current = await tx.get<{ id: string }>(
      "SELECT id FROM quotes WHERE job_id = ? AND status IN ('onaylandi','gonderildi','reddedildi') ORDER BY CASE status WHEN 'onaylandi' THEN 0 WHEN 'gonderildi' THEN 1 ELSE 2 END, revision DESC LIMIT 1",
      [jobId],
    );
    if (current) return { id: current.id, kind: 'revise' as const };
    const created = await insertDraftQuote(tx, ctx, { jobId });
    return { id: created.id, kind: 'new' as const };
  });
  if (found.kind !== 'revise') return { id: found.id, kind: found.kind };
  const r = await reviseQuote(ctx, found.id);
  return { id: r.id, kind: 'revision' };
}

/** Teklifin iç maliyeti (yalnızca işletme sahibi). Kayıt yoksa tümü girilmemiş. */
export async function getQuoteCosts(ctx: RepoContext, quoteId: string): Promise<QuoteCosts> {
  return readQuoteCosts(ctx.db, quoteId);
}

export async function readQuoteCosts(tx: Executor, quoteId: string): Promise<QuoteCosts> {
  const r = await tx.get<QuoteCosts>('SELECT material, labor, transport, other FROM quote_costs WHERE quote_id = ?', [quoteId]);
  return r ? { material: r.material, labor: r.labor, transport: r.transport, other: r.other } : { ...EMPTY_COSTS };
}

/** Maliyet ve iç not. Kilitli teklifte değişmez (revizyonda kopyalanır); veritabanı tetikleyicisi de korur. */
export async function saveQuoteCosts(ctx: RepoContext, quoteId: string, costs: QuoteCosts, internalNotes?: string): Promise<void> {
  const err = validateCosts(costs);
  if (err) throw new DomainRuleError('INVALID', err);
  if (internalNotes !== undefined && internalNotes.length > 2000) throw new DomainRuleError('INVALID', 'İç not en fazla 2000 karakter olabilir.');
  try {
    await ctx.db.transaction(async (tx) => {
      const q = await loadQuote(tx, quoteId);
      if (q.status !== 'taslak') throw new DomainRuleError('QUOTE_LOCKED', 'Teklif kilitli; maliyetler revizyonda düzenlenir.');
      const now = ctx.clock.nowIso();
      await tx.run(
        `INSERT INTO quote_costs (quote_id, material, labor, transport, other, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (quote_id) DO UPDATE SET material = excluded.material, labor = excluded.labor, transport = excluded.transport, other = excluded.other, updated_at = excluded.updated_at`,
        [quoteId, ...COST_KEYS.map((k) => costs[k]), now],
      );
      if (internalNotes !== undefined) await tx.run('UPDATE quotes SET internal_notes = ?, updated_at = ? WHERE id = ?', [internalNotes.trim(), now, quoteId]);
    });
  } catch (e) {
    if (e instanceof DomainRuleError) throw e;
    mapSqlError(e);
  }
}

/** Taslak → gönderildi. Anlık müşteri görünümü saklanır, teklif kilitlenir. */
export async function sendQuote(ctx: RepoContext, quoteId: string): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const q = await loadQuote(tx, quoteId);
    if (q.status !== 'taslak') return; // tekrar gönderim: durum değişmez
    const view = await customerView(tx, q);
    if (!view.items.length) throw new DomainRuleError('INVALID', 'Teklifte en az bir kalem olmalı.');
    const now = ctx.clock.nowIso();
    await tx.run("UPDATE quotes SET status = 'gonderildi', locked_snapshot = ?, sent_at = ?, updated_at = ? WHERE id = ?", [JSON.stringify(view), now, now, quoteId]);
  });
}

/** Onay: aynı işin diğer geçerli teklifleri revize_edildi olur (en fazla bir onaylı teklif). */
export async function approveQuote(ctx: RepoContext, quoteId: string): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const q = await loadQuote(tx, quoteId);
    if (q.status === 'onaylandi') return;
    if (q.status === 'revize_edildi' || q.status === 'reddedildi') throw new DomainRuleError('INVALID', 'Bu teklif artık geçerli değil.');
    const now = ctx.clock.nowIso();
    await tx.run("UPDATE quotes SET status = 'revize_edildi', superseded_by = ?, updated_at = ? WHERE job_id = ? AND id <> ? AND status IN ('gonderildi','onaylandi','taslak')", [
      quoteId,
      now,
      q.job_id,
      quoteId,
    ]);
    const snapshot = q.locked_snapshot ?? JSON.stringify(await customerView(tx, q));
    if (q.status === 'taslak') {
      await tx.run("UPDATE quotes SET locked_snapshot = ?, sent_at = COALESCE(sent_at, ?), updated_at = ? WHERE id = ?", [snapshot, now, now, quoteId]);
    }
    await tx.run("UPDATE quotes SET status = 'onaylandi', approved_at = ?, updated_at = ? WHERE id = ?", [now, now, quoteId]);
  });
}

/** Kilitli tekliften yeni taslak revizyon. Onaylı teklif, yeni revizyon onaylanana kadar geçerli kalır. */
export async function reviseQuote(ctx: RepoContext, quoteId: string): Promise<{ id: string; revision: number }> {
  return ctx.db.transaction(async (tx) => {
    const q = await loadQuote(tx, quoteId);
    const plan = revisionPlan(q);
    const draft = await tx.get<{ id: string }>("SELECT id FROM quotes WHERE job_id = ? AND status = 'taslak'", [q.job_id]);
    if (draft) throw new DomainRuleError('INVALID', 'Bu iş için açık bir taslak zaten var.');
    const id = newId('q');
    const now = ctx.clock.nowIso();
    const today = ctx.clock.today();
    const validDays = (await tx.get<{ d: number }>('SELECT quote_valid_days AS d FROM company WHERE id = 1'))?.d ?? 14;
    await tx.run(
      `INSERT INTO quotes (id, job_id, no, revision, status, quote_day, valid_until_day, discount_type, discount_value, vat_bp, deposit_bp, terms, notes, delivery_terms, internal_notes, created_at, updated_at)
       SELECT ?, job_id, no, ?, 'taslak', ?, ?, discount_type, discount_value, vat_bp, deposit_bp, terms, notes, delivery_terms, internal_notes, ?, ? FROM quotes WHERE id = ?`,
      [id, plan.newRevision, today, addDays(today, validDays), now, now, quoteId],
    );
    // İç maliyet yeni taslağa kopyalanır (önceki revizyonun kaydı korunur).
    await tx.run('INSERT INTO quote_costs (quote_id, material, labor, transport, other, updated_at) SELECT ?, material, labor, transport, other, ? FROM quote_costs WHERE quote_id = ?', [id, now, quoteId]);
    const items = await quoteItems(tx, quoteId);
    await insertItems(
      tx,
      id,
      items.map((it) => ({ description: it.description, qtyMilli: it.qty_milli, qtyMicro: it.qty_micro, unit: it.unit, unitPrice: it.unit_price, source: parseItemSource(it.source_json) })),
    );
    if (plan.supersedeCurrentNow) await tx.run("UPDATE quotes SET status = 'revize_edildi', superseded_by = ?, updated_at = ? WHERE id = ?", [id, now, quoteId]);
    return { id, revision: plan.newRevision };
  });
}

/**
 * Teklif toplamı. Kilitli teklifte saklanan anlık görünüm esas alınır (kaynak gerçek);
 * taslakta kalemlerden canlı hesaplanır.
 */
export async function quoteTotals(tx: Executor, q: QuoteRow): Promise<{ grandTotal: number; depositRequested: number }> {
  if (q.locked_snapshot) {
    const v = JSON.parse(q.locked_snapshot) as CustomerQuoteView;
    return { grandTotal: v.grandTotal, depositRequested: v.depositRequested };
  }
  const items = await quoteItems(tx, q.id);
  const c = calcQuote(
    items.map((i) => ({ qtyMilli: i.qty_milli, qtyMicro: i.qty_micro, unitPrice: i.unit_price })),
    discountOf(q),
    q.vat_bp,
    q.deposit_bp,
  );
  return { grandTotal: c.grandTotal, depositRequested: c.depositRequested };
}

export function getQuote(ctx: RepoContext, id: string): Promise<QuoteRow | null> {
  return ctx.db.get<QuoteRow>('SELECT * FROM quotes WHERE id = ?', [id]);
}

/**
 * Gönderilmiş teklif müşteri tarafından reddedildi. Bakiye doğmaz; yeni revizyon açılabilir.
 * Yalnızca "gönderildi" durumundan: taslak (gönderilmemiş) veya onaylı teklif (alacak doğurmuş) reddedilemez.
 */
export async function rejectQuote(ctx: RepoContext, quoteId: string): Promise<void> {
  try {
    await ctx.db.transaction(async (tx) => {
      const q = await loadQuote(tx, quoteId);
      if (q.status === 'reddedildi') return;
      if (q.status !== 'gonderildi') throw new DomainRuleError('QUOTE_TRANSITION', 'Yalnızca gönderilmiş teklif reddedildi olarak işaretlenebilir.');
      await tx.run("UPDATE quotes SET status = 'reddedildi', updated_at = ? WHERE id = ?", [ctx.clock.nowIso(), quoteId]);
    });
  } catch (e) {
    if (e instanceof DomainRuleError) throw e;
    mapSqlError(e);
  }
}
