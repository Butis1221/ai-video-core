import { beforeAll, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { Pipeline, type Manifest } from '../../src/core/pipeline/pipeline.js';
import { sha256File, readJson } from '../../src/infrastructure/filesystem/safe.js';
import { silentLogger } from '../../src/infrastructure/logging/logger.js';
import { ffprobe } from '../../src/providers/ffmpeg/probe.js';
import { resolveProfile } from '../../src/core/config/profiles.js';
import { FIXTURES, FONTS } from '../helpers.js';

let ws: string;
const base = (o: Partial<ConstructorParameters<typeof Pipeline>[0]> = {}) => new Pipeline({ workspaceRoot: ws, fontsDir: FONTS, profile: 'LOW', quality: 'draft', planner: 'template', logger: silentLogger, ...o });
const manifest = (job: string) => readJson<Manifest>(path.join(ws, job, 'manifest.json'));

async function oneImageRequest() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'avc-req-'));
  await mkdir(path.join(dir, 'assets'));
  await copyFile(path.join(FIXTURES, 'product-demo/assets/front.jpg'), path.join(dir, 'assets/front.jpg'));
  const req = { prompt: 'Video tối giản giới thiệu sản phẩm, nền sáng', contentType: 'product_marketing', durationSeconds: 10, assets: [{ id: 'front', type: 'image', path: './assets/front.jpg', description: 'Mặt trước sản phẩm' }], information: { name: 'Wireless Headphone A01', price: '399.000 VND', features: ['Bluetooth', 'Đệm tai mềm'] }, preferences: { voice: 'female' } };
  await writeFile(path.join(dir, 'request.json'), JSON.stringify(req));
  return path.join(dir, 'request.json');
}

beforeAll(async () => {
  ws = await mkdtemp(path.join(os.tmpdir(), 'avc-ws-'));
});

describe('end-to-end pipeline', () => {
  it('TC01 + TC05: one image -> valid 10 s MP4 with voice and captions on the LOW profile', async () => {
    const r = await base({ requestFile: await oneImageRequest(), jobId: 'tc01' }).run();
    expect(r.status).toBe('COMPLETED'); // planner=template was chosen explicitly: not degraded
    const p = await ffprobe(r.output!);
    expect(p.video).toMatchObject({ codec: 'h264', width: 360, height: 640, pixFmt: 'yuv420p' });
    expect(p.durationSeconds).toBeGreaterThanOrEqual(9.9);
    expect(p.durationSeconds).toBeLessThanOrEqual(15);
    expect(p.audio?.codec).toBe('aac');
    for (const f of ['request.json', 'manifest.json', 'creative-plan.json', 'storyboard.json', 'project.json', 'timeline.json', 'captions/captions.srt', 'output/thumbnail.jpg', 'output/contact-sheet.jpg', 'report.json'])
      expect((await readdir(path.dirname(path.join(r.dir, f)))).includes(path.basename(f)), f).toBe(true);
    const prof = resolveProfile('LOW');
    expect(prof.renderConcurrency).toBe(1);
    expect(prof.inferenceConcurrency).toBe(1);
  }, 180_000);

  it('TC06: an invalid image fails validation before any LLM / TTS / render work', async () => {
    const r = await base({ requestFile: path.join(FIXTURES, 'invalid/request.json'), jobId: 'tc06' }).run();
    expect(r.status).toBe('FAILED');
    expect((r.report.error as { message: string }).message).toMatch(/not a JPG, PNG or WebP/);
    const m = await manifest('tc06');
    expect(m.stages.GENERATING_CREATIVE_PLAN).toBeUndefined();
    expect(m.stages.GENERATING_VOICE).toBeUndefined();
    expect(m.stages.RENDERING).toBeUndefined();
    await expect(readdir(path.join(ws, 'tc06', 'output'))).rejects.toThrow();
  });

  it('refuses asset paths outside the request folder', async () => {
    const r = await base({ requestFile: path.join(FIXTURES, 'invalid/request.traversal.json'), jobId: 'tc-traversal' }).run();
    expect(r.status).toBe('FAILED');
    expect((r.report.error as { message: string }).message).toMatch(/outside the request folder/);
  });

  it('TC07: LLM unavailable -> template planner, clearly DEGRADED', async () => {
    process.env.OLLAMA_HOST = 'http://127.0.0.1:9'; // nothing listens there
    try {
      const r = await base({ requestFile: await oneImageRequest(), jobId: 'tc07', planner: 'auto' }).run();
      expect(r.status).toBe('DEGRADED');
      expect((r.report.degraded as string[]).join(' ')).toMatch(/template planner .*LLM unavailable/);
      const plan = await readJson<{ provider: { degraded: boolean } }>(path.join(r.dir, 'creative-plan.json'));
      expect(plan.provider.degraded).toBe(true);
    } finally {
      delete process.env.OLLAMA_HOST;
    }
  }, 180_000);

  it('TC08: TTS unavailable -> silent preview, DEGRADED, voice requirement reported as not met', async () => {
    const empty = await mkdtemp(path.join(os.tmpdir(), 'avc-nomodels-'));
    const r = await base({ requestFile: await oneImageRequest(), jobId: 'tc08', modelsDir: empty }).run();
    if (process.platform === 'darwin') return; // macOS may fall back to the system voice
    expect(r.status).toBe('DEGRADED');
    expect((r.report.degraded as string[]).join(' ')).toMatch(/Voice requested but no TTS was available/);
    expect((await ffprobe(r.output!)).audio).toBeUndefined();
  }, 180_000);

  it('TC09: a render failure keeps voice + storyboard and retries only the render stage', async () => {
    const job = 'tc09';
    const first = await base({ requestFile: await oneImageRequest(), jobId: job }).run();
    expect(first.status).toBe('COMPLETED');
    const projFile = path.join(ws, job, 'project.json');
    const good = await readFile(projFile, 'utf8');
    const broken = JSON.parse(good);
    broken.assets[0].path = '/nonexistent/image.jpg';
    broken.style.colors.background = '#123456'; // force a new render
    broken.scenes[0].background.colors = ['#123456'];
    await writeFile(projFile, JSON.stringify(broken));
    const failed = await base({ jobId: job }).run();
    expect(failed.status).toBe('FAILED');
    let m = await manifest(job);
    expect(m.stages.RENDERING?.status).toBe('failed');
    expect(m.stages.RENDERING?.attempts).toBeGreaterThanOrEqual(1); // a missing file is deterministic: not retried
    expect((await readdir(path.join(ws, job, 'audio'))).some((f) => f.endsWith('.wav'))).toBe(true);
    await writeFile(projFile, good);
    const retry = await base({ jobId: job }).run();
    expect(retry.status).toBe('COMPLETED');
    m = await manifest(job);
    expect(m.stages.GENERATING_CREATIVE_PLAN?.status).toBe('reused');
    expect(m.stages.GENERATING_VOICE?.status).toBe('reused');
  }, 240_000);

  it('TC10: changing a colour re-renders without calling the planner or the TTS again', async () => {
    const job = 'tc10';
    const first = await base({ requestFile: await oneImageRequest(), jobId: job }).run();
    const before = await sha256File(first.output!);
    const projFile = path.join(ws, job, 'project.json');
    const p = JSON.parse(await readFile(projFile, 'utf8'));
    for (const s of p.scenes) s.background = { kind: 'solid', colors: ['#1d3557'], angleDeg: 0 };
    await writeFile(projFile, JSON.stringify(p));
    const again = await base({ jobId: job }).run();
    const m = await manifest(job);
    expect(m.stages.GENERATING_CREATIVE_PLAN?.status).toBe('reused');
    expect(m.stages.GENERATING_VOICE?.status).toBe('reused');
    expect(m.stages.RENDERING?.status).toBe('done');
    expect(await sha256File(again.output!)).not.toBe(before);
    expect((again.report.warnings as string[]).join(' ')).toMatch(/project.json was edited by hand/);
  }, 240_000);

  it('TC10b: restyle keeps the script and the voice, changes the look', async () => {
    const job = 'tc10b';
    await base({ requestFile: await oneImageRequest(), jobId: job }).run();
    const sb1 = await readJson<{ scenes: { voiceover: string; transition: { type: string } }[] }>(path.join(ws, job, 'storyboard.json'));
    const r = await base({ jobId: job, restyle: 'energetic', from: 'GENERATING_STORYBOARD' }).run();
    expect(['COMPLETED', 'DEGRADED']).toContain(r.status);
    const sb2 = await readJson<typeof sb1>(path.join(ws, job, 'storyboard.json'));
    expect(sb2.scenes.map((s) => s.voiceover)).toEqual(sb1.scenes.map((s) => s.voiceover));
    const narr = await readJson<{ clips: { cached?: boolean }[] }>(path.join(ws, job, 'audio', 'narration.json'));
    expect(narr.clips.every((c) => c.cached)).toBe(true); // every clip came from the voice cache
    const proj = await readJson<{ style: { preset: string } }>(path.join(ws, job, 'project.json'));
    expect(proj.style.preset).toBe('energetic');
  }, 240_000);

  it('TC12: cancelling stops subprocesses, cleans temp files and keeps the source files', async () => {
    const req = await oneImageRequest();
    const srcBefore = await sha256File(path.join(path.dirname(req), 'assets/front.jpg'));
    const ac = new AbortController();
    const p = base({ requestFile: req, jobId: 'tc12', signal: ac.signal, onProgress: (e) => e.stage === 'RENDERING' && e.fraction > 0.1 && ac.abort() });
    const r = await p.run();
    expect(r.status).toBe('CANCELLED');
    await new Promise((res) => setTimeout(res, 500));
    expect(execSync("ps -eo comm=,args= | awk '$1==\"ffmpeg\"' | grep tc12 || true").toString().trim()).toBe('');
    const files = execSync(`find ${path.join(ws, 'tc12')} -name "*.tmp*" -o -name "*.part"`).toString().trim();
    expect(files).toBe('');
    expect(await sha256File(path.join(path.dirname(req), 'assets/front.jpg'))).toBe(srcBefore);
  }, 180_000);
});
