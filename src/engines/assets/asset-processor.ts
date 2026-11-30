import sharp, { type Sharp, type OverlayOptions } from 'sharp';
import path from 'node:path';
import { stat, copyFile } from 'node:fs/promises';
import { CoreError } from '../../core/errors.js';
import type { AssetInput } from '../../core/domain/request.js';
import type { ProjectAsset } from '../../core/domain/project.js';
import { ensureDir, exists, readHead, sha256, sha256File } from '../../infrastructure/filesystem/safe.js';

export const ASSET_PROCESSOR_VERSION = 'assets-2';

export interface AssetLimits {
  maxImageBytes: number;
  maxImagePixels: number;
  /** Long side of the normalised copy; never upscaled. */
  maxSide: number;
}

export interface AssetAnalysis extends Omit<ProjectAsset, 'kind'> {
  kind: 'image';
  orientation: 'portrait' | 'landscape' | 'square';
  aspectRatio: number;
  format: string;
  thumbPath: string;
  dHash: string;
  duplicateOf?: string;
  lowResolution: boolean;
}

/** Detect the real file type from magic bytes (extensions lie). */
export function sniffImageType(head: Buffer): 'jpeg' | 'png' | 'webp' | 'gif' | 'heic' | undefined {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (head.length >= 6 && head.toString('ascii', 0, 3) === 'GIF') return 'gif';
  if (head.length >= 12 && head.toString('ascii', 4, 8) === 'ftyp' && /hei|mif|heix|hevc/.test(head.toString('ascii', 8, 12))) return 'heic';
  return undefined;
}

const SUPPORTED = new Set(['jpeg', 'png', 'webp']);

/** Validate without decoding the full image (cheap, runs before any LLM/TTS call). */
export async function validateAssetFile(file: string, limits: AssetLimits, id: string) {
  if (!(await exists(file))) throw new CoreError('validation', 'ASSET_NOT_FOUND', `Image "${id}" not found: ${file}`, { retryable: false });
  const st = await stat(file);
  if (!st.isFile()) throw new CoreError('validation', 'ASSET_NOT_FILE', `Image "${id}" is not a file`, { retryable: false });
  if (st.size > limits.maxImageBytes) throw new CoreError('validation', 'ASSET_TOO_LARGE', `Image "${id}" is ${(st.size / 1048576).toFixed(1)} MB (max ${(limits.maxImageBytes / 1048576).toFixed(0)} MB)`, { retryable: false });
  if (st.size < 64) throw new CoreError('validation', 'ASSET_EMPTY', `Image "${id}" is empty or truncated (${st.size} bytes)`, { retryable: false });
  const type = sniffImageType(await readHead(file, 32));
  if (!type) throw new CoreError('validation', 'ASSET_NOT_IMAGE', `File for "${id}" is not a JPG, PNG or WebP image (unrecognised content)`, { retryable: false });
  if (!SUPPORTED.has(type)) throw new CoreError('validation', 'ASSET_UNSUPPORTED', `Image "${id}" is ${type.toUpperCase()}; supported: JPG, PNG, WebP`, { retryable: false });
  let meta;
  try {
    meta = await sharp(file, { limitInputPixels: limits.maxImagePixels }).metadata();
  } catch (e) {
    throw new CoreError('validation', 'ASSET_CORRUPT', `Image "${id}" cannot be decoded: ${(e as Error).message}`, { retryable: false });
  }
  if (!meta.width || !meta.height) throw new CoreError('validation', 'ASSET_CORRUPT', `Image "${id}" has no dimensions`, { retryable: false });
  if (meta.width * meta.height > limits.maxImagePixels) throw new CoreError('validation', 'ASSET_TOO_MANY_PIXELS', `Image "${id}" is ${meta.width}x${meta.height}, above the pixel limit`, { retryable: false });
  if (Math.min(meta.width, meta.height) < 64) throw new CoreError('validation', 'ASSET_TOO_SMALL', `Image "${id}" is only ${meta.width}x${meta.height}`, { retryable: false });
  return { type, size: st.size, meta };
}

async function dHash(img: Sharp): Promise<string> {
  const { data } = await img.clone().removeAlpha().greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += data[y * 9 + x]! > data[y * 9 + x + 1]! ? '1' : '0';
  return BigInt('0b' + bits).toString(16).padStart(16, '0');
}

export function hamming(a: string, b: string) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** Dominant colour of the subject: ignores (near-)transparent pixels and the flat studio background. */
async function dominantColor(img: Sharp): Promise<string> {
  const { data, info } = await img.clone().ensureAlpha().resize(48, 48, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  const buckets = new Map<string, { n: number; r: number; g: number; b: number }>();
  const corner = [data[0]!, data[1]!, data[2]!];
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b, a] = [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!];
    if (a < 128) continue;
    if (Math.abs(r - corner[0]!) + Math.abs(g - corner[1]!) + Math.abs(b - corner[2]!) < 30) continue; // background
    const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
    const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++;
    e.r += r;
    e.g += g;
    e.b += b;
    buckets.set(key, e);
  }
  const best = [...buckets.values()].sort((a, b) => b.n - a.n)[0];
  if (!best) return hex(corner[0]!, corner[1]!, corner[2]!);
  return hex(best.r / best.n, best.g / best.n, best.b / best.n);
}

/** A PNG is a "cut-out" when its border is mostly transparent (product without background). */
async function isCutout(img: Sharp): Promise<boolean> {
  const { data, info } = await img.clone().ensureAlpha().resize(64, 64, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  let border = 0;
  let clear = 0;
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      if (x > 2 && x < 61 && y > 2 && y < 61) continue;
      border++;
      if (data[(y * 64 + x) * info.channels + 3]! < 16) clear++;
    }
  return clear / border > 0.6;
}

/**
 * Validate, normalise (EXIF orientation, colour space, size), analyse and cache one image.
 * Never upscales, never crops: layouts use `contain` for products.
 */
export async function processAsset(input: AssetInput, sourcePath: string, outDir: string, limits: AssetLimits): Promise<AssetAnalysis> {
  const v = await validateAssetFile(sourcePath, limits, input.id);
  await ensureDir(outDir);
  const sha = await sha256File(sourcePath);
  const base = sharp(sourcePath, { limitInputPixels: limits.maxImagePixels }).rotate(); // EXIF orientation
  const meta = v.meta;
  const swapped = (meta.orientation ?? 1) >= 5;
  let srcW = swapped ? meta.height! : meta.width!;
  let srcH = swapped ? meta.width! : meta.height!;
  const hasAlpha = !!meta.hasAlpha;
  const cutout = hasAlpha ? await isCutout(base) : false;
  // Cut-outs often carry wide transparent margins: trim them (keeps every product pixel) so the
  // product fills its layout box. A thin transparent border is kept for the drop shadow.
  let srcPipe = base;
  if (cutout) {
    const trimmed = await base.clone().trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true });
    const pad = Math.round(Math.max(trimmed.info.width, trimmed.info.height) * 0.02);
    const buf = await sharp(trimmed.data).extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer({ resolveWithObject: true });
    srcPipe = sharp(buf.data);
    srcW = buf.info.width;
    srcH = buf.info.height;
  }
  const scale = Math.min(1, limits.maxSide / Math.max(srcW, srcH));
  const w = Math.round(srcW * scale);
  const h = Math.round(srcH * scale);
  const ext = hasAlpha ? 'png' : 'jpg';
  // Cache key = source content + processor version (a stale normalised copy must never be reused).
  const key = sha256(`${sha}:${ASSET_PROCESSOR_VERSION}:${limits.maxSide}`).slice(0, 12);
  const out = path.join(outDir, `${input.id}-${key}.${ext}`);
  if (!(await exists(out))) {
    let pipe = srcPipe.clone().toColourspace('srgb');
    if (scale < 1) pipe = pipe.resize(w, h, { fit: 'fill', kernel: 'lanczos3' });
    if (hasAlpha) await pipe.png({ compressionLevel: 6 }).toFile(out);
    else await pipe.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toFile(out);
  }
  const thumb = path.join(outDir, `${input.id}-${key}.thumb.jpg`);
  if (!(await exists(thumb))) await base.clone().flatten({ background: '#ffffff' }).resize(256, 256, { fit: 'inside' }).jpeg({ quality: 80 }).toFile(thumb);
  const ratio = srcW / srcH;
  return {
    id: input.id,
    kind: 'image' as const,
    path: out,
    sourcePath,
    sha256: sha,
    width: w,
    height: h,
    hasAlpha,
    isCutout: cutout,
    dominantColor: await dominantColor(base),
    role: input.role,
    description: input.description,
    orientation: ratio > 1.1 ? 'landscape' : ratio < 0.9 ? 'portrait' : 'square',
    aspectRatio: Number(ratio.toFixed(3)),
    format: v.type,
    thumbPath: thumb,
    dHash: await dHash(base),
    lowResolution: Math.min(srcW, srcH) < 480,
  };
}

/** Mark near-duplicates (dHash distance <= 4) so the planner does not repeat the same picture. */
export function markDuplicates(list: AssetAnalysis[]) {
  for (let i = 0; i < list.length; i++)
    for (let j = 0; j < i; j++) {
      if (list[i]!.sha256 === list[j]!.sha256 || hamming(list[i]!.dHash, list[j]!.dHash) <= 4) {
        list[i]!.duplicateOf = list[j]!.id;
        break;
      }
    }
  return list;
}

export async function copyIfMissing(src: string, dst: string) {
  if (!(await exists(dst))) {
    await ensureDir(path.dirname(dst));
    await copyFile(src, dst);
  }
}
