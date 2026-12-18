/**
 * Performans ölçümü (Node + gerçek SQLite dosyası, WAL). Normal test paketinde ATLANIR:
 *   KESFIYAT_PERF=1 npx jest --runInBand src/database/perf.bench
 * Ölçülen: ekranların veri okumalarının süresi, sorgu sayısı (N+1) ve sorgu planı (indekssiz tam tarama).
 * Bu sayılar bilgisayardaki Node süreleridir; telefondaki expo-sqlite süreleri DEĞİLDİR.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { Database, type SqlDriver, type SqlParam } from './database';
import { migrate } from './migrations';
import type { RepoContext } from './repositories/context';
import { addPhoto, createCustomer, createJob } from './repositories/core';
import { dashboardSummary, financeOverview } from './repositories/finance';
import { paymentHistoryPage, recordPayment } from './repositories/payments';
import { approveQuote, createDraftQuote } from './repositories/quotes';
import { listDayPlan, listJobEvents, planEvent } from './repositories/schedule';
import { getCustomerDetail, getJobDetail, listCustomerSummaries, listJobSummaries } from './repositories/views';
import { fixedClock } from '../utils/clock';

const run = process.env.KESFIYAT_PERF ? describe : describe.skip;
const TODAY = '2026-12-16';

function countingDb(path: string) {
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA journal_mode = WAL');
  const log: { sql: string; params: readonly SqlParam[] }[] = [];
  let record = false;
  const note = (sql: string, params: readonly SqlParam[] = []) => {
    if (record) log.push({ sql, params });
  };
  const driver: SqlDriver = {
    exec: async (sql) => {
      raw.exec(sql);
    },
    run: async (sql, params = []) => ({ changes: Number(raw.prepare(sql).run(...params).changes) }),
    all: async <T,>(sql: string, params: readonly SqlParam[] = []) => {
      note(sql, params);
      return raw.prepare(sql).all(...params) as T[];
    },
    get: async <T,>(sql: string, params: readonly SqlParam[] = []) => {
      note(sql, params);
      return (raw.prepare(sql).get(...params) as T | undefined) ?? null;
    },
  };
  return {
    db: new Database(driver),
    raw,
    start: () => {
      log.length = 0;
      record = true;
    },
    stop: () => {
      record = false;
      return [...log];
    },
  };
}

async function seed(ctx: RepoContext, customers: number, jobs: number) {
  for (let c = 0; c < customers; c++) await createCustomer(ctx, { id: `c${c}`, name: `Müşteri ${c} Ayşe`, phone: `0532${String(1_000_000 + c).slice(-7)}`, district: c % 2 ? 'Kadıköy' : 'Şişli' });
  for (let j = 0; j < jobs; j++) {
    const id = `j${j}`;
    await createJob(ctx, { id, customerId: `c${j % customers}`, title: `İş ${j} mutfak`, dueDay: j % 5 === 0 ? '2026-12-10' : '2027-01-10', paymentDueDay: j % 7 === 0 ? '2026-12-01' : null });
    const q = await createDraftQuote(ctx, {
      jobId: id,
      items: Array.from({ length: 6 }, (_, k) => ({ description: `Kalem ${k}`, qtyMilli: 1500, qtyMicro: 1_500_000 + k, unit: 'm²', unitPrice: 100_000 + k })),
      vatBp: 2000,
      depositBp: 3000,
    });
    if (j % 5 !== 4) {
      await approveQuote(ctx, q.id);
      for (let p = 0; p < 1 + (j % 3); p++) {
        await recordPayment(ctx, { jobId: id, requestId: `r${j}-${p}`, kind: 'ara', method: 'nakit', amount: 50_000 + p, day: '2026-12-01', seen: { total: 0, netCollected: 0 }, confirmOverpayment: true }).catch(() => undefined);
      }
    }
    if (j % 10 === 0) await planEvent(ctx, { jobId: id, kind: 'montaj', day: TODAY, time: `${String(8 + (j % 10)).padStart(2, '0')}:00` });
    if (j % 4 === 0) await addPhoto(ctx, { id: `p${j}`, jobId: id, relativePath: `photos/${id}/p${j}/original.jpg`, width: 4000, height: 3000 });
  }
}

run('performans (Node, gerçek SQLite dosyası)', () => {
  const sizes: [number, number][] = [
    [100, 300],
    [500, 1000],
    [1000, 3000],
  ];
  test.each(sizes)('%i müşteri / %i iş', async (customers, jobs) => {
    const dir = mkdtempSync(join(tmpdir(), 'kesfiyat-perf-'));
    const h = countingDb(join(dir, 'perf.db'));
    const ctx: RepoContext = { db: h.db, clock: fixedClock('2026-12-16T08:20:00.000Z') };
    try {
      await migrate(h.db);
      const t0 = performance.now();
      await seed(ctx, customers, jobs);
      const seedMs = performance.now() - t0;
      const reads: [string, () => Promise<unknown>][] = [
        ['Ana sayfa özeti (dashboardSummary)', () => dashboardSummary(ctx, TODAY)],
        ['Finans (financeOverview)', () => financeOverview(ctx, TODAY)],
        ['İşler listesi (tümü)', () => listJobSummaries(ctx, { search: '', filter: 'all', today: TODAY })],
        ['İşler araması "mutfak"', () => listJobSummaries(ctx, { search: 'mutfak 12', filter: 'all', today: TODAY })],
        ['Müşteriler listesi', () => listCustomerSummaries(ctx, { search: '', filter: 'all' as never, archived: false, today: TODAY })],
        ['Müşteri araması "ayse"', () => listCustomerSummaries(ctx, { search: 'ayse 12', filter: 'all' as never, archived: false, today: TODAY })],
        ['Tahsilat geçmişi (ilk sayfa)', () => paymentHistoryPage(ctx, 300)],
        ['İş detayı', () => getJobDetail(ctx, 'j10', TODAY)],
        ['Müşteri detayı', () => getCustomerDetail(ctx, 'c10', TODAY)],
        ['Günün planı', () => listDayPlan(ctx, TODAY)],
        ['İşin planları', () => listJobEvents(ctx, 'j10')],
      ];
      const rows: string[] = [];
      const scans = new Set<string>();
      for (const [name, fn] of reads) {
        await fn(); // ısınma
        const times: number[] = [];
        let queries: { sql: string; params: readonly SqlParam[] }[] = [];
        for (let i = 0; i < 3; i++) {
          h.start();
          const s = performance.now();
          await fn();
          times.push(performance.now() - s);
          queries = h.stop();
        }
        times.sort((a, b) => a - b);
        rows.push(`${name.padEnd(40)} ${times[1].toFixed(1).padStart(8)} ms  ${String(queries.length).padStart(3)} sorgu`);
        for (const q of queries) {
          if (!/^\s*SELECT/i.test(q.sql)) continue;
          const plan = h.raw.prepare(`EXPLAIN QUERY PLAN ${q.sql}`).all(...q.params) as { detail: string }[];
          for (const p of plan) if (/^SCAN (?!.*USING (COVERING )?INDEX)/.test(p.detail) && !/CONSTANT|SUBQUERY|CTE/.test(p.detail)) scans.add(`${name}: ${p.detail}`);
        }
      }
      // eslint olmadan konsola rapor: ölçüm çıktısı
      process.stdout.write(`\n== ${customers} müşteri / ${jobs} iş · veri üretimi ${(seedMs / 1000).toFixed(1)} s ==\n${rows.join('\n')}\nTam tarama (indekssiz):\n${[...scans].join('\n') || '(yok)'}\n`);
    } finally {
      h.raw.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
