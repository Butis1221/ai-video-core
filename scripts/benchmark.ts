/**
 * Benchmarks (spec §6.5, §12.1, §20). Everything printed here is measured on the machine that
 * runs it; nothing is estimated.
 *
 *   pnpm core:benchmark renderers [runs=3]   Test A/B/C, FFmpeg vs HyperFrames on the same IR
 *   pnpm core:benchmark voice                TTS speed/memory + ASR round-trip intelligibility
 *   pnpm core:benchmark pipeline [runs=3]    full pipeline, cold + warm, median and worst
 */
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mkdtemp, rm, stat, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Storyboard } from '../src/core/domain/storyboard.js';
import { VideoProject } from '../src/core/domain/project.js';
import { buildFacts } from '../src/core/domain/facts.js';
import { processAsset } from '../src/engines/assets/asset-processor.js';
import { alignTimeline, type NarrationClip } from '../src/engines/voice/timeline.js';
import { composeProject } from '../src/core/pipeline/compose.js';
import { FfmpegRenderer } from '../src/providers/ffmpeg/renderer.js';
import { HyperFramesRenderer } from '../src/providers/hyperframes/renderer.js';
import { SherpaPiperVoice } from '../src/providers/sherpa/tts.js';
import { defaultModelsDir, knownVoices, voiceInstalled } from '../src/providers/sherpa/voices.js';
import { normalizeVi } from '../src/engines/voice/normalize-vi.js';
import { dirSizeBytes, readJson, writeJson, atomicWrite } from '../src/infrastructure/filesystem/safe.js';
import { InProcessMonitor, systemMemory } from '../src/infrastructure/resources/monitor.js';
import { silentLogger } from '../src/infrastructure/logging/logger.js';
import { resolveProfile } from '../src/core/config/profiles.js';
import { Pipeline } from '../src/core/pipeline/pipeline.js';
import { ffprobe } from '../src/providers/ffmpeg/probe.js';
import type { VideoRenderer } from '../src/core/contracts/index.js';

const require = createRequire(import.meta.url);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : NaN;
};
const fmt = (n: number | undefined, d = 1) => (n === undefined || Number.isNaN(n) ? 'n/a' : n.toFixed(d));

interface Ctx {
  root: string;
  fonts: string;
  reports: string;
}

/* ------------------------------------------------------------------ renderers */

async function buildProject(ctx: Ctx, name: 'A' | 'B' | 'C', work: string): Promise<VideoProject> {
  const fx = path.join(ctx.root, 'fixtures/product-demo/assets');
  const limits = { maxImageBytes: 25e6, maxImagePixels: 40e6, maxSide: 1600 };
  const ids: Record<string, string> = { front: 'front.jpg', cutout: 'cutout.png', detail: 'detail.jpg', folded: 'folded.webp', lifestyle: 'lifestyle.jpg' };
  const use = name === 'A' ? ['cutout'] : name === 'B' ? ['front', 'detail', 'lifestyle'] : Object.keys(ids);
  const assets = [];
  for (const id of use) assets.push(await processAsset({ id, type: 'image', path: ids[id]! }, path.join(fx, ids[id]!), path.join(work, 'assets'), limits));
  const facts = buildFacts({ name: 'Wireless Headphone A01', price: '399.000 VND', features: ['Bluetooth', 'Thiết kế gập gọn', 'Đệm tai mềm'] });
  const scene = (i: number, layout: string, asset: string, headline: string, voice: string, extra: Record<string, unknown> = {}) => ({
    id: `scene-0${i}`,
    purpose: 'feature',
    targetSeconds: 5,
    layout,
    background: 'spotlight',
    assetIds: [asset],
    headline,
    voiceover: voice,
    factRefs: ['name'],
    motion: { image: 'slow_zoom_in', text: 'slide_up' },
    transition: { type: 'fade', seconds: 0.5 },
    ...extra,
  });
  let sb;
  if (name === 'A') sb = Storyboard.parse({ scenes: [{ ...scene(1, 'product_hero', 'cutout', 'Wireless Headphone A01', ''), transition: { type: 'cut', seconds: 0 } }] });
  else if (name === 'B')
    sb = Storyboard.parse({
      scenes: [
        scene(1, 'product_hero', 'front', 'Wireless Headphone A01', 'Giới thiệu Wireless Headphone A01.'),
        scene(2, 'product_detail', 'detail', 'Đệm tai mềm', 'Nhìn gần hơn: đệm tai mềm.', { badge: 'Chi tiết' }),
        { ...scene(3, 'story', 'lifestyle', 'Thiết kế gập gọn', 'Thiết kế gập gọn, mang theo mọi nơi.'), transition: { type: 'cut', seconds: 0 } },
      ],
    });
  else {
    // Test C = the energetic product video planned by the template planner (5 images, 720p).
    const ws = path.join(work, 'pipeline');
    const r = await new Pipeline({ requestFile: path.join(ctx.root, 'fixtures/product-demo/request.energetic.json'), jobId: 'bench-c', workspaceRoot: ws, fontsDir: ctx.fonts, profile: 'LOW', quality: 'final', planner: 'template', logger: silentLogger }).run();
    return VideoProject.parse(await readJson(path.join(r.dir, 'project.json')));
  }
  const canvas = name === 'A' ? { width: 360, height: 640, fps: 24 } : { width: 540, height: 960, fps: 24 };
  const narration: NarrationClip[] = [];
  if (name === 'B') {
    const v = new SherpaPiperVoice('vi-vais1000', defaultModelsDir(), 2);
    for (const s of sb.scenes) {
      const r = await v.synthesize({ id: s.id, text: s.voiceover, spokenText: normalizeVi(s.voiceover), language: 'vi-VN', speed: 1 }, path.join(work, 'audio'), { logger: silentLogger, profile: resolveProfile('LOW') });
      narration.push({ sceneId: s.id, path: r.path, durationSeconds: r.durationSeconds, text: s.voiceover });
    }
  }
  const timeline = alignTimeline(sb, narration, { fps: canvas.fps, targetSeconds: name === 'A' ? 5 : 15, pacing: 'medium', maxSeconds: 30 });
  return composeProject({ projectId: `bench-${name}`, canvas, language: 'vi-VN', platform: 'generic', plan: { style: name === 'A' ? 'premium' : 'minimal', colorMood: name === 'A' ? 'dark' : 'light' }, storyboard: sb, timeline, assets: assets.map(({ id, path: p, sourcePath, sha256, width, height, hasAlpha, isCutout, dominantColor }) => ({ id, kind: 'image' as const, path: p, sourcePath, sha256, width, height, hasAlpha, isCutout, dominantColor })), facts, captions: name === 'B', fontsDir: ctx.fonts });
}

interface RenderRun {
  renderer: string;
  test: string;
  run: number;
  ms: number;
  peakRssMb?: number;
  nodeRssMb: number;
  tempMb: number;
  outMb: number;
  swapDeltaMb?: number;
  pressure?: string;
  ok: boolean;
  error?: string;
}

async function benchRenderer(ctx: Ctx, renderer: VideoRenderer, id: string, test: string, project: VideoProject, runs: number, keep: string): Promise<RenderRun[]> {
  const out: RenderRun[] = [];
  for (let i = 1; i <= runs; i++) {
    const work = await mkdtemp(path.join(os.tmpdir(), `bench-${id}-${test}-`));
    const mem0 = await systemMemory();
    const mon = new InProcessMonitor().start(50);
    const t0 = Date.now();
    try {
      const r = await renderer.render(project, { outDir: path.join(work, 'out'), workDir: path.join(work, 'work'), fontsDir: ctx.fonts, encoder: 'libx264', crf: 20, x264Preset: 'veryfast', timeoutMs: 900_000, logger: silentLogger });
      const ms = Date.now() - t0;
      const mem1 = await systemMemory();
      out.push({ renderer: id, test, run: i, ms, peakRssMb: r.peakRssMb, nodeRssMb: mon.stop(), tempMb: (await dirSizeBytes(path.join(work, 'work'))) / 1048576, outMb: (await stat(r.outputPath)).size / 1048576, swapDeltaMb: mem1.swapUsedMb !== undefined && mem0.swapUsedMb !== undefined ? mem1.swapUsedMb - mem0.swapUsedMb : undefined, pressure: mem1.pressure?.level, ok: true });
      if (i === 1) execFileSync('cp', [r.outputPath, path.join(keep, `test-${test}-${id}.mp4`)]);
    } catch (e) {
      out.push({ renderer: id, test, run: i, ms: Date.now() - t0, nodeRssMb: mon.stop(), tempMb: 0, outMb: 0, ok: false, error: (e as Error).message.slice(0, 200) });
    } finally {
      await rm(work, { recursive: true, force: true });
    }
    process.stderr.write(`  ${id} test ${test} run ${i}: ${out.at(-1)!.ok ? `${out.at(-1)!.ms} ms` : 'FAILED ' + out.at(-1)!.error}\n`);
  }
  return out;
}

async function renderers(ctx: Ctx, runs: number) {
  const keep = path.join(ctx.reports, 'bench-videos');
  execFileSync('mkdir', ['-p', keep]);
  const hf = new HyperFramesRenderer();
  const hfAvail = await hf.available();
  const results: RenderRun[] = [];
  const projects: Record<string, VideoProject> = {};
  for (const t of ['A', 'B', 'C'] as const) {
    const work = await mkdtemp(path.join(os.tmpdir(), `bench-build-${t}-`));
    projects[t] = await buildProject(ctx, t, work);
    await writeJson(path.join(keep, `test-${t}.project.json`), projects[t]);
    process.stderr.write(`Test ${t}: ${projects[t]!.canvas.width}x${projects[t]!.canvas.height}, ${(projects[t]!.durationFrames / projects[t]!.canvas.fps).toFixed(1)} s, ${projects[t]!.scenes.length} scenes, audio=${projects[t]!.audioTracks.length > 0}\n`);
    results.push(...(await benchRenderer(ctx, new FfmpegRenderer(), 'ffmpeg', t, projects[t]!, runs, keep)));
    if (hfAvail.ok) results.push(...(await benchRenderer(ctx, hf, 'hyperframes', t, projects[t]!, runs, keep)));
    // Spec: Test C only if A and B are safe (no failures, no critical pressure).
    if (t === 'B' && results.some((r) => !r.ok || r.pressure === 'critical')) {
      process.stderr.write('Stopping before Test C: A/B were not safe.\n');
      break;
    }
  }
  // Visual equivalence: mean absolute pixel difference between the two renderers at mid-scene frames.
  // Catches a renderer that "succeeds" but draws nothing (it happened once during development).
  const equivalence: Record<string, unknown> = {};
  if (hfAvail.ok)
    for (const t of Object.keys(projects)) {
      const p = projects[t]!;
      const a = path.join(keep, `test-${t}-ffmpeg.mp4`);
      const b = path.join(keep, `test-${t}-hyperframes.mp4`);
      if (!existsSync(a) || !existsSync(b)) continue;
      const diffs: number[] = [];
      for (const s of p.scenes) {
        const ts = ((s.startFrame + s.durationFrames * 0.7) / p.canvas.fps).toFixed(3);
        const grab = (f: string) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', ts, '-i', f, '-frames:v', '1', '-vf', 'scale=90:160,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
        const x = grab(a);
        const y = grab(b);
        let sum = 0;
        for (let i = 0; i < Math.min(x.length, y.length); i++) sum += Math.abs(x[i]! - y[i]!);
        diffs.push(Number((sum / Math.max(1, Math.min(x.length, y.length))).toFixed(1)));
      }
      equivalence[t] = { meanAbsDiffPerScene: diffs, max: Math.max(...diffs), verdict: Math.max(...diffs) < 25 ? 'equivalent (small differences: easing, transitions, text rasteriser)' : 'DIFFERENT: inspect frames' };
      process.stderr.write(`  equivalence ${t}: ${JSON.stringify(equivalence[t])}\n`);
    }
  const hfDir = (() => {
    try {
      return path.dirname(require.resolve('hyperframes/package.json'));
    } catch {
      return undefined;
    }
  })();
  const sizes = {
    ffmpegBinaryMb: Number((execFileSync('sh', ['-c', 'du -sk "$(command -v ffmpeg)" | cut -f1']).toString().trim() as unknown as number) / 1024),
    hyperframesPackageMb: hfDir ? Number(execFileSync('du', ['-sk', hfDir]).toString().split('\t')[0]) / 1024 : undefined,
    nodeModulesMb: Number(execFileSync('du', ['-sk', path.join(ctx.root, 'node_modules')]).toString().split('\t')[0]) / 1024,
  };
  await writeJson(path.join(ctx.reports, 'engine-benchmark.json'), { machine: await machine(), sizes, hyperframes: hfAvail, results, equivalence });
  return { results, sizes, hfAvail };
}

async function machine() {
  return { platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model, cores: os.cpus().length, ramGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)), node: process.version, ffmpeg: execFileSync('ffmpeg', ['-version']).toString().split('\n')[0] };
}

/* ------------------------------------------------------------------ voice */

const SENTENCES = [
  { id: 'short', text: 'Xin chào, hôm nay mình giới thiệu một sản phẩm mới.' },
  { id: 'price', text: 'Giá bán là 399.000 VND.' },
  { id: 'brand', text: 'Tai nghe Wireless Headphone A01 kết nối Bluetooth 5.3 với iPhone.' },
  { id: 'abbrev', text: 'Mua tại TP.HCM, giao 2-3 ngày; pin 40h, sạc USB Type-C!' },
];

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\d ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function cer(ref: string, hyp: string) {
  const a = [...plain(ref).replace(/ /g, '')];
  const b = [...plain(hyp).replace(/ /g, '')];
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return a.length ? d[a.length]![b.length]! / a.length : 0;
}

function asr(dir: string) {
  const sherpa = require('sherpa-onnx-node');
  const r = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { transducer: { encoder: path.join(dir, 'encoder-epoch-12-avg-8.int8.onnx'), decoder: path.join(dir, 'decoder-epoch-12-avg-8.onnx'), joiner: path.join(dir, 'joiner-epoch-12-avg-8.int8.onnx') }, tokens: path.join(dir, 'tokens.txt'), numThreads: 2, provider: 'cpu' },
  });
  return (wav: string) => {
    const w = sherpa.readWave(wav);
    const s = r.createStream();
    s.acceptWaveform({ sampleRate: w.sampleRate, samples: w.samples });
    r.decode(s);
    return r.getResult(s).text as string;
  };
}

async function voice(ctx: Ctx) {
  const asrDir = process.env.AVC_ASR_MODEL_DIR ?? path.join(ctx.root, 'models', 'sherpa-onnx-zipformer-vi-int8-2025-04-20');
  const recognize = existsSync(asrDir) ? asr(asrDir) : undefined;
  const rows = [];
  const dir = await mkdtemp(path.join(os.tmpdir(), 'bench-voice-'));
  for (const v of knownVoices) {
    if (!(await voiceInstalled(v, defaultModelsDir()))) continue;
    const t0 = Date.now();
    const mon = new InProcessMonitor().start(20);
    const before = process.memoryUsage().rss;
    const p = new SherpaPiperVoice(v.id, defaultModelsDir(), 2);
    const runCtx = { logger: silentLogger, profile: resolveProfile('LOW') };
    // Warm-up (model load) measured separately.
    await p.synthesize({ id: 'warm', text: 'xin chào', spokenText: 'xin chào', language: 'vi-VN', speed: 1 }, path.join(dir, v.id), runCtx);
    const loadMs = Date.now() - t0;
    for (const s of SENTENCES) {
      const spoken = normalizeVi(s.text);
      const t1 = Date.now();
      const r = await p.synthesize({ id: s.id, text: s.text, spokenText: spoken, language: 'vi-VN', speed: 1 }, path.join(dir, v.id), runCtx);
      const genMs = Date.now() - t1;
      let heard: string | undefined;
      if (recognize) {
        const w16 = path.join(dir, `${v.id}-${s.id}-16k.wav`);
        execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', r.path, '-ar', '16000', '-ac', '1', w16]);
        heard = recognize(w16);
      }
      rows.push({ voice: v.id, license: v.license, commercial: v.commercialUse, sentence: s.id, text: s.text, spoken, genMs, audioS: Number(r.durationSeconds.toFixed(2)), rtf: Number((genMs / 1000 / r.durationSeconds).toFixed(3)), heard, cer: heard !== undefined ? Number(cer(spoken, heard).toFixed(3)) : undefined, loadMs, peakRssDeltaMb: Math.round((mon.stop() * 1048576 - before) / 1048576), peakDb: r.peakDb });
    }
    await p.dispose();
    process.stderr.write(`  voice ${v.id} done\n`);
  }
  await writeJson(path.join(ctx.reports, 'voice-benchmark.json'), { machine: await machine(), asrModel: recognize ? path.basename(asrDir) : null, rows });
  await rm(dir, { recursive: true, force: true });
  return rows;
}

/* ------------------------------------------------------------------ pipeline */

async function pipeline(ctx: Ctx, runs: number) {
  const ws = await mkdtemp(path.join(os.tmpdir(), 'bench-pipe-'));
  const rows = [];
  for (const style of ['premium', 'energetic', 'minimal']) {
    for (let i = 1; i <= runs; i++) {
      const job = `${style}-${i}`;
      const t0 = Date.now();
      const r = await new Pipeline({ requestFile: path.join(ctx.root, `fixtures/product-demo/request.${style}.json`), jobId: job, workspaceRoot: ws, fontsDir: ctx.fonts, profile: 'LOW', quality: 'final', planner: 'template', logger: silentLogger }).run();
      const ms = Date.now() - t0;
      const rep = r.report as { stages: Record<string, { ms?: number; peakRssMb?: number }>; resources: Record<string, unknown> };
      const p = r.output ? await ffprobe(r.output) : undefined;
      rows.push({ style, run: i, status: r.status, ms, voiceMs: rep.stages.GENERATING_VOICE?.ms, renderMs: rep.stages.RENDERING?.ms, validateMs: rep.stages.VALIDATING_OUTPUT?.ms, renderPeakMb: rep.stages.RENDERING?.peakRssMb, voicePeakMb: rep.stages.GENERATING_VOICE?.peakRssMb, durationS: p?.durationSeconds, ...rep.resources });
      process.stderr.write(`  pipeline ${job}: ${r.status} ${ms} ms\n`);
    }
  }
  await writeJson(path.join(ctx.reports, 'pipeline-benchmark.json'), { machine: await machine(), rows });
  await rm(ws, { recursive: true, force: true });
  return rows;
}

/* ------------------------------------------------------------------ report */

async function writeMarkdown(ctx: Ctx) {
  const lines: string[] = [];
  const m = await machine();
  lines.push('# Engine benchmark', '', `Measured by \`pnpm core:benchmark\` on ${m.platform}/${m.arch}, ${m.cpu}, ${m.cores} cores, ${m.ramGb} GB RAM, Node ${m.node}, ${m.ffmpeg}.`, 'Peak RSS = whole subprocess tree (ffmpeg / Chrome) sampled every 250 ms; Node RSS = this process. Times are wall-clock.', '');
  const eb = existsSync(path.join(ctx.reports, 'engine-benchmark.json')) ? await readJson<{ sizes: Record<string, number>; hyperframes: { ok: boolean; reason?: string }; results: RenderRun[] }>(path.join(ctx.reports, 'engine-benchmark.json')) : undefined;
  if (eb) {
    lines.push('## Renderers (same VideoProject IR)', '', '| Test | Renderer | Runs ok | Median s | Slowest s | Peak RSS tree MB (max) | Node RSS MB | Temp MB | Output MB | Swap Δ MB |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const t of ['A', 'B', 'C'])
      for (const r of ['ffmpeg', 'hyperframes']) {
        const rs = eb.results.filter((x) => x.test === t && x.renderer === r);
        if (!rs.length) continue;
        const ok = rs.filter((x) => x.ok);
        lines.push(`| ${t} | ${r} | ${ok.length}/${rs.length} | ${fmt(median(ok.map((x) => x.ms / 1000)))} | ${fmt(Math.max(...ok.map((x) => x.ms / 1000)))} | ${fmt(Math.max(...ok.map((x) => x.peakRssMb ?? NaN)), 0)} | ${fmt(Math.max(...ok.map((x) => x.nodeRssMb)), 0)} | ${fmt(median(ok.map((x) => x.tempMb)))} | ${fmt(median(ok.map((x) => x.outMb)), 2)} | ${ok.map((x) => x.swapDeltaMb ?? 'n/a').join('/')} |`);
      }
    const eq = (eb as unknown as { equivalence?: Record<string, { meanAbsDiffPerScene: number[]; verdict: string }> }).equivalence ?? {};
    if (Object.keys(eq).length) {
      lines.push('', 'Visual equivalence (mean absolute grey-level difference 0-255 between the two renderers, one frame at 70% of each scene, 90x160):', '');
      for (const [t, v] of Object.entries(eq)) lines.push(`- Test ${t}: ${v.meanAbsDiffPerScene.join(', ')} -> ${v.verdict}`);
    }
    lines.push('', `Install size: node_modules ${fmt(eb.sizes.nodeModulesMb, 0)} MB (hyperframes package itself ${fmt(eb.sizes.hyperframesPackageMb, 0)} MB; with its dependencies ~124 MB in a separate install), ffmpeg binary ${fmt(eb.sizes.ffmpegBinaryMb, 1)} MB (+ shared libs, not measured). HyperFrames: ${eb.hyperframes.ok ? 'available' : `unavailable (${eb.hyperframes.reason})`}.`, '');
  }
  const vb = existsSync(path.join(ctx.reports, 'voice-benchmark.json')) ? await readJson<{ asrModel: string | null; rows: Record<string, unknown>[] }>(path.join(ctx.reports, 'voice-benchmark.json')) : undefined;
  if (vb) {
    lines.push('## Voice (sherpa-onnx Piper VITS, CPU, 2 threads)', '', `Intelligibility proxy: the audio is transcribed back by an offline Vietnamese ASR (${vb.asrModel ?? 'not installed'}) and compared with the normalised text (CER, lower is better). ASR makes its own mistakes; this is not a naturalness score.`, '', '| Voice | Sentence | Audio s | Gen ms | RTF | CER | ASR heard |', '|---|---|---|---|---|---|---|');
    for (const r of vb.rows) lines.push(`| ${r.voice} | ${r.sentence} | ${r.audioS} | ${r.genMs} | ${r.rtf} | ${r.cer ?? 'n/a'} | ${String(r.heard ?? '').slice(0, 70)} |`);
    const byVoice = new Map<string, number[]>();
    for (const r of vb.rows) byVoice.set(String(r.voice), [...(byVoice.get(String(r.voice)) ?? []), Number(r.cer)]);
    lines.push('', 'Mean CER: ' + [...byVoice].map(([v, c]) => `${v} ${fmt(c.reduce((a, b) => a + b, 0) / c.length, 3)}`).join(', ') + `. Model load + first sentence: ${vb.rows.filter((r) => r.sentence === 'short').map((r) => `${r.voice} ${r.loadMs} ms`).join(', ')}.`, '');
  }
  const pb = existsSync(path.join(ctx.reports, 'pipeline-benchmark.json')) ? await readJson<{ rows: Record<string, number | string>[] }>(path.join(ctx.reports, 'pipeline-benchmark.json')) : undefined;
  if (pb) {
    lines.push('## Full pipeline, 15 s 720x1280 final (template planner, vi-vais1000 voice, FFmpeg renderer)', '', '| Style | Runs | Median s | Slowest s | Voice s (median) | Render s (median) | Validate s | Render peak MB | Output MB | Swap Δ MB |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const s of ['premium', 'energetic', 'minimal']) {
      const rs = pb.rows.filter((r) => r.style === s);
      if (!rs.length) continue;
      const n = (k: string) => rs.map((r) => Number(r[k]));
      lines.push(`| ${s} | ${rs.length} (${rs.map((r) => r.status).join(', ')}) | ${fmt(median(n('ms')) / 1000)} | ${fmt(Math.max(...n('ms')) / 1000)} | ${fmt(median(n('voiceMs')) / 1000)} | ${fmt(median(n('renderMs')) / 1000)} | ${fmt(median(n('validateMs')) / 1000)} | ${fmt(Math.max(...n('renderPeakMb')), 0)} | ${fmt(median(n('outputMb')), 2)} | ${rs.map((r) => r.swapDeltaMb ?? 'n/a').join('/')} |`);
    }
    lines.push('', 'Run 1 of each style is a cold run for that job folder (no cache); voice model loading is included in the voice time of every run because each run is a fresh process-level provider.', '');
  }
  await atomicWrite(path.join(ctx.reports, 'engine-benchmark.md'), lines.join('\n'));
}

export async function runBenchmarks(o: { root: string; args: string[] }) {
  const ctx: Ctx = { root: o.root, fonts: path.join(o.root, 'assets/fonts'), reports: path.join(o.root, 'reports') };
  const [what = 'all', runsArg] = o.args;
  const runs = Number(runsArg ?? 3);
  if (what === 'renderers' || what === 'all') await renderers(ctx, runs);
  if (what === 'voice' || what === 'all') await voice(ctx);
  if (what === 'pipeline' || what === 'all') await pipeline(ctx, runs);
  await writeMarkdown(ctx);
  console.log(`Wrote ${path.join('reports', 'engine-benchmark.md')}`);
  void readFile;
  void writeFile;
}
