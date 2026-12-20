/**
 * Web demo bağlantı noktası — NATIVE ve test sürümü: hiçbir şey yapmaz.
 * Web paketinde Metro bunun yerine index.web.ts'i alır (ikisi de .ts olmalı: Metro uzantıları sırayla dener). Bu dosya demo verisini, örnek fotoğrafı veya demo
 * araçlarını İÇE AKTARMAZ: iOS/Android üretim paketine demo kodu girmez.
 */
import type { ComponentType } from 'react';

import type { RepoContext } from '../database/repositories/context';
import type { ImportResult } from '../features/photos/photoImport';

export type ExternalActionKind = 'call' | 'whatsapp' | 'maps';

export interface DemoDatabaseHooks {
  beforeOpen: () => Promise<void>;
  afterOpen: (ctx: RepoContext) => Promise<void>;
}

/** Demo modu etkin mi (yalnızca web demo paketinde true) */
export const DEMO_ACTIVE: boolean = false;
/** Masaüstü tanıtım sayfası gösterilsin mi (yalnızca web demo, geniş ekran, en üst pencere) */
export const DEMO_SHOWCASE: boolean = false;
export const demoDatabaseHooks: DemoDatabaseHooks | null = null;
export const describeStartupError = (message: string): string => message;
export const guardExternalAction = (_kind: ExternalActionKind): boolean => false;
export const importSamplePhoto: ((ctx: RepoContext, jobId: string) => Promise<ImportResult>) | null = null;

export const DemoShowcase: ComponentType | null = null;
export const DemoOverlays: ComponentType | null = null;
export const DemoDialogsOnly: ComponentType | null = null;
export const DemoBadge: ComponentType | null = null;
export const DemoSettingsSection: ComponentType | null = null;
