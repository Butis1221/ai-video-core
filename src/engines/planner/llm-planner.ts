import { z } from 'zod';
import type { CreativePlanner, PlannerInput, PlannerOutput, RunContext } from '../../core/contracts/index.js';
import { EnterMotion, ImageMotion, LayoutType, ScenePurpose, Storyboard, TransitionType, CreativePlan, type StoryboardScene } from '../../core/domain/storyboard.js';
import { StylePresetName } from '../../core/domain/request.js';
import { unsupportedClaims, unsupportedNumbers } from '../../core/domain/facts.js';
import { CoreError } from '../../core/errors.js';
import { listOllamaModels, ollamaChat, unloadOllamaModel } from '../../providers/ollama/client.js';
import { PRESETS, presetMood } from '../style/presets.js';
import { TemplatePlanner } from './template-planner.js';
import { inferRole } from './assets-match.js';

/** What the LLM is allowed to decide: declarative choices from enums + short copy with fact ids. */
const LlmScene = z.object({
  purpose: ScenePurpose,
  layout: LayoutType,
  assetId: z.string().nullable().optional(),
  headline: z.string().max(90).nullable().optional(),
  subline: z.string().max(140).nullable().optional(),
  bullets: z.array(z.string().max(80)).max(4).nullable().optional(),
  voiceover: z.string().max(300),
  factRefs: z.array(z.string()).default([]),
  imageMotion: ImageMotion.nullable().optional(),
  textMotion: EnterMotion.nullable().optional(),
  transition: TransitionType.nullable().optional(),
  seconds: z.number().min(1).max(10).nullable().optional(),
});
const LlmPlan = z.object({
  objective: z.string().max(200),
  audience: z.string().max(120).nullable().optional(),
  style: StylePresetName,
  colorMood: z.enum(['dark', 'light', 'vivid']),
  pacing: z.enum(['slow', 'medium', 'fast']),
  textDensity: z.enum(['low', 'medium', 'high']),
  hook: z.string().max(90),
  keyMessages: z.array(z.string().max(120)).max(5),
  callToAction: z.string().max(60).nullable().optional(),
  scenes: z.array(LlmScene).min(2).max(8),
});
type LlmPlan = z.infer<typeof LlmPlan>;

const enumList = (e: { options: readonly string[] }) => e.options.join(' | ');

/** JSON schema passed to Ollama's structured output (`format`). Kept flat for small models. */
function jsonSchema(assetIds: string[], factIds: string[]) {
  const str = { type: 'string' };
  const en = (o: readonly string[]) => ({ type: 'string', enum: [...o] });
  return {
    type: 'object',
    required: ['objective', 'style', 'colorMood', 'pacing', 'textDensity', 'hook', 'keyMessages', 'scenes'],
    properties: {
      objective: str,
      audience: str,
      style: en(StylePresetName.options),
      colorMood: en(['dark', 'light', 'vivid']),
      pacing: en(['slow', 'medium', 'fast']),
      textDensity: en(['low', 'medium', 'high']),
      hook: str,
      keyMessages: { type: 'array', items: str },
      callToAction: str,
      scenes: {
        type: 'array',
        items: {
          type: 'object',
          required: ['purpose', 'layout', 'voiceover', 'factRefs'],
          properties: {
            purpose: en(ScenePurpose.options),
            layout: en(LayoutType.options),
            assetId: assetIds.length ? en(assetIds) : str,
            headline: str,
            subline: str,
            bullets: { type: 'array', items: str },
            voiceover: str,
            factRefs: { type: 'array', items: factIds.length ? en(factIds) : str },
            imageMotion: en(ImageMotion.options),
            textMotion: en(EnterMotion.options),
            transition: en(TransitionType.options),
            seconds: { type: 'number' },
          },
        },
      },
    },
  };
}

function buildPrompt(input: PlannerInput) {
  const { request, facts, assets } = input;
  const lang = request.language === 'vi-VN' ? 'Vietnamese (tiếng Việt có dấu)' : 'English';
  const sys = [
    'You are the creative director of a short vertical video. Reply with JSON only, matching the schema.',
    `Write every headline, subline, bullet and voiceover in ${lang}. Keep headlines under 7 words, voiceover sentences short.`,
    'FACT RULES: you may only state facts listed in FACTS. Put the id of every fact a scene states in factRefs.',
    'Never invent prices, numbers, discounts, reviews, rankings, warranties or personal experience. Do not write any number that is not in FACTS.',
    'You cannot see the images: choose assetId only from their role and description.',
    `Plan ${request.durationSeconds} seconds in total, about ${Math.round(request.durationSeconds / 3)} scenes; narration speed is about 3.5 words per second, so keep the total voiceover under ${Math.round(request.durationSeconds * 3)} words.`,
    request.contentType === 'product_marketing' ? 'End with a call to action. Show the price only with the price fact.' : 'This is not a shopping video: no prices, no shopping call to action.',
  ].join('\n');
  const user = [
    `CREATIVE BRIEF (user prompt): ${request.prompt}`,
    `CONTENT TYPE: ${request.contentType}`,
    `FACTS (id: value):\n${facts.map((f) => `- ${f.id}: ${f.value}`).join('\n') || '- (none)'}`,
    `IMAGES (id: role, orientation, description):\n${assets.map((a) => `- ${a.id}: ${inferRole(a)}, ${a.orientation}${a.isCutout ? ', transparent cut-out' : ''}${a.description ? `, "${a.description}"` : ''}`).join('\n')}`,
    `LAYOUTS: ${enumList(LayoutType)}`,
    `STYLES: premium (dark, elegant, slow), energetic (bright, bold, fast), minimal (clean, light, informative)`,
  ].join('\n\n');
  return { sys, user };
}

export interface LlmPlannerOptions {
  model?: string;
  numCtx?: number;
  timeoutMs?: number;
  maxRetries?: number;
  temperature?: number;
}

/**
 * Natural-language planner on a local LLM (Ollama, structured JSON output). The model makes
 * creative decisions; durations, safety rails and copy limits are enforced here. Any invalid or
 * unfaithful output is retried with the error, then the template planner takes over (DEGRADED).
 */
export class LocalLLMPlanner implements CreativePlanner {
  readonly id = 'ollama';
  private chosen?: string;
  constructor(private readonly opts: LlmPlannerOptions = {}) {}

  async available(ctx: RunContext) {
    try {
      const models = await listOllamaModels();
      const pref = this.opts.model ? [this.opts.model] : ctx.profile.llm.preferredModels;
      const names = models.map((m) => m.name);
      const hit = pref.find((p) => names.includes(p) || names.includes(`${p}:latest`)) ?? (this.opts.model ? undefined : names.find((n) => /qwen|gemma|llama|phi|mistral/i.test(n) && !/embed|vision|vl/i.test(n)));
      if (!hit) return { ok: false, reason: `no suitable model installed (have: ${names.join(', ') || 'none'}; want one of ${pref.join(', ')})` };
      this.chosen = hit;
      return { ok: true, model: hit };
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
  }

  /** Returns validation errors (empty when the plan is acceptable). */
  static audit(p: LlmPlan, input: PlannerInput): string[] {
    const errs: string[] = [];
    const assetIds = new Set(input.assets.map((a) => a.id));
    const factIds = new Set(input.facts.map((f) => f.id));
    const allow = [String(input.request.durationSeconds)];
    p.scenes.forEach((s, i) => {
      const where = `scenes[${i}]`;
      if (s.assetId && !assetIds.has(s.assetId)) errs.push(`${where}.assetId "${s.assetId}" does not exist`);
      for (const r of s.factRefs) if (!factIds.has(r)) errs.push(`${where}.factRefs "${r}" is not a fact id`);
      for (const [k, t] of Object.entries({ headline: s.headline, subline: s.subline, voiceover: s.voiceover, bullets: (s.bullets ?? []).join(' | ') })) {
        if (!t) continue;
        const nums = unsupportedNumbers(t, input.facts, allow);
        if (nums.length) errs.push(`${where}.${k} contains numbers not in FACTS: ${nums.join(', ')}`);
        const claims = unsupportedClaims(t, input.facts);
        if (claims.length) errs.push(`${where}.${k} makes an unsupported ${claims.join(', ')}`);
      }
      if (s.layout === 'price_reveal' && !s.factRefs.includes('price')) errs.push(`${where}: price_reveal must reference the price fact`);
      if (s.factRefs.includes('price') && !input.facts.some((f) => f.id === 'price')) errs.push(`${where}: no price fact exists`);
    });
    if (input.request.contentType !== 'product_marketing' && p.scenes.some((s) => s.layout === 'price_reveal')) errs.push('price_reveal is only allowed for product marketing');
    const words = p.scenes.reduce((n, s) => n + s.voiceover.split(/\s+/).filter(Boolean).length, 0);
    if (words > input.request.durationSeconds * 4.2) errs.push(`voiceover has ${words} words, too long for ${input.request.durationSeconds} s (max ${Math.round(input.request.durationSeconds * 3.5)})`);
    return errs;
  }

  async plan(input: PlannerInput, ctx: RunContext): Promise<PlannerOutput> {
    const avail = this.chosen ? { ok: true as const, model: this.chosen } : await this.available(ctx);
    if (!avail.ok || !this.chosen) throw new CoreError('provider', 'LLM_UNAVAILABLE', `Local LLM unavailable: ${'reason' in avail ? avail.reason : ''}`, { retryable: false });
    const model = this.chosen;
    const { sys, user } = buildPrompt(input);
    const schema = jsonSchema(input.assets.map((a) => a.id), input.facts.map((f) => f.id));
    const maxRetries = this.opts.maxRetries ?? ctx.profile.llm.maxRetries;
    const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
      { role: 'system', content: sys },
      { role: 'user', content: user },
    ];
    let lastErr = '';
    const stats: unknown[] = [];
    try {
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        ctx.onProgress?.({ stage: 'GENERATING_CREATIVE_PLAN', fraction: attempt / (maxRetries + 1), message: `${model} attempt ${attempt + 1}` });
        const res = await ollamaChat(
          { model, messages, format: schema, options: { num_ctx: this.opts.numCtx ?? ctx.profile.llm.numCtx, temperature: this.opts.temperature ?? 0.4, num_predict: 1800 }, keepAlive: '60s', think: /qwen3/i.test(model) ? false : undefined },
          { timeoutMs: this.opts.timeoutMs ?? ctx.profile.llm.timeoutMs, signal: ctx.signal },
        );
        stats.push(res.stats);
        let parsed: LlmPlan | undefined;
        try {
          const r = LlmPlan.safeParse(JSON.parse(res.content));
          if (!r.success) lastErr = r.error.issues.slice(0, 6).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
          else parsed = r.data;
        } catch (e) {
          lastErr = `invalid JSON: ${(e as Error).message}`;
        }
        if (parsed) {
          const errs = LocalLLMPlanner.audit(parsed, input);
          if (!errs.length) {
            ctx.logger.info('llm plan accepted', { model, attempt, stats });
            return this.toOutput(parsed, input, model);
          }
          lastErr = errs.slice(0, 8).join('; ');
        }
        ctx.logger.warn('llm plan rejected', { model, attempt, error: lastErr });
        messages.push({ role: 'assistant', content: res.content.slice(0, 4000) }, { role: 'user', content: `Your JSON was rejected: ${lastErr}. Fix these problems and reply with the full corrected JSON only.` });
      }
    } finally {
      await unloadOllamaModel(model); // free RAM before TTS / rendering
    }
    throw new CoreError('provider', 'LLM_OUTPUT_INVALID', `LLM plan failed validation after ${maxRetries + 1} attempts: ${lastErr}`, { details: { model, stats } });
  }

  /** Merge LLM decisions with deterministic timing/style rules from the template planner. */
  private async toOutput(p: LlmPlan, input: PlannerInput, model: string): Promise<PlannerOutput> {
    const base = await new TemplatePlanner().plan(input); // for intent cross-check + warnings
    const style = input.request.preferences.style ?? p.style;
    const T = PRESETS[style].transitions;
    const total = input.request.durationSeconds + (p.scenes.length - 1) * T.seconds;
    const wsum = p.scenes.reduce((s, x) => s + (x.seconds ?? 3), 0);
    const scenes: StoryboardScene[] = p.scenes.map((s, i) => {
      const last = i === p.scenes.length - 1;
      const tr = last ? 'cut' : s.transition && style === 'energetic' ? s.transition : T.default;
      return {
        id: `scene-${String(i + 1).padStart(2, '0')}`,
        purpose: s.purpose,
        targetSeconds: Number(Math.max(1.2, (total * (s.seconds ?? 3)) / wsum).toFixed(2)),
        layout: s.layout,
        background: style === 'minimal' ? 'solid' : s.layout === 'product_hero' || s.layout === 'price_reveal' ? (style === 'energetic' ? 'pattern' : 'spotlight') : i % 2 ? 'gradient' : 'solid',
        assetIds: s.assetId ? [s.assetId] : [],
        headline: s.headline ?? undefined,
        subline: s.subline ?? undefined,
        bullets: s.bullets ?? undefined,
        cta: s.layout === 'cta_end' ? (p.callToAction ?? undefined) : undefined,
        voiceover: input.request.preferences.voice === 'none' ? '' : s.voiceover,
        factRefs: s.factRefs,
        motion: { image: s.imageMotion ?? 'slow_zoom_in', text: s.textMotion ?? (style === 'energetic' ? 'pop' : 'slide_up') },
        transition: { type: tr, seconds: last ? 0 : T.seconds },
      };
    });
    const warnings = [...base.plan.warnings];
    if (base.plan.intent.style && base.plan.intent.style !== style) warnings.push(`LLM chose "${style}" while prompt keywords suggest "${base.plan.intent.style}".`);
    const colorMood = PRESETS[style].palettes[p.colorMood] ? p.colorMood : presetMood(style);
    const storyboard = Storyboard.parse({ schemaVersion: '1.0', scenes });
    const plan = CreativePlan.parse({
      schemaVersion: '1.0',
      objective: p.objective,
      audience: p.audience ?? undefined,
      contentStrategy: `${input.request.contentType} / ${scenes.map((s) => s.purpose).join(' → ')}`,
      style,
      colorMood,
      pacing: input.request.preferences.pace ?? p.pacing,
      textDensity: p.textDensity,
      narrationStyle: style === 'energetic' ? 'upbeat' : style === 'premium' ? 'calm' : 'clear',
      hook: p.hook,
      keyMessages: p.keyMessages,
      callToAction: p.callToAction ?? undefined,
      music: base.plan.music,
      factualReferences: [...new Set(scenes.flatMap((s) => s.factRefs))],
      intent: base.plan.intent,
      warnings,
      provider: { name: this.id, model, degraded: false },
    });
    return { plan, storyboard };
  }
}
