import { router, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar, SectionTitle } from '../../components/ui/Header';
import { Icon, type IconName } from '../../components/ui/Icon';
import { ListGroup } from '../../components/ui/ListGroup';
import { archiveCustomer, getCustomerDetail, unarchiveCustomer } from '../../database/repositories/views';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { formatPhone, whatsappUrl } from '../../domain/customers/customers';
import { toDayKey } from '../../domain/dates/dates';
import { callPhone, openMaps, openWhatsApp } from '../../features/contact/contactActions';
import { PaymentRow, QuoteRow } from '../../features/finance/rows';
import { JobRow } from '../../features/jobs/JobRow';
import { usePreferences } from '../../store/preferences';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

function ActionTile({ icon, label, onPress, disabled }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={disabled ? `${label}, kullanılamıyor` : label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 64,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.surface2 : colors.surface,
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Icon name={icon} size={21} color={colors.primaryText} />
      <AppText variant="footnote" weight="semibold" numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

export default function CustomerDetailScreen() {
  const { colors } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = toDayKey(new Date());
  const year = Number(today.slice(0, 4));
  const q = useDbQuery((ctx) => getCustomerDetail(ctx, id, today), `customer:${id}:${today}`);
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const openJob = useCallback((jobId: string) => router.push({ pathname: '/job/[id]', params: { id: jobId } }), []);

  if (q.status !== 'ready' || !q.data) {
    return (
      <FormLayout nav={<NavBar />} keyboard={false}>
        {q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Müşteri bulunamadı" body={q.status === 'error' ? q.message : 'Kayıt silinmiş veya taşınmış olabilir.'} />}
      </FormLayout>
    );
  }
  const d = q.data;
  const c = d.customer;
  const archived = !!c.archived_at;
  const address = [c.address, c.district].filter(Boolean).join(', ');
  const meta = [c.type === 'kurumsal' ? 'Kurumsal' : 'Bireysel', c.district, c.phone ? formatPhone(c.phone) : null].filter(Boolean).join(' · ');
  const balanceJobs = d.activeJobs.concat(d.closedJobs).filter((j) => j.remaining > 0).length;

  const archive = () =>
    Alert.alert('Müşteriyi arşivle', 'Müşteri listede gizlenir. İşleri, teklifleri ve tahsilat geçmişi korunur; istediğiniz zaman arşivden çıkarabilirsiniz.', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Arşivle',
        onPress: async () => {
          const r = await run((ctx) => archiveCustomer(ctx, c.id, today));
          showToast(r.ok ? { text: 'Müşteri arşivlendi', actionLabel: 'Geri al', onAction: () => void run((ctx) => unarchiveCustomer(ctx, c.id)) } : { text: r.message, tone: 'danger' });
        },
      },
    ]);
  const unarchive = async () => {
    const r = await run((ctx) => unarchiveCustomer(ctx, c.id));
    showToast(r.ok ? { text: 'Müşteri arşivden çıkarıldı' } : { text: r.message, tone: 'danger' });
  };

  return (
    <FormLayout
      keyboard={false}
      nav={<NavBar />}
      footer={
        <>
          <View style={{ flexShrink: 0 }}>
            <Button label="Düzenle" icon="edit-2" variant="secondary" size="lg" onPress={() => router.push({ pathname: '/customer/[id]/edit', params: { id: c.id } })} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Yeni iş" icon="plus" size="lg" onPress={() => router.push({ pathname: '/job/new', params: { customerId: c.id } })} />
          </View>
        </>
      }
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[4] }}>
        <Avatar name={c.name} type={c.type} size={56} />
        <View style={{ flex: 1 }}>
          <AppText variant="title2" weight="bold" accessibilityRole="header">
            {c.name}
          </AppText>
          <AppText variant="subhead" tone="secondary">
            {meta}
          </AppText>
        </View>
      </View>

      {archived ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], borderRadius: radius.md, backgroundColor: colors.surface2, padding: space[3] }}>
          <Icon name="archive" size={18} />
          <AppText variant="subhead" style={{ flex: 1 }}>
            Arşivlenmiş müşteri
          </AppText>
          <Button label="Arşivden çıkar" variant="ghost" onPress={unarchive} loading={pending} />
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space[2] }}>
        <ActionTile icon="phone" label="Ara" disabled={!c.phone.trim()} onPress={() => callPhone(c.phone)} />
        <ActionTile icon="message-circle" label="WhatsApp" disabled={!whatsappUrl(c.phone)} onPress={() => openWhatsApp(c.phone)} />
        <ActionTile icon="map-pin" label="Konum" disabled={!address} onPress={() => openMaps(address)} />
      </View>

      <View>
        <AppText variant="subhead" weight="medium" tone="secondary">
          Açık bakiye
        </AppText>
        <AmountText kurus={d.openBalance} size={40} label="Açık bakiye" tone={d.openBalance > 0 ? 'default' : 'secondary'} />
        <AppText variant="subhead" tone="secondary">
          {d.openBalance > 0 ? `${balanceJobs} işte bekleyen tahsilat` : 'Bekleyen tahsilat yok'}
        </AppText>
      </View>
      {d.openBalance > 0 ? (
        <Button
          label="Tahsilat al"
          icon="credit-card"
          accessibilityHint={balanceJobs > 1 ? 'Borcu olan işi seçtirir' : 'Borcu olan işin tahsilat formunu açar'}
          onPress={() => router.push({ pathname: '/payment/new', params: { customerId: c.id } })}
        />
      ) : null}

      <SectionTitle title="Aktif işler" meta={String(d.activeJobs.length)} />
      {d.activeJobs.length ? (
        <ListGroup>
          {d.activeJobs.map((j) => (
            <JobRow key={j.id} job={j} today={today} onPress={openJob} showCustomer={false} />
          ))}
        </ListGroup>
      ) : (
        <AppText variant="subhead" tone="tertiary">
          Aktif iş yok.
        </AppText>
      )}

      {d.closedJobs.length ? (
        <>
          <SectionTitle title="Tamamlanan ve iptal" meta={String(d.closedJobs.length)} />
          <ListGroup>
            {d.closedJobs.map((j) => (
              <JobRow key={j.id} job={j} today={today} onPress={openJob} showCustomer={false} />
            ))}
          </ListGroup>
        </>
      ) : null}

      <SectionTitle title="Tahsilat geçmişi" meta={d.payments.length ? String(d.payments.length) : undefined} />
      {d.payments.length ? (
        <ListGroup inset={space[4] + 40 + space[3]}>
          {d.payments.map((p) => (
            <PaymentRow key={p.id} p={p} showJob year={year} />
          ))}
        </ListGroup>
      ) : (
        <AppText variant="subhead" tone="tertiary">
          Henüz tahsilat yok.
        </AppText>
      )}

      <SectionTitle title="Teklifler" meta={d.quotes.length ? String(d.quotes.length) : undefined} />
      {d.quotes.length ? (
        <ListGroup inset={space[4] + 40 + space[3]}>
          {d.quotes.map((x) => (
            <QuoteRow key={x.id} q={x} subtitle={x.job_title} />
          ))}
        </ListGroup>
      ) : null}
      {archived ? null : (
        <Button
          variant="secondary"
          icon="file-plus"
          label="Yeni teklif hazırla"
          accessibilityHint="Bu müşteri için yeni iş açar ve teklif taslağına geçer. Mevcut bir işin teklifi için işi açın."
          onPress={() => router.push({ pathname: '/job/new', params: { customerId: c.id, afterCreate: 'quote' } })}
        />
      )}

      {c.address || c.note ? (
        <>
          <SectionTitle title="Adres ve not" />
          <ListGroup>
            {c.address ? (
              <View key="a" style={{ padding: space[4], gap: 2 }}>
                <AppText variant="footnote" tone="secondary">
                  Adres
                </AppText>
                <AppText selectable>{address}</AppText>
              </View>
            ) : null}
            {c.note ? (
              <View key="n" style={{ padding: space[4], gap: 2 }}>
                <AppText variant="footnote" tone="secondary">
                  Not
                </AppText>
                <AppText selectable>{c.note}</AppText>
              </View>
            ) : null}
          </ListGroup>
        </>
      ) : null}

      {!archived ? (
        <View style={{ marginTop: space[4], gap: space[1] }}>
          <Button label="Müşteriyi arşivle" icon="archive" variant="ghost" onPress={archive} disabled={!d.canArchive.ok} loading={pending} />
          {!d.canArchive.ok ? (
            <AppText variant="footnote" tone="tertiary" style={{ textAlign: 'center' }}>
              {d.canArchive.reason}
            </AppText>
          ) : null}
        </View>
      ) : null}
    </FormLayout>
  );
}
