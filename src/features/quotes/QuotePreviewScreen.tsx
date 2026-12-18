/**
 * Teklif önizleme. PDF ile aynı müşteri modelinden (documentModel / CustomerQuoteView) beslenir:
 * iç maliyet/kâr/not bu ekrana hiç gelmez. Belge, uygulamanın koyu temasından bağımsız olarak beyaz "kâğıt" görünür.
 * "PDF oluştur ve paylaş" sistem paylaşım ekranını açar; gönderim veya müşteri onayı DEĞİLDİR, durumu değiştirmez.
 */
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Alert, View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar, SectionTitle } from '../../components/ui/Header';
import { Icon } from '../../components/ui/Icon';
import { getQuoteDocument } from '../../database/repositories/quotes';
import { useDbQuery } from '../../database/useDbQuery';
import { formatMoney } from '../../domain/money/money';
import { AFTER_DEPOSIT_LABEL, depositConflict, depositConflictMessage, documentModel, itemQtyText, QUOTE_DISCLAIMER, quoteShareText, revisionLabel } from '../../domain/quotes/quoteDocument';
import type { CustomerQuoteView } from '../../domain/quotes/quote';
import { usePreferences } from '../../store/preferences';
import { fonts, radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { pdfPlatform } from './pdfPlatform';
import { useQuotePdf } from './useQuotePdf';

// Kâğıt renkleri: PDF ile aynı, temadan bağımsız (yazdırılabilir beyaz belge).
const P = { bg: '#FFFFFF', ink: '#111827', muted: '#4B5563', line: '#E5E7EB', accent: '#047857', soft: '#ECFDF5' };

function T({ children, size = 12, bold, color = P.ink, align, lines }: { children: ReactNode; size?: number; bold?: boolean; color?: string; align?: 'right' | 'left'; lines?: number }) {
  return (
    <AppText numberOfLines={lines} maxFontSizeMultiplier={1.3} style={{ color, fontSize: size, lineHeight: Math.round(size * 1.35), fontFamily: bold ? fonts.semibold : fonts.regular, textAlign: align, fontVariant: ['tabular-nums'] }}>
      {children}
    </AppText>
  );
}

function Money({ label, kurus, strong, text }: { label: string; kurus?: number; strong?: boolean; text?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space[3], paddingVertical: 3 }}>
      <View style={{ flexShrink: 1 }}>
        <T size={strong ? 14 : 12} bold={strong} color={strong ? P.accent : P.muted}>
          {label}
        </T>
      </View>
      <T size={strong ? 18 : 12} bold={strong}>
        {kurus != null ? formatMoney(kurus) : text}
      </T>
    </View>
  );
}

/** Müşteri belgesi görünümü (PDF düzeninin ekran karşılığı). */
export function QuoteDocumentView({ view }: { view: CustomerQuoteView }) {
  const m = documentModel(view);
  const c = view.company;
  const rev = revisionLabel(view);
  return (
    <View accessibilityLabel={`Fiyat teklifi ${view.no} önizlemesi`} style={{ backgroundColor: P.bg, borderRadius: radius.md, padding: space[4], gap: space[3], borderWidth: 1, borderColor: P.line }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space[3] }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T size={15} bold>
            {m.companyName || 'Firma adı girilmedi'}
          </T>
          {c?.address ? <T color={P.muted}>{c.address}</T> : null}
          {[c?.phone, c?.email].filter(Boolean).length ? <T color={P.muted}>{[c?.phone, c?.email].filter(Boolean).join(' · ')}</T> : null}
        </View>
        <View style={{ alignItems: 'flex-end', maxWidth: '50%' }}>
          <T size={10} bold color={P.accent}>
            FİYAT TEKLİFİ
          </T>
          <T size={15} bold align="right">
            {view.no}
          </T>
          {rev ? (
            <T size={11} color={P.accent}>
              Revizyon {view.revision}
            </T>
          ) : null}
        </View>
      </View>
      <View style={{ height: 1, backgroundColor: P.ink }} />
      <View style={{ gap: 2 }}>
        <T size={10} bold color={P.muted}>
          MÜŞTERİ
        </T>
        <T size={14} bold>
          {m.customerName}
        </T>
        {view.customer?.address ? <T color={P.muted}>{view.customer.address}</T> : null}
        {view.customer?.phone ? <T color={P.muted}>{view.customer.phone}</T> : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space[4], rowGap: 2 }}>
        <T color={P.muted}>Tarih: {m.dateText}</T>
        {m.validText ? <T color={P.muted}>Geçerlilik: {m.validText}</T> : null}
        {view.jobNo ? <T color={P.muted}>İş no: {view.jobNo}</T> : null}
      </View>
      {view.jobTitle ? (
        <T size={14} bold>
          {view.jobTitle} · {view.items.length} kalem
        </T>
      ) : null}
      <View>
        {view.items.map((it, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: space[2], paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: P.line }}>
            <T color={P.muted}>{String(i + 1).padStart(2, '0')}</T>
            <View style={{ flex: 1, gap: 1 }}>
              <T>{it.description}</T>
              <T size={11} color={P.muted}>
                {itemQtyText(it)} {it.unit} × {formatMoney(it.unitPrice)}
              </T>
            </View>
            <T bold>{formatMoney(it.lineTotal)}</T>
          </View>
        ))}
      </View>
      <View style={{ gap: 0 }}>
        <Money label="Ara toplam" kurus={view.subtotal} />
        {view.discount > 0 ? <Money label={m.discountLabel} kurus={-view.discount} /> : null}
        {view.discount > 0 ? <Money label="KDV matrahı" kurus={view.taxBase} /> : null}
        {m.vatApplied ? <Money label={m.vatLabel} kurus={view.vat} /> : <Money label="KDV" text="Uygulanmadı" />}
        <View style={{ marginTop: 4, paddingHorizontal: space[2], paddingVertical: space[1], borderRadius: radius.sm, backgroundColor: P.soft }}>
          <Money label="Genel toplam" kurus={view.grandTotal} strong />
        </View>
        <T size={10} color={P.muted} align="right">
          {m.vatApplied ? 'KDV dahil' : 'KDV uygulanmamıştır'} · Türk lirası
        </T>
        {m.depositLabel && m.remainingAfterDeposit != null ? (
          <>
            <Money label={m.depositLabel} kurus={view.depositRequested} />
            <Money label={AFTER_DEPOSIT_LABEL} kurus={m.remainingAfterDeposit} />
          </>
        ) : null}
      </View>
      {[
        ['Açıklamalar', view.notes],
        ['Teslimat ve montaj', view.deliveryTerms],
        ['Ödeme koşulları', [m.depositTerms, view.terms.trim()].filter(Boolean).join('\n')],
        ['IBAN', c?.iban],
      ]
        .filter(([, v]) => v?.trim())
        .map(([k, v]) => (
          <View key={k} style={{ gap: 2 }}>
            <T size={10} bold color={P.muted}>
              {k?.toLocaleUpperCase('tr-TR')}
            </T>
            <T>{v}</T>
          </View>
        ))}
      <T size={10} color={P.muted} align="left">
        {QUOTE_DISCLAIMER}
      </T>
    </View>
  );
}

export function QuotePreviewScreen({ quoteId }: { quoteId: string }) {
  const { colors } = useTheme();
  const showToast = usePreferences((s) => s.showToast);
  const { share, pending } = useQuotePdf(pdfPlatform);
  const q = useDbQuery((ctx) => getQuoteDocument(ctx, quoteId), `quote-doc:${quoteId}`);
  if (q.status !== 'ready' || !q.data) return <FormLayout nav={<NavBar title="Önizleme" />}>{q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="Teklif bulunamadı" />}</FormLayout>;
  const { view, status } = q.data;
  const noCompany = !view.company?.name.trim();
  const conflict = depositConflict(view.terms, view.depositBp);
  const editable = status === 'taslak';
  const doShare = async () => {
    const r = await share(view);
    if (!r.ok) {
      if (r.code !== 'BUSY') showToast({ text: r.message, tone: 'danger' });
      return;
    }
    if (status === 'taslak') showToast({ text: 'PDF hazırlandı. Müşteriye gönderdiyseniz teklifte “Gönderildi” olarak işaretleyin.' });
  };
  // Çelişkili kapora metni: paylaşmadan önce açık uyarı; metin sessizce değiştirilmez.
  const onShare = () => {
    if (!conflict) return void doShare();
    Alert.alert('Kapora oranı çelişiyor', `${depositConflictMessage(conflict)} Müşteri iki farklı oran görür.`, [
      { text: 'Vazgeç', style: 'cancel' },
      ...(editable ? [{ text: 'Düzelt', onPress: () => router.push({ pathname: '/quote/[id]/info', params: { id: quoteId } }) }] : []),
      { text: 'Yine de paylaş', style: 'destructive' as const, onPress: () => void doShare() },
    ]);
  };
  return (
    <FormLayout
      nav={<NavBar title="Önizleme" />}
      keyboard={false}
      footer={
        <View style={{ flex: 1 }}>
          <Button label="PDF oluştur ve paylaş" icon="share" size="lg" loading={pending} disabled={noCompany || !view.items.length} onPress={onShare} />
        </View>
      }
    >
      {noCompany ? (
        <View style={{ gap: space[2], padding: space[3], borderRadius: radius.md, backgroundColor: colors.warningSoft }}>
          <AppText variant="subhead" weight="semibold" style={{ color: colors.warningText }}>
            PDF için firma adı gerekli
          </AppText>
          <AppText variant="footnote" style={{ color: colors.warningText }}>
            Belgede firma adı ve iletişim bilgileriniz görünür. Firma profilini doldurun.
          </AppText>
          <Button variant="secondary" icon="briefcase" label="Firma profilini aç" onPress={() => router.push('/company')} />
        </View>
      ) : null}
      {conflict ? (
        <View accessibilityRole="alert" style={{ gap: space[2], padding: space[3], borderRadius: radius.md, backgroundColor: colors.warningSoft }}>
          <AppText variant="subhead" weight="semibold" style={{ color: colors.warningText }}>
            Kapora oranı çelişiyor
          </AppText>
          <AppText variant="footnote" style={{ color: colors.warningText }}>
            {depositConflictMessage(conflict)} Belgedeki otomatik kapora satırı doğru oranı gösterir; sizin yazdığınız metin değiştirilmez.
          </AppText>
          {editable ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
              <Button variant="secondary" icon="edit-2" label="Ödeme koşullarını düzenle" onPress={() => router.push({ pathname: '/quote/[id]/info', params: { id: quoteId } })} />
              <Button variant="ghost" label="Kapora oranını değiştir" onPress={() => router.push({ pathname: '/quote/[id]/pricing', params: { id: quoteId } })} />
            </View>
          ) : (
            <AppText variant="footnote" style={{ color: colors.warningText }}>
              Teklif kilitli; düzeltmek için teklif detayından yeni revizyon oluşturun.
            </AppText>
          )}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space[2], alignItems: 'flex-start' }}>
        <Icon name="eye" size={16} color={colors.text2} />
        <AppText variant="footnote" tone="secondary" style={{ flex: 1 }}>
          Müşterinin göreceği belge. İç maliyet, kâr ve iç notlar dahil değildir. Paylaşmak teklifi “gönderildi” yapmaz.
        </AppText>
      </View>
      <QuoteDocumentView view={view} />
      <SectionTitle title="Paylaşım metni" />
      <View style={{ padding: space[3], borderRadius: radius.md, backgroundColor: colors.surface }}>
        <AppText variant="subhead" selectable>
          {quoteShareText(view)}
        </AppText>
      </View>
      <AppText variant="caption" tone="secondary">
        Uygulama mesaj göndermez. Paylaşım ekranında WhatsApp, e-posta veya başka bir uygulamayı siz seçersiniz.
      </AppText>
    </FormLayout>
  );
}
