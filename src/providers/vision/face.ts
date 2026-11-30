import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { exists } from '../../infrastructure/filesystem/safe.js';
import { defaultModelsDir } from '../sherpa/voices.js';

/**
 * Face detection with YuNet (OpenCV Zoo, MIT, 232 KB) on ONNX Runtime Web (WASM, CPU).
 * Optional: when onnxruntime-web or the model is missing, callers report "not verified".
 */
export const YUNET = {
  file: 'face/face_detection_yunet_2023mar.onnx',
  url: 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx',
  size: 640,
};

export interface Face {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
  /** right eye, left eye, nose tip, right mouth corner, left mouth corner (image pixels). */
  landmarks: [number, number][];
}

type Ort = typeof import('onnxruntime-web');
type Session = import('onnxruntime-web').InferenceSession;

export class FaceDetector {
  private constructor(
    private readonly ort: Ort,
    private readonly session: Session,
  ) {}

  static async available(modelsDir = defaultModelsDir()) {
    if (!(await exists(path.join(modelsDir, YUNET.file)))) return { ok: false, reason: `face model not installed (pnpm core:models install face)` };
    try {
      await import('onnxruntime-web');
      return { ok: true };
    } catch {
      return { ok: false, reason: 'onnxruntime-web not installed (optional dependency)' };
    }
  }

  static async create(modelsDir = defaultModelsDir()): Promise<FaceDetector> {
    const ort = await import('onnxruntime-web');
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = 'error';
    const session = await ort.InferenceSession.create(await readFile(path.join(modelsDir, YUNET.file)));
    return new FaceDetector(ort, session);
  }

  /** Detect faces in an RGB24 frame (any size; letterboxed to 640x640). */
  async detect(rgb: Uint8Array, width: number, height: number, minScore = 0.6): Promise<Face[]> {
    const S = YUNET.size;
    const scale = S / Math.max(width, height);
    const nw = Math.round(width * scale);
    const nh = Math.round(height * scale);
    const input = new Float32Array(3 * S * S);
    // Nearest-neighbour resize into the top-left corner; BGR order, 0..255 (as OpenCV feeds it).
    for (let y = 0; y < nh; y++) {
      const sy = Math.min(height - 1, Math.floor(y / scale));
      for (let x = 0; x < nw; x++) {
        const sx = Math.min(width - 1, Math.floor(x / scale));
        const si = (sy * width + sx) * 3;
        const di = y * S + x;
        input[di] = rgb[si + 2]!;
        input[S * S + di] = rgb[si + 1]!;
        input[2 * S * S + di] = rgb[si]!;
      }
    }
    const out = await this.session.run({ input: new this.ort.Tensor('float32', input, [1, 3, S, S]) });
    const faces: Face[] = [];
    for (const stride of [8, 16, 32]) {
      const cols = S / stride;
      const cls = out[`cls_${stride}`]!.data as Float32Array;
      const obj = out[`obj_${stride}`]!.data as Float32Array;
      const bbox = out[`bbox_${stride}`]!.data as Float32Array;
      const kps = out[`kps_${stride}`]!.data as Float32Array;
      for (let i = 0; i < cls.length; i++) {
        const score = Math.sqrt(Math.min(1, Math.max(0, cls[i]!)) * Math.min(1, Math.max(0, obj[i]!)));
        if (score < minScore) continue;
        const r = Math.floor(i / cols);
        const c = i % cols;
        const cx = (c + bbox[i * 4]!) * stride;
        const cy = (r + bbox[i * 4 + 1]!) * stride;
        const w = Math.exp(bbox[i * 4 + 2]!) * stride;
        const h = Math.exp(bbox[i * 4 + 3]!) * stride;
        const lm: [number, number][] = [];
        for (let k = 0; k < 5; k++) lm.push([((kps[i * 10 + 2 * k]! + c) * stride) / scale, ((kps[i * 10 + 2 * k + 1]! + r) * stride) / scale]);
        faces.push({ x: (cx - w / 2) / scale, y: (cy - h / 2) / scale, w: w / scale, h: h / scale, score, landmarks: lm });
      }
    }
    return nms(faces, 0.3);
  }
}

function iou(a: Face, b: Face) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter);
}

function nms(faces: Face[], thr: number) {
  const sorted = [...faces].sort((a, b) => b.score - a.score);
  const keep: Face[] = [];
  for (const f of sorted) if (keep.every((k) => iou(k, f) < thr)) keep.push(f);
  return keep;
}

export async function faceModelInstalled(modelsDir = defaultModelsDir()) {
  return exists(path.join(modelsDir, YUNET.file));
}

export async function installFaceModel(modelsDir = defaultModelsDir(), minFreeGb = 10, log: (s: string) => void = () => {}) {
  if (await faceModelInstalled(modelsDir)) return;
  const { mkdir, writeFile, rename } = await import('node:fs/promises');
  const { freeDiskGb } = await import('../../infrastructure/filesystem/safe.js');
  const target = path.join(modelsDir, YUNET.file);
  await mkdir(path.dirname(target), { recursive: true });
  const free = await freeDiskGb(modelsDir);
  if (free < minFreeGb) throw new Error(`Only ${free.toFixed(1)} GB free; refusing to download`);
  log('Downloading YuNet face detector (232 KB, MIT, OpenCV Zoo)');
  const res = await fetch(YUNET.url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 200_000) throw new Error('face model download too small');
  await writeFile(`${target}.part`, buf);
  await rename(`${target}.part`, target);
  log(`Installed ${target}`);
}
