/**
 * Vietnamese text normalisation for TTS. Captions keep the written form; only the spoken copy is
 * rewritten. Rules never change a value: "399.000 VND" -> "ba trăm chín mươi chín nghìn đồng".
 */

const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

function readTriple(n: number, full: boolean): string {
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const out: string[] = [];
  if (h > 0 || full) out.push(`${DIGITS[h]} trăm`);
  if (t === 0) {
    if (u > 0 && (h > 0 || full)) out.push(`linh ${DIGITS[u]}`);
    else if (u > 0) out.push(DIGITS[u]!);
  } else if (t === 1) {
    out.push('mười');
    if (u === 5) out.push('lăm');
    else if (u > 0) out.push(DIGITS[u]!);
  } else {
    out.push(`${DIGITS[t]} mươi`);
    if (u === 1) out.push('mốt');
    else if (u === 4) out.push('tư');
    else if (u === 5) out.push('lăm');
    else if (u > 0) out.push(DIGITS[u]!);
  }
  return out.join(' ');
}

/** Integer to Vietnamese words (supports up to the trillions; larger numbers are read digit by digit). */
export function numberToWordsVi(input: number | string): string {
  const s = String(input).replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(s)) return String(input);
  if (s.length > 15) return s.split('').map((d) => DIGITS[Number(d)]).join(' ');
  let n = BigInt(s);
  if (n === 0n) return 'không';
  const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ'];
  const groups: number[] = [];
  while (n > 0n) {
    groups.push(Number(n % 1000n));
    n /= 1000n;
  }
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]!;
    if (g === 0) continue;
    const full = i < groups.length - 1; // inner groups read "không trăm"
    parts.push(`${readTriple(g, full)}${units[i] ? ' ' + units[i] : ''}`);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function readDecimal(intPart: string, frac: string) {
  const f = frac.length <= 2 && !frac.startsWith('0') ? numberToWordsVi(frac) : frac.split('').map((d) => DIGITS[Number(d)]).join(' ');
  return `${numberToWordsVi(intPart)} phẩy ${f}`;
}

/** Parse a Vietnamese/English formatted number: "399.000", "1,5", "1.250.000", "19.99". */
export function parseLocaleNumber(raw: string): { int: string; frac?: string } {
  const s = raw.trim();
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return { int: s.replace(/\./g, '') }; // 399.000
  if (/^\d{1,3}(,\d{3})+$/.test(s)) return { int: s.replace(/,/g, '') }; // 399,000 (en)
  if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s)) {
    const [i, f] = s.split(',');
    return { int: i!.replace(/\./g, ''), frac: f };
  }
  if (/^\d+,\d+$/.test(s)) {
    const [i, f] = s.split(',');
    return { int: i!, frac: f };
  }
  if (/^\d+\.\d{1,2}$/.test(s)) {
    const [i, f] = s.split('.');
    return { int: i!, frac: f };
  }
  return { int: s.replace(/[.,]/g, '') };
}

export function readNumber(raw: string) {
  const p = parseLocaleNumber(raw);
  return p.frac ? readDecimal(p.int, p.frac) : numberToWordsVi(p.int);
}

const LETTERS: Record<string, string> = {
  a: 'a', b: 'bê', c: 'xê', d: 'đê', e: 'e', f: 'ép', g: 'giê', h: 'hát', i: 'i', j: 'giây', k: 'ca', l: 'lờ', m: 'mờ', n: 'nờ', o: 'o', p: 'pê', q: 'quy', r: 'rờ', s: 'ét', t: 'tê', u: 'u', v: 'vê', w: 'vê kép', x: 'ích', y: 'i', z: 'dét',
};

/**
 * Pronunciation lexicon for words a Vietnamese voice would otherwise mangle. Keys are matched
 * case-insensitively on word boundaries. Extend per project with `extraLexicon`.
 */
export const DEFAULT_LEXICON: Record<string, string> = {
  bluetooth: 'bờ lu tút',
  wifi: 'oai phai',
  'wi-fi': 'oai phai',
  wireless: 'oai lét',
  headphone: 'hét phôn',
  headphones: 'hét phôn',
  airpods: 'e pót',
  iphone: 'ai phôn',
  android: 'an đroi',
  app: 'áp',
  apps: 'áp',
  online: 'on lai',
  offline: 'óp lai',
  livestream: 'lai strim',
  tiktok: 'tích tóc',
  shopee: 'sốp pi',
  lazada: 'la da đa',
  shop: 'sốp',
  sale: 'seo',
  voucher: 'vau chơ',
  freeship: 'phri síp',
  combo: 'com bô',
  smartphone: 'xmát phôn',
  laptop: 'láp tóp',
  pin: 'pin',
  usb: 'iu ét bi',
  'type-c': 'tai xi',
  ai: 'ây ai',
  ok: 'ô kê',
  video: 'vi đê ô',
  email: 'i meo',
  website: 'oép sai',
  link: 'linh',
  check: 'chéc',
  review: 'ri viu',
  feedback: 'phít bách',
  style: 'xtai',
  premium: 'pri mi ầm',
  design: 'đi zai',
  noise: 'noi',
  cancelling: 'can xơ linh',
  anc: 'ây en xi',
  pro: 'pờ rô',
  max: 'mác',
  mini: 'mi ni',
  plus: 'plắt',
  note: 'nốt',
  notes: 'nốt',
};

const UNITS: [RegExp, string][] = [
  [/^mah$/i, 'mi li am pe giờ'],
  [/^km\/h$/i, 'ki lô mét trên giờ'],
  [/^km$/i, 'ki lô mét'],
  [/^kg$/i, 'ki lô gam'],
  [/^g$/i, 'gam'],
  [/^mg$/i, 'mi li gam'],
  [/^ml$/i, 'mi li lít'],
  [/^l$/i, 'lít'],
  [/^cm$/i, 'xăng ti mét'],
  [/^mm$/i, 'mi li mét'],
  [/^m$/i, 'mét'],
  [/^h$/i, 'giờ'],
  [/^min$/i, 'phút'],
  [/^s$/i, 'giây'],
  [/^w$/i, 'oát'],
  [/^kw$/i, 'ki lô oát'],
  [/^v$/i, 'vôn'],
  [/^hz$/i, 'héc'],
  [/^khz$/i, 'ki lô héc'],
  [/^db$/i, 'đê xi ben'],
  [/^gb$/i, 'ghi ga bai'],
  [/^tb$/i, 'tê ra bai'],
  [/^mb$/i, 'mê ga bai'],
  [/^inch$/i, 'inh'],
  [/^°c$/i, 'độ xê'],
];

const CURRENCY = /(\d[\d.,]*)\s*(k|nghìn|ngàn|tr|triệu|tỷ)?\s*(vnđ|vnd|đồng|đ|₫|usd|\$|đô)?(?![\p{L}\d])/giu;

function spellCode(word: string) {
  // Model codes like A01, X5, WH-1000XM4: letters by name, digit runs read as digits.
  return word
    .split(/(\d+|[A-Za-z])/)
    .filter((t) => t && t !== '-')
    .map((t) => (/^\d+$/.test(t) ? (t.length <= 2 && !t.startsWith('0') ? numberToWordsVi(t) : t.split('').map((d) => DIGITS[Number(d)]).join(' ')) : LETTERS[t.toLowerCase()] ?? t))
    .join(' ');
}

export interface NormalizeOptions {
  extraLexicon?: Record<string, string>;
}

export function normalizeVi(text: string, opts: NormalizeOptions = {}): string {
  const lex = { ...DEFAULT_LEXICON, ...Object.fromEntries(Object.entries(opts.extraLexicon ?? {}).map(([k, v]) => [k.toLowerCase(), v])) };
  let s = ` ${text} `;
  // Symbols and punctuation that should become pauses or words.
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ');
  s = s.replace(/TP\.\s?HCM|TPHCM/g, 'thành phố Hồ Chí Minh').replace(/TP\.\s?/g, 'thành phố ');
  s = s.replace(/\bvd\b/gi, 'ví dụ').replace(/\bsp\b/gi, 'sản phẩm');
  s = s.replace(/[·•|]/g, ', ').replace(/\s[—–-]\s/g, ', ').replace(/[“”"«»]/g, '').replace(/&/g, ' và ');
  // Prices / currency amounts.
  s = s.replace(CURRENCY, (m, num: string, mult: string | undefined, cur: string | undefined) => {
    if (!mult && !cur) return m;
    const { int, frac } = parseLocaleNumber(num.replace(/[.,]$/, ''));
    let words = frac ? readDecimal(int, frac) : numberToWordsVi(int);
    const ml = mult?.toLowerCase();
    if (ml === 'k' || ml === 'nghìn' || ml === 'ngàn') words += ' nghìn';
    else if (ml === 'tr' || ml === 'triệu') words += ' triệu';
    else if (ml === 'tỷ') words += ' tỷ';
    const c = cur?.toLowerCase();
    const unit = !c ? '' : c === 'usd' || c === '$' || c === 'đô' ? ' đô la' : ' đồng';
    const trailing = /[.,]$/.test(num) ? num.slice(-1) : '';
    return ` ${words}${unit}${trailing} `;
  });
  s = s.replace(/\$\s?(\d[\d.,]*)/g, (_m, n: string) => ` ${readNumber(n)} đô la `);
  // Percentages.
  s = s.replace(/(\d[\d.,]*)\s?%/g, (_m, n: string) => ` ${readNumber(n)} phần trăm `);
  // Ranges 2-3, 10~12
  s = s.replace(/(\d+)\s?[-~]\s?(\d+)(?=\s?[\p{L}])/gu, (_m, a: string, b: string) => `${a} đến ${b}`);
  // Versions like "5.3" next to a word (Bluetooth 5.3): read "năm chấm ba".
  s = s.replace(/([\p{L}])\s(\d+)\.(\d+)(?!\d)/gu, (_m, l: string, a: string, b: string) => `${l} ${numberToWordsVi(a)} chấm ${b.split('').map((d) => DIGITS[Number(d)]).join(' ')}`);
  // Number + unit (e.g. 40h, 500mAh, 20 W).
  s = s.replace(/(\d[\d.,]*)\s?([a-zA-Z°]{1,4}(?:\/[a-z])?)(?![\p{L}\d])/gu, (m, n: string, u: string) => {
    const unit = UNITS.find(([re]) => re.test(u));
    return unit ? ` ${readNumber(n)} ${unit[1]} ` : m;
  });
  // Tokens: model codes, lexicon words, bare numbers.
  s = s.replace(/[\p{L}\d][\p{L}\d'’-]*/gu, (w) => {
    const lw = w.toLowerCase();
    if (lex[lw]) return lex[lw]!;
    if (/^\d+$/.test(w)) return numberToWordsVi(w);
    if (/^\d{1,3}(\.\d{3})+$/.test(w) || /^\d+,\d+$/.test(w)) return readNumber(w);
    if (/^[A-Za-z]+\d+[A-Za-z\d-]*$/.test(w) || /^\d+[A-Za-z]+\d*$/.test(w)) return spellCode(w);
    if (/^[A-Z]{2,5}$/.test(w)) return w.split('').map((c) => LETTERS[c.toLowerCase()] ?? c).join(' ');
    return w;
  });
  s = s.replace(/\s*\/\s*/g, ', ').replace(/\s+([,.!?;:])/g, '$1').replace(/([,.!?;:]){2,}/g, '$1').replace(/\s+/g, ' ');
  return s.trim();
}
