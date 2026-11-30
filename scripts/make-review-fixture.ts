/**
 * Builds fixtures/review-demo: a TEST review made of CC BY 4.0 sample footage
 * (intel-iot-devkit/sample-videos) and a synthetic TTS "reviewer" voice. It exists to test the
 * editing mechanics (retakes, fillers, long pauses, B-roll matching, price detection).
 * It is not a real review and must not be published as one.
 *
 *   pnpm tsx scripts/make-review-fixture.ts
 */
import path from 'node:path';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { SherpaPiperVoice } from '../src/providers/sherpa/tts.js';
import { defaultModelsDir } from '../src/providers/sherpa/voices.js';
import { normalizeVi } from '../src/engines/voice/normalize-vi.js';
import { silentLogger } from '../src/infrastructure/logging/logger.js';
import { resolveProfile } from '../src/core/config/profiles.js';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'fixtures', 'review-demo');
const assets = path.join(out, 'assets');
const cache = path.join(root, 'models', 'test-footage');
const BASE = 'https://raw.githubusercontent.com/intel-iot-devkit/sample-videos/master';
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

await mkdir(assets, { recursive: true });
await mkdir(cache, { recursive: true });
for (const f of ['head-pose-face-detection-female.mp4', 'bottle-detection.mp4', 'store-aisle-detection.mp4']) {
  const p = path.join(cache, f);
  if (!existsSync(p)) {
    const r = await fetch(`${BASE}/${f}`);
    if (!r.ok) throw new Error(`download ${f}: ${r.status}`);
    await writeFile(p, Buffer.from(await r.arrayBuffer()));
  }
}

// The "reviewer" track: sentences with a filler, a retake and long pauses on purpose.
const lines: [string, number][] = [
  ['Ờ.', 0.7],
  ['Hôm nay mình review chai nước Test A1.', 0.5],
  ['Cái chai này.', 0.9],
  ['Cái chai này nhỏ gọn, bỏ túi xách rất dễ mang theo.', 1.1],
  ['Nắp vặn màu xanh đóng rất chặt, không bị đổ.', 0.4],
  ['Mình mua ở siêu thị gần nhà.', 0.8],
  ['Giá chỉ 12.000 VND thôi.', 0.5],
  ['Mọi người thử nhé.', 0.6],
];
const voice = new SherpaPiperVoice('vi-vais1000', defaultModelsDir(), 2);
const tmp = path.join(cache, 'tts');
await mkdir(tmp, { recursive: true });
const parts: string[] = [];
for (const [i, [text, gap]] of lines.entries()) {
  const r = await voice.synthesize({ id: `l${i}`, text, spokenText: normalizeVi(text), language: 'vi-VN', speed: 1 }, tmp, { logger: silentLogger, profile: resolveProfile('LOW') });
  const silence = path.join(tmp, `gap${i}.wav`);
  ff(['-f', 'lavfi', '-i', `anullsrc=r=22050:cl=mono`, '-t', String(gap), silence]);
  parts.push(r.path, silence);
}
const list = path.join(tmp, 'list.txt');
await writeFile(list, parts.map((p) => `file '${p}'`).join('\n'));
const voiceWav = path.join(tmp, 'reviewer.wav');
ff(['-f', 'concat', '-safe', '0', '-i', list, '-ar', '48000', '-ac', '1', voiceWav]);
const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', voiceWav]).toString());

// Talking clip = face footage (silent original) + the test voice. Not lip-synced: test only.
ff(['-ss', '3', '-t', (dur + 0.5).toFixed(2), '-i', path.join(cache, 'head-pose-face-detection-female.mp4'), '-i', voiceWav, '-map', '0:v', '-map', '1:a', '-vf', 'scale=640:-2', '-c:v', 'libx264', '-crf', '26', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '96k', '-shortest', path.join(assets, 'talking.mp4')]);
ff(['-ss', '0', '-t', '12', '-i', path.join(cache, 'bottle-detection.mp4'), '-an', '-vf', 'scale=640:-2,fps=30', '-c:v', 'libx264', '-crf', '26', '-preset', 'veryfast', path.join(assets, 'bottles.mp4')]);
ff(['-ss', '10', '-t', '12', '-i', path.join(cache, 'store-aisle-detection.mp4'), '-an', '-vf', 'scale=640:-2', '-c:v', 'libx264', '-crf', '27', '-preset', 'veryfast', path.join(assets, 'aisle.mp4')]);
ff(['-ss', '4', '-i', path.join(cache, 'bottle-detection.mp4'), '-frames:v', '1', '-vf', 'crop=iw*0.46:ih*0.8:iw*0.27:ih*0.12', '-q:v', '3', path.join(assets, 'bottle-photo.jpg')]);
await rm(tmp, { recursive: true, force: true });

const request = {
  schemaVersion: '1.0',
  prompt: 'Video review chân thật, năng động, giữ lời người review, chèn cảnh sản phẩm khi nhắc tới.',
  contentType: 'product_review',
  language: 'vi-VN',
  durationSeconds: 20,
  aspectRatio: '9:16',
  assets: [
    { id: 'talking', type: 'video', path: './assets/talking.mp4', role: 'talking', description: 'Người review nói trước camera' },
    { id: 'bottles', type: 'video', path: './assets/bottles.mp4', role: 'closeup', description: 'Ba chai nước, nắp vặn màu xanh, nhỏ gọn' },
    { id: 'aisle', type: 'video', path: './assets/aisle.mp4', role: 'lifestyle', description: 'Khách đi mua đồ trong siêu thị' },
    { id: 'photo', type: 'image', path: './assets/bottle-photo.jpg', role: 'front', description: 'Chai nước Test A1' },
  ],
  information: { name: 'Chai nước Test A1', price: '12.000 VND', features: ['Nắp vặn màu xanh', 'Nhỏ gọn, dễ mang theo'], reviewer: 'Người review (dữ liệu test)' },
  preferences: { voice: 'auto', captions: true, platform: 'tiktok' },
};
await writeFile(path.join(out, 'request.json'), JSON.stringify(request, null, 2));
await writeFile(
  path.join(out, 'ATTRIBUTION.md'),
  `# Test fixture: not a real review\n\nFootage: Intel IoT DevKit sample videos (https://github.com/intel-iot-devkit/sample-videos), CC BY 4.0:\nhead-pose-face-detection-female.mp4, bottle-detection.mp4, store-aisle-detection.mp4 (trimmed, scaled, re-encoded).\nVoice: synthetic (Piper vi_VN-vais1000 via sherpa-onnx), dubbed onto silent footage, NOT lip-synced.\n"Chai nước Test A1" is a fictional product for tests. Do not publish this video as a review.\n`,
);
console.log(`fixtures/review-demo ready (${dur.toFixed(1)} s of test speech)`);
