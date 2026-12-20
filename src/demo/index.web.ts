/**
 * Web demo bağlantı noktası — WEB sürümü. EXPO_PUBLIC_DEMO_MODE=true ile derlenmediyse (görsel QA web sürümü)
 * native saplamayla aynı şekilde hiçbir şey yapmaz.
 */
import type { ComponentType } from 'react';

import type { RepoContext } from '../database/repositories/context';
import type { ImportResult } from '../features/photos/photoImport';
import { parseThemePreference } from '../store/themePreference';
import { usePreferences } from '../store/preferences';
import { WEB_KEY_PREFIX } from '../store/webStorage';
import { DEMO_MODE } from './config';
import { DemoBadge as Badge, DemoDialogsOnly as DialogsOnly, DemoOverlays as Overlays, DemoSettingsSection as SettingsSection, guardExternalAction as guard } from './DemoChrome.web';
import { DemoShowcase as Showcase } from './DemoShowcase.web';
import { demoAfterOpen, demoBeforeOpen, describeDemoStartupError } from './demoStartup.web';
import { importSamplePhoto as importSample } from './samplePhoto.web';
import { installWebAlert } from './WebDialogHost.web';

export type ExternalActionKind = 'call' | 'whatsapp' | 'maps';

export interface DemoDatabaseHooks {
  beforeOpen: () => Promise<void>;
  afterOpen: (ctx: RepoContext) => Promise<void>;
}

type Win = {
  top: unknown;
  self: unknown;
  innerWidth: number;
  innerHeight: number;
  matchMedia?: (q: string) => { matches: boolean };
  addEventListener(t: 'storage', f: (e: { key: string | null; newValue: string | null }) => void): void;
};
const win = typeof window === 'undefined' ? null : (window as unknown as Win);

/** Masaüstü: geniş ekran + fare/izleme dörtgeni + en üst pencere. Telefon ve tablette uygulama tam ekran açılır. */
function computeShowcase(): boolean {
  if (!DEMO_MODE || !win) return false;
  try {
    if (win.top !== win.self) return false; // telefon önizlemesinin içindeki uygulama
  } catch {
    return false;
  }
  const finePointer = win.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? true;
  return finePointer && win.innerWidth >= 1024 && win.innerHeight >= 560;
}

if (DEMO_MODE && win) {
  installWebAlert();
  // Tema: tanıtım sayfası ile telefon önizlemesindeki uygulama aynı tercihi paylaşır (aynı köken, storage olayı).
  win.addEventListener('storage', (e) => {
    if (e.key !== `${WEB_KEY_PREFIX}pref.theme`) return;
    const next = parseThemePreference(e.newValue);
    if (usePreferences.getState().theme !== next) usePreferences.setState({ theme: next });
  });
}

export const DEMO_ACTIVE: boolean = DEMO_MODE;
export const DEMO_SHOWCASE: boolean = computeShowcase();
export const demoDatabaseHooks: DemoDatabaseHooks | null = DEMO_MODE ? { beforeOpen: demoBeforeOpen, afterOpen: demoAfterOpen } : null;
export const describeStartupError = (message: string): string => (DEMO_MODE ? describeDemoStartupError(message) : message);
export const guardExternalAction = (kind: ExternalActionKind): boolean => (DEMO_MODE ? guard(kind) : false);
export const importSamplePhoto: ((ctx: RepoContext, jobId: string) => Promise<ImportResult>) | null = DEMO_MODE ? importSample : null;

export const DemoShowcase: ComponentType | null = DEMO_MODE ? Showcase : null;
export const DemoOverlays: ComponentType | null = DEMO_MODE ? Overlays : null;
export const DemoDialogsOnly: ComponentType | null = DEMO_MODE ? DialogsOnly : null;
export const DemoBadge: ComponentType | null = DEMO_MODE ? Badge : null;
export const DemoSettingsSection: ComponentType | null = DEMO_MODE ? SettingsSection : null;
