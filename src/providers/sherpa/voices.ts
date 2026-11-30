import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, rm, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { exists, freeDiskGb } from '../../infrastructure/filesystem/safe.js';
import { run } from '../../infrastructure/process/run.js';
import { CoreError } from '../../core/errors.js';

export interface VoiceModelInfo {
  id: string;
  language: 'vi-VN' | 'en-US';
  gender: 'female' | 'male';
  archive: string;
  dir: string;
  onnx: string;
  sampleRate: number;
  sizeMb: number;
  license: string;
  commercialUse: 'unclear' | 'no' | 'yes';
  notes: string;
}

const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models';

/**
 * Piper VITS voices packaged by sherpa-onnx (Apache-2.0 runtime). Voice weights have their own
 * licenses: see docs/license-inventory.md before commercial use.
 */
export const knownVoices: VoiceModelInfo[] = [
  {
    id: 'vi-vais1000',
    language: 'vi-VN',
    gender: 'female',
    archive: `${RELEASE}/vits-piper-vi_VN-vais1000-medium.tar.bz2`,
    dir: 'vits-piper-vi_VN-vais1000-medium',
    onnx: 'vi_VN-vais1000-medium.onnx',
    sampleRate: 22050,
    sizeMb: 79,
    license: 'Dataset CC BY 4.0 (VAIS-1000); fine-tuned from Piper en_US lessac',
    commercialUse: 'unclear',
    notes: 'Default. Best of the three in our round-trip ASR test. Lessac base voice has research-oriented terms: verify before commercial use.',
  },
  {
    id: 'vi-25hours',
    language: 'vi-VN',
    gender: 'female',
    archive: `${RELEASE}/vits-piper-vi_VN-25hours_single-low.tar.bz2`,
    dir: 'vits-piper-vi_VN-25hours_single-low',
    onnx: 'vi_VN-25hours_single-low.onnx',
    sampleRate: 16000,
    sizeMb: 79,
    license: 'Unknown (model card)',
    commercialUse: 'unclear',
    notes: 'Low quality; espeak tone digits are dropped (unknown phonemes).',
  },
  {
    id: 'vi-vivos',
    language: 'vi-VN',
    gender: 'male',
    archive: `${RELEASE}/vits-piper-vi_VN-vivos-x_low.tar.bz2`,
    dir: 'vits-piper-vi_VN-vivos-x_low',
    onnx: 'vi_VN-vivos-x_low.onnx',
    sampleRate: 16000,
    sizeMb: 45,
    license: 'CC BY-NC-SA 4.0 (VIVOS)',
    commercialUse: 'no',
    notes: '65 speakers, x_low quality. Non-commercial only.',
  },
];

export function defaultModelsDir() {
  if (process.env.AVC_MODELS_DIR) return path.resolve(process.env.AVC_MODELS_DIR);
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '../../../models');
}

export const voicePaths = (v: VoiceModelInfo, modelsDir: string) => {
  const d = path.join(modelsDir, v.dir);
  return { dir: d, model: path.join(d, v.onnx), tokens: path.join(d, 'tokens.txt'), dataDir: path.join(d, 'espeak-ng-data') };
};

export async function voiceInstalled(v: VoiceModelInfo, modelsDir: string) {
  const p = voicePaths(v, modelsDir);
  return (await exists(p.model)) && (await exists(p.tokens)) && (await exists(p.dataDir));
}

/** Download + extract a voice. Refuses when free disk is under `minFreeGb` (resource protection). */
export async function installVoice(id: string, modelsDir: string, minFreeGb = 10, log: (s: string) => void = () => {}) {
  const v = knownVoices.find((x) => x.id === id);
  if (!v) throw new CoreError('validation', 'UNKNOWN_VOICE', `Unknown voice ${id}. Known: ${knownVoices.map((x) => x.id).join(', ')}`);
  if (await voiceInstalled(v, modelsDir)) return voicePaths(v, modelsDir);
  await mkdir(modelsDir, { recursive: true });
  const free = await freeDiskGb(modelsDir);
  if (free < minFreeGb) throw new CoreError('resource', 'LOW_DISK', `Only ${free.toFixed(1)} GB free; refusing to download (${minFreeGb} GB minimum)`, { retryable: false });
  const tmp = path.join(modelsDir, `${v.dir}.tar.bz2.part`);
  log(`Downloading ${v.id} (~${v.sizeMb} MB) from ${v.archive}`);
  const res = await fetch(v.archive);
  if (!res.ok || !res.body) throw new CoreError('provider', 'DOWNLOAD_FAILED', `Download failed: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp));
  const size = (await stat(tmp)).size;
  if (size < 1_000_000) throw new CoreError('provider', 'DOWNLOAD_FAILED', `Downloaded archive is only ${size} bytes`);
  await run('tar', ['xjf', tmp, '-C', modelsDir], { timeoutMs: 300_000 });
  await rm(tmp, { force: true });
  if (!(await voiceInstalled(v, modelsDir))) throw new CoreError('provider', 'INSTALL_INCOMPLETE', `Voice ${id} extracted but files are missing`);
  log(`Installed ${v.id} in ${voicePaths(v, modelsDir).dir}`);
  return voicePaths(v, modelsDir);
}
