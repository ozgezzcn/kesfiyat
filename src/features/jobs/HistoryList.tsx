import { View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import type { HistoryRow } from '../../database/repositories/core';
import { JOB_STATUS_LABEL } from '../../domain/jobs/jobs';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { formatDateTime } from './jobText';

function describe(h: HistoryRow): string {
  if (h.kind === 'create') return `İş oluşturuldu · ${JOB_STATUS_LABEL[h.to_status]}`;
  const arrow = `${h.from_status ? JOB_STATUS_LABEL[h.from_status] : '—'} → ${JOB_STATUS_LABEL[h.to_status]}`;
  return h.kind === 'undo' ? `Geri alındı · ${arrow}` : arrow;
}

/** Durum geçmişi (en yeni üstte). Kayıtlar silinmez; geri alma ayrı kayıt olarak görünür. */
export function HistoryList({ items }: { items: HistoryRow[] }) {
  const { colors } = useTheme();
  return (
    <View>
      {items.map((h, i) => (
        <View key={h.id} style={{ flexDirection: 'row', gap: space[3] }}>
          <View style={{ alignItems: 'center', width: 12 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, marginTop: 6, backgroundColor: i === 0 ? colors.primary : colors.surface3 }} />
            {i < items.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: colors.surface3 }} /> : null}
          </View>
          <View style={{ flex: 1, paddingBottom: space[4] }}>
            <AppText weight={i === 0 ? 'semibold' : 'regular'}>{describe(h)}</AppText>
            <AppText variant="footnote" tone="secondary">
              {formatDateTime(h.at)}
              {h.note && h.kind === 'change' ? ` · ${h.note}` : ''}
            </AppText>
          </View>
        </View>
      ))}
    </View>
  );
}
