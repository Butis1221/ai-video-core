/** M3: render a hand-written storyboard (no LLM, no TTS) to MP4 through the IR. */
import path from 'node:path';
import { processAsset } from '../src/engines/assets/asset-processor.js';
import { alignTimeline } from '../src/engines/voice/timeline.js';
import { composeProject } from '../src/core/pipeline/compose.js';
import { Storyboard } from '../src/core/domain/storyboard.js';
import { buildFacts } from '../src/core/domain/facts.js';
import { FfmpegRenderer } from '../src/providers/ffmpeg/renderer.js';
import { readJson, writeJson } from '../src/infrastructure/filesystem/safe.js';
import { createLogger } from '../src/infrastructure/logging/logger.js';

const root = path.resolve(import.meta.dirname, '..');
const [sbFile = 'fixtures/manual/storyboard.premium.json', preset = 'premium', w = '720', h = '1280'] = process.argv.slice(2);
const out = path.join(root, 'workspace', `m3-${preset}-${w}x${h}`);
const ids = ['front', 'cutout', 'detail', 'folded', 'lifestyle'];
const files: Record<string, string> = { front: 'front.jpg', cutout: 'cutout.png', detail: 'detail.jpg', folded: 'folded.webp', lifestyle: 'lifestyle.jpg' };
const assets = [];
for (const id of ids) assets.push(await processAsset({ id, type: 'image', path: files[id]! }, path.join(root, 'fixtures/product-demo/assets', files[id]!), path.join(out, 'assets'), { maxImageBytes: 25e6, maxImagePixels: 40e6, maxSide: 1600 }));
const facts = buildFacts({ name: 'Wireless Headphone A01', price: '399.000 VND', features: ['Bluetooth', 'Thiết kế gập gọn', 'Đệm tai mềm'] });
const storyboard = Storyboard.parse(await readJson(path.join(root, sbFile)));
const fps = 24;
const timeline = alignTimeline(storyboard, [], { fps, targetSeconds: 15, pacing: 'medium', maxSeconds: 30 });
const project = await composeProject({ projectId: `m3-${preset}`, canvas: { width: Number(w), height: Number(h), fps }, language: 'vi-VN', platform: 'generic', plan: { style: preset as 'premium', colorMood: preset === 'premium' ? 'dark' : preset === 'energetic' ? 'vivid' : 'light' }, storyboard, timeline, assets, facts, captions: false, fontsDir: path.join(root, 'assets/fonts') });
await writeJson(path.join(out, 'project.json'), project);
console.log('warnings', project.meta.warnings);
const r = await new FfmpegRenderer().render(project, { outDir: path.join(out, 'output'), workDir: path.join(out, 'composition'), fontsDir: path.join(root, 'assets/fonts'), encoder: 'auto', crf: 20, x264Preset: 'veryfast', timeoutMs: 600_000, logger: createLogger(), onProgress: (f, m) => process.stderr.write(`\r${(f * 100).toFixed(0)}% ${m ?? ''}      `) });
console.log('\n', r);
