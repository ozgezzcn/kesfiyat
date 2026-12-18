/**
 * Yedekleme/geri yükleme hata kodları. Mesajlar kullanıcıya gösterilir (Türkçe, ne olduğunu ve verinin durumunu söyler).
 */
export type BackupErrorCode =
  | 'BUSY'
  | 'CANCELLED'
  | 'NO_SPACE'
  | 'ARCHIVE'
  | 'MANIFEST'
  | 'CHECKSUM'
  | 'SCHEMA_TOO_NEW'
  | 'DB_INVALID'
  | 'MISSING_FILE'
  | 'SAFETY_BACKUP'
  | 'RESTORE_FAILED'
  | 'IO';

export class BackupError extends Error {
  constructor(
    readonly code: BackupErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

export function asBackupError(e: unknown, fallback: BackupErrorCode = 'IO'): BackupError {
  if (e instanceof BackupError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  if (/ENOSPC|no space|disk full|SQLITE_FULL/i.test(msg)) return new BackupError('NO_SPACE', 'Cihazda yeterli boş alan yok. Yer açıp tekrar deneyin.');
  return new BackupError(fallback, `Dosya işlemi başarısız: ${msg}`);
}
