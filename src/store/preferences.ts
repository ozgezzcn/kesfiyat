/**
 * Zustand: yalnızca UI tercihleri ve geçici UI durumu. İş verisi burada TUTULMAZ (tek kaynak SQLite).
 * Tema tercihi kalıcıdır ve ilk render'dan ÖNCE eşzamanlı okunur (yanlış tema parlaması yok).
 * Native: expo-sqlite/kv-store. Web: localStorage (themeStorage.web.ts — web SQLite ile açılış çakışması önlenir).
 */
import { create } from 'zustand';

import { loadThemePreference, readThemePreference, writeThemePreference, type ThemePreference } from './themeStorage';

export type { ThemePreference };

export interface ToastMessage {
  id: number;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'default' | 'danger';
}

interface PreferencesState {
  theme: ThemePreference;
  setTheme: (t: ThemePreference) => void;
  /** Veri değiştiğinde ekranların yeniden okuması için sayaç (polling yok) */
  dataVersion: number;
  bumpData: () => void;
  toast: ToastMessage | null;
  showToast: (t: Omit<ToastMessage, 'id'>) => void;
  hideToast: (id: number) => void;
}

let toastSeq = 0;
let themeTouched = false;

export const usePreferences = create<PreferencesState>((set) => ({
  theme: readThemePreference(),
  setTheme: (theme) => {
    themeTouched = true;
    writeThemePreference(theme);
    set({ theme });
  },
  dataVersion: 0,
  bumpData: () => set((s) => ({ dataVersion: s.dataVersion + 1 })),
  toast: null,
  showToast: (t) => set({ toast: { ...t, id: ++toastSeq } }),
  hideToast: (id) => set((s) => (s.toast?.id === id ? { toast: null } : s)),
}));

// Asenkron kaynaklı platformda (web) kayıtlı tercih gelince uygulanır; kullanıcı bu arada seçim yaptıysa ezilmez.
void loadThemePreference().then((t) => {
  if (t && !themeTouched && usePreferences.getState().theme !== t) usePreferences.setState({ theme: t });
});
