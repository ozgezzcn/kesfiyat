import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AccessibilityInfo } from 'react-native';

import { dark, light } from '../../theme/tokens';
import { LAUNCH, LaunchOverlay } from './LaunchOverlay';

const mockHide = jest.fn();
jest.mock('expo-splash-screen', () => ({ hide: () => mockHide() }));

type SplashPlugin = { image: string; imageWidth: number; resizeMode: string; backgroundColor: string; dark: { image: string; backgroundColor: string } };
const app = JSON.parse(readFileSync(join(__dirname, '../../../app.json'), 'utf8')) as { expo: { plugins: (string | [string, unknown])[] } };
const splash = app.expo.plugins.find((p): p is [string, SplashPlugin] => Array.isArray(p) && p[0] === 'expo-splash-screen')?.[1];

/** Katman ekran okuyucudan gizlidir (geçici, dekoratif); testte yine de sorgulanır. */
const H = { includeHiddenElements: true } as const;
const layout = () => fireEvent(screen.getByTestId('launch-overlay', H), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } });
const flush = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  mockHide.mockClear();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});
afterEach(() => jest.useRealTimers());

test('native splash ile süreklilik: aynı sembol genişliği ve aynı arka plan renkleri', () => {
  expect(splash).toBeDefined();
  expect(splash?.imageWidth).toBe(LAUNCH.symbol);
  expect(splash?.resizeMode).toBe('contain');
  expect(splash?.backgroundColor).toBe(light.bg);
  expect(splash?.dark.backgroundColor).toBe(dark.bg);
  expect(LAUNCH.reveal).toBeLessThanOrEqual(300);
});

test('açılış: yerleşince native splash gizlenir, hazır olunca katman kalkar; aynı süreçte tekrar oynamaz', async () => {
  const view = await render(<LaunchOverlay ready={false} />);
  expect(mockHide).not.toHaveBeenCalled();
  await layout();
  expect(mockHide).toHaveBeenCalledTimes(1);
  await flush(LAUNCH.reveal + 50);
  expect(screen.getByTestId('launch-overlay', H)).toBeTruthy();
  // hazırlık uzarsa ilerleme göstergesi (yapay bekleme değil; yalnızca bilgi)
  await flush(LAUNCH.slowHint);
  expect(screen.getByTestId('launch-slow', H)).toBeTruthy();

  await view.rerender(<LaunchOverlay ready />);
  await flush(LAUNCH.exit + 50);
  expect(screen.queryByTestId('launch-overlay', H)).toBeNull();
  await view.unmount();

  // Arka plandan dönüş / kökün yeniden bağlanması: geçiş tekrar oynamaz, native splash yine de kapatılır
  mockHide.mockClear();
  await render(<LaunchOverlay ready={false} />);
  await flush(10);
  expect(screen.queryByTestId('launch-overlay', H)).toBeNull();
  expect(mockHide).toHaveBeenCalledTimes(1);
});
