import { createHash, randomBytes } from 'node:crypto';

import { Sha256, sha256Hex } from './sha256';

const ref = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

test('bilinen vektörler (FIPS 180-4)', () => {
  expect(sha256Hex(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  expect(sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test.each([1, 55, 56, 63, 64, 65, 127, 128, 1000, 100_003])('node:crypto ile aynı (%i bayt)', (n) => {
  const b = new Uint8Array(randomBytes(n));
  expect(sha256Hex(b)).toBe(ref(b));
});

test('parça parça güncelleme tek seferle aynı (blok sınırlarını kesen parçalar)', () => {
  const b = new Uint8Array(randomBytes(300_001));
  const h = new Sha256();
  for (let i = 0, step = 1; i < b.length; i += step, step = (step * 7 + 3) % 70_001 || 1) h.update(b.subarray(i, Math.min(b.length, i + step)));
  expect(h.hex()).toBe(ref(b));
});
