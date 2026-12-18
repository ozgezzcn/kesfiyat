import type { Executor } from '../database';

export interface Migration {
  version: number;
  name: string;
  statements: readonly string[];
  /** SQL ile ifade edilemeyen veri dönüşümü (ör. Türkçe normalizasyon). Aynı transaction içinde çalışır. */
  run?: (tx: Executor) => Promise<void>;
}
