import type { CreativePlanner, PlannerInput, PlannerOutput, RunContext } from '../../core/contracts/index.js';
import { CreativePlan, Storyboard, type BackgroundStyle, type EnterMotion, type ImageMotion, type LayoutType, type Pacing, type ScenePurpose, type StoryboardScene, type TransitionType } from '../../core/domain/storyboard.js';
import type { StylePresetName } from '../../core/domain/request.js';
import { sha256 } from '../../infrastructure/filesystem/safe.js';
import { PRESETS, presetMood } from '../style/presets.js';
import { pickAsset, semanticScore } from './assets-match.js';
import { copyKit, factVal, factsOf, wordCount } from './copy.js';
import { extractIntent } from './intent.js';

interface Draft {
  purpose: ScenePurpose;
  layout: LayoutType;
  weight: number;
  asset?: { purpose: ScenePurpose; preferCutout?: boolean; allowReuse?: boolean; preferLandscape?: boolean };
  headline?: string;
  subline?: string;
  bullets?: string[];
  badge?: string;
  cta?: string;
  /** Voice options from longest to shortest ('' = silent scene). */
  voice: string[];
  /** Lower = dropped/shortened first when the narration is over budget. */
  priority: number;
  factRefs: string[];
  background?: BackgroundStyle;
  textMotion?: EnterMotion;
  imageMotion?: ImageMotion;
}

/** Spoken words per second for budgeting (measured on the vi-vais1000 voice at speed 1: ~4.3). */
const WORDS_PER_SECOND: Record<Pacing, number> = { slow: 3.4, medium: 3.8, fast: 4.1 };

export const TEMPLATE_PLANNER_VERSION = 'template-planner-7';

/**
 * Deterministic planner without an LLM. It adapts to contentType, style, pace, colour mood and
 * text density extracted from the prompt, and only states facts from `information`. It does not
 * claim to understand free-form instructions beyond those cues (reported in plan.intent.matched).
 */
export class TemplatePlanner implements CreativePlanner {
  readonly id = 'template';

  async available() {
    return { ok: true };
  }

  async plan(input: PlannerInput, _ctx?: RunContext, degradedReason?: string): Promise<PlannerOutput> {
    const { request, facts, assets } = input;
    const intent = extractIntent(request.prompt, request.preferences);
    const warnings = [...intent.warnings];
    const contentType = request.contentType;
    const style: StylePresetName = intent.style ?? (contentType === 'educational' || contentType === 'app_intro' ? 'minimal' : contentType === 'social' ? 'energetic' : 'premium');
    const pacing: Pacing = intent.pacing ?? (style === 'premium' ? 'slow' : style === 'energetic' ? 'fast' : 'medium');
    const colorMood = intent.colorMood && PRESETS[style].palettes[intent.colorMood] ? intent.colorMood : presetMood(style);
    if (intent.colorMood && !PRESETS[style].palettes[intent.colorMood]) warnings.push(`Colour mood "${intent.colorMood}" is not available for ${style}; using ${colorMood}.`);
    const textDensity = intent.textDensity ?? (style === 'premium' ? 'low' : style === 'energetic' ? 'medium' : 'high');
    let music = request.preferences.music ?? intent.music ?? false;
    if (music && !request.preferences.musicPath) {
      warnings.push('Music requested but no musicPath was given; no music is downloaded automatically, so the video has no music.');
      music = false;
    }
    const seed = parseInt(sha256(request.prompt + JSON.stringify(request.information)).slice(0, 6), 16);
    const kit = copyKit(request.language);
    const name = factVal(facts, 'name');
    const price = factVal(facts, 'price');
    const cta = factVal(facts, 'cta');
    const features = factsOf(facts, 'feature');
    const points = factsOf(facts, 'point');
    const description = factVal(facts, 'description');

    let drafts: Draft[];
    switch (contentType) {
      case 'product_marketing':
      case 'social':
        drafts = this.product(style, textDensity, { name, price, cta, features: features.map((f) => f.value), description, kit, seed, featureIds: features.map((f) => f.id), hasOldPrice: !!factVal(facts, 'originalPrice') });
        break;
      case 'app_intro':
        drafts = this.app(style, { name, cta, features: features.map((f) => f.value), featureIds: features.map((f) => f.id), description, kit, assetsCount: assets.length });
        break;
      case 'educational':
      case 'storytelling':
      case 'generic':
      default:
        drafts = this.explainer(style, { name, items: (points.length ? points : features).map((f) => f.value), itemIds: (points.length ? points : features).map((f) => f.id), description, cta, kit, seconds: request.durationSeconds, story: contentType === 'storytelling' });
    }

    // Images: Level 1 + Level 2 only (no vision model). Avoid repeats, keep hero shots for price/CTA.
    const used = new Map<string, number>();
    // Scenes with the strongest description match choose first, so a generic hook does not take
    // the one image that matches a specific feature.
    const sceneText = (d: Draft) => [d.headline, d.subline, ...(d.bullets ?? []), d.voice[0]].filter(Boolean).join(' ');
    const strength = drafts.map((d) => (['hook', 'intro', 'price', 'cta', 'outro'].includes(d.purpose) ? 0 : Math.max(0, ...assets.map((a) => semanticScore(sceneText(d), a, assets)))));
    const pickOrder = drafts.map((_, i) => i).sort((a, b) => strength[b]! - strength[a]! || a - b);
    const assetFor: (string | undefined)[] = drafts.map(() => undefined);
    for (const i of pickOrder) {
      const d = drafts[i]!;
      if (d.asset) assetFor[i] = pickAsset(assets, d.asset.purpose, used, { ...d.asset, text: sceneText(d) });
    }
    // Greedy picks can swap two images; re-assign the images chosen for content scenes so the total
    // description match is maximal (exhaustive for <= 7 scenes).
    const content = drafts.map((_, i) => i).filter((i) => assetFor[i] && strength[i]! > 0);
    if (content.length > 1 && content.length <= 7) {
      const pool = content.map((i) => assetFor[i]!);
      const score = (i: number, id: string) => semanticScore(sceneText(drafts[i]!), assets.find((a) => a.id === id)!, assets);
      let best = { total: -1, perm: pool };
      const permute = (rest: string[], acc: string[]) => {
        if (!rest.length) {
          const total = acc.reduce((t, id, k) => t + score(content[k]!, id), 0);
          if (total > best.total + 1e-9) best = { total, perm: acc };
          return;
        }
        rest.forEach((id, k) => permute([...rest.slice(0, k), ...rest.slice(k + 1)], [...acc, id]));
      };
      permute(pool, []);
      content.forEach((i, k) => (assetFor[i] = best.perm[k]));
    }

    // Narration budget: shorten low-priority scenes first, never drop facts the user must hear (price).
    const T = PRESETS[style].transitions;
    const totalTrans = (drafts.length - 1) * T.seconds;
    const pads = drafts.length * (pacing === 'fast' ? 0.55 : 0.75);
    const budgetWords = Math.max(8, Math.floor((request.durationSeconds - pads + totalTrans * 0.3) * WORDS_PER_SECOND[pacing] * 0.85));
    const level = drafts.map(() => 0);
    const words = () => drafts.reduce((s, d, i) => s + wordCount(d.voice[level[i]!] ?? ''), 0);
    const order = drafts.map((_, i) => i).sort((a, b) => drafts[a]!.priority - drafts[b]!.priority);
    let guard = 0;
    while (words() > budgetWords && guard++ < 50) {
      const i = order.find((k) => level[k]! < drafts[k]!.voice.length - 1);
      if (i === undefined) break;
      level[i]!++;
      order.sort((a, b) => drafts[a]!.priority + level[a]! * 3 - (drafts[b]!.priority + level[b]! * 3));
    }
    if (words() > budgetWords) warnings.push(`Narration (${words()} words) is above the ${budgetWords}-word budget for ${request.durationSeconds} s; the video will run longer rather than cut speech.`);

    // Durations: weights scaled so that sum(target) - transitions = requested duration.
    const wsum = drafts.reduce((s, d) => s + d.weight, 0);
    const motionCycle: ImageMotion[] = style === 'minimal' ? ['slow_zoom_in', 'none'] : style === 'energetic' ? ['slow_zoom_in', 'slow_zoom_out', 'float'] : ['slow_zoom_in', 'slow_zoom_out'];
    const scenes: StoryboardScene[] = drafts.map((d, i) => {
      const last = i === drafts.length - 1;
      const tr: TransitionType = last ? 'cut' : style === 'energetic' ? T.alternates[i % T.alternates.length]! : T.default;
      const target = Math.max(1.2, ((request.durationSeconds + totalTrans) * d.weight) / wsum);
      return {
        id: `scene-${String(i + 1).padStart(2, '0')}`,
        purpose: d.purpose,
        targetSeconds: Number(target.toFixed(2)),
        layout: d.layout,
        background: d.background ?? defaultBackground(style, d.layout, i),
        assetIds: assetFor[i] ? [assetFor[i]!] : [],
        headline: d.headline,
        subline: d.subline,
        bullets: d.bullets,
        badge: d.badge,
        cta: d.cta,
        voiceover: d.voice[level[i]!] ?? '',
        factRefs: d.factRefs,
        motion: { image: d.imageMotion ?? motionCycle[i % motionCycle.length]!, text: d.textMotion ?? (style === 'energetic' ? 'pop' : style === 'premium' ? 'slide_up' : 'fade') },
        transition: { type: tr, seconds: last ? 0 : T.seconds },
      };
    });
    if (request.preferences.voice === 'none') for (const s of scenes) s.voiceover = '';

    const storyboard = Storyboard.parse({ schemaVersion: '1.0', scenes });
    const plan = CreativePlan.parse({
      schemaVersion: '1.0',
      objective: objectiveFor(contentType, request.language),
      audience: intent.audience ?? factVal(facts, 'audience'),
      contentStrategy: `${contentType} / ${drafts.map((d) => d.purpose).join(' → ')}`,
      style,
      colorMood,
      pacing,
      textDensity,
      narrationStyle: style === 'energetic' ? 'upbeat, short sentences' : style === 'premium' ? 'calm, few words' : 'clear, informative',
      hook: scenes[0]?.headline ?? '',
      keyMessages: scenes.map((s) => s.headline).filter((h): h is string => !!h),
      callToAction: drafts.find((d) => d.cta)?.cta,
      music,
      factualReferences: [...new Set(scenes.flatMap((s) => s.factRefs))],
      intent,
      warnings,
      provider: { name: this.id, degraded: !!degradedReason, reason: degradedReason },
    });
    return { plan, storyboard };
  }

  private product(style: StylePresetName, density: 'low' | 'medium' | 'high', c: { name?: string; price?: string; cta?: string; features: string[]; featureIds: string[]; description?: string; kit: ReturnType<typeof copyKit>; seed: number; hasOldPrice: boolean }): Draft[] {
    const { kit, name, price, features } = c;
    const hook = kit.hook(style, name, c.seed, features);
    const intro = kit.intro(name, features, c.description);
    const nameRef = name ? ['name'] : [];
    const ctaText = c.cta ?? kit.defaultShopCta;
    const ctaRefs = c.cta ? ['cta'] : [];
    const priceRefs = price ? ['price', ...(c.hasOldPrice ? ['originalPrice'] : [])] : [];
    const fv = kit.featureVoice(features);
    const detailFeature = features[features.length - 1];
    const drafts: Draft[] = [];
    if (style === 'energetic') {
      drafts.push({ purpose: 'hook', layout: 'text_hook', weight: 2.2, asset: { purpose: 'hook', preferCutout: true }, headline: hook.headline, voice: [hook.voice, hook.voiceShort, ''], priority: 3, factRefs: nameRef, background: 'pattern' });
      drafts.push({ purpose: 'intro', layout: 'product_hero', weight: 2.4, asset: { purpose: 'intro', preferCutout: true, allowReuse: true }, headline: name, subline: features.slice(0, 2).join(' • ') || undefined, voice: [intro.voice, intro.voiceShort, ''], priority: 2, factRefs: [...nameRef, ...c.featureIds.slice(0, 2)] });
      if (features.length) drafts.push({ purpose: 'feature', layout: 'feature_highlight', weight: 3.4, asset: { purpose: 'feature' }, headline: kit.featureTitle(style, Math.min(3, features.length)), bullets: features.slice(0, 3), voice: [fv.voice, fv.voiceShort], priority: 6, factRefs: c.featureIds.slice(0, 3), background: 'pattern' });
      if (detailFeature) drafts.push({ purpose: 'detail', layout: 'product_detail', weight: 2.2, asset: { purpose: 'detail' }, headline: detailFeature, badge: kit.detailBadge, voice: [kit.detailVoice(detailFeature), ''], priority: 1, factRefs: [c.featureIds[c.featureIds.length - 1]!] });
      if (price) drafts.push({ purpose: 'price', layout: 'price_reveal', weight: 2.4, asset: { purpose: 'price', preferCutout: true, allowReuse: true }, headline: name, voice: [kit.priceVoice(price, style)], priority: 9, factRefs: [...nameRef, ...priceRefs], background: 'pattern' });
      drafts.push({ purpose: 'cta', layout: 'cta_end', weight: 1.8, asset: { purpose: 'cta', preferCutout: true, allowReuse: true }, headline: name, cta: ctaText, voice: [kit.ctaVoice(ctaText), ''], priority: 4, factRefs: [...nameRef, ...ctaRefs] });
      return drafts;
    }
    if (style === 'premium') {
      drafts.push({ purpose: 'hook', layout: 'product_hero', weight: 3, asset: { purpose: 'hook', preferCutout: true }, headline: hook.headline, subline: hook.subline, voice: [hook.voice, hook.voiceShort, ''], priority: 3, factRefs: [...nameRef, ...(hook.subline ? c.featureIds.slice(0, 2) : [])], background: 'spotlight', textMotion: 'text_reveal', imageMotion: 'slow_zoom_out' });
      if (detailFeature) drafts.push({ purpose: 'detail', layout: 'product_detail', weight: 3, asset: { purpose: 'detail' }, headline: detailFeature, badge: kit.detailBadge, voice: [kit.detailVoice(detailFeature), ''], priority: 2, factRefs: [c.featureIds[c.featureIds.length - 1]!], background: 'solid' });
      if (features.length > 1 || density !== 'low') drafts.push({ purpose: 'feature', layout: 'split', weight: 3.2, asset: { purpose: 'feature', preferLandscape: true }, headline: features.slice(0, 2).join(' · '), subline: c.description, voice: [fv.voice, fv.voiceShort], priority: 5, factRefs: c.featureIds.slice(0, 2), background: 'gradient' });
      if (price) drafts.push({ purpose: 'price', layout: 'price_reveal', weight: 3.2, asset: { purpose: 'price', preferCutout: true, allowReuse: true }, headline: name, voice: [kit.priceVoice(price, style)], priority: 9, factRefs: [...nameRef, ...priceRefs], background: 'spotlight' });
      drafts.push({ purpose: 'cta', layout: 'cta_end', weight: 2.4, asset: price ? undefined : { purpose: 'cta', preferCutout: true, allowReuse: true }, headline: name, cta: ctaText, voice: [kit.ctaVoice(ctaText), ''], priority: 4, factRefs: [...nameRef, ...ctaRefs], background: 'solid' });
      return drafts;
    }
    // minimal: information first, clean pacing.
    drafts.push({ purpose: 'intro', layout: 'product_hero', weight: 3, asset: { purpose: 'intro', preferCutout: true }, headline: name ?? hook.headline, subline: c.description ?? features.slice(0, 2).join(' · '), voice: [intro.voice, hook.voice, hook.voiceShort], priority: 4, factRefs: [...nameRef, ...(c.description ? ['description'] : c.featureIds.slice(0, 2))], background: 'solid' });
    if (features.length) drafts.push({ purpose: 'feature', layout: 'feature_highlight', weight: 4, asset: { purpose: 'feature' }, headline: kit.featureTitle(style, features.length), bullets: features.slice(0, 4), voice: [fv.voice, fv.voiceShort], priority: 7, factRefs: c.featureIds.slice(0, 4), background: 'solid' });
    if (detailFeature) drafts.push({ purpose: 'detail', layout: 'product_detail', weight: 2.6, asset: { purpose: 'detail' }, headline: detailFeature, badge: kit.detailBadge, voice: [kit.detailVoice(detailFeature), ''], priority: 2, factRefs: [c.featureIds[c.featureIds.length - 1]!], background: 'solid' });
    if (price) drafts.push({ purpose: 'price', layout: 'price_reveal', weight: 2.6, asset: { purpose: 'price', preferCutout: true, allowReuse: true }, headline: name, subline: kit.priceSub, voice: [kit.priceVoice(price, style)], priority: 9, factRefs: [...nameRef, ...priceRefs], background: 'solid' });
    drafts.push({ purpose: 'cta', layout: 'cta_end', weight: 2, headline: name, cta: ctaText, voice: [kit.ctaVoice(ctaText), ''], priority: 3, factRefs: [...nameRef, ...ctaRefs], background: 'solid' });
    return drafts;
  }

  private app(style: StylePresetName, c: { name?: string; cta?: string; features: string[]; featureIds: string[]; description?: string; kit: ReturnType<typeof copyKit>; assetsCount: number }): Draft[] {
    const { kit } = c;
    const hook = kit.appHook(c.name);
    const nameRef = c.name ? ['name'] : [];
    const drafts: Draft[] = [{ purpose: 'hook', layout: 'text_hook', weight: 2.2, asset: { purpose: 'explain' }, headline: hook.headline, subline: c.description, voice: [c.description ? `${hook.voice} ${c.description.replace(/\.?$/, '.')}` : hook.voice, hook.voice], priority: 3, factRefs: [...nameRef, ...(c.description ? ['description'] : [])], background: style === 'energetic' ? 'pattern' : 'gradient' }];
    const shown = Math.min(c.features.length, Math.max(1, c.assetsCount), 3);
    for (let i = 0; i < shown; i++) {
      drafts.push({ purpose: 'feature', layout: 'screenshot_focus', weight: 3, asset: { purpose: 'explain', allowReuse: c.assetsCount < shown }, headline: c.features[i], badge: kit.stepBadge(i + 1), voice: [`${c.features[i]!.replace(/\.?$/, '.')}`], priority: 6 - i, factRefs: [c.featureIds[i]!], imageMotion: 'slow_zoom_in' });
    }
    if (c.cta) drafts.push({ purpose: 'cta', layout: 'cta_end', weight: 2, headline: c.name, cta: c.cta, voice: [kit.ctaVoice(c.cta), ''], priority: 4, factRefs: [...nameRef, 'cta'], background: 'gradient' });
    else drafts.push({ purpose: 'outro', layout: 'bullet_list', weight: 2.4, headline: c.name ?? kit.summaryTitle, bullets: c.features.slice(0, 3), voice: [kit.outro(c.name).voice, ''], priority: 1, factRefs: [...nameRef, ...c.featureIds.slice(0, 3)] });
    return drafts;
  }

  private explainer(style: StylePresetName, c: { name?: string; items: string[]; itemIds: string[]; description?: string; cta?: string; kit: ReturnType<typeof copyKit>; seconds: number; story: boolean }): Draft[] {
    const { kit } = c;
    const hook = kit.eduHook(c.name, Math.round(c.seconds));
    const nameRef = c.name ? ['name'] : [];
    const drafts: Draft[] = [{ purpose: 'hook', layout: 'text_hook', weight: 2.2, asset: { purpose: 'story', preferLandscape: true }, headline: hook.headline, badge: c.story ? undefined : hook.badge, voice: [hook.voice, ''], priority: 3, factRefs: nameRef, background: 'blurred_image' }];
    const items = c.items.slice(0, 4);
    items.forEach((it, i) =>
      drafts.push({ purpose: c.story ? 'story' : 'explain', layout: c.story ? 'story' : 'product_hero', weight: 3, asset: { purpose: c.story ? 'story' : 'explain', allowReuse: true }, headline: it, badge: c.story ? undefined : kit.stepBadge(i + 1), voice: [it.replace(/\.?$/, '.')], priority: 8 - i, factRefs: [c.itemIds[i]!], imageMotion: c.story ? 'slow_zoom_in' : 'none', background: style === 'minimal' ? 'solid' : undefined }),
    );
    if (items.length >= 3 && !c.story) drafts.push({ purpose: 'summary', layout: 'bullet_list', weight: 2.6, headline: kit.summaryTitle, bullets: items.map((s) => (s.length > 34 ? s.slice(0, 34).replace(/\s+\S*$/, '') + '…' : s)), voice: [kit.summaryVoice, ''], priority: 1, factRefs: c.itemIds.slice(0, items.length) });
    if (c.cta) drafts.push({ purpose: 'cta', layout: 'cta_end', weight: 1.8, headline: c.name, cta: c.cta, voice: [kit.ctaVoice(c.cta), ''], priority: 2, factRefs: [...nameRef, 'cta'] });
    return drafts;
  }
}

function defaultBackground(style: StylePresetName, layout: LayoutType, i: number): BackgroundStyle {
  if (style === 'minimal') return 'solid';
  if (style === 'energetic') return i % 2 === 0 ? 'pattern' : 'gradient';
  return layout === 'product_hero' || layout === 'price_reveal' ? 'spotlight' : i % 2 ? 'gradient' : 'solid';
}

function objectiveFor(t: string, lang: string) {
  const vi = lang === 'vi-VN';
  switch (t) {
    case 'product_marketing':
      return vi ? 'Giới thiệu sản phẩm và dẫn người xem tới hành động mua' : 'Introduce the product and drive a purchase action';
    case 'app_intro':
      return vi ? 'Giới thiệu các tính năng chính của ứng dụng' : 'Show the main features of the app';
    case 'educational':
      return vi ? 'Giải thích kiến thức ngắn gọn, dễ hiểu' : 'Explain a topic briefly and clearly';
    case 'storytelling':
      return vi ? 'Kể một câu chuyện ngắn bằng hình ảnh' : 'Tell a short visual story';
    default:
      return vi ? 'Truyền tải nội dung chính ngắn gọn' : 'Deliver the key message briefly';
  }
}
