/**
 * Müşteri kuralları: doğrulama ve telefon. Saf TypeScript.
 */
import { digitsOnly } from '../text/search';

export type CustomerType = 'bireysel' | 'kurumsal';

export interface CustomerDraft {
  name: string;
  type: CustomerType;
  phone: string;
  district: string;
  address: string;
  note: string;
}

export const EMPTY_CUSTOMER: CustomerDraft = { name: '', type: 'bireysel', phone: '', district: '', address: '', note: '' };

export type CustomerErrors = Partial<Record<keyof CustomerDraft, string>>;

/** Yalnızca ad zorunlu. Telefon serbest biçimde (uluslararası dahil) kabul edilir; harf içeremez. */
export function validateCustomer(d: CustomerDraft): { value: CustomerDraft; errors: CustomerErrors } {
  const value: CustomerDraft = {
    name: d.name.trim().replace(/\s+/g, ' '),
    type: d.type,
    phone: d.phone.trim().replace(/\s+/g, ' '),
    district: d.district.trim(),
    address: d.address.trim(),
    note: d.note.trim(),
  };
  const errors: CustomerErrors = {};
  if (!value.name) errors.name = 'Ad soyad veya firma adı gerekli.';
  if (value.phone && !/^\+?[\d\s()./-]+$/.test(value.phone)) errors.phone = 'Telefon yalnızca rakam, boşluk, +, (, ) ve - içerebilir.';
  else if (value.phone && digitsOnly(value.phone).length < 7) errors.phone = 'Telefon numarası çok kısa.';
  return { value, errors };
}

export function isDirty(a: CustomerDraft, b: CustomerDraft): boolean {
  return (Object.keys(a) as (keyof CustomerDraft)[]).some((k) => a[k] !== b[k]);
}

/**
 * Uluslararası (E.164, + olmadan) numara: wa.me ve tel: için.
 * TR: 0532… (11 hane) → 90532… · 532… (10 hane, 5 ile başlar) → 90532… · 90… (12 hane) olduğu gibi.
 * "+" ile girilmiş yabancı numara rakamlarıyla korunur. Anlamlandırılamıyorsa null.
 */
export function toInternational(phone: string): string | null {
  const raw = phone.trim();
  const d = digitsOnly(raw);
  if (!d) return null;
  if (raw.startsWith('+') || raw.startsWith('00')) {
    const n = raw.startsWith('00') ? d.slice(2) : d;
    return n.length >= 8 && n.length <= 15 ? n : null;
  }
  if (d.length === 11 && d.startsWith('0')) return `90${d.slice(1)}`;
  if (d.length === 10 && !d.startsWith('0')) return `90${d}`;
  if (d.length === 12 && d.startsWith('90')) return d;
  return null;
}

/** Gösterim: TR numaraları "0500 000 00 01"; diğerleri girildiği gibi. */
export function formatPhone(phone: string): string {
  const intl = toInternational(phone);
  if (intl && intl.startsWith('90') && intl.length === 12) {
    const n = intl.slice(2);
    return `0${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 8)} ${n.slice(8)}`;
  }
  return phone.trim();
}

/** Mükerrer telefon karşılaştırması için anahtar: TR numaraları aynı biçime indirgenir. */
export function phoneKey(phone: string): string {
  return toInternational(phone) ?? digitsOnly(phone);
}

export function telUrl(phone: string): string | null {
  const intl = toInternational(phone);
  if (intl) return `tel:+${intl}`;
  const d = digitsOnly(phone);
  return d.length >= 3 ? `tel:${d}` : null;
}

/** wa.me evrensel bağlantısı: WhatsApp yüklüyse uygulamayı, değilse web sayfasını açar. Mesaj metni eklenmez. */
export function whatsappUrl(phone: string): string | null {
  const intl = toInternational(phone);
  return intl ? `https://wa.me/${intl}` : null;
}

export function mapsUrl(address: string, platform: 'ios' | 'android' | 'other'): string | null {
  const a = address.trim();
  if (!a) return null;
  const q = encodeURIComponent(a);
  if (platform === 'ios') return `https://maps.apple.com/?q=${q}`;
  if (platform === 'android') return `geo:0,0?q=${q}`;
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}
