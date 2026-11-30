import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { LocalLLMPlanner } from '../../src/engines/planner/llm-planner.js';
import { VideoGenerationRequest } from '../../src/core/domain/request.js';
import { buildFacts } from '../../src/core/domain/facts.js';
import type { AssetAnalysis } from '../../src/engines/assets/asset-processor.js';
import { FIXTURES, ctx } from '../helpers.js';

/** Fake Ollama: replies with queued chat contents and records requests. */
let server: http.Server;
const replies: string[] = [];
const seen: { path: string; body: Record<string, unknown> }[] = [];
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ path: req.url!, body: body ? JSON.parse(body) : {} });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3:1.7b', size: 1.4e9 }] }));
      if (req.url === '/api/chat') return res.end(JSON.stringify({ message: { content: replies.shift() ?? '{}' }, eval_count: 100 }));
      res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.OLLAMA_HOST = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => {
  server.close();
  delete process.env.OLLAMA_HOST;
});

const request = VideoGenerationRequest.parse(JSON.parse(readFileSync(path.join(FIXTURES, 'product-demo/request.energetic.json'), 'utf8')));
const facts = buildFacts(request.information);
const assets = request.assets.map((a) => ({ id: a.id, description: a.description, role: a.role, orientation: 'square', isCutout: a.id === 'cutout' })) as unknown as AssetAnalysis[];

const goodPlan = {
  objective: 'Bán tai nghe',
  style: 'energetic',
  colorMood: 'vivid',
  pacing: 'fast',
  textDensity: 'medium',
  hook: 'Tai nghe cho bạn',
  keyMessages: ['Bluetooth'],
  callToAction: 'Xem ở giỏ hàng',
  scenes: [
    { purpose: 'hook', layout: 'text_hook', assetId: 'cutout', headline: 'Nghe là mê!', voiceover: 'Cùng xem Wireless Headphone A01 nhé!', factRefs: ['name'] },
    { purpose: 'feature', layout: 'feature_highlight', assetId: 'folded', headline: 'Điểm nổi bật', bullets: ['Bluetooth', 'Thiết kế gập gọn'], voiceover: 'Có Bluetooth và thiết kế gập gọn.', factRefs: ['feature:0', 'feature:1'] },
    { purpose: 'price', layout: 'price_reveal', assetId: 'cutout', headline: 'Wireless Headphone A01', voiceover: 'Giá 399.000 VND.', factRefs: ['name', 'price'] },
  ],
};

describe('LocalLLMPlanner', () => {
  it('picks an installed model and accepts a faithful structured plan', async () => {
    replies.push(JSON.stringify(goodPlan));
    const p = new LocalLLMPlanner();
    expect((await p.available(ctx())).model).toBe('qwen3:1.7b');
    const out = await p.plan({ request, facts, assets }, ctx());
    expect(out.plan.provider).toMatchObject({ name: 'ollama', model: 'qwen3:1.7b', degraded: false });
    expect(out.storyboard.scenes).toHaveLength(3);
    const chat = seen.find((s) => s.path === '/api/chat')!;
    expect(chat.body.format).toBeTypeOf('object'); // structured output schema
    expect((chat.body.options as { num_ctx: number }).num_ctx).toBe(2048); // LOW profile context
    expect(seen.some((s) => s.path === '/api/generate' && s.body.keep_alive === 0)).toBe(true); // unloaded
  });

  it('rejects invented prices / unknown images, retries with the errors, then gives up', async () => {
    seen.length = 0;
    const bad = structuredClone(goodPlan);
    bad.scenes[2]!.voiceover = 'Giảm còn 299.000 VND hôm nay!';
    bad.scenes[0]!.assetId = 'ghost';
    replies.push(JSON.stringify(bad), JSON.stringify(bad));
    await expect(new LocalLLMPlanner().plan({ request, facts, assets }, ctx())).rejects.toThrow(/numbers not in FACTS|does not exist/);
    const second = seen.filter((s) => s.path === '/api/chat')[1]!;
    const msgs = second.body.messages as { content: string }[];
    expect(msgs.at(-1)!.content).toMatch(/rejected/);
  });

  it('audit flags non-JSON-schema facts and price layouts without a price fact', () => {
    const errs = LocalLLMPlanner.audit({ ...goodPlan, scenes: [{ ...goodPlan.scenes[2]!, factRefs: ['name'] }] } as never, { request, facts, assets });
    expect(errs.join(' ')).toMatch(/price_reveal must reference the price fact/);
  });
});
