import type { VideoProject, ValidationResult } from '../domain/project.js';
import type { CreativePlan, Storyboard } from '../domain/storyboard.js';
import type { VideoGenerationRequest } from '../domain/request.js';
import type { Fact } from '../domain/facts.js';
import type { AssetAnalysis } from '../../engines/assets/asset-processor.js';
import type { HardwareProfile } from '../config/profiles.js';
import type { Logger } from '../../infrastructure/logging/logger.js';
import type { EnterMotion, ImageMotion, TransitionType } from '../domain/storyboard.js';

export interface ProgressEvent {
  stage: string;
  /** 0..1 within the stage. */
  fraction: number;
  message?: string;
}

export interface RunContext {
  signal?: AbortSignal;
  logger: Logger;
  onProgress?: (e: ProgressEvent) => void;
  profile: HardwareProfile;
}

/* ---------------- Planner ---------------- */

export interface PlannerInput {
  request: VideoGenerationRequest;
  facts: Fact[];
  assets: AssetAnalysis[];
}

export interface PlannerOutput {
  plan: CreativePlan;
  storyboard: Storyboard;
}

export interface CreativePlanner {
  readonly id: string;
  /** False when the planner cannot run on this machine right now (e.g. Ollama not running). */
  available(ctx: RunContext): Promise<{ ok: boolean; reason?: string; model?: string }>;
  plan(input: PlannerInput, ctx: RunContext): Promise<PlannerOutput>;
}

/* ---------------- Voice ---------------- */

export interface VoiceSegmentRequest {
  id: string;
  /** Text as written (captions). */
  text: string;
  /** Text after normalisation (what the TTS reads). */
  spokenText: string;
  language: string;
  speed: number;
}

export interface VoiceSegmentResult {
  id: string;
  path: string;
  durationSeconds: number;
  sampleRate: number;
  peakDb?: number;
  cached: boolean;
}

export interface VoiceProviderInfo {
  id: string;
  version: string;
  voiceId: string;
  languages: string[];
  gender?: 'female' | 'male';
  commercialUse: 'yes' | 'no' | 'unclear';
  license: string;
  /** Provider gives word timestamps (enables word-level captions). */
  wordTimestamps: boolean;
}

export interface VoiceProvider {
  info(): VoiceProviderInfo;
  available(): Promise<{ ok: boolean; reason?: string }>;
  synthesize(seg: VoiceSegmentRequest, outDir: string, ctx: RunContext): Promise<VoiceSegmentResult>;
  /** Optional batch API for providers that load a heavy model per process (VieNeu sidecar). */
  synthesizeMany?(segs: VoiceSegmentRequest[], outDir: string, ctx: RunContext): Promise<VoiceSegmentResult[]>;
  dispose?(): Promise<void>;
}

/* ---------------- Captions / Style / Assets ---------------- */

export interface CaptionProvider {
  readonly id: string;
  readonly granularity: 'phrase' | 'word';
}

export interface StyleResolver {
  resolve(plan: CreativePlan, canvas: { width: number; height: number }): VideoProject['style'];
}

export interface AssetProcessor {
  process(request: VideoGenerationRequest, baseDir: string, outDir: string, ctx: RunContext): Promise<AssetAnalysis[]>;
}

/* ---------------- Renderer ---------------- */

export interface RendererCapabilities {
  id: string;
  version: string;
  enterMotions: EnterMotion[];
  imageMotions: ImageMotion[];
  transitions: TransitionType[];
  captions: boolean;
  audio: boolean;
  /** Effects drawn with an approximation; listed in the render report. */
  approximations: Record<string, string>;
  maxCanvas: { width: number; height: number };
  needsBrowser: boolean;
}

export interface RenderOptions {
  outDir: string;
  /** Work folder for layers / scene clips (cached between renders). */
  workDir: string;
  fontsDir: string;
  encoder: 'auto' | 'libx264' | 'h264_videotoolbox';
  crf: number;
  x264Preset: string;
  timeoutMs: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number, message?: string) => void;
  /** Only re-render these scenes (others reuse cached clips when available). */
  onlyScenes?: string[];
  logger: Logger;
}

export interface RenderResult {
  outputPath: string;
  durationSeconds: number;
  renderMs: number;
  encoder: string;
  peakRssMb?: number;
  scenesRendered: number;
  scenesReused: number;
  fallbacks: string[];
}

export interface VideoRenderer {
  capabilities(): Promise<RendererCapabilities>;
  validate(project: VideoProject): Promise<ValidationResult>;
  render(project: VideoProject, options: RenderOptions): Promise<RenderResult>;
}

/* ---------------- Validation / Resources ---------------- */

export interface QualityReport {
  ok: boolean;
  technical: { name: string; ok: boolean; detail: string; severity: 'gate' | 'warn' }[];
  factual: { name: string; ok: boolean; detail: string }[];
  frames: { label: string; file: string; timeSeconds: number }[];
  contactSheet?: string;
  needsHumanReview: string[];
}

export interface QualityValidator {
  validate(videoPath: string, project: VideoProject, opts: { outDir: string; requireAudio: boolean; signal?: AbortSignal }): Promise<QualityReport>;
}

export interface ResourceManager {
  checkBeforeStage(stage: string): Promise<{ ok: boolean; reason?: string }>;
}
