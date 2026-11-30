import { describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { VideoGenerationRequest } from '../../src/core/domain/request.js';
import { assetsFromFolder, buildShotList, missingShots, roleFromName, shotListMarkdown } from '../../src/engines/review/shotlist.js';
import { faceFocus, lipSyncVerdict, type MouthActivity } from '../../src/engines/media/lipsync.js';

const req = VideoGenerationRequest.parse({
  schemaVersion: '1.0',
  prompt: 'review',
  contentType: 'product_review',
  language: 'vi-VN',
  durationSeconds: 30,
  aspectRatio: '9:16',
  assets: [{ id: 'p', type: 'image', path: 'p.jpg' }],
  information: { name: 'Tai nghe X', price: '490.000đ', features: ['Chống ồn chủ động', 'Pin 30 giờ'] },
});

describe('shot list', () => {
  const plan = buildShotList(req);
  it('plans talking, unboxing, one demo per feature, close-up; required talking + first demo', () => {
    expect(plan.orientation).toBe('vertical');
    expect(plan.shots.map((s) => s.role)).toEqual(['talking', 'unboxing', 'demo', 'demo', 'closeup', 'talking']);
    expect(plan.shots.filter((s) => s.required).map((s) => s.role)).toEqual(['talking', 'demo', 'talking']);
    expect(plan.shots[2]!.file).toBe('03-demo-chong-on-chu-dong.mp4');
  });
  it('gives questions, never first-person experience lines to read out', () => {
    const md = shotListMarkdown(plan);
    expect(md).toContain('Kịch bản quay: Tai nghe X');
    const prompts = plan.shots.flatMap((s) => s.talkAbout ?? []);
    expect(prompts.length).toBeGreaterThan(3);
    // questions to answer in their own words, not statements written for them
    for (const p of prompts) expect(p).not.toMatch(/^(mình|tôi|em)\b/i);
    expect(prompts.filter((p) => p.includes('?')).length).toBeGreaterThanOrEqual(Math.ceil(prompts.length / 2));
  });
  it('roles from file names (shot-list names and loose names)', () => {
    expect(roleFromName('01-talking-hook.mp4')).toBe('talking');
    expect(roleFromName('mo hop tai nghe.mov')).toBe('unboxing');
    expect(roleFromName('dung thu chong on.mp4')).toBe('demo');
    expect(roleFromName('noi-chien-can-canh.mp4')).toBe('closeup');
    expect(roleFromName('IMG_0042.MOV')).toBeUndefined();
  });
  it('builds assets from the files that exist and reports missing required shots', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'avc-shots-'));
    await mkdir(path.join(dir, 'clips'));
    for (const f of ['06-talking-review.mp4', '02-unboxing.mov', 'notes.txt']) await writeFile(path.join(dir, 'clips', f), 'x');
    const assets = await assetsFromFolder(path.join(dir, 'clips'), dir, plan);
    expect(assets.map((a) => [a.id, a.role, a.path])).toEqual([
      ['02-unboxing', 'unboxing', './clips/02-unboxing.mov'],
      ['06-talking-review', 'talking', './clips/06-talking-review.mp4'],
    ]);
    expect(assets[0]!.description).toContain('mở hộp');
    expect(missingShots(plan, assets).map((s) => s.file)).toEqual(['03-demo-chong-on-chu-dong.mp4']);
  });
});

describe('lip-sync verdict', () => {
  // 12 fps, 20 s; speech 1-4 s, 6-9 s, 11-15 s, 17-19 s.
  const fps = 12;
  const speech = [
    { start: 1, end: 4 },
    { start: 6, end: 9 },
    { start: 11, end: 15 },
    { start: 17, end: 19 },
  ];
  const n = 20 * fps;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const talking = (on: (t: number) => boolean): MouthActivity => ({ fps, faceCoverage: 1, track: [], activity: Array.from({ length: n }, (_, i) => (on(i / fps) ? 1.5 + rnd() * 2 : rnd() * 0.4)) });
  const inSpeech = (t: number) => speech.some((r) => t >= r.start && t <= r.end);

  it('mouth moving with the voice: synced', () => {
    expect(lipSyncVerdict(talking(inSpeech), speech).verdict).toBe('synced');
  });
  it('still mouth under a voice (dubbed): not synced', () => {
    expect(lipSyncVerdict(talking(() => false), speech).verdict).toBe('not_synced');
  });
  it('mouth moving at other times than the voice: not synced', () => {
    expect(lipSyncVerdict(talking((t) => !inSpeech(t)), speech).verdict).toBe('not_synced');
  });
  it('face focus is the median face centre in the range', () => {
    const track = [0, 1, 2, 3, 4].map((t) => ({ t, cx: 0.3 + t * 0.01, cy: 0.4, size: 0.2 }));
    expect(faceFocus(track, 1, 3)).toEqual({ x: 0.32, y: 0.4 });
    expect(faceFocus(track, 10, 12)).toBeUndefined();
  });
});
