#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runDoctor } from '../infrastructure/resources/doctor.js';
import { Pipeline, STAGES, type Stage } from '../core/pipeline/pipeline.js';
import { createLogger } from '../infrastructure/logging/logger.js';
import { readJson, writeJson } from '../infrastructure/filesystem/safe.js';
import { VideoProject } from '../core/domain/project.js';
import { FfmpegQualityValidator } from '../engines/validation/quality-validator.js';
import { defaultModelsDir, installVoice, knownVoices, voiceInstalled } from '../providers/sherpa/voices.js';
import { asrAvailable, installAsr } from '../providers/sherpa/asr.js';
import { faceModelInstalled, installFaceModel } from '../providers/vision/face.js';
import { assetsFromFolder, buildShotList, missingShots, shotListMarkdown } from '../engines/review/shotlist.js';
import { VideoGenerationRequest } from '../core/domain/request.js';
import { atomicWrite } from '../infrastructure/filesystem/safe.js';
import { resolveProfile, type ProfileName } from '../core/config/profiles.js';
import { FfmpegRenderer } from '../providers/ffmpeg/renderer.js';
import { HyperFramesRenderer } from '../providers/hyperframes/renderer.js';
import { isCoreError } from '../core/errors.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FONTS = path.join(ROOT, 'assets', 'fonts');

const HELP = `ai-video-core CLI

  pnpm core:doctor                                   hardware + tools report -> reports/hardware-report.{json,md}
  pnpm core:models [list|install <voice|vi-zipformer|face>]   TTS voices, speech recognition, face detector
  pnpm core:shotlist --input <request.json> [--clips <dir>]   filming plan for a real review; with --clips: request.filmed.json from the filmed files
  pnpm core:generate --input <request.json> [opts]   full pipeline: request -> workspace/<job>/output/final.mp4
      --job <id>            resume / re-run an existing job (inputs unchanged => stages reused)
      --from <STAGE>        force re-run from a stage (e.g. RENDERING, GENERATING_VOICE)
      --profile LOW|BALANCED|HIGH   --quality draft|final
      --planner auto|template|llm   --model <ollama model>   --renderer auto|ffmpeg|hyperframes
  pnpm core:restyle --job <id> --style premium|energetic|minimal   new look, same script + voice (no LLM/TTS)
  pnpm core:render --job <id>                        re-render workspace/<id>/project.json (after manual edits)
  pnpm core:render --project <project.json> [--out <dir>] [--renderer ffmpeg|hyperframes]
  pnpm core:preview --project <project.json> [--scene scene-02] [--html]   draft preview / one scene / HTML
  pnpm core:validate --video <mp4> --project <project.json>   quality checks + contact sheet
`;

function progressPrinter() {
  let last = '';
  return (e: { stage: string; overall: number; message?: string }) => {
    const line = `[${String(Math.round(e.overall * 100)).padStart(3)}%] ${e.stage}${e.message ? ` · ${e.message}` : ''}`;
    if (line !== last && process.stderr.isTTY) process.stderr.write(`\r${line.padEnd(80)}`);
    else if (line !== last && !line.includes('·')) process.stderr.write(`${line}\n`);
    last = line;
  };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      input: { type: 'string', short: 'i' },
      job: { type: 'string' },
      from: { type: 'string' },
      profile: { type: 'string' },
      quality: { type: 'string' },
      planner: { type: 'string' },
      model: { type: 'string' },
      renderer: { type: 'string' },
      style: { type: 'string' },
      project: { type: 'string' },
      video: { type: 'string' },
      out: { type: 'string' },
      scene: { type: 'string' },
      html: { type: 'boolean' },
      workspace: { type: 'string' },
      json: { type: 'boolean' },
      clips: { type: 'string' },
    },
  });
  const workspace = path.resolve(values.workspace ?? path.join(ROOT, 'workspace'));
  const ac = new AbortController();
  let interrupted = 0;
  process.on('SIGINT', () => {
    interrupted++;
    if (interrupted > 1) process.exit(130);
    process.stderr.write('\nCancelling: stopping subprocesses...\n');
    ac.abort();
  });

  switch (cmd) {
    case 'doctor': {
      const r = await runDoctor({ cwd: ROOT, reportsDir: path.join(ROOT, 'reports') });
      console.log(`Profile: ${r.recommendedProfile}`);
      for (const f of r.feasible) console.log(`${f.ok ? '✔' : '✘'} ${f.step}: ${f.note}`);
      for (const l of r.limitations) console.log(`! ${l}`);
      console.log('Report: reports/hardware-report.md');
      return;
    }
    case 'shotlist': {
      if (!values.input) throw new Error('--input <request.json> is required');
      const reqFile = path.resolve(values.input);
      const baseDir = path.dirname(reqFile);
      const raw = await readJson<Record<string, unknown>>(reqFile);
      // A filming plan only needs the product information: assets may still be empty.
      const req = VideoGenerationRequest.parse({ ...raw, assets: (raw.assets as unknown[] | undefined)?.length ? raw.assets : [{ id: 'placeholder', type: 'image', path: 'x.jpg' }] });
      const plan = buildShotList(req);
      await atomicWrite(path.join(baseDir, 'shotlist.md'), shotListMarkdown(plan));
      await writeJson(path.join(baseDir, 'shotlist.json'), plan);
      console.log(`Filming plan: ${path.join(baseDir, 'shotlist.md')}`);
      if (values.clips) {
        const clipsDir = path.resolve(baseDir, values.clips);
        const found = await assetsFromFolder(clipsDir, baseDir, plan);
        if (!found.length) throw new Error(`No video, audio or image files in ${clipsDir}`);
        const keepImages = ((raw.assets as { id: string; type: string }[] | undefined) ?? []).filter((a) => a.type === 'image');
        const out = { ...raw, contentType: 'product_review', assets: [...found, ...keepImages.filter((a) => !found.some((f) => f.id === a.id))] };
        VideoGenerationRequest.parse(out);
        await writeJson(path.join(baseDir, 'request.filmed.json'), out);
        for (const a of found) console.log(`  ${a.id.padEnd(28)} ${a.type.padEnd(5)} ${a.role ?? '(role?)'}`);
        for (const m of missingShots(plan, found)) console.log(`! missing required shot: ${m.file} (${m.title})`);
        console.log(`Request: ${path.join(baseDir, 'request.filmed.json')}  ->  pnpm core:generate --input ${path.relative(process.cwd(), path.join(baseDir, 'request.filmed.json'))}`);
      }
      return;
    }
    case 'models': {
      const dir = defaultModelsDir();
      if (positionals[0] === 'install') {
        if (positionals[1] === 'face') await installFaceModel(dir, resolveProfile('LOW').limits.modelDownloadMinFreeGb, (s) => console.log(s));
        else if (positionals[1] === 'vi-zipformer') await installAsr(dir, resolveProfile('LOW').limits.modelDownloadMinFreeGb, (s) => console.log(s));
        else await installVoice(positionals[1] ?? 'vi-vais1000', dir, resolveProfile('LOW').limits.modelDownloadMinFreeGb, (s) => console.log(s));
        return;
      }
      console.log(`${(await asrAvailable(dir)) ? '✔' : ' '} vi-zipformer   speech recognition (review mode) ~75 MB`);
      console.log(`${(await faceModelInstalled(dir)) ? '✔' : ' '} face           YuNet face detector for lip-sync checks + face framing, 0.2 MB (MIT)`);
      for (const v of knownVoices) console.log(`${(await voiceInstalled(v, dir)) ? '✔' : ' '} ${v.id.padEnd(14)} ${v.language} ${v.gender} ~${v.sizeMb} MB  ${v.license} (commercial: ${v.commercialUse})`);
      return;
    }
    case 'generate':
    case 'restyle': {
      if (cmd === 'generate' && !values.input && !values.job) throw new Error('--input <request.json> or --job <id> is required');
      if (cmd === 'restyle' && (!values.job || !values.style)) throw new Error('--job and --style are required');
      if (values.from && !STAGES.includes(values.from as Stage)) throw new Error(`--from must be one of ${STAGES.join(', ')}`);
      const pipeline = new Pipeline({
        requestFile: values.input,
        jobId: values.job,
        workspaceRoot: workspace,
        fontsDir: FONTS,
        profile: values.profile as ProfileName | undefined,
        quality: values.quality as 'draft' | 'final' | undefined,
        planner: values.planner as 'auto' | 'template' | 'llm' | undefined,
        llmModel: values.model,
        renderer: values.renderer as 'auto' | 'ffmpeg' | 'hyperframes' | undefined,
        from: (values.from as Stage | undefined) ?? (cmd === 'restyle' ? 'GENERATING_STORYBOARD' : undefined),
        restyle: cmd === 'restyle' ? (values.style as 'premium') : undefined,
        signal: ac.signal,
        onProgress: progressPrinter(),
      });
      const r = await pipeline.run();
      process.stderr.write('\n');
      const rep = r.report as { warnings?: string[]; degraded?: string[]; totalMs?: number; error?: { message: string } };
      console.log(`Job ${r.jobId}: ${r.status}`);
      if (r.output && r.status !== 'FAILED' && r.status !== 'CANCELLED') console.log(`Video: ${path.relative(process.cwd(), r.output)}`);
      for (const d of rep.degraded ?? []) console.log(`DEGRADED: ${d}`);
      for (const w of rep.warnings ?? []) console.log(`warning: ${w}`);
      if (rep.error) console.log(`error: ${rep.error.message}`);
      console.log(`Report: ${path.relative(process.cwd(), path.join(r.dir, 'report.json'))}`);
      process.exitCode = r.status === 'COMPLETED' ? 0 : r.status === 'DEGRADED' ? 0 : r.status === 'CANCELLED' ? 130 : 1;
      return;
    }
    case 'render': {
      if (values.job) {
        const pipeline = new Pipeline({ jobId: values.job, workspaceRoot: workspace, fontsDir: FONTS, profile: values.profile as ProfileName | undefined, renderer: values.renderer as 'ffmpeg' | undefined, signal: ac.signal, onProgress: progressPrinter() });
        const r = await pipeline.run();
        process.stderr.write('\n');
        console.log(`Job ${r.jobId}: ${r.status}${r.output ? `\nVideo: ${path.relative(process.cwd(), r.output)}` : ''}`);
        process.exitCode = r.status === 'FAILED' ? 1 : 0;
        return;
      }
      if (!values.project) throw new Error('--job <id> or --project <project.json> is required');
      const project = VideoProject.parse(await readJson(values.project));
      const out = path.resolve(values.out ?? path.join(path.dirname(values.project), 'output'));
      const renderer = values.renderer === 'hyperframes' ? new HyperFramesRenderer() : new FfmpegRenderer();
      const prof = resolveProfile((values.profile as ProfileName) ?? 'LOW');
      const r = await renderer.render(project, { outDir: out, workDir: path.join(path.dirname(path.resolve(values.project)), 'composition', values.renderer === 'hyperframes' ? 'hyperframes' : 'ffmpeg'), fontsDir: FONTS, encoder: 'auto', crf: prof.finalCrf, x264Preset: prof.x264Preset, timeoutMs: 1_200_000, signal: ac.signal, logger: createLogger(), onProgress: (f, m) => process.stderr.write(`\r${Math.round(f * 100)}% ${m ?? ''}     `) });
      process.stderr.write('\n');
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'preview': {
      if (!values.project) throw new Error('--project is required');
      const project = VideoProject.parse(await readJson(values.project));
      const base = path.dirname(path.resolve(values.project));
      if (values.html) {
        const dir = await new HyperFramesRenderer().prepare(project, { workDir: path.join(base, 'composition', 'preview-html'), fontsDir: FONTS });
        console.log(`HTML composition: ${path.join(dir, 'index.html')} (open in a browser, or: npx hyperframes preview ${dir})`);
        return;
      }
      // Draft: half resolution, one scene if asked. Geometry is scaled, layout re-used.
      let p = project;
      if (values.scene) {
        const s = project.scenes.find((x) => x.id === values.scene);
        if (!s) throw new Error(`scene ${values.scene} not found`);
        const sceneOnly = { ...s, startFrame: 0, transitionOut: undefined };
        const startF = s.startFrame;
        p = {
          ...project,
          durationFrames: s.durationFrames,
          scenes: [sceneOnly],
          audioTracks: project.audioTracks.filter((a) => a.sceneId === s.id).map((a) => ({ ...a, startFrame: a.startFrame - startF })),
          captionTracks: project.captionTracks.map((t) => ({ ...t, cues: t.cues.filter((c) => c.sceneId === s.id).map((c) => ({ ...c, startFrame: c.startFrame - startF, endFrame: c.endFrame - startF })) })),
        };
      }
      const out = path.join(base, 'output', 'preview');
      const r = await new FfmpegRenderer().render(p, { outDir: out, workDir: path.join(base, 'composition', 'ffmpeg'), fontsDir: FONTS, encoder: 'libx264', crf: 26, x264Preset: 'ultrafast', timeoutMs: 600_000, signal: ac.signal, logger: createLogger() });
      const q = await new FfmpegQualityValidator().validate(r.outputPath, p, { outDir: out, requireAudio: false });
      console.log(`Preview: ${r.outputPath}\nContact sheet: ${q.contactSheet}`);
      return;
    }
    case 'validate': {
      if (!values.video || !values.project) throw new Error('--video and --project are required');
      const project = VideoProject.parse(await readJson(values.project));
      const out = path.resolve(values.out ?? path.join(path.dirname(values.video), 'validation'));
      const q = await new FfmpegQualityValidator().validate(path.resolve(values.video), project, { outDir: out, requireAudio: project.audioTracks.length > 0 });
      await writeJson(path.join(out, 'quality.json'), q);
      for (const c of q.technical) console.log(`${c.ok ? '✔' : c.severity === 'warn' ? '!' : '✘'} ${c.name}: ${c.detail}`);
      for (const c of q.factual) console.log(`${c.ok ? '✔' : '✘'} ${c.name}: ${c.detail}`);
      console.log(`Contact sheet: ${q.contactSheet}`);
      process.exitCode = q.ok ? 0 : 1;
      return;
    }
    case 'benchmark': {
      const { runBenchmarks } = await import('../../scripts/benchmark.js');
      await runBenchmarks({ root: ROOT, args: positionals });
      return;
    }
    default:
      console.log(HELP);
      process.exitCode = cmd ? 1 : 0;
  }
}

main().catch((e) => {
  process.stderr.write('\n');
  if (isCoreError(e)) console.error(`${e.kind} error [${e.code}]${e.stage ? ` at ${e.stage}` : ''}: ${e.message}`);
  else console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
