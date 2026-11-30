import type { CaptionCue, CaptionTrack, Element, EnterAnimation, ProjectAsset, Scene, StyleTokens, TextElement, VideoProject } from '../../core/domain/project.js';
import { PROJECT_SCHEMA_VERSION } from '../../core/domain/project.js';
import type { Fact } from '../../core/domain/facts.js';
import type { EnterMotion } from '../../core/domain/storyboard.js';
import { fitText } from '../layout/text.js';
import { captionStyle } from '../captions/captions.js';
import { resolveStyle, safeAreaFor, type ColorMood } from '../style/presets.js';
import type { StylePresetName } from '../../core/domain/request.js';
import type { Overlay, ReviewEdit, Shot } from './review-planner.js';
import { findSpan, spokenTokens, type Spine } from './speech-spine.js';

export const REVIEW_COMPOSE_VERSION = 'review-compose-3';

interface Ctx {
  canvas: { width: number; height: number; fps: number };
  style: StyleTokens;
  safe: VideoProject['safeArea'];
  fontsDir: string;
  assets: Map<string, ProjectAsset>;
  warnings: string[];
}

const none: EnterAnimation = { preset: 'none', delayFrames: 0, durationFrames: 0 };

async function overlayText(ctx: Ctx, o: { id: string; role: TextElement['role']; text: string; x: number; y: number; w: number; maxH: number; align: 'left' | 'center'; size: number; font: StyleTokens['fonts']['display']; color: string; plate?: TextElement['plate']; uppercase?: boolean; enter: EnterAnimation; factRefs: string[]; maxLines?: number }): Promise<TextElement> {
  const padX = o.plate?.paddingX ?? 0;
  const padY = o.plate?.paddingY ?? 0;
  const st = { family: o.font.family, file: o.font.file, weight: o.font.weight, sizePx: o.size, lineHeight: 1.12, letterSpacingEm: 0, uppercase: !!o.uppercase, color: o.color, align: o.align };
  const fit = await fitText(o.text, st, { w: o.w - padX * 2, h: o.maxH - padY * 2 }, ctx.fontsDir, { maxLines: o.maxLines ?? 2 });
  if (!fit.fits) ctx.warnings.push(`overlay "${o.text.slice(0, 30)}" does not fit`);
  const w = o.plate ? Math.min(o.w, Math.ceil(fit.width + padX * 2 + 2 + fit.sizePx * 0.12)) : o.w;
  const x = o.align === 'center' ? o.x + (o.w - w) / 2 : o.x;
  return {
    id: o.id,
    type: 'text',
    role: o.role,
    content: o.text,
    box: { x: Math.round(x), y: Math.round(o.y), w: Math.round(w), h: Math.round(fit.height + padY * 2) },
    align: o.align,
    font: { family: o.font.family, file: o.font.file, weight: o.font.weight, sizePx: fit.sizePx, lineHeight: 1.12, letterSpacingEm: 0, uppercase: !!o.uppercase },
    color: o.color,
    plate: o.plate,
    strike: false,
    enter: o.enter,
    factRefs: o.factRefs,
  };
}

/** Words of the spine in output time, with spoken facts restored to their written form. */
export function outputWords(spine: Spine, facts: Fact[]) {
  const words: { text: string; start: number; end: number }[] = [];
  for (const seg of spine.segments) {
    const ws = seg.words.filter((w) => w.end > seg.srcIn && w.start < seg.srcOut).map((w) => ({ text: w.text, start: seg.outStart + Math.max(0, w.start - seg.srcIn), end: seg.outStart + Math.min(seg.srcOut, w.end) - seg.srcIn }));
    // "ba trăm chín mươi chín nghìn đồng" -> "399.000 VND" (captions show facts as written).
    for (const f of facts.filter((x) => x.kind === 'price' || x.kind === 'originalPrice' || x.kind === 'name' || x.kind === 'brand')) {
      const toks = spokenTokens(f.value);
      let span = findSpan(ws, toks);
      while (span) {
        const [a, b] = span;
        ws.splice(a, b - a + 1, { text: f.value, start: ws[a]!.start, end: ws[b]!.end });
        span = findSpan(ws, toks, a + 1);
      }
    }
    words.push(...ws);
  }
  return words;
}

export function wordCaptions(words: { text: string; start: number; end: number }[], fps: number, opts: { maxWords?: number; maxChars?: number; uppercase?: boolean } = {}): CaptionCue[] {
  const maxWords = opts.maxWords ?? 4;
  const maxChars = opts.maxChars ?? 22;
  const cues: CaptionCue[] = [];
  let cur: typeof words = [];
  const F = (s: number) => Math.round(s * fps);
  const flush = () => {
    if (!cur.length) return;
    const text = cur.map((w) => w.text).join(' ');
    const startFrame = F(cur[0]!.start);
    const endFrame = Math.max(startFrame + 2, F(cur[cur.length - 1]!.end) + 2);
    cues.push({ startFrame, endFrame, text: opts.uppercase ? text.toLocaleUpperCase('vi-VN') : text, words: cur.map((w) => ({ startFrame: F(w.start), endFrame: Math.max(F(w.start) + 1, F(w.end)), text: opts.uppercase ? w.text.toLocaleUpperCase('vi-VN') : w.text })) });
    cur = [];
  };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    const len = [...cur, w].map((x) => x.text).join(' ').length;
    if (cur.length && (cur.length >= maxWords || len > maxChars || (prev && w.start - prev.end > 0.3))) flush();
    cur.push(w);
  });
  flush();
  // No overlaps; small gaps closed so captions do not flicker.
  for (let i = 1; i < cues.length; i++) {
    const p = cues[i - 1]!;
    const c = cues[i]!;
    if (p.endFrame > c.startFrame) p.endFrame = c.startFrame;
    else if (c.startFrame - p.endFrame <= 4) p.endFrame = c.startFrame;
    if (p.words?.length) p.words[p.words.length - 1]!.endFrame = p.endFrame;
  }
  return cues.filter((c) => c.endFrame > c.startFrame);
}

export async function composeReview(input: {
  projectId: string;
  canvas: { width: number; height: number; fps: number };
  language: string;
  platform: 'tiktok' | 'reels' | 'shorts' | 'generic';
  style: StylePresetName;
  mood?: ColorMood;
  edit: ReviewEdit;
  spine: Spine;
  speechAudioPath: string;
  speechKind: 'speech' | 'narration';
  assets: ProjectAsset[];
  facts: Fact[];
  captions: boolean;
  fontsDir: string;
}): Promise<VideoProject> {
  const { canvas, edit, facts } = input;
  const fps = canvas.fps;
  const F = (s: number) => Math.round(s * fps);
  const style = resolveStyle(input.style, input.mood, canvas);
  const safe = safeAreaFor(input.platform, canvas);
  const ctx: Ctx = { canvas, style, safe, fontsDir: input.fontsDir, assets: new Map(input.assets.map((a) => [a.id, a])), warnings: [...edit.warnings] };
  const W = canvas.width;
  const H = canvas.height;
  const total = F(edit.durationSeconds);
  const shotAt = (t: number): Shot | 'endcard' | undefined => (edit.endCard && t >= edit.endCard.start - 1e-6 ? 'endcard' : edit.shots.find((s) => t >= s.start - 1e-6 && t < s.end - 1e-6));

  // Scene boundaries: every shot; overlay ends only inside footage (video frames stay continuous).
  const cuts = new Set<number>([0, total]);
  for (const s of edit.shots) {
    cuts.add(F(s.start));
    cuts.add(F(s.end));
  }
  if (edit.endCard) cuts.add(F(edit.endCard.start));
  for (const o of edit.overlays) {
    const sh = shotAt(o.end - 0.01);
    if (sh && sh !== 'endcard' && sh.visual.kind !== 'photo') cuts.add(F(o.end));
  }
  const b = [...cuts].filter((x) => x >= 0 && x <= total).sort((a, c) => a - c);
  const bounds: number[] = [];
  for (const x of b) if (!bounds.length || x - bounds[bounds.length - 1]! >= 3 || x === total) bounds.push(x);
  if (bounds.length >= 2 && bounds[bounds.length - 1]! - bounds[bounds.length - 2]! < 3 && bounds.length > 2) bounds.splice(bounds.length - 2, 1);

  const scenes: Scene[] = [];
  const unit = Math.min(W, H);
  for (let i = 0; i + 1 < bounds.length; i++) {
    const a = bounds[i]!;
    const e = bounds[i + 1]!;
    const tA = a / fps;
    const mid = (a + e) / 2 / fps;
    const sh = shotAt(mid);
    const elements: Element[] = [];
    let background: Scene['background'] = { kind: 'solid', colors: [style.colors.background], angleDeg: 0 };
    const full = { x: 0, y: 0, w: W, h: H };
    if (sh === 'endcard' || !sh) {
      const asset = edit.endCard?.assetId ? ctx.assets.get(edit.endCard.assetId) : undefined;
      if (asset?.kind === 'image') {
        background = { kind: 'blurred_image', colors: ['#0b0b0b'], angleDeg: 0, assetId: asset.id };
        const region = { w: W * 0.72, h: H * 0.38 };
        const s = Math.min(region.w / asset.width, region.h / asset.height, 2);
        elements.push({ id: `${i}-end-img`, type: 'image', assetId: asset.id, box: { x: Math.round((W - asset.width * s) / 2), y: Math.round(safe.top + H * 0.02), w: Math.round(asset.width * s), h: Math.round(asset.height * s) }, fit: 'contain', radius: asset.isCutout ? 0 : style.radius.card, shadow: true, card: !asset.isCutout, enter: { preset: 'scale_in', delayFrames: 0, durationFrames: F(0.35) }, motion: { preset: 'slow_zoom_in', intensity: 0.04 } });
      } else background = { kind: 'gradient', colors: [style.colors.background, style.colors.backgroundAlt], angleDeg: 160 };
    } else if (sh.visual.kind === 'aroll' || sh.visual.kind === 'clip') {
      const v = sh.visual;
      elements.push({ id: `${i}-v`, type: 'video', assetId: v.assetId, inSeconds: Number((v.srcAt + (tA - sh.start)).toFixed(3)), box: full, fit: v.kind === 'aroll' ? 'cover' : v.fit, zoom: v.kind === 'aroll' ? v.zoom : 1, focusX: v.kind === 'aroll' ? (v.focusX ?? 0.5) : 0.5, focusY: v.kind === 'aroll' ? (v.focusY ?? 0.38) : 0.5, radius: 0, enter: none, motion: { preset: 'none', intensity: 0 } });
    } else {
      const asset = ctx.assets.get(sh.visual.assetId);
      if (asset) {
        background = { kind: 'blurred_image', colors: ['#0b0b0b'], angleDeg: 0, assetId: asset.id };
        const portraitish = asset.height >= asset.width * 1.2;
        const region = portraitish ? { w: W, h: H } : { w: W * 0.9, h: H * 0.62 };
        const s = portraitish ? Math.max(W / asset.width, H / asset.height) : Math.min(region.w / asset.width, region.h / asset.height, 2.2);
        const w = Math.round(asset.width * s);
        const h = Math.round(asset.height * s);
        elements.push({ id: `${i}-img`, type: 'image', assetId: asset.id, box: portraitish ? full : { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2 - H * 0.04), w, h }, fit: portraitish ? 'cover' : 'contain', radius: portraitish || asset.isCutout ? 0 : style.radius.card, shadow: !portraitish, card: !portraitish && !asset.isCutout, enter: none, motion: { preset: sh.visual.motion, intensity: 0.07 } });
      }
    }

    // Overlays active in this scene (starts become entrance delays).
    for (const o of edit.overlays) {
      const os = F(o.start);
      const oe = F(o.end);
      if (oe <= a || os >= e) continue;
      const delay = Math.max(0, os - a);
      const dur = Math.min(F(0.35), Math.max(1, e - a - delay - 1));
      const fresh = os >= a; // entrance only in the scene where the overlay starts
      const enter = (p: EnterMotion): EnterAnimation => (fresh ? { preset: p, delayFrames: delay, durationFrames: dur } : none);
      const el = await overlayElement(ctx, o, `${i}-${o.kind}`, enter, unit);
      if (el) elements.push(el);
    }
    scenes.push({ id: `shot-${String(i + 1).padStart(3, '0')}`, purpose: sh === 'endcard' ? 'cta' : 'story', layout: 'story', startFrame: a, durationFrames: e - a, background, elements });
  }

  const audioTracks: VideoProject['audioTracks'] = input.spine.segments.map((s, k) => ({ id: `speech-${k}`, kind: input.speechKind, path: input.speechAudioPath, sourceInSeconds: s.srcIn, fadeMs: 12, startFrame: F(s.outStart), durationFrames: Math.max(1, F(s.outEnd) - F(s.outStart)), volume: 1, duck: false }));

  const captionTracks: CaptionTrack[] = [];
  if (input.captions && input.spine.segments.length) {
    const cs = captionStyle(style, canvas, safe.bottom, safe.left, safe.right);
    const words = outputWords(input.spine, facts);
    const cues = wordCaptions(words, fps, { uppercase: input.style === 'energetic' });
    captionTracks.push({ id: 'captions', granularity: 'word', source: input.speechKind === 'speech' ? 'speech' : 'script', cues: cues.map((c) => ({ ...c, endFrame: Math.min(c.endFrame, total) })).filter((c) => c.endFrame > c.startFrame), style: { ...cs, sizePx: Math.round(cs.sizePx * 1.12), plateColor: undefined, color: '#ffffff', outlineColor: '#000000', highlightColor: style.colors.accent === '#161616' ? '#ffd400' : style.colors.price === '#161616' ? '#ffd400' : style.colors.accent } });
  }

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    projectId: input.projectId,
    canvas,
    durationFrames: total,
    language: input.language,
    safeArea: safe,
    style,
    assets: input.assets,
    scenes,
    audioTracks,
    captionTracks,
    meta: { createdAt: new Date().toISOString(), generator: `ai-video-core ${REVIEW_COMPOSE_VERSION}`, facts, warnings: ctx.warnings },
  };
}

async function overlayElement(ctx: Ctx, o: Overlay, id: string, enter: (p: EnterMotion) => EnterAnimation, unit: number): Promise<TextElement | undefined> {
  const { style, safe, canvas } = ctx;
  const W = canvas.width;
  const H = canvas.height;
  const m = Math.max(safe.left, Math.round(W * 0.06));
  const cw = W - m - Math.max(safe.right, Math.round(W * 0.06));
  const dark = 'rgba(0,0,0,0.62)';
  const pad = (k: number) => ({ paddingX: Math.round(unit * 0.03 * k), paddingY: Math.round(unit * 0.016 * k) });
  switch (o.kind) {
    case 'hook':
      return overlayText(ctx, { id, role: 'headline', text: o.text, x: m, y: safe.top + unit * 0.02, w: cw, maxH: H * 0.16, align: 'center', size: Math.round(unit * 0.078), font: style.fonts.display, color: '#ffffff', plate: { color: dark, radius: Math.round(unit * 0.025), ...pad(1) }, uppercase: style.type.uppercaseHeadline, enter: enter('pop'), factRefs: o.factRefs });
    case 'lower_third':
      return overlayText(ctx, { id, role: 'label', text: o.text, x: m, y: H * 0.6, w: cw * 0.8, maxH: H * 0.06, align: 'left', size: Math.round(unit * 0.036), font: style.fonts.strong, color: '#111111', plate: { color: '#ffffff', radius: 999, ...pad(0.8) }, enter: enter('slide_left'), factRefs: o.factRefs, maxLines: 1 });
    case 'feature':
      return overlayText(ctx, { id, role: 'badge', text: o.text, x: m, y: safe.top + unit * 0.2, w: cw, maxH: H * 0.08, align: 'left', size: Math.round(unit * 0.044), font: style.fonts.strong, color: '#111111', plate: { color: '#ffffff', radius: 999, ...pad(0.9) }, enter: enter('slide_left'), factRefs: o.factRefs, maxLines: 2 });
    case 'price':
      return overlayText(ctx, { id, role: 'price', text: o.text, x: m, y: H * 0.6, w: cw, maxH: H * 0.1, align: 'center', size: Math.round(unit * 0.085), font: style.fonts.display.family === 'Playfair Display' ? style.fonts.strong : style.fonts.display, color: style.colors.accentText, plate: { color: style.colors.accent, radius: Math.round(unit * 0.03), ...pad(1) }, enter: enter('pop'), factRefs: o.factRefs, maxLines: 1 });
    case 'endcard_name':
      return overlayText(ctx, { id, role: 'headline', text: o.text, x: m, y: H * 0.56, w: cw, maxH: H * 0.14, align: 'center', size: Math.round(unit * 0.075), font: style.fonts.display, color: '#ffffff', plate: { color: dark, radius: Math.round(unit * 0.025), ...pad(1) }, uppercase: style.type.uppercaseHeadline, enter: enter('slide_up'), factRefs: o.factRefs });
    case 'endcard_price':
      return overlayText(ctx, { id, role: 'price', text: o.text, x: m, y: H * 0.69, w: cw, maxH: H * 0.08, align: 'center', size: Math.round(unit * 0.075), font: style.fonts.display.family === 'Playfair Display' ? style.fonts.strong : style.fonts.display, color: style.colors.accentText, plate: { color: style.colors.accent, radius: Math.round(unit * 0.03), ...pad(0.9) }, enter: enter('pop'), factRefs: o.factRefs, maxLines: 1 });
    case 'cta':
      return overlayText(ctx, { id, role: 'cta', text: o.text, x: m, y: H * 0.78, w: cw, maxH: H * 0.06, align: 'center', size: Math.round(unit * 0.045), font: style.fonts.strong, color: '#111111', plate: { color: '#ffffff', radius: 999, ...pad(1) }, uppercase: true, enter: enter('slide_up'), factRefs: o.factRefs, maxLines: 1 });
  }
}
