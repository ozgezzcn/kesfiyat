import type { Migration } from './types';

/**
 * Şema v3: fotoğraf dosya meta verisi. v2 verisi korunur; yalnızca sütun eklenir.
 * - width/height: EXIF yönü uygulanmış (dik) ORİJİNAL boyut. Ölçü koordinatları bu uzayda saklanır.
 * - relative_path: dokunulmadan saklanan orijinal; preview_path/thumbnail_path ondan türetilir (yeniden üretilebilir).
 * - title: kullanıcıya görünen ad (display_name).
 * - Ölçü kaydı silinmez, arşivlenir (archived_at): geri alma ve ileride teklif kalemi bağlantıları için.
 */
export const V3_PHOTOS: Migration = {
  version: 3,
  name: 'photos_metadata',
  statements: [
    `ALTER TABLE photos ADD COLUMN thumbnail_path TEXT NOT NULL DEFAULT ''
      CHECK (thumbnail_path = '' OR (substr(thumbnail_path, 1, 1) <> '/' AND instr(thumbnail_path, ':') = 0 AND instr(thumbnail_path, '..') = 0))`,
    `ALTER TABLE photos ADD COLUMN preview_path TEXT NOT NULL DEFAULT ''
      CHECK (preview_path = '' OR (substr(preview_path, 1, 1) <> '/' AND instr(preview_path, ':') = 0 AND instr(preview_path, '..') = 0))`,
    `ALTER TABLE photos ADD COLUMN mime_type TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE photos ADD COLUMN file_size INTEGER NOT NULL DEFAULT 0 CHECK (file_size >= 0)`,
    `ALTER TABLE photos ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''`,
    `UPDATE photos SET updated_at = created_at WHERE updated_at = ''`,
    `CREATE INDEX IF NOT EXISTS idx_measurements_photo_active ON measurements (photo_id, archived_at)`,
  ],
};
