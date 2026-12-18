import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Avatar } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar, SectionTitle, TextLink } from '../../components/ui/Header';
import { Icon, type IconName } from '../../components/ui/Icon';
import { IconButton } from '../../components/ui/IconButton';
import { ListGroup, ListRow } from '../../components/ui/ListGroup';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { ensureDraftForJob } from '../../database/repositories/quotes';
import type { JobEventRow } from '../../database/repositories/schedule';
import { getJobDetail } from '../../database/repositories/views';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { whatsappUrl } from '../../domain/customers/customers';
import { formatDateWithWeekday, formatDayMonth, toDayKey } from '../../domain/dates/dates';
import { cancelledJobRefundWarning, JOB_STATUS_LABEL, suggestNextStatus } from '../../domain/jobs/jobs';
import { formatMoney } from '../../domain/money/money';
import { EVENT_KIND_LABEL, type EventKind } from '../../domain/schedule/schedule';
import { callPhone, openMaps, openWhatsApp } from '../../features/contact/contactActions';
import { QuoteRow } from '../../features/finance/rows';
import { HistoryList } from '../../features/jobs/HistoryList';
import { lateText } from '../../features/jobs/jobText';
import { PaymentSummary } from '../../features/jobs/PaymentSummary';
import { Notice } from '../../features/payments/PaymentForm';
import { useChangeStatus } from '../../features/jobs/useChangeStatus';
import { PhotoThumb } from '../../features/photos/PhotoThumb';
import { Pipeline } from '../../features/jobs/Pipeline';
import { hit, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

/** Dar ekranda (< 360 pt) simge etiketin üstüne alınır: "WhatsApp", "Yol tarifi" kesilmez. */
function MiniAction({ icon, label, onPress, disabled, stacked }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean; stacked?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={disabled ? `${label}, kullanılamıyor` : label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, flexDirection: stacked ? 'column' : 'row', alignItems: 'center', justifyContent: 'center', gap: stacked ? 2 : 6, minHeight: hit.min, paddingVertical: stacked ? 6 : 0, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.surface2 : colors.surface, opacity: disabled ? 0.4 : 1 })}
    >
      <Icon name={icon} size={18} color={colors.primaryText} />
      <AppText variant="subhead" weight="semibold" numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

function InfoRow({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: space[3], padding: space[4] }}>
      <Icon name={icon} size={18} color={colors.text2} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="footnote" tone="secondary">
          {label}
        </AppText>
        <AppText selectable>{value}</AppText>
      </View>
    </View>
  );
}

/** Keşif/montaj satırı: aktif plan (tarih + saat) veya son tamamlanan; dokununca planlama. */
function PlanRow({ jobId, kind, events, year }: { jobId: string; kind: EventKind; events: JobEventRow[]; year: number }) {
  const { colors } = useTheme();
  const active = events.find((e) => e.kind === kind && e.status === 'planned');
  const lastDone = events.find((e) => e.kind === kind && e.status === 'done');
  const label = EVENT_KIND_LABEL[kind];
  const value = active
    ? `${formatDateWithWeekday(active.day)}${active.time ? ` · ${active.time}` : ' · saat yok'}`
    : lastDone
      ? `Tamamlandı · ${formatDayMonth(lastDone.day, year)}`
      : 'Planlanmadı';
  return (
    <ListRow
      onPress={() => router.push({ pathname: '/job/[id]/plan', params: { id: jobId, kind } })}
      accessibilityLabel={`${label}: ${value}`}
      accessibilityHint={active ? 'Planı düzenler, erteler veya tamamlar' : 'Tarih ve saat planlar'}
    >
      <Icon name={kind === 'kesif' ? 'search' : 'tool'} size={18} color={colors.text2} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="footnote" tone="secondary">
          {label}
        </AppText>
        <AppText tone={active ? 'default' : 'secondary'}>{value}</AppText>
        {active?.note ? (
          <AppText variant="footnote" tone="tertiary" numberOfLines={2}>
            {active.note}
          </AppText>
        ) : null}
      </View>
      <AppText variant="subhead" weight="semibold" tone="primary">
        {active ? 'Düzenle' : 'Planla'}
      </AppText>
    </ListRow>
  );
}

export default function JobDetailScreen() {
  const { colors } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = toDayKey(new Date());
  const year = Number(today.slice(0, 4));
  const q = useDbQuery((ctx) => getJobDetail(ctx, id, today), `job:${id}:${today}`);
  const narrow = useWindowDimensions().width < 360;
  const { change, pending } = useChangeStatus();
  const quoteAction = useAction();

  if (q.status !== 'ready' || !q.data) {
    return (
      <FormLayout nav={<NavBar />} keyboard={false}>
        {q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="İş bulunamadı" body={q.status === 'error' ? q.message : undefined} />}
      </FormLayout>
    );
  }
  const { job, finance, late, quotes, payments, history, photoCount, measurementCount, photos, events } = q.data;
  const fin = finance.finance;
  const canCollect = fin.approved && job.status !== 'iptal';
  const refundDue = cancelledJobRefundWarning(job.status, fin);
  const next = suggestNextStatus(job.status);
  const late1 = lateText(late);
  const sub = [job.due_day ? `Termin ${formatDayMonth(job.due_day, year)}` : null].filter(Boolean).join(' · ');
  const openStatus = () => router.push({ pathname: '/job/[id]/status', params: { id: job.id } });
  const visibleQuotes = quotes.filter((x) => x.status !== 'revize_edildi');
  // Açık taslak veya geçerli (gönderilmiş/onaylı) teklif yoksa yeni teklif; reddedilmişse revizyon taslağı açılır.
  const canStartQuote = !visibleQuotes.some((x) => x.status === 'taslak' || x.status === 'gonderildi' || x.status === 'onaylandi');
  const startQuote = async () => {
    const r = await quoteAction.run((ctx) => ensureDraftForJob(ctx, job.id));
    if (r.ok) router.push({ pathname: '/quote/[id]', params: { id: r.value.id } });
  };

  return (
    <FormLayout
      keyboard={false}
      nav={
        <NavBar
          right={
            <>
              <IconButton icon="edit-2" label="İşi düzenle" onPress={() => router.push({ pathname: '/job/[id]/edit', params: { id: job.id } })} />
              <IconButton icon="clock" label="İş geçmişi" onPress={() => router.push({ pathname: '/job/[id]/history', params: { id: job.id } })} />
            </>
          }
        />
      }
      footer={
        next ? (
          <>
            <View style={{ flexShrink: 0 }}>
              <Button label="Durum" icon={narrow ? undefined : 'list'} variant="secondary" size="lg" onPress={openStatus} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label={next.label} icon={narrow ? undefined : 'arrow-right'} size="lg" loading={pending} onPress={() => change(job.id, next.to, finance.finance)} />
            </View>
          </>
        ) : (
          <View style={{ flex: 1 }}>
            <Button label="Durumu değiştir" icon="list" variant="secondary" size="lg" onPress={openStatus} />
          </View>
        )
      }
    >
      <View style={{ gap: 2 }}>
        <AppText variant="subhead" tone="secondary" tabular>
          {job.no}
        </AppText>
        <AppText variant="title1" weight="bold" accessibilityRole="header">
          {job.title}
        </AppText>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Müşteri: ${job.customer_name}`}
          accessibilityHint="Müşteri detayını açar"
          onPress={() => router.push({ pathname: '/customer/[id]', params: { id: job.customer_id } })}
          style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[3], opacity: pressed ? 0.6 : 1, minHeight: hit.min })}
        >
          <Avatar name={job.customer_name} size={44} />
          <View style={{ flex: 1 }}>
            <AppText weight="semibold" numberOfLines={1}>
              {job.customer_name}
            </AppText>
            {sub ? (
              <AppText variant="subhead" tone="secondary" numberOfLines={2}>
                {sub}
              </AppText>
            ) : null}
          </View>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Durum: ${JOB_STATUS_LABEL[job.status]}. Değiştir`} onPress={openStatus} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: hit.min }}>
          <StatusBadge status={job.status} />
          <Icon name="chevron-down" size={18} color={colors.text2} />
        </Pressable>
      </View>

      <Pipeline status={job.status} />

      {late1 ? <Badge label={late1} tone="danger" icon="alert-triangle" /> : null}

      <View style={{ flexDirection: 'row', gap: space[2] }}>
        <MiniAction stacked={narrow} icon="phone" label="Ara" disabled={!job.customer_phone.trim()} onPress={() => callPhone(job.customer_phone)} />
        <MiniAction stacked={narrow} icon="message-circle" label="WhatsApp" disabled={!whatsappUrl(job.customer_phone)} onPress={() => openWhatsApp(job.customer_phone)} />
        <MiniAction stacked={narrow} icon="navigation" label="Yol tarifi" disabled={!job.address.trim()} onPress={() => openMaps(job.address)} />
      </View>

      <SectionTitle title="Ödeme" />
      <PaymentSummary f={finance} payments={payments} year={year} />
      {refundDue > 0 ? (
        <Notice tone="warning" title={`İş iptal edildi · ${formatMoney(refundDue)} tahsilat var`} body="Tahsilatlar silinmez. Para müşteriye geri verilecekse iade kaydı oluşturun." />
      ) : null}
      {canCollect && fin.remaining > 0 ? (
        <Button icon="credit-card" label="Tahsilat al" onPress={() => router.push({ pathname: '/payment/new', params: { jobId: job.id } })} />
      ) : null}
      {refundDue > 0 || (canCollect && fin.overpayment > 0) ? (
        <Button variant="secondary" icon="rotate-ccw" label="İade oluştur" onPress={() => router.push({ pathname: '/payment/new', params: { jobId: job.id } })} />
      ) : null}

      <SectionTitle title="Teklif" meta={visibleQuotes.length ? String(visibleQuotes.length) : undefined} />
      {visibleQuotes.length ? (
        <ListGroup inset={space[4] + 40 + space[3]}>
          {visibleQuotes.map((x) => (
            <QuoteRow key={x.id} q={x} />
          ))}
        </ListGroup>
      ) : (
        <AppText variant="subhead" tone="secondary">
          Henüz teklif yok.
        </AppText>
      )}
      {canStartQuote ? <Button variant="secondary" icon="file-plus" label={visibleQuotes.length ? 'Yeni revizyon hazırla' : 'Teklif oluştur'} loading={quoteAction.pending} onPress={() => void startQuote()} /> : null}

      <SectionTitle
        title="Fotoğraf ve ölçü"
        meta={photoCount ? `${photoCount} fotoğraf · ${measurementCount} ölçü` : undefined}
        action={photoCount ? <TextLink label="Tümünü gör" onPress={() => router.push({ pathname: '/job/[id]/photos', params: { id: job.id } })} /> : undefined}
      />
      {photos.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space[2] }} style={{ marginHorizontal: -space[1] }}>
          {photos.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityLabel={`${p.title}, ${p.measurement_count} ölçü. Ölçü editörünü aç`}
              onPress={() => router.push({ pathname: '/photo/[id]', params: { id: p.id } })}
              style={{ marginHorizontal: space[1] / 2 }}
            >
              <PhotoThumb photo={p} size={88} />
              <AppText variant="caption" tone="secondary" numberOfLines={1} style={{ width: 88, marginTop: 4 }}>
                {p.measurement_count ? `${p.measurement_count} ölçü` : p.title}
              </AppText>
            </Pressable>
          ))}
        </ScrollView>
      ) : (
        <AppText variant="subhead" tone="tertiary">
          Henüz fotoğraf yok. Fotoğraf ekleyip iki nokta arasına metreyle aldığınız ölçüyü girin.
        </AppText>
      )}
      <Button variant="secondary" icon="camera" label="Fotoğraf ekle" onPress={() => router.push({ pathname: '/photo/add', params: { jobId: job.id } })} />

      {job.status !== 'iptal' ? (
        <>
          <SectionTitle title="Plan" />
          <ListGroup inset={space[4] + 18 + space[3]}>
            <PlanRow jobId={job.id} kind="kesif" events={events} year={year} />
            <PlanRow jobId={job.id} kind="montaj" events={events} year={year} />
          </ListGroup>
        </>
      ) : null}

      <SectionTitle title="Bilgiler" />
      <ListGroup inset={space[4] + 18 + space[3]}>
        <InfoRow key="due" icon="calendar" label="Termin (teslim)" value={job.due_day ? formatDateWithWeekday(job.due_day) : 'Belirtilmedi'} />
        <InfoRow key="paydue" icon="credit-card" label="Ödeme vadesi" value={job.payment_due_day ? formatDateWithWeekday(job.payment_due_day) : 'Belirtilmedi'} />
        <InfoRow key="addr" icon="map-pin" label="İş adresi" value={job.address || 'Belirtilmedi'} />
        {job.notes ? <InfoRow key="note" icon="file-text" label="Not" value={job.notes} /> : null}
      </ListGroup>

      <SectionTitle title="Geçmiş" action={history.length > 3 ? <TextLink label="Tümü" onPress={() => router.push({ pathname: '/job/[id]/history', params: { id: job.id } })} /> : undefined} />
      <HistoryList items={history.slice(-3).reverse()} />
    </FormLayout>
  );
}
