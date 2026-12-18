import { useWindowDimensions } from 'react-native';

import { layout } from '../theme/tokens';

/** Yan boşluk: 340 pt ve altı dar ekranlarda daralır (320 px desteği). */
export function useGutter(): number {
  const { width } = useWindowDimensions();
  return width <= layout.narrowWidth ? layout.gutterNarrow : layout.gutter;
}
