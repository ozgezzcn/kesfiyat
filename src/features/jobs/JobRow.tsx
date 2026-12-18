import { memo } from 'react';
import { View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Badge } from '../../components/ui/Badge';
import { Icon } from '../../components/ui/Icon';
import { ListRow } from '../../components/ui/ListGroup';
import { StatusBadge } from '../../components/ui/StatusBadge';
import type { DayKey } from '../../domain/dates/dates';
import { JOB_STATUS_LABEL, type JobStatus, type LateInfo } from '../../domain/jobs/jobs';
import { moneyAccessibilityLabel, type Kurus } from '../../domain/money/money';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { dueText, lateShort, lateText } from './jobText';

export interface JobRowData {
  id: string;
  no: string;
  title: string;
  status: JobStatus;
  customer_name?: string;
  due_day: DayKey | null;
  remaining: Kurus;
  /** Onaylı teklif yoksa gösterilecek teklif tutarı (alacak değil) */
  quoteTotal?: Kurus | null;
  late: LateInfo;
}

/**
 * Kompakt iş satırı: solda başlık + müşteri · numara + rozetler; sağda kalan bakiye (veya teklif tutarı) ve ok.
 * Uzun adlar kısalır; durum rozeti ve tutar ASLA kısaltılmaz: ikisi aynı satıra sığmazsa tutar alt satıra geçer
 * (320 pt). Tamamlanmış ama borcu olan işte kalan tutar gösterilir.
 */
export const JobRow = memo(function JobRow({ job, today, onPress, showCustomer = true }: { job: JobRowData; today: DayKey; onPress: (id: string) => void; showCustomer?: boolean }) {
  const { colors } = useTheme();
  const late = lateText(job.late);
  const lateLabel = lateShort(job.late);
  const due = job.status === 'tamamlandi' || job.status === 'iptal' ? null : dueText(job.due_day, today);
  const amount = job.remaining > 0 ? { k: job.remaining, label: 'kalan' } : job.quoteTotal ? { k: job.quoteTotal, label: 'teklif' } : null;
  const meta = [showCustomer ? job.customer_name : null, job.no].filter(Boolean).join(' · ');
  const a11y = [
    job.title,
    showCustomer ? job.customer_name : null,
    job.no,
    `durum ${JOB_STATUS_LABEL[job.status]}`,
    late,
    due,
    amount ? `${amount.label} ${moneyAccessibilityLabel(amount.k)}` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <ListRow onPress={() => onPress(job.id)} accessibilityLabel={a11y} accessibilityHint="İş detayını açar" style={{ alignItems: 'stretch', paddingVertical: space[3] + 2 }}>
      {job.late.isLate ? <View style={{ position: 'absolute', left: 0, top: space[3], bottom: space[3], width: 3, borderRadius: 2, backgroundColor: colors.danger }} /> : null}
      <View style={{ flex: 1, gap: 6 }}>
        <View style={{ gap: 1 }}>
          <AppText variant="body" weight="semibold" numberOfLines={2}>
            {job.title}
          </AppText>
          <AppText variant="subhead" tone="secondary" numberOfLines={2}>
            {meta}
          </AppText>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space[2], rowGap: 4 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
            <StatusBadge status={job.status} />
            {late && lateLabel ? <Badge label={lateLabel} a11yLabel={late} tone="danger" icon="alert-triangle" /> : due ? <DueText text={due} /> : null}
          </View>
          {amount ? (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, flexShrink: 0, marginLeft: 'auto' }}>
              <View style={{ flexShrink: 0 }}>
                <AmountText kurus={amount.k} size={17} tone={amount.label === 'teklif' ? 'secondary' : 'default'} minimumScale={1} />
              </View>
              <AppText variant="footnote" tone="secondary">
                {amount.label}
              </AppText>
            </View>
          ) : null}
        </View>
      </View>
      <View style={{ justifyContent: 'center' }}>
        <Icon name="chevron-right" size={18} color={colors.text3} />
      </View>
    </ListRow>
  );
});

function DueText({ text }: { text: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Icon name="calendar" size={13} color={colors.text3} />
      <AppText variant="footnote" tone="secondary" numberOfLines={1}>
        {text}
      </AppText>
    </View>
  );
}
