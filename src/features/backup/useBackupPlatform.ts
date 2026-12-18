import { useMemo } from 'react';

import { appBackupDevice, appBackupPlatform } from '../../backup/expoPlatform';
import type { BackupDevice } from '../../backup/service';
import type { BackupPlatform } from '../../backup/types';

export type PlatformState = { ok: true; platform: BackupPlatform; device: BackupDevice } | { ok: false; message: string };

/** Cihazın yedekleme bağdaştırıcısı. Desteklenmeyen durumda açık hata (sessizce yanlış klasöre yazılmaz). */
export function useBackupPlatform(): PlatformState {
  return useMemo(() => {
    try {
      return { ok: true, platform: appBackupPlatform(), device: appBackupDevice };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }, []);
}
