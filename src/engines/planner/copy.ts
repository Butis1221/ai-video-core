import type { Fact } from '../../core/domain/facts.js';
import type { Language, StylePresetName } from '../../core/domain/request.js';

/**
 * Copy kit: short marketing/editorial lines built ONLY from facts. Variants are qualitative
 * framing ("Gặp gỡ", "Điểm nổi bật") and never add specs, prices, discounts, reviews or claims.
 */
export interface CopyKit {
  join(items: string[]): string;
  hook(style: StylePresetName, name: string | undefined, seed: number, features?: string[]): { headline: string; subline?: string; voice: string; voiceShort: string };
  intro(name: string | undefined, features: string[], description?: string): { voice: string; voiceShort: string };
  featureTitle(style: StylePresetName, n: number): string;
  featureVoice(features: string[]): { voice: string; voiceShort: string };
  detailBadge: string;
  detailVoice(feature: string): string;
  priceVoice(price: string, style: StylePresetName): string;
  priceSub: string;
  defaultShopCta: string;
  ctaVoice(cta: string): string;
  appHook(name: string | undefined): { headline: string; voice: string };
  eduHook(name: string | undefined, seconds: number): { headline: string; badge: string; voice: string };
  summaryTitle: string;
  summaryVoice: string;
  stepBadge(i: number): string;
  outro(name: string | undefined): { headline: string; voice: string };
}

const cap = (s: string) => (s ? s[0]!.toLocaleUpperCase('vi-VN') + s.slice(1) : s);
// Lower-case the first letter of a Vietnamese phrase, but keep brand / Latin words ("Bluetooth", "USB").
const low = (s: string) => {
  const first = s.split(/\s+/)[0] ?? '';
  if (/^[A-Z]{2,}|^[A-Z][a-z]*[A-Z0-9]/.test(first) || /^[A-Z][a-z]+$/.test(first)) return s;
  return s[0]!.toLocaleLowerCase('vi-VN') + s.slice(1);
};
const pick = <T>(arr: T[], seed: number) => arr[Math.abs(seed) % arr.length]!;

export const VI: CopyKit = {
  join: (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} và ${items[items.length - 1]}`),
  hook(style, name, seed, features = []) {
    const n = name ?? 'sản phẩm mới';
    if (style === 'energetic') {
      const h = pick([`${n} có gì hot?`, `Khoan lướt! Xem ${n}`, `Đây là ${n}!`], seed);
      return { headline: h, voice: pick([`Khoan lướt đã! Cùng xem ${n} có gì nhé.`, `Bạn đã biết ${n} chưa?`, `Cùng xem ${n} có gì nhé!`], seed), voiceShort: `Cùng xem ${n}!` };
    }
    if (style === 'minimal') return { headline: n, voice: `Giới thiệu ${n}.`, voiceShort: `${n}.` };
    // Premium subline: facts only (no "new version" / quality claims).
    return { headline: n, subline: features.length ? features.slice(0, 2).join(' · ') : undefined, voice: `Giới thiệu ${n}.`, voiceShort: `${n}.` };
  },
  intro(name, features, description) {
    const n = name ?? 'Sản phẩm';
    if (description) return { voice: `${n}. ${cap(description.replace(/\.$/, ''))}.`, voiceShort: `${n}.` };
    if (features.length) return { voice: `${n}, với ${VI.join(features.slice(0, 3).map(low))}.`, voiceShort: `${n}.` };
    return { voice: `${n}.`, voiceShort: `${n}.` };
  },
  featureTitle: (style, n) => (style === 'energetic' ? (n >= 3 ? `${n} điểm cực đỉnh` : 'Điểm nổi bật') : style === 'minimal' ? 'Thông tin chính' : 'Điểm nổi bật'),
  featureVoice: (f) => ({ voice: `Nổi bật với ${VI.join(f.slice(0, 3).map(low))}.`, voiceShort: `${cap(VI.join(f.slice(0, 2).map(low)))}.` }),
  detailBadge: 'Chi tiết',
  detailVoice: (f) => `Nhìn gần hơn: ${low(f)}.`,
  priceVoice: (p, style) => (style === 'energetic' ? `Giá chỉ ${p}!` : `Giá ${p}.`),
  priceSub: 'Giá niêm yết',
  defaultShopCta: 'Xem ở giỏ hàng',
  ctaVoice: (c) => `${cap(c.replace(/[.!]$/, ''))} nhé!`,
  appHook: (n) => ({ headline: n ? `Gặp ${n}` : 'Ứng dụng mới', voice: n ? `Giới thiệu ứng dụng ${n}.` : 'Giới thiệu một ứng dụng mới.' }),
  eduHook: (n, s) => ({ headline: n ?? 'Bạn có biết?', badge: `Hiểu nhanh trong ${s} giây`, voice: n ? `${cap(n.replace(/[.?!]$/, ''))}, hiểu nhanh trong ${s} giây.` : 'Cùng tìm hiểu nhanh nhé.' }),
  summaryTitle: 'Tóm lại',
  summaryVoice: 'Tóm lại là vậy.',
  stepBadge: (i) => `Bước ${i}`,
  outro: (n) => ({ headline: n ?? 'Cảm ơn bạn đã xem', voice: 'Cảm ơn bạn đã xem.' }),
};

export const EN: CopyKit = {
  join: (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`),
  hook(style, name, seed, features) {
    const n = name ?? 'something new';
    if (style === 'energetic') return { headline: pick([`Meet ${n}!`, `Stop scrolling: ${n}`], seed), voice: `Stop scrolling! Here is ${n}.`, voiceShort: `Meet ${n}!` };
    if (style === 'minimal') return { headline: n, voice: `Introducing ${n}.`, voiceShort: `${n}.` };
    return { headline: n, subline: features?.length ? features.slice(0, 2).join(' · ') : undefined, voice: `Introducing ${n}.`, voiceShort: `${n}.` };
  },
  intro: (name, f, d) => (d ? { voice: `${name ?? 'It'}. ${d}`, voiceShort: `${name}.` } : { voice: `${name ?? 'It'} comes with ${EN.join(f.slice(0, 3))}.`, voiceShort: `${name}.` }),
  featureTitle: (style, n) => (style === 'energetic' && n >= 3 ? `${n} big wins` : 'Highlights'),
  featureVoice: (f) => ({ voice: `Highlights: ${EN.join(f.slice(0, 3))}.`, voiceShort: `${EN.join(f.slice(0, 2))}.` }),
  detailBadge: 'Detail',
  detailVoice: (f) => `A closer look: ${f}.`,
  priceVoice: (p) => `Price: ${p}.`,
  priceSub: 'Listed price',
  defaultShopCta: 'Tap the cart',
  ctaVoice: (c) => `${c}.`,
  appHook: (n) => ({ headline: n ? `Meet ${n}` : 'A new app', voice: n ? `Meet ${n}.` : 'Meet a new app.' }),
  eduHook: (n, s) => ({ headline: n ?? 'Did you know?', badge: `Explained in ${s} seconds`, voice: `${n ?? 'This'}, explained in ${s} seconds.` }),
  summaryTitle: 'In short',
  summaryVoice: 'That is it in short.',
  stepBadge: (i) => `Step ${i}`,
  outro: (n) => ({ headline: n ?? 'Thanks for watching', voice: 'Thanks for watching.' }),
};

export const copyKit = (lang: Language) => (lang === 'en-US' ? EN : VI);

export const factVal = (facts: Fact[], id: string) => facts.find((f) => f.id === id)?.value;
export const factsOf = (facts: Fact[], kind: Fact['kind']) => facts.filter((f) => f.kind === kind);

/** Words, as a proxy for Vietnamese syllables, used to budget narration time. */
export const wordCount = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length;
