import type { Fact } from '../../core/domain/facts.js';
import type { AssetAnalysis } from '../assets/asset-processor.js';
import type { MediaAnalysis } from '../media/media-ingest.js';
import { bestSegment, type ClipQuality } from '../media/clip-analysis.js';
import { semanticScore, inferRole } from '../planner/assets-match.js';
import { type Spine, type Sentence, findSpan, spokenTokens } from './speech-spine.js';

/**
 * Edit decision list for a review video. Times are seconds in the output.
 * Visual track: A-roll (the person talking, lip-synced to the spine) with B-roll inserts
 * (clips / photos) chosen by what the sentence talks about. Overlays only show facts.
 */
export type Visual =
  | { kind: 'aroll'; assetId: string; srcAt: number; zoom: number; focusX?: number; focusY?: number }
  | { kind: 'clip'; assetId: string; srcAt: number; fit: 'cover' | 'blurfill' }
  | { kind: 'photo'; assetId: string; motion: 'slow_zoom_in' | 'slow_zoom_out' | 'pan_left' | 'pan_right' };

export interface Shot {
  start: number;
  end: number;
  visual: Visual;
  reason: string;
}

export interface Overlay {
  kind: 'hook' | 'lower_third' | 'price' | 'feature' | 'endcard_name' | 'endcard_price' | 'cta';
  text: string;
  start: number;
  end: number;
  factRefs: string[];
}

export interface ReviewEdit {
  version: '1.0';
  mode: 'aroll' | 'voice' | 'tts';
  durationSeconds: number;
  shots: Shot[];
  overlays: Overlay[];
  endCard: { start: number; end: number; assetId?: string } | undefined;
  warnings: string[];
}

export interface BrollCandidate {
  id: string;
  kind: 'clip' | 'photo';
  role: string;
  description?: string;
  durationSeconds?: number;
  quality?: ClipQuality;
  landscape: boolean;
  isCutout?: boolean;
}

const ROLE_WORDS: Record<string, string[]> = {
  unboxing: ['hop', 'mo', 'moi', 'mua', 've', 'nhan', 'dong goi', 'unbox'],
  demo: ['deo', 'dung', 'nghe', 'thu', 'chay', 'xai', 'su dung', 'mang', 'cam'],
  closeup: ['chi tiet', 'chat lieu', 'gan', 'nut', 'dem', 'vien', 'cong', 'logo', 'mem'],
  detail: ['chi tiet', 'chat lieu', 'gan', 'nut', 'dem', 'vien', 'cong', 'mem'],
  lifestyle: ['ngoai', 'di', 'lam viec', 'hang ngay', 'moi noi', 'ban'],
  packaging: ['hop', 'phu kien', 'trong hop'],
  side: ['gap', 'gon', 'thiet ke', 'nhe'],
};

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

function matchScore(sentence: Sentence, c: BrollCandidate, all: BrollCandidate[], facts: Fact[]) {
  let score = semanticScore(sentence.text, { id: c.id, description: c.description }, all.map((a) => ({ id: a.id, description: a.description }))) * 2;
  const st = ` ${fold(sentence.text)} `;
  for (const w of ROLE_WORDS[c.role] ?? []) if (st.includes(` ${w} `) || st.includes(` ${w}`)) score += 0.8;
  // A feature fact mentioned in the sentence that also appears in the asset description.
  for (const id of sentence.mentions) {
    const f = facts.find((x) => x.id === id);
    if (f && c.description && fold(c.description).split(/\W+/).some((t) => t.length > 2 && fold(f.value).includes(t))) score += 1.2;
  }
  return score;
}

export function planReviewEdit(input: {
  spine: Spine;
  mode: 'aroll' | 'voice' | 'tts';
  arollAssetId?: string;
  broll: BrollCandidate[];
  facts: Fact[];
  contentType: string;
  endCardAssetId?: string;
  ctaDefault?: string;
}): ReviewEdit {
  const { spine, facts } = input;
  const warnings = [...spine.warnings];
  const shots: Shot[] = [];
  const overlays: Overlay[] = [];
  const used = new Map<string, { start: number; end: number }[]>();
  const useCount = new Map<string, number>();
  const sentences = new Map(spine.sentences.map((s) => [s.index, s]));
  let lastBroll: string | undefined;
  let brollSeconds = 0;
  let rotation = 0;

  const pickBroll = (s: Sentence | undefined, length: number, exclude?: string): { visual: Visual; reason: string } | undefined => {
    const scored = input.broll
      .filter((c) => c.id !== exclude)
      .map((c) => ({ c, score: s ? matchScore(s, c, input.broll, facts) : 0 }))
      .map((x) => ({ ...x, score: x.score - (useCount.get(x.c.id) ?? 0) * 0.5 + (x.c.kind === 'clip' ? 0.3 : 0) }))
      .sort((a, b) => b.score - a.score);
    for (const { c, score } of scored) {
      if (c.kind === 'clip') {
        if (!c.durationSeconds || !c.quality) continue;
        const seg = bestSegment(c.quality, c.durationSeconds, length, used.get(c.id));
        if (!seg) continue;
        used.set(c.id, [...(used.get(c.id) ?? []), { start: seg.start, end: seg.start + length }]);
        useCount.set(c.id, (useCount.get(c.id) ?? 0) + 1);
        return { visual: { kind: 'clip', assetId: c.id, srcAt: seg.start, fit: c.landscape && c.role !== 'demo' && c.role !== 'lifestyle' ? 'blurfill' : 'cover' }, reason: score > 0.5 ? `matches "${s?.text.slice(0, 40)}"` : 'variety' };
      }
      useCount.set(c.id, (useCount.get(c.id) ?? 0) + 1);
      const motions = ['slow_zoom_in', 'pan_left', 'slow_zoom_out', 'pan_right'] as const;
      return { visual: { kind: 'photo', assetId: c.id, motion: motions[rotation++ % motions.length]! }, reason: score > 0.5 ? `matches "${s?.text.slice(0, 40)}"` : 'variety' };
    }
    return undefined;
  };

  spine.segments.forEach((seg, i) => {
    const s = sentences.get(seg.sentenceIndex);
    const len = seg.outEnd - seg.outStart;
    if (input.mode === 'aroll' && input.arollAssetId) {
      const zoom = i % 2 === 0 ? 1 : 1.12; // punch-in alternates at each cut to hide jump cuts
      const aroll = (from: number, to: number): Shot => ({ start: from, end: to, visual: { kind: 'aroll', assetId: input.arollAssetId!, srcAt: seg.srcIn + (from - seg.outStart), zoom }, reason: 'reviewer on camera' });
      // Keep the face for the hook; insert B-roll in the second part of sentences that talk about something we can show.
      const best = s ? Math.max(0, ...input.broll.map((c) => matchScore(s, c, input.broll, facts))) : 0;
      const insertFrom = seg.outStart + Math.min(0.7, len * 0.35);
      const insertLen = Math.min(3.5, seg.outEnd - insertFrom);
      const ratio = brollSeconds / Math.max(1, spine.durationSeconds);
      if (seg.outStart >= 1.8 && best > 0.6 && insertLen >= 1.2 && ratio < 0.55) {
        const b = pickBroll(s, insertLen, lastBroll);
        if (b) {
          shots.push(aroll(seg.outStart, insertFrom));
          shots.push({ start: insertFrom, end: insertFrom + insertLen, visual: b.visual, reason: b.reason });
          if (insertFrom + insertLen < seg.outEnd - 0.05) shots.push(aroll(insertFrom + insertLen, seg.outEnd));
          brollSeconds += insertLen;
          // The reviewer is back on screen after the insert, so the same B-roll may come again later.
          lastBroll = undefined;
          return;
        }
      }
      shots.push(aroll(seg.outStart, seg.outEnd));
      lastBroll = undefined;
      return;
    }
    // Voice / TTS only: every sentence gets visuals; long sentences get two shots.
    const parts = len > 3.8 ? 2 : 1;
    for (let k = 0; k < parts; k++) {
      const a = seg.outStart + (len * k) / parts;
      const b = seg.outStart + (len * (k + 1)) / parts;
      const pick = pickBroll(s, b - a, lastBroll) ?? pickBroll(undefined, b - a);
      if (!pick) {
        warnings.push(`No visual left for ${a.toFixed(1)}-${b.toFixed(1)} s`);
        continue;
      }
      shots.push({ start: a, end: b, visual: pick.visual, reason: pick.reason });
      lastBroll = pick.visual.assetId;
      brollSeconds += b - a;
    }
  });

  // Merge consecutive A-roll pieces that are continuous in the source (no visible cut).
  const merged: Shot[] = [];
  for (const sh of shots) {
    const p = merged[merged.length - 1];
    if (p && p.visual.kind === 'aroll' && sh.visual.kind === 'aroll' && p.visual.zoom === sh.visual.zoom && Math.abs(p.visual.srcAt + (p.end - p.start) - sh.visual.srcAt) < 0.02) p.end = sh.end;
    else merged.push({ ...sh });
  }

  // Overlays: facts only.
  const name = facts.find((f) => f.id === 'name');
  const reviewer = facts.find((f) => f.id === 'custom:reviewer' || f.label === 'reviewer');
  const price = facts.find((f) => f.id === 'price');
  const first = merged[0];
  if (name && first) overlays.push({ kind: 'hook', text: name.value, start: 0.15, end: Math.min(3.2, spine.durationSeconds), factRefs: ['name'] });
  if (reviewer && input.mode === 'aroll') overlays.push({ kind: 'lower_third', text: reviewer.value, start: 0.6, end: Math.min(3.6, spine.durationSeconds), factRefs: [reviewer.id] });
  for (const seg of spine.segments) {
    const s = sentences.get(seg.sentenceIndex);
    if (!s) continue;
    if (price && s.mentions.includes('price')) {
      const span = findSpan(seg.words, spokenTokens(price.value));
      const at = span ? seg.outStart + (seg.words[span[0]]!.start - seg.srcIn) : seg.outStart;
      overlays.push({ kind: 'price', text: price.value, start: Math.max(seg.outStart, at - 0.1), end: Math.min(spine.durationSeconds, seg.outEnd + 0.6), factRefs: ['price'] });
    }
  }
  for (const sh of merged) {
    if (sh.visual.kind === 'aroll') continue;
    const seg = spine.segments.find((g) => g.outStart <= sh.start + 0.01 && g.outEnd >= sh.start);
    const s = seg ? sentences.get(seg.sentenceIndex) : undefined;
    // Label a feature only when the picture on screen is about it (its description shares words).
    const asset = input.broll.find((c) => c.id === sh.visual.assetId);
    const feat = s?.mentions
      .map((id) => facts.find((f) => f.id === id))
      .find((f) => f && f.kind === 'feature' && asset?.description && fold(f.value).split(/\W+/).some((t) => t.length > 2 && fold(asset.description!).includes(t)));
    if (feat && sh.end - sh.start >= 1.2) overlays.push({ kind: 'feature', text: feat.value, start: sh.start + 0.15, end: sh.end, factRefs: [feat.id] });
  }

  // Overlays never pile up: the reviewer's name only while they are on screen, feature labels
  // after the hook title, the price wins over a feature label.
  const hook = overlays.find((o) => o.kind === 'hook');
  const firstBroll = merged.find((s) => s.visual.kind !== 'aroll');
  for (const o of overlays) {
    if (o.kind === 'lower_third' && firstBroll) o.end = Math.min(o.end, firstBroll.start);
    if (o.kind === 'feature' && hook && o.start < hook.end) o.start = hook.end + 0.05;
  }
  for (const p of overlays.filter((o) => o.kind === 'price'))
    for (const f of overlays.filter((o) => o.kind === 'feature')) if (f.start < p.end && f.end > p.start) f.end = Math.min(f.end, p.start);
  for (let i = overlays.length - 1; i >= 0; i--) if (overlays[i]!.end - overlays[i]!.start < 0.6) overlays.splice(i, 1);

  // End card: product, price, call to action (product videos only).
  let endCard: ReviewEdit['endCard'];
  let total = spine.durationSeconds;
  const product = input.contentType === 'product_marketing' || input.contentType === 'product_review' || input.contentType === 'social';
  if (product && (input.endCardAssetId || name)) {
    endCard = { start: total, end: total + 2.2, assetId: input.endCardAssetId };
    if (name) overlays.push({ kind: 'endcard_name', text: name.value, start: total + 0.1, end: total + 2.2, factRefs: ['name'] });
    if (price) overlays.push({ kind: 'endcard_price', text: price.value, start: total + 0.35, end: total + 2.2, factRefs: ['price'] });
    const cta = facts.find((f) => f.id === 'cta')?.value ?? input.ctaDefault;
    if (cta) overlays.push({ kind: 'cta', text: cta, start: total + 0.6, end: total + 2.2, factRefs: facts.some((f) => f.id === 'cta') ? ['cta'] : [] });
    total += 2.2;
  }
  return { version: '1.0', mode: input.mode, durationSeconds: Number(total.toFixed(3)), shots: merged, overlays, endCard, warnings };
}

export function brollFrom(images: AssetAnalysis[], media: (MediaAnalysis & { quality?: ClipQuality })[], arollId?: string, exclude: string[] = []): BrollCandidate[] {
  return [
    ...media.filter((m) => m.kind === 'video' && m.id !== arollId && !exclude.includes(m.id)).map((m) => ({ id: m.id, kind: 'clip' as const, role: m.role ?? 'demo', description: m.description, durationSeconds: m.durationSeconds, quality: m.quality, landscape: m.width > m.height * 1.1 })),
    ...images.filter((a) => !a.duplicateOf).map((a) => ({ id: a.id, kind: 'photo' as const, role: inferRole(a), description: a.description, landscape: a.orientation === 'landscape', isCutout: a.isCutout })),
  ];
}
