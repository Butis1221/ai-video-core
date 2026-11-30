import type { Word } from '../../providers/sherpa/asr.js';
import type { Fact } from '../../core/domain/facts.js';
import { normalizeVi } from '../voice/normalize-vi.js';

/**
 * Turns a real recording (the reviewer's own words) into an edit:
 * sentences -> drop retakes / leading fillers -> pick sentences for the duration -> cut list.
 * The words are the reviewer's; nothing is rewritten, only selected and trimmed.
 */

export interface Sentence {
  index: number;
  words: Word[];
  start: number;
  end: number;
  text: string;
  /** Fact ids this sentence mentions (spoken form matched). */
  mentions: string[];
  dropped?: 'retake' | 'filler' | 'length';
}

export interface SpineSegment {
  /** Seconds in the source recording. */
  srcIn: number;
  srcOut: number;
  /** Seconds in the output video. */
  outStart: number;
  outEnd: number;
  sentenceIndex: number;
  words: Word[];
}

export interface Spine {
  sourceAssetId: string;
  sentences: Sentence[];
  segments: SpineSegment[];
  durationSeconds: number;
  warnings: string[];
}

const FILLERS = new Set(['ờ', 'ừ', 'à', 'ừm', 'ưm', 'ơ', 'ờm', 'hmm', 'uhm', 'ah', 'um', 'uh', 'ê']);

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Spoken token sequence of a fact ("399.000 VND" -> "ba tram chin muoi chin nghin dong"). */
export function spokenTokens(value: string): string[] {
  return fold(normalizeVi(value)).split(' ').filter(Boolean);
}

/** Find a token sequence inside words (accent-insensitive); returns [from, to] word indexes. */
export function findSpan(words: { text: string }[], tokens: string[], from = 0): [number, number] | undefined {
  if (!tokens.length) return undefined;
  const w = words.map((x) => fold(x.text));
  outer: for (let i = from; i + tokens.length <= w.length; i++) {
    for (let k = 0; k < tokens.length; k++) if (w[i + k] !== tokens[k]) continue outer;
    return [i, i + tokens.length - 1];
  }
  return undefined;
}

export function splitSentences(words: Word[], opts: { pause?: number; maxWords?: number; speech?: { start: number; end: number }[] } = {}): Sentence[] {
  const pause = opts.pause ?? 0.42;
  // ASR token times drift by ~0.1 s; the silence detector's regions are the reliable pause signal.
  const regionOf = (w: Word) => (opts.speech ?? []).findIndex((r) => w.start + 0.05 >= r.start - 0.15 && w.start <= r.end + 0.05);
  const regionGap = (a: Word, b: Word) => {
    const ra = regionOf(a);
    const rb = regionOf(b);
    if (ra < 0 || rb < 0 || ra === rb) return 0;
    return opts.speech![rb]!.start - opts.speech![ra]!.end;
  };
  const maxWords = opts.maxWords ?? 18;
  const out: Sentence[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    out.push({ index: out.length, words: cur, start: cur[0]!.start, end: cur[cur.length - 1]!.end, text: cur.map((w) => w.text).join(' '), mentions: [] });
    cur = [];
  };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (prev && (w.start - prev.end > pause || regionGap(prev, w) >= 0.35 || cur.length >= maxWords)) flush();
    cur.push(w);
  });
  flush();
  return out;
}

/** Facts a sentence mentions: price by its spoken form, name / features by their key words. */
export function factMentions(s: Sentence, facts: Fact[]): string[] {
  const ids: string[] = [];
  const st = new Set(fold(s.text).split(' '));
  for (const f of facts) {
    if (f.kind === 'price' || f.kind === 'originalPrice') {
      if (findSpan(s.words, spokenTokens(f.value))) ids.push(f.id);
      continue;
    }
    if (f.kind === 'feature' || f.kind === 'name' || f.kind === 'brand' || f.kind === 'custom' || f.kind === 'point') {
      const toks = fold(f.value)
        .split(' ')
        .filter((t) => t.length > 1 && !['va', 'cua', 'co', 'la', 'cho', 'voi', 'thiet', 'ke'].includes(t));
      if (!toks.length) continue;
      const hit = toks.filter((t) => st.has(t)).length;
      if (hit / toks.length >= 0.5) ids.push(f.id);
    }
  }
  return ids;
}

/**
 * Retakes: when a sentence starts like the next one ("cái tai nghe này... cái tai nghe này đeo
 * rất êm"), the earlier, interrupted take is dropped. Leading fillers are trimmed.
 */
export function cleanSentences(sentences: Sentence[]): Sentence[] {
  for (const s of sentences) {
    while (s.words.length > 1 && FILLERS.has(fold(s.words[0]!.text))) s.words.shift();
    while (s.words.length > 1 && FILLERS.has(fold(s.words[s.words.length - 1]!.text))) s.words.pop();
    if (s.words.every((w) => FILLERS.has(fold(w.text)))) s.dropped = 'filler';
    // A lone, very short sound between pauses ("ờ", a cough, a click) is noise, not a sentence.
    if (s.words.length === 1 && s.end - s.start < 0.45 && !s.mentions.length) s.dropped = 'filler';
    s.start = s.words[0]!.start;
    s.end = s.words[s.words.length - 1]!.end;
    s.text = s.words.map((w) => w.text).join(' ');
  }
  const live = sentences.filter((s) => !s.dropped);
  for (let i = 0; i + 1 < live.length; i++) {
    const a = fold(live[i]!.text).split(' ');
    const b = fold(live[i + 1]!.text).split(' ');
    const n = Math.min(3, a.length, b.length);
    if (n >= 2 && a.slice(0, n).join(' ') === b.slice(0, n).join(' ') && a.length <= b.length + 2) live[i]!.dropped = 'retake';
  }
  return sentences;
}

/**
 * Keep sentences in their original order until the target length: the first sentence (hook),
 * sentences that mention facts, and the last one (the reviewer's conclusion) are preferred.
 */
export function selectSentences(sentences: Sentence[], targetSeconds: number): Sentence[] {
  const live = sentences.filter((s) => !s.dropped);
  const total = live.reduce((t, s) => t + (s.end - s.start) + 0.15, 0);
  if (total <= targetSeconds * 1.15) return live;
  const score = (s: Sentence, i: number) => (i === 0 ? 100 : 0) + (i === live.length - 1 ? 30 : 0) + s.mentions.length * 20 + (s.mentions.some((m) => m.includes('price')) ? 40 : 0) - (s.end - s.start) * 0.5;
  const ranked = live.map((s, i) => ({ s, sc: score(s, i) })).sort((a, b) => b.sc - a.sc);
  const keep = new Set<Sentence>();
  let t = 0;
  for (const { s } of ranked) {
    const d = s.end - s.start + 0.15;
    if (t + d > targetSeconds * 1.1 && keep.size > 0) continue;
    keep.add(s);
    t += d;
  }
  for (const s of live) if (!keep.has(s)) s.dropped = 'length';
  return live.filter((s) => keep.has(s));
}

/** Cut list: speech kept with short natural margins, long pauses shortened (jump cuts). */
export function buildSpine(sourceAssetId: string, words: Word[], facts: Fact[], targetSeconds: number, sourceDuration: number, speech?: { start: number; end: number }[]): Spine {
  const warnings: string[] = [];
  const raw = splitSentences(words, { speech });
  for (const s of raw) s.mentions = factMentions(s, facts);
  const sentences = cleanSentences(raw);
  const kept = selectSentences(sentences, targetSeconds);
  if (!kept.length) return { sourceAssetId, sentences, segments: [], durationSeconds: 0, warnings: ['No usable speech found in the recording.'] };
  const dropped = sentences.filter((s) => s.dropped);
  if (dropped.length) warnings.push(`Edited the recording: dropped ${dropped.filter((s) => s.dropped === 'retake').length} retake(s), ${dropped.filter((s) => s.dropped === 'filler').length} filler-only sentence(s), ${dropped.filter((s) => s.dropped === 'length').length} sentence(s) to fit ${targetSeconds} s.`);
  const segments: SpineSegment[] = [];
  let out = 0;
  kept.forEach((s, i) => {
    const prev = kept[i - 1];
    const lead = 0.08;
    const tail = 0.16;
    let srcIn = Math.max(0, s.start - lead);
    const srcOut = Math.min(sourceDuration, s.end + tail);
    // Consecutive sentences with a short natural pause stay one continuous piece of audio.
    const last = segments[segments.length - 1];
    if (prev && last && last.sentenceIndex === prev.index && s.start - prev.end < 0.6 && srcIn <= last.srcOut + 0.45) {
      srcIn = last.srcOut;
    }
    const len = srcOut - srcIn;
    segments.push({ srcIn: Number(srcIn.toFixed(3)), srcOut: Number(srcOut.toFixed(3)), outStart: Number(out.toFixed(3)), outEnd: Number((out + len).toFixed(3)), sentenceIndex: s.index, words: s.words });
    out += len;
  });
  return { sourceAssetId, sentences, segments, durationSeconds: Number(out.toFixed(3)), warnings };
}

/** Map a source time inside a segment to output time. */
export function toOutput(seg: SpineSegment, src: number) {
  return seg.outStart + (src - seg.srcIn);
}
