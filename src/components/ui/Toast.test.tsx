import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { usePreferences } from '../../store/preferences';
import { ToastHost } from './Toast';

// Reanimated 4'ün Jest taklidi bu sürümde başlatılamıyor; toast yalnızca Animated.View + giriş/çıkış animasyonu kullanır.
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const anim = { duration: () => anim };
  return { __esModule: true, default: { View }, FadeInUp: anim, FadeOutUp: anim, FadeInDown: anim, FadeOutDown: anim };
});

let mockPath = '/';
jest.mock('expo-router', () => ({ usePathname: () => mockPath }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

describe('ToastHost', () => {
  test('mesaj ve "Geri al" eylemi çalışır, eylem sonrası kapanır', async () => {
    const onAction = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ToastHost />
      </SafeAreaProvider>,
    );
    await act(async () => usePreferences.getState().showToast({ text: 'Ölçü 2 silindi', actionLabel: 'Geri al', onAction }));
    expect(screen.getByText('Ölçü 2 silindi')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Geri al'));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(usePreferences.getState().toast).toBeNull();
  });

  test('hata tonu (kaydetme hatası) gösterilir', async () => {
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ToastHost />
      </SafeAreaProvider>,
    );
    await act(async () => usePreferences.getState().showToast({ text: 'Kaydedilemedi. Bilgileriniz duruyor; tekrar deneyin.', tone: 'danger' }));
    expect(screen.getByText(/Kaydedilemedi/)).toBeTruthy();
  });

  test('önceki işlemin bildirimi yeni açılan formu örtmez (saat dondurulmuş olsa da)', async () => {
    // Ölçüden teklif: kalem eklenir → panel kapanır (aynı işlemin geçişi) → kullanıcı yeni "Teklife ekle" formunu açar.
    jest.useFakeTimers();
    const frozen = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 16, 7));
    try {
      mockPath = '/quote/add-item';
      const view = await render(
        <SafeAreaProvider initialMetrics={metrics}>
          <ToastHost />
        </SafeAreaProvider>,
      );
      await act(async () => usePreferences.getState().showToast({ text: 'TKL-2026-0001 taslağına eklendi', actionLabel: 'Teklifi gör', onAction: () => undefined }));
      mockPath = '/photo/p1';
      await view.rerender(
        <SafeAreaProvider initialMetrics={metrics}>
          <ToastHost />
        </SafeAreaProvider>,
      );
      expect(screen.getByText(/taslağına eklendi/)).toBeTruthy();
      await act(async () => void jest.advanceTimersByTime(2000));
      mockPath = '/quote/add-item';
      await view.rerender(
        <SafeAreaProvider initialMetrics={metrics}>
          <ToastHost />
        </SafeAreaProvider>,
      );
      expect(usePreferences.getState().toast).toBeNull();
      expect(screen.queryByText(/taslağına eklendi/)).toBeNull();
    } finally {
      frozen.mockRestore();
      jest.useRealTimers();
      mockPath = '/';
    }
  });
});
