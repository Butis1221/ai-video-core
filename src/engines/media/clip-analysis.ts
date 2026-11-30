import { run } from '../../infrastructure/process/run.js';

/** Per-window quality of a clip, used to pick the best B-roll segment. */
export interface ClipQuality {
  windowSeconds: number;
  /** Blur per window (ffmpeg blurdetect, lower = sharper). */
  blur: number[];
  /** Mean absolute luma change per window (camera / subject motion; very high = shaky). */
  motion: number[];
  /** Scene cuts inside the clip (seconds). */
  cuts: number[];
  /** Mean brightness per window (0..255): too dark windows are avoided. */
  luma: number[];
}

/**
 * One cheap pass over a downscaled proxy: blurdetect + scene change score + brightness, sampled
 * every frame and averaged per window.
 */
export async function analyseClip(proxy: string, durationSeconds: number, opts: { windowSeconds?: number; signal?: AbortSignal } = {}): Promise<ClipQuality> {
  const W = opts.windowSeconds ?? 0.5;
  const n = Math.max(1, Math.ceil(durationSeconds / W));
  const vf = 'fps=10,scale=240:-2,blurdetect=block_width=16:block_height=16,scdet=threshold=12,signalstats,metadata=print:file=-';
  const r = await run('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', '-i', proxy, '-vf', vf, '-an', '-f', 'null', '-'], { signal: opts.signal, timeoutMs: 600_000, maxBuffer: 64 * 1024 * 1024 });
  const blur: number[][] = Array.from({ length: n }, () => []);
  const motion: number[][] = Array.from({ length: n }, () => []);
  const luma: number[][] = Array.from({ length: n }, () => []);
  const cuts: number[] = [];
  let t = 0;
  for (const line of r.stdout.split('\n')) {
    const pt = /pts_time:([\d.]+)/.exec(line);
    if (pt) {
      t = Number(pt[1]);
      continue;
    }
    const i = Math.min(n - 1, Math.floor(t / W));
    const m = /^lavfi\.(\w+(?:\.\w+)?)=(-?[\d.]+)/.exec(line.trim());
    if (!m) continue;
    const [, key, v] = m;
    const val = Number(v);
    if (key === 'blur') blur[i]!.push(val);
    else if (key === 'scd.score') motion[i]!.push(val);
    else if (key === 'scd.time') cuts.push(val);
    else if (key === 'signalstats.YAVG') luma[i]!.push(val);
  }
  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  return { windowSeconds: W, blur: blur.map(avg), motion: motion.map(avg), cuts: [...new Set(cuts.map((c) => Number(c.toFixed(2))))], luma: luma.map(avg) };
}

/**
 * Best segment of `length` seconds: sharp, not too dark, not shaky, no scene cut inside, away from
 * the first/last 0.3 s (phone clips often start/end with a jolt). Returns the start time.
 */
export function bestSegment(q: ClipQuality, durationSeconds: number, length: number, avoid: { start: number; end: number }[] = []): { start: number; score: number } | undefined {
  if (length > durationSeconds - 0.1) return durationSeconds >= length * 0.8 ? { start: 0, score: 0 } : undefined;
  const W = q.windowSeconds;
  const finite = (a: number[]) => a.filter((x) => Number.isFinite(x));
  const blurs = finite(q.blur);
  const bMin = Math.min(...blurs, 0);
  const bMax = Math.max(...blurs, 1);
  let best: { start: number; score: number } | undefined;
  const lo = Math.min(0.3, Math.max(0, durationSeconds - length) / 2);
  const hi = durationSeconds - length - Math.min(0.3, Math.max(0, durationSeconds - length) / 2);
  for (let s = lo; s <= hi + 1e-6; s += 0.25) {
    const e = s + length;
    // No scene cut anywhere in the window (not even in its last frames).
    if (q.cuts.some((c) => c > s - 0.02 && c < e + 0.04)) continue;
    if (avoid.some((a) => s < a.end && e > a.start)) continue;
    const idx = [];
    for (let i = Math.floor(s / W); i < Math.ceil(e / W); i++) idx.push(i);
    const b = finite(idx.map((i) => q.blur[i] ?? NaN));
    const m = finite(idx.map((i) => q.motion[i] ?? NaN));
    const l = finite(idx.map((i) => q.luma[i] ?? NaN));
    const sharp = b.length ? 1 - (b.reduce((x, y) => x + y, 0) / b.length - bMin) / Math.max(1e-6, bMax - bMin) : 0.5;
    const shake = m.length ? Math.max(...m) : 0;
    const dark = l.length ? Math.min(...l) : 128;
    let score = sharp * 2 - Math.max(0, shake - 8) * 0.08 - (dark < 35 ? 1 : 0);
    // Slight preference for the middle of the clip (the "money shot" is rarely at the very start).
    score -= Math.abs((s + length / 2) / durationSeconds - 0.5) * 0.3;
    if (!best || score > best.score) best = { start: Number(s.toFixed(2)), score };
  }
  return best;
}
