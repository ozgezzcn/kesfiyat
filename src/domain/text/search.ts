/** Türkçe arama normalizasyonu: "Şirinevler Çağdaş" → "sirinevler cagdas", "İBRAHİM" = "ibrahim", "IŞIK" → "isik" */
export function normalizeTr(s: string): string {
  return s
    .replace(/I/g, 'ı')
    .replace(/İ/g, 'i')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].replace('i', 'İ').replace('ı', 'I').toUpperCase())
    .join('');
}

/** Aranabilir metin: Türkçe normalize, tek boşluk. Veritabanında saklanır (SQLite NOCASE/LIKE Türkçe harfleri bilmez). */
export function buildSearchText(...parts: (string | null | undefined)[]): string {
  return normalizeTr(parts.filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim();
}

/** Yalnızca rakamlar: "0500 (000) 00-01" → "05000000001" */
export function digitsOnly(s: string): string {
  return s.replace(/\D/g, '');
}

/** LIKE için güvenli "içerir" deseni; % _ \ kaçışlanır. Sorguda ESCAPE '\' kullanılmalı. */
export function likeContains(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Ad/başlık sadeleştirme: görünmez (sıfır genişlikli) karakterler atılır, baş/son boşluk kırpılır, iç boşluklar
 * tek boşluğa iner. Yalnızca görünmez karakterden oluşan ad boş sayılır (listede görünmeyen kayıt oluşmaz).
 */
export function cleanName(s: string): string {
  return s.replace(/[​-‍⁠﻿]/g, '').trim().replace(/\s+/g, ' ');
}
