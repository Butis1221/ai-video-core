import { describe, expect, it } from 'vitest';
import { VideoGenerationRequest, formatZodError } from '../../src/core/domain/request.js';
import { buildFacts, unsupportedClaims, unsupportedNumbers } from '../../src/core/domain/facts.js';
import { validateProject } from '../../src/core/domain/project.js';
import { alignTimeline } from '../../src/engines/voice/timeline.js';
import { splitPhrases, timePhrases } from '../../src/engines/captions/captions.js';
import { Storyboard } from '../../src/core/domain/storyboard.js';
import { resolveInside } from '../../src/infrastructure/filesystem/safe.js';
import { sampleProject } from '../helpers.js';

describe('VideoGenerationRequest', () => {
  it('applies defaults and versions the schema', () => {
    const r = VideoGenerationRequest.parse({ prompt: 'Video test', assets: [{ id: 'a', type: 'image', path: 'a.jpg' }] });
    expect(r.schemaVersion).toBe('1.0');
    expect(r.language).toBe('vi-VN');
    expect(r.durationSeconds).toBe(15);
    expect(r.preferences.captions).toBe(true);
  });
  it('gives readable errors', () => {
    const r = VideoGenerationRequest.safeParse({ prompt: '', assets: [{ id: 'a', type: 'image', path: 'x' }, { id: 'a', type: 'image', path: 'y' }] });
    expect(r.success).toBe(false);
    const msgs = formatZodError(r.error!).join('\n');
    expect(msgs).toMatch(/prompt/);
    expect(msgs).toMatch(/duplicate asset id "a"/);
  });
});

describe('fact guard', () => {
  const facts = buildFacts({ name: 'Wireless Headphone A01', price: '399.000 VND', features: ['Bluetooth 5.3', 'Pin 40 giờ'] });
  it('accepts numbers that come from facts', () => {
    expect(unsupportedNumbers('Giá 399.000 VND, pin 40 giờ, Bluetooth 5.3', facts)).toEqual([]);
  });
  it('rejects invented numbers, discounts and reviews', () => {
    expect(unsupportedNumbers('Giảm còn 299.000', facts)).toEqual(['299000']);
    expect(unsupportedClaims('Giảm giá sốc hôm nay', facts)).toContain('discount / promotion');
    expect(unsupportedClaims('Bán chạy nhất, 5 sao', facts)).toContain('review / ranking claim');
    expect(unsupportedClaims('Mình đã dùng 1 tháng', facts)).toContain('personal experience claim');
  });
  it('allows a claim that the facts themselves contain', () => {
    const f = buildFacts({ name: 'X', warranty: 'Bảo hành 12 tháng' });
    expect(unsupportedClaims('Bảo hành 12 tháng', f)).toEqual([]);
  });
});

describe('validateProject', () => {
  it('accepts a consistent project', () => {
    expect(validateProject(sampleProject()).ok).toBe(true);
  });
  it('rejects unknown assets, overlaps and wrong totals', () => {
    const p = sampleProject();
    (p.scenes[0]!.elements[0] as { assetId: string }).assetId = 'missing';
    p.scenes[1]!.startFrame += 3;
    const v = validateProject(p);
    expect(v.ok).toBe(false);
    const text = v.issues.map((i) => i.message).join('\n');
    expect(text).toMatch(/unknown asset "missing"/);
    expect(text).toMatch(/overlap or gap/);
  });
  it('rejects zero / negative durations and captions past the end', () => {
    const p = sampleProject();
    p.scenes[0]!.durationFrames = 0;
    expect(validateProject(p).ok).toBe(false);
    const q = sampleProject();
    q.captionTracks = [{ ...q.captionTracks[0]!, cues: [{ startFrame: 10, endFrame: q.durationFrames + 5, text: 'x' }] }];
    expect(validateProject(q).issues.some((i) => /after the video/.test(i.message))).toBe(true);
  });
});

describe('alignTimeline', () => {
  const sb = Storyboard.parse({
    scenes: ['hook', 'feature', 'cta'].map((purpose, i) => ({ id: `scene-0${i + 1}`, purpose, targetSeconds: 5, layout: 'product_hero', background: 'solid', assetIds: [], voiceover: 'x', factRefs: [], motion: { image: 'none', text: 'fade' }, transition: { type: i < 2 ? 'fade' : 'cut', seconds: i < 2 ? 0.5 : 0 } })),
  });
  it('hits the requested duration with transitions counted', () => {
    const tl = alignTimeline(sb, [], { fps: 24, targetSeconds: 15, pacing: 'medium', maxSeconds: 30 });
    expect(tl.totalFrames).toBe(360);
    expect(tl.scenes[1]!.startFrame).toBe(tl.scenes[0]!.durationFrames - 12);
  });
  it('never cuts narration: extends the video and warns', () => {
    const narr = sb.scenes.map((s) => ({ sceneId: s.id, path: 'x.wav', durationSeconds: 7, text: 'long' }));
    const tl = alignTimeline(sb, narr, { fps: 24, targetSeconds: 15, pacing: 'medium', maxSeconds: 30 });
    for (const s of tl.scenes) expect(s.narration!.startFrame + s.narration!.durationFrames).toBeLessThanOrEqual(s.startFrame + s.durationFrames - s.transitionOutFrames);
    expect(tl.totalFrames).toBeGreaterThan(360);
    expect(tl.warnings.join(' ')).toMatch(/extended instead of cutting speech/);
  });
});

describe('captions', () => {
  it('splits at punctuation and keeps phrases short', () => {
    const p = splitPhrases('Giới thiệu Wireless Headphone A01, với Bluetooth, thiết kế gập gọn và đệm tai mềm.', 24);
    expect(p.every((x) => x.length <= 30)).toBe(true);
    expect(p.join(' ')).toBe('Giới thiệu Wireless Headphone A01, với Bluetooth, thiết kế gập gọn và đệm tai mềm.');
  });
  it('times cues inside the narration clip without overlap', () => {
    const cues = timePhrases(['Một hai ba,', 'bốn năm sáu.'], 10, 48);
    expect(cues[0]!.startFrame).toBe(10);
    expect(cues.at(-1)!.endFrame).toBe(58);
    expect(cues[0]!.endFrame).toBeLessThanOrEqual(cues[1]!.startFrame);
  });
});

describe('path safety', () => {
  it('refuses traversal outside the base folder', () => {
    expect(() => resolveInside('/tmp/base', '../../etc/passwd')).toThrow(/outside/);
    expect(resolveInside('/tmp/base', 'assets/a.jpg')).toBe('/tmp/base/assets/a.jpg');
  });
});
