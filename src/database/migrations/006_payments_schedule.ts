import { localClockParts } from '../../domain/schedule/schedule';
import type { Migration } from './types';

/**
 * Tahsilat bağları ve keşif/montaj planı. Veri silmez; tüm tahsilatlar aynı kimlik ve tutarla taşınır.
 *
 * payments (yeniden kurulur — SQLite CHECK kısıtını ALTER ile değiştiremez):
 * - method: 'diger' eklenir ('cek' eski kayıtlar için geçerli kalır).
 * - refund_of: iade hangi tahsilattan yapıldı. Eski (v5) iadelerde NULL kalır; iş bazında sınırla korunur.
 * - Tetikleyiciler aynen yeniden kurulur (silinmez, tutar/tür/bağ değişmez, iptal geri alınmaz, iptal bilgisi değişmez).
 * - İade yalnızca iade türünde ve iptal edilmemiş, iade olmayan tahsilata bağlanabilir.
 *
 * job_events: iş başına keşif ve montaj planı. Termin (jobs.due_day) ve ödeme vadesi (jobs.payment_due_day) AYRI kavramdır.
 * - Gün yerel takvim günü (DayKey), saat isteğe bağlı yerel "SS:DD": saat dilimi dönüşümü yok → gün kayması yok.
 * - Aynı iş ve türde yalnızca bir aktif (planned) plan olabilir (kısmi UNIQUE dizin).
 * - Finansal kayıtlardan bağımsızdır.
 * - Eski jobs.install_at (gerçek zaman damgası) varsa planlı/tamamlanmış montaja taşınır; sütun silinmez.
 *   Saat bilgisi olmayan termin günleri plana dönüştürülmez (uydurma saat üretilmez).
 */
const DAY = (c: string) => `CHECK (${c} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')`;
const ISO_TS = (c: string) => `CHECK (${c} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T*Z')`;

export const V6_PAYMENTS_SCHEDULE: Migration = {
  version: 6,
  name: 'payments_schedule',
  statements: [
    `CREATE TABLE payments_v6 (
      id TEXT PRIMARY KEY NOT NULL,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      request_id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('kapora','ara','kalan','iade','diger')),
      method TEXT NOT NULL CHECK (method IN ('nakit','havale','kart','cek','diger')),
      amount INTEGER NOT NULL CHECK (amount > 0 AND amount <= 999999999999),
      payment_day TEXT NOT NULL ${DAY('payment_day')},
      note TEXT NOT NULL DEFAULT '',
      voided INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0, 1)),
      void_reason TEXT,
      voided_at TEXT,
      created_at TEXT NOT NULL ${ISO_TS('created_at')},
      refund_of TEXT REFERENCES payments_v6 (id) ON DELETE RESTRICT,
      CHECK (voided = 0 OR (length(trim(void_reason)) > 0 AND voided_at IS NOT NULL)),
      CHECK (refund_of IS NULL OR kind = 'iade')
    )`,
    `INSERT INTO payments_v6 (id, job_id, request_id, kind, method, amount, payment_day, note, voided, void_reason, voided_at, created_at)
      SELECT id, job_id, request_id, kind, method, amount, payment_day, note, voided, void_reason, voided_at, created_at FROM payments`,
    `DROP TABLE payments`,
    `ALTER TABLE payments_v6 RENAME TO payments`,
    `CREATE INDEX idx_payments_job ON payments (job_id, payment_day)`,
    `CREATE INDEX idx_payments_refund_of ON payments (refund_of)`,
    `CREATE INDEX idx_payments_day ON payments (payment_day)`,
    `CREATE TRIGGER trg_payments_no_delete BEFORE DELETE ON payments
      BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END`,
    `CREATE TRIGGER trg_payments_immutable BEFORE UPDATE OF id, job_id, request_id, kind, method, amount, payment_day, created_at, refund_of ON payments
      BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END`,
    `CREATE TRIGGER trg_payments_no_unvoid BEFORE UPDATE OF voided ON payments
      WHEN OLD.voided = 1 AND NEW.voided = 0
      BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END`,
    `CREATE TRIGGER trg_payments_void_final BEFORE UPDATE OF void_reason, voided_at ON payments
      WHEN OLD.voided = 1
      BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END`,
    // İade bağı: aynı işte, iptal edilmemiş, iade olmayan bir tahsilata.
    `CREATE TRIGGER trg_payments_refund_link BEFORE INSERT ON payments
      WHEN NEW.refund_of IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM payments o WHERE o.id = NEW.refund_of AND o.job_id = NEW.job_id AND o.kind <> 'iade' AND o.voided = 0)
      BEGIN SELECT RAISE(ABORT, 'REFUND_LINK'); END`,
    // Geçerli iadesi olan tahsilat iptal edilemez (önce iade iptal edilir) → net tahsilat negatife düşmez.
    `CREATE TRIGGER trg_payments_void_with_refunds BEFORE UPDATE OF voided ON payments
      WHEN NEW.voided = 1 AND OLD.voided = 0 AND EXISTS (SELECT 1 FROM payments r WHERE r.refund_of = OLD.id AND r.voided = 0)
      BEGIN SELECT RAISE(ABORT, 'HAS_REFUNDS'); END`,

    `CREATE TABLE job_events (
      id TEXT PRIMARY KEY NOT NULL,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      kind TEXT NOT NULL CHECK (kind IN ('kesif','montaj')),
      day TEXT NOT NULL ${DAY('day')},
      time TEXT CHECK (time IS NULL OR (time GLOB '[0-2][0-9]:[0-5][0-9]' AND time <= '23:59')),
      status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','cancelled')),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL ${ISO_TS('created_at')},
      updated_at TEXT NOT NULL ${ISO_TS('updated_at')},
      done_at TEXT,
      cancelled_at TEXT,
      CHECK (status <> 'done' OR done_at IS NOT NULL),
      CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL)
    )`,
    `CREATE UNIQUE INDEX idx_job_events_active ON job_events (job_id, kind) WHERE status = 'planned'`,
    `CREATE INDEX idx_job_events_day ON job_events (day, time)`,
    // Tamamlanan/iptal edilen plan yeniden açılmaz (yeni plan oluşturulur); geçmiş korunur.
    `CREATE TRIGGER trg_job_events_final BEFORE UPDATE ON job_events
      WHEN OLD.status <> 'planned'
      BEGIN SELECT RAISE(ABORT, 'EVENT_CLOSED'); END`,
    `CREATE TRIGGER trg_job_events_no_delete BEFORE DELETE ON job_events
      BEGIN SELECT RAISE(ABORT, 'EVENT_CLOSED'); END`,
  ],
  run: async (tx) => {
    const rows = await tx.all<{ id: string; status: string; install_at: string; created_at: string }>(
      "SELECT id, status, install_at, created_at FROM jobs WHERE install_at IS NOT NULL AND install_at <> ''",
    );
    for (const r of rows) {
      const d = new Date(r.install_at);
      if (Number.isNaN(d.getTime())) continue;
      const { day, time } = localClockParts(d);
      const status = r.status === 'tamamlandi' ? 'done' : r.status === 'iptal' ? 'cancelled' : 'planned';
      const at = r.created_at;
      await tx.run(
        `INSERT INTO job_events (id, job_id, kind, day, time, status, note, created_at, updated_at, done_at, cancelled_at)
         VALUES (?, ?, 'montaj', ?, ?, ?, '', ?, ?, ?, ?)`,
        [`evt_m_${r.id}`, r.id, day, time, status, at, at, status === 'done' ? at : null, status === 'cancelled' ? at : null],
      );
    }
  },
};
