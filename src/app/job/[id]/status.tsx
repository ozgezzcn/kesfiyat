import { useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../../../components/ui/AppText';
import { Icon } from '../../../components/ui/Icon';
import { getJobDetail } from '../../../database/repositories/views';
import { useDbQuery } from '../../../database/useDbQuery';
import { toDayKey } from '../../../domain/dates/dates';
import { JOB_STATUS_LABEL, JOB_STATUS_ORDER, suggestNextStatus } from '../../../domain/jobs/jobs';
import { useChangeStatus } from '../../../features/jobs/useChangeStatus';
import { hit, radius, space, STATUS_TONE, toneColors } from '../../../theme/tokens';
import { useTheme } from '../../../theme/useTheme';
import { goBack } from '../../../navigation/goBack';

/** Durum seçimi (içerik yüksekliğinde yerel sayfa). Tüm 8 durum serbestçe seçilebilir; öneri üstte. */
export default function StatusSheet() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useDbQuery((ctx) => getJobDetail(ctx, id, toDayKey(new Date())), `status:${id}`);
  const { change, pending } = useChangeStatus();
  if (q.status !== 'ready' || !q.data) return <View style={{ height: 200, backgroundColor: colors.surface }} />;
  const { job, finance } = q.data;
  const next = suggestNextStatus(job.status);
  const pick = (to: (typeof JOB_STATUS_ORDER)[number]) => {
    if (pending || to === job.status) return;
    change(job.id, to, finance.finance, () => goBack({ pathname: '/job/[id]', params: { id: job.id } }));
  };
  return (
    <View style={{ backgroundColor: colors.surface, paddingTop: space[5], paddingHorizontal: space[4], paddingBottom: Math.max(insets.bottom, space[4]), gap: space[3] }}>
      <View style={{ gap: 2, paddingHorizontal: space[1] }}>
        <AppText variant="title3" weight="bold" accessibilityRole="header">
          Durumu değiştir
        </AppText>
        <AppText variant="footnote" tone="secondary">
          İş durumu teklif onayını ve tahsilatı değiştirmez.
        </AppText>
      </View>
      {next ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Önerilen: ${next.label}`}
          onPress={() => pick(next.to)}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: hit.lg, paddingHorizontal: space[4], borderRadius: radius.md, backgroundColor: pressed ? colors.primaryPress : colors.primary })}
        >
          <Icon name="arrow-right" size={20} color={colors.onPrimary} />
          <AppText weight="semibold" style={{ flex: 1, color: colors.onPrimary }} numberOfLines={1}>
            {next.label}
          </AppText>
          <AppText variant="footnote" style={{ color: colors.onPrimary }}>
            Önerilen
          </AppText>
        </Pressable>
      ) : null}
      <View>
        {JOB_STATUS_ORDER.map((s) => {
          const cur = s === job.status;
          const t = toneColors(colors, STATUS_TONE[s]);
          return (
            <Pressable
              key={s}
              accessibilityRole="radio"
              accessibilityState={{ checked: cur }}
              accessibilityLabel={`${JOB_STATUS_LABEL[s]}${cur ? ', şu anki durum' : ''}`}
              onPress={() => pick(s)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: hit.min, paddingHorizontal: space[2], borderRadius: radius.sm, backgroundColor: pressed ? colors.surface2 : 'transparent' })}
            >
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: s === 'kesif' ? colors.text3 : t.fg }} />
              <AppText weight={cur ? 'semibold' : 'regular'} style={{ flex: 1, color: s === 'iptal' ? colors.dangerText : colors.text }}>
                {JOB_STATUS_LABEL[s]}
              </AppText>
              {cur ? (
                <>
                  <AppText variant="footnote" tone="secondary">
                    Şu anki
                  </AppText>
                  <Icon name="check" size={18} color={colors.primaryText} />
                </>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
