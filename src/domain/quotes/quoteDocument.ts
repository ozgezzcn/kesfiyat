/**
 * Müşteri teklif belgesi (A4, "Modern Minimal"). Saf TypeScript.
 * GİRDİ YALNIZCA CustomerQuoteView: iç maliyet, kâr, iç not, kimlik, source_json, dosya yolu yapısal olarak yok.
 * PDF, uygulama içi önizleme ve paylaşım metni bu modülden beslenir.
 * Güvenlik: tüm kullanıcı metinleri escape edilir; script, harici font/görsel/stil yok (yalnızca doğrulanmış gömülü logo).
 * Belge uygulamanın koyu temasından bağımsızdır: beyaz, yazdırılabilir.
 */
import { formatDateLong } from '../dates/dates';
import { formatMoney, formatPercent } from '../money/money';
import { formatQtyNumber } from './fromMeasurement';
import { safeLogo, type CustomerQuoteItem, type CustomerQuoteView } from './quote';

export const QUOTE_DISCLAIMER = 'Bu belge bir fiyat teklifidir. Fatura veya e-fatura yerine geçmez.';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };

/** HTML metin/öznitelik kaçışı. */
export function escapeHtml(v: unknown): string {
  return String(v ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);
}

/** Çok satırlı metin: kaçış + satır sonu. Kontrol karakterleri atılır. */
function escMultiline(v: string): string {
  return escapeHtml(v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()).replace(/\r?\n/g, '<br>');
}

/** Belge tablosunda miktar: tam sayı adet/hizmet "2", ölçü "4,20" / "0,699678". */
export function itemQtyText(it: Pick<CustomerQuoteItem, 'qtyMilli' | 'qtyMicro' | 'unit'>): string {
  const micro = it.qtyMicro ?? it.qtyMilli * 1000;
  if (micro % 1_000_000 === 0 && it.unit !== 'm' && it.unit !== 'm²') return String(micro / 1_000_000);
  return formatQtyNumber(micro);
}

export function revisionLabel(v: Pick<CustomerQuoteView, 'revision'>): string {
  return v.revision > 1 ? `Rev. ${v.revision}` : '';
}

export interface QuoteDocumentModel {
  view: CustomerQuoteView;
  companyName: string;
  customerName: string;
  dateText: string;
  validText: string | null;
  discountLabel: string;
  vatLabel: string;
  vatApplied: boolean;
  depositLabel: string | null;
  remainingAfterDeposit: number | null;
  /** Teklifin gerçek kapora oranından üretilen ödeme koşulu cümlesi (kapora yoksa veya eski anlık görüntüde null) */
  depositTerms: string | null;
}

/** "Kapora sonrası ödenecek": gerçekleşen tahsilat bakiyesi DEĞİL, teklif koşulu. */
export const AFTER_DEPOSIT_LABEL = 'Kapora sonrası ödenecek';

/**
 * Otomatik kapora cümlesi — tek kaynak: teklifin kapora oranı ve motorun hesapladığı tutar.
 * Yalnızca v2 görünümde (taslak ve şema v5+ kilitli anlık görüntü). Eski kilitli tekliflerin çıktısı geriye dönük değişmez.
 */
export function depositTermsText(v: CustomerQuoteView): string | null {
  if (v.v !== 2 || v.depositBp <= 0 || v.depositRequested <= 0) return null;
  return `Sipariş onayında ${formatPercent(v.depositBp)} kapora (${formatMoney(v.depositRequested)}) talep edilir. Kapora sonrası ödenecek tutar: ${formatMoney(v.grandTotal - v.depositRequested)}.`;
}

const PCT = String.raw`(\d{1,3}(?:[.,]\d{1,2})?)`;
const DEPOSIT_WORD = String.raw`(?:kapora|kaparo|ön\s*ödeme|peşinat|avans)`;
const MENTION = [
  new RegExp(String.raw`(?:%|yüzde)\s*${PCT}\s*(?:oranında\s+|tutarında\s+)?${DEPOSIT_WORD}`, 'gu'),
  new RegExp(String.raw`${DEPOSIT_WORD}\p{L}*\s*(?:oranı\s*)?(?::|olarak|=)?\s*(?:%|yüzde)\s*${PCT}`, 'gu'),
];

/**
 * Kullanıcının yazdığı ödeme koşullarında geçen kapora oranları (basis point). Basit kalıp: "%30 kapora", "kapora %30",
 * "yüzde 30 peşinat", "kapora oranı %25". Metin DEĞİŞTİRİLMEZ; yalnızca çelişki uyarısı için.
 */
export function mentionedDepositRates(text: string): number[] {
  const t = text.toLocaleLowerCase('tr-TR');
  const out = new Set<number>();
  for (const re of MENTION) {
    for (const m of t.matchAll(re)) {
      const n = Number(m[1].replace(',', '.'));
      if (Number.isFinite(n) && n >= 0 && n <= 100) out.add(Math.round(n * 100));
    }
  }
  return [...out];
}

export interface DepositConflict {
  /** Metinde yazan oran(lar) */
  written: number[];
  /** Teklifteki gerçek oran */
  actualBp: number;
}

/** Ödeme koşulları metni teklifin kapora oranıyla açıkça çelişiyorsa ayrıntı, yoksa null. */
export function depositConflict(terms: string, depositBp: number): DepositConflict | null {
  const written = mentionedDepositRates(terms);
  return written.some((bp) => bp !== depositBp) ? { written, actualBp: depositBp } : null;
}

/** Kullanıcıya gösterilecek kısa uyarı metni. */
export function depositConflictMessage(c: DepositConflict): string {
  const w = c.written.map((bp) => formatPercent(bp)).join(', ');
  return c.actualBp > 0
    ? `Ödeme koşullarında ${w} kapora yazıyor; teklifte talep edilen kapora ${formatPercent(c.actualBp)}.`
    : `Ödeme koşullarında ${w} kapora yazıyor; bu teklifte kapora istenmiyor.`;
}

/** Önizleme ve PDF ortak modeli: etiketler tek yerde üretilir. */
export function documentModel(v: CustomerQuoteView): QuoteDocumentModel {
  return {
    view: v,
    companyName: v.company?.name?.trim() ?? '',
    customerName: v.customer?.name?.trim() || v.customerName,
    dateText: formatDateLong(v.date),
    validText: v.validUntil ? formatDateLong(v.validUntil) : null,
    discountLabel: v.discountType === 'pct' && v.discountBp ? `İskonto (${formatPercent(v.discountBp)})` : 'İskonto',
    vatLabel: v.vatBp > 0 ? `KDV (${formatPercent(v.vatBp)})` : 'KDV',
    vatApplied: v.vatBp > 0,
    depositLabel: v.depositBp > 0 && v.depositRequested > 0 ? `Talep edilen kapora (${formatPercent(v.depositBp)})` : null,
    remainingAfterDeposit: v.depositBp > 0 && v.depositRequested > 0 ? v.grandTotal - v.depositRequested : null,
    depositTerms: depositTermsText(v),
  };
}

/** Kesfiyat-TKL-2026-0041-Rev2.pdf — yalnızca ASCII harf, rakam ve tire. Belgenin kendisinde Keşfiyat imzası yoktur. */
export function quotePdfFileName(v: Pick<CustomerQuoteView, 'no' | 'revision'>): string {
  const tr: Record<string, string> = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U' };
  const clean = (s: string) =>
    s
      .replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => tr[c])
      .replace(/[^A-Za-z0-9-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60);
  const no = clean(v.no) || 'Teklif';
  const rev = Number.isSafeInteger(v.revision) && v.revision > 0 ? v.revision : 1;
  return `Kesfiyat-${no}-Rev${rev}.pdf`;
}

/** Paylaşım metni (kullanıcı kendisi gönderir; uygulama otomatik mesaj göndermez). */
export function quoteShareText(v: CustomerQuoteView): string {
  const m = documentModel(v);
  const rev = revisionLabel(v);
  const lines = [
    m.customerName ? `Merhaba ${m.customerName},` : 'Merhaba,',
    `${m.companyName ? `${m.companyName} olarak hazırladığımız ` : ''}${v.no}${rev ? ` (${rev})` : ''} numaralı fiyat teklifi ektedir.`,
    `Genel toplam: ${formatMoney(v.grandTotal)}${m.vatApplied ? ' (KDV dahil)' : ''}`,
  ];
  if (m.depositLabel) lines.push(`${m.depositLabel}: ${formatMoney(v.depositRequested)}`);
  if (m.validText) lines.push(`Geçerlilik: ${m.validText}`);
  return lines.join('\n');
}

/** CSS içerik dizesi için: yalnızca güvenli karakterler (tırnak, ters bölü ve < > çıkarılır; & ve ’ korunur). */
const cssText = (s: string) => s.replace(/[^\p{L}\p{N} .,·%()/&’+-]/gu, '');
const MB = 'font-family: -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;';

const CSS = `
@page { size: A4; margin: 16mm 15mm 18mm 15mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; background: #ffffff; color-scheme: light; }
body { margin: 0; background: #ffffff; color: #111827; font-family: -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; font-size: 9pt; line-height: 1.45; }
.num { font-variant-numeric: tabular-nums lining-nums; white-space: nowrap; text-align: right; }
.label { font-size: 7pt; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #6b7280; margin: 0 0 1.5mm; }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8mm; padding-bottom: 5mm; }
.brand { display: flex; gap: 4mm; align-items: center; min-width: 0; }
.brand img { width: 16mm; height: 16mm; object-fit: contain; border-radius: 2mm; flex: none; }
.brand-name { font-weight: 800; font-size: 13pt; line-height: 1.2; overflow-wrap: anywhere; }
.brand-sub { color: #4b5563; font-size: 8pt; overflow-wrap: anywhere; }
.doc-title { text-align: right; flex: none; max-width: 70mm; }
.doc-title .kind { font-weight: 700; font-size: 8pt; letter-spacing: .18em; text-transform: uppercase; color: #047857; }
.doc-title .no { font-weight: 800; font-size: 18pt; line-height: 1.15; margin-top: 1mm; overflow-wrap: anywhere; }
.rev { display: inline-block; margin-top: 2mm; padding: .6mm 2.4mm; border: .3mm solid #a7f3d0; background: #ecfdf5; color: #047857; border-radius: 10mm; font-weight: 600; font-size: 7.5pt; }
.info { display: grid; grid-template-columns: 1.4fr 1fr 1fr; gap: 7mm; padding: 4.5mm 0 5mm; border-top: .3mm solid #111827; }
.info > div { min-width: 0; }
.info .cust { font-weight: 700; font-size: 11pt; line-height: 1.3; overflow-wrap: anywhere; }
.info .s { color: #4b5563; font-size: 8.2pt; overflow-wrap: anywhere; }
.info .v { font-weight: 600; overflow-wrap: anywhere; }
.dl { display: grid; grid-template-columns: auto 1fr; gap: .8mm 3mm; margin: 0; }
.dl dt { color: #4b5563; } .dl dd { margin: 0; text-align: right; font-weight: 600; }
.subject { margin: 0 0 3mm; font-weight: 700; font-size: 11pt; overflow-wrap: anywhere; }
.subject span { color: #6b7280; font-weight: 500; font-size: 8.5pt; margin-left: 2mm; white-space: nowrap; }
table.items { width: 100%; border-collapse: collapse; table-layout: fixed; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th { font-size: 7pt; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #4b5563; text-align: left; padding: 2.2mm 1.6mm; border-bottom: .3mm solid #d1d5db; }
td { padding: 2mm 1.6mm; border-bottom: .2mm solid #e5e7eb; vertical-align: top; }
th.r { text-align: right; }
td.idx { color: #6b7280; font-variant-numeric: tabular-nums; }
td.desc { overflow-wrap: anywhere; word-break: break-word; }
td.unit { color: #4b5563; overflow-wrap: anywhere; }
td.tot { font-weight: 600; }
col.c-idx { width: 9mm; } col.c-qty { width: 19mm; } col.c-unit { width: 14mm; } col.c-up { width: 29mm; } col.c-tot { width: 31mm; }
.totals-wrap { break-inside: avoid; page-break-inside: avoid; display: flex; flex-wrap: wrap; justify-content: flex-end; margin-top: 4mm; }
.totals { width: 92mm; }
.totals .row { display: flex; justify-content: space-between; gap: 4mm; padding: 1.5mm 2mm; }
.totals .row.sep { border-top: .2mm solid #e5e7eb; margin-top: 1mm; padding-top: 2.2mm; }
.totals .grand { margin-top: 2mm; padding: 3.2mm 3mm; background: #ecfdf5; border-radius: 2mm; display: flex; justify-content: space-between; align-items: baseline; gap: 4mm; flex-wrap: wrap; }
.totals .grand .l { font-weight: 700; color: #047857; }
.totals .grand .num { font-size: 15pt; font-weight: 800; color: #111827; }
.totals .note { text-align: right; color: #6b7280; font-size: 7.5pt; padding: 1.2mm 2mm 0; }
.totals .dep { margin-top: 2mm; border: .2mm solid #e5e7eb; border-radius: 2mm; padding: .5mm 0; }
.closing { break-inside: avoid; page-break-inside: avoid; }
.totals-wrap > .disclaimer { flex-basis: 100%; }
.auto { margin-bottom: 1.5mm; }
.lower { display: grid; grid-template-columns: 1fr 1fr; gap: 9mm; margin-top: 5mm; }
.lower > div { break-inside: avoid; page-break-inside: avoid; min-width: 0; }
.block { margin-bottom: 4mm; break-inside: avoid; page-break-inside: avoid; }
.block p { margin: 0; overflow-wrap: anywhere; }
.bank { margin-top: 2mm; padding: 3mm; border: .2mm dashed #d1d5db; border-radius: 2mm; font-size: 8pt; overflow-wrap: anywhere; }
.bank .iban { font-variant-numeric: tabular-nums; font-weight: 600; letter-spacing: .02em; }
.disclaimer { margin-top: 4mm; padding-top: 2.5mm; border-top: .2mm solid #e5e7eb; font-size: 7.5pt; color: #4b5563; text-align: center; break-inside: avoid; page-break-inside: avoid; }
`;

function row(label: string, value: string, cls = ''): string {
  return `<div class="row${cls ? ` ${cls}` : ''}"><span>${escapeHtml(label)}</span><span class="num">${escapeHtml(value)}</span></div>`;
}

function textBlock(label: string, text: string | undefined): string {
  const t = (text ?? '').trim();
  return t ? `<div class="block"><p class="label">${escapeHtml(label)}</p><p>${escMultiline(t)}</p></div>` : '';
}

/** Tam HTML belgesi (expo-print / Chromium PDF). */
export function renderQuoteHtml(v: CustomerQuoteView): string {
  const m = documentModel(v);
  const c = v.company;
  const cust = v.customer;
  const logo = safeLogo(c?.logo);
  const rev = revisionLabel(v);
  const contact = [c?.phone, c?.email].map((x) => (x ?? '').trim()).filter(Boolean).join(' · ');
  const tax = [c?.taxOffice, c?.taxNo].map((x) => (x ?? '').trim()).filter(Boolean).join(' · ');
  // Altbilgi: belge kimliği + sayfa numarası. Hukuki uyarı gövdede BİR kez (iOS WebKit @page kenar kutularını çizmez).
  const footer = cssText(`Fiyat teklifi · ${v.no}${rev ? ` · ${rev}` : ''}`);
  // 2. ve sonraki sayfalarda devam başlığı (destekleyen motorlarda: Chromium/Android WebView).
  const runHead = cssText([m.companyName, `${v.no}${rev ? ` · ${rev}` : ''}`].filter(Boolean).join(' · '));
  const items = v.items
    .map(
      (it, i) =>
        `<tr><td class="idx">${String(i + 1).padStart(2, '0')}</td><td class="desc">${escapeHtml(it.description)}</td><td class="num">${escapeHtml(itemQtyText(it))}</td><td class="unit">${escapeHtml(it.unit)}</td><td class="num">${escapeHtml(formatMoney(it.unitPrice))}</td><td class="num tot">${escapeHtml(formatMoney(it.lineTotal))}</td></tr>`,
    )
    .join('');
  const totals = [
    row('Ara toplam', formatMoney(v.subtotal)),
    v.discount > 0 ? row(m.discountLabel, formatMoney(-v.discount)) : '',
    v.discount > 0 ? row('KDV matrahı', formatMoney(v.taxBase), 'sep') : '',
    m.vatApplied ? row(m.vatLabel, formatMoney(v.vat)) : row('KDV', 'Uygulanmadı'),
  ].join('');
  const deposit =
    m.depositLabel && m.remainingAfterDeposit != null
      ? `<div class="dep">${row(m.depositLabel, formatMoney(v.depositRequested))}${row(AFTER_DEPOSIT_LABEL, formatMoney(m.remainingAfterDeposit))}</div>`
      : '';
  const prepared = [
    c?.ownerName?.trim() ? `<div class="v">${escapeHtml(c.ownerName)}</div>` : '',
    c?.phone?.trim() ? `<div class="s">${escapeHtml(c.phone)}</div>` : '',
    c?.email?.trim() ? `<div class="s">${escapeHtml(c.email)}</div>` : '',
  ].join('');
  const bank = c?.iban?.trim() ? `<div class="bank">Havale/EFT${c.name.trim() ? ` · ${escapeHtml(c.name)}` : ''}<br><span class="iban">${escapeHtml(c.iban)}</span></div>` : '';
  const left = [textBlock('Açıklamalar', v.notes), textBlock('Teslimat ve montaj', v.deliveryTerms), m.validText ? textBlock('Geçerlilik', `Bu teklif ${m.validText} tarihine kadar geçerlidir.`) : ''].join('');
  const auto = m.depositTerms ? `<p class="auto">${escapeHtml(m.depositTerms)}</p>` : '';
  const right = auto || v.terms.trim() || bank ? `<div class="block"><p class="label">Ödeme koşulları</p>${auto}${v.terms.trim() ? `<p>${escMultiline(v.terms)}</p>` : ''}${bank}</div>` : '';
  const disclaimer = `<p class="disclaimer">${escapeHtml(QUOTE_DISCLAIMER)}</p>`;
  // Son içerik bloğu ile uyarı birlikte: uyarı tek başına yeni sayfaya düşmez.
  const closing = left || right ? `<div class="closing"><section class="lower"><div>${left}</div><div>${right}</div></section>${disclaimer}</div>` : '';

  return `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escapeHtml(`Fiyat Teklifi ${v.no}${rev ? ` ${rev}` : ''}`)}</title>
<style>${CSS}
@page { @bottom-left { content: "${footer}"; ${MB} font-size: 7pt; color: #6b7280; } @bottom-right { content: "Sayfa " counter(page) " / " counter(pages); ${MB} font-size: 7pt; color: #6b7280; }
  @top-left { content: "${runHead}"; ${MB} font-size: 7.5pt; font-weight: 600; color: #374151; vertical-align: bottom; padding-bottom: 3mm; }
  @top-right { content: "devam"; ${MB} font-size: 7pt; color: #6b7280; vertical-align: bottom; padding-bottom: 3mm; } }
@page :first { @top-left { content: none; } @top-right { content: none; } }
</style></head>
<body>
<header class="head">
  <div class="brand">
    ${logo ? `<img src="${escapeHtml(logo)}" alt="">` : ''}
    <div>
      <div class="brand-name">${escapeHtml(m.companyName || 'Fiyat Teklifi')}</div>
      ${c?.address?.trim() ? `<div class="brand-sub">${escMultiline(c.address)}</div>` : ''}
      ${contact ? `<div class="brand-sub">${escapeHtml(contact)}</div>` : ''}
      ${tax ? `<div class="brand-sub">${escapeHtml(tax)}</div>` : ''}
    </div>
  </div>
  <div class="doc-title">
    <div class="kind">Fiyat Teklifi</div>
    <div class="no">${escapeHtml(v.no)}</div>
    ${rev ? `<span class="rev">Revizyon ${v.revision}</span>` : ''}
  </div>
</header>
<section class="info">
  <div>
    <p class="label">Müşteri</p>
    <div class="cust">${escapeHtml(m.customerName)}</div>
    ${cust?.address?.trim() ? `<div class="s">${escMultiline(cust.address)}</div>` : ''}
    ${cust?.phone?.trim() ? `<div class="s">${escapeHtml(cust.phone)}</div>` : ''}
  </div>
  <div>
    <p class="label">Teklif</p>
    <dl class="dl">
      <dt>Tarih</dt><dd>${escapeHtml(m.dateText)}</dd>
      ${m.validText ? `<dt>Geçerlilik</dt><dd>${escapeHtml(m.validText)}</dd>` : ''}
      <dt>Revizyon</dt><dd>${v.revision}</dd>
      ${v.jobNo ? `<dt>İş no</dt><dd>${escapeHtml(v.jobNo)}</dd>` : ''}
    </dl>
  </div>
  <div>
    ${prepared ? `<p class="label">Hazırlayan</p>${prepared}` : ''}
  </div>
</section>
${v.jobTitle ? `<h2 class="subject">${escapeHtml(v.jobTitle)}<span>${v.items.length} kalem</span></h2>` : ''}
<table class="items">
  <colgroup><col class="c-idx"><col><col class="c-qty"><col class="c-unit"><col class="c-up"><col class="c-tot"></colgroup>
  <thead><tr><th>Sıra</th><th>Açıklama</th><th class="r">Miktar</th><th>Birim</th><th class="r">Birim fiyat</th><th class="r">Tutar</th></tr></thead>
  <tbody>${items}</tbody>
</table>
<div class="totals-wrap"><div class="totals">
  ${totals}
  <div class="grand"><span class="l">Genel toplam</span><span class="num">${escapeHtml(formatMoney(v.grandTotal))}</span></div>
  <div class="note">${m.vatApplied ? 'KDV dahil' : 'KDV uygulanmamıştır'} · Türk lirası</div>
  ${deposit}
</div>${closing ? '' : disclaimer}</div>
${closing}
</body></html>`;
}
