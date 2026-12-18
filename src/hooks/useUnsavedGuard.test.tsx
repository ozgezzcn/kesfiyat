/**
 * Kaydedilmemiş değişiklik koruması (kök neden): prop ile koruma durumu senkron kalır.
 * expo-router'ın usePreventRemove'u taklit edilir; hook'un verdiği kararlar (korunuyor mu, uyarı, çıkış) doğrulanır.
 */
import { act, renderHook } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { useUnsavedGuard } from './useUnsavedGuard';

type Cb = (e: { repeat: () => void }) => void;
const mockState: { prevent: boolean; cb: Cb | null; disable: jest.Mock } = { prevent: false, cb: null, disable: jest.fn() };

jest.mock('expo-router', () => ({
  usePreventRemove: (prevent: boolean, cb: Cb) => {
    mockState.prevent = prevent;
    mockState.cb = cb;
    return mockState.disable;
  },
}));

let alerts: AlertButton[][] = [];
beforeEach(() => {
  alerts = [];
  mockState.disable.mockReset();
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => void alerts.push(buttons ?? []));
});

/** Kullanıcı geri çıkmayı dener → koruma etkinse uyarı gösterilir */
const tryBack = (repeat = jest.fn()) => {
  if (mockState.prevent) mockState.cb?.({ repeat });
  return repeat;
};
const press = async (label: string) =>
  act(async () => {
    alerts[alerts.length - 1].find((b) => b.text === label)?.onPress?.();
  });

test('değişiklik yokken koruma kapalı', async () => {
  await renderHook(() => useUnsavedGuard(false));
  expect(mockState.prevent).toBe(false);
});

test('formu değiştir → geri → "Düzenlemeye devam et" → tekrar geri → uyarı yeniden çıkar', async () => {
  await renderHook(() => useUnsavedGuard(true));
  const first = tryBack();
  expect(alerts).toHaveLength(1);
  expect(alerts[0].map((b) => b.text)).toEqual(['Düzenlemeye devam et', 'Değişiklikleri at']);
  expect(alerts[0][0].onPress).toBeUndefined(); // devam et korumayı kapatmaz
  expect(first).not.toHaveBeenCalled();
  expect(mockState.prevent).toBe(true);
  tryBack();
  expect(alerts).toHaveLength(2);
});

test('"Değişiklikleri at" çıkar ve prop aynı anda kapanır (yarım koruma uyarısı yok)', async () => {
  await renderHook(() => useUnsavedGuard(true));
  const repeat = tryBack();
  await press('Değişiklikleri at');
  expect(repeat).toHaveBeenCalledTimes(1);
  expect(mockState.prevent).toBe(false);
});

test('kaydetme sonrası çıkış: koruma kapanır, gereksiz uyarı yok', async () => {
  const { result } = await renderHook(() => useUnsavedGuard(true));
  await act(async () => result.current());
  expect(mockState.disable).toHaveBeenCalledTimes(1);
  expect(mockState.prevent).toBe(false);
  tryBack();
  expect(alerts).toHaveLength(0);
});
