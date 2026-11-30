import { z } from 'zod';

export const ProfileName = z.enum(['LOW', 'BALANCED', 'HIGH', 'CUSTOM']);
export type ProfileName = z.infer<typeof ProfileName>;

export const HardwareProfileSchema = z.object({
  name: ProfileName,
  renderConcurrency: z.number().int().min(1).max(8),
  inferenceConcurrency: z.number().int().min(1).max(4),
  /** Short side x long side for 9:16 / 16:9; square uses the short side. */
  draft: z.object({ short: z.number().int(), long: z.number().int() }),
  final: z.object({ short: z.number().int(), long: z.number().int() }),
  fps: z.number().int().min(12).max(60),
  defaultDurationSeconds: z.number().min(5).max(60),
  maxDurationSeconds: z.number().min(5).max(120),
  x264Preset: z.enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']),
  finalCrf: z.number().int().min(14).max(30),
  llm: z.object({
    numCtx: z.number().int().min(512).max(32768),
    timeoutMs: z.number().int().min(5000),
    maxRetries: z.number().int().min(0).max(3),
    /** Candidate Ollama models, tried in order among the ones already installed. */
    preferredModels: z.array(z.string()),
  }),
  limits: z.object({
    maxImages: z.number().int().min(1).max(30),
    maxImageBytes: z.number().int(),
    maxImagePixels: z.number().int(),
    diskReserveGb: z.number().min(0),
    /** Refuse to download models when free disk is below this. */
    modelDownloadMinFreeGb: z.number().min(0),
  }),
  allowVisionModel: z.boolean(),
  /** Optional heavy effects (parallax, dynamic background). */
  optionalEffects: z.boolean(),
});
export type HardwareProfile = z.infer<typeof HardwareProfileSchema>;

const baseLimits = { maxImageBytes: 25 * 1024 * 1024, maxImagePixels: 40_000_000, diskReserveGb: 5, modelDownloadMinFreeGb: 10 };

export const PROFILES: Record<Exclude<ProfileName, 'CUSTOM'>, HardwareProfile> = {
  LOW: {
    name: 'LOW',
    renderConcurrency: 1,
    inferenceConcurrency: 1,
    draft: { short: 360, long: 640 },
    final: { short: 720, long: 1280 },
    fps: 24,
    defaultDurationSeconds: 15,
    maxDurationSeconds: 30,
    x264Preset: 'veryfast',
    finalCrf: 21,
    llm: { numCtx: 2048, timeoutMs: 120_000, maxRetries: 1, preferredModels: ['qwen3:1.7b', 'qwen3:0.6b', 'qwen2.5:1.5b', 'gemma3:1b', 'llama3.2:1b'] },
    limits: { ...baseLimits, maxImages: 6 },
    allowVisionModel: false,
    optionalEffects: false,
  },
  BALANCED: {
    name: 'BALANCED',
    renderConcurrency: 1,
    inferenceConcurrency: 1,
    draft: { short: 540, long: 960 },
    final: { short: 720, long: 1280 },
    fps: 30,
    defaultDurationSeconds: 15,
    maxDurationSeconds: 60,
    x264Preset: 'faster',
    finalCrf: 20,
    llm: { numCtx: 4096, timeoutMs: 120_000, maxRetries: 2, preferredModels: ['qwen3:4b', 'qwen2.5:3b', 'gemma3:4b', 'qwen3:1.7b', 'llama3.2:3b', 'qwen3:0.6b'] },
    limits: { ...baseLimits, maxImages: 10 },
    allowVisionModel: false,
    optionalEffects: true,
  },
  HIGH: {
    name: 'HIGH',
    renderConcurrency: 2,
    inferenceConcurrency: 1,
    draft: { short: 540, long: 960 },
    final: { short: 1080, long: 1920 },
    fps: 30,
    defaultDurationSeconds: 15,
    maxDurationSeconds: 120,
    x264Preset: 'medium',
    finalCrf: 19,
    llm: { numCtx: 8192, timeoutMs: 180_000, maxRetries: 2, preferredModels: ['qwen3:8b', 'qwen3:4b', 'gemma3:12b', 'qwen2.5:7b', 'qwen3:1.7b'] },
    limits: { ...baseLimits, maxImages: 20 },
    allowVisionModel: true,
    optionalEffects: true,
  },
};

/** Recommend a profile from RAM and CPU count. Benchmarks may override it (reports/hardware-report.json). */
export function recommendProfile(totalRamGb: number, cpus: number): Exclude<ProfileName, 'CUSTOM'> {
  if (totalRamGb <= 8.5 || cpus <= 4) return 'LOW';
  if (totalRamGb <= 16.5) return 'BALANCED';
  return 'HIGH';
}

export function resolveProfile(name: ProfileName | undefined, custom?: Partial<HardwareProfile>, fallback: Exclude<ProfileName, 'CUSTOM'> = 'LOW'): HardwareProfile {
  if (name === 'CUSTOM') {
    const base = PROFILES[fallback];
    return HardwareProfileSchema.parse({ ...base, ...custom, name: 'CUSTOM', llm: { ...base.llm, ...custom?.llm }, limits: { ...base.limits, ...custom?.limits } });
  }
  return PROFILES[name ?? fallback];
}

export type AspectRatio = '9:16' | '1:1' | '16:9';

export function canvasFor(profile: HardwareProfile, aspect: AspectRatio, quality: 'draft' | 'final') {
  const r = quality === 'draft' ? profile.draft : profile.final;
  if (aspect === '9:16') return { width: r.short, height: r.long, fps: profile.fps };
  if (aspect === '16:9') return { width: r.long, height: r.short, fps: profile.fps };
  return { width: r.short, height: r.short, fps: profile.fps };
}
