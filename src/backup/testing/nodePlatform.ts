/**
 * YALNIZCA TEST: gerçek Node dosya sistemi (geçici klasör) + Node'un yerleşik SQLite motoru.
 * Arşiv, özet, staging, taşıma ve rollback gerçek disk üzerinde çalışır. expo-file-system / expo-sqlite native
 * köprüsü (iOS/Android dosya izinleri, SAF content:// URI, gerçek boş alan) bu testlerin KAPSAMI DIŞINDADIR.
 */
import * as nfs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from '../../database/database';
import { createNodeDriver } from '../../database/testing/nodeDriver';
import type { BackupFs, BackupPlatform, OpenedDb, ReadHandle, WriteHandle } from '../types';

export interface NodeFsOptions {
  /** Düşük depolama testleri için */
  available?: () => number | null;
  /** Okuma parçalarının en büyük boyutunu izlemek için */
  onRead?: (bytes: number) => void;
}

export function nodeFs(root: string, opt: NodeFsOptions = {}): BackupFs {
  const abs = (rel: string) => {
    if (rel.startsWith('/') || rel.includes('..') || rel.includes('\\')) throw new Error(`güvensiz yol: ${rel}`);
    return join(root, rel);
  };
  return {
    exists: (rel) => nfs.existsSync(abs(rel)),
    isDirectory: (rel) => nfs.existsSync(abs(rel)) && nfs.statSync(abs(rel)).isDirectory(),
    size: (rel) => (nfs.existsSync(abs(rel)) && nfs.statSync(abs(rel)).isFile() ? nfs.statSync(abs(rel)).size : null),
    list: (rel) => (nfs.existsSync(abs(rel)) && nfs.statSync(abs(rel)).isDirectory() ? nfs.readdirSync(abs(rel)).sort() : []),
    mkdirp: (rel) => void nfs.mkdirSync(abs(rel), { recursive: true }),
    remove: (rel) => nfs.rmSync(abs(rel), { recursive: true, force: true }),
    async move(from, to) {
      if (nfs.existsSync(abs(to))) throw new Error(`hedef var: ${to}`);
      nfs.renameSync(abs(from), abs(to));
    },
    openRead(rel): ReadHandle {
      const fd = nfs.openSync(abs(rel), 'r');
      const size = nfs.fstatSync(fd).size;
      let pos = 0;
      return {
        size,
        async read(max) {
          const buf = Buffer.alloc(Math.min(max, Math.max(0, size - pos)));
          const n = buf.length ? nfs.readSync(fd, buf, 0, buf.length, pos) : 0;
          pos += n;
          opt.onRead?.(n);
          return new Uint8Array(buf.buffer, buf.byteOffset, n);
        },
        seek(o) {
          pos = o;
        },
        close: () => nfs.closeSync(fd),
      };
    },
    openWrite(rel): WriteHandle {
      const fd = nfs.openSync(abs(rel), 'w');
      return {
        async write(b) {
          nfs.writeSync(fd, b);
        },
        close: () => nfs.closeSync(fd),
      };
    },
    availableBytes: () => (opt.available ? opt.available() : null),
  };
}

export function nodePlatform(root: string, opt: NodeFsOptions = {}): BackupPlatform & { root: string } {
  const fs = nodeFs(root, opt);
  const sq = (p: string) => p.replace(/'/g, "''");
  return {
    root,
    fs,
    dbPath: 'SQLite/kesfiyat.db',
    appVersion: '1.0.0-test',
    async snapshot(live, destRel) {
      const dest = join(root, destRel);
      await live.exclusive((d) => d.exec(`VACUUM INTO '${sq(dest)}'`));
    },
    async openDb(rel): Promise<OpenedDb> {
      const { driver, close } = createNodeDriver(join(root, rel));
      const db = new Database(driver);
      return {
        db,
        close: async () => {
          await db.close();
          close();
        },
      };
    },
    async moveDbFiles(from, to) {
      for (const s of ['', '-wal', '-shm', '-journal']) if (fs.exists(from + s)) await fs.move(from + s, to + s);
    },
  };
}

export function tempRoot(tag: string): string {
  return nfs.mkdtempSync(join(tmpdir(), `kesfiyat-${tag}-`));
}
