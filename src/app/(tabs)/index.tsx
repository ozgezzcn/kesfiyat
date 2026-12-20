import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { BrandSymbol } from '../../components/brand/BrandMark';
import { AppText } from '../../components/ui/AppText';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { IconButton } from '../../components/ui/IconButton';
import { Screen } from '../../components/ui/Screen';
import { SectionTitle, TextLink } from '../../components/ui/Header';
import { ListGroup } from '../../components/ui/ListGroup';
import { getCompany } from '../../database/repositories/core';
import { financeOverview } from '../../database/repositories/finance';
import { listDayPlan } from '../../database/repositories/schedule';
import { useDbQuery } from '../../database/useDbQuery';
import { formatDateWithWeekday } from '../../domain/dates/dates';
import { ReceivableRow } from '../../features/finance/ReceivableRow';
import { HomeSummary } from '../../features/home/HomeSummary';
import { QuickActions } from '../../features/home/QuickActions';
import { DemoBadge } from '../../demo';
import { TodayPlan } from '../../features/home/TodayPlan';
import { useToday } from '../../hooks/useToday';
import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

function greeting(hour: number): string {
  if (hour < 5) return 'İyi geceler';
  if (hour < 12) return 'Günaydın';
  if (hour < 18) return 'İyi günler';
  return 'İyi akşamlar';
}

/**
 * Selamlama + ilk ad. Ad tek satıra sığmıyorsa "…" yerine doğal selamlamaya döner ("İyi akşamlar").
 * Sığma, görünmez ölçüm metniyle (gerçek yazı tipi ve boyut) belirlenir; tahmini karakter sayısı kullanılmaz.
 */
function Greeting({ text, name }: { text: string; name: string }) {
  const full = name ? `${text}, ${name}` : text;
  const [box, setBox] = useState(0);
  const [need, setNeed] = useState(0);
  const fits = !name || (box > 0 && need > 0 && need <= box);
  return (
    <View onLayout={(e) => setBox(e.nativeEvent.layout.width)}>
      <AppText variant="title1" weight="bold" numberOfLines={1} accessibilityRole="header">
        {fits ? full : text}
      </AppText>
      {name ? (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', opacity: 0, left: 0, top: 0, width: 4000, flexDirection: 'row' }}>
          <View onLayout={(e) => setNeed(Math.ceil(e.nativeEvent.layout.width))}>
            <AppText variant="title1" weight="bold" numberOfLines={1}>
              {full}
            </AppText>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Welcome() {
  const { colors } = useTheme();
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, padding: space[5], gap: space[3] }}>
      <View style={{ width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="user-plus" size={22} color={colors.primaryText} />
      </View>
      <View style={{ gap: space[1] }}>
        <AppText variant="title3" weight="bold">
          İlk müşterinizi ekleyin
        </AppText>
        <AppText variant="subhead" tone="secondary">
          Müşteriyi ekleyin, ardından işini açın. Ölçü, teklif ve tahsilat işin içinde toplanır.
        </AppText>
      </View>
      <Button label="Müşteri ekle" icon="user-plus" size="lg" onPress={() => router.push('/customer/new')} />
    </View>
  );
}

/** Ana sayfada gösterilen en kritik gecikmiş alacak sayısı (tamamı Finans → Geciken). */
const OVERDUE_TOP = 3;

/**
 * Günlük operasyon ekranı: selamlama → bekleyen tahsilat ve gecikme → Bugün / Aktif / Geciken →
 * hızlı işlemler → bugünün planı → geciken ödemeler. Ana sayfa, Finans ve iş listesi aynı merkezi kuralları kullanır.
 * Gün değişince ve uygulama ön plana dönünce (useToday) yeniden okunur.
 */
export default function Home() {
  const { scheme } = useTheme();
  const now = useToday();
  const today = now.day;
  const q = useDbQuery(
    async (ctx) => {
      const overview = await financeOverview(ctx, today);
      return { company: await getCompany(ctx), summary: overview.summary, overdue: overview.receivables.filter((r) => r.due === 'overdue'), plan: await listDayPlan(ctx, today) };
    },
    `home:${today}`,
  );
  const year = Number(today.slice(0, 4));
  const company = q.status === 'ready' ? q.data.company : null;
  const firstName = company?.owner_name.trim().split(/\s+/)[0] ?? '';
  const firstUse = q.status === 'ready' && q.data.summary.totalCustomers === 0 && q.data.summary.activeJobs === 0 && q.data.summary.receivablesCount === 0;

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], paddingTop: space[3] }}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2] }}>
            <BrandSymbol size={20} tone={scheme} />
            <AppText variant="subhead" weight="medium" tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
              {formatDateWithWeekday(today)}
            </AppText>
            {DemoBadge ? <DemoBadge /> : null}
          </View>
          <Greeting text={greeting(Number(now.time.slice(0, 2)))} name={firstName} />
          {company?.name ? (
            <AppText variant="subhead" tone="secondary" numberOfLines={1}>
              {company.name}
            </AppText>
          ) : null}
        </View>
        {company?.owner_name ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Ayarlar" accessibilityHint="Firma bilgileri, görünüm, yedekleme ve geri yükleme" onPress={() => router.push('/settings')} hitSlop={4} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
            <Avatar name={company.owner_name} size={48} />
          </Pressable>
        ) : (
          <View style={{ minWidth: hit.min }}>
            <IconButton icon="settings" label="Ayarlar" onPress={() => router.push('/settings')} />
          </View>
        )}
      </View>

      {q.status === 'error' ? (
        <AppText tone="danger">Özet okunamadı: {q.message}</AppText>
      ) : q.status === 'loading' ? (
        <View style={{ height: 180 }} />
      ) : firstUse ? (
        <Welcome />
      ) : (
        <HomeSummary s={q.data.summary} />
      )}

      <View style={{ marginTop: space[2] }}>
        <QuickActions />
      </View>

      {q.status === 'ready' && !firstUse ? (
        <>
          <SectionTitle title="Bugünün planı" meta={q.data.plan.length ? `${q.data.plan.length} etkinlik` : undefined} />
          <TodayPlan items={q.data.plan} day={today} now={now} />
          {q.data.overdue.length ? (
            <>
              <SectionTitle
                title="Geciken ödemeler"
                meta={String(q.data.overdue.length)}
                action={<TextLink label="Tümünü gör" onPress={() => router.navigate({ pathname: '/finance', params: { filter: 'overdue', at: String(Date.now()) } })} />}
              />
              <ListGroup inset={space[4]}>
                {q.data.overdue.slice(0, OVERDUE_TOP).map((r) => (
                  <ReceivableRow key={r.jobId} r={r} year={year} compact />
                ))}
              </ListGroup>
            </>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
