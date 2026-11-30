import type { Background, Box, Element, EnterAnimation, ImageElement, ProjectAsset, SafeArea, Scene, ShapeElement, StyleTokens, TextElement, TextRole } from '../../core/domain/project.js';
import type { EnterMotion, StoryboardScene } from '../../core/domain/storyboard.js';
import { fitText, type TextStyle } from './text.js';

/** Bump when layout rules change: part of the BUILDING_COMPOSITION cache key. */
export const LAYOUT_VERSION = 'layout-4';

export interface LayoutContext {
  canvas: { width: number; height: number; fps: number };
  safeArea: SafeArea;
  style: StyleTokens;
  assets: Map<string, ProjectAsset>;
  fontsDir: string;
  /** Reserve the bottom band for captions. */
  captions: boolean;
  sceneIndex: number;
  startFrame: number;
  durationFrames: number;
  transitionInFrames: number;
  transitionOut?: Scene['transitionOut'];
  facts: { id: string; value: string }[];
  warnings: string[];
}

interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

type TextSpec = { role: TextRole; content: string; maxH: number; align: 'left' | 'center' | 'right'; maxLines?: number; factRefs?: string[]; strike?: boolean };

const r2 = (n: number) => Math.round(n);

/** Caption band height reserved above the safe-area bottom. */
export function captionBand(ctx: Pick<LayoutContext, 'style' | 'canvas'>) {
  return r2(ctx.style.type.caption * 1.25 * 2 + ctx.style.spacing.unit * 4);
}

function contentRect(ctx: LayoutContext): Region {
  const { width: W, height: H } = ctx.canvas;
  const m = ctx.style.spacing.margin;
  const left = Math.max(m, ctx.safeArea.left);
  const right = Math.max(Math.round(m * 0.8), ctx.safeArea.right);
  const top = ctx.safeArea.top;
  const bottom = ctx.safeArea.bottom + (ctx.captions ? captionBand(ctx) : 0);
  return { x: left, y: top, w: W - left - right, h: H - top - bottom };
}

function fitContain(asset: ProjectAsset, region: Region, align: 'center' | 'bottom' | 'top' = 'center'): Box {
  const s = Math.min(region.w / asset.width, region.h / asset.height);
  // Never upscale tiny images more than 2x (avoid blurry products).
  const scale = Math.min(s, 2);
  const w = asset.width * scale;
  const h = asset.height * scale;
  const x = region.x + (region.w - w) / 2;
  const y = align === 'center' ? region.y + (region.h - h) / 2 : align === 'bottom' ? region.y + region.h - h : region.y;
  return { x: r2(x), y: r2(y), w: r2(w), h: r2(h) };
}

export class SceneBuilder {
  readonly elements: Element[] = [];
  private seq = 0;
  private textOrder = 0;
  constructor(
    private readonly ctx: LayoutContext,
    private readonly spec: StoryboardScene,
  ) {}

  private id(prefix: string) {
    return `${this.spec.id}-${prefix}-${++this.seq}`;
  }

  private sec(s: number) {
    return Math.max(0, Math.round(s * this.ctx.canvas.fps));
  }

  /** Entrance timing: elements start after the incoming transition, staggered. */
  enter(preset: EnterMotion, order: number): EnterAnimation {
    const m = this.ctx.style.motion;
    if (preset === 'none') return { preset, delayFrames: 0, durationFrames: 0 };
    const base = Math.round(this.ctx.transitionInFrames * 0.5) + this.sec(0.12);
    const delay = base + this.sec(m.staggerSeconds) * order;
    let dur = this.sec(m.enterSeconds);
    const maxEnd = Math.max(1, this.ctx.durationFrames - (this.ctx.transitionOut?.durationFrames ?? 0) - this.sec(0.3));
    if (delay + dur > maxEnd) dur = Math.max(1, maxEnd - delay);
    if (delay + dur > maxEnd) return { preset: 'fade', delayFrames: 0, durationFrames: Math.min(this.sec(0.3), Math.max(1, maxEnd)) };
    return { preset, delayFrames: delay, durationFrames: dur };
  }

  shape(kind: ShapeElement['kind'], box: Box, color: string, opacity: number, opts: { radius?: number; blur?: number; enter?: EnterAnimation } = {}) {
    const el: ShapeElement = {
      id: this.id('shape'),
      type: 'shape',
      kind,
      box: { x: r2(box.x), y: r2(box.y), w: Math.max(1, r2(box.w)), h: Math.max(1, r2(box.h)) },
      color,
      opacity,
      radius: opts.radius ?? 0,
      blur: opts.blur ?? 0,
      enter: opts.enter ?? { preset: 'none', delayFrames: 0, durationFrames: 0 },
    };
    this.elements.push(el);
    return el;
  }

  image(assetId: string | undefined, region: Region, opts: { cover?: boolean; align?: 'center' | 'bottom' | 'top'; forceCard?: boolean; noCard?: boolean; enter?: EnterMotion } = {}): ImageElement | undefined {
    if (!assetId) return undefined;
    const asset = this.ctx.assets.get(assetId);
    if (!asset) {
      this.ctx.warnings.push(`${this.spec.id}: asset ${assetId} not found, image skipped`);
      return undefined;
    }
    const st = this.ctx.style;
    const box = opts.cover ? { x: r2(region.x), y: r2(region.y), w: r2(region.w), h: r2(region.h) } : fitContain(asset, region, opts.align);
    const card = !opts.cover && !opts.noCard && (opts.forceCard || !asset.isCutout);
    const enterPreset: EnterMotion =
      opts.enter ?? (this.ctx.sceneIndex === 0 || this.ctx.transitionInFrames === 0 ? (st.motion.easing === 'snappy' ? 'pop' : 'fade') : st.motion.easing === 'snappy' ? 'scale_in' : 'none');
    const el: ImageElement = {
      id: this.id('img'),
      type: 'image',
      assetId,
      box,
      fit: opts.cover ? 'cover' : 'contain',
      radius: card ? st.radius.card : 0,
      shadow: st.shadow && !opts.cover,
      card,
      enter: this.enter(enterPreset, 0),
      motion: { preset: this.spec.motion.image, intensity: this.spec.motion.image === 'none' ? 0 : st.motion.imageMotionIntensity },
    };
    this.elements.push(el);
    return el;
  }

  textStyle(role: TextRole, align: TextSpec['align']): TextStyle & { plate?: TextElement['plate'] } {
    const st = this.ctx.style;
    const c = st.colors;
    const f = st.fonts;
    const t = st.type;
    const energetic = st.motion.easing === 'snappy';
    const base = { lineHeight: 1.22, letterSpacingEm: 0, uppercase: false, align };
    switch (role) {
      case 'headline':
        return { ...base, ...f.display, sizePx: t.headline, lineHeight: t.headlineLineHeight, letterSpacingEm: t.letterSpacingEm, uppercase: t.uppercaseHeadline, color: c.text };
      case 'subline':
      case 'body':
        return { ...base, ...f.body, sizePx: role === 'subline' ? t.subline : t.body, lineHeight: 1.3, color: c.textMuted };
      case 'bullet':
        return energetic
          ? { ...base, ...f.strong, sizePx: Math.round(t.body * 1.2), color: c.accentText, plate: { color: c.surface, radius: st.radius.pill, paddingX: st.spacing.unit * 1.8, paddingY: st.spacing.unit * 0.8 } }
          : { ...base, ...f.strong, sizePx: Math.round(t.body * 1.3), color: c.text };
      case 'badge':
        return { ...base, ...f.strong, sizePx: t.badge, letterSpacingEm: 0.06, uppercase: true, color: energetic ? c.accentText : c.accent, plate: energetic ? { color: c.accent, radius: st.radius.pill, paddingX: st.spacing.unit * 1.4, paddingY: st.spacing.unit * 0.6 } : undefined };
      case 'price':
        return {
          ...base,
          ...(energetic ? f.display : f.strong),
          ...(st.fonts.display.family === 'Playfair Display' ? f.display : {}),
          sizePx: t.price,
          lineHeight: 1.05,
          color: energetic ? c.accentText : c.price,
          plate: energetic ? { color: c.accent, radius: st.radius.card, paddingX: st.spacing.unit * 2, paddingY: st.spacing.unit } : undefined,
        };
      case 'old_price':
        return { ...base, ...f.body, sizePx: Math.round(t.subline * 1.05), color: c.textMuted };
      case 'cta':
        return { ...base, ...f.strong, sizePx: t.cta, color: c.accentText, uppercase: energetic, letterSpacingEm: energetic ? 0.02 : 0.01, plate: { color: c.accent, radius: st.radius.pill, paddingX: st.spacing.unit * 2.6, paddingY: st.spacing.unit * 1.2 } };
      case 'label':
      default:
        return { ...base, ...f.body, sizePx: t.badge, color: c.textMuted };
    }
  }

  /** Fit + place one text element. Returns the element (box is the actual text block incl. plate). */
  async text(spec: TextSpec, at: { x: number; y: number; w: number }, enterPreset: EnterMotion): Promise<TextElement | undefined> {
    const content = spec.content.trim();
    if (!content) return undefined;
    const ts = this.textStyle(spec.role, spec.align);
    const padX = ts.plate?.paddingX ?? 0;
    const padY = ts.plate?.paddingY ?? 0;
    const innerW = Math.max(20, at.w - padX * 2);
    const fit = await fitText(content, ts, { w: innerW, h: Math.max(10, spec.maxH - padY * 2) }, this.ctx.fontsDir, { maxLines: spec.maxLines ?? (spec.role === 'headline' ? 3 : 3) });
    if (!fit.fits) this.ctx.warnings.push(`${this.spec.id}: ${spec.role} "${content.slice(0, 30)}" does not fit its box even at ${fit.sizePx}px`);
    else if (fit.shrunk) this.ctx.warnings.push(`${this.spec.id}: ${spec.role} shrunk from ${ts.sizePx}px to ${fit.sizePx}px to fit`);
    // Plate hugs the text (+ a little slack so a one-line label never re-wraps when re-rendered);
    // plain text keeps the column width so alignment matches in every renderer.
    const blockW = ts.plate ? Math.min(at.w, Math.ceil(fit.width + padX * 2 + 2 + fit.sizePx * 0.12)) : at.w;
    const blockH = fit.height + padY * 2;
    const x = ts.plate ? (spec.align === 'center' ? at.x + (at.w - blockW) / 2 : spec.align === 'right' ? at.x + at.w - blockW : at.x) : at.x;
    const el: TextElement = {
      id: this.id(spec.role),
      type: 'text',
      role: spec.role,
      content,
      box: { x: r2(x), y: r2(at.y), w: r2(blockW), h: r2(blockH) },
      align: spec.align,
      font: { family: ts.family, file: ts.file, weight: ts.weight, sizePx: fit.sizePx, lineHeight: ts.lineHeight, letterSpacingEm: ts.letterSpacingEm, uppercase: ts.uppercase },
      color: ts.color,
      plate: ts.plate ? { ...ts.plate, paddingX: r2(padX), paddingY: r2(padY) } : undefined,
      strike: !!spec.strike,
      enter: this.enter(enterPreset, ++this.textOrder),
      factRefs: spec.factRefs ?? [],
    };
    this.elements.push(el);
    return el;
  }

  /** Stack texts in a column; `valign` positions the whole stack inside the region. */
  async column(specs: TextSpec[], region: Region, valign: 'top' | 'center' | 'bottom', gap = this.ctx.style.spacing.gap, enterPreset: EnterMotion = this.spec.motion.text) {
    const placed: TextElement[] = [];
    let y = region.y;
    for (const s of specs) {
      const el = await this.text({ ...s, maxH: Math.min(s.maxH, region.y + region.h - y) }, { x: region.x, y, w: region.w }, enterPreset);
      if (!el) continue;
      placed.push(el);
      y = el.box.y + el.box.h + gap;
    }
    const used = placed.length ? placed[placed.length - 1]!.box.y + placed[placed.length - 1]!.box.h - region.y : 0;
    const shift = valign === 'center' ? (region.h - used) / 2 : valign === 'bottom' ? region.h - used : 0;
    if (shift > 0) for (const el of placed) el.box.y = r2(el.box.y + shift);
    return { placed, bottom: region.y + used + Math.max(0, shift) };
  }

  /** Bullets with a small accent dot (non-energetic) or pills (energetic). */
  async bullets(items: string[], region: Region, factRefs: string[][]) {
    const st = this.ctx.style;
    const energetic = st.motion.easing === 'snappy';
    const dot = Math.max(6, Math.round(st.type.body * 0.28));
    const indent = energetic ? 0 : dot * 3;
    let y = region.y;
    const gap = Math.round(st.spacing.gap * (energetic ? 0.7 : 0.8));
    const maxH = Math.max(st.type.body * 3, (region.h - gap * (items.length - 1)) / Math.max(1, items.length));
    for (const [i, item] of items.entries()) {
      const el = await this.text({ role: 'bullet', content: item, maxH, align: 'left', maxLines: 2, factRefs: factRefs[i] ?? [] }, { x: region.x + indent, y, w: region.w - indent }, this.spec.motion.text === 'none' ? 'none' : energetic ? 'pop' : 'slide_left');
      if (!el) continue;
      if (!energetic) {
        const firstLineCenter = el.box.y + (el.font.sizePx * el.font.lineHeight) / 2;
        this.shape('circle', { x: region.x + dot * 0.5, y: firstLineCenter - dot / 2, w: dot, h: dot }, st.colors.accent, 1, { radius: dot / 2, enter: { ...el.enter, preset: el.enter.preset === 'none' ? 'none' : 'scale_in' } });
      }
      y = el.box.y + el.box.h + gap;
    }
    return y;
  }

  background(): Background {
    const c = this.ctx.style.colors;
    const kind = this.spec.background;
    switch (kind) {
      case 'solid':
        return { kind, colors: [c.background], angleDeg: 0 };
      case 'gradient':
        return { kind, colors: [c.background, c.backgroundAlt], angleDeg: 160 };
      case 'spotlight':
        return { kind, colors: [c.backgroundAlt, c.background], angleDeg: 0 };
      case 'pattern':
        return { kind, colors: [c.background, c.backgroundAlt], angleDeg: 160, pattern: this.ctx.style.decor.pattern === 'none' ? 'dots' : this.ctx.style.decor.pattern };
      case 'blurred_image': {
        const a = this.spec.assetIds.find((id) => this.ctx.assets.has(id));
        return a ? { kind, colors: [c.background], angleDeg: 0, assetId: a } : { kind: 'gradient', colors: [c.background, c.backgroundAlt], angleDeg: 160 };
      }
    }
  }
}

/** Decorative shapes per preset (premium hairline, energetic blobs). */
function decor(b: SceneBuilder, ctx: LayoutContext, anchor: Box | undefined) {
  const st = ctx.style;
  if (!st.decor.shapes || !anchor) return;
  const { width: W } = ctx.canvas;
  if (st.motion.easing === 'snappy') {
    const s = Math.round(W * 0.42);
    b.shape('blob', { x: anchor.x - s * 0.35, y: anchor.y - s * 0.25, w: s, h: s }, st.colors.accent, 0.35, { radius: s / 2, blur: Math.round(s * 0.08), enter: b.enter('scale_in', 0) });
    const s2 = Math.round(W * 0.28);
    b.shape('blob', { x: anchor.x + anchor.w - s2 * 0.6, y: anchor.y + anchor.h - s2 * 0.6, w: s2, h: s2 }, st.colors.surface, 0.22, { radius: s2 / 2, blur: Math.round(s2 * 0.08), enter: b.enter('scale_in', 1) });
  }
}

function hairline(b: SceneBuilder, ctx: LayoutContext, x: number, y: number, align: 'left' | 'center', w: number) {
  const st = ctx.style;
  if (st.motion.easing !== 'gentle') return;
  const lw = Math.round(ctx.canvas.width * 0.09);
  const h = Math.max(2, Math.round(ctx.canvas.width * 0.0035));
  b.shape('line', { x: align === 'center' ? x + (w - lw) / 2 : x, y, w: lw, h }, st.colors.accent, 0.9, { enter: b.enter('fade', 0) });
}

/** Build the IR scene for one storyboard scene. */
export async function layoutScene(spec: StoryboardScene, ctx: LayoutContext): Promise<Scene> {
  const b = new SceneBuilder(ctx, spec);
  const R = contentRect(ctx);
  const st = ctx.style;
  const g = st.spacing.gap;
  const vertical = ctx.canvas.height >= ctx.canvas.width * 1.2;
  const asset0 = spec.assetIds[0];
  const T = (role: TextRole, content: string | undefined, maxH: number, align: TextSpec['align'], factRefs: string[] = [], maxLines?: number): TextSpec[] =>
    content ? [{ role, content, maxH, align, factRefs, maxLines }] : [];
  const headRefs = spec.factRefs.filter((f) => f === 'name' || f === 'brand');
  const priceRefs = spec.factRefs.filter((f) => f.includes('price') || f === 'price');
  const bulletRefs = (spec.bullets ?? []).map((_, i) => spec.factRefs.filter((f) => f.startsWith('feature') || f.startsWith('point')).slice(i, i + 1));
  const background = b.background();
  const H = R.h;

  if (!vertical && spec.layout !== 'story') {
    // Landscape / square: image left, text column right.
    const colW = Math.round(R.w * 0.46);
    const imgR = { x: R.x, y: R.y, w: R.w - colW - g, h: R.h };
    const img = b.image(asset0, imgR);
    decor(b, ctx, img?.box);
    const textR = { x: R.x + R.w - colW, y: R.y, w: colW, h: R.h };
    const specs: TextSpec[] = [
      ...T('badge', spec.badge, H * 0.1, 'left'),
      ...T('headline', spec.headline, H * 0.4, 'left', headRefs),
      ...T('subline', spec.subline, H * 0.25, 'left'),
    ];
    if (spec.layout === 'price_reveal') specs.push(...T('price', findPrice(spec, ctx), H * 0.2, 'left', priceRefs));
    if (spec.layout === 'cta_end') specs.push(...T('cta', spec.cta, H * 0.15, 'left', spec.factRefs.includes('cta') ? ['cta'] : [], 1));
    const col = await b.column(specs, textR, 'center');
    if (spec.bullets?.length) await b.bullets(spec.bullets, { x: textR.x, y: col.bottom + g, w: colW, h: R.y + R.h - col.bottom - g }, bulletRefs);
    return finish(spec, ctx, b, background);
  }

  switch (spec.layout) {
    case 'product_hero': {
      const imgR = { x: R.x, y: R.y + H * 0.02, w: R.w, h: H * 0.6 };
      const img = b.image(asset0, imgR, { align: 'center' });
      decor(b, ctx, img?.box);
      const top = (img ? img.box.y + img.box.h : imgR.y + imgR.h) + g * 1.2;
      hairline(b, ctx, R.x, top - g * 0.6, 'center', R.w);
      await b.column([...T('headline', spec.headline, H * 0.22, 'center', headRefs), ...T('subline', spec.subline, H * 0.12, 'center')], { x: R.x, y: top, w: R.w, h: R.y + R.h - top }, 'top');
      break;
    }
    case 'text_hook': {
      const hasImg = !!asset0 && background.kind !== 'blurred_image';
      const textR = { x: R.x, y: R.y + H * 0.04, w: R.w, h: hasImg ? H * 0.5 : H * 0.86 };
      if (background.kind === 'blurred_image') b.shape('rect', { x: 0, y: 0, w: ctx.canvas.width, h: ctx.canvas.height }, st.colors.background, 0.55);
      const col = await b.column(
        [...T('badge', spec.badge, H * 0.08, 'left'), ...T('headline', spec.headline, H * 0.42, 'left', headRefs, 4), ...T('subline', spec.subline, H * 0.14, 'left')],
        textR,
        hasImg ? 'bottom' : 'center',
      );
      if (hasImg) {
        const imgR = { x: R.x + R.w * 0.12, y: col.bottom + g, w: R.w * 0.76, h: R.y + R.h - col.bottom - g };
        const img = b.image(asset0, imgR, { align: 'center' });
        decor(b, ctx, img?.box);
      }
      break;
    }
    case 'product_detail': {
      const imgR = { x: R.x, y: R.y, w: R.w, h: H * 0.64 };
      const img = b.image(asset0, imgR, { forceCard: true, align: 'top' });
      if (img && spec.badge) {
        await b.text({ role: 'badge', content: spec.badge, maxH: H * 0.08, align: 'left' }, { x: img.box.x + st.spacing.unit * 2, y: img.box.y + st.spacing.unit * 2, w: img.box.w * 0.8 }, 'fade');
      }
      const top = (img ? img.box.y + img.box.h : R.y + H * 0.64) + g;
      hairline(b, ctx, R.x, top, 'left', R.w);
      await b.column([...T('headline', spec.headline, H * 0.2, 'left', headRefs), ...T('subline', spec.subline, H * 0.12, 'left')], { x: R.x, y: top + g * 0.5, w: R.w, h: R.y + R.h - top - g * 0.5 }, 'top');
      break;
    }
    case 'feature_highlight':
    case 'bullet_list': {
      const head = await b.column([...T('badge', spec.badge, H * 0.07, 'left'), ...T('headline', spec.headline, H * 0.2, 'left', headRefs, 2)], { x: R.x, y: R.y, w: R.w, h: H * 0.3 }, 'top');
      const items = spec.bullets ?? [];
      // Reserve what the bullets really need (one line each, two at most), give the rest to the image.
      const lineH = st.type.body * 1.3 * 1.22 + (st.motion.easing === 'snappy' ? st.spacing.unit * 1.6 : 0);
      const listH = items.length ? Math.min(H * 0.4, items.length * (lineH + st.spacing.gap * 0.8) + lineH * 0.4) : 0;
      let imgBottom = head.bottom;
      if (asset0) {
        const imgR = { x: R.x, y: head.bottom + g * 0.6, w: R.w, h: R.y + R.h - head.bottom - g * 1.6 - listH };
        const img = b.image(asset0, imgR, { align: 'center' });
        decor(b, ctx, img?.box);
        imgBottom = img ? img.box.y + img.box.h : imgR.y + imgR.h;
      }
      if (items.length) await b.bullets(items, { x: R.x, y: imgBottom + g, w: R.w, h: R.y + R.h - imgBottom - g }, bulletRefs);
      else if (spec.subline) await b.column(T('subline', spec.subline, H * 0.14, 'left'), { x: R.x, y: imgBottom + g, w: R.w, h: R.y + R.h - imgBottom - g }, 'top');
      break;
    }
    case 'split': {
      const col = await b.column([...T('badge', spec.badge, H * 0.07, 'left'), ...T('headline', spec.headline, H * 0.24, 'left', headRefs), ...T('subline', spec.subline, H * 0.12, 'left')], { x: R.x, y: R.y, w: R.w * 0.92, h: H * 0.4 }, 'top');
      const panelY = col.bottom + g;
      const panel = { x: R.x + R.w * 0.16, y: panelY, w: ctx.canvas.width - (R.x + R.w * 0.16), h: R.y + R.h - panelY };
      if (st.motion.easing !== 'smooth') b.shape('rect', panel, st.colors.backgroundAlt, st.motion.easing === 'snappy' ? 0.5 : 0.7, { radius: st.radius.card, enter: b.enter('slide_left', 0) });
      else b.shape('rect', panel, st.colors.surface, 1, { radius: st.radius.card, enter: b.enter('fade', 0) });
      b.image(asset0, { x: panel.x + g * 0.6, y: panel.y + g * 0.6, w: panel.w - g * 1.2 - (ctx.canvas.width - R.x - R.w) * 0.5, h: panel.h - g * 1.2 }, { align: 'center' });
      break;
    }
    case 'price_reveal': {
      const imgR = { x: R.x + R.w * 0.1, y: R.y, w: R.w * 0.8, h: H * 0.44 };
      const img = b.image(asset0, imgR, { align: 'center' });
      decor(b, ctx, img?.box);
      const top = (img ? img.box.y + img.box.h : imgR.y + imgR.h) + g;
      const price = findPrice(spec, ctx);
      const old = spec.factRefs.includes('originalPrice') ? factValue(ctx, 'originalPrice') : undefined;
      const specs: TextSpec[] = [
        ...T('headline', spec.headline, H * 0.16, 'center', headRefs, 2),
        ...(old ? [{ role: 'old_price' as const, content: old, maxH: H * 0.06, align: 'center' as const, factRefs: ['originalPrice'], strike: true }] : []),
        ...T('price', price, H * 0.14, 'center', priceRefs, 1),
        ...T('subline', spec.subline, H * 0.1, 'center'),
      ];
      await b.column(specs, { x: R.x, y: top, w: R.w, h: R.y + R.h - top }, 'center', Math.round(g * 0.8), spec.motion.text === 'none' ? 'none' : st.motion.easing === 'snappy' ? 'pop' : 'slide_up');
      break;
    }
    case 'cta_end': {
      const imgR = { x: R.x + R.w * 0.18, y: R.y + H * 0.04, w: R.w * 0.64, h: H * 0.36 };
      const img = b.image(asset0, imgR, { align: 'center' });
      decor(b, ctx, img?.box);
      const top = (img ? img.box.y + img.box.h : R.y) + g * 1.4;
      const specs: TextSpec[] = [...T('headline', spec.headline, H * 0.22, 'center', headRefs), ...T('subline', spec.subline, H * 0.1, 'center'), ...T('cta', spec.cta, H * 0.12, 'center', spec.factRefs.includes('cta') ? ['cta'] : [], 1)];
      await b.column(specs, { x: R.x, y: top, w: R.w, h: R.y + R.h - top }, img ? 'top' : 'center', Math.round(g * 1.1));
      break;
    }
    case 'story': {
      b.image(asset0, { x: 0, y: 0, w: ctx.canvas.width, h: ctx.canvas.height }, { cover: true, enter: ctx.sceneIndex === 0 ? 'fade' : 'none' });
      const scrimH = Math.round(ctx.canvas.height * 0.62);
      b.shape('scrim', { x: 0, y: ctx.canvas.height - scrimH, w: ctx.canvas.width, h: scrimH }, '#000000', 0.78);
      const textR = { x: R.x, y: R.y + H * 0.45, w: R.w, h: H * 0.55 };
      // Text over a photo is always light.
      const before = b.elements.length;
      await b.column([...T('badge', spec.badge, H * 0.07, 'left'), ...T('headline', spec.headline, H * 0.3, 'left', headRefs, 3), ...T('subline', spec.subline, H * 0.14, 'left')], textR, 'bottom');
      for (const el of b.elements.slice(before)) if (el.type === 'text' && !el.plate) el.color = el.role === 'subline' ? '#e9e9e9' : '#ffffff';
      break;
    }
    case 'screenshot_focus': {
      const head = await b.column([...T('badge', spec.badge, H * 0.07, 'center'), ...T('headline', spec.headline, H * 0.18, 'center', headRefs, 2)], { x: R.x, y: R.y, w: R.w, h: H * 0.26 }, 'top');
      const imgR = { x: R.x, y: head.bottom + g * 0.5, w: R.w, h: R.y + R.h - head.bottom - g * (spec.subline ? 2.6 : 0.5) - (spec.subline ? st.type.subline * 1.4 : 0) };
      const img = b.image(asset0, imgR, { align: 'center', noCard: true });
      decor(b, ctx, img?.box);
      if (spec.subline) {
        const y = (img ? img.box.y + img.box.h : imgR.y + imgR.h) + g * 0.6;
        await b.column(T('subline', spec.subline, R.y + R.h - y, 'center'), { x: R.x, y, w: R.w, h: R.y + R.h - y }, 'top');
      }
      break;
    }
  }
  return finish(spec, ctx, b, background);
}

function factValue(ctx: LayoutContext, id: string) {
  return ctx.facts.find((f) => f.id === id)?.value;
}

function findPrice(spec: StoryboardScene, ctx: LayoutContext) {
  if (!spec.factRefs.includes('price')) return undefined;
  return factValue(ctx, 'price');
}

/** Centre the whole content group vertically when a layout leaves slack (balanced composition). */
function balance(spec: StoryboardScene, ctx: LayoutContext, elements: Element[]) {
  if (spec.layout === 'story' || spec.layout === 'text_hook') return;
  const R = contentRect(ctx);
  const isDecor = (e: Element) => e.type === 'shape' && (e.kind === 'blob' || e.kind === 'scrim' || (e.box.w >= ctx.canvas.width && e.box.h >= ctx.canvas.height));
  const content = elements.filter((e) => !isDecor(e) && !(e.type === 'image' && e.fit === 'cover'));
  if (!content.length) return;
  const top = Math.min(...content.map((e) => e.box.y));
  const bottom = Math.max(...content.map((e) => e.box.y + e.box.h));
  const slack = R.y + R.h - bottom;
  // Shift down by half the free space, but keep the group's top inside the content area.
  const shift = Math.round(Math.max(0, Math.min(slack / 2, R.y + R.h - bottom)) - Math.max(0, R.y - top));
  if (shift <= 2) return;
  for (const e of elements) if (!(e.type === 'shape' && e.box.w >= ctx.canvas.width && e.box.h >= ctx.canvas.height) && !(e.type === 'image' && e.fit === 'cover')) e.box.y += shift;
}

function finish(spec: StoryboardScene, ctx: LayoutContext, b: SceneBuilder, background: Background): Scene {
  balance(spec, ctx, b.elements);
  // Painter's order: shapes first (except scrims and line accents), then images, then scrim, then text.
  const rank = (e: Element) => (e.type === 'shape' ? (e.kind === 'scrim' ? 2 : e.kind === 'line' ? 3 : e.kind === 'rect' && e.box.w >= ctx.canvas.width && e.box.h >= ctx.canvas.height ? 0.5 : 0) : e.type === 'image' ? (e.fit === 'cover' ? -1 : 1) : 4);
  const elements = [...b.elements].sort((a, c) => rank(a) - rank(c));
  return {
    id: spec.id,
    purpose: spec.purpose,
    layout: spec.layout,
    startFrame: ctx.startFrame,
    durationFrames: ctx.durationFrames,
    background,
    elements,
    transitionOut: ctx.transitionOut,
  };
}
