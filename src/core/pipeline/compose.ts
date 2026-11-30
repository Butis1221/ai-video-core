import type { ProjectAsset, VideoProject, CaptionTrack, AudioTrack } from '../domain/project.js';
import { PROJECT_SCHEMA_VERSION } from '../domain/project.js';
import type { CreativePlan, Storyboard } from '../domain/storyboard.js';
import type { Fact } from '../domain/facts.js';
import type { Timeline } from '../../engines/voice/timeline.js';
import { layoutScene } from '../../engines/layout/layouts.js';
import { resolveStyle, safeAreaFor } from '../../engines/style/presets.js';
import { captionStyle, splitPhrases, timePhrases } from '../../engines/captions/captions.js';

export interface ComposeInput {
  projectId: string;
  canvas: { width: number; height: number; fps: number };
  language: string;
  platform: 'tiktok' | 'reels' | 'shorts' | 'generic';
  plan: Pick<CreativePlan, 'style' | 'colorMood'>;
  /** Overrides the plan's style tokens (manual edits survive a rebuild). */
  styleOverride?: VideoProject['style'];
  storyboard: Storyboard;
  timeline: Timeline;
  assets: ProjectAsset[];
  facts: Fact[];
  captions: boolean;
  music?: { path: string; volume: number };
  /** Captions built in the GENERATING_CAPTIONS stage; computed here when omitted. */
  captionTrack?: CaptionTrack;
  fontsDir: string;
  warnings?: string[];
}

/** Storyboard + timeline + style -> renderer-independent VideoProject (layout, captions, audio). */
export async function composeProject(input: ComposeInput): Promise<VideoProject> {
  const { canvas, timeline } = input;
  const style = input.styleOverride ?? resolveStyle(input.plan.style, input.plan.colorMood, canvas);
  const safeArea = safeAreaFor(input.platform, canvas);
  const assets = new Map(input.assets.map((a) => [a.id, a]));
  const warnings = [...(input.warnings ?? []), ...timeline.warnings];
  const hasNarration = timeline.scenes.some((s) => s.narration);
  const captionsOn = input.captions && hasNarration;
  const scenes = [];
  for (const [i, spec] of input.storyboard.scenes.entries()) {
    const ts = timeline.scenes[i]!;
    const prev = timeline.scenes[i - 1];
    scenes.push(
      await layoutScene(spec, {
        canvas,
        safeArea,
        style,
        assets,
        fontsDir: input.fontsDir,
        captions: captionsOn,
        sceneIndex: i,
        startFrame: ts.startFrame,
        durationFrames: ts.durationFrames,
        transitionInFrames: prev?.transitionOutFrames ?? 0,
        transitionOut: ts.transitionOutFrames > 0 ? { type: spec.transition.type, durationFrames: ts.transitionOutFrames } : undefined,
        facts: input.facts,
        warnings,
      }),
    );
  }

  const audioTracks: AudioTrack[] = [];
  for (const ts of timeline.scenes) {
    if (!ts.narration) continue;
    audioTracks.push({ id: `voice-${ts.id}`, kind: 'narration', sourceInSeconds: 0, fadeMs: 0, path: ts.narration.path, startFrame: ts.narration.startFrame, durationFrames: ts.narration.durationFrames, volume: 1, sceneId: ts.id, duck: false });
  }
  if (input.music) audioTracks.push({ id: 'music', kind: 'music', sourceInSeconds: 0, fadeMs: 0, path: input.music.path, startFrame: 0, durationFrames: timeline.totalFrames, volume: input.music.volume, duck: true });

  const captionTracks: CaptionTrack[] = [];
  if (captionsOn) captionTracks.push(input.captionTrack ?? buildCaptionTrack(timeline, style, canvas, safeArea, input.facts.filter((f) => f.kind === 'name' || f.kind === 'brand' || f.kind === 'price').map((f) => f.value)));

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    projectId: input.projectId,
    canvas,
    durationFrames: timeline.totalFrames,
    language: input.language,
    safeArea,
    style,
    assets: input.assets,
    scenes,
    audioTracks,
    captionTracks,
    meta: { createdAt: new Date().toISOString(), generator: 'ai-video-core', facts: input.facts, warnings },
  };
}

/** Phrase-level caption track from the aligned narration (written text, not the normalised one). */
export function buildCaptionTrack(timeline: Timeline, style: VideoProject['style'], canvas: { width: number; height: number }, safeArea: VideoProject['safeArea'], keepTogether: string[] = []): CaptionTrack {
  const cs = captionStyle(style, canvas, safeArea.bottom, safeArea.left, safeArea.right);
  const maxChars = Math.max(14, Math.floor((canvas.width - cs.marginXPx * 2) / (cs.sizePx * 0.52)));
  const cues = timeline.scenes.flatMap((ts) => (ts.narration ? timePhrases(splitPhrases(ts.narration.text, maxChars, keepTogether), ts.narration.startFrame, ts.narration.durationFrames, ts.id) : []));
  return { id: 'captions', granularity: 'phrase', source: 'script', cues, style: cs };
}
