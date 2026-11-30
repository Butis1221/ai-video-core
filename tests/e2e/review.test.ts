import { beforeAll, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { cp, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { Pipeline } from '../../src/core/pipeline/pipeline.js';
import { readJson } from '../../src/infrastructure/filesystem/safe.js';
import { silentLogger } from '../../src/infrastructure/logging/logger.js';
import { ffprobe } from '../../src/providers/ffmpeg/probe.js';
import { asrAvailable } from '../../src/providers/sherpa/asr.js';
import { faceModelInstalled } from '../../src/providers/vision/face.js';
import { FIXTURES, FONTS } from '../helpers.js';

const fixture = path.join(FIXTURES, 'review-demo');
const haveFixture = existsSync(path.join(fixture, 'assets', 'talking.mp4'));
const haveAsr = await asrAvailable();
const haveFace = await faceModelInstalled();
let ws: string;
let dir: string;
const run = (job: string, req: string) => new Pipeline({ requestFile: path.join(dir, req), jobId: job, workspaceRoot: ws, fontsDir: FONTS, profile: 'LOW', quality: 'draft', logger: silentLogger }).run();

beforeAll(async () => {
  ws = await mkdtemp(path.join(os.tmpdir(), 'avc-review-'));
  dir = path.join(ws, 'fixture');
  if (haveFixture) await cp(fixture, dir, { recursive: true });
});

describe.skipIf(!haveFixture)('review mode end to end', () => {
  // The fixture's "talking" clip is silent stock footage with a synthetic voice laid over it:
  // exactly the dubbed look a viewer notices. It must not be used as the reviewer on camera.
  it.skipIf(!haveAsr || !haveFace)('dubbed talking clip: rejected as on-camera, speech kept as voice-over, the clip never shown', async () => {
    const r = await run('talk', 'request.json');
    expect(r.status).toBe('COMPLETED');
    const plan = await readJson<{ mode: string; hideAssetIds: string[] }>(path.join(r.dir, 'review-plan.json'));
    expect(plan.mode).toBe('voice');
    expect(plan.hideAssetIds).toContain('talking');
    expect((r.report.warnings as string[]).join(' ')).toMatch(/does not move with the voice/);
    const edit = await readJson<{ mode: string; shots: { visual: { kind: string; assetId: string } }[]; overlays: { kind: string; text: string }[] }>(path.join(r.dir, 'edit.json'));
    expect(edit.shots.every((s) => s.visual.assetId !== 'talking')).toBe(true);
    expect(edit.shots.some((s) => s.visual.assetId === 'bottles')).toBe(true);
    expect(edit.overlays.find((o) => o.kind === 'price')?.text).toBe('12.000 VND');
    const spine = await readJson<{ sentences: { dropped?: string }[] }>(path.join(r.dir, 'spine.json'));
    expect(spine.sentences.some((s) => s.dropped === 'retake')).toBe(true);
    const p = await ffprobe(r.output!);
    expect(p.audio?.codec).toBe('aac');
    expect(p.durationSeconds).toBeLessThan(17); // 17 s raw recording, pauses + retake removed, + 2.2 s end card
    const proj = await readJson<{ captionTracks: { granularity: string; source: string }[] }>(path.join(r.dir, 'project.json'));
    expect(proj.captionTracks[0]).toMatchObject({ granularity: 'word', source: 'speech' });
  }, 240_000);

  it('notes only: one continuous TTS take of the reviewer\'s notes, clearly reported', async () => {
    const r = await run('notes', 'request.notes.json');
    expect(r.status).toBe('COMPLETED');
    expect((r.report.warnings as string[]).join(' ')).toMatch(/No recording of the reviewer/);
    const plan = await readJson<{ mode: string; script: string[] }>(path.join(r.dir, 'review-plan.json'));
    expect(plan.mode).toBe('tts');
    expect(plan.script.join(' ')).toContain('Nắp vặn màu xanh đóng chặt');
  }, 240_000);
});
