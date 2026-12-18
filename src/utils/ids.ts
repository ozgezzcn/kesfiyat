/**
 * Merkezi kimlik üretimi: RFC 4122 v4 UUID (expo-crypto, cihazda kriptografik rastgelelik, çevrimdışı).
 * Biçim: "<önek>_<uuid>" (ör. c_3f0c…). Mevcut kayıtların kimlikleri değiştirilmez.
 * Testlerde setIdGenerator ile deterministik üretici verilebilir.
 */
import { randomUUID } from 'expo-crypto';

type Generator = () => string;

let generator: Generator = () => randomUUID();

export function newId(prefix: string): string {
  return `${prefix}_${generator()}`;
}

/** Yalnızca testler için. Geri döndürülen fonksiyon önceki üreticiyi geri yükler. */
export function setIdGenerator(next: Generator): () => void {
  const prev = generator;
  generator = next;
  return () => {
    generator = prev;
  };
}

export function sequentialIdGenerator(start = 1): Generator {
  let n = start;
  return () => `00000000-0000-4000-8000-${String(n++).padStart(12, '0')}`;
}
