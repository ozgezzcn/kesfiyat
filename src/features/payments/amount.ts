import { parseMoney, type Kurus } from '../../domain/money/money';

export type AmountField = { ok: true; value: Kurus } | { ok: false; message: string };

/** Türkçe tutar girişi (merkezi parseMoney) → kullanıcı mesajı. 0 ve negatif kabul edilmez. */
export function parseAmountField(text: string): AmountField {
  const r = parseMoney(text);
  if (r.ok) return r.value > 0 ? r : { ok: false, message: 'Tutar sıfırdan büyük olmalı.' };
  switch (r.error) {
    case 'empty':
      return { ok: false, message: 'Tutarı girin.' };
    case 'negative':
      return { ok: false, message: 'Tutar negatif olamaz. Para iadesi için “İade” türünü seçin.' };
    case 'too-many-decimals':
      return { ok: false, message: 'Kuruş en fazla 2 hane olabilir (ör. 3.500,50).' };
    case 'too-large':
      return { ok: false, message: 'Tutar çok büyük.' };
    default:
      return { ok: false, message: 'Tutarı 12.500,00 biçiminde girin.' };
  }
}

/** Kuruş → giriş alanı metni ("63.320,40"). */
export function amountInputText(k: Kurus): string {
  const lira = Math.floor(k / 100);
  const kurus = String(k % 100).padStart(2, '0');
  return `${String(lira).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${kurus}`;
}
