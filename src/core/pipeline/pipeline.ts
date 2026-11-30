import path from 'node:path';
import { copyFile, readFile, rm, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { CreativePlanner, ProgressEvent, QualityReport, RenderResult, RunContext, VoiceProvider, VoiceSegmentResult } from '../contracts/index.js';
import { VideoGenerationRequest, formatZodError, type VideoGenerationRequestInput } from '../domain/request.js';
import { buildFacts, unsupportedClaims, unsupportedNumbers, type Fact } from '../domain/facts.js';
import { CreativePlan, Storyboard } from '../domain/storyboard.js';
import { validateProject, VideoProject, type CaptionTrack, type ProjectAsset } from '../domain/project.js';
import { CoreError, toCoreError } from '../errors.js';
import { canvasFor, resolveProfile, type HardwareProfile, type ProfileName } from '../config/profiles.js';
import { processAsset, markDuplicates, validateAssetFile, ASSET_PROCESSOR_VERSION, type AssetAnalysis } from '../../engines/assets/asset-processor.js';
import { TemplatePlanner, TEMPLATE_PLANNER_VERSION } from '../../engines/planner/template-planner.js';
import { LocalLLMPlanner } from '../../engines/planner/llm-planner.js';
import { normalizeVi } from '../../engines/voice/normalize-vi.js';
import { alignTimeline, type NarrationClip, type Timeline } from '../../engines/voice/timeline.js';
import { buildCaptionTrack, composeProject } from './compose.js';
import { LAYOUT_VERSION } from '../../engines/layout/layouts.js';
import { presetMood, resolveStyle, safeAreaFor } from '../../engines/style/presets.js';
import { toAss, toSrt } from '../../engines/captions/captions.js';
import { FfmpegRenderer } from '../../providers/ffmpeg/renderer.js';
import { HyperFramesRenderer } from '../../providers/hyperframes/renderer.js';
import { FfmpegQualityValidator } from '../../engines/validation/quality-validator.js';
import { SherpaPiperVoice } from '../../providers/sherpa/tts.js';
import { defaultModelsDir } from '../../providers/sherpa/voices.js';
import { MacSayVoice, VieNeuVoice } from '../../providers/system-tts/providers.js';
import { atomicWrite, dirSizeBytes, ensureDir, exists, freeDiskGb, hashJson, readJson, resolveInside, sha256, sha256File, writeJson } from '../../infrastructure/filesystem/safe.js';
import { InProcessMonitor, systemMemory } from '../../infrastructure/resources/monitor.js';
import { createLogger, type Logger } from '../../infrastructure/logging/logger.js';
import { run } from '../../infrastructure/process/run.js';
import { audioDuration } from '../../providers/ffmpeg/probe.js';
import { restyleStoryboard } from '../../engines/style/restyle.js';
import type { StylePresetName } from '../domain/request.js';
import { ingestMedia, validateMediaFile, DEFAULT_MEDIA_LIMITS, MEDIA_INGEST_VERSION, type MediaAnalysis, type MediaLimits } from '../../engines/media/media-ingest.js';
import { analyseClip, type ClipQuality } from '../../engines/media/clip-analysis.js';
import { analyseLipSync, faceFocus, type LipSyncReport } from '../../engines/media/lipsync.js';
import { faceModelInstalled } from '../../providers/vision/face.js';
import { VietnameseAsr, asrAvailable, ASR_VERSION, type Transcript } from '../../providers/sherpa/asr.js';
import { buildSpine, type Spine } from '../../engines/review/speech-spine.js';
import { planReviewEdit, brollFrom, type ReviewEdit } from '../../engines/review/review-planner.js';
import { composeReview, REVIEW_COMPOSE_VERSION } from '../../engines/review/compose-review.js';
import { extractIntent } from '../../engines/planner/intent.js';

export const STAGES = [
  'RECEIVED',
  'VALIDATING_INPUT',
  'CHECKING_RESOURCES',
  'PROCESSING_ASSETS',
  'GENERATING_CREATIVE_PLAN',
  'GENERATING_STORYBOARD',
  'GENERATING_VOICE',
  'ALIGNING_TIMELINE',
  'GENERATING_CAPTIONS',
  'BUILDING_COMPOSITION',
  'RENDERING',
  'VALIDATING_OUTPUT',
] as const;
export type Stage = (typeof STAGES)[number];
export type JobStatus = 'RUNNING' | 'COMPLETED' | 'DEGRADED' | 'FAILED' | 'CANCELLED';

export interface StageRecord {
  status: 'pending' | 'running' | 'done' | 'reused' | 'failed' | 'retrying' | 'skipped';
  inputHash?: string;
  outputHash?: string;
  attempts: number;
  startedAt?: string;
  ms?: number;
  peakRssMb?: number;
  note?: string;
  error?: unknown;
}

export interface Manifest {
  schemaVersion: '1.0';
  jobId: string;
  status: JobStatus;
  currentStage?: Stage;
  profile: string;
  createdAt: string;
  updatedAt: string;
  stages: Partial<Record<Stage, StageRecord>>;
  degraded: string[];
  warnings: string[];
  error?: unknown;
}

export interface GenerateOptions {
  /** Request JSON file; asset paths resolve relative to its folder and may not leave it. */
  requestFile?: string;
  /** Existing job to resume / re-run. */
  jobId?: string;
  workspaceRoot: string;
  fontsDir: string;
  modelsDir?: string;
  profile?: ProfileName;
  quality?: 'draft' | 'final';
  renderer?: 'auto' | 'ffmpeg' | 'hyperframes';
  planner?: 'auto' | 'template' | 'llm';
  llmModel?: string;
  /** Force re-running this stage and every later one. */
  from?: Stage;
  /** Change the style without touching the script or the voice. */
  restyle?: StylePresetName;
  signal?: AbortSignal;
  onProgress?: (e: ProgressEvent & { overall: number }) => void;
  logger?: Logger;
  /** Extra folders that request assets may live in. */
  allowedAssetRoots?: string[];
}

export interface JobResult {
  jobId: string;
  dir: string;
  status: JobStatus;
  output?: string;
  report: Record<string, unknown>;
}

const STAGE_TIMEOUT_MS: Partial<Record<Stage, number>> = {
  VALIDATING_INPUT: 60_000,
  PROCESSING_ASSETS: 180_000,
  GENERATING_CREATIVE_PLAN: 600_000,
  GENERATING_VOICE: 600_000,
  BUILDING_COMPOSITION: 180_000,
  RENDERING: 1_200_000,
  VALIDATING_OUTPUT: 600_000,
};

/**
 * Pipeline orchestrator. Every stage writes its output to the job folder and records an input
 * hash in manifest.json: re-running reuses stages whose inputs did not change, so a colour change
 * re-renders without calling the LLM or the TTS, and a render failure retries only the render.
 */
export class Pipeline {
  private manifest!: Manifest;
  private dir!: string;
  private log!: Logger;
  private ctx!: RunContext;
  private profile!: HardwareProfile;
  private forceFrom = Infinity;
  private readonly memStart = systemMemory();

  constructor(private readonly opts: GenerateOptions) {}

  private p(...parts: string[]) {
    return path.join(this.dir, ...parts);
  }

  private async saveManifest() {
    this.manifest.updatedAt = new Date().toISOString();
    await writeJson(this.p('manifest.json'), this.manifest);
  }

  private progress(stage: Stage, fraction: number, message?: string) {
    const i = STAGES.indexOf(stage);
    this.opts.onProgress?.({ stage, fraction, message, overall: Math.min(1, (i + fraction) / STAGES.length) });
  }

  /** Run a stage, or reuse its previous output when its inputs are unchanged. */
  private async step<T>(stage: Stage, inputHash: string, outputFile: string | undefined, fn: (signal: AbortSignal) => Promise<T>, load?: () => Promise<T>): Promise<T> {
    const idx = STAGES.indexOf(stage);
    const prev = this.manifest.stages[stage];
    if (idx < this.forceFrom && prev && (prev.status === 'done' || prev.status === 'reused') && prev.inputHash === inputHash && load && (!outputFile || (await exists(outputFile)))) {
      this.manifest.stages[stage] = { ...prev, status: 'reused' };
      this.log.info(`${stage}: reused (inputs unchanged)`);
      this.progress(stage, 1, 'reused');
      return load();
    }
    this.manifest.currentStage = stage;
    const rec: StageRecord = { status: 'running', inputHash, attempts: 0, startedAt: new Date().toISOString() };
    this.manifest.stages[stage] = rec;
    await this.saveManifest();
    this.progress(stage, 0);
    const mon = new InProcessMonitor().start();
    const t0 = Date.now();
    const maxAttempts = stage === 'RENDERING' || stage === 'GENERATING_VOICE' ? 2 : 1;
    for (;;) {
      rec.attempts++;
      const timeout = AbortSignal.timeout(STAGE_TIMEOUT_MS[stage] ?? 300_000);
      const signal = this.opts.signal ? AbortSignal.any([this.opts.signal, timeout]) : timeout;
      try {
        const out = await fn(signal);
        rec.status = 'done';
        rec.ms = Date.now() - t0;
        rec.peakRssMb = mon.stop();
        if (outputFile && (await exists(outputFile))) rec.outputHash = await sha256File(outputFile);
        await this.saveManifest();
        this.progress(stage, 1);
        this.log.info(`${stage}: done in ${rec.ms} ms`);
        return out;
      } catch (e) {
        const err = toCoreError(e);
        err.stage = stage;
        if (this.opts.signal?.aborted) throw new CoreError('cancelled', 'CANCELLED', 'Job cancelled', { stage, retryable: false });
        if (timeout.aborted && err.kind !== 'cancelled') Object.assign(err, { kind: 'timeout', retryable: true });
        if (err.retryable && rec.attempts < maxAttempts) {
          rec.status = 'retrying';
          rec.error = err.toJSON();
          await this.saveManifest();
          this.log.warn(`${stage}: ${err.message}; retrying`);
          continue;
        }
        rec.status = 'failed';
        rec.ms = Date.now() - t0;
        rec.error = err.toJSON();
        mon.stop();
        await this.saveManifest();
        throw err;
      }
    }
  }

  async run(): Promise<JobResult> {
    const o = this.opts;
    await ensureDir(o.workspaceRoot);
    const jobId = o.jobId ?? `job-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${randomBytes(3).toString('hex')}`;
    if (!/^[\w.-]{3,80}$/.test(jobId)) throw new CoreError('validation', 'BAD_JOB_ID', `Invalid job id ${jobId}`, { retryable: false });
    this.dir = resolveInside(o.workspaceRoot, jobId);
    await ensureDir(this.dir);
    this.log = o.logger ?? createLogger({ file: this.p('logs', 'pipeline.jsonl'), scope: jobId });
    const resumed = await exists(this.p('manifest.json'));
    this.manifest = resumed
      ? await readJson<Manifest>(this.p('manifest.json'))
      : { schemaVersion: '1.0', jobId, status: 'RUNNING', profile: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), stages: {}, degraded: [], warnings: [] };
    this.manifest.status = 'RUNNING';
    this.manifest.degraded = [];
    this.manifest.warnings = [];
    delete this.manifest.error;
    if (o.from) this.forceFrom = STAGES.indexOf(o.from);

    try {
      return await this.execute(jobId);
    } catch (e) {
      const err = toCoreError(e);
      this.manifest.status = err.kind === 'cancelled' ? 'CANCELLED' : 'FAILED';
      this.manifest.error = err.toJSON();
      await this.saveManifest();
      // Leave nothing half-written behind; keep audio/storyboard for a retry of the failed stage.
      await this.cleanupTemp();
      const report = await this.writeReport(undefined, undefined);
      this.log.error(`job ${this.manifest.status}: ${err.message}`, { stage: err.stage });
      return { jobId, dir: this.dir, status: this.manifest.status, report: { ...report, error: err.toJSON() } };
    }
  }

  private async cleanupTemp() {
    const { readdir } = await import('node:fs/promises');
    const walk = async (d: string): Promise<void> => {
      for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) await walk(f);
        else if (/\.tmp(\.\w+)?$|\.part$/.test(e.name)) await rm(f, { force: true });
      }
    };
    await walk(this.dir);
  }

  private async execute(jobId: string): Promise<JobResult> {
    const o = this.opts;

    // RECEIVED --------------------------------------------------------------------------
    let requestRaw: unknown;
    let baseDir: string;
    if (o.requestFile) {
      const src = path.resolve(o.requestFile);
      requestRaw = JSON.parse(await readFile(src, 'utf8'));
      baseDir = path.dirname(src);
      await writeJson(this.p('request.json'), requestRaw);
      await writeJson(this.p('request.source.json'), { requestFile: src, baseDir });
    } else {
      if (!(await exists(this.p('request.json')))) throw new CoreError('validation', 'NO_REQUEST', 'No request file and no existing job request.json', { retryable: false });
      requestRaw = await readJson(this.p('request.json'));
      baseDir = (await readJson<{ baseDir: string }>(this.p('request.source.json'))).baseDir;
    }
    this.manifest.stages.RECEIVED = { status: 'done', attempts: 1, inputHash: hashJson(requestRaw), ms: 0 };

    // VALIDATING_INPUT ------------------------------------------------------------------
    const parsed = VideoGenerationRequest.safeParse(requestRaw);
    if (!parsed.success) {
      this.manifest.stages.VALIDATING_INPUT = { status: 'failed', attempts: 1, error: formatZodError(parsed.error) };
      throw new CoreError('validation', 'REQUEST_INVALID', `Invalid request:\n- ${formatZodError(parsed.error).join('\n- ')}`, { retryable: false });
    }
    const request = parsed.data;
    if (o.planner) request.preferences.planner = o.planner;
    if (o.renderer) request.preferences.renderer = o.renderer;
    this.profile = resolveProfile(o.profile, undefined, 'LOW');
    this.manifest.profile = this.profile.name;
    this.ctx = { signal: o.signal, logger: this.log, profile: this.profile, onProgress: (e) => this.progress(e.stage as Stage, e.fraction, e.message) };
    if (request.durationSeconds > this.profile.maxDurationSeconds) throw new CoreError('validation', 'DURATION_LIMIT', `durationSeconds ${request.durationSeconds} exceeds the ${this.profile.name} profile limit (${this.profile.maxDurationSeconds} s)`, { retryable: false });
    if (request.assets.length > this.profile.limits.maxImages) throw new CoreError('validation', 'TOO_MANY_IMAGES', `${request.assets.length} images exceed the ${this.profile.name} limit of ${this.profile.limits.maxImages}`, { retryable: false });
    const roots = [baseDir, ...(o.allowedAssetRoots ?? [])];
    const resolveAsset = (p: string) => {
      for (const r of roots) {
        try {
          return resolveInside(r, p);
        } catch {
          /* try next root */
        }
      }
      throw new CoreError('validation', 'PATH_OUTSIDE_WORKSPACE', `Asset path "${p}" is outside the request folder`, { retryable: false });
    };
    const assetPaths = new Map(request.assets.map((a) => [a.id, resolveAsset(a.path)]));
    const limits = { maxImageBytes: this.profile.limits.maxImageBytes, maxImagePixels: this.profile.limits.maxImagePixels, maxSide: Math.max(1280, canvasFor(this.profile, request.aspectRatio, 'final').height) };
    const sourceHashes = await this.step('VALIDATING_INPUT', hashJson({ request, assets: [...assetPaths.values()] }), undefined, async () => {
      // Magic bytes, size, dimensions: fail before any LLM / TTS work (TC06).
      for (const a of request.assets) {
        if (a.type === 'image') await validateAssetFile(assetPaths.get(a.id)!, limits, a.id);
        else await validateMediaFile(assetPaths.get(a.id)!, a.type, this.mediaLimits(), a.id);
      }
      if (request.preferences.musicPath) {
        const mp = resolveAsset(request.preferences.musicPath);
        if (!(await exists(mp))) throw new CoreError('validation', 'MUSIC_NOT_FOUND', `musicPath not found: ${request.preferences.musicPath}`, { retryable: false });
      }
      return Promise.all(request.assets.map((a) => sha256File(assetPaths.get(a.id)!)));
    });
    const facts: Fact[] = buildFacts(request.information);
    await writeJson(this.p('facts.json'), facts);

    // CHECKING_RESOURCES ----------------------------------------------------------------
    await this.step('CHECKING_RESOURCES', randomBytes(4).toString('hex'), undefined, async () => {
      const free = await freeDiskGb(this.dir);
      if (free < this.profile.limits.diskReserveGb) throw new CoreError('resource', 'LOW_DISK', `Only ${free.toFixed(1)} GB free; the disk safety reserve is ${this.profile.limits.diskReserveGb} GB`, { retryable: false });
      const mem = await systemMemory();
      if (mem.pressure?.level === 'critical') this.manifest.warnings.push(`Memory pressure is critical (${mem.pressure.source}=${mem.pressure.value}) at start: expect slow renders.`);
      if (mem.availableMb < 900) this.manifest.warnings.push(`Only ${mem.availableMb} MB RAM available.`);
      await writeJson(this.p('logs', 'resources-start.json'), { freeDiskGb: Number(free.toFixed(2)), memory: mem, profile: this.profile.name });
    });

    // Review mode: real footage / real voice / the reviewer's own notes drive the video.
    const reviewMode = request.contentType === 'product_review' || request.assets.some((a) => a.type !== 'image') || !!request.information.reviewNotes?.length;
    if (reviewMode) return this.executeReview(jobId, request, assetPaths, facts, limits, sourceHashes);

    // PROCESSING_ASSETS -----------------------------------------------------------------
    const assetsFile = this.p('assets', 'analysis.json');
    const assets = await this.step(
      'PROCESSING_ASSETS',
      hashJson({ v: ASSET_PROCESSOR_VERSION, sourceHashes, assets: request.assets, limits }),
      assetsFile,
      async () => {
        const list: AssetAnalysis[] = [];
        for (const [i, a] of request.assets.entries()) {
          this.progress('PROCESSING_ASSETS', i / request.assets.length, a.id);
          list.push(await processAsset(a, assetPaths.get(a.id)!, this.p('assets'), limits));
        }
        markDuplicates(list);
        for (const a of list) if (a.duplicateOf) this.manifest.warnings.push(`Image ${a.id} looks like a duplicate of ${a.duplicateOf}; it will not be used twice.`);
        for (const a of list) if (a.lowResolution) this.manifest.warnings.push(`Image ${a.id} is low resolution (${a.width}x${a.height}); it is not upscaled beyond 2x.`);
        await writeJson(assetsFile, list);
        return list;
      },
      () => readJson<AssetAnalysis[]>(assetsFile),
    );

    // GENERATING_CREATIVE_PLAN + GENERATING_STORYBOARD ------------------------------------
    const planFile = this.p('creative-plan.json');
    const sbFile = this.p('storyboard.json');
    const { planner, plannerNote } = await this.choosePlanner(request.preferences.planner);
    const planInputHash = hashJson({ v: TEMPLATE_PLANNER_VERSION, planner: planner.id, model: o.llmModel, request: { ...request, assets: request.assets.map((a) => ({ ...a, path: undefined })) }, assets: assets.map((a) => [a.id, a.sha256, a.role, a.description]) });
    let planned = await this.step(
      'GENERATING_CREATIVE_PLAN',
      planInputHash,
      planFile,
      async () => {
        let out;
        try {
          // Template chosen because the LLM is unavailable: the plan itself records DEGRADED.
          out = plannerNote && planner instanceof TemplatePlanner ? await planner.plan({ request, facts, assets }, this.ctx, plannerNote) : await planner.plan({ request, facts, assets }, this.ctx);
        } catch (e) {
          const err = toCoreError(e);
          if (planner.id === 'template' || err.kind === 'cancelled') throw err;
          // TC07: LLM failed -> deterministic fallback, clearly marked.
          this.log.warn(`LLM planner failed (${err.message}); falling back to template planner`);
          out = await new TemplatePlanner().plan({ request, facts, assets }, this.ctx, `LLM planner failed: ${err.message}`);
        }
        await writeJson(planFile, out.plan);
        await writeJson(sbFile, out.storyboard);
        return out;
      },
      async () => ({ plan: CreativePlan.parse(await readJson(planFile)), storyboard: Storyboard.parse(await readJson(sbFile)) }),
    );
    if (planned.plan.provider.degraded) this.manifest.degraded.push(`Creative plan made by the template planner (${planned.plan.provider.reason}); natural-language planning did not run.`);
    this.manifest.warnings.push(...planned.plan.warnings);

    // Respect manual edits of creative-plan.json / storyboard.json (editability).
    const recordedSb = this.manifest.stages.GENERATING_STORYBOARD?.outputHash;
    let storyboard = planned.storyboard;
    let plan = planned.plan;
    if (o.restyle) {
      plan = CreativePlan.parse({ ...plan, style: o.restyle, colorMood: presetMood(o.restyle) });
      storyboard = restyleStoryboard(storyboard, o.restyle);
      await writeJson(planFile, plan);
      await writeJson(sbFile, storyboard);
    }
    const sbHashOnDisk = await sha256File(sbFile);
    const userEdited = !!recordedSb && recordedSb !== sbHashOnDisk && !o.restyle && this.manifest.stages.GENERATING_CREATIVE_PLAN?.status === 'reused';
    storyboard = await this.step('GENERATING_STORYBOARD', hashJson({ plan: planInputHash, sb: sbHashOnDisk }), sbFile, async () => {
      const sb = Storyboard.parse(await readJson(sbFile));
      if (userEdited) this.manifest.warnings.push('storyboard.json was edited by hand: using the edited version.');
      const ids = new Set(assets.map((a) => a.id));
      for (const s of sb.scenes) {
        for (const a of s.assetIds) if (!ids.has(a)) throw new CoreError('validation', 'STORYBOARD_ASSET', `${s.id} references unknown image "${a}"`, { retryable: false });
        for (const t of [s.headline, s.subline, s.voiceover, ...(s.bullets ?? []), s.badge, s.cta]) {
          if (!t) continue;
          const n = unsupportedNumbers(t, facts, [String(request.durationSeconds), ...sb.scenes.map((_, i) => String(i + 1))]);
          if (n.length) throw new CoreError('validation', 'UNSUPPORTED_FACT', `${s.id}: "${t}" contains ${n.join(', ')} which is not in information`, { retryable: false });
          const c = unsupportedClaims(t, facts);
          if (c.length) throw new CoreError('validation', 'UNSUPPORTED_CLAIM', `${s.id}: "${t}" makes an unsupported ${c.join(', ')}`, { retryable: false });
        }
      }
      return sb;
    }, async () => Storyboard.parse(await readJson(sbFile)));

    // GENERATING_VOICE --------------------------------------------------------------------
    const wantVoice = request.preferences.voice !== 'none' && storyboard.scenes.some((s) => s.voiceover.trim());
    const voice = wantVoice && !request.preferences.narrationPath ? await this.chooseVoice(request) : undefined;
    const narrFile = this.p('audio', 'narration.json');
    const speed = request.preferences.voiceSpeed ?? (plan.pacing === 'fast' ? 1.06 : plan.pacing === 'slow' ? 0.96 : 1);
    const narration = await this.step(
      'GENERATING_VOICE',
      hashJson({ v: voice?.provider?.info(), narrationPath: request.preferences.narrationPath, speed, lines: storyboard.scenes.map((s) => s.voiceover), lang: request.language, wantVoice }),
      narrFile,
      async (signal) => {
        const clips: (NarrationClip & { spoken: string; cached?: boolean })[] = [];
        if (!wantVoice) {
          await writeJson(narrFile, { provider: null, clips });
          return clips;
        }
        if (request.preferences.narrationPath) {
          const p = resolveAsset(request.preferences.narrationPath);
          const dst = this.p('audio', `user-narration${path.extname(p)}`);
          await ensureDir(this.p('audio'));
          await copyFile(p, dst);
          const d = await audioDuration(dst);
          clips.push({ sceneId: storyboard.scenes[0]!.id, path: dst, durationSeconds: d, text: storyboard.scenes.map((s) => s.voiceover).join(' '), spoken: '' });
          this.manifest.warnings.push('Using narration audio supplied by the user; captions are timed across the whole clip (approximate).');
          await writeJson(narrFile, { provider: 'user-audio', clips });
          return clips;
        }
        if (!voice?.provider) {
          await writeJson(narrFile, { provider: null, clips });
          return clips;
        }
        const provider = voice.provider;
        const segs = storyboard.scenes
          .filter((s) => s.voiceover.trim())
          .map((s) => ({ id: s.id, text: s.voiceover, spokenText: request.language === 'vi-VN' ? normalizeVi(s.voiceover) : s.voiceover, language: request.language, speed }));
        let results: VoiceSegmentResult[] = [];
        if (provider.synthesizeMany) results = await provider.synthesizeMany(segs, this.p('audio'), { ...this.ctx, signal });
        else
          for (const [i, s] of segs.entries()) {
            this.progress('GENERATING_VOICE', i / segs.length, s.id);
            results.push(await provider.synthesize(s, this.p('audio'), { ...this.ctx, signal }));
          }
        await provider.dispose?.();
        for (const r of results) {
          const seg = segs.find((s) => s.id === r.id)!;
          clips.push({ sceneId: r.id, path: r.path, durationSeconds: r.durationSeconds, text: seg.text, spoken: seg.spokenText, cached: r.cached });
        }
        await writeJson(narrFile, { provider: provider.info(), speed, clips });
        return clips;
      },
      async () => (await readJson<{ clips: (NarrationClip & { spoken: string })[] }>(narrFile)).clips,
    );
    if (wantVoice && !narration.length) this.manifest.degraded.push(`Voice requested but no TTS was available (${voice?.reason ?? 'none'}): silent preview. Voice generation did not meet the requirement.`);
    if (voice?.note) this.manifest.warnings.push(voice.note);

    // ALIGNING_TIMELINE -------------------------------------------------------------------
    const quality = o.quality ?? (request.preferences.quality === 'draft' ? 'draft' : 'final');
    const canvas = canvasFor(this.profile, request.aspectRatio, quality);
    const tlFile = this.p('timeline.json');
    const timeline = await this.step(
      'ALIGNING_TIMELINE',
      hashJson({ storyboard, narration: narration.map((n) => [n.sceneId, n.durationSeconds, n.path]), fps: canvas.fps, d: request.durationSeconds, pacing: plan.pacing }),
      tlFile,
      async () => {
        const tl = alignTimeline(storyboard, narration, { fps: canvas.fps, targetSeconds: request.durationSeconds, pacing: plan.pacing, maxSeconds: this.profile.maxDurationSeconds });
        await writeJson(tlFile, tl);
        return tl;
      },
      () => readJson<Timeline>(tlFile),
    );

    // GENERATING_CAPTIONS -----------------------------------------------------------------
    const style = resolveStyle(plan.style, plan.colorMood, canvas);
    const safeArea = safeAreaFor(request.preferences.platform, canvas);
    const capFile = this.p('captions', 'captions.json');
    const captionsOn = request.preferences.captions && narration.length > 0;
    const captionTrack = await this.step(
      'GENERATING_CAPTIONS',
      hashJson({ v: 'captions-2', timeline, style, canvas, safeArea, captionsOn, facts }),
      capFile,
      async () => {
        const keep = facts.filter((f) => f.kind === 'name' || f.kind === 'brand' || f.kind === 'price').map((f) => f.value);
        const track = captionsOn ? buildCaptionTrack(timeline, style, canvas, safeArea, keep) : undefined;
        await writeJson(capFile, track ?? null);
        return track;
      },
      async () => (await readJson<CaptionTrack | null>(capFile)) ?? undefined,
    );

    // BUILDING_COMPOSITION ----------------------------------------------------------------
    const projFile = this.p('project.json');
    const recordedProject = this.manifest.stages.BUILDING_COMPOSITION?.outputHash;
    const projectAssets: ProjectAsset[] = assets.map(({ id, path: p, sourcePath, sha256: s, width, height, hasAlpha, isCutout, dominantColor, role, description }) => ({ id, kind: 'image', path: p, sourcePath, sha256: s, width, height, hasAlpha, isCutout, dominantColor, role, description }));
    let musicTrack: { path: string; volume: number } | undefined;
    if (plan.music && request.preferences.musicPath) musicTrack = { path: resolveAsset(request.preferences.musicPath), volume: 0.22 };
    const project = await this.step(
      'BUILDING_COMPOSITION',
      hashJson({ v: LAYOUT_VERSION, storyboard, timeline, captionTrack, style, canvas, safeArea, assets: projectAssets.map((a) => [a.sha256, a.path, a.width, a.height]), music: musicTrack, facts }),
      projFile,
      async () => {
        const proj = await composeProject({ projectId: jobId, canvas, language: request.language, platform: request.preferences.platform, plan, storyboard, timeline, assets: projectAssets, facts, captions: captionsOn, captionTrack, music: musicTrack, fontsDir: o.fontsDir, warnings: [] });
        const v = validateProject(proj);
        if (!v.ok) throw new CoreError('validation', 'COMPOSITION_INVALID', v.issues.filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`).join('; '), { retryable: false });
        await writeJson(projFile, proj);
        if (captionTrack) {
          await atomicWrite(this.p('captions', 'captions.srt'), toSrt(proj, captionTrack));
          await atomicWrite(this.p('captions', 'captions.ass'), toAss(proj, captionTrack, o.fontsDir));
        }
        return proj;
      },
      async () => VideoProject.parse(await readJson(projFile)),
    );
    // project.json edited by hand (colours, texts, durations) is what gets rendered.
    const projectOnDisk = VideoProject.parse(await readJson(projFile));
    const compRec = this.manifest.stages.BUILDING_COMPOSITION;
    if (compRec?.status === 'reused' && recordedProject && recordedProject !== (await sha256File(projFile))) {
      this.manifest.warnings.push('project.json was edited by hand: rendering the edited version.');
      compRec.outputHash = recordedProject; // keep the generated hash so later runs still report the edit
    }
    this.manifest.warnings.push(...projectOnDisk.meta.warnings);

    // A silent preview (TTS unavailable) is already reported as DEGRADED; the audio gate applies
    // only when narration was actually produced.
    return this.renderAndValidate(projectOnDisk, request.preferences.renderer, wantVoice && narration.length > 0);
  }

  private mediaLimits(): MediaLimits {
    return { ...DEFAULT_MEDIA_LIMITS, proxyLongSide: this.profile.name === 'HIGH' ? 1920 : 1280, proxyFps: 30 };
  }

  /**
   * Review flow: the reviewer's real words are the spine of the video (recording / talking clip),
   * or, without a recording, a first-person script made only of their own notes read by TTS.
   */
  private async executeReview(jobId: string, request: z.infer<typeof VideoGenerationRequest>, assetPaths: Map<string, string>, facts: Fact[], limits: { maxImageBytes: number; maxImagePixels: number; maxSide: number }, sourceHashes: string[]): Promise<JobResult> {
    const o = this.opts;
    const modelsDir = o.modelsDir ?? defaultModelsDir();
    const mediaLimits = this.mediaLimits();
    const quality = o.quality ?? (request.preferences.quality === 'draft' ? 'draft' : 'final');
    const canvas = canvasFor(this.profile, request.aspectRatio, quality);

    // PROCESSING_ASSETS: images normalised; clips proxied + scored; speech transcribed.
    const assetsFile = this.p('assets', 'analysis.json');
    type MediaRow = MediaAnalysis & { quality?: ClipQuality; transcriptPath?: string; speechWords?: number; lipSync?: LipSyncReport };
    const faceOk = await faceModelInstalled(modelsDir);
    const analysed = await this.step(
      'PROCESSING_ASSETS',
      hashJson({ v: [ASSET_PROCESSOR_VERSION, MEDIA_INGEST_VERSION, ASR_VERSION, 'lipsync-1'], faceOk, sourceHashes, assets: request.assets, limits, mediaLimits }),
      assetsFile,
      async (signal) => {
        const images: AssetAnalysis[] = [];
        const media: MediaRow[] = [];
        const asr = new VietnameseAsr(modelsDir, this.profile.name === 'LOW' ? 2 : 4);
        const asrOk = await asrAvailable(modelsDir);
        for (const [i, a] of request.assets.entries()) {
          this.progress('PROCESSING_ASSETS', i / request.assets.length, a.id);
          if (a.type === 'image') {
            images.push(await processAsset(a, assetPaths.get(a.id)!, this.p('assets'), limits));
            continue;
          }
          const m: MediaRow = await ingestMedia(a, assetPaths.get(a.id)!, this.p('assets'), mediaLimits, signal);
          const speechCandidate = a.type === 'audio' || a.role === 'talking' || a.role === 'voice' || (m.hasAudio && (m.meanVolumeDb ?? -99) > -38);
          if (m.asrPath && speechCandidate) {
            if (!asrOk) this.manifest.warnings.push(`Speech recognition model not installed: "${a.id}" cannot be used as the reviewer's voice (pnpm core:models install vi-zipformer).`);
            else {
              const tp = this.p('assets', `${a.id}-${m.sha256.slice(0, 12)}.transcript.json`);
              const t = await asr.transcribe(m.asrPath, tp, signal);
              m.transcriptPath = tp;
              m.speechWords = t.words.length;
              // On-camera speech must be the person on screen speaking (not a voice laid over silent footage).
              if (m.kind === 'video' && t.words.length >= 6) m.lipSync = await analyseLipSync(m.path, t.speech, { modelsDir, signal });
            }
          }
          if (m.kind === 'video' && a.role !== 'talking') m.quality = await analyseClip(m.path, m.durationSeconds, { signal });
          media.push(m);
        }
        markDuplicates(images);
        await writeJson(assetsFile, { images, media });
        return { images, media };
      },
      () => readJson<{ images: AssetAnalysis[]; media: MediaRow[] }>(assetsFile),
    );
    const { images, media } = analysed;

    // GENERATING_CREATIVE_PLAN: pick the speech source and the edit style.
    const planFile = this.p('review-plan.json');
    const intent = extractIntent(request.prompt, request.preferences);
    const style = (request.preferences.style ?? intent.style ?? 'energetic') as StylePresetName;
    const plan = await this.step(
      'GENERATING_CREATIVE_PLAN',
      hashJson({ v: 'review-plan-3', request, media: media.map((m) => [m.id, m.sha256, m.speechWords, m.lipSync?.verdict]), style }),
      planFile,
      async () => {
        const warnings: string[] = [];
        // A clip whose mouth does not move with its voice is never shown while that voice plays.
        const rejected = media.filter((m) => m.lipSync && (m.lipSync.verdict === 'not_synced' || m.lipSync.verdict === 'no_face'));
        for (const m of rejected)
          warnings.push(
            m.lipSync!.verdict === 'no_face'
              ? `Clip "${m.id}": no face on screen for most of the clip, so its speech is used as voice-over and the clip is not shown as the reviewer on camera.`
              : `Clip "${m.id}": the mouth on screen does not move with the voice (${m.lipSync!.detail}). It looks dubbed, so it is not used on camera; its audio is used as voice-over over other footage. Film yourself talking with the phone's own microphone.`,
          );
        for (const m of media.filter((x) => x.lipSync?.verdict === 'uncertain')) warnings.push(`Clip "${m.id}": lip-sync could not be confirmed (${m.lipSync!.detail}). Check the A-roll by eye.`);
        for (const m of media.filter((x) => x.lipSync?.verdict === 'unverified')) warnings.push(`Clip "${m.id}": lip-sync not verified (${m.lipSync!.detail}).`);
        const onCameraOk = (m: MediaRow) => m.kind === 'video' && !rejected.includes(m);
        const candidates = media
          .filter((m) => (m.speechWords ?? 0) >= 6)
          .sort((a, b) => (onCameraOk(b) ? 1 : 0) - (onCameraOk(a) ? 1 : 0) || (b.role === 'talking' ? 1 : 0) - (a.role === 'talking' ? 1 : 0) || (b.speechWords ?? 0) - (a.speechWords ?? 0));
        const src = candidates[0];
        const notes = request.information.reviewNotes ?? [];
        let mode: 'aroll' | 'voice' | 'tts';
        let script: string[] = [];
        if (src) mode = onCameraOk(src) ? 'aroll' : 'voice';
        else if (notes.length) {
          mode = 'tts';
          const name = facts.find((f) => f.id === 'name')?.value;
          const price = facts.find((f) => f.id === 'price')?.value;
          const cta = facts.find((f) => f.id === 'cta')?.value ?? 'Xem ở giỏ hàng';
          // Only the reviewer's own statements + facts. No invented experience.
          script = [...(name ? [`Cùng xem nhanh ${name} nhé.`] : []), ...notes.map((n) => n.trim().replace(/([^.!?…])$/, '$1.')), ...(price ? [`Giá ${price}.`] : []), `${cta.replace(/[.!]$/, '')} nhé!`];
        } else throw new CoreError('validation', 'NO_REVIEW_SOURCE', 'Review mode needs a talking clip, a voice recording (with speech) or information.reviewNotes', { retryable: false });
        if (mode === 'tts') warnings.push('No recording of the reviewer: their notes are read by a synthetic voice. Record your own voice for a more natural review.');
        if (mode !== 'aroll') warnings.push('Nobody is on camera talking: the video is voice-over + footage. Film a talking-to-camera clip for a real review (see pnpm core:shotlist).');
        const handsOn = [...request.assets].some((a) => a.type === 'video' && (a.role === 'unboxing' || a.role === 'demo' || /(cầm|mở|dùng|thử|tay|hand|unbox|open|use|demo)/i.test(a.description ?? '')));
        if (!handsOn) warnings.push('No hands-on footage (unboxing / using the product). Viewers trust reviews where the product is held and used: film it (see pnpm core:shotlist).');
        const out = { mode, sourceAssetId: src?.id, hideAssetIds: rejected.map((m) => m.id), style, script, intent: intent.matched, warnings };
        await writeJson(planFile, out);
        return out;
      },
      () => readJson<{ mode: 'aroll' | 'voice' | 'tts'; sourceAssetId?: string; hideAssetIds?: string[]; style: StylePresetName; script: string[]; intent: string[]; warnings?: string[] }>(planFile),
    );
    this.manifest.warnings.push(...intent.warnings, ...(plan.warnings ?? []));

    // GENERATING_STORYBOARD: fact guard on every line we write ourselves.
    await this.step('GENERATING_STORYBOARD', hashJson({ plan }), undefined, async () => {
      for (const line of plan.script) {
        const n = unsupportedNumbers(line, facts, [String(request.durationSeconds)]);
        if (n.length) throw new CoreError('validation', 'UNSUPPORTED_FACT', `"${line}" contains ${n.join(', ')} which is not in information`, { retryable: false });
      }
    });

    // GENERATING_VOICE: real voice = nothing to synthesise; notes = one continuous TTS take.
    const voiceFile = this.p('audio', 'review-voice.json');
    type VoiceOut = { audioPath: string; words: Transcript['words']; speech: { start: number; end: number }[]; durationSeconds: number; kind: 'speech' | 'narration' };
    const voiceOut = await this.step<VoiceOut>(
      'GENERATING_VOICE',
      hashJson({ plan, v: 'review-voice-1' }),
      voiceFile,
      async (signal) => {
        if (plan.mode !== 'tts') {
          const src = media.find((m) => m.id === plan.sourceAssetId)!;
          const tr = await readJson<Transcript>(src.transcriptPath!);
          const out = { audioPath: src.audioPath!, words: tr.words, speech: tr.speech, durationSeconds: src.durationSeconds, kind: 'speech' as const };
          await writeJson(voiceFile, out);
          return out;
        }
        const voice = await this.chooseVoice(request);
        if (!voice.provider) throw new CoreError('provider', 'TTS_UNAVAILABLE', `No TTS available: ${voice.reason}`, { retryable: false });
        await ensureDir(this.p('audio'));
        const parts: string[] = [];
        const words: Transcript['words'] = [];
        const speech: { start: number; end: number }[] = [];
        let t = 0.15;
        const gap = 0.24;
        for (const [i, line] of plan.script.entries()) {
          const r = await voice.provider.synthesize({ id: `line-${i}`, text: line, spokenText: normalizeVi(line), language: request.language, speed: 1.04 }, this.p('audio'), { ...this.ctx, signal });
          parts.push(r.path);
          // Written words spread over the clip by length (the text is known exactly).
          const ws = line.split(/\s+/).filter(Boolean);
          const total = ws.reduce((a, w) => a + w.length + 1, 0);
          let acc = 0;
          for (const w of ws) {
            const s = t + 0.06 + ((r.durationSeconds - 0.12) * acc) / total;
            acc += w.length + 1;
            words.push({ text: w, start: Number(s.toFixed(3)), end: Number((t + 0.06 + ((r.durationSeconds - 0.12) * acc) / total).toFixed(3)) });
          }
          speech.push({ start: t, end: t + r.durationSeconds });
          t += r.durationSeconds + gap;
        }
        await voice.provider.dispose?.();
        const wav = this.p('audio', 'review-tts.wav');
        const filter = parts.map((_, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=mono,apad=pad_dur=${gap}[p${i}]`).join(';') + `;anullsrc=r=48000:cl=mono,atrim=0:0.15[lead];[lead]${parts.map((_, i) => `[p${i}]`).join('')}concat=n=${parts.length + 1}:v=0:a=1[out]`;
        await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...parts.flatMap((p) => ['-i', p]), '-filter_complex', filter, '-map', '[out]', '-c:a', 'pcm_s16le', wav], { signal, timeoutMs: 120_000 });
        const out = { audioPath: wav, words, speech, durationSeconds: await audioDuration(wav), kind: 'narration' as const };
        await writeJson(voiceFile, out);
        if (voice.note) this.manifest.warnings.push(voice.note);
        return out;
      },
      () => readJson<VoiceOut>(voiceFile),
    );

    // ALIGNING_TIMELINE: cut list from the words + edit decision list (shots, overlays).
    const editFile = this.p('edit.json');
    const spineFile = this.p('spine.json');
    const edit = await this.step(
      'ALIGNING_TIMELINE',
      hashJson({ v: 'review-edit-5', voiceOut, plan, lip: media.map((m) => m.lipSync?.track.length), facts, images: images.map((a) => [a.id, a.sha256, a.role, a.description]), media: media.map((m) => [m.id, m.sha256, m.role, m.description]), d: request.durationSeconds }),
      editFile,
      async () => {
        const spine = buildSpine(plan.sourceAssetId ?? 'tts', voiceOut.words, facts, plan.mode === 'tts' ? 999 : request.durationSeconds, voiceOut.durationSeconds, voiceOut.speech);
        if (!spine.segments.length) throw new CoreError('validation', 'NO_SPEECH', 'No usable speech in the recording', { retryable: false });
        const heroImg = images.find((a) => a.isCutout) ?? images.find((a) => /front|hero/.test(a.role ?? '')) ?? images[0];
        const e = planReviewEdit({ spine, mode: plan.mode, arollAssetId: plan.mode === 'aroll' ? plan.sourceAssetId : undefined, broll: brollFrom(images, media, plan.mode === 'aroll' ? plan.sourceAssetId : undefined, plan.hideAssetIds ?? []), facts, contentType: request.contentType, endCardAssetId: heroImg?.id, ctaDefault: request.language === 'vi-VN' ? 'Xem ở giỏ hàng' : 'Tap the cart' });
        // Face-aware reframing: keep the reviewer's face in the 9:16 crop of landscape footage.
        const track = media.find((m) => m.id === plan.sourceAssetId)?.lipSync?.track ?? [];
        for (const sh of e.shots)
          if (sh.visual.kind === 'aroll') {
            const f = faceFocus(track, sh.visual.srcAt, sh.visual.srcAt + (sh.end - sh.start));
            if (f) Object.assign(sh.visual, { focusX: Number(f.x.toFixed(3)), focusY: Number(Math.min(0.6, f.y).toFixed(3)) });
          }
        await writeJson(spineFile, spine);
        await writeJson(editFile, e);
        return e;
      },
      () => readJson<ReviewEdit>(editFile),
    );
    const spine = await readJson<Spine>(spineFile);
    this.manifest.warnings.push(...edit.warnings);

    // GENERATING_CAPTIONS is part of composition here (word timing comes from the spine).
    this.manifest.stages.GENERATING_CAPTIONS = { status: 'skipped', attempts: 0, note: 'word captions built from the speech spine in BUILDING_COMPOSITION' };

    // BUILDING_COMPOSITION
    const projFile = this.p('project.json');
    const projectAssets: ProjectAsset[] = [
      ...images.map(({ id, path: p, sourcePath, sha256: s, width, height, hasAlpha, isCutout, dominantColor, role, description }) => ({ id, kind: 'image' as const, path: p, sourcePath, sha256: s, width, height, hasAlpha, isCutout, dominantColor, role, description })),
      ...media.filter((m) => m.kind === 'video').map((m) => ({ id: m.id, kind: 'video' as const, path: m.path, durationSeconds: m.durationSeconds, audioPath: m.audioPath, sourcePath: m.sourcePath, sha256: m.sha256, width: m.width, height: m.height, hasAlpha: false, isCutout: false, dominantColor: '#000000', role: m.role, description: m.description })),
    ];
    const project = await this.step(
      'BUILDING_COMPOSITION',
      hashJson({ v: [REVIEW_COMPOSE_VERSION, LAYOUT_VERSION], edit, spine, canvas, style: plan.style, assets: projectAssets.map((a) => [a.id, a.sha256, a.path]), captions: request.preferences.captions }),
      projFile,
      async () => {
        const proj = await composeReview({ projectId: jobId, canvas, language: request.language, platform: request.preferences.platform, style: plan.style, mood: intent.colorMood, edit, spine, speechAudioPath: voiceOut.audioPath, speechKind: voiceOut.kind, assets: projectAssets, facts, captions: request.preferences.captions, fontsDir: o.fontsDir });
        const v = validateProject(proj);
        if (!v.ok) throw new CoreError('validation', 'COMPOSITION_INVALID', v.issues.filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`).join('; '), { retryable: false });
        await writeJson(projFile, proj);
        if (proj.captionTracks[0]) {
          await atomicWrite(this.p('captions', 'captions.srt'), toSrt(proj, proj.captionTracks[0]));
          await atomicWrite(this.p('captions', 'captions.ass'), toAss(proj, proj.captionTracks[0], o.fontsDir));
        }
        return proj;
      },
      async () => VideoProject.parse(await readJson(projFile)),
    );
    const projectOnDisk = VideoProject.parse(await readJson(projFile));
    this.manifest.warnings.push(...projectOnDisk.meta.warnings);
    if (plan.mode !== 'tts') this.manifest.warnings.push('Captions come from automatic speech recognition: check their spelling. To fix a word, edit its "text" in spine.json and run: pnpm core:generate --job <id> --from BUILDING_COMPOSITION');
    return this.renderAndValidate(projectOnDisk, 'ffmpeg', true);
  }

  /** RENDERING + VALIDATING_OUTPUT (also used by `core:render --project`). */
  async renderAndValidate(project: VideoProject, rendererPref: 'auto' | 'ffmpeg' | 'hyperframes', requireAudio: boolean): Promise<JobResult> {
    const o = this.opts;
    const renderer = await this.chooseRenderer(rendererPref);
    const caps = await renderer.capabilities();
    const outFile = this.p('output', 'final.mp4');
    const renderInfoFile = this.p('output', 'render.json');
    const render = await this.step(
      'RENDERING',
      hashJson({ project, renderer: caps.version, crf: this.profile.finalCrf, preset: this.profile.x264Preset }),
      outFile,
      async (signal) => {
        const r = await renderer.render(project, {
          outDir: this.p('output'),
          workDir: this.p('composition', caps.id),
          fontsDir: o.fontsDir,
          encoder: 'auto',
          crf: this.profile.finalCrf,
          x264Preset: this.profile.x264Preset,
          timeoutMs: STAGE_TIMEOUT_MS.RENDERING!,
          signal,
          logger: this.log,
          onProgress: (f, m) => this.progress('RENDERING', f, m),
        });
        await writeJson(renderInfoFile, r);
        return r;
      },
      () => readJson<RenderResult>(renderInfoFile),
    );
    for (const f of render.fallbacks ?? []) this.manifest.warnings.push(`Renderer approximation: ${f}`);
    const stRec = this.manifest.stages.RENDERING;
    if (stRec && render.peakRssMb) stRec.peakRssMb = Math.max(stRec.peakRssMb ?? 0, render.peakRssMb);

    const quality = await this.step('VALIDATING_OUTPUT', randomBytes(4).toString('hex'), undefined, async (signal) => {
      const q = await new FfmpegQualityValidator().validate(outFile, project, { outDir: this.p('output'), requireAudio, signal });
      await writeJson(this.p('output', 'quality.json'), q);
      const mid = q.frames.find((f) => /scene-01 .*mid/.test(f.label)) ?? q.frames[1] ?? q.frames[0];
      if (mid) await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', mid.file, '-q:v', '3', this.p('output', 'thumbnail.jpg')], { timeoutMs: 30_000 });
      return q;
    });
    this.manifest.status = !quality.ok ? 'FAILED' : this.manifest.degraded.length ? 'DEGRADED' : 'COMPLETED';
    if (!quality.ok) this.manifest.error = { kind: 'validation', code: 'QUALITY_GATE_FAILED', message: 'Output failed quality gates (see report.json)' };
    this.manifest.currentStage = undefined;
    await this.saveManifest();
    const report = await this.writeReport(render, quality);
    return { jobId: this.manifest.jobId, dir: this.dir, status: this.manifest.status, output: outFile, report };
  }

  private async writeReport(render: unknown, quality: QualityReport | undefined) {
    const memEnd = await systemMemory();
    const memStart = await this.memStart;
    const out = this.p('output', 'final.mp4');
    const report = {
      jobId: this.manifest.jobId,
      status: this.manifest.status,
      profile: this.manifest.profile,
      degraded: this.manifest.degraded,
      warnings: [...new Set(this.manifest.warnings)],
      stages: Object.fromEntries(STAGES.map((s) => [s, this.manifest.stages[s] ? { status: this.manifest.stages[s]!.status, ms: this.manifest.stages[s]!.ms, attempts: this.manifest.stages[s]!.attempts, peakRssMb: this.manifest.stages[s]!.peakRssMb } : undefined])),
      totalMs: STAGES.reduce((a, s) => a + (this.manifest.stages[s]?.status === 'done' ? (this.manifest.stages[s]!.ms ?? 0) : 0), 0),
      resources: {
        swapDeltaMb: memEnd.swapUsedMb !== undefined && memStart.swapUsedMb !== undefined ? memEnd.swapUsedMb - memStart.swapUsedMb : null,
        memoryPressureEnd: memEnd.pressure ?? null,
        jobDiskMb: Math.round((await dirSizeBytes(this.dir)) / 1048576),
        outputMb: (await exists(out)) ? Number(((await stat(out)).size / 1048576).toFixed(2)) : null,
      },
      render,
      quality: quality ? { ok: quality.ok, technical: quality.technical, factual: quality.factual, contactSheet: quality.contactSheet, needsHumanReview: quality.needsHumanReview } : undefined,
      scorecard: quality ? scorecard(quality, this.manifest) : undefined,
      error: this.manifest.error,
    };
    await writeJson(this.p('report.json'), report);
    return report;
  }

  private async choosePlanner(pref: 'auto' | 'template' | 'llm'): Promise<{ planner: CreativePlanner; plannerNote?: string }> {
    if (pref === 'template') return { planner: new TemplatePlanner() };
    const llm = new LocalLLMPlanner({ model: this.opts.llmModel });
    const a = await llm.available(this.ctx);
    if (a.ok) return { planner: llm };
    if (pref === 'llm') throw new CoreError('provider', 'LLM_UNAVAILABLE', `planner=llm but the local LLM is unavailable: ${a.reason}`, { retryable: false });
    return { planner: new TemplatePlanner(), plannerNote: `LLM unavailable: ${a.reason}` };
  }

  private async chooseVoice(request: z.infer<typeof VideoGenerationRequest>): Promise<{ provider?: VoiceProvider; note?: string; reason?: string }> {
    const modelsDir = this.opts.modelsDir ?? defaultModelsDir();
    const threads = this.profile.name === 'LOW' ? 2 : 4;
    const reasons: string[] = [];
    const candidates: { p: VoiceProvider; note?: string }[] = [];
    const vid = request.preferences.voiceId;
    if (vid === 'vieneu') candidates.push({ p: new VieNeuVoice(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../scripts/vieneu_tts.py')) });
    else if (vid?.startsWith('say:')) candidates.push({ p: new MacSayVoice(vid.slice(4)) });
    else if (vid) candidates.push({ p: new SherpaPiperVoice(vid, modelsDir, threads) });
    if (request.language === 'vi-VN') {
      const male = request.preferences.voice === 'male';
      candidates.push({ p: new SherpaPiperVoice('vi-vais1000', modelsDir, threads), note: male ? 'A male voice was requested but no male Vietnamese voice with a clear licence is installed; using the female vi-vais1000 voice.' : undefined });
      candidates.push({ p: new MacSayVoice('Linh'), note: 'Using the macOS "Linh" system voice (smoke-test quality, commercial use not assumed).' });
    } else {
      candidates.push({ p: new MacSayVoice(request.preferences.voice === 'male' ? 'Daniel' : 'Samantha'), note: 'English narration uses a macOS system voice (smoke-test quality).' });
    }
    for (const c of candidates) {
      const a = await c.p.available();
      if (a.ok) {
        const info = c.p.info();
        const lic = info.commercialUse !== 'yes' ? `Voice ${info.voiceId} licence: ${info.license} (commercial use: ${info.commercialUse}).` : undefined;
        return { provider: c.p, note: [c.note, lic].filter(Boolean).join(' ') || undefined };
      }
      reasons.push(`${c.p.info().id}/${c.p.info().voiceId}: ${a.reason}`);
    }
    this.log.warn('no voice provider available', { reasons });
    return { reason: reasons.join('; ') };
  }

  private async chooseRenderer(pref: 'auto' | 'ffmpeg' | 'hyperframes') {
    if (pref === 'hyperframes') {
      const hf = new HyperFramesRenderer();
      const a = await hf.available();
      if (a.ok) return hf;
      this.manifest.warnings.push(`HyperFrames requested but unavailable (${a.reason}); rendered with FFmpeg.`);
    }
    return new FfmpegRenderer();
  }
}

function scorecard(q: QualityReport, m: Manifest) {
  const tech = q.technical.filter((c) => c.severity === 'gate');
  const techScore = Math.round((10 * tech.filter((c) => c.ok).length) / Math.max(1, tech.length));
  const facts = q.factual.every((f) => f.ok);
  return {
    note: 'Automated part only. Prompt adherence, visual design, animation, voice and subtitle quality need agent frame review and human review; they are not self-scored here.',
    automated: { technicalOutputQuality: `${techScore}/10`, contentAccuracyGate: facts ? 'pass' : 'fail' },
    mandatoryGates: {
      decodes: q.technical.find((c) => c.name === 'decodes without errors')?.ok ?? false,
      noWrongProductInfo: facts,
      narrationNotCut: q.technical.find((c) => c.name === 'narration not cut at the end')?.ok ?? null,
      degraded: m.degraded.length > 0,
    },
    humanReview: { promptAdherence: null, visualDesign: null, animationPacing: null, voiceQuality: null, subtitles: null },
  };
}

export async function quickHash(file: string) {
  return sha256(await readFile(file));
}
