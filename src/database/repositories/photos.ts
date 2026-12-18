/**
 * Fotoğraf ve ölçü kayıtları. Dosyalar SQLite'ta DEĞİL, uygulama belge klasöründe; burada yalnızca göreli yol.
 * Kaldırma = arşivleme (geri alınabilir). Ölçü kaydı silinmez; arşivlenir.
 */
import type { LengthUnit } from '../../domain/measurements/measurements';
import { MAX_LENGTH_MM } from '../../domain/measurements/measurements';
import { DomainRuleError, type RepoContext } from './context';

export interface PhotoRecord {
  id: string;
  job_id: string;
  relative_path: string;
  preview_path: string;
  thumbnail_path: string;
  title: string;
  width: number;
  height: number;
  orientation: number;
  mime_type: string;
  file_size: number;
  created_at: string;
  updated_at: string;
  measurement_count: number;
}

const PHOTO_SELECT = `SELECT p.id, p.job_id, p.relative_path, p.preview_path, p.thumbnail_path, p.title, p.width, p.height, p.orientation,
  p.mime_type, p.file_size, p.created_at, p.updated_at,
  (SELECT count(*) FROM measurements m WHERE m.photo_id = p.id AND m.archived_at IS NULL) AS measurement_count
  FROM photos p`;

export function listJobPhotos(ctx: RepoContext, jobId: string): Promise<PhotoRecord[]> {
  return ctx.db.all<PhotoRecord>(`${PHOTO_SELECT} WHERE p.job_id = ? AND p.archived_at IS NULL ORDER BY p.created_at, p.rowid`, [jobId]);
}

export function getPhoto(ctx: RepoContext, id: string): Promise<(PhotoRecord & { job_no: string; job_title: string; archived_at: string | null }) | null> {
  return ctx.db.get(
    `SELECT x.*, j.no AS job_no, j.title AS job_title, ph.archived_at FROM (${PHOTO_SELECT} WHERE p.id = ?) x
     JOIN jobs j ON j.id = x.job_id JOIN photos ph ON ph.id = x.id`,
    [id],
  );
}

/** Fotoğraf içe aktarma için varlık kontrolleri (arşivlenmiş kayıtlar da sayılır). */
export async function jobExists(ctx: RepoContext, jobId: string): Promise<boolean> {
  return !!(await ctx.db.get('SELECT 1 AS x FROM jobs WHERE id = ?', [jobId]));
}

export async function photoExists(ctx: RepoContext, id: string): Promise<boolean> {
  return !!(await ctx.db.get('SELECT 1 AS x FROM photos WHERE id = ?', [id]));
}

/** Varsayılan fotoğraf adı: "Fotoğraf 3" (işteki arşivlenmemiş fotoğraf sayısına göre). */
export async function nextPhotoTitle(ctx: RepoContext, jobId: string): Promise<string> {
  const r = await ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM photos WHERE job_id = ?', [jobId]);
  return `Fotoğraf ${(r?.n ?? 0) + 1}`;
}

export async function renamePhoto(ctx: RepoContext, id: string, title: string): Promise<void> {
  const t = title.trim().replace(/\s+/g, ' ');
  if (!t) throw new DomainRuleError('INVALID', 'Fotoğraf adı boş olamaz.');
  const r = await ctx.db.run('UPDATE photos SET title = ?, updated_at = ? WHERE id = ?', [t.slice(0, 80), ctx.clock.nowIso(), id]);
  if (r.changes === 0) throw new DomainRuleError('NOT_FOUND', 'Fotoğraf bulunamadı.');
}

/** Geri alınabilir kaldırma: dosya ve ölçüler korunur; yalnızca listeden gizlenir. */
export async function setPhotoArchived(ctx: RepoContext, id: string, archived: boolean): Promise<void> {
  const now = ctx.clock.nowIso();
  const r = await ctx.db.run('UPDATE photos SET archived_at = ?, updated_at = ? WHERE id = ?', [archived ? now : null, now, id]);
  if (r.changes === 0) throw new DomainRuleError('NOT_FOUND', 'Fotoğraf bulunamadı.');
}

// ---------------------------------------------------------------- Ölçüler

export interface MeasurementState {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Kullanıcının metreyle aldığı değer (mm). Çizgi uzunluğundan HESAPLANMAZ. */
  valueMm: number;
  unit: LengthUnit;
  label: string;
}

export function loadMeasurements(ctx: RepoContext, photoId: string): Promise<MeasurementState[]> {
  return ctx.db.all<MeasurementState>(
    `SELECT id, x1, y1, x2, y2, value_mm AS valueMm, unit, label FROM measurements
     WHERE photo_id = ? AND archived_at IS NULL AND value_mm IS NOT NULL ORDER BY created_at, rowid`,
    [photoId],
  );
}

export interface MeasurementChanges {
  upserts: readonly MeasurementState[];
  /** Arşivlenecek (editörde silinen) ölçü kimlikleri */
  removals: readonly string[];
}

/**
 * Editör değişikliklerini tek transaction'da yazar (ya hepsi ya hiçbiri).
 * - Başka fotoğrafa ait kimlik güncellenemez (ölçü fotoğraflar arasında taşınamaz).
 * - Koordinatlar fotoğrafın dik orijinal boyutu içinde olmalı (DB CHECK ayrıca korur).
 * - Silme = arşiv; geri alma/yineleme aynı kimliği tekrar etkinleştirir.
 */
export async function applyMeasurementChanges(ctx: RepoContext, photoId: string, ch: MeasurementChanges): Promise<void> {
  if (!ch.upserts.length && !ch.removals.length) return;
  await ctx.db.transaction(async (tx) => {
    const photo = await tx.get<{ width: number; height: number; orientation: number }>('SELECT width, height, orientation FROM photos WHERE id = ?', [photoId]);
    if (!photo) throw new DomainRuleError('NOT_FOUND', 'Fotoğraf bulunamadı.');
    const now = ctx.clock.nowIso();
    for (const m of ch.upserts) {
      if (!Number.isSafeInteger(m.valueMm) || m.valueMm <= 0 || m.valueMm > MAX_LENGTH_MM) throw new DomainRuleError('INVALID', 'Ölçü değeri geçersiz.');
      const owner = await tx.get<{ photo_id: string }>('SELECT photo_id FROM measurements WHERE id = ?', [m.id]);
      if (owner && owner.photo_id !== photoId) throw new DomainRuleError('INVALID', 'Ölçü başka bir fotoğrafa ait.');
      await tx.run(
        `INSERT INTO measurements (id, photo_id, image_width, image_height, orientation, x1, y1, x2, y2, value_mm, unit, label, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET x1 = excluded.x1, y1 = excluded.y1, x2 = excluded.x2, y2 = excluded.y2,
           value_mm = excluded.value_mm, unit = excluded.unit, label = excluded.label, updated_at = excluded.updated_at, archived_at = NULL`,
        [m.id, photoId, photo.width, photo.height, photo.orientation, m.x1, m.y1, m.x2, m.y2, m.valueMm, m.unit, m.label, now, now],
      );
    }
    for (const id of ch.removals) {
      await tx.run('UPDATE measurements SET archived_at = ?, updated_at = ? WHERE id = ? AND photo_id = ? AND archived_at IS NULL', [now, now, id, photoId]);
    }
  });
}
