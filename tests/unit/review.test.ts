import { describe, expect, it } from 'vitest';
import { buildSpine, cleanSentences, factMentions, findSpan, splitSentences, spokenTokens } from '../../src/engines/review/speech-spine.js';
import { outputWords, wordCaptions } from '../../src/engines/review/compose-review.js';
import { planReviewEdit, type BrollCandidate } from '../../src/engines/review/review-planner.js';
import { sniffMediaType } from '../../src/engines/media/media-ingest.js';
import { bestSegment } from '../../src/engines/media/clip-analysis.js';
import { buildFacts } from '../../src/core/domain/facts.js';
import { toAss } from '../../src/engines/captions/captions.js';
import { sampleProject } from '../helpers.js';

/** Words at 0.25 s per word, sentences separated by the given pauses. */
function speak(lines: [string, number][]) {
  const words: { text: string; start: number; end: number }[] = [];
  const speech: { start: number; end: number }[] = [];
  let t = 0.2;
  for (const [line, pause] of lines) {
    const s = t;
    for (const w of line.split(' ')) {
      words.push({ text: w, start: t, end: t + 0.22 });
      t += 0.25;
    }
    speech.push({ start: s, end: t });
    t += pause;
  }
  return { words, speech, duration: t };
}

const facts = buildFacts({ name: 'Chai nước Test A1', price: '12.000 VND', features: ['Nắp vặn màu xanh', 'Nhỏ gọn, dễ mang theo'] });

describe('speech spine (the reviewer\'s own words, edited)', () => {
  const rec = speak([
    ['ờ', 0.8],
    ['hôm nay mình xem chai nước này', 0.5],
    ['cái chai này', 0.9],
    ['cái chai này nhỏ gọn dễ mang theo', 1.2],
    ['nắp vặn màu xanh đóng rất chặt', 0.5],
    ['giá chỉ mười hai nghìn đồng thôi', 0.6],
  ]);
  it('splits at real pauses, drops fillers and retakes', () => {
    const s = cleanSentences(splitSentences(rec.words, { speech: rec.speech }));
    expect(s.map((x) => x.dropped ?? 'keep')).toEqual(['filler', 'keep', 'retake', 'keep', 'keep', 'keep']);
  });
  it('detects facts in speech, including the spoken price', () => {
    const s = splitSentences(rec.words, { speech: rec.speech });
    expect(factMentions(s[5]!, facts)).toContain('price');
    expect(factMentions(s[4]!, facts)).toContain('feature:0');
    expect(spokenTokens('12.000 VND')).toEqual(['muoi', 'hai', 'nghin', 'dong']);
  });
  it('shortens long pauses into jump cuts and keeps words in order', () => {
    const sp = buildSpine('rec', rec.words, facts, 30, rec.duration, rec.speech);
    expect(sp.durationSeconds).toBeLessThan(rec.duration - 2);
    for (let i = 1; i < sp.segments.length; i++) {
      expect(sp.segments[i]!.srcIn).toBeGreaterThanOrEqual(sp.segments[i - 1]!.srcOut - 1e-6);
      expect(sp.segments[i]!.outStart).toBeCloseTo(sp.segments[i - 1]!.outEnd, 3);
    }
    expect(sp.warnings[0]).toMatch(/dropped 1 retake/);
  });
  it('keeps the hook, the price and the conclusion when the recording is too long', () => {
    const sp = buildSpine('rec', rec.words, facts, 5, rec.duration, rec.speech);
    const kept = sp.sentences.filter((s) => !s.dropped).map((s) => s.index);
    expect(kept).toContain(1); // first real sentence
    expect(kept).toContain(5); // price + last
    expect(sp.durationSeconds).toBeLessThan(7);
  });
});

describe('word captions', () => {
  it('restores facts to their written form and groups 4 words max', () => {
    const rec = speak([['giá chỉ mười hai nghìn đồng thôi mọi người', 0.3]]);
    const sp = buildSpine('rec', rec.words, facts, 30, rec.duration, rec.speech);
    const ws = outputWords(sp, facts);
    expect(ws.map((w) => w.text)).toContain('12.000 VND');
    const cues = wordCaptions(ws, 30);
    expect(cues.every((c) => (c.words?.length ?? 0) <= 4)).toBe(true);
    expect(cues.map((c) => c.text).join(' ')).toBe('giá chỉ 12.000 VND thôi mọi người');
    for (let i = 1; i < cues.length; i++) expect(cues[i]!.startFrame).toBeGreaterThanOrEqual(cues[i - 1]!.endFrame);
  });
  it('writes one ASS event per spoken word with the active word highlighted', () => {
    const p = sampleProject();
    const t = { ...p.captionTracks[0]!, granularity: 'word' as const, style: { ...p.captionTracks[0]!.style, highlightColor: '#ffd400' }, cues: [{ startFrame: 0, endFrame: 30, text: 'xin chào bạn', words: [{ startFrame: 0, endFrame: 10, text: 'xin' }, { startFrame: 10, endFrame: 20, text: 'chào' }, { startFrame: 20, endFrame: 30, text: 'bạn' }] }] };
    const ass = toAss(p, t);
    const ev = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
    expect(ev).toHaveLength(3);
    expect(ev[1]).toContain('{\\c&H00D4FF&}chào{\\c&HFFFFFF&}');
  });
});

describe('review edit', () => {
  const rec = speak([
    ['hôm nay mình xem chai nước này', 0.5],
    ['cái chai này nhỏ gọn dễ mang theo trong túi xách', 0.5],
    ['nắp vặn màu xanh đóng rất chặt không bị đổ', 0.5],
    ['giá chỉ mười hai nghìn đồng thôi', 0.5],
  ]);
  const sp = buildSpine('talk', rec.words, facts, 30, rec.duration, rec.speech);
  const broll: BrollCandidate[] = [
    { id: 'bottles', kind: 'clip', role: 'closeup', description: 'Ba chai nước, nắp vặn màu xanh, nhỏ gọn', durationSeconds: 12, quality: { windowSeconds: 0.5, blur: Array(24).fill(3), motion: Array(24).fill(2), cuts: [], luma: Array(24).fill(120) }, landscape: true },
    { id: 'aisle', kind: 'clip', role: 'lifestyle', description: 'Khách đi mua đồ trong siêu thị', durationSeconds: 12, quality: { windowSeconds: 0.5, blur: Array(24).fill(3), motion: Array(24).fill(2), cuts: [], luma: Array(24).fill(120) }, landscape: true },
  ];
  const e = planReviewEdit({ spine: sp, mode: 'aroll', arollAssetId: 'talk', broll, facts, contentType: 'product_review', endCardAssetId: 'photo', ctaDefault: 'Xem ở giỏ hàng' });
  it('opens on the reviewer and inserts matching B-roll', () => {
    expect(e.shots[0]!.visual.kind).toBe('aroll');
    expect(e.shots.filter((s) => s.start < 1.8).every((s) => s.visual.kind === 'aroll')).toBe(true);
    const inserted = e.shots.filter((s) => s.visual.kind === 'clip').map((s) => s.visual.assetId);
    expect(inserted).toContain('bottles');
  });
  it('shows only facts as overlays, the price when it is said, and ends with a CTA card', () => {
    expect(e.overlays.find((o) => o.kind === 'price')?.text).toBe('12.000 VND');
    expect(e.overlays.find((o) => o.kind === 'hook')?.text).toBe('Chai nước Test A1');
    expect(e.overlays.some((o) => o.kind === 'cta')).toBe(true);
    expect(e.durationSeconds).toBeCloseTo(sp.durationSeconds + 2.2, 2);
  });
  it('A-roll stays lip-synced: the source time follows the spine', () => {
    for (const s of e.shots.filter((x) => x.visual.kind === 'aroll')) {
      const seg = sp.segments.find((g) => s.start >= g.outStart - 1e-6 && s.start < g.outEnd)!;
      expect((s.visual as { srcAt: number }).srcAt).toBeCloseTo(seg.srcIn + (s.start - seg.outStart), 3);
    }
  });
});

describe('media helpers', () => {
  it('sniffs containers from magic bytes', () => {
    expect(sniffMediaType(Buffer.from('000000206674797069736f6d00000200', 'hex'))).toBe('mp4');
    expect(sniffMediaType(Buffer.from('0000001c667479704d344120', 'hex'))).toBe('m4a');
    expect(sniffMediaType(Buffer.from('52494646000000005741564566', 'hex'))).toBe('wav');
    expect(sniffMediaType(Buffer.from('this is text'))).toBeUndefined();
  });
  it('picks a sharp, cut-free window for B-roll', () => {
    const q = { windowSeconds: 0.5, blur: [9, 9, 9, 2, 2, 2, 2, 9, 9, 9], motion: Array(10).fill(1), cuts: [], luma: Array(10).fill(120) };
    const s = bestSegment(q, 5, 1.5)!;
    expect(s.start).toBeGreaterThanOrEqual(1.25);
    expect(s.start + 1.5).toBeLessThanOrEqual(3.6);
    expect(bestSegment({ ...q, cuts: [2.5] }, 5, 1.5)!.start + 1.5 <= 2.5 || bestSegment({ ...q, cuts: [2.5] }, 5, 1.5)!.start >= 2.45).toBe(true);
  });
  it('findSpan is accent-insensitive', () => {
    expect(findSpan([{ text: 'Giá' }, { text: 'mười' }, { text: 'hai' }, { text: 'nghìn' }, { text: 'đồng' }], ['muoi', 'hai', 'nghin', 'dong'])).toEqual([1, 4]);
  });
});
