import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { extractIntent } from '../../src/engines/planner/intent.js';
import { TemplatePlanner } from '../../src/engines/planner/template-planner.js';
import { VideoGenerationRequest } from '../../src/core/domain/request.js';
import { buildFacts, unsupportedClaims, unsupportedNumbers } from '../../src/core/domain/facts.js';
import type { AssetAnalysis } from '../../src/engines/assets/asset-processor.js';
import { FIXTURES } from '../helpers.js';

const req = (file: string) => VideoGenerationRequest.parse(JSON.parse(readFileSync(path.join(FIXTURES, file), 'utf8')));
const fakeAssets = (r: ReturnType<typeof req>): AssetAnalysis[] =>
  r.assets.map((a, i) => ({ id: a.id, kind: 'image' as const, path: a.path, sourcePath: a.path, sha256: String(i), width: 1000, height: 1000, hasAlpha: a.id === 'cutout', isCutout: a.id === 'cutout', dominantColor: '#222222', role: a.role, description: a.description, orientation: 'square', aspectRatio: 1, format: 'jpeg', thumbPath: '', dHash: String(i).padStart(16, '0'), lowResolution: false }));

async function planFor(file: string) {
  const r = req(file);
  return new TemplatePlanner().plan({ request: r, facts: buildFacts(r.information), assets: fakeAssets(r) });
}

describe('intent extraction', () => {
  it('maps the three spec prompts to three styles', () => {
    expect(extractIntent('Tạo video giới thiệu sản phẩm phong cách cao cấp, nền tối, chuyển động chậm, ít chữ.')).toMatchObject({ style: 'premium', colorMood: 'dark', pacing: 'slow', textDensity: 'low' });
    expect(extractIntent('Tạo video năng động, dành cho người trẻ, chữ lớn, màu sắc tươi sáng, nhịp nhanh.')).toMatchObject({ style: 'energetic', pacing: 'fast', colorMood: 'vivid' });
    expect(extractIntent('Tạo video tối giản, nền sáng, tập trung vào thông tin sản phẩm, không nhạc nền.')).toMatchObject({ style: 'minimal', colorMood: 'light', music: false, textDensity: 'high' });
  });
  it('lets explicit preferences win and warns about the conflict', () => {
    const i = extractIntent('video cao cấp sang trọng', { style: 'energetic' });
    expect(i.style).toBe('energetic');
    expect(i.warnings[0]).toMatch(/using "energetic"/);
  });
});

describe('TemplatePlanner (TC03 prompt adherence)', () => {
  it('premium and energetic plans differ in structure, layout, pacing and transitions', async () => {
    const a = await planFor('product-demo/request.premium.json');
    const b = await planFor('product-demo/request.energetic.json');
    expect(a.plan.style).toBe('premium');
    expect(b.plan.style).toBe('energetic');
    expect(a.plan.pacing).not.toBe(b.plan.pacing);
    expect(a.storyboard.scenes.map((s) => s.layout)).not.toEqual(b.storyboard.scenes.map((s) => s.layout));
    expect(new Set(a.storyboard.scenes.map((s) => s.transition.type))).not.toEqual(new Set(b.storyboard.scenes.map((s) => s.transition.type)));
    expect(b.storyboard.scenes.length).toBeGreaterThan(a.storyboard.scenes.length);
  });
  it('minimal prompt disables music and keeps product facts identical', async () => {
    const c = await planFor('product-demo/request.minimal.json');
    expect(c.plan.style).toBe('minimal');
    expect(c.plan.music).toBe(false);
    expect(c.plan.factualReferences).toContain('price');
  });
  it('never states numbers or claims that are not in information', async () => {
    for (const f of ['product-demo/request.premium.json', 'product-demo/request.energetic.json', 'product-demo/request.minimal.json', 'app-demo/request.json', 'edu-demo/request.json']) {
      const r = req(f);
      const facts = buildFacts(r.information);
      const { storyboard } = await planFor(f);
      for (const s of storyboard.scenes)
        for (const t of [s.headline, s.subline, s.voiceover, s.badge, s.cta, ...(s.bullets ?? [])].filter(Boolean) as string[]) {
          expect(unsupportedNumbers(t, facts, [String(r.durationSeconds), ...storyboard.scenes.map((_, i) => String(i + 1))]), `${f} ${s.id}: ${t}`).toEqual([]);
          expect(unsupportedClaims(t, facts), `${f} ${s.id}: ${t}`).toEqual([]);
        }
    }
  });
  it('TC11: an app intro has no price and no shopping call to action', async () => {
    const { storyboard } = await planFor('app-demo/request.json');
    expect(storyboard.scenes.some((s) => s.layout === 'price_reveal')).toBe(false);
    expect(storyboard.scenes.some((s) => s.factRefs.includes('price'))).toBe(false);
    expect(storyboard.scenes.map((s) => s.cta).join(' ')).not.toMatch(/giỏ hàng|mua/i);
  });
  it('matches screenshots to the scene that describes them', async () => {
    const { storyboard } = await planFor('app-demo/request.json');
    const byHeadline = Object.fromEntries(storyboard.scenes.map((s) => [s.headline, s.assetIds[0]]));
    expect(byHeadline['Xem thống kê công việc mỗi tuần']).toBe('screen-2');
    expect(byHeadline['Bật tắt nhắc nhở theo từng danh sách']).toBe('screen-3');
  });
  it('does not repeat an image without need', async () => {
    const { storyboard } = await planFor('product-demo/request.energetic.json');
    const nonHero = storyboard.scenes.filter((s) => !['price', 'cta', 'intro'].includes(s.purpose)).flatMap((s) => s.assetIds);
    expect(new Set(nonHero).size).toBe(nonHero.length);
  });
});
