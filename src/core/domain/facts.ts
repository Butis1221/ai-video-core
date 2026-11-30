import type { Information } from './request.js';

export type FactKind = 'name' | 'brand' | 'price' | 'originalPrice' | 'feature' | 'point' | 'description' | 'cta' | 'audience' | 'custom';

export interface Fact {
  /** Stable id used by storyboard `factRefs`, e.g. "price", "feature:1", "custom:warranty". */
  id: string;
  kind: FactKind;
  label: string;
  value: string;
}

/** Flatten `information` into addressable facts. Planners may only state facts via these ids. */
export function buildFacts(info: Information): Fact[] {
  const facts: Fact[] = [];
  const push = (id: string, kind: FactKind, label: string, value: unknown) => {
    if (value === undefined || value === null || value === '') return;
    facts.push({ id, kind, label, value: String(value).trim() });
  };
  push('name', 'name', 'name', info.name);
  push('brand', 'brand', 'brand', info.brand);
  push('price', 'price', 'price', info.price);
  push('originalPrice', 'originalPrice', 'original price', info.originalPrice);
  (info.features ?? []).forEach((f, i) => push(`feature:${i}`, 'feature', `feature ${i + 1}`, f));
  (info.points ?? []).forEach((f, i) => push(`point:${i}`, 'point', `point ${i + 1}`, f));
  push('description', 'description', 'description', info.description);
  push('cta', 'cta', 'call to action', info.callToAction);
  push('audience', 'audience', 'audience', info.audience);
  const known = new Set(['name', 'brand', 'price', 'originalPrice', 'features', 'points', 'description', 'callToAction', 'audience']);
  for (const [k, v] of Object.entries(info)) {
    if (known.has(k)) continue;
    if (Array.isArray(v)) v.forEach((x, i) => push(`custom:${k}:${i}`, 'custom', `${k} ${i + 1}`, x));
    else push(`custom:${k}`, 'custom', k, v);
  }
  return facts;
}

export const factById = (facts: Fact[], id: string) => facts.find((f) => f.id === id);

/** Numbers (prices, specs, percentages) appearing in a text, normalised to digits only. */
export function extractNumbers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\d[\d.,\s]*\d|\d/g)) {
    const digits = m[0].replace(/[^\d]/g, '');
    if (digits) out.push(digits.replace(/^0+(?=\d)/, ''));
  }
  return out;
}

/**
 * Fact guard: every number in generated text must come from a fact (prices, specs...) or from an
 * explicit allow-list (e.g. duration). Returns the offending numbers.
 */
export function unsupportedNumbers(text: string, facts: Fact[], allow: string[] = []): string[] {
  const known = new Set<string>(allow);
  for (const f of facts) for (const n of extractNumbers(f.value)) known.add(n);
  for (const f of facts) for (const n of extractNumbers(f.label)) known.add(n);
  return extractNumbers(text).filter((n) => !known.has(n));
}

/** Words that would introduce unsupported claims (discounts, reviews, experience) unless a fact contains them. */
const CLAIM_PATTERNS: { re: RegExp; what: string }[] = [
  { re: /(giảm\s*giá|giảm\s*\d|sale|khuyến\s*mãi|discount|% off|freeship|miễn\s*phí\s*vận\s*chuyển)/i, what: 'discount / promotion' },
  { re: /(đánh\s*giá\s*\d|\d\s*sao|review|testimonial|khách\s*hàng\s*nói|best[- ]?seller|bán\s*chạy\s*nhất|số\s*1|#1|top\s*1)/i, what: 'review / ranking claim' },
  { re: /(tôi\s*đã\s*dùng|mình\s*đã\s*dùng|đã\s*trải\s*nghiệm|i\s*(have\s*)?(used|tried))/i, what: 'personal experience claim' },
  { re: /(chính\s*hãng|bảo\s*hành|warranty|authentic|genuine)/i, what: 'authenticity / warranty claim' },
];

export function unsupportedClaims(text: string, facts: Fact[]): string[] {
  const corpus = facts.map((f) => f.value).join(' \n ');
  return CLAIM_PATTERNS.filter((p) => p.re.test(text) && !p.re.test(corpus)).map((p) => p.what);
}
