/**
 * Bugünün planı (zaman akışı): saat sıralı keşif ve montajlar. Saati gelmemiş ilk planlı etkinlik SIRADAKİ
 * olarak vurgulanır; tamamlananlar soluk ve işaretli. Durumlar domain'den (dayTimeline). Sahte etkinlik üretilmez.
 * Tamamla yalnızca planı kapatır: iş durumu, bakiye ve tahsilat değişmez.
 */
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Icon, type IconName } from '../../components/ui/Icon';
import type { DayPlanItem } from '../../database/repositories/schedule';
import { completeEvent } from '../../database/repositories/schedule';
import { useAction } from '../../database/useAction';
import type { DayKey } from '../../domain/dates/dates';
import { dayTimeline, EVENT_KIND_LABEL, type TimeOfDay, type TimelineState } from '../../domain/schedule/schedule';
import { usePreferences } from '../../store/preferences';
import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { callPhone, openMaps } from '../contact/contactActions';

const STATE_LABEL: Record<TimelineState, string | null> = { next: 'SIRADAKİ', done: 'Tamamlandı', late: 'Gecikti', upcoming: null };

function Action({ icon, label, onPress, disabled, a11y, wide }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean; a11y: string; wide?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: wide ? '100%' : 0,
        minWidth: 64,
        minHeight: hit.min,
        flexDirection: wide ? 'row' : 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: wide ? 6 : 2,
        borderRadius: radius.sm,
        backgroundColor: wide ? (pressed ? colors.surface3 : colors.primarySoft) : pressed ? colors.surface3 : colors.surface2,
        opacity: disabled ? 0.4 : 1,
        paddingVertical: 4,
      })}
    >
      <Icon name={icon} size={16} color={colors.primaryText} />
      <AppText variant={wide ? 'subhead' : 'caption'} weight="semibold" tone={wide ? 'primary' : 'default'} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {label}
      </AppText>
    </Pressable>
  );
}

const place = (p: DayPlanItem) => p.district || p.address.split(',')[0]?.trim() || '';

export function TodayPlan({ items, day, now }: { items: DayPlanItem[]; day: DayKey; now: { day: DayKey; time: TimeOfDay } }) {
  const { colors } = useTheme();
  const { run } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const timeline = dayTimeline(items, day, now);
  if (!timeline.length) {
    return (
      <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, padding: space[4], gap: space[3] }}>
        <View style={{ flexDirection: 'row', gap: space[3], alignItems: 'center' }}>
          <Icon name="calendar" size={20} color={colors.text2} />
          <View style={{ flex: 1 }}>
            <AppText weight="semibold">Bugün planlı keşif veya montaj yok</AppText>
            <AppText variant="subhead" tone="secondary">
              İş detayındaki “Plan” bölümünden keşif veya montaj tarihi ve saati ekleyin.
            </AppText>
          </View>
        </View>
        <Button variant="secondary" icon="briefcase" label="Aktif işler" onPress={() => router.navigate({ pathname: '/jobs', params: { filter: 'active', at: String(Date.now()) } })} />
      </View>
    );
  }
  const complete = async (id: string, title: string) => {
    const r = await run((ctx) => completeEvent(ctx, id));
    showToast(r.ok ? { text: `${title} tamamlandı` } : r.code === 'BUSY' ? { text: 'İşlem sürüyor.' } : { text: r.message, tone: 'danger' });
  };
  return (
    <View style={{ gap: 0 }}>
      {timeline.map(({ event: e, state }, i) => {
        const last = i === timeline.length - 1;
        const next = state === 'next';
        const done = state === 'done';
        const label = STATE_LABEL[state];
        const kind = EVENT_KIND_LABEL[e.kind];
        const where = place(e);
        return (
          <View key={e.id} style={{ flexDirection: 'row', gap: space[3] }}>
            <View style={{ width: 52, alignItems: 'flex-end' }}>
              <AppText variant="subhead" weight="bold" tabular tone={done ? 'tertiary' : next ? 'primary' : 'default'} style={{ marginTop: space[3] }}>
                {e.time ?? '—'}
              </AppText>
              {e.time ? null : (
                <AppText variant="caption" tone="tertiary">
                  saat yok
                </AppText>
              )}
            </View>
            <View style={{ alignItems: 'center', width: 14 }}>
              <View style={{ width: 2, height: space[3] + 4, backgroundColor: i === 0 ? 'transparent' : colors.divider }} />
              <View style={{ width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: done ? colors.text3 : next ? colors.primary : colors.borderStrong, backgroundColor: done ? colors.text3 : next ? colors.primary : colors.surface }} />
              <View style={{ width: 2, flex: 1, backgroundColor: last ? 'transparent' : colors.divider }} />
            </View>
            <View
              accessible={false}
              style={{
                flex: 1,
                marginBottom: space[3],
                padding: space[3],
                gap: space[2],
                borderRadius: radius.md,
                backgroundColor: colors.surface,
                borderWidth: next ? 2 : 1,
                borderColor: next ? colors.primary : colors.divider,
                opacity: done ? 0.7 : 1,
              }}
            >
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                <Badge label={kind} tone={e.kind === 'montaj' ? 'teal' : 'violet'} />
                {label ? <Badge label={label} tone={next ? 'primary' : done ? 'neutral' : 'danger'} icon={done ? 'check' : next ? 'arrow-right' : 'alert-triangle'} /> : null}
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`${e.time ?? 'Saat yok'}, ${kind}, ${e.job_title}, ${e.customer_name}${where ? `, ${where}` : ''}${label ? `, ${label}` : ''}`} accessibilityHint="İş detayını açar" onPress={() => router.push({ pathname: '/job/[id]', params: { id: e.job_id } })}>
                <AppText weight="semibold" numberOfLines={2} style={done ? { textDecorationLine: 'line-through' } : undefined}>
                  {e.job_title}
                </AppText>
                <AppText variant="subhead" tone="secondary" numberOfLines={2}>
                  {[e.customer_name, where].filter(Boolean).join(' · ')}
                </AppText>
              </Pressable>
              {done ? null : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
                  <Action icon="briefcase" label="İşe git" a11y={`${e.job_title}: işe git`} onPress={() => router.push({ pathname: '/job/[id]', params: { id: e.job_id } })} />
                  <Action icon="navigation" label="Yol tarifi" a11y={`${e.job_title}: yol tarifi`} disabled={!e.address.trim()} onPress={() => openMaps(e.address)} />
                  <Action icon="phone" label="Ara" a11y={`${e.customer_name} ara`} disabled={!e.customer_phone.trim()} onPress={() => callPhone(e.customer_phone)} />
                  <Action wide icon="check" label="Tamamla" a11y={`${kind} tamamlandı olarak işaretle: ${e.job_title}`} onPress={() => void complete(e.id, kind)} />
                </View>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}
