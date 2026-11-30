import path from 'node:path';
import { createRequire } from 'node:module';
import type { RunContext, VoiceProvider, VoiceProviderInfo, VoiceSegmentRequest, VoiceSegmentResult } from '../../core/contracts/index.js';
import { CoreError } from '../../core/errors.js';
import { ensureDir, exists, hashJson } from '../../infrastructure/filesystem/safe.js';
import { audioDuration } from '../ffmpeg/probe.js';
import { knownVoices, voiceInstalled, voicePaths, type VoiceModelInfo } from './voices.js';

const require = createRequire(import.meta.url);

interface SherpaTts {
  generate(o: { text: string; sid: number; speed: number }): { samples: Float32Array; sampleRate: number };
}

/**
 * Local Vietnamese TTS: Piper VITS voices through sherpa-onnx (ONNX Runtime, CPU, no Python, no
 * PyTorch). Loaded lazily in-process, kept for the job, released by dispose().
 */
export class SherpaPiperVoice implements VoiceProvider {
  private tts?: SherpaTts;
  private readonly voice: VoiceModelInfo;
  constructor(
    voiceId: string,
    private readonly modelsDir: string,
    private readonly numThreads = 2,
  ) {
    const v = knownVoices.find((x) => x.id === voiceId);
    if (!v) throw new CoreError('validation', 'UNKNOWN_VOICE', `Unknown voice ${voiceId}`);
    this.voice = v;
  }

  info(): VoiceProviderInfo {
    return {
      id: 'sherpa-piper',
      version: 'sherpa-onnx-node@1.13.8',
      voiceId: this.voice.id,
      languages: [this.voice.language],
      gender: this.voice.gender,
      commercialUse: this.voice.commercialUse,
      license: this.voice.license,
      wordTimestamps: false,
    };
  }

  async available() {
    if (!(await voiceInstalled(this.voice, this.modelsDir))) return { ok: false, reason: `voice ${this.voice.id} not installed (pnpm core:models install ${this.voice.id})` };
    try {
      require('sherpa-onnx-node');
    } catch (e) {
      return { ok: false, reason: `sherpa-onnx-node failed to load: ${(e as Error).message}` };
    }
    return { ok: true };
  }

  private load(): SherpaTts {
    if (this.tts) return this.tts;
    const sherpa = require('sherpa-onnx-node');
    const p = voicePaths(this.voice, this.modelsDir);
    this.tts = new sherpa.OfflineTts({
      model: { vits: { model: p.model, tokens: p.tokens, dataDir: p.dataDir, noiseScale: 0.667, noiseScaleW: 0.8, lengthScale: 1.0 }, numThreads: this.numThreads, provider: 'cpu', debug: false },
      maxNumSentences: 1,
    }) as SherpaTts;
    return this.tts;
  }

  async synthesize(seg: VoiceSegmentRequest, outDir: string, ctx: RunContext): Promise<VoiceSegmentResult> {
    if (ctx.signal?.aborted) throw new CoreError('cancelled', 'CANCELLED', 'cancelled', { retryable: false });
    await ensureDir(outDir);
    const key = hashJson({ p: this.info().id, v: this.info().version, voice: this.voice.id, text: seg.spokenText, speed: seg.speed }).slice(0, 16);
    const file = path.join(outDir, `${seg.id}-${key}.wav`);
    if (await exists(file)) return { id: seg.id, path: file, durationSeconds: await audioDuration(file), sampleRate: this.voice.sampleRate, cached: true };
    const tts = this.load();
    const sherpa = require('sherpa-onnx-node');
    const audio = tts.generate({ text: seg.spokenText, sid: 0, speed: seg.speed });
    if (!audio.samples.length) throw new CoreError('provider', 'TTS_EMPTY', `TTS produced no audio for ${seg.id}`);
    // Peak-normalise to -1 dBFS so clips have a consistent level before the final loudness pass.
    let peak = 0;
    for (const v of audio.samples) peak = Math.max(peak, Math.abs(v));
    const gain = peak > 0 ? 0.891 / peak : 1;
    const samples = new Float32Array(audio.samples.length);
    for (let i = 0; i < samples.length; i++) samples[i] = audio.samples[i]! * gain;
    const tmp = `${file}.tmp.wav`;
    sherpa.writeWave(tmp, { samples, sampleRate: audio.sampleRate });
    const { rename } = await import('node:fs/promises');
    await rename(tmp, file);
    return { id: seg.id, path: file, durationSeconds: await audioDuration(file), sampleRate: audio.sampleRate, peakDb: 20 * Math.log10(peak * gain), cached: false };
  }

  async dispose() {
    this.tts = undefined; // native memory is released when the object is collected
    if (global.gc) global.gc();
  }
}
