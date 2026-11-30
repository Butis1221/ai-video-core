import { z } from 'zod';
import { StylePresetName } from './request.js';

export const ScenePurpose = z.enum(['hook', 'intro', 'feature', 'detail', 'price', 'cta', 'story', 'explain', 'summary', 'outro']);
export type ScenePurpose = z.infer<typeof ScenePurpose>;

export const LayoutType = z.enum([
  'product_hero',
  'product_detail',
  'feature_highlight',
  'text_hook',
  'split',
  'price_reveal',
  'cta_end',
  'story',
  'screenshot_focus',
  'bullet_list',
]);
export type LayoutType = z.infer<typeof LayoutType>;

export const ImageMotion = z.enum(['none', 'slow_zoom_in', 'slow_zoom_out', 'pan_left', 'pan_right', 'float']);
export type ImageMotion = z.infer<typeof ImageMotion>;

export const EnterMotion = z.enum(['none', 'fade', 'slide_up', 'slide_left', 'scale_in', 'pop', 'text_reveal', 'stagger']);
export type EnterMotion = z.infer<typeof EnterMotion>;

export const TransitionType = z.enum(['cut', 'fade', 'slide_left', 'slide_up', 'wipe_left', 'zoom']);
export type TransitionType = z.infer<typeof TransitionType>;

export const BackgroundStyle = z.enum(['solid', 'gradient', 'spotlight', 'blurred_image', 'pattern']);
export type BackgroundStyle = z.infer<typeof BackgroundStyle>;

export const Pacing = z.enum(['slow', 'medium', 'fast']);
export type Pacing = z.infer<typeof Pacing>;

export const StoryboardScene = z.object({
  id: z.string().regex(/^scene-\d{2}$/),
  purpose: ScenePurpose,
  /** Planned duration; the final timing comes from the narration (ALIGNING_TIMELINE). */
  targetSeconds: z.number().min(0.8).max(20),
  layout: LayoutType,
  background: BackgroundStyle,
  assetIds: z.array(z.string()).max(3),
  headline: z.string().max(90).optional(),
  subline: z.string().max(140).optional(),
  bullets: z.array(z.string().max(80)).max(4).optional(),
  badge: z.string().max(40).optional(),
  /** Call-to-action button text (cta_end). */
  cta: z.string().max(40).optional(),
  /** Text spoken by the voice. Captions show it as written; TTS reads a normalised copy. */
  voiceover: z.string().max(400),
  /** Fact ids this scene states (price, feature:0...). Used by the factual validator. */
  factRefs: z.array(z.string()),
  motion: z.object({ image: ImageMotion, text: EnterMotion }),
  transition: z.object({ type: TransitionType, seconds: z.number().min(0).max(1.5) }),
});
export type StoryboardScene = z.infer<typeof StoryboardScene>;

export const Storyboard = z.object({
  schemaVersion: z.literal('1.0').default('1.0'),
  scenes: z.array(StoryboardScene).min(1).max(12),
});
export type Storyboard = z.infer<typeof Storyboard>;

export const IntentSignals = z.object({
  style: StylePresetName.optional(),
  styleScores: z.record(z.number()),
  pacing: Pacing.optional(),
  colorMood: z.enum(['dark', 'light', 'vivid']).optional(),
  textDensity: z.enum(['low', 'medium', 'high']).optional(),
  music: z.boolean().optional(),
  voiceGender: z.enum(['female', 'male']).optional(),
  audience: z.string().optional(),
  matched: z.array(z.string()),
});
export type IntentSignals = z.infer<typeof IntentSignals>;

export const CreativePlan = z.object({
  schemaVersion: z.literal('1.0').default('1.0'),
  objective: z.string(),
  audience: z.string().optional(),
  contentStrategy: z.string(),
  style: StylePresetName,
  colorMood: z.enum(['dark', 'light', 'vivid']),
  pacing: Pacing,
  textDensity: z.enum(['low', 'medium', 'high']),
  narrationStyle: z.string(),
  hook: z.string(),
  keyMessages: z.array(z.string()),
  callToAction: z.string().optional(),
  music: z.boolean(),
  factualReferences: z.array(z.string()),
  intent: IntentSignals,
  warnings: z.array(z.string()),
  provider: z.object({ name: z.string(), model: z.string().optional(), degraded: z.boolean(), reason: z.string().optional() }),
});
export type CreativePlan = z.infer<typeof CreativePlan>;
