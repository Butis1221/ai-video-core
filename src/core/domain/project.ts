import { z } from 'zod';
import { EnterMotion, ImageMotion, LayoutType, ScenePurpose, TransitionType } from './storyboard.js';

/**
 * VideoProject: the renderer-independent intermediate representation and the source of truth of a
 * video. All timing is in integer frames at `canvas.fps`; all geometry in canvas pixels.
 *
 * Timeline convention: a scene's `transitionOut` overlaps the first frames of the next scene, so
 *   next.startFrame = scene.startFrame + scene.durationFrames - scene.transitionOut.durationFrames
 *   totalFrames     = last.startFrame + last.durationFrames
 */
export const PROJECT_SCHEMA_VERSION = '1.0';

export const Box = z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() });
export type Box = z.infer<typeof Box>;

export const EnterAnimation = z.object({
  preset: EnterMotion,
  delayFrames: z.number().int().min(0),
  durationFrames: z.number().int().min(0),
});
export type EnterAnimation = z.infer<typeof EnterAnimation>;

export const ImageElement = z.object({
  id: z.string(),
  type: z.literal('image'),
  assetId: z.string(),
  box: Box,
  fit: z.enum(['contain', 'cover']),
  radius: z.number().min(0).default(0),
  shadow: z.boolean().default(false),
  /** Draw the photo as a card (rounded, shadow) instead of free-floating; used for non-cutout photos. */
  card: z.boolean().default(false),
  enter: EnterAnimation,
  motion: z.object({ preset: ImageMotion, intensity: z.number().min(0).max(0.3) }),
});
export type ImageElement = z.infer<typeof ImageElement>;

export const TextRole = z.enum(['headline', 'subline', 'body', 'bullet', 'badge', 'price', 'old_price', 'cta', 'label']);
export type TextRole = z.infer<typeof TextRole>;

export const TextElement = z.object({
  id: z.string(),
  type: z.literal('text'),
  role: TextRole,
  content: z.string().min(1).max(200),
  box: Box,
  align: z.enum(['left', 'center', 'right']),
  font: z.object({ family: z.string(), file: z.string(), weight: z.number().int(), sizePx: z.number().positive(), lineHeight: z.number().positive(), letterSpacingEm: z.number(), uppercase: z.boolean() }),
  color: z.string(),
  /** Optional pill / plate behind the text. */
  plate: z.object({ color: z.string(), radius: z.number().min(0), paddingX: z.number().min(0), paddingY: z.number().min(0) }).optional(),
  strike: z.boolean().default(false),
  enter: EnterAnimation,
  factRefs: z.array(z.string()).default([]),
});
export type TextElement = z.infer<typeof TextElement>;

/** A segment of a source clip placed on the canvas (real footage). */
export const VideoElement = z.object({
  id: z.string(),
  type: z.literal('video'),
  assetId: z.string(),
  /** Where the segment starts in the source clip (seconds); length = scene length. */
  inSeconds: z.number().min(0),
  box: Box,
  /** cover = fill and crop; contain = letterbox on the scene background; blurfill = contain over a blurred copy. */
  fit: z.enum(['cover', 'contain', 'blurfill']),
  /** Constant punch-in (1 = none). Alternating 1.0 / 1.08 hides jump cuts in talking footage. */
  zoom: z.number().min(1).max(1.6).default(1),
  /** Focus point for cover crops (0..1 of the source frame). */
  focusX: z.number().min(0).max(1).default(0.5),
  focusY: z.number().min(0).max(1).default(0.42),
  radius: z.number().min(0).default(0),
  enter: EnterAnimation,
  motion: z.object({ preset: ImageMotion, intensity: z.number().min(0).max(0.3) }),
});
export type VideoElement = z.infer<typeof VideoElement>;

export const ShapeElement = z.object({
  id: z.string(),
  type: z.literal('shape'),
  kind: z.enum(['rect', 'circle', 'line', 'blob', 'scrim']),
  box: Box,
  color: z.string(),
  opacity: z.number().min(0).max(1),
  radius: z.number().min(0).default(0),
  blur: z.number().min(0).default(0),
  enter: EnterAnimation,
});
export type ShapeElement = z.infer<typeof ShapeElement>;

export const Element = z.discriminatedUnion('type', [ImageElement, VideoElement, TextElement, ShapeElement]);
export type Element = z.infer<typeof Element>;

export const Background = z.object({
  kind: z.enum(['solid', 'gradient', 'spotlight', 'blurred_image', 'pattern']),
  colors: z.array(z.string()).min(1).max(3),
  angleDeg: z.number().default(160),
  assetId: z.string().optional(),
  pattern: z.enum(['dots', 'grid', 'diagonal']).optional(),
});
export type Background = z.infer<typeof Background>;

export const Scene = z.object({
  id: z.string(),
  purpose: ScenePurpose,
  layout: LayoutType,
  startFrame: z.number().int().min(0),
  durationFrames: z.number().int().positive(),
  background: Background,
  elements: z.array(Element),
  transitionOut: z.object({ type: TransitionType, durationFrames: z.number().int().min(0) }).optional(),
});
export type Scene = z.infer<typeof Scene>;

export const ProjectAsset = z.object({
  id: z.string(),
  kind: z.enum(['image', 'video', 'audio']).default('image'),
  /** Normalised media inside the job workspace (image: PNG/JPEG; video: CFR H.264 proxy; audio: WAV). */
  path: z.string(),
  /** Video / audio length in seconds. */
  durationSeconds: z.number().optional(),
  /** Extracted 48 kHz audio of a clip or recording (speech source). */
  audioPath: z.string().optional(),
  sourcePath: z.string(),
  sha256: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  hasAlpha: z.boolean(),
  /** Alpha channel actually used (transparent background cut-out). */
  isCutout: z.boolean(),
  dominantColor: z.string(),
  role: z.string().optional(),
  description: z.string().optional(),
});
export type ProjectAsset = z.infer<typeof ProjectAsset>;

export const AudioTrack = z.object({
  id: z.string(),
  /** narration = TTS / supplied narration; speech = a cut from a real recording; music; source = clip sound. */
  kind: z.enum(['narration', 'speech', 'music', 'source']),
  path: z.string(),
  /** Offset into the source file (cuts from a longer recording). */
  sourceInSeconds: z.number().min(0).default(0),
  /** Short fades at both ends to avoid clicks at jump cuts. */
  fadeMs: z.number().min(0).max(500).default(0),
  startFrame: z.number().int().min(0),
  durationFrames: z.number().int().positive(),
  volume: z.number().min(0).max(2),
  sceneId: z.string().optional(),
  /** Duck this track under narration (music only). */
  duck: z.boolean().default(false),
});
export type AudioTrack = z.infer<typeof AudioTrack>;

export const CaptionWord = z.object({ startFrame: z.number().int().min(0), endFrame: z.number().int().positive(), text: z.string() });
export const CaptionCue = z.object({
  startFrame: z.number().int().min(0),
  endFrame: z.number().int().positive(),
  text: z.string().min(1),
  sceneId: z.string().optional(),
  /** Word timing from speech recognition (granularity 'word'): enables the active-word highlight. */
  words: z.array(CaptionWord).optional(),
});
export type CaptionCue = z.infer<typeof CaptionCue>;

export const CaptionTrack = z.object({
  id: z.string(),
  /** 'phrase' timing is estimated from measured audio length, not word-aligned. */
  granularity: z.enum(['phrase', 'word']),
  /** script = text we wrote (fact-checked); speech = what the reviewer actually said (flagged, not rewritten). */
  source: z.enum(['script', 'speech']).default('script'),
  cues: z.array(CaptionCue),
  style: z.object({
    fontFamily: z.string(),
    fontFile: z.string(),
    sizePx: z.number().positive(),
    color: z.string(),
    outlineColor: z.string(),
    plateColor: z.string().optional(),
    /** Colour of the word being spoken (word-level captions). */
    highlightColor: z.string().optional(),
    /** Distance of the caption baseline block from the bottom edge (safe area). */
    marginBottomPx: z.number().min(0),
    marginXPx: z.number().min(0),
    maxLines: z.number().int().min(1).max(3),
  }),
});
export type CaptionTrack = z.infer<typeof CaptionTrack>;

export const StyleTokens = z.object({
  preset: z.string(),
  colors: z.object({
    background: z.string(),
    backgroundAlt: z.string(),
    surface: z.string(),
    text: z.string(),
    textMuted: z.string(),
    accent: z.string(),
    accentText: z.string(),
    price: z.string(),
  }),
  fonts: z.object({ display: z.object({ family: z.string(), file: z.string(), weight: z.number() }), body: z.object({ family: z.string(), file: z.string(), weight: z.number() }), strong: z.object({ family: z.string(), file: z.string(), weight: z.number() }) }),
  type: z.object({ headline: z.number(), subline: z.number(), body: z.number(), badge: z.number(), price: z.number(), cta: z.number(), caption: z.number(), headlineLineHeight: z.number(), letterSpacingEm: z.number(), uppercaseHeadline: z.boolean() }),
  spacing: z.object({ unit: z.number(), margin: z.number(), gap: z.number() }),
  radius: z.object({ card: z.number(), pill: z.number() }),
  shadow: z.boolean(),
  motion: z.object({ enterSeconds: z.number(), staggerSeconds: z.number(), imageMotionIntensity: z.number(), easing: z.enum(['smooth', 'snappy', 'gentle']) }),
  transitions: z.object({ default: TransitionType, seconds: z.number(), alternates: z.array(TransitionType) }),
  decor: z.object({ shapes: z.boolean(), pattern: z.enum(['none', 'dots', 'grid', 'diagonal']) }),
});
export type StyleTokens = z.infer<typeof StyleTokens>;

export const SafeArea = z.object({ top: z.number(), bottom: z.number(), left: z.number(), right: z.number() });
export type SafeArea = z.infer<typeof SafeArea>;

export const VideoProject = z.object({
  schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
  projectId: z.string(),
  canvas: z.object({ width: z.number().int().min(160).max(3840), height: z.number().int().min(160).max(3840), fps: z.number().int().min(12).max(60) }),
  durationFrames: z.number().int().positive(),
  language: z.string(),
  safeArea: SafeArea,
  style: StyleTokens,
  assets: z.array(ProjectAsset),
  scenes: z.array(Scene).min(1),
  audioTracks: z.array(AudioTrack),
  captionTracks: z.array(CaptionTrack),
  meta: z.object({
    createdAt: z.string(),
    generator: z.string(),
    facts: z.array(z.object({ id: z.string(), kind: z.string(), label: z.string(), value: z.string() })),
    warnings: z.array(z.string()),
  }),
});
export type VideoProject = z.infer<typeof VideoProject>;

export interface ValidationIssue {
  level: 'error' | 'warning';
  path: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

/** Structural + timeline validation of a project (independent of the renderer). */
export function validateProject(input: unknown): ValidationResult & { project?: VideoProject } {
  const parsed = VideoProject.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => ({ level: 'error', path: i.path.join('.'), message: i.message })) };
  }
  const p = parsed.data;
  const issues: ValidationIssue[] = [];
  const err = (path: string, message: string) => issues.push({ level: 'error', path, message });
  const warn = (path: string, message: string) => issues.push({ level: 'warning', path, message });
  const assetIds = new Set(p.assets.map((a) => a.id));
  const ids = new Set<string>();

  let expectedStart = 0;
  p.scenes.forEach((s, i) => {
    const sp = `scenes.${i}`;
    if (ids.has(s.id)) err(`${sp}.id`, `duplicate scene id ${s.id}`);
    ids.add(s.id);
    if (s.startFrame !== expectedStart) err(`${sp}.startFrame`, `scene ${s.id} starts at ${s.startFrame}, expected ${expectedStart} (overlap or gap)`);
    const tOut = s.transitionOut?.durationFrames ?? 0;
    const isLast = i === p.scenes.length - 1;
    if (isLast && tOut > 0) err(`${sp}.transitionOut`, 'last scene cannot have an outgoing transition');
    if (tOut * 2 > s.durationFrames) err(`${sp}.transitionOut`, `transition (${tOut}f) longer than half the scene (${s.durationFrames}f)`);
    const next = p.scenes[i + 1];
    if (next && tOut * 2 > next.durationFrames) err(`${sp}.transitionOut`, `transition (${tOut}f) longer than half of the next scene`);
    expectedStart = s.startFrame + s.durationFrames - tOut;
    if (s.background.kind === 'blurred_image' && (!s.background.assetId || !assetIds.has(s.background.assetId))) err(`${sp}.background.assetId`, 'blurred_image background needs an existing asset');
    const elIds = new Set<string>();
    s.elements.forEach((e, j) => {
      const ep = `${sp}.elements.${j}`;
      if (elIds.has(e.id)) err(`${ep}.id`, `duplicate element id ${e.id} in ${s.id}`);
      elIds.add(e.id);
      if ((e.type === 'image' || e.type === 'video') && !assetIds.has(e.assetId)) err(`${ep}.assetId`, `unknown asset "${e.assetId}"`);
      if (e.type === 'video') {
        const a = p.assets.find((x) => x.id === e.assetId);
        if (a && a.kind !== 'video') err(`${ep}.assetId`, `asset "${e.assetId}" is not a video`);
        const need = e.inSeconds + s.durationFrames / p.canvas.fps;
        if (a?.durationSeconds !== undefined && need > a.durationSeconds + 0.05) err(`${ep}.inSeconds`, `segment ${e.inSeconds.toFixed(2)}-${need.toFixed(2)} s is past the end of "${e.assetId}" (${a.durationSeconds.toFixed(2)} s)`);
      }
      if (e.enter.delayFrames + e.enter.durationFrames > s.durationFrames) err(`${ep}.enter`, `entrance (${e.enter.delayFrames}+${e.enter.durationFrames}f) ends after the scene (${s.durationFrames}f)`);
      const b = e.box;
      if (b.x < -b.w || b.y < -b.h || b.x > p.canvas.width || b.y > p.canvas.height) err(`${ep}.box`, 'element is entirely off-canvas');
      if (e.type === 'text') {
        const sa = p.safeArea;
        if (b.x < sa.left - 1 || b.y < sa.top - 1 || b.x + b.w > p.canvas.width - sa.right + 1 || b.y + b.h > p.canvas.height - sa.bottom + 1) {
          warn(`${ep}.box`, `text "${e.content.slice(0, 24)}" extends outside the safe area`);
        }
      }
    });
  });
  if (expectedStart !== p.durationFrames) err('durationFrames', `durationFrames ${p.durationFrames} does not match the scene timeline (${expectedStart})`);

  p.audioTracks.forEach((a, i) => {
    if (a.startFrame >= p.durationFrames) err(`audioTracks.${i}`, `audio ${a.id} starts after the video ends`);
    if ((a.kind === 'narration' || a.kind === 'speech') && a.startFrame + a.durationFrames > p.durationFrames) err(`audioTracks.${i}`, `narration ${a.id} is cut off by the end of the video`);
  });
  const narr = p.audioTracks.filter((a) => a.kind === 'narration' || a.kind === 'speech').sort((a, b) => a.startFrame - b.startFrame);
  for (let k = 1; k < narr.length; k++) {
    const prev = narr[k - 1]!;
    const cur = narr[k]!;
    if (prev.startFrame + prev.durationFrames > cur.startFrame) err('audioTracks', `narration ${prev.id} overlaps ${cur.id}`);
  }
  p.captionTracks.forEach((t, i) =>
    t.cues.forEach((c, j) => {
      if (c.endFrame <= c.startFrame) err(`captionTracks.${i}.cues.${j}`, 'caption ends before it starts');
      if (c.endFrame > p.durationFrames) err(`captionTracks.${i}.cues.${j}`, `caption "${c.text.slice(0, 20)}" ends after the video`);
      const prev = t.cues[j - 1];
      if (prev && prev.endFrame > c.startFrame) err(`captionTracks.${i}.cues.${j}`, 'captions overlap');
    }),
  );
  return { ok: !issues.some((i) => i.level === 'error'), issues, project: p };
}

export const framesToSeconds = (frames: number, fps: number) => frames / fps;
export const secondsToFrames = (s: number, fps: number) => Math.round(s * fps);
