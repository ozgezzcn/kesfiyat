/**
 * Keşif ve montaj planı (job_events). Finansal kayıtlardan bağımsızdır: hiçbir işlem tahsilat, bakiye veya iş
 * durumu değiştirmez. Aynı iş ve tür için tek aktif plan: yeniden planlamak mevcut planı günceller (mükerrer kayıt yok).
 * Tamamlanan/iptal edilen plan değişmez ve silinmez (geçmiş).
 */
import type { DayKey } from '../../domain/dates/dates';
import type { JobStatus } from '../../domain/jobs/jobs';
import { ScheduleError, validatePlan, type EventKind, type EventStatus, type TimeOfDay } from '../../domain/schedule/schedule';
import { newId } from '../../utils/ids';
import { DomainRuleError, mapSqlError, type RepoContext } from './context';

export interface JobEventRow {
  id: string;
  job_id: string;
  kind: EventKind;
  day: DayKey;
  time: TimeOfDay | null;
  status: EventStatus;
  note: string;
  created_at: string;
  updated_at: string;
  done_at: string | null;
  cancelled_at: string | null;
}

export interface PlanInput {
  jobId: string;
  kind: EventKind;
  day: DayKey;
  time: TimeOfDay | null;
  note?: string;
}

function check(p: { day: string; time: string | null }) {
  try {
    validatePlan(p);
  } catch (e) {
    if (e instanceof ScheduleError) throw new DomainRuleError('INVALID', e.message);
    throw e;
  }
}

/**
 * Planla veya yeniden planla. İşte bu türde aktif plan varsa günü/saati güncellenir (erteleme dahil),
 * yoksa yeni plan açılır. İptal edilen işe plan yapılmaz.
 */
export async function planEvent(ctx: RepoContext, p: PlanInput): Promise<{ id: string; rescheduled: boolean }> {
  check(p);
  const now = ctx.clock.nowIso();
  return ctx.db.transaction(async (tx) => {
    const job = await tx.get<{ status: JobStatus }>('SELECT status FROM jobs WHERE id = ?', [p.jobId]);
    if (!job) throw new DomainRuleError('NOT_FOUND', 'İş bulunamadı.');
    if (job.status === 'iptal') throw new DomainRuleError('JOB_CANCELLED', 'İptal edilen iş için plan yapılamaz.');
    const active = await tx.get<{ id: string }>("SELECT id FROM job_events WHERE job_id = ? AND kind = ? AND status = 'planned'", [p.jobId, p.kind]);
    try {
      if (active) {
        await tx.run('UPDATE job_events SET day = ?, time = ?, note = ?, updated_at = ? WHERE id = ?', [p.day, p.time, p.note?.trim() ?? '', now, active.id]);
        return { id: active.id, rescheduled: true };
      }
      const id = newId('evt');
      await tx.run(
        "INSERT INTO job_events (id, job_id, kind, day, time, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'planned', ?, ?, ?)",
        [id, p.jobId, p.kind, p.day, p.time, p.note?.trim() ?? '', now, now],
      );
      return { id, rescheduled: false };
    } catch (e) {
      return mapSqlError(e);
    }
  });
}

async function closeEvent(ctx: RepoContext, id: string, to: 'done' | 'cancelled'): Promise<{ already: boolean }> {
  const now = ctx.clock.nowIso();
  return ctx.db.transaction(async (tx) => {
    const ev = await tx.get<{ status: EventStatus }>('SELECT status FROM job_events WHERE id = ?', [id]);
    if (!ev) throw new DomainRuleError('NOT_FOUND', 'Plan bulunamadı.');
    if (ev.status === to) return { already: true };
    if (ev.status !== 'planned') throw new DomainRuleError('EVENT_CLOSED', 'Tamamlanan veya iptal edilen plan değiştirilemez; yeni plan oluşturun.');
    const col = to === 'done' ? 'done_at' : 'cancelled_at';
    try {
      await tx.run(`UPDATE job_events SET status = ?, ${col} = ?, updated_at = ? WHERE id = ? AND status = 'planned'`, [to, now, now, id]);
    } catch (e) {
      mapSqlError(e);
    }
    return { already: false };
  });
}

/** Tamamla: iş durumunu, borcu veya tahsilatı değiştirmez. Aynı plan iki kez tamamlanmaz. */
export function completeEvent(ctx: RepoContext, id: string): Promise<{ already: boolean }> {
  return closeEvent(ctx, id, 'done');
}

/** Planı iptal et (iş iptal edilmez). Kayıt silinmez. */
export function cancelEvent(ctx: RepoContext, id: string): Promise<{ already: boolean }> {
  return closeEvent(ctx, id, 'cancelled');
}

export function listJobEvents(ctx: RepoContext, jobId: string): Promise<JobEventRow[]> {
  return ctx.db.all<JobEventRow>("SELECT * FROM job_events WHERE job_id = ? ORDER BY day DESC, COALESCE(time, '99:99') DESC, created_at DESC", [jobId]);
}

export interface DayPlanItem extends JobEventRow {
  job_no: string;
  job_title: string;
  job_status: JobStatus;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  district: string;
  address: string;
}

/**
 * Events that still matter operationally (aliases: e = job_events, j = jobs). Cancelled plans and cancelled jobs are
 * excluded; a completed job's plans that were never closed are no longer actionable, so they are not shown as
 * "late" on the home screen. Their history stays on the job detail screen.
 */
export const OPERATIONAL_EVENT_SQL = "e.status <> 'cancelled' AND j.status <> 'iptal' AND NOT (j.status = 'tamamlandi' AND e.status = 'planned')";

/** Bir günün planı (OPERATIONAL_EVENT_SQL). Sıralama dayTimeline ile yapılır. */
export function listDayPlan(ctx: RepoContext, day: DayKey): Promise<DayPlanItem[]> {
  return ctx.db.all<DayPlanItem>(
    `SELECT e.*, j.no AS job_no, j.title AS job_title, j.status AS job_status, c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone,
       c.district AS district, CASE WHEN trim(j.address) <> '' THEN j.address ELSE c.address END AS address
     FROM job_events e JOIN jobs j ON j.id = e.job_id JOIN customers c ON c.id = j.customer_id
     WHERE e.day = ? AND ${OPERATIONAL_EVENT_SQL}`,
    [day],
  );
}
