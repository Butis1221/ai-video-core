import path from 'node:path';
import type { VideoProject } from '../../core/domain/project.js';
import { run } from '../../infrastructure/process/run.js';
import { ensureDir, exists, hashJson, sha256File } from '../../infrastructure/filesystem/safe.js';

/**
 * Mix every audio track of the project into one 48 kHz stereo WAV of exactly the video length.
 * Narration clips are placed with adelay; music (user-supplied only) is looped, lowered and ducked
 * under the voice with sidechaincompress. A limiter prevents clipping. Shared by all renderers.
 */
export async function mixProjectAudio(project: VideoProject, workDir: string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<string | undefined> {
  const tracks = project.audioTracks;
  if (!tracks.length) return undefined;
  const fps = project.canvas.fps;
  const total = project.durationFrames / fps;
  const hashes = await Promise.all(tracks.map((t) => sha256File(t.path)));
  const key = hashJson({ v: 'mix-4', tracks: tracks.map((t, i) => ({ ...t, path: hashes[i] })), total }).slice(0, 16);
  const out = path.join(await ensureDir(path.join(workDir, 'audio')), `mix-${key}.wav`);
  if (await exists(out)) return out;

  const args: string[] = ['-hide_banner', '-loglevel', 'error', '-y'];
  const narr = tracks.filter((t) => t.kind === 'narration' || t.kind === 'speech' || t.kind === 'source');
  const music = tracks.filter((t) => t.kind === 'music');
  for (const t of narr) args.push('-i', t.path);
  for (const t of music) args.push('-stream_loop', '-1', '-i', t.path);
  const parts: string[] = [];
  const labels: string[] = [];
  narr.forEach((t, i) => {
    const ms = Math.round((t.startFrame / fps) * 1000);
    const d = t.durationFrames / fps;
    const fade = (t.fadeMs ?? 0) / 1000;
    const trim = t.sourceInSeconds || t.kind !== 'narration' ? `atrim=start=${(t.sourceInSeconds ?? 0).toFixed(3)}:duration=${d.toFixed(3)},asetpts=PTS-STARTPTS,` : '';
    const fades = fade > 0 ? `afade=t=in:d=${fade.toFixed(3)},afade=t=out:st=${Math.max(0, d - fade).toFixed(3)}:d=${fade.toFixed(3)},` : '';
    // Real voice: remove rumble and even out the level a little before the final loudness pass.
    const voice = t.kind === 'speech' ? 'highpass=f=80,acompressor=threshold=-22dB:ratio=2.5:attack=8:release=120:makeup=2,' : '';
    parts.push(`[${i}:a]aresample=48000,${trim}${voice}${fades}aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${t.volume},adelay=${ms}:all=1[n${i}]`);
    labels.push(`[n${i}]`);
  });
  let voice = '';
  if (labels.length === 1) {
    parts.push(`${labels[0]}apad,atrim=0:${total.toFixed(3)}[voice]`);
    voice = '[voice]';
  } else if (labels.length > 1) {
    parts.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest,apad,atrim=0:${total.toFixed(3)}[voice]`);
    voice = '[voice]';
  }
  let final = voice;
  if (music.length) {
    const m = music[0]!;
    const mi = narr.length;
    parts.push(`[${mi}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${m.volume},atrim=0:${total.toFixed(3)},afade=t=in:d=0.6,afade=t=out:st=${Math.max(0, total - 1.2).toFixed(3)}:d=1.2[mus]`);
    if (voice) {
      parts.push(`[voice]asplit=2[v1][v2]`);
      parts.push(`[mus][v1]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350[duck]`);
      parts.push(`[duck][v2]amix=inputs=2:normalize=0:duration=first[mixed]`);
      final = '[mixed]';
    } else final = '[mus]';
  }
  parts.push(`${final}loudnorm=I=-16:TP=-2:LRA=11,aresample=48000,aformat=channel_layouts=stereo,alimiter=limit=0.89:level=false,atrim=0:${total.toFixed(3)}[out]`);
  args.push('-filter_complex', parts.join(';'), '-map', '[out]', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', out + '.tmp.wav');
  await run('ffmpeg', args, { signal: opts.signal, timeoutMs: opts.timeoutMs ?? 120_000 });
  const { rename } = await import('node:fs/promises');
  await rename(out + '.tmp.wav', out);
  return out;
}
