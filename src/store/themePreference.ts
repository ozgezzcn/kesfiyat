export type ThemePreference = 'system' | 'light' | 'dark';

/** Saklanan değer geçersiz/boşsa güvenli varsayılan: Sistem. */
export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}
