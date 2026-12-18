import { useColorScheme } from 'react-native';

import { usePreferences } from '../store/preferences';
import { dark, light, type ColorScheme } from './tokens';

export interface Theme {
  scheme: 'light' | 'dark';
  colors: ColorScheme;
}

export function resolveScheme(pref: 'system' | 'light' | 'dark', system: string | null | undefined): 'light' | 'dark' {
  if (pref !== 'system') return pref;
  return system === 'dark' ? 'dark' : 'light';
}

export function useTheme(): Theme {
  const pref = usePreferences((s) => s.theme);
  const system = useColorScheme();
  const scheme = resolveScheme(pref, system);
  return { scheme, colors: scheme === 'dark' ? dark : light };
}
