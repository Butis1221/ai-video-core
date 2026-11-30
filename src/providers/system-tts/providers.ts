import path from 'node:path';
import { rm } from 'node:fs/promises';
import type { RunContext, VoiceProvider, VoiceProviderInfo, VoiceSegmentRequest, VoiceSegmentResult } from '../../core/contracts/index.js';
import { CoreError } from '../../core/errors.js';
import { ensureDir, exists, hashJson } from '../../infrastructure/filesystem/safe.js';
import { probe, run } from '../../infrastructure/process/run.js';
import { audioDuration } from '../ffmpeg/probe.js';

/**
 * macOS `say` fallback for smoke tests (voice "Linh" for vi-VN when installed). Apple's system
 * voices are not assumed to be licensed for commercial distribution.
 */
export class MacSayVoice implements VoiceProvider {
  constructor(private readonly voice = 'Linh') {}
  info(): VoiceProviderInfo {
    return { id: 'macos-say', version: 'system', voiceId: this.voice, languages: ['vi-VN', 'en-US'], commercialUse: 'unclear', license: 'Apple system voice (smoke tests only)', wordTimestamps: false };
  }
  async available() {
    if (process.platform !== 'darwin') return { ok: false, reason: 'macOS only' };
    const list = await probe('say', ['-v', '?']);
    if (!list || !new RegExp(`^${this.voice}\\s`, 'm').test(list)) return { ok: false, reason: `voice ${this.voice} not installed (System Settings > Accessibility > Spoken Content)` };
    return { ok: true };
  }
  async synthesize(seg: VoiceSegmentRequest, outDir: string, ctx: RunContext): Promise<VoiceSegmentResult> {
    await ensureDir(outDir);
    const key = hashJson({ p: 'say', v: this.voice, t: seg.spokenText, s: seg.speed }).slice(0, 16);
    const file = path.join(outDir, `${seg.id}-${key}.wav`);
    if (!(await exists(file))) {
      const aiff = `${file}.aiff`;
      const rate = Math.round(175 * seg.speed);
      await run('say', ['-v', this.voice, '-r', String(rate), '-o', aiff, '--', seg.spokenText], { signal: ctx.signal, timeoutMs: 60_000 });
      await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', aiff, '-ar', '22050', '-ac', '1', '-af', 'loudnorm=I=-18:TP=-1.5', file], { signal: ctx.signal, timeoutMs: 60_000 });
      await rm(aiff, { force: true });
    }
    return { id: seg.id, path: file, durationSeconds: await audioDuration(file), sampleRate: 22050, cached: false };
  }
}

/**
 * VieNeu-TTS (Apache-2.0 code; check the weights' terms) through a Python sidecar run with uv.
 * Runs one batch per job so the model loads once. Needs `pip install vieneu` (CPU, torch-free)
 * and the model weights from Hugging Face on first use.
 */
export class VieNeuVoice implements VoiceProvider {
  constructor(
    private readonly scriptPath: string,
    private readonly voice = 'auto',
  ) {}
  info(): VoiceProviderInfo {
    return { id: 'vieneu', version: 'vieneu (pip)', voiceId: this.voice, languages: ['vi-VN'], commercialUse: 'unclear', license: 'Code Apache-2.0; model weights: see model card', wordTimestamps: false };
  }
  async available() {
    if (process.env.AVC_ENABLE_VIENEU !== '1') return { ok: false, reason: 'disabled (set AVC_ENABLE_VIENEU=1 after installing vieneu, see docs/voice.md)' };
    const uv = await probe('uv', ['--version']);
    if (!uv) return { ok: false, reason: 'uv not installed' };
    return { ok: true };
  }
  async synthesize(seg: VoiceSegmentRequest, outDir: string, ctx: RunContext): Promise<VoiceSegmentResult> {
    const [r] = await this.synthesizeMany([seg], outDir, ctx);
    return r!;
  }
  async synthesizeMany(segs: VoiceSegmentRequest[], outDir: string, ctx: RunContext): Promise<VoiceSegmentResult[]> {
    await ensureDir(outDir);
    const jobs = segs.map((s) => ({ id: s.id, text: s.spokenText, out: path.join(outDir, `${s.id}-${hashJson({ p: 'vieneu', v: this.voice, t: s.spokenText }).slice(0, 16)}.wav`) }));
    const todo = [];
    for (const j of jobs) if (!(await exists(j.out))) todo.push(j);
    if (todo.length) {
      const reqFile = path.join(outDir, `vieneu-batch-${Date.now()}.json`);
      const { writeFile } = await import('node:fs/promises');
      await writeFile(reqFile, JSON.stringify({ voice: this.voice, items: todo }));
      await run('uv', ['run', '--with', 'vieneu', 'python', this.scriptPath, reqFile], { signal: ctx.signal, timeoutMs: ctx.profile.llm.timeoutMs * 4, monitor: true });
      await rm(reqFile, { force: true });
    }
    const out: VoiceSegmentResult[] = [];
    for (const j of jobs) {
      if (!(await exists(j.out))) throw new CoreError('provider', 'TTS_FAILED', `VieNeu did not produce ${j.id}`);
      out.push({ id: j.id, path: j.out, durationSeconds: await audioDuration(j.out), sampleRate: 0, cached: !todo.includes(j) });
    }
    return out;
  }
}
