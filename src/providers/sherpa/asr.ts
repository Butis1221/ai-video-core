import path from 'node:path';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import { CoreError } from '../../core/errors.js';
import { exists, hashJson, readJson, writeJson } from '../../infrastructure/filesystem/safe.js';
import { run } from '../../infrastructure/process/run.js';
import { defaultModelsDir } from './voices.js';

const require = createRequire(import.meta.url);

export const ASR_MODEL = {
  id: 'vi-zipformer',
  dir: 'sherpa-onnx-zipformer-vi-int8-2025-04-20',
  archive: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-zipformer-vi-int8-2025-04-20.tar.bz2',
  sizeMb: 75,
};
export const ASR_VERSION = 'asr-zipformer-vi-1';

export interface Word {
  text: string;
  start: number;
  end: number;
}

export interface Transcript {
  version: string;
  sourceDurationSeconds: number;
  words: Word[];
  /** Speech regions found by silence detection (seconds in the source). */
  speech: { start: number; end: number }[];
  text: string;
}

export async function asrAvailable(modelsDir = defaultModelsDir()) {
  const d = path.join(modelsDir, ASR_MODEL.dir);
  return (await exists(path.join(d, 'tokens.txt'))) && (await exists(path.join(d, 'encoder-epoch-12-avg-8.int8.onnx')));
}

/** Speech regions from ffmpeg silencedetect (robust on phone recordings, no extra model). */
export async function speechRegions(wav16k: string, opts: { noiseDb?: number; minSilence?: number; signal?: AbortSignal } = {}) {
  const r = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', wav16k, '-af', `silencedetect=n=${opts.noiseDb ?? -38}dB:d=${opts.minSilence ?? 0.28}`, '-f', 'null', '-'], { signal: opts.signal, timeoutMs: 120_000 });
  const dur = Number(/Duration: (\d+):(\d+):([\d.]+)/.exec(r.stderr)?.slice(1).reduce((a, v, i) => a + Number(v) * [3600, 60, 1][i]!, 0) ?? 0);
  const silences: { start: number; end: number }[] = [];
  let cur: number | undefined;
  for (const line of r.stderr.split('\n')) {
    const s = /silence_start: (-?[\d.]+)/.exec(line);
    const e = /silence_end: ([\d.]+)/.exec(line);
    if (s) cur = Math.max(0, Number(s[1]));
    if (e && cur !== undefined) {
      silences.push({ start: cur, end: Number(e[1]) });
      cur = undefined;
    }
  }
  if (cur !== undefined) silences.push({ start: cur, end: dur });
  const speech: { start: number; end: number }[] = [];
  let t = 0;
  for (const s of silences) {
    if (s.start - t > 0.12) speech.push({ start: t, end: s.start });
    t = s.end;
  }
  if (dur - t > 0.12) speech.push({ start: t, end: dur });
  return { speech, durationSeconds: dur };
}

/**
 * Offline Vietnamese speech recognition with token timestamps (sherpa-onnx Zipformer,
 * CPU). Long recordings are split at silences into chunks <= 20 s. Cached next to the audio.
 */
export class VietnameseAsr {
  private rec?: { createStream(): { acceptWaveform(w: unknown): void }; decode(s: unknown): void; getResult(s: unknown): { text: string; tokens: string[]; timestamps: number[] } };
  constructor(private readonly modelsDir = defaultModelsDir(), private readonly threads = 2) {}

  private load() {
    if (this.rec) return this.rec;
    const sherpa = require('sherpa-onnx-node');
    const d = path.join(this.modelsDir, ASR_MODEL.dir);
    this.rec = new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: { transducer: { encoder: path.join(d, 'encoder-epoch-12-avg-8.int8.onnx'), decoder: path.join(d, 'decoder-epoch-12-avg-8.onnx'), joiner: path.join(d, 'joiner-epoch-12-avg-8.int8.onnx') }, tokens: path.join(d, 'tokens.txt'), numThreads: this.threads, provider: 'cpu' },
    });
    return this.rec!;
  }

  async transcribe(wav16k: string, cacheFile: string, signal?: AbortSignal): Promise<Transcript> {
    if (await exists(cacheFile)) {
      const c = await readJson<Transcript>(cacheFile);
      if (c.version === ASR_VERSION) return c;
    }
    if (!(await asrAvailable(this.modelsDir))) throw new CoreError('provider', 'ASR_UNAVAILABLE', `Speech recognition model not installed (pnpm core:models install ${ASR_MODEL.id})`, { retryable: false });
    const { speech, durationSeconds } = await speechRegions(wav16k, { signal });
    // Group speech regions into chunks of at most ~20 s with a little context.
    const chunks: { start: number; end: number }[] = [];
    for (const r of speech) {
      const last = chunks[chunks.length - 1];
      if (last && r.end - last.start <= 20 && r.start - last.end < 1.2) last.end = r.end;
      else chunks.push({ ...r });
    }
    const sherpa = require('sherpa-onnx-node');
    const rec = this.load();
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'avc-asr-'));
    const words: Word[] = [];
    try {
      for (const [i, c] of chunks.entries()) {
        if (signal?.aborted) throw new CoreError('cancelled', 'CANCELLED', 'cancelled', { retryable: false });
        const s = Math.max(0, c.start - 0.15);
        const e = Math.min(durationSeconds, c.end + 0.2);
        const f = path.join(tmp, `c${i}.wav`);
        await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', s.toFixed(3), '-to', e.toFixed(3), '-i', wav16k, '-ac', '1', '-ar', '16000', f], { signal, timeoutMs: 60_000 });
        const wave = sherpa.readWave(f);
        const st = rec.createStream();
        st.acceptWaveform({ sampleRate: wave.sampleRate, samples: wave.samples });
        rec.decode(st);
        const res = rec.getResult(st);
        // BPE tokens: "▁" / leading space starts a new word.
        let cur: Word | undefined;
        res.tokens.forEach((tok, k) => {
          const t0 = s + (res.timestamps[k] ?? 0);
          const isStart = /^[\s▁]/.test(tok) || !cur;
          const clean = tok.replace(/^[\s▁]+/, '');
          if (isStart) {
            if (cur) words.push(cur);
            cur = { text: clean, start: t0, end: t0 + 0.2 };
          } else if (cur) {
            cur.text += clean;
            cur.end = t0 + 0.2;
          }
        });
        if (cur) words.push(cur);
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
    // End of a word = start of the next word (bounded), or the end of its speech region.
    for (let k = 0; k < words.length; k++) {
      const w = words[k]!;
      const next = words[k + 1];
      const region = speech.find((r) => w.start >= r.start - 0.2 && w.start <= r.end + 0.2);
      const limit = Math.min(next ? next.start : Infinity, region ? region.end + 0.05 : Infinity, w.start + 0.9);
      w.end = Number(Math.max(w.start + 0.08, limit).toFixed(3));
      w.start = Number(w.start.toFixed(3));
      w.text = w.text.toLocaleLowerCase('vi-VN');
    }
    const t: Transcript = { version: ASR_VERSION, sourceDurationSeconds: durationSeconds, words: words.filter((w) => w.text), speech, text: words.map((w) => w.text).join(' ') };
    await writeJson(cacheFile, t);
    return t;
  }
}

export const transcriptCacheKey = (sha: string) => hashJson({ sha, v: ASR_VERSION }).slice(0, 12);

/** Download the speech recognition model (~75 MB) after a free-disk check. */
export async function installAsr(modelsDir = defaultModelsDir(), minFreeGb = 10, log: (s: string) => void = () => {}) {
  if (await asrAvailable(modelsDir)) return;
  const { mkdir, stat } = await import('node:fs/promises');
  const { createWriteStream } = await import('node:fs');
  const { Readable } = await import('node:stream');
  const { pipeline } = await import('node:stream/promises');
  const { freeDiskGb } = await import('../../infrastructure/filesystem/safe.js');
  await mkdir(modelsDir, { recursive: true });
  const free = await freeDiskGb(modelsDir);
  if (free < minFreeGb) throw new CoreError('resource', 'LOW_DISK', `Only ${free.toFixed(1)} GB free; refusing to download`, { retryable: false });
  log(`Downloading ${ASR_MODEL.id} (~${ASR_MODEL.sizeMb} MB)`);
  const res = await fetch(ASR_MODEL.archive);
  if (!res.ok || !res.body) throw new CoreError('provider', 'DOWNLOAD_FAILED', `HTTP ${res.status}`);
  const tmp = path.join(modelsDir, `${ASR_MODEL.dir}.tar.bz2.part`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp));
  if ((await stat(tmp)).size < 1_000_000) throw new CoreError('provider', 'DOWNLOAD_FAILED', 'archive too small');
  await run('tar', ['xjf', tmp, '-C', modelsDir], { timeoutMs: 300_000 });
  await rm(tmp, { force: true });
  log(`Installed ${ASR_MODEL.id}`);
}
