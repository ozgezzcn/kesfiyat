/**
 * Teklif detayı: kalemler, koşullar (iskonto/KDV/kapora), toplamlar, iç maliyet ve kâr,
 * müşteriye gösterilecek bilgiler, durum eylemleri ve önizleme/PDF.
 * Hesap yok: tutarlar repository/domain'den gelir. Kaynak ölçü değişse bile kalem kendiliğinden değişmez.
 * Durum değişikliği (gönderildi/onay/red/revizyon) her zaman bilinçli, onaylı kullanıcı eylemidir; PDF/paylaşım durumu değiştirmez.
 */
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { AmountText } from '../../components/ui/AmountText';
import { AppText } from '../../components/ui/AppText';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { confirmDialog } from '../../components/ui/confirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar, SectionTitle } from '../../components/ui/Header';
import { Icon, type IconName } from '../../components/ui/Icon';
import { ListGroup, Separator } from '../../components/ui/ListGroup';
import { getQuoteDetail, keepItemValue, refreshItemFromSource, type DetailItem, type QuoteDetail } from '../../database/repositories/quoteDetail';
import { getJobFinance } from '../../database/repositories/finance';
import { approveQuote, rejectQuote, reviseQuote, sendQuote } from '../../database/repositories/quotes';
import { useAction, type ActionResult } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import type { RepoContext } from '../../database/repositories/context';
import { formatDateLong } from '../../domain/dates/dates';
import { QUOTE_STATUS_LABEL } from '../../domain/jobs/jobs';
import { formatLength } from '../../domain/measurements/measurements';
import { formatMoney, formatPercent } from '../../domain/money/money';
import { COST_LABEL } from '../../domain/quotes/costs';
import { formatQty, itemQtyMicro, PRICING_LABEL, sourceCalcMicro, type PricingMode } from '../../domain/quotes/fromMeasurement';
import { depositConflict, depositConflictMessage } from '../../domain/quotes/quoteDocument';
import { usePreferences } from '../../store/preferences';
import { hit, radius, space, type Tone } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';

const STATUS_TONE: Record<QuoteDetail['quote']['status'], Tone> = { taslak: 'outline', gonderildi: 'warning', onaylandi: 'primary', reddedildi: 'danger', revize_edildi: 'neutral' };

function TotalRow({ label, kurus, strong, text }: { label: string; kurus?: number; strong?: boolean; text?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space[3] }}>
      <AppText variant={strong ? 'body' : 'subhead'} weight={strong ? 'semibold' : 'regular'} tone={strong ? 'default' : 'secondary'} style={{ flexShrink: 1 }}>
        {label}
      </AppText>
      {kurus != null ? (
        <View style={{ flexShrink: 0 }}>
          <AmountText kurus={kurus} size={strong ? 22 : 16} tone={strong ? 'default' : 'secondary'} minimumScale={0.6} label={label} />
        </View>
      ) : (
        <AppText variant="subhead" tone="secondary">
          {text}
        </AppText>
      )}
    </View>
  );
}

/** Kart içi gezinme satırı: ayrı dokunma hedefi (iç içe düğme yok). */
function NavRow({ icon, title, value, onPress, a11y }: { icon: IconName; title: string; value?: string; onPress?: () => void; a11y?: string }) {
  const { colors } = useTheme();
  const body = (
    <>
      <Icon name={icon} size={18} color={colors.text2} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="subhead" tone="secondary">
          {title}
        </AppText>
        {value ? <AppText>{value}</AppText> : null}
      </View>
      {onPress ? <Icon name="chevron-right" size={18} color={colors.text3} /> : null}
    </>
  );
  const style = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space[3], paddingHorizontal: space[4], paddingVertical: space[3], minHeight: hit.min };
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y ?? `${title}${value ? `: ${value}` : ''}. Düzenle`} onPress={onPress} style={({ pressed }) => [style, pressed && { backgroundColor: colors.surface2 }]}>
      {body}
    </Pressable>
  );
}

function ChangedCard({ it, editable }: { it: DetailItem; editable: boolean }) {
  const { colors } = useTheme();
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  if (it.state.kind !== 'changed' || !it.source) return null;
  const src = it.source;
  const now = it.state.currentMm;
  const fmt = (mm: number[]) => mm.map((v, i) => formatLength(v, it.measures[i]?.unit ?? 'cm')).join(' × ');
  const manual = src.manualQtyMicro != null || src.manualQtyMilli != null;
  const act = async (kind: 'refresh' | 'keep') => {
    const r = await run((ctx) => (kind === 'refresh' ? refreshItemFromSource(ctx, it.id) : keepItemValue(ctx, it.id)));
    if (!r.ok) {
      if (r.code !== 'BUSY') showToast({ text: r.message, tone: 'danger' });
      return;
    }
    showToast({ text: kind === 'refresh' ? 'Kalem güncel ölçüyle güncellendi' : 'Mevcut değer korundu' });
  };
  const onRefresh = () => {
    if (!manual) return void act('refresh');
    Alert.alert('Elle girilen miktar değişecek', `Bu kalemde elle girilmiş miktar var (${formatQty(itemQtyMicro(it), it.unit)}). Güncellenirse miktar ölçüden yeniden hesaplanır.`, [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Güncelle', onPress: () => void act('refresh') },
    ]);
  };
  return (
    <View style={{ marginHorizontal: space[4], marginBottom: space[3], padding: space[3], gap: 6, borderRadius: radius.md, backgroundColor: colors.warningSoft }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="alert-triangle" size={15} color={colors.warningText} />
        <AppText variant="subhead" weight="semibold" style={{ color: colors.warningText }}>
          Kaynak ölçü değişti
        </AppText>
      </View>
      <AppText variant="footnote" style={{ color: colors.warningText }}>
        Önceki: {fmt(src.snapshotMm)}
        {'\n'}Güncel: {fmt(now)}
        {'\n'}Eski toplam: {formatMoney(it.lineTotal)}
        {it.refresh ? `\nYeni toplam: ${formatMoney(it.refresh.total)}` : ''}
        {manual ? `\nElle girilen miktar: ${formatQty(itemQtyMicro(it), it.unit)} (ölçülen ${formatQty(sourceCalcMicro(src), it.unit)})` : ''}
      </AppText>
      {editable ? (
        <View style={{ gap: space[2], marginTop: 4 }}>
          <Button label="Güncelle" icon="refresh-cw" onPress={onRefresh} loading={pending} disabled={!it.refresh} />
          <Button variant="secondary" label="Mevcut değeri koru" onPress={() => void act('keep')} disabled={pending} />
        </View>
      ) : null}
    </View>
  );
}

/** Kalem: üst kısım dokunulabilir (düzenle); kaynak değişikliği kartı ve düğmeleri kardeş öğedir (iç içe düğme yok). */
function ItemRow({ it, editable }: { it: DetailItem; editable: boolean }) {
  const { colors } = useTheme();
  const qty = formatQty(itemQtyMicro(it), it.unit);
  const manual = it.source && it.source.mode !== 'count' && (it.source.manualQtyMicro != null || it.source.manualQtyMilli != null);
  const content = (
    <View style={{ flex: 1, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space[3] }}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="body" weight="semibold" numberOfLines={3}>
            {it.description}
          </AppText>
          <AppText variant="subhead" tone="secondary" tabular>
            {qty} × {formatMoney(it.unit_price)}
          </AppText>
        </View>
        <View style={{ flexShrink: 0, alignItems: 'flex-end' }}>
          <AmountText kurus={it.lineTotal} size={17} minimumScale={0.7} label="Satır toplamı" />
        </View>
      </View>
      {it.source ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Badge label={`Ölçüden · ${PRICING_LABEL[it.source.mode as PricingMode] ?? it.source.mode}`} tone="outline" icon="maximize-2" />
          {manual ? <Badge label="Elle değiştirildi" tone="warning" icon="edit-3" /> : null}
        </View>
      ) : null}
      {it.state.kind === 'missing' || it.sourceBroken ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="info" size={14} color={colors.text2} />
          <AppText variant="footnote" tone="secondary" style={{ flex: 1 }}>
            {it.sourceBroken ? 'Ölçü kaynağı bilgisi okunamadı. Kalem kayıtlı değerleriyle korunuyor; ölçü değişiklikleri izlenemez.' : 'Kaynak ölçü veya fotoğraf kaldırılmış. Kalem kayıtlı değerleriyle korunuyor.'}
          </AppText>
        </View>
      ) : null}
    </View>
  );
  const rowStyle = { flexDirection: 'row' as const, paddingHorizontal: space[4], paddingVertical: space[3], minHeight: 56 };
  return (
    <View>
      {editable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${it.description}, ${qty}, ${formatMoney(it.lineTotal)}. Düzenle`}
          onPress={() => router.push({ pathname: '/quote/item/[id]', params: { id: it.id } })}
          style={({ pressed }) => [rowStyle, pressed && { backgroundColor: colors.surface2 }]}
        >
          {content}
        </Pressable>
      ) : (
        <View style={rowStyle}>{content}</View>
      )}
      <ChangedCard it={it} editable={editable} />
    </View>
  );
}

function Card({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' }}>{children}</View>;
}

function Metric({ label, sub, value }: { label: string; sub: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, padding: space[3], borderRadius: radius.md, backgroundColor: colors.surface2, gap: 2 }}>
      <AppText variant="footnote" weight="semibold">
        {label}
      </AppText>
      <AppText variant="title3" weight="bold" tabular>
        {value}
      </AppText>
      <AppText variant="caption" tone="secondary">
        {sub}
      </AppText>
    </View>
  );
}

function CostCard({ d }: { d: QuoteDetail }) {
  const { colors } = useTheme();
  const c = d.cost;
  const open = d.editable ? () => router.push({ pathname: '/quote/[id]/costs', params: { id: d.quote.id } }) : undefined;
  const pct = (bp: number | null) => (bp == null ? '—' : formatPercent(bp));
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[2], paddingHorizontal: space[4], paddingTop: space[3] }}>
        <Icon name="lock" size={14} color={colors.text2} />
        <AppText variant="footnote" tone="secondary" style={{ flex: 1 }}>
          Yalnızca sizde görünür · PDF’te ve paylaşımda yer almaz
        </AppText>
      </View>
      {c.completeness === 'none' ? (
        <NavRow icon="briefcase" title="Maliyet girilmedi" value={d.editable ? 'Malzeme, işçilik, nakliye ve ek giderleri ekleyin' : 'Teklif kilitli; maliyetler revizyonda düzenlenir.'} onPress={open} a11y="İç maliyet ekle" />
      ) : (
        <Pressable
          accessibilityRole={open ? 'button' : undefined}
          accessibilityLabel={`İç maliyet ve kâr. Toplam maliyet ${formatMoney(c.totalCost)}, ${c.completeness === 'partial' ? 'eksik maliyet, tahmini kâr en fazla' : 'tahmini kâr'} ${formatMoney(c.profit ?? 0)}${open ? '. Düzenle' : ''}`}
          disabled={!open}
          onPress={open}
          style={({ pressed }) => ({ padding: space[4], gap: space[2], backgroundColor: pressed ? colors.surface2 : 'transparent' })}
        >
          <TotalRow label="Net satış (KDV hariç)" kurus={c.netSale} />
          <TotalRow label={c.completeness === 'partial' ? 'Girilen maliyet' : 'Toplam maliyet'} kurus={c.totalCost} />
          <View style={{ height: 1, backgroundColor: colors.divider }} />
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space[3] }}>
            <AppText weight="semibold" style={{ flexShrink: 1 }}>
              {c.completeness === 'partial' ? 'Tahmini kâr (en fazla)' : c.loss ? 'Tahmini zarar' : 'Tahmini kâr'}
            </AppText>
            <View style={{ flexShrink: 0 }}>
              <AmountText kurus={c.profit ?? 0} size={20} tone={c.loss ? 'danger' : 'primary'} minimumScale={0.6} label="Tahmini kâr" />
            </View>
          </View>
          {c.completeness === 'complete' ? (
            <View style={{ flexDirection: 'row', gap: space[3] }}>
              <Metric label="Kâr marjı" sub="kâr ÷ net satış" value={pct(c.marginBp)} />
              <Metric label="Maliyet üstü" sub="kâr ÷ maliyet" value={pct(c.markupBp)} />
            </View>
          ) : (
            <AppText variant="footnote" tone="warning">
              Eksik maliyet: {c.missing.map((k) => COST_LABEL[k]).join(', ')}. Kâr kesin değil; marj hesaplanmadı.
            </AppText>
          )}
        </Pressable>
      )}
    </Card>
  );
}

function useStatusActions(d: QuoteDetail) {
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const q = d.quote;
  const exec = async <T,>(fn: (ctx: RepoContext) => Promise<T>, ok: string, after?: (v: T) => void) => {
    const r: ActionResult<T> = await run(fn);
    if (!r.ok) {
      if (r.code !== 'BUSY') showToast({ text: r.message, tone: 'danger' });
      return;
    }
    showToast({ text: ok });
    after?.(r.value);
  };
  const confirm = confirmDialog;
  return {
    pending,
    markSent: () =>
      confirm('Gönderildi olarak işaretlensin mi?', 'Teklif kilitlenir; tutar ve kalemler artık değiştirilemez. Değişiklik için revizyon gerekir. Uygulama müşteriye mesaj göndermez.', 'Gönderildi', () =>
        void exec((ctx) => sendQuote(ctx, q.id), 'Teklif gönderildi olarak işaretlendi'),
      ),
    approve: () =>
      confirm('Müşteri onayladı mı?', `${formatMoney(d.totals.grandTotal)} tutarındaki teklif onaylanacak ve alacak olarak işe yansıyacak. Aynı işin önceki teklifleri geçersiz olur.`, 'Onaylandı', () =>
        void exec((ctx) => approveQuote(ctx, q.id), 'Teklif onaylandı'),
      ),
    reject: () => confirm('Teklif reddedildi mi?', 'Alacak oluşmaz. Gerekirse yeni revizyon hazırlayabilirsiniz.', 'Reddedildi', () => void exec((ctx) => rejectQuote(ctx, q.id), 'Teklif reddedildi olarak işaretlendi'), true),
    revise: () =>
      confirm(
        'Yeni revizyon oluşturulsun mu?',
        q.status === 'onaylandi' ? 'Onaylı teklif ve tahsilatlar korunur; yeni revizyon onaylanana kadar mevcut tutar geçerli kalır.' : 'Mevcut teklif kaydı korunur; kalemler ve maliyetler yeni taslağa kopyalanır.',
        'Revizyon oluştur',
        () => void exec((ctx) => reviseQuote(ctx, q.id), 'Yeni revizyon taslağı oluşturuldu', (v) => router.replace({ pathname: '/quote/[id]', params: { id: v.id } })),
      ),
  };
}

/**
 * Onaylı teklifin tahsilat durumu (alacak yalnızca onaylı tekliften doğar). Teklif ve PDF'teki kapora koşulu değişmez;
 * burada gerçekleşen tahsilat ayrı gösterilir.
 */
function ApprovedCollection({ jobId }: { jobId: string }) {
  const q = useDbQuery((ctx) => getJobFinance(ctx, jobId), `jobfin:${jobId}`);
  if (q.status !== 'ready') return null;
  const f = q.data.finance;
  return (
    <>
      <SectionTitle title="Tahsilat" />
      <Card>
        <View style={{ gap: space[2], padding: space[4] }}>
          <TotalRow label="Gerçekleşen net tahsilat" kurus={f.netCollected} />
          {f.overpayment > 0 ? <TotalRow label="Fazla ödeme" kurus={f.overpayment} strong /> : <TotalRow label="Kalan borç" kurus={f.remaining} strong />}
        </View>
      </Card>
      {f.remaining > 0 ? <Button icon="credit-card" label="Tahsilat al" onPress={() => router.push({ pathname: '/payment/new', params: { jobId } })} /> : null}
    </>
  );
}

export function QuoteDetailScreen({ quoteId }: { quoteId: string }) {
  const q = useDbQuery((ctx) => getQuoteDetail(ctx, quoteId), `quote:${quoteId}`);
  if (q.status !== 'ready' || !q.data) {
    return (
      <FormLayout nav={<NavBar />} keyboard={false}>
        {q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Teklif bulunamadı" body={q.status === 'error' ? q.message : undefined} />}
      </FormLayout>
    );
  }
  return <Detail d={q.data} />;
}

function Detail({ d }: { d: QuoteDetail }) {
  const { colors } = useTheme();
  const { quote, items, totals, editable } = d;
  const act = useStatusActions(d);
  const changed = items.filter((i) => i.state.kind === 'changed').length;
  const disc = quote.discount_type === 'pct' ? formatPercent(quote.discount_value) : quote.discount_type === 'amount' ? formatMoney(quote.discount_value) : 'yok';
  const terms = [`İskonto ${disc}`, quote.vat_bp ? `KDV ${formatPercent(quote.vat_bp)}` : 'KDV uygulanmıyor', quote.deposit_bp ? `Kapora ${formatPercent(quote.deposit_bp)}` : 'Kapora yok'].join(' · ');
  const go = (pathname: '/quote/[id]/pricing' | '/quote/[id]/info' | '/quote/[id]/add' | '/quote/[id]/preview') => router.push({ pathname, params: { id: quote.id } });
  const s = quote.status;
  const depositIssue = depositConflict(quote.terms, quote.deposit_bp);

  return (
    <FormLayout
      nav={<NavBar title={quote.revision > 1 ? `${quote.no} · Rev.${quote.revision}` : quote.no} />}
      keyboard={false}
      footer={
        s === 'revize_edildi' ? undefined : (
          <View style={{ flex: 1 }}>
            <Button label="Önizle ve PDF paylaş" icon="file-text" size="lg" onPress={() => go('/quote/[id]/preview')} disabled={!items.length} />
          </View>
        )
      }
    >
      <View style={{ gap: 6 }}>
        <AppText variant="title2" weight="bold" accessibilityRole="header">
          {quote.job_title}
        </AppText>
        <AppText variant="subhead" weight="medium">
          {quote.customer_name}
        </AppText>
        <AppText variant="footnote" tone="secondary" tabular>
          {quote.job_no}
        </AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] }}>
          <Badge label={QUOTE_STATUS_LABEL[s]} tone={STATUS_TONE[s]} />
          <AppText variant="footnote" tone="secondary">
            {formatDateLong(quote.quote_day)}
            {quote.valid_until_day ? ` · ${formatDateLong(quote.valid_until_day)} tarihine kadar geçerli` : ''}
          </AppText>
        </View>
      </View>

      {!editable ? (
        <View style={{ flexDirection: 'row', gap: space[2], padding: space[3], borderRadius: radius.md, backgroundColor: colors.surface2 }}>
          <Icon name="lock" size={16} color={colors.text2} />
          <AppText variant="footnote" tone="secondary" style={{ flex: 1 }}>
            {s === 'revize_edildi'
              ? 'Bu teklif yeni bir revizyonla değiştirildi. Kayıt korunur; tutarlar kayıtlı anlık görünümden gösterilir.'
              : 'Gönderilmiş, onaylanmış veya reddedilmiş teklif değiştirilemez. Değişiklik için yeni revizyon gerekir; tutarlar kayıtlı anlık görünümden gösterilir.'}
          </AppText>
        </View>
      ) : changed ? (
        <AppText variant="footnote" tone="warning">
          {changed} kalemin kaynak ölçüsü değişti. Teklif kendiliğinden değişmez; aşağıdan seçim yapın.
        </AppText>
      ) : null}

      <SectionTitle title="Kalemler" meta={items.length ? String(items.length) : undefined} />
      {items.length ? (
        <ListGroup>
          {items.map((it) => (
            <ItemRow key={it.id} it={it} editable={editable} />
          ))}
        </ListGroup>
      ) : (
        <AppText variant="subhead" tone="secondary">
          Henüz kalem yok. Elle kalem ekleyin veya ölçü editöründen “Teklife ekle” ile ölçüden kalem oluşturun.
        </AppText>
      )}
      {editable ? <Button variant="secondary" icon="plus" label="Kalem ekle" onPress={() => go('/quote/[id]/add')} /> : null}

      <SectionTitle title="Toplam" />
      <Card>
        <NavRow icon="percent" title="İskonto, KDV ve kapora" value={terms} onPress={editable ? () => go('/quote/[id]/pricing') : undefined} />
        <Separator />
        <View style={{ gap: space[2], padding: space[4] }}>
          <TotalRow label="Ara toplam" kurus={totals.subtotal} />
          {totals.discount > 0 ? <TotalRow label={quote.discount_type === 'pct' ? `İskonto (${formatPercent(quote.discount_value)})` : 'İskonto'} kurus={-totals.discount} /> : null}
          {totals.discount > 0 ? <TotalRow label="KDV matrahı" kurus={totals.taxBase} /> : null}
          {quote.vat_bp > 0 ? <TotalRow label={`KDV (${formatPercent(quote.vat_bp)})`} kurus={totals.vat} /> : <TotalRow label="KDV" text="Uygulanmadı" />}
          <View style={{ height: 1, backgroundColor: colors.divider, marginVertical: 2 }} />
          <TotalRow label="Genel toplam" kurus={totals.grandTotal} strong />
          {quote.deposit_bp > 0 ? <TotalRow label={`Talep edilen kapora (${formatPercent(quote.deposit_bp)})`} kurus={totals.depositRequested} /> : null}
          {quote.deposit_bp > 0 ? (
            <AppText variant="caption" tone="secondary">
              Kapora teklif koşuludur; tahsilat kaydı oluşturmaz.
            </AppText>
          ) : null}
        </View>
      </Card>

      {s === 'onaylandi' ? <ApprovedCollection jobId={quote.job_id} /> : null}

      <SectionTitle title="İç maliyet ve kâr" />
      <CostCard d={d} />

      <SectionTitle title="Müşteriye gösterilecek bilgiler" />
      <Card>
        <NavRow icon="calendar" title="Teklif tarihi ve geçerlilik" value={`${formatDateLong(quote.quote_day)}${quote.valid_until_day ? ` → ${formatDateLong(quote.valid_until_day)}` : ''}`} onPress={editable ? () => go('/quote/[id]/info') : undefined} />
        <Separator />
        <NavRow icon="message-square" title="Açıklama" value={quote.notes || 'Yok'} onPress={editable ? () => go('/quote/[id]/info') : undefined} />
        <Separator />
        <NavRow icon="credit-card" title="Ödeme koşulları" value={quote.terms || 'Yok'} onPress={editable ? () => go('/quote/[id]/info') : undefined} />
        <Separator />
        <NavRow icon="truck" title="Teslimat ve montaj" value={quote.delivery_terms || 'Yok'} onPress={editable ? () => go('/quote/[id]/info') : undefined} />
      </Card>
      {depositIssue ? (
        <AppText variant="footnote" tone="danger" accessibilityRole="alert">
          {depositConflictMessage(depositIssue)} {editable ? 'Ödeme koşullarını veya kapora oranını düzeltin.' : 'Düzeltmek için yeni revizyon oluşturun.'}
        </AppText>
      ) : null}

      {s !== 'revize_edildi' ? (
        <>
          <SectionTitle title="Teklif durumu" />
          <AppText variant="footnote" tone="secondary">
            PDF oluşturmak veya paylaşmak durumu değiştirmez. Müşteriye gönderdikten veya yanıt aldıktan sonra buradan işaretleyin.
          </AppText>
          <View style={{ gap: space[2] }}>
            {s === 'taslak' ? <Button variant="secondary" icon="send" label="Gönderildi olarak işaretle" onPress={act.markSent} disabled={act.pending || !items.length} /> : null}
            {s === 'taslak' || s === 'gonderildi' ? <Button variant="secondary" icon="check-circle" label="Müşteri onayladı" onPress={act.approve} disabled={act.pending || !items.length} /> : null}
            {s === 'gonderildi' ? <Button variant="secondary" icon="x-circle" label="Müşteri reddetti" onPress={act.reject} disabled={act.pending} /> : null}
            {s !== 'taslak' ? <Button variant="secondary" icon="copy" label="Yeni revizyon oluştur" onPress={act.revise} disabled={act.pending} /> : null}
          </View>
        </>
      ) : null}
    </FormLayout>
  );
}
