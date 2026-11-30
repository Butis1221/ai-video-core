import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { run } from '../../infrastructure/process/run.js';
import { FaceDetector, type Face } from '../../providers/vision/face.js';

/**
 * Is the person on screen the one speaking? Compares mouth movement while there is speech with
 * mouth movement during pauses in the same clip (head motion subtracted), plus their correlation.
 * Real talking footage moves the mouth with the voice; dubbed or voice-over footage does not.
 * Also returns where the face is, for face-aware 9:16 reframing.
 */
export interface LipSyncReport {
  verdict: 'synced' | 'not_synced' | 'uncertain' | 'no_face' | 'unverified';
  faceCoverage: number;
  /** mouth activity in speech / in pauses (1 = no difference). */
  ratio?: number;
  /** correlation between mouth activity and the speech envelope. */
  correlation?: number;
  /** Face centre over time (normalised 0..1) for reframing. */
  track: { t: number; cx: number; cy: number; size: number }[];
  detail: string;
}

const FPS_MOTION = 12;
const FPS_FACE = 2;

async function rawFrames(file: string, fps: number, width: number, pixFmt: 'gray' | 'rgb24', signal?: AbortSignal) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'avc-frames-'));
  const out = path.join(dir, 'f.raw');
  try {
    const probe = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { signal });
    const [w0, h0] = probe.stdout.trim().split(',').map(Number) as [number, number];
    const h = Math.round((h0 * width) / w0 / 2) * 2;
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vf', `fps=${fps},scale=${width}:${h}`, '-pix_fmt', pixFmt, '-f', 'rawvideo', out], { signal, timeoutMs: 300_000 });
    const buf = await readFile(out);
    const bpp = pixFmt === 'gray' ? 1 : 3;
    const n = Math.floor(buf.length / (width * h * bpp));
    return { buf, width, height: h, n, bpp };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
function pearson(a: number[], b: number[]) {
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i]! - ma) * (b[i]! - mb);
    da += (a[i]! - ma) ** 2;
    db += (b[i]! - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export interface MouthActivity {
  fps: number;
  /** mouth motion minus upper-face motion, one value per frame step (index i = time i / fps). */
  activity: number[];
  faceCoverage: number;
  track: LipSyncReport['track'];
}

export async function analyseLipSync(proxy: string, speech: { start: number; end: number }[], opts: { modelsDir?: string; signal?: AbortSignal } = {}): Promise<LipSyncReport> {
  const m = await measureMouthActivity(proxy, opts);
  if ('verdict' in m) return m;
  return lipSyncVerdict(m, speech);
}

/** Per-frame mouth activity of the main face (YuNet landmarks), or a report when it cannot be measured. */
export async function measureMouthActivity(proxy: string, opts: { modelsDir?: string; signal?: AbortSignal } = {}): Promise<MouthActivity | LipSyncReport> {
  const avail = await FaceDetector.available(opts.modelsDir);
  if (!avail.ok) return { verdict: 'unverified', faceCoverage: 0, track: [], detail: avail.reason ?? 'face detector unavailable' };
  const det = await FaceDetector.create(opts.modelsDir);

  // 1) Faces at 2 fps on 480-wide frames.
  const ff = await rawFrames(proxy, FPS_FACE, 480, 'rgb24', opts.signal);
  const faces: ({ t: number } & Face)[] = [];
  for (let i = 0; i < ff.n; i++) {
    const frame = ff.buf.subarray(i * ff.width * ff.height * 3, (i + 1) * ff.width * ff.height * 3);
    const f = (await det.detect(frame, ff.width, ff.height)).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (f) faces.push({ ...f, t: i / FPS_FACE });
  }
  const coverage = ff.n ? faces.length / ff.n : 0;
  const track = faces.map((f) => ({ t: f.t, cx: (f.x + f.w / 2) / ff.width, cy: (f.y + f.h / 2) / ff.height, size: f.w / ff.width }));
  if (coverage < 0.5) return { verdict: 'no_face', faceCoverage: coverage, track, detail: `a face is visible in ${(coverage * 100).toFixed(0)}% of the clip` };

  // 2) Mouth / face motion at 12 fps on 320-wide grey frames, face boxes taken from the nearest detection.
  const g = await rawFrames(proxy, FPS_MOTION, 320, 'gray', opts.signal);
  const k = g.width / ff.width;
  const nearest = (t: number) => faces.reduce((b, f) => (Math.abs(f.t - t) < Math.abs(b.t - t) ? f : b), faces[0]!);
  const act: number[] = [];
  const box = (x0: number, y0: number, x1: number, y1: number, a: Uint8Array, b: Uint8Array) => {
    const xa = Math.max(0, Math.floor(x0));
    const xb = Math.min(g.width - 1, Math.ceil(x1));
    const ya = Math.max(0, Math.floor(y0));
    const yb = Math.min(g.height - 1, Math.ceil(y1));
    let s = 0;
    let n = 0;
    for (let y = ya; y <= yb; y++)
      for (let x = xa; x <= xb; x++) {
        s += Math.abs(a[y * g.width + x]! - b[y * g.width + x]!);
        n++;
      }
    return n ? s / n : 0;
  };
  const frameSize = g.width * g.height;
  for (let i = 1; i < g.n; i++) {
    const t = i / FPS_MOTION;
    const f = nearest(t);
    if (Math.abs(f.t - t) > 1) {
      act.push(0);
      continue;
    }
    const a = g.buf.subarray((i - 1) * frameSize, i * frameSize);
    const b = g.buf.subarray(i * frameSize, (i + 1) * frameSize);
    const [, , , mr, ml] = f.landmarks;
    const mx = ((mr![0] + ml![0]) / 2) * k;
    const my = ((mr![1] + ml![1]) / 2) * k;
    const mw = Math.max(4, Math.hypot(ml![0] - mr![0], ml![1] - mr![1]) * k);
    const mouth = box(mx - 0.75 * mw, my - 0.55 * mw, mx + 0.75 * mw, my + 0.8 * mw, a, b);
    const upper = box(f.x * k, f.y * k, (f.x + f.w) * k, (f.y + f.h * 0.5) * k, a, b); // eyes / forehead: head motion only
    act.push(Math.max(0, mouth - upper));
  }
  return { fps: FPS_MOTION, activity: [0, ...act], faceCoverage: Number(coverage.toFixed(2)), track };
}

/** Decide from measured mouth activity and speech regions. Thresholds: see docs/adr/0010. */
export function lipSyncVerdict(m: MouthActivity, speech: { start: number; end: number }[]): LipSyncReport {
  const smooth = m.activity.map((_, i) => mean(m.activity.slice(Math.max(0, i - 2), i + 3)));
  const spk = smooth.map((_, i) => (speech.some((r) => i / m.fps >= r.start && i / m.fps <= r.end) ? 1 : 0));
  const inSpeech = smooth.filter((_, i) => spk[i] === 1);
  const inPause = smooth.filter((_, i) => spk[i] === 0);
  const correlation = Number(pearson(smooth, spk).toFixed(3));
  const ratio = inPause.length >= m.fps * 0.8 && inSpeech.length ? Number((mean(inSpeech) / Math.max(0.05, mean(inPause))).toFixed(2)) : undefined;
  let verdict: LipSyncReport['verdict'];
  if (ratio !== undefined) verdict = ratio >= 1.35 && correlation >= 0.12 ? 'synced' : ratio < 1.12 || correlation < 0.05 ? 'not_synced' : 'uncertain';
  else verdict = correlation >= 0.2 ? 'synced' : 'uncertain'; // no pauses to compare with
  return { verdict, faceCoverage: m.faceCoverage, ratio, correlation, track: m.track, detail: `mouth activity speech/pause ratio ${ratio ?? 'n/a'}, correlation ${correlation}, face in ${(m.faceCoverage * 100).toFixed(0)}% of frames` };
}

/** Median face centre inside a time range (for cover crops of landscape talking footage). */
export function faceFocus(track: LipSyncReport['track'], from: number, to: number): { x: number; y: number } | undefined {
  const pts = track.filter((p) => p.t >= from - 0.5 && p.t <= to + 0.5);
  if (!pts.length) return undefined;
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]!;
  return { x: med(pts.map((p) => p.cx)), y: med(pts.map((p) => p.cy)) };
}
