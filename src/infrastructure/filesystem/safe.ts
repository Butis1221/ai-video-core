import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, statfs, writeFile, readFile, open } from 'node:fs/promises';
import path from 'node:path';
import { CoreError } from '../../core/errors.js';

/** Resolve `p` against `base` and refuse anything that escapes `base` (path traversal). */
export function resolveInside(base: string, p: string): string {
  const root = path.resolve(base);
  const full = path.resolve(root, p);
  const rel = path.relative(root, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new CoreError('validation', 'PATH_OUTSIDE_WORKSPACE', `Path "${p}" is outside the allowed folder ${root}`, { retryable: false });
  }
  return full;
}

export async function ensureDir(dir: string) {
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Write to a temp file next to the target, then rename: readers never see a half-written file. */
export async function atomicWrite(file: string, data: string | Buffer) {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

export async function writeJson(file: string, value: unknown) {
  await atomicWrite(file, JSON.stringify(value, null, 2) + '\n');
}

export async function readJson<T = unknown>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T;
}

export async function exists(p: string) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export function sha256(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex');
}

export function hashJson(value: unknown) {
  return sha256(stableStringify(value));
}

/** JSON.stringify with sorted keys so equal objects hash equally. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

export async function readHead(file: string, bytes: number): Promise<Buffer> {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export async function freeDiskGb(dir: string): Promise<number> {
  const s = await statfs(dir);
  return (s.bavail * s.bsize) / 1024 ** 3;
}

export async function dirSizeBytes(dir: string): Promise<number> {
  const { readdir } = await import('node:fs/promises');
  let total = 0;
  const walk = async (d: string) => {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) total += (await stat(p)).size;
    }
  };
  await walk(dir);
  return total;
}

/** Remove a folder only if it lives inside `base` (never touches user source files). */
export async function safeRemove(base: string, target: string) {
  const full = resolveInside(base, target);
  if (path.resolve(full) === path.resolve(base)) throw new CoreError('internal', 'REFUSE_DELETE_ROOT', 'Refusing to delete the workspace root');
  await rm(full, { recursive: true, force: true });
}
