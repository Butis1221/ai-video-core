import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { probe, run } from '../process/run.js';
import { freeDiskGb, writeJson, atomicWrite, exists } from '../filesystem/safe.js';
import { systemMemory } from './monitor.js';
import { recommendProfile } from '../../core/config/profiles.js';
import { findChrome } from '../../providers/hyperframes/chrome.js';
import { listOllamaModels } from '../../providers/ollama/client.js';
import { defaultModelsDir, knownVoices, voiceInstalled } from '../../providers/sherpa/voices.js';

export interface EncoderCheck {
  listed: boolean;
  smokeTest: 'pass' | 'fail' | 'skipped';
  ms?: number;
  error?: string;
}

export interface HardwareReport {
  generatedAt: string;
  os: { platform: string; release: string; productVersion?: string; arch: string };
  cpu: { model: string; logicalCores: number };
  memory: Awaited<ReturnType<typeof systemMemory>>;
  disk: { cwd: string; freeGb: number; dataVolumeFreeGb?: number };
  tools: Record<string, string | null>;
  ffmpeg: {
    version: string | null;
    encoders: Record<string, EncoderCheck>;
    filters: Record<string, boolean>;
    hwaccels: string[];
    libass: boolean;
    freetype: boolean;
  };
  chrome: { path: string | null; source?: string };
  ollama: { cli: string | null; serverReachable: boolean; models: { name: string; sizeGb: number }[] };
  voices: { id: string; installed: boolean; sizeMb: number; license: string }[];
  recommendedProfile: string;
  feasible: { step: string; ok: boolean; note: string }[];
  limitations: string[];
  installPlan: { needed: string[]; notRecommended: string[]; estimatedInstallMb: number };
}

const FILTERS = ['scale', 'overlay', 'zoompan', 'subtitles', 'ass', 'drawtext', 'fade', 'xfade', 'amix', 'adelay', 'sidechaincompress', 'loudnorm', 'alimiter', 'blackdetect', 'freezedetect', 'astats', 'tile', 'concat'];

async function smokeEncode(ffmpeg: string, encoder: string, extra: string[] = []): Promise<EncoderCheck> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'avc-enc-'));
  const out = path.join(dir, 'smoke.mp4');
  const t0 = Date.now();
  try {
    await run(
      ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=24:duration=1', '-c:v', encoder, ...extra, '-pix_fmt', 'yuv420p', '-y', out],
      { timeoutMs: 60_000 },
    );
    const s = await stat(out);
    if (s.size < 1000) throw new Error(`output too small (${s.size} bytes)`);
    const dec = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', out, '-f', 'null', '-'], { timeoutMs: 60_000 });
    if (dec.stderr.trim()) throw new Error(`decode errors: ${dec.stderr.slice(0, 200)}`);
    return { listed: true, smokeTest: 'pass', ms: Date.now() - t0 };
  } catch (e) {
    return { listed: true, smokeTest: 'fail', error: (e as Error).message.slice(0, 300) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function runDoctor(opts: { cwd: string; reportsDir: string; modelsDir?: string }): Promise<HardwareReport> {
  const platform = process.platform;
  const tools: Record<string, string | null> = {};
  const firstLine = (s?: string) => (s ? (s.split('\n')[0] ?? '').trim() : null);
  const versionProbes: [string, string, string[]][] = [
    ['node', process.execPath, ['--version']],
    ['pnpm', 'pnpm', ['--version']],
    ['python3', 'python3', ['--version']],
    ['uv', 'uv', ['--version']],
    ['ffmpeg', 'ffmpeg', ['-version']],
    ['ffprobe', 'ffprobe', ['-version']],
    ['ollama', 'ollama', ['--version']],
    ['git', 'git', ['--version']],
  ];
  for (const [name, bin, args] of versionProbes) tools[name] = firstLine(await probe(bin, args));

  let productVersion: string | undefined;
  let cpuModel = os.cpus()[0]?.model ?? 'unknown';
  if (platform === 'darwin') {
    productVersion = (await probe('sw_vers', ['-productVersion'])) ?? undefined;
    cpuModel = (await probe('sysctl', ['-n', 'machdep.cpu.brand_string'])) ?? cpuModel;
  } else if (platform === 'linux') {
    const osr = await probe('sh', ['-c', '. /etc/os-release && echo "$PRETTY_NAME"']);
    productVersion = osr ?? undefined;
  }

  const memory = await systemMemory();
  const freeGb = await freeDiskGb(opts.cwd);
  let dataVolumeFreeGb: number | undefined;
  if (platform === 'darwin' && (await exists('/System/Volumes/Data'))) dataVolumeFreeGb = await freeDiskGb('/System/Volumes/Data');

  // FFmpeg capabilities: listing is not proof, so encoders get a real smoke test.
  const ffmpegVersion = tools.ffmpeg;
  const encoders: Record<string, EncoderCheck> = {};
  const filters: Record<string, boolean> = {};
  let hwaccels: string[] = [];
  let libass = false;
  let freetype = false;
  if (ffmpegVersion) {
    const encList = (await probe('ffmpeg', ['-hide_banner', '-encoders'])) ?? '';
    const filtList = (await probe('ffmpeg', ['-hide_banner', '-filters'])) ?? '';
    const hw = (await probe('ffmpeg', ['-hide_banner', '-hwaccels'])) ?? '';
    const build = (await probe('ffmpeg', ['-hide_banner', '-buildconf'])) ?? (await probe('ffmpeg', ['-version'])) ?? '';
    libass = /enable-libass/.test(build);
    freetype = /enable-libfreetype/.test(build);
    hwaccels = hw.split('\n').slice(1).map((s) => s.trim()).filter(Boolean);
    for (const f of FILTERS) filters[f] = new RegExp(`\\s${f}\\s`).test(filtList);
    const has = (e: string) => new RegExp(`\\s${e}\\s`).test(encList);
    encoders.libx264 = has('libx264') ? await smokeEncode('ffmpeg', 'libx264', ['-preset', 'veryfast']) : { listed: false, smokeTest: 'skipped' };
    encoders.h264_videotoolbox = has('h264_videotoolbox')
      ? await smokeEncode('ffmpeg', 'h264_videotoolbox', ['-b:v', '2M'])
      : { listed: false, smokeTest: 'skipped' };
    encoders.aac = { listed: has('aac'), smokeTest: 'skipped' };
  }

  const chrome = await findChrome();
  const ollamaModels = await listOllamaModels().catch(() => undefined);
  const modelsDir = opts.modelsDir ?? defaultModelsDir();
  const voices = [];
  for (const v of knownVoices) voices.push({ id: v.id, installed: await voiceInstalled(v, modelsDir), sizeMb: v.sizeMb, license: v.license });

  const ramGb = memory.totalMb / 1024;
  const recommendedProfile = recommendProfile(ramGb, os.cpus().length);
  const x264ok = encoders.libx264?.smokeTest === 'pass';
  const vtok = encoders.h264_videotoolbox?.smokeTest === 'pass';
  const feasible = [
    { step: 'FFmpeg render (software x264)', ok: x264ok, note: x264ok ? 'smoke test passed' : 'install ffmpeg with libx264' },
    { step: 'FFmpeg hardware encode (VideoToolbox)', ok: vtok, note: vtok ? 'smoke test passed' : platform === 'darwin' ? 'listed but failed, or not built in' : 'macOS only' },
    { step: 'Subtitles via libass', ok: libass && !!filters.ass, note: libass ? 'ok' : 'ffmpeg built without libass: captions cannot be burned in' },
    { step: 'HyperFrames renderer (headless Chrome)', ok: !!chrome.path && ramGb >= 6, note: chrome.path ? `chrome: ${chrome.path}` : 'no Chrome/Chromium found' },
    { step: 'Local LLM planner (Ollama)', ok: !!ollamaModels?.length, note: ollamaModels ? `${ollamaModels.length} model(s) installed` : 'Ollama server not reachable on 127.0.0.1:11434' },
    { step: 'Vietnamese TTS (sherpa-onnx Piper vi)', ok: voices.some((v) => v.installed), note: voices.some((v) => v.installed) ? 'voice installed' : 'run: pnpm core:models install vi-vais1000' },
  ];

  const limitations: string[] = [];
  if (ramGb <= 8.5) limitations.push('8 GB RAM or less: run one heavy task at a time (LLM, then TTS, then render); keep LLM <= 1.7B parameters.');
  if (memory.pressure?.level && memory.pressure.level !== 'normal') limitations.push(`Memory pressure is ${memory.pressure.level} right now: close apps before rendering.`);
  if (freeGb < 10) limitations.push(`Only ${freeGb.toFixed(1)} GB free: model downloads are refused below 10 GB.`);
  if (!vtok && platform === 'darwin') limitations.push('VideoToolbox did not pass the smoke test: software x264 will be used.');
  if (!libass) limitations.push('No libass: burned-in captions unavailable.');

  const needed: string[] = [];
  if (!ffmpegVersion) needed.push(platform === 'darwin' ? 'brew install ffmpeg' : 'apt install ffmpeg');
  if (!voices.some((v) => v.installed)) needed.push('pnpm core:models install vi-vais1000   (~80 MB, Vietnamese voice)');
  if (!ollamaModels?.length) needed.push('Optional: Ollama + one small model (qwen3:1.7b ~1.4 GB) for natural-language planning');
  const notRecommended = [
    'PyTorch / CUDA stacks (not needed: TTS runs on ONNX CPU)',
    'Diffusion text-to-video / image-to-video models (out of scope, too heavy)',
    'Docker Desktop (not needed for the core)',
    'Vision-language models on LOW profile',
    ...(ramGb <= 8.5 ? ['LLMs above ~2B parameters'] : []),
  ];
  const estimatedInstallMb = 250 /* node_modules incl. sharp + sherpa-onnx */ + (voices.some((v) => v.installed) ? 0 : 80);

  const report: HardwareReport = {
    generatedAt: new Date().toISOString(),
    os: { platform, release: os.release(), productVersion, arch: process.arch },
    cpu: { model: cpuModel, logicalCores: os.cpus().length },
    memory,
    disk: { cwd: opts.cwd, freeGb: Number(freeGb.toFixed(1)), dataVolumeFreeGb: dataVolumeFreeGb ? Number(dataVolumeFreeGb.toFixed(1)) : undefined },
    tools,
    ffmpeg: { version: ffmpegVersion ?? null, encoders, filters, hwaccels, libass, freetype },
    chrome: { path: chrome.path ?? null, source: chrome.source },
    ollama: { cli: tools.ollama ?? null, serverReachable: ollamaModels !== undefined, models: ollamaModels ?? [] },
    voices,
    recommendedProfile,
    feasible,
    limitations,
    installPlan: { needed, notRecommended, estimatedInstallMb },
  };
  await writeJson(path.join(opts.reportsDir, 'hardware-report.json'), report);
  await atomicWrite(path.join(opts.reportsDir, 'hardware-report.md'), renderMarkdown(report));
  return report;
}

function renderMarkdown(r: HardwareReport): string {
  const yes = (b: boolean) => (b ? 'yes' : 'no');
  const lines = [
    `# Hardware report`,
    ``,
    `Generated ${r.generatedAt} by \`pnpm core:doctor\`. Measured on this machine, nothing assumed.`,
    ``,
    `| Item | Value |`,
    `|---|---|`,
    `| OS | ${r.os.platform} ${r.os.productVersion ?? ''} (${r.os.release}) |`,
    `| CPU | ${r.cpu.model}, ${r.cpu.logicalCores} logical cores, ${r.os.arch} |`,
    `| RAM | ${(r.memory.totalMb / 1024).toFixed(1)} GB total, ${(r.memory.availableMb / 1024).toFixed(1)} GB available |`,
    `| Memory pressure | ${r.memory.pressure ? `${r.memory.pressure.level} (${r.memory.pressure.source} = ${r.memory.pressure.value})` : 'not measurable here'} |`,
    `| Swap used | ${r.memory.swapUsedMb ?? 'n/a'} MB |`,
    `| Free disk (project) | ${r.disk.freeGb} GB${r.disk.dataVolumeFreeGb ? `, Data volume ${r.disk.dataVolumeFreeGb} GB` : ''} |`,
    `| Recommended profile | **${r.recommendedProfile}** |`,
    ``,
    `## Tools`,
    ``,
    ...Object.entries(r.tools).map(([k, v]) => `- ${k}: ${v ?? 'not installed'}`),
    `- Chrome/Chromium: ${r.chrome.path ?? 'not found'}`,
    `- Ollama server: ${r.ollama.serverReachable ? 'reachable' : 'not reachable'}; models: ${r.ollama.models.map((m) => `${m.name} (${m.sizeGb} GB)`).join(', ') || 'none'}`,
    ``,
    `## FFmpeg`,
    ``,
    `| Encoder | Listed | Smoke test |`,
    `|---|---|---|`,
    ...Object.entries(r.ffmpeg.encoders).map(([k, v]) => `| ${k} | ${yes(v.listed)} | ${v.smokeTest}${v.ms ? ` (${v.ms} ms)` : ''}${v.error ? `: ${v.error}` : ''} |`),
    ``,
    `libass: ${yes(r.ffmpeg.libass)}, freetype: ${yes(r.ffmpeg.freetype)}, hwaccels: ${r.ffmpeg.hwaccels.join(', ') || 'none'}`,
    ``,
    `Filters: ${Object.entries(r.ffmpeg.filters)
      .map(([k, v]) => `${k}${v ? '' : ' (MISSING)'}`)
      .join(', ')}`,
    ``,
    `## Voices`,
    ``,
    ...r.voices.map((v) => `- ${v.id}: ${v.installed ? 'installed' : 'not installed'} (~${v.sizeMb} MB, ${v.license})`),
    ``,
    `## What this machine can do`,
    ``,
    `| Step | OK | Note |`,
    `|---|---|---|`,
    ...r.feasible.map((f) => `| ${f.step} | ${yes(f.ok)} | ${f.note} |`),
    ``,
    `## Limitations`,
    ``,
    ...(r.limitations.length ? r.limitations.map((l) => `- ${l}`) : ['- none detected']),
    ``,
    `## Install plan`,
    ``,
    `Needed (estimated ${r.installPlan.estimatedInstallMb} MB):`,
    ...(r.installPlan.needed.length ? r.installPlan.needed.map((n) => `- ${n}`) : ['- nothing']),
    ``,
    `Not recommended on this machine:`,
    ...r.installPlan.notRecommended.map((n) => `- ${n}`),
    ``,
  ];
  return lines.join('\n');
}
