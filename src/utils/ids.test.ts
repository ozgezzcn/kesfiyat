import { newId, sequentialIdGenerator, setIdGenerator } from './ids';

// Not: Jest'te expo-crypto native modülü jest-expo tarafından taklit edilir; gerçek UUID üretimi
// cihazda geliştirici menüsündeki doğrulama ile kontrol edilir. Testler deterministik üreticiyi kullanır.
test('deterministik üretici önekli UUID biçiminde ve sıralı', () => {
  const restore = setIdGenerator(sequentialIdGenerator(41));
  expect(newId('j')).toBe('j_00000000-0000-4000-8000-000000000041');
  expect(newId('c')).toBe('c_00000000-0000-4000-8000-000000000042');
  restore();
});
