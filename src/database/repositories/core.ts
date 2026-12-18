/**
 * Müşteri, iş, durum geçmişi, fotoğraf ve ölçü kayıtları.
 */
import { phoneKey } from '../../domain/customers/customers';
import type { DayKey } from '../../domain/dates/dates';
import { formatJobNo, formatQuoteNo, type JobStatus } from '../../domain/jobs/jobs';
import type { LengthUnit } from '../../domain/measurements/measurements';
import { localClockParts } from '../../domain/schedule/schedule';
import { buildSearchText, cleanName } from '../../domain/text/search';
import { newId } from '../../utils/ids';
import type { Executor } from '../database';
import { DomainRuleError, type RepoContext } from './context';

/** Çakışmasız numara: transaction içinde sayaç artırılır (UNIQUE kısıtı ayrıca korur). */
export async function nextNumber(tx: Executor, kind: 'job' | 'quote', year: number): Promise<string> {
  const row = await tx.get<{ last_value: number }>(
    `INSERT INTO number_sequences (kind, year, last_value) VALUES (?, ?, 1)
     ON CONFLICT (kind, year) DO UPDATE SET last_value = last_value + 1
     RETURNING last_value`,
    [kind, year],
  );
  if (!row) throw new Error('Numara üretilemedi');
  return kind === 'job' ? formatJobNo(year, row.last_value) : formatQuoteNo(year, row.last_value);
}

// ---------------------------------------------------------------- Firma

export interface CompanyRow {
  name: string;
  owner_name: string;
  phone: string;
  email: string;
  address: string;
  tax_office: string;
  tax_no: string;
  iban: string;
  logo_data: string;
  default_vat_bp: number;
  default_deposit_bp: number;
  quote_valid_days: number;
  quote_terms: string;
}

const COMPANY_COLS = 'name, owner_name, phone, email, address, tax_office, tax_no, iban, logo_data, default_vat_bp, default_deposit_bp, quote_valid_days, quote_terms';

export async function getCompany(ctx: RepoContext): Promise<CompanyRow | null> {
  return ctx.db.get<CompanyRow>(`SELECT ${COMPANY_COLS} FROM company WHERE id = 1`);
}

/** Verilmeyen alanlar mevcut değeriyle korunur (kısmi güncelleme veri silmez). */
export async function saveCompany(ctx: RepoContext, c: Partial<CompanyRow> & { name: string }): Promise<void> {
  const name = cleanName(c.name);
  if (!name) throw new DomainRuleError('INVALID', 'Firma adı gerekli.');
  c = { ...c, name };
  await ctx.db.transaction(async (tx) => {
    const cur = await tx.get<CompanyRow>(`SELECT ${COMPANY_COLS} FROM company WHERE id = 1`);
    const v = (k: keyof CompanyRow, d: string | number) => c[k] ?? cur?.[k] ?? d;
    await tx.run(
      `INSERT INTO company (id, name, owner_name, phone, email, address, tax_office, tax_no, iban, logo_data, default_vat_bp, default_deposit_bp, quote_valid_days, quote_terms, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, owner_name = excluded.owner_name, phone = excluded.phone, email = excluded.email,
         address = excluded.address, tax_office = excluded.tax_office, tax_no = excluded.tax_no, iban = excluded.iban, logo_data = excluded.logo_data,
         default_vat_bp = excluded.default_vat_bp, default_deposit_bp = excluded.default_deposit_bp,
         quote_valid_days = excluded.quote_valid_days, quote_terms = excluded.quote_terms, updated_at = excluded.updated_at`,
      [
        c.name,
        v('owner_name', ''),
        v('phone', ''),
        v('email', ''),
        v('address', ''),
        v('tax_office', ''),
        v('tax_no', ''),
        v('iban', ''),
        v('logo_data', ''),
        v('default_vat_bp', 2000),
        v('default_deposit_bp', 3000),
        v('quote_valid_days', 14),
        v('quote_terms', ''),
        ctx.clock.nowIso(),
      ],
    );
  });
}

// ---------------------------------------------------------------- Müşteri

export interface NewCustomer {
  /** Form açılırken üretilen kimlik verilirse oluşturma idempotenttir (çift dokunuş tek kayıt). */
  id?: string;
  name: string;
  type?: 'bireysel' | 'kurumsal';
  phone?: string;
  district?: string;
  address?: string;
  note?: string;
}

function customerFields(c: NewCustomer) {
  const name = cleanName(c.name);
  if (!name) throw new DomainRuleError('INVALID', 'Ad veya firma adı gerekli.');
  const phone = c.phone?.trim() ?? '';
  const district = c.district?.trim() ?? '';
  const address = c.address?.trim() ?? '';
  return { name, type: c.type ?? 'bireysel', phone, district, address, note: c.note?.trim() ?? '', search: buildSearchText(name, district, address), phoneDigits: phone ? phoneKey(phone) : '' };
}

/** Aynı adlı müşteri serbesttir (farklı kişiler olabilir). */
export async function createCustomer(ctx: RepoContext, c: NewCustomer): Promise<string> {
  const f = customerFields(c);
  const id = c.id ?? newId('c');
  const now = ctx.clock.nowIso();
  await ctx.db.run(
    `INSERT INTO customers (id, type, name, phone, district, address, note, search_text, phone_digits, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
    [id, f.type, f.name, f.phone, f.district, f.address, f.note, f.search, f.phoneDigits, now, now],
  );
  return id;
}

export async function updateCustomer(ctx: RepoContext, id: string, c: NewCustomer): Promise<void> {
  const f = customerFields(c);
  const r = await ctx.db.run(
    `UPDATE customers SET type = ?, name = ?, phone = ?, district = ?, address = ?, note = ?, search_text = ?, phone_digits = ?, updated_at = ? WHERE id = ?`,
    [f.type, f.name, f.phone, f.district, f.address, f.note, f.search, f.phoneDigits, ctx.clock.nowIso(), id],
  );
  if (r.changes === 0) throw new DomainRuleError('NOT_FOUND', 'Müşteri bulunamadı.');
}

/** Aynı telefonla kayıtlı müşteriler (uyarı için; kayıt engellenmez). */
export function findCustomersByPhone(ctx: RepoContext, phone: string, excludeId?: string): Promise<{ id: string; name: string; archived: number }[]> {
  const key = phone.trim() ? phoneKey(phone) : '';
  if (key.length < 7) return Promise.resolve([]);
  return ctx.db.all('SELECT id, name, archived_at IS NOT NULL AS archived FROM customers WHERE phone_digits = ? AND id <> ? ORDER BY name', [key, excludeId ?? '']);
}

export interface CustomerRecord {
  id: string;
  name: string;
  type: 'bireysel' | 'kurumsal';
  phone: string;
  district: string;
  address: string;
  note: string;
  archived_at: string | null;
  created_at: string;
}

export function getCustomer(ctx: RepoContext, id: string): Promise<CustomerRecord | null> {
  return ctx.db.get<CustomerRecord>('SELECT id, name, type, phone, district, address, note, archived_at, created_at FROM customers WHERE id = ?', [id]);
}

export interface CustomerRow {
  id: string;
  name: string;
  type: string;
  phone: string;
  district: string;
}

export function listCustomers(ctx: RepoContext): Promise<CustomerRow[]> {
  return ctx.db.all<CustomerRow>('SELECT id, name, type, phone, district FROM customers WHERE archived_at IS NULL ORDER BY name');
}

/** Arşivden çıkarma her zaman serbesttir. Arşivleme kuralı çağıran tarafta (finans bilgisiyle) denetlenir. */
export async function setCustomerArchived(ctx: RepoContext, id: string, archived: boolean): Promise<void> {
  const now = ctx.clock.nowIso();
  const r = await ctx.db.run('UPDATE customers SET archived_at = ?, updated_at = ? WHERE id = ?', [archived ? now : null, now, id]);
  if (r.changes === 0) throw new DomainRuleError('NOT_FOUND', 'Müşteri bulunamadı.');
}

// ---------------------------------------------------------------- İş

export interface NewJob {
  /** Form açılırken üretilen kimlik verilirse oluşturma idempotenttir. */
  id?: string;
  customerId: string;
  title: string;
  status?: JobStatus;
  dueDay?: DayKey | null;
  paymentDueDay?: DayKey | null;
  /** Montaj zamanı (ISO zaman damgası). v6 sonrası plan job_events tablosuna planlı montaj olarak yazılır. */
  installAt?: string | null;
  /** Boşsa müşterinin o anki adresi iş adresine KOPYALANIR (sonradan müşteri adresi değişse de iş adresi değişmez). */
  address?: string;
  notes?: string;
  /** Geliştirme örnek verisi için sabit numara; normal akışta verilmez */
  no?: string;
}

export interface JobRow {
  id: string;
  no: string;
  customer_id: string;
  customer_name: string;
  title: string;
  status: JobStatus;
  due_day: DayKey | null;
  payment_due_day: DayKey | null;
  install_at: string | null;
}

export async function createJob(ctx: RepoContext, j: NewJob): Promise<{ id: string; no: string; created: boolean }> {
  const title = cleanName(j.title);
  if (!title) throw new DomainRuleError('INVALID', 'İş başlığı gerekli.');
  const id = j.id ?? newId('j');
  const status = j.status ?? 'kesif';
  return ctx.db.transaction(async (tx) => {
    const existing = await tx.get<{ id: string; no: string }>('SELECT id, no FROM jobs WHERE id = ?', [id]);
    if (existing) return { ...existing, created: false };
    const customer = await tx.get<{ address: string; district: string }>('SELECT address, district FROM customers WHERE id = ?', [j.customerId]);
    const address = j.address?.trim() || [customer?.address, customer?.district].filter(Boolean).join(', ');
    const now = ctx.clock.nowIso();
    const no = j.no ?? (await nextNumber(tx, 'job', Number(ctx.clock.today().slice(0, 4))));
    await tx.run(
      `INSERT INTO jobs (id, no, customer_id, title, status, address, due_day, install_at, payment_due_day, notes, search_text, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, no, j.customerId, title, status, address, j.dueDay ?? null, j.installAt ?? null, j.paymentDueDay ?? null, j.notes?.trim() ?? '', buildSearchText(title, no), now, now],
    );
    await tx.run(`INSERT INTO job_status_history (id, job_id, from_status, to_status, note, at, kind) VALUES (?, ?, NULL, ?, ?, ?, 'create')`, [newId('h'), id, status, 'İş oluşturuldu', now]);
    const install = j.installAt ? new Date(j.installAt) : null;
    if (install && !Number.isNaN(install.getTime()) && status !== 'iptal') {
      const { day, time } = localClockParts(install);
      await tx.run(
        "INSERT INTO job_events (id, job_id, kind, day, time, status, note, created_at, updated_at, done_at) VALUES (?, ?, 'montaj', ?, ?, ?, '', ?, ?, ?)",
        [newId('evt'), id, day, time, status === 'tamamlandi' ? 'done' : 'planned', now, now, status === 'tamamlandi' ? now : null],
      );
    }
    return { id, no, created: true };
  });
}

export interface JobEdit {
  title: string;
  address: string;
  dueDay: DayKey | null;
  notes: string;
}

/** İş bilgisi düzenleme. Durum, müşteri ve numara burada değişmez. */
export async function updateJob(ctx: RepoContext, id: string, e: JobEdit): Promise<void> {
  const title = cleanName(e.title);
  if (!title) throw new DomainRuleError('INVALID', 'İş başlığı gerekli.');
  await ctx.db.transaction(async (tx) => {
    const job = await tx.get<{ no: string }>('SELECT no FROM jobs WHERE id = ?', [id]);
    if (!job) throw new DomainRuleError('NOT_FOUND', 'İş bulunamadı.');
    await tx.run('UPDATE jobs SET title = ?, address = ?, due_day = ?, notes = ?, search_text = ?, updated_at = ? WHERE id = ?', [
      title,
      e.address.trim(),
      e.dueDay,
      e.notes.trim(),
      buildSearchText(title, job.no),
      ctx.clock.nowIso(),
      id,
    ]);
  });
}

/** Durum değişikliği ve geçmiş kaydı tek transaction'da. Teklif ve finans durumunu ETKİLEMEZ. */
export async function changeJobStatus(ctx: RepoContext, jobId: string, to: JobStatus, note = ''): Promise<{ from: JobStatus; historyId: string | null }> {
  return ctx.db.transaction(async (tx) => {
    const cur = await tx.get<{ status: JobStatus }>('SELECT status FROM jobs WHERE id = ?', [jobId]);
    if (!cur) throw new DomainRuleError('NOT_FOUND', 'İş bulunamadı.');
    if (cur.status === to) return { from: cur.status, historyId: null };
    const now = ctx.clock.nowIso();
    const historyId = newId('h');
    await tx.run('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?', [to, now, jobId]);
    await tx.run("INSERT INTO job_status_history (id, job_id, from_status, to_status, note, at, kind) VALUES (?, ?, ?, ?, ?, ?, 'change')", [historyId, jobId, cur.status, to, note, now]);
    return { from: cur.status, historyId };
  });
}

/**
 * Son durum değişikliğini geri alma: geçmiş silinmez, telafi kaydı ('undo') eklenir.
 * Geri alınmak istenen kayıt artık en son kayıt değilse (arada başka değişiklik olduysa) reddedilir.
 */
export async function undoStatusChange(ctx: RepoContext, jobId: string, historyId: string): Promise<{ restored: JobStatus }> {
  return ctx.db.transaction(async (tx) => {
    const last = await tx.get<{ id: string; from_status: JobStatus | null; to_status: JobStatus; kind: string }>(
      'SELECT id, from_status, to_status, kind FROM job_status_history WHERE job_id = ? ORDER BY at DESC, rowid DESC LIMIT 1',
      [jobId],
    );
    if (!last || last.id !== historyId) throw new DomainRuleError('STALE_UNDO', 'Bu değişiklikten sonra başka bir değişiklik yapıldı; geri alınamaz.');
    if (last.kind !== 'change' || !last.from_status) throw new DomainRuleError('INVALID', 'Bu kayıt geri alınamaz.');
    const job = await tx.get<{ status: JobStatus }>('SELECT status FROM jobs WHERE id = ?', [jobId]);
    if (job?.status !== last.to_status) throw new DomainRuleError('STALE_UNDO', 'İşin durumu değişmiş; geri alınamaz.');
    const now = ctx.clock.nowIso();
    await tx.run('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?', [last.from_status, now, jobId]);
    await tx.run("INSERT INTO job_status_history (id, job_id, from_status, to_status, note, at, kind, undoes_id) VALUES (?, ?, ?, ?, ?, ?, 'undo', ?)", [
      newId('h'),
      jobId,
      last.to_status,
      last.from_status,
      'Geri alındı',
      now,
      historyId,
    ]);
    return { restored: last.from_status };
  });
}

const JOB_SELECT = `SELECT j.id, j.no, j.customer_id, c.name AS customer_name, j.title, j.status, j.due_day, j.payment_due_day, j.install_at
  FROM jobs j JOIN customers c ON c.id = j.customer_id`;

export function getJob(ctx: RepoContext, id: string): Promise<JobRow | null> {
  return ctx.db.get<JobRow>(`${JOB_SELECT} WHERE j.id = ?`, [id]);
}

export interface HistoryRow {
  id: string;
  from_status: JobStatus | null;
  to_status: JobStatus;
  note: string;
  at: string;
  kind: 'create' | 'change' | 'undo';
}

export function jobHistory(ctx: RepoContext, jobId: string): Promise<HistoryRow[]> {
  return ctx.db.all('SELECT id, from_status, to_status, note, at, kind FROM job_status_history WHERE job_id = ? ORDER BY at, rowid', [jobId]);
}

// ---------------------------------------------------------------- Fotoğraf ve ölçü

export interface NewPhoto {
  id?: string;
  jobId: string;
  /** Uygulama belge klasörüne göre göreli yol, ör. "photos/j41/p1.jpg" */
  relativePath: string;
  width: number;
  height: number;
  orientation?: number;
  title?: string;
  previewPath?: string;
  thumbnailPath?: string;
  mimeType?: string;
  fileSize?: number;
}

export async function addPhoto(ctx: RepoContext, p: NewPhoto): Promise<string> {
  const id = p.id ?? newId('p');
  await ctx.db.run(
    `INSERT INTO photos (id, job_id, relative_path, title, width, height, orientation, preview_path, thumbnail_path, mime_type, file_size, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, p.jobId, p.relativePath, p.title ?? '', p.width, p.height, p.orientation ?? 1, p.previewPath ?? '', p.thumbnailPath ?? '', p.mimeType ?? '', p.fileSize ?? 0, ctx.clock.nowIso(), ctx.clock.nowIso()],
  );
  return id;
}

export interface MeasurementInput {
  id?: string;
  photoId: string;
  /** Orijinal görsel piksel uzayında uç noktalar */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  valueMm: number | null;
  unit: LengthUnit;
  label?: string;
  note?: string;
}

export interface MeasurementRow {
  id: string;
  photo_id: string;
  image_width: number;
  image_height: number;
  orientation: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  value_mm: number | null;
  unit: LengthUnit;
  label: string;
}

/** Ekle veya güncelle. Görsel boyutu ve yönü fotoğraftan kopyalanır: koordinatların referans çerçevesi kayıtla birlikte saklanır. */
export async function saveMeasurement(ctx: RepoContext, m: MeasurementInput): Promise<string> {
  const id = m.id ?? newId('m');
  return ctx.db.transaction(async (tx) => {
    const photo = await tx.get<{ width: number; height: number; orientation: number }>('SELECT width, height, orientation FROM photos WHERE id = ?', [m.photoId]);
    if (!photo) throw new DomainRuleError('NOT_FOUND', 'Fotoğraf bulunamadı.');
    const now = ctx.clock.nowIso();
    await tx.run(
      `INSERT INTO measurements (id, photo_id, image_width, image_height, orientation, x1, y1, x2, y2, value_mm, unit, label, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET x1 = excluded.x1, y1 = excluded.y1, x2 = excluded.x2, y2 = excluded.y2,
         value_mm = excluded.value_mm, unit = excluded.unit, label = excluded.label, note = excluded.note, updated_at = excluded.updated_at, archived_at = NULL`,
      [id, m.photoId, photo.width, photo.height, photo.orientation, m.x1, m.y1, m.x2, m.y2, m.valueMm, m.unit, m.label ?? '', m.note ?? '', now, now],
    );
    return id;
  });
}

export function listMeasurements(ctx: RepoContext, photoId: string): Promise<MeasurementRow[]> {
  return ctx.db.all<MeasurementRow>(
    'SELECT id, photo_id, image_width, image_height, orientation, x1, y1, x2, y2, value_mm, unit, label FROM measurements WHERE photo_id = ? AND archived_at IS NULL ORDER BY created_at, rowid',
    [photoId],
  );
}
