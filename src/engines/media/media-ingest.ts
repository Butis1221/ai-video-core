import path from 'node:path';
import { stat } from 'node:fs/promises';
import { CoreError } from '../../core/errors.js';
import type { AssetInput } from '../../core/domain/request.js';
import { ensureDir, exists, readHead, sha256, sha256File } from '../../infrastructure/filesystem/safe.js';
import { run } from '../../infrastructure/process/run.js';
import { ffprobe } from '../../providers/ffmpeg/probe.js';

export const MEDIA_INGEST_VERSION = 'media-1';

export interface MediaLimits {
  maxVideoBytes: number;
  maxAudioBytes: number;
  maxMediaSeconds: number;
  /** Long side of the video proxy (never upscaled). */
  proxyLongSide: number;
  proxyFps: number;
}

export const DEFAULT_MEDIA_LIMITS: MediaLimits = { maxVideoBytes: 600 * 1024 * 1024, maxAudioBytes: 100 * 1024 * 1024, maxMediaSeconds: 300, proxyLongSide: 1280, proxyFps: 30 };

export interface MediaAnalysis {
  id: string;
  kind: 'video' | 'audio';
  sourcePath: string;
  sha256: string;
  /** CFR H.264 proxy (video) without audio, orientation applied. */
  path: string;
  /** 48 kHz mono WAV of the sound track (if any). */
  audioPath?: string;
  /** 16 kHz mono WAV for speech recognition (if any). */
  asrPath?: string;
  width: number;
  height: number;
  durationSeconds: number;
  fps: number;
  hasAudio: boolean;
  role?: string;
  description?: string;
  /** Loudness of the sound track (mean / max dB) to tell speech from silence or noise. */
  meanVolumeDb?: number;
}

/** Container sniffing from magic bytes (extensions lie). */
export function sniffMediaType(head: Buffer): 'mp4' | 'mov' | 'webm' | 'm4a' | 'mp3' | 'wav' | 'aac' | 'ogg' | undefined {
  if (head.length >= 12 && head.toString('latin1', 4, 8) === 'ftyp') {
    const brand = head.toString('latin1', 8, 12);
    if (/^M4A |^M4B /.test(brand)) return 'm4a';
    if (/^qt  /.test(brand)) return 'mov';
    return 'mp4';
  }
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'webm';
  if (head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (head.length >= 3 && head.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  if (head.length >= 2 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0) return (head[1]! & 0x06) === 0 ? 'aac' : 'mp3';
  if (head.length >= 4 && head.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  return undefined;
}

export async function validateMediaFile(file: string, kind: 'video' | 'audio', limits: MediaLimits, id: string) {
  if (!(await exists(file))) throw new CoreError('validation', 'ASSET_NOT_FOUND', `${kind} "${id}" not found: ${file}`, { retryable: false });
  const st = await stat(file);
  const max = kind === 'video' ? limits.maxVideoBytes : limits.maxAudioBytes;
  if (st.size > max) throw new CoreError('validation', 'ASSET_TOO_LARGE', `${kind} "${id}" is ${(st.size / 1048576).toFixed(0)} MB (max ${(max / 1048576).toFixed(0)} MB)`, { retryable: false });
  const type = sniffMediaType(await readHead(file, 16));
  if (!type) throw new CoreError('validation', 'ASSET_NOT_MEDIA', `File for "${id}" is not a recognised ${kind} (MP4/MOV/WebM${kind === 'audio' ? '/M4A/MP3/WAV/AAC/OGG' : ''})`, { retryable: false });
  if (kind === 'video' && !['mp4', 'mov', 'webm'].includes(type)) throw new CoreError('validation', 'ASSET_NOT_VIDEO', `"${id}" is ${type}, not a video`, { retryable: false });
  let p;
  try {
    p = await ffprobe(file);
  } catch (e) {
    throw new CoreError('validation', 'ASSET_CORRUPT', `${kind} "${id}" cannot be read: ${(e as Error).message}`, { retryable: false });
  }
  if (kind === 'video' && !p.video) throw new CoreError('validation', 'ASSET_NO_VIDEO', `"${id}" has no video stream`, { retryable: false });
  if (kind === 'audio' && !p.audio) throw new CoreError('validation', 'ASSET_NO_AUDIO', `"${id}" has no audio stream`, { retryable: false });
  if (!(p.durationSeconds > 0.3)) throw new CoreError('validation', 'ASSET_TOO_SHORT', `${kind} "${id}" is shorter than 0.3 s`, { retryable: false });
  if (p.durationSeconds > limits.maxMediaSeconds) throw new CoreError('validation', 'ASSET_TOO_LONG', `${kind} "${id}" is ${p.durationSeconds.toFixed(0)} s (max ${limits.maxMediaSeconds} s)`, { retryable: false });
  return { type, probe: p };
}

/**
 * Normalise a phone clip / recording once: constant frame rate H.264 proxy with rotation applied
 * (seeking and filtering become exact and cheap), plus audio for mixing (48 kHz) and for speech
 * recognition (16 kHz). Cached by source hash + version. Sources are never modified.
 */
export async function ingestMedia(input: AssetInput, sourcePath: string, outDir: string, limits: MediaLimits, signal?: AbortSignal): Promise<MediaAnalysis> {
  const kind = input.type === 'audio' ? 'audio' : 'video';
  const { probe } = await validateMediaFile(sourcePath, kind, limits, input.id);
  await ensureDir(outDir);
  const sha = await sha256File(sourcePath);
  const key = sha256(`${sha}:${MEDIA_INGEST_VERSION}:${limits.proxyLongSide}:${limits.proxyFps}`).slice(0, 12);
  const base = path.join(outDir, `${input.id}-${key}`);
  const hasAudio = !!probe.audio;
  let width = 0;
  let height = 0;
  let proxy = '';
  if (kind === 'video') {
    proxy = `${base}.proxy.mp4`;
    if (!(await exists(proxy))) {
      const L = limits.proxyLongSide;
      // ffmpeg applies the rotation metadata automatically; fps= makes the clip constant-frame-rate.
      const vf = `scale='if(gte(iw,ih),min(${L},iw),-2)':'if(gte(iw,ih),-2,min(${L},ih))':flags=lanczos,fps=${limits.proxyFps},format=yuv420p,setsar=1`;
      await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', sourcePath, '-map', '0:v:0', '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', String(limits.proxyFps / 2), '-an', `${proxy}.tmp.mp4`], { signal, timeoutMs: 600_000 });
      const { rename } = await import('node:fs/promises');
      await rename(`${proxy}.tmp.mp4`, proxy);
    }
    const pp = await ffprobe(proxy);
    width = pp.video!.width;
    height = pp.video!.height;
  }
  let audioPath: string | undefined;
  let asrPath: string | undefined;
  let meanVolumeDb: number | undefined;
  if (hasAudio) {
    audioPath = `${base}.48k.wav`;
    asrPath = `${base}.16k.wav`;
    if (!(await exists(audioPath))) await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', sourcePath, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', audioPath], { signal, timeoutMs: 300_000 });
    if (!(await exists(asrPath))) await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', audioPath, '-af', 'highpass=f=80', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', asrPath], { signal, timeoutMs: 300_000 });
    const vd = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', audioPath, '-af', 'volumedetect', '-f', 'null', '-'], { signal, timeoutMs: 120_000 });
    meanVolumeDb = Number(/mean_volume: (-?[\d.]+) dB/.exec(vd.stderr)?.[1] ?? -99);
  }
  if (kind === 'audio') proxy = audioPath!;
  return {
    id: input.id,
    kind,
    sourcePath,
    sha256: sha,
    path: proxy,
    audioPath,
    asrPath,
    width,
    height,
    durationSeconds: kind === 'video' ? Math.min(probe.durationSeconds, (await ffprobe(proxy)).durationSeconds) : probe.durationSeconds,
    fps: kind === 'video' ? limits.proxyFps : 0,
    hasAudio,
    role: input.role,
    description: input.description,
    meanVolumeDb,
  };
}
