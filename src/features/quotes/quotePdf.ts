/**
 * Teklif PDF'i: oluştur → (kullanıcı) paylaş. Akış platformdan bağımsızdır; yerel işler pdfPlatform bağdaştırıcısındadır.
 * - Girdi yalnızca müşteri görünümü (CustomerQuoteView); iç maliyet/kâr/not bu modüle hiç gelmez.
 * - PDF oluşturmak veya paylaşım ekranını açmak teklifin durumunu DEĞİŞTİRMEZ (gönderildi/onay ayrı, bilinçli eylem).
 *   Kullanıcı paylaşımı iptal ederse hiçbir kayıt değişmez.
 * - Tamamen çevrimdışı: HTML gömülüdür, harici kaynak yüklenmez.
 */
import { quotePdfFileName, quoteShareText, renderQuoteHtml } from '../../domain/quotes/quoteDocument';
import type { CustomerQuoteView } from '../../domain/quotes/quote';

export interface PdfPlatform {
  /** HTML → PDF dosyası; verilen ada taşınmış dosyanın URI'si */
  createPdf(html: string, fileName: string): Promise<string>;
  canShare(): Promise<boolean>;
  /** Sistem paylaşım ekranı. Kullanıcı kapatınca da çözülür (gönderim bilgisi vermez). */
  share(uri: string, dialogTitle: string): Promise<void>;
}

export class PdfError extends Error {
  constructor(
    readonly code: 'PDF_FAILED' | 'SHARE_UNAVAILABLE' | 'SHARE_FAILED' | 'UNSUPPORTED',
    message: string,
  ) {
    super(message);
  }
}

export interface PdfResult {
  uri: string;
  fileName: string;
}

export async function createQuotePdf(view: CustomerQuoteView, p: PdfPlatform): Promise<PdfResult> {
  const fileName = quotePdfFileName(view);
  let uri: string;
  try {
    uri = await p.createPdf(renderQuoteHtml(view), fileName);
  } catch (e) {
    if (e instanceof PdfError) throw e;
    throw new PdfError('PDF_FAILED', 'PDF oluşturulamadı. Cihazda yeterli alan olduğundan emin olup tekrar deneyin.');
  }
  return { uri, fileName };
}

/** PDF oluşturur ve sistem paylaşım ekranını açar. Dönüş: paylaşım ekranı açıldı (gönderildiği anlamına gelmez). */
export async function createAndShareQuotePdf(view: CustomerQuoteView, p: PdfPlatform): Promise<PdfResult> {
  if (!(await p.canShare())) throw new PdfError('SHARE_UNAVAILABLE', 'Bu cihazda dosya paylaşımı kullanılamıyor.');
  const r = await createQuotePdf(view, p);
  try {
    await p.share(r.uri, quoteShareText(view).split('\n')[1] ?? r.fileName);
  } catch {
    throw new PdfError('SHARE_FAILED', 'Paylaşım ekranı açılamadı. PDF oluşturuldu; tekrar deneyin.');
  }
  return r;
}
