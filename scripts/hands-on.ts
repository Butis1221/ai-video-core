// Build an editable project from source windows inspected by an editor.
import path from 'node:path';
import { z } from 'zod';
import { buildFacts } from '../src/core/domain/facts.js';
import { VideoProject, type Scene, type TextElement, type AudioTrack } from '../src/core/domain/project.js';
import { resolveStyle } from '../src/engines/style/presets.js';
import { sha256File, readJson, writeJson, ensureDir } from '../src/infrastructure/filesystem/safe.js';
import { createLogger } from '../src/infrastructure/logging/logger.js';
import { resolveProfile } from '../src/core/config/profiles.js';
import { ffprobe } from '../src/providers/ffmpeg/probe.js';
import { defaultModelsDir } from '../src/providers/sherpa/voices.js';
import { SherpaPiperVoice } from '../src/providers/sherpa/tts.js';

const [manifestPath, sourcePath, outputDir] = process.argv.slice(2);
if (!manifestPath || !sourcePath || !outputDir) throw new Error('Usage: hands-on <manifest.json> <source-video> <project-dir>');
const manifest = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  information: z.object({ name: z.string().min(1), credit: z.string().min(1), points: z.array(z.string().min(1)) }),
  shots: z.array(z.object({ start: z.number().nonnegative(), end: z.number().positive(), point: z.number().int().nonnegative(), focusX: z.number().min(0).max(1).default(0.05) })).min(1),
}).parse(await readJson(manifestPath));
const source = path.resolve(sourcePath);
if (await sha256File(source) !== manifest.sha256) throw new Error('Source differs from the clip reviewed for this edit.');
const probe = await ffprobe(source);
if (!probe.video) throw new Error('Missing video stream.');
const canvas = { width: 720, height: 1280, fps: 24 };
const style = resolveStyle('minimal', 'light', canvas);
const enter = { preset: 'none' as const, delayFrames: 0, durationFrames: 0 };
const info = manifest.information;
const facts = buildFacts(info);
const dir = await ensureDir(path.resolve(outputDir));
const voice = new SherpaPiperVoice('vi-vais1000', defaultModelsDir());
const ctx = { logger: createLogger(), profile: resolveProfile('LOW') };
const scenes: Scene[] = [];
const audioTracks: AudioTrack[] = [];
let startFrame = 0;
function label(id: string, content: string, y: number, sizePx: number, color: string, ref: string): TextElement {
  return { id, type: 'text', role: 'label', content, box: { x: 44, y, w: 640, h: 95 }, color,
    font: { ...style.fonts.strong, sizePx, lineHeight: 1.1, letterSpacingEm: 0, uppercase: false },
    enter, align: 'left', strike: false, factRefs: [ref] };
}
for (const [index, shot] of manifest.shots.entries()) {
  const action = info.points[shot.point];
  const durationFrames = Math.floor((shot.end - shot.start) * canvas.fps);
  if (!action || durationFrames <= 0 || shot.end > probe.durationSeconds) throw new Error('Invalid reviewed window or action.');
  const id = 'action-' + (index + 1);
  const spoken = await voice.synthesize({ id, text: action, spokenText: action + '.', language: 'vi-VN', speed: 1 }, path.join(dir, 'voice'), ctx);
  const voiceFrames = Math.ceil(spoken.durationSeconds * canvas.fps);
  if (voiceFrames + 3 > durationFrames) throw new Error('Narration exceeds reviewed window: ' + id);
  audioTracks.push({ id, kind: 'narration', path: spoken.path, sourceInSeconds: 0, fadeMs: 0, startFrame: startFrame + 3, durationFrames: voiceFrames, volume: 1, duck: false });
  scenes.push({ id, purpose: 'story', layout: 'story', startFrame, durationFrames, background: { kind: 'solid', angleDeg: 0, colors: ['#132b2b'] },
    elements: [
      label('name', info.name, 137, 56, '#fff5da', 'name'),
      { id: 'action', type: 'video', assetId: 'source', inSeconds: shot.start, box: { x: 0, y: 254, w: 720, h: 665 }, fit: 'cover',
        zoom: 1, focusX: shot.focusX, focusY: 0.5, radius: 0, enter, motion: { preset: 'none', intensity: 0 } },
      label('caption', action, 961, 40, '#ffffff', 'point:' + shot.point),
      label('credit', info.credit, 1070, 21, '#c5d8d4', 'custom:credit'),
    ] });
  startFrame += durationFrames;
}
await voice.dispose();
const project = VideoProject.parse({ schemaVersion: '1.0', projectId: 'hands-on', canvas, durationFrames: startFrame, language: 'vi-VN',
  safeArea: { left: 36, right: 36, top: 90, bottom: 95 }, style,
  assets: [{ id: 'source', kind: 'video', path: source, sourcePath: source, sha256: manifest.sha256, width: probe.video.width, height: probe.video.height,
    durationSeconds: probe.durationSeconds, hasAlpha: false, isCutout: false, dominantColor: '#132b2b' }],
  scenes, audioTracks, captionTracks: [], meta: { createdAt: new Date().toISOString(), generator: 'Reviewed hands-on edit', facts, warnings: [] } });
await writeJson(path.join(dir, 'project.json'), project);
