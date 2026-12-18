/**
 * Firma profili (teklif belgesinde görünür). Saf TypeScript.
 * Zorunlu alan yalnızca firma adı; diğerleri isteğe bağlı. Demo bilgisi otomatik yazılmaz.
 */
export interface CompanyProfile {
  name: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  taxOffice: string;
  taxNo: string;
  iban: string;
}

export const EMPTY_COMPANY: CompanyProfile = { name: '', ownerName: '', phone: '', email: '', address: '', taxOffice: '', taxNo: '', iban: '' };

export type CompanyErrors = Partial<Record<keyof CompanyProfile, string>>;

const LIMITS: Record<keyof CompanyProfile, number> = { name: 120, ownerName: 80, phone: 40, email: 120, address: 300, taxOffice: 80, taxNo: 20, iban: 40 };

/** "tr12 0006 ..." → "TR1200061234..." (boşluksuz, büyük harf) */
export function normalizeIban(v: string): string {
  return v.replace(/\s+/g, '').toUpperCase();
}

/** "TR120006..." → "TR12 0006 1234 ..." (4'lü gruplar) */
export function formatIban(v: string): string {
  return normalizeIban(v).replace(/(.{4})(?=.)/g, '$1 ');
}

/** TR IBAN: 26 karakter ve ISO 13616 mod-97 = 1. */
export function isValidTrIban(v: string): boolean {
  const s = normalizeIban(v);
  if (!/^TR\d{24}$/.test(s)) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const code = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of code) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

export function cleanCompany(p: CompanyProfile): CompanyProfile {
  const t = (s: string) => s.trim().replace(/[ \t]+/g, ' ');
  return {
    name: t(p.name),
    ownerName: t(p.ownerName),
    phone: t(p.phone),
    email: p.email.trim(),
    address: p.address.trim(),
    taxOffice: t(p.taxOffice),
    taxNo: p.taxNo.replace(/\s+/g, ''),
    iban: p.iban.trim() ? formatIban(p.iban) : '',
  };
}

export function validateCompany(p: CompanyProfile): CompanyErrors {
  const c = cleanCompany(p);
  const e: CompanyErrors = {};
  if (!c.name) e.name = 'Firma adını girin.';
  for (const k of Object.keys(LIMITS) as (keyof CompanyProfile)[]) {
    if (!e[k] && c[k].length > LIMITS[k]) e[k] = `En fazla ${LIMITS[k]} karakter.`;
  }
  if (!e.email && c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)) e.email = 'E-posta adresini kontrol edin.';
  if (!e.taxNo && c.taxNo && !/^\d{10,11}$/.test(c.taxNo)) e.taxNo = 'Vergi no 10, TC kimlik no 11 haneli olmalı.';
  if (!e.iban && c.iban && !isValidTrIban(c.iban)) e.iban = 'IBAN geçersiz (TR ile başlayan 26 karakter).';
  return e;
}
