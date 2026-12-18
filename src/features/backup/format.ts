/** Yedekleme ekranı metinleri ve biçimleri (saf; React Native'e bağımlı değil). */
import type { LastBackupInfo } from '../../backup/createBackup';
import type { MediaStatus } from '../../backup/manifest';
import type { BackupStage, Progress, RestoreStage } from '../../backup/types';
import { formatDateLong, toDayKey } from '../../domain/dates/dates';

/** ISO zaman → "16 Aralık 2026, 14:05" (cihaz saat dilimi) */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return `${formatDateLong(toDayKey(d))}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Bayt → "12,4 MB" / "840 KB" */
export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('tr-TR')} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

export function lastBackupLine(last: LastBackupInfo | null): string {
  if (!last) return 'Henüz yedek alınmadı';
  return `Son yedek: ${formatDateTime(last.createdAt)}${last.missingOriginals > 0 ? ' · eksik dosyalı' : ''}${last.exportedAt ? ' · dışa kaydedildi' : ' · yalnızca bu cihazda'}`;
}

export const BACKUP_STAGE_LABEL: Record<BackupStage, string> = {
  hazirlik: 'Hazırlanıyor',
  'anlik-goruntu': 'Veritabanının anlık kopyası alınıyor',
  'veritabani-dogrulama': 'Veritabanı denetleniyor',
  dosyalar: 'Veriler ve fotoğraflar yedek dosyasına yazılıyor',
  'arsiv-dogrulama': 'Yedek dosyası baştan okunarak doğrulanıyor',
  tamamlandi: 'Tamamlandı',
};

export const RESTORE_STAGE_LABEL: Record<RestoreStage, string> = {
  okunuyor: 'Yedek dosyası okunuyor',
  cikariliyor: 'Dosyalar geçici alana çıkarılıp doğrulanıyor',
  dogrulaniyor: 'Veritabanı denetleniyor',
  'guvenlik-yedegi': 'Mevcut verilerin güvenlik yedeği alınıyor',
  degistiriliyor: 'Veriler değiştiriliyor',
  kontrol: 'Geri yüklenen veriler denetleniyor',
  tamamlandi: 'Tamamlandı',
};

/** Gerçek ilerleme yalnızca bayt toplamı biliniyorsa yüzde olarak verilir; bilinmiyorsa null (sahte yüzde yok). */
export function progressRatio(p: Progress<string> | null): number | null {
  if (!p || p.total === null || p.total <= 0) return null;
  return Math.min(1, Math.max(0, p.done / p.total));
}

export interface SummaryItem {
  label: string;
  value: string;
}

export function countsSummary(counts: Record<string, number>): SummaryItem[] {
  const n = (k: string) => (counts[k] ?? 0).toLocaleString('tr-TR');
  return [
    { label: 'Müşteri', value: n('customers') },
    { label: 'İş', value: n('jobs') },
    { label: 'Fotoğraf', value: n('photos') },
    { label: 'Teklif', value: n('quotes') },
    { label: 'Tahsilat kaydı', value: n('payments') },
  ];
}

const n = (v: number) => v.toLocaleString('tr-TR');

/** Fotoğraf dosyalarının ayrı satırları: kayıt sayısı ≠ dosyası olan orijinal sayısı. */
export function mediaSummary(m: MediaStatus, backedLabel: string): SummaryItem[] {
  const rows: SummaryItem[] = [
    { label: 'Fotoğraf kaydı', value: n(m.photoRecords) },
    { label: backedLabel, value: n(m.originalsBacked) },
    { label: 'Eksik orijinal fotoğraf', value: n(m.originalsMissing) },
  ];
  if (m.derivedMissing > 0) rows.push({ label: 'Eksik önizleme/küçük resim (yeniden üretilebilir)', value: n(m.derivedMissing) });
  return rows;
}

export function missingOriginalsText(count: number): string {
  return `${n(count)} fotoğrafın orijinal dosyası yedekte yok.`;
}
