// Tüm testlerde kimlikler deterministik ve benzersiz (jest-expo, expo-crypto'yu sabit değerle taklit eder).
import { sequentialIdGenerator, setIdGenerator } from './src/utils/ids';

setIdGenerator(sequentialIdGenerator());

// expo-sqlite/kv-store yerel modüldür; bileşen testlerinde bellek içi karşılığı kullanılır (yalnızca tercihler).
jest.mock('expo-sqlite/kv-store', () => {
  const mem = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItemSync: (k: string) => mem.get(k) ?? null,
      setItemSync: (k: string, v: string) => void mem.set(k, v),
      getItem: async (k: string) => mem.get(k) ?? null,
      setItem: async (k: string, v: string) => void mem.set(k, v),
    },
  };
});

// Simge yazı tipi yüklemesi (expo-font → expo-asset) testte gereksiz: simge adı metin olarak çizilir.
jest.mock('@expo/vector-icons/Feather', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: ({ name }: { name: string }) => createElement(Text, null, name) };
});
