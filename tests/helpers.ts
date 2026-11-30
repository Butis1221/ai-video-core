import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VideoProject } from '../src/core/domain/project.js';
import { resolveStyle, safeAreaFor } from '../src/engines/style/presets.js';
import { resolveProfile } from '../src/core/config/profiles.js';
import { silentLogger } from '../src/infrastructure/logging/logger.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FONTS = path.join(ROOT, 'assets', 'fonts');
export const FIXTURES = path.join(ROOT, 'fixtures');
export const ctx = () => ({ logger: silentLogger, profile: resolveProfile('LOW') });

/** Minimal valid 2-scene project (48 + 48 frames, 8-frame fade) used by unit tests. */
export function sampleProject(): VideoProject {
  const canvas = { width: 360, height: 640, fps: 24 };
  const enter = { preset: 'fade' as const, delayFrames: 2, durationFrames: 8 };
  return {
    schemaVersion: '1.0',
    projectId: 'sample',
    canvas,
    durationFrames: 88,
    language: 'vi-VN',
    safeArea: safeAreaFor('generic', canvas),
    style: resolveStyle('minimal', 'light', canvas),
    assets: [{ id: 'img', kind: 'image', path: path.join(FIXTURES, 'product-demo/assets/front.jpg'), sourcePath: 'front.jpg', sha256: 'x', width: 1200, height: 1200, hasAlpha: false, isCutout: false, dominantColor: '#333333' }],
    scenes: [
      {
        id: 'scene-01',
        purpose: 'hook',
        layout: 'product_hero',
        startFrame: 0,
        durationFrames: 48,
        background: { kind: 'solid', colors: ['#f6f6f3'], angleDeg: 0 },
        elements: [{ id: 'i1', type: 'image', assetId: 'img', box: { x: 40, y: 80, w: 280, h: 280 }, fit: 'contain', radius: 8, shadow: false, card: true, enter, motion: { preset: 'slow_zoom_in', intensity: 0.05 } }],
        transitionOut: { type: 'fade', durationFrames: 8 },
      },
      {
        id: 'scene-02',
        purpose: 'cta',
        layout: 'cta_end',
        startFrame: 40,
        durationFrames: 48,
        background: { kind: 'solid', colors: ['#f6f6f3'], angleDeg: 0 },
        elements: [
          { id: 't1', type: 'text', role: 'headline', content: 'Xin chào Việt Nam', box: { x: 40, y: 300, w: 280, h: 60 }, align: 'center', font: { family: 'Be Vietnam Pro', file: 'BeVietnamPro-SemiBold.ttf', weight: 600, sizePx: 26, lineHeight: 1.2, letterSpacingEm: 0, uppercase: false }, color: '#161616', strike: false, enter, factRefs: [] },
        ],
      },
    ],
    audioTracks: [],
    captionTracks: [{ id: 'c', granularity: 'phrase', source: 'script', cues: [{ startFrame: 4, endFrame: 30, text: 'Xin chào' }], style: { fontFamily: 'Be Vietnam Pro', fontFile: 'BeVietnamPro-Medium.ttf', sizePx: 20, color: '#ffffff', outlineColor: '#000000', marginBottomPx: 80, marginXPx: 20, maxLines: 2 } }],
    meta: { createdAt: new Date(0).toISOString(), generator: 'test', facts: [], warnings: [] },
  };
}
