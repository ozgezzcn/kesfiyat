import { parseThemePreference } from './themePreference';

test('geçersiz veya okunamayan tercih Sistem olur', () => {
  expect(parseThemePreference('dark')).toBe('dark');
  expect(parseThemePreference('light')).toBe('light');
  expect(parseThemePreference(null)).toBe('system');
  expect(parseThemePreference('mavi')).toBe('system');
});
