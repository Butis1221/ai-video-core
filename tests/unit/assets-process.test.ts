import { describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { processAsset, markDuplicates, validateAssetFile } from '../../src/engines/assets/asset-processor.js';
import { run } from '../../src/infrastructure/process/run.js';
import { sampleTree } from '../../src/infrastructure/resources/monitor.js';
import { FIXTURES } from '../helpers.js';

const limits = { maxImageBytes: 25e6, maxImagePixels: 40e6, maxSide: 1600 };

describe('asset processor', () => {
  it('TC06: refuses a text file named .jpg (magic bytes) with a clear message', async () => {
    await expect(validateAssetFile(path.join(FIXTURES, 'invalid/assets/fake.jpg'), limits, 'fake')).rejects.toThrow(/not a JPG, PNG or WebP/);
  });
  it('fixes EXIF orientation and never upscales', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'avc-'));
    const src = path.join(dir, 'rot.jpg');
    await sharp({ create: { width: 300, height: 200, channels: 3, background: '#f00' } }).jpeg().withMetadata({ orientation: 6 }).toFile(src);
    const a = await processAsset({ id: 'r', type: 'image', path: src }, src, dir, limits);
    expect([a.width, a.height]).toEqual([200, 300]);
    expect(a.orientation).toBe('portrait');
  });
  it('trims cut-outs, keeps alpha and detects duplicates', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'avc-'));
    const cut = await processAsset({ id: 'c', type: 'image', path: 'cutout.png' }, path.join(FIXTURES, 'product-demo/assets/cutout.png'), dir, limits);
    expect(cut.isCutout).toBe(true);
    expect(cut.hasAlpha).toBe(true);
    expect(cut.width).toBeLessThan(1200);
    const f1 = await processAsset({ id: 'f1', type: 'image', path: 'front.jpg' }, path.join(FIXTURES, 'product-demo/assets/front.jpg'), dir, limits);
    const copy = path.join(dir, 'copy.jpg');
    await sharp(path.join(FIXTURES, 'product-demo/assets/front.jpg')).resize(900).jpeg({ quality: 70 }).toFile(copy);
    const f2 = await processAsset({ id: 'f2', type: 'image', path: copy }, copy, dir, limits);
    const list = markDuplicates([f1, f2, cut]);
    expect(list[1]!.duplicateOf).toBe('f1');
    expect(list[2]!.duplicateOf).toBeUndefined();
  });
  it('rejects tiny and empty files', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'avc-'));
    const empty = path.join(dir, 'e.png');
    await writeFile(empty, '');
    await expect(validateAssetFile(empty, limits, 'e')).rejects.toThrow(/empty/);
    const tiny = path.join(dir, 't.png');
    await sharp({ create: { width: 20, height: 20, channels: 3, background: '#000' } }).png().toFile(tiny);
    await expect(validateAssetFile(tiny, limits, 't')).rejects.toThrow(/only 20x20/);
  });
});

describe('subprocess control (TC12)', () => {
  it('cancel kills the whole process tree', async () => {
    const ac = new AbortController();
    const p = run('sh', ['-c', 'sleep 30 & sleep 30 & wait'], { signal: ac.signal });
    await new Promise((r) => setTimeout(r, 300));
    const ps = await import('node:child_process');
    const before = ps.execSync('ps -eo pid,args | grep "[s]leep 30" || true').toString().trim().split('\n').filter(Boolean);
    expect(before.length).toBeGreaterThanOrEqual(2);
    ac.abort();
    await expect(p).rejects.toThrow(/cancelled/);
    await new Promise((r) => setTimeout(r, 400));
    const after = ps.execSync('ps -eo pid,args | grep "[s]leep 30" || true').toString().trim().split('\n').filter(Boolean);
    expect(after).toEqual([]);
  });
  it('timeouts are reported as timeouts', async () => {
    await expect(run('sleep', ['5'], { timeoutMs: 200 })).rejects.toMatchObject({ kind: 'timeout' });
  });
  it('measures the RSS of a process tree', async () => {
    const s = await sampleTree(process.pid);
    expect(s.rssMb).toBeGreaterThan(10);
  });
});
