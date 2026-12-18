import type { Clock } from '../../utils/clock';
import type { Database } from '../database';

/** Repository bağımlılıkları: veritabanı ve zaman kaynağı. */
export interface RepoContext {
  db: Database;
  clock: Clock;
}

/** Veritabanı tetikleyici/kısıt hatalarını alan hatasına çevirir. */
export class DomainRuleError extends Error {
  constructor(
    readonly code: 'QUOTE_LOCKED' | 'QUOTE_TRANSITION' | 'PAYMENT_IMMUTABLE' | 'HISTORY_IMMUTABLE' | 'NOT_FOUND' | 'INVALID' | 'REQUEST_CONFLICT' | 'STALE_UNDO' | 'ARCHIVE_BLOCKED' | 'REFUND_EXCEEDS' | 'SOURCE_CHANGED'
      // tahsilat ve planlama kuralları
      | 'OVERPAYMENT' | 'STALE' | 'NO_APPROVED_QUOTE' | 'HAS_REFUNDS' | 'JOB_CANCELLED' | 'EVENT_CLOSED',
    message: string,
  ) {
    super(message);
  }
}

export function mapSqlError(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes('QUOTE_LOCKED')) throw new DomainRuleError('QUOTE_LOCKED', 'Gönderilmiş veya onaylanmış teklif değiştirilemez. Yeni revizyon oluşturun.');
  if (msg.includes('PAYMENT_IMMUTABLE')) throw new DomainRuleError('PAYMENT_IMMUTABLE', 'Tahsilat kaydı silinemez veya değiştirilemez; iptal edip yeni kayıt girin.');
  if (msg.includes('QUOTE_TRANSITION')) throw new DomainRuleError('QUOTE_TRANSITION', 'Teklif bu duruma geçirilemez.');
  if (msg.includes('HAS_REFUNDS')) throw new DomainRuleError('HAS_REFUNDS', 'Bu tahsilattan iade yapılmış. Önce iadeyi iptal edin.');
  if (msg.includes('REFUND_LINK')) throw new DomainRuleError('REFUND_EXCEEDS', 'İade yalnızca aynı işin iptal edilmemiş bir tahsilatına bağlanabilir.');
  if (msg.includes('EVENT_CLOSED')) throw new DomainRuleError('EVENT_CLOSED', 'Tamamlanan veya iptal edilen plan değiştirilemez; yeni plan oluşturun.');
  if (msg.includes('HISTORY_IMMUTABLE')) throw new DomainRuleError('HISTORY_IMMUTABLE', 'İş geçmişi değiştirilemez.');
  throw e;
}
