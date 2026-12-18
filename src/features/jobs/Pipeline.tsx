import { View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { JOB_STATUS_LABEL, PIPELINE, pipelineIndex, suggestNextStatus, type JobStatus } from '../../domain/jobs/jobs';
import { space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

/** Süreç göstergesi: 7 bölüm + "Onaylandı · 4/7" + "Sonraki: Üretimde". Bilgi metinle de verilir. */
export function Pipeline({ status }: { status: JobStatus }) {
  const { colors } = useTheme();
  const idx = pipelineIndex(status);
  const next = suggestNextStatus(status);
  const label = idx < 0 ? 'İptal edildi' : `${JOB_STATUS_LABEL[status]} · ${idx + 1}/${PIPELINE.length}`;
  return (
    <View accessible accessibilityLabel={`Süreç: ${label}${next ? `, sonraki adım ${JOB_STATUS_LABEL[next.to]}` : ''}`} style={{ gap: space[2] }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {PIPELINE.map((s, i) => (
          <View
            key={s}
            style={{
              flex: 1,
              height: 5,
              borderRadius: 3,
              backgroundColor: idx < 0 ? colors.surface3 : i < idx ? colors.primary : i === idx ? colors.primary : colors.surface3,
              opacity: idx >= 0 && i < idx ? 0.55 : 1,
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space[3] }}>
        <AppText variant="subhead" weight="semibold" tone={idx < 0 ? 'danger' : 'default'}>
          {label}
        </AppText>
        {next ? (
          <AppText variant="subhead" tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
            Sonraki: {JOB_STATUS_LABEL[next.to]}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}
