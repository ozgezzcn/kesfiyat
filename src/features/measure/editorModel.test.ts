import { addMeasure, commit, createSaveQueue, diffMeasures, HISTORY_LIMIT, initHistory, moveMeasure, redo, removeMeasure, replaceMeasure, undo, type Measure } from './editorModel';

const m = (id: string, over: Partial<Measure> = {}): Measure => ({ id, x1: 10, y1: 10, x2: 110, y2: 10, valueMm: 4200, unit: 'cm', label: `Ölçü ${id}`, ...over });

describe('geri al / yinele', () => {
  test('oluştur, taşı, değer, ad, sil — her biri tek adım; geri alma sırayla döner', () => {
    let h = initHistory([]);
    h = commit(h, addMeasure(h.items, m('a')));
    h = commit(h, moveMeasure(h.items, 'a', { x1: 20, y1: 20, x2: 120, y2: 20 }));
    h = commit(h, replaceMeasure(h.items, { ...h.items[0], valueMm: 4205 }));
    h = commit(h, replaceMeasure(h.items, { ...h.items[0], label: 'Tezgâh boyu' }));
    h = commit(h, removeMeasure(h.items, 'a'));
    expect(h.items).toEqual([]);
    h = undo(h);
    expect(h.items[0].label).toBe('Tezgâh boyu');
    h = undo(h);
    expect(h.items[0]).toMatchObject({ label: 'Ölçü a', valueMm: 4205 });
    h = undo(h);
    expect(h.items[0]).toMatchObject({ valueMm: 4200, x1: 20 });
    h = undo(h);
    expect(h.items[0].x1).toBe(10);
    h = undo(h);
    expect(h.items).toEqual([]);
    expect(undo(h)).toBe(h);
    h = redo(redo(h));
    expect(h.items[0].x1).toBe(20);
  });

  test('geri almadan sonra yeni işlem yineleme geçmişini temizler', () => {
    let h = commit(initHistory([]), [m('a')]);
    h = commit(h, [m('a'), m('b')]);
    h = undo(h);
    expect(h.future).toHaveLength(1);
    h = commit(h, [m('a', { valueMm: 1000 })]);
    expect(h.future).toHaveLength(0);
    expect(redo(h)).toBe(h);
  });

  test('değişmeyen durum geçmişe eklenmez; geçmiş sınırlı', () => {
    const h0 = commit(initHistory([]), [m('a')]);
    expect(commit(h0, [m('a')])).toBe(h0);
    let h = initHistory([]);
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) h = commit(h, [m('a', { valueMm: i + 1 })]);
    expect(h.past.length).toBe(HISTORY_LIMIT);
  });

  test('çizgi taşınırken değer, birim ve ad korunur', () => {
    const [x] = moveMeasure([m('a', { valueMm: 4205, unit: 'm', label: 'Tezgâh' })], 'a', { x1: 1, y1: 2, x2: 3, y2: 4 });
    expect(x).toMatchObject({ valueMm: 4205, unit: 'm', label: 'Tezgâh', x1: 1, y2: 4 });
  });

  test('fark: yeni/değişen upsert, kaybolan arşiv', () => {
    expect(diffMeasures([m('a'), m('b')], [m('a'), m('b', { valueMm: 1 }), m('c')])).toEqual({ upserts: [m('b', { valueMm: 1 }), m('c')], removals: [] });
    expect(diffMeasures([m('a'), m('b')], [m('b')])).toEqual({ upserts: [], removals: ['a'] });
  });

  test('24 ölçü', () => {
    let h = initHistory([]);
    for (let i = 0; i < 24; i++) h = commit(h, addMeasure(h.items, m(`m${i}`, { x1: i * 10 })));
    expect(h.items).toHaveLength(24);
    expect(new Set(h.items.map((x) => x.id)).size).toBe(24);
  });
});

describe('otomatik kayıt kuyruğu', () => {
  function deferred() {
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const p = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { p, resolve, reject };
  }

  test('sıralı yazar; hızlı ardışık düzenlemede eski değer yenisinin üzerine yazmaz', async () => {
    const db = new Map<string, Measure>();
    const statuses: string[] = [];
    const gates: ReturnType<typeof deferred>[] = [];
    const q = createSaveQueue({
      initial: [],
      persist: async (ch) => {
        const g = deferred();
        gates.push(g);
        await g.p;
        for (const u of ch.upserts) db.set(u.id, u);
        for (const r of ch.removals) db.delete(r);
      },
      onStatus: (s) => statuses.push(s),
    });
    q.push([m('a', { valueMm: 1 })]);
    q.push([m('a', { valueMm: 2 })]);
    q.push([m('a', { valueMm: 3 })]);
    expect(gates).toHaveLength(1); // yazma sürerken ikinci yazma başlamaz
    gates[0].resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(gates).toHaveLength(2); // birleştirilmiş tek yazma: son durum
    gates[1].resolve();
    expect(await q.flush()).toBe(true);
    expect(db.get('a')?.valueMm).toBe(3);
    expect(statuses[statuses.length - 1]).toBe('saved');
    expect(statuses.filter((s) => s === 'saved')).toHaveLength(1); // commit bitmeden "kaydedildi" yok
  });

  test('hata: değişiklik kaybolmaz, durum error; yeniden deneme veya yeni düzenleme yazar', async () => {
    let fail = true;
    const db = new Map<string, Measure>();
    const statuses: string[] = [];
    const q = createSaveQueue({
      initial: [],
      persist: async (ch) => {
        if (fail) throw new Error('disk I/O');
        for (const u of ch.upserts) db.set(u.id, u);
      },
      onStatus: (s) => statuses.push(s),
    });
    q.push([m('a')]);
    await new Promise((r) => setTimeout(r, 0));
    expect(statuses).toEqual(['saving', 'error']);
    expect(q.hasPending()).toBe(true);
    fail = false;
    q.retry();
    expect(await q.flush()).toBe(true);
    expect(db.has('a')).toBe(true);
  });

  test('çıkışta flush hatalı kaydı bir kez daha dener', async () => {
    let calls = 0;
    const q = createSaveQueue({
      initial: [],
      persist: async () => {
        calls++;
        if (calls === 1) throw new Error('busy');
      },
      onStatus: () => undefined,
    });
    q.push([m('a')]);
    await new Promise((r) => setTimeout(r, 0));
    expect(await q.flush()).toBe(true);
    expect(calls).toBe(2);
  });
});
