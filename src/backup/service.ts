/**
 * Yedekleme ekranının kullandığı servis: aynı anda tek işlem (çift dokunma / yarış yok), dosya seçimi iptali,
 * geri yüklemeden önce bekleyen yazmalar. React Native'den bağımsızdır; platform ve cihaz dışarıdan verilir.
 */
import type { Database } from '../database/database';
import { createBackup, LAST_BACKUP_FILE, readLastBackup, writeSmall, type CreatedBackup, type LastBackupInfo } from './createBackup';
import { readFacts } from './dbCheck';
import { BackupError } from './errors';
import { mediaStatus, type MediaStatus, type PhotoFileRole } from './manifest';
import { applyRestore, discardPreview, estimateDataBytes, inspectBackup, type ApplyResult, type BackupSource, type RestorePreview } from './restore';
import type { BackupPlatform, BackupStage, CancelToken, LiveDatabase, Progress, RestoreStage } from './types';

export interface BackupDevice {
  /** Sistem dosya seçicisi; iptalde null */
  pickBackupFile(): Promise<BackupSource | null>;
  canShare(): Promise<boolean>;
  /** Sistem paylaşım penceresi. Kapanması dosyanın kaydedildiği anlamına GELMEZ. */
  shareFile(rel: string): Promise<void>;
  /** Web görsel inceleme bağdaştırıcısı mı (gerçek cihaz dosya sistemi değil) */
  simulated: boolean;
}

export interface BackupOverview {
  counts: Record<string, number>;
  companyName: string | null;
  /** Veritabanı + fotoğraf klasörü (yaklaşık) */
  dataBytes: number;
  last: LastBackupInfo | null;
  /** Bu telefondaki fotoğraf dosyaları: kayıt / orijinali cihazda olan / orijinali eksik */
  media: MediaStatus;
}

let running: 'backup' | 'inspect' | 'restore' | null = null;

async function exclusive<T>(what: NonNullable<typeof running>, fn: () => Promise<T>): Promise<T> {
  if (running) throw new BackupError('BUSY', 'Başka bir yedekleme işlemi sürüyor; bitmesini bekleyin.');
  running = what;
  try {
    return await fn();
  } finally {
    running = null;
  }
}

export async function getOverview(platform: BackupPlatform, db: Database): Promise<BackupOverview> {
  const facts = await readFacts(db);
  // Veritabanının mantıksal boyutu (WAL dahil, her platformda aynı yöntem)
  const pages = await db.get<{ page_count: number }>('PRAGMA page_count');
  const size = await db.get<{ page_size: number }>('PRAGMA page_size');
  const dbBytes = (pages?.page_count ?? 0) * (size?.page_size ?? 0);
  const present: { role: PhotoFileRole }[] = [];
  const missing: { role: PhotoFileRole }[] = [];
  for (const ref of facts.photoRefs) (platform.fs.isDirectory(ref.path) || platform.fs.size(ref.path) === null ? missing : present).push(ref);
  return { media: mediaStatus(present, missing), counts: facts.counts, companyName: facts.companyName, dataBytes: estimateDataBytes(platform.fs, platform.dbPath, dbBytes), last: await readLastBackup(platform.fs) };
}

export function startBackup(o: { platform: BackupPlatform; live: Database; onProgress?: (p: Progress<BackupStage>) => void; cancel?: CancelToken }): Promise<CreatedBackup> {
  return exclusive('backup', () => createBackup(o));
}

/** Kullanıcının “güvenli bir yere kaydettim” onayı. */
export async function markExported(platform: BackupPlatform, fileName: string, at: Date): Promise<void> {
  const last = await readLastBackup(platform.fs);
  if (!last || last.fileName !== fileName) return;
  await writeSmall(platform.fs, LAST_BACKUP_FILE, JSON.stringify({ ...last, exportedAt: at.toISOString() }));
}

export type PickResult = { kind: 'cancelled' } | { kind: 'preview'; preview: RestorePreview };

export function pickAndInspect(o: { platform: BackupPlatform; device: BackupDevice; onProgress?: (p: Progress<RestoreStage>) => void; cancel?: CancelToken }): Promise<PickResult> {
  return exclusive('inspect', async () => {
    const source = await o.device.pickBackupFile();
    if (!source) return { kind: 'cancelled' };
    return { kind: 'preview', preview: await inspectBackup({ platform: o.platform, source, onProgress: o.onProgress, cancel: o.cancel }) };
  });
}

export function cancelPreview(platform: BackupPlatform, preview: RestorePreview): void {
  if (!running) discardPreview(platform, preview);
}

export function confirmRestore(o: {
  platform: BackupPlatform;
  live: LiveDatabase;
  preview: RestorePreview;
  /** Devam eden dosya yazmaları (ör. fotoğraf içe aktarma) */
  pendingWrites: () => number;
  onProgress?: (p: Progress<RestoreStage>) => void;
}): Promise<ApplyResult> {
  return exclusive('restore', async () => {
    if (o.pendingWrites() > 0) throw new BackupError('BUSY', 'Bir fotoğraf hâlâ kaydediliyor. Bittikten sonra tekrar deneyin; verileriniz değişmedi.');
    return applyRestore({ platform: o.platform, live: o.live, preview: o.preview, onProgress: o.onProgress, pendingWrites: o.pendingWrites });
  });
}
