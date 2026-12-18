/**
 * Regresyon: ölçü katmanı (kök Svg) kapsayıcının ölçülen boyutunu açıkça alır. Web'de boyutsuz kök <svg>
 * varsayılan 300×150'de kalıyor ve çizgileri kırpıyordu; konumlandırma stili tek başına boyut vermez.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { MeasureEditorCanvas } from './MeasureEditorCanvas';

// Reanimated 4'ün kendi Jest taklidi bu sürümde başlatılamıyor (bkz. Toast.test.tsx). Paylaşılan değerler düz nesne,
// animasyonlu bileşenler düz bileşen, hareket algılayıcılar etkisiz: test yalnızca katmanın boyutunu doğrular.
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (fn: (...a: unknown[]) => void, ...a: unknown[]) => fn(...a) }));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const shared = <T,>(value: T) => ({ value, get: () => value, set: () => undefined });
  return {
    __esModule: true,
    default: { View, createAnimatedComponent: <C,>(c: C) => c },
    useSharedValue: shared,
    useDerivedValue: <T,>(f: () => T) => shared(f()),
    useAnimatedProps: () => ({}),
    useAnimatedStyle: () => ({}),
    withTiming: <T,>(v: T) => v,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const gesture = () => ({});
  return {
    GestureDetector: ({ children }: { children: ReactNode }) => children,
    usePanGesture: gesture,
    usePinchGesture: gesture,
    useTapGesture: gesture,
    useExclusiveGestures: gesture,
    useSimultaneousGestures: gesture,
  };
});

const noop = () => undefined;

test.each([
  ['dikey telefon', 390, 640],
  ['küçük ekran', 320, 460],
  ['yatay', 844, 300],
])('ölçü katmanı kapsayıcıyı tam kaplar (%s %i×%i)', async (_t, width, height) => {
  await render(
    <MeasureEditorCanvas
      source="file:///foto.jpg"
      image={{ width: 1280, height: 853 }}
      items={[{ id: 'm1', x1: 100, y1: 500, x2: 1100, y2: 500, valueMm: 4200, unit: 'cm', label: 'Tezgâh' }]}
      pending={null}
      selectedId="m1"
      mode="select"
      onCreateLine={noop}
      onMoveLine={noop}
      onSelect={noop}
      onEditLabel={noop}
      onTooShort={noop}
      onImageError={noop}
    />,
  );
  expect(screen.queryByTestId('measure-overlay')).toBeNull(); // ölçülmeden çizilmez
  await fireEvent(screen.getByLabelText('Ölçü fotoğrafı'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height } } });
  const svg = screen.getByTestId('measure-overlay');
  expect([svg.props.width, svg.props.height]).toEqual([width, height]);
});
