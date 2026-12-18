import { migrate } from '../database/migrations';
import { createTestDatabase } from '../database/testing/nodeDriver';
import { runNativeSmoke } from './nativeSmoke';

test('duman testi Node SQLite üzerinde geçer ve veri yazmaz', async () => {
  const t = createTestDatabase();
  await migrate(t.db);
  const before = await t.db.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_master");
  const r = await runNativeSmoke(t.db);
  expect(r.filter((x) => !x.ok && x.name !== 'JS motoru')).toEqual([]);
  expect(await t.db.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_master")).toEqual(before);
  t.close();
});
