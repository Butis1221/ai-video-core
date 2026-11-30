import { z } from 'zod';

export const REQUEST_SCHEMA_VERSION = '1.0';

export const ContentType = z.enum(['product_marketing', 'product_review', 'app_intro', 'educational', 'storytelling', 'social', 'generic']);
export type ContentType = z.infer<typeof ContentType>;

export const Language = z.enum(['vi-VN', 'en-US']);
export type Language = z.infer<typeof Language>;

export const StylePresetName = z.enum(['premium', 'energetic', 'minimal']);
export type StylePresetName = z.infer<typeof StylePresetName>;

export const AssetRole = z.enum([
  'hero', 'front', 'side', 'back', 'detail', 'lifestyle', 'packaging', 'screenshot', 'diagram', 'illustration', 'other',
  // video / audio roles
  'talking', // a person speaking to camera about the product (A-roll)
  'unboxing',
  'demo', // product in use
  'closeup',
  'brand_clip', // footage supplied by the shop / brand
  'voice', // voice recording of the reviewer
]);
export type AssetRole = z.infer<typeof AssetRole>;

const idRe = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export const AssetInput = z.object({
  id: z.string().regex(idRe, 'id: letters, digits, "-" or "_" (max 64)'),
  type: z.enum(['image', 'video', 'audio']),
  path: z.string().min(1),
  description: z.string().max(300).optional(),
  role: AssetRole.optional(),
});
export type AssetInput = z.infer<typeof AssetInput>;

const FactValue = z.union([z.string().max(500), z.number(), z.array(z.string().max(300)).max(12)]);

/**
 * Factual source of truth. Known keys are typed; any other key becomes a fact too
 * (e.g. "warranty": "12 tháng"). Nothing outside this object may be stated as fact in the video.
 */
export const Information = z
  .object({
    name: z.string().max(120).optional(),
    brand: z.string().max(80).optional(),
    price: z.string().max(60).optional(),
    originalPrice: z.string().max(60).optional(),
    features: z.array(z.string().min(1).max(160)).max(12).optional(),
    description: z.string().max(600).optional(),
    callToAction: z.string().max(80).optional(),
    audience: z.string().max(200).optional(),
    /** Ordered points for educational / explainer content. */
    points: z.array(z.string().min(1).max(200)).max(10).optional(),
    /**
     * The reviewer's own, genuine experience in their words ("đeo 2 tiếng không đau tai").
     * Used for first-person lines only when no recording exists; never invented.
     */
    reviewNotes: z.array(z.string().min(1).max(300)).max(12).optional(),
    /** Who is reviewing (shown as a lower third if given), e.g. "Vũ · dùng 2 tuần". */
    reviewer: z.string().max(80).optional(),
  })
  .catchall(FactValue);
export type Information = z.infer<typeof Information>;

export const Preferences = z
  .object({
    voice: z.enum(['female', 'male', 'none', 'auto']).default('auto'),
    voiceId: z.string().optional(),
    /** Narration speed multiplier requested by the user (1 = provider default). */
    voiceSpeed: z.number().min(0.8).max(1.25).optional(),
    captions: z.boolean().default(true),
    music: z.boolean().default(false),
    /** Path to a music file the user owns. No music is downloaded automatically. */
    musicPath: z.string().optional(),
    quality: z.enum(['auto', 'draft', 'final']).default('auto'),
    style: StylePresetName.optional(),
    pace: z.enum(['slow', 'medium', 'fast']).optional(),
    renderer: z.enum(['auto', 'ffmpeg', 'hyperframes']).default('auto'),
    planner: z.enum(['auto', 'template', 'llm']).default('auto'),
    /** Narration audio supplied by the user (skips TTS). */
    narrationPath: z.string().optional(),
    platform: z.enum(['tiktok', 'reels', 'shorts', 'generic']).default('generic'),
  })
  .default({});
export type Preferences = z.infer<typeof Preferences>;

export const VideoGenerationRequest = z
  .object({
    schemaVersion: z.literal(REQUEST_SCHEMA_VERSION).default(REQUEST_SCHEMA_VERSION),
    prompt: z.string().trim().min(3, 'prompt is required').max(2000),
    contentType: ContentType.default('generic'),
    language: Language.default('vi-VN'),
    durationSeconds: z.number().min(5).max(120).default(15),
    aspectRatio: z.enum(['9:16', '1:1', '16:9']).default('9:16'),
    assets: z.array(AssetInput).min(1, 'at least one image, clip or recording is required').max(40),
    information: Information.default({}),
    preferences: Preferences,
  })
  .superRefine((r, ctx) => {
    const seen = new Set<string>();
    r.assets.forEach((a, i) => {
      if (seen.has(a.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['assets', i, 'id'], message: `duplicate asset id "${a.id}"` });
      seen.add(a.id);
    });
  });
export type VideoGenerationRequest = z.infer<typeof VideoGenerationRequest>;
export type VideoGenerationRequestInput = z.input<typeof VideoGenerationRequest>;

/** Human-readable Zod error list. */
export function formatZodError(err: z.ZodError): string[] {
  return err.issues.map((i) => `${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`);
}
