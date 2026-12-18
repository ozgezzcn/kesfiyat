/**
 * PDF paylaşımı: çift dokunuşta tek PDF, hata mesajı, paylaşım iptali (durum değişmez — repository testi ayrıca doğrular).
 */
import { act, renderHook } from '@testing-library/react-native';

import { toCustomerQuoteView } from '../../domain/quotes/quote';
import type { PdfPlatform } from './quotePdf';
import { useQuotePdf } from './useQuotePdf';

const view = toCustomerQuoteView({
  no: 'TKL-2026-0041',
  revision: 2,
  date: '2026-12-14',
  validUntil: null,
  customerName: 'Ayşe Kaya',
  items: [{ description: 'Kalem', qtyMilli: 1000, unit: 'adet', unitPrice: 100_000 }],
  discount: null,
  vatBp: 2000,
  depositBp: 0,
  terms: '',
});

test('çift dokunuş: ikinci çağrı yeni PDF üretmez', async () => {
  let release: () => void = () => undefined;
  const createPdf = jest.fn((_h: string, n: string) => new Promise<string>((res) => (release = () => res(n))));
  const platform: PdfPlatform = { createPdf, canShare: async () => true, share: async () => undefined };
  const { result } = await renderHook(() => useQuotePdf(platform));
  let first: unknown;
  let second: unknown;
  await act(async () => {
    const p = result.current.share(view);
    second = await result.current.share(view);
    await Promise.resolve();
    release();
    first = await p;
  });
  expect(second).toMatchObject({ ok: false, code: 'BUSY' });
  expect(createPdf).toHaveBeenCalledTimes(1);
  expect(first).toMatchObject({ ok: true, result: { fileName: 'Kesfiyat-TKL-2026-0041-Rev2.pdf' } });
  expect(result.current.pending).toBe(false);
});

test('PDF hatası anlaşılır mesaj; sonra yeniden denenebilir', async () => {
  const platform: PdfPlatform = { createPdf: jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue('file:///a.pdf'), canShare: async () => true, share: async () => undefined };
  const { result } = await renderHook(() => useQuotePdf(platform));
  let r: unknown;
  await act(async () => {
    r = await result.current.share(view);
  });
  expect(r).toMatchObject({ ok: false, code: 'PDF_FAILED', message: expect.stringMatching(/PDF oluşturulamadı/) });
  await act(async () => {
    r = await result.current.share(view);
  });
  expect(r).toMatchObject({ ok: true });
});

test('kullanıcı paylaşımı iptal ederse (ekran kapanır) hata yok, tekrar açılabilir', async () => {
  const share = jest.fn(async () => undefined);
  const { result } = await renderHook(() => useQuotePdf({ createPdf: async (_h, n) => n, canShare: async () => true, share }));
  await act(async () => {
    await result.current.share(view);
    await result.current.share(view);
  });
  expect(share).toHaveBeenCalledTimes(2);
});
