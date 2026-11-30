import path from 'node:path';
import { createRequire } from 'node:module';
import { copyFile, rename, rm, writeFile } from 'node:fs/promises';
import type { RenderOptions, RenderResult, RendererCapabilities, VideoRenderer } from '../../core/contracts/index.js';
import { validateProject, type Element, type Scene, type VideoProject, type ValidationResult } from '../../core/domain/project.js';
import { CoreError } from '../../core/errors.js';
import { run } from '../../infrastructure/process/run.js';
import { ensureDir, exists } from '../../infrastructure/filesystem/safe.js';
import { mixProjectAudio } from '../ffmpeg/audio.js';
import { findChrome } from './chrome.js';

const require = createRequire(import.meta.url);
export const HYPERFRAMES_RENDERER_VERSION = 'hyperframes-adapter-2';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (v: number) => Number(v.toFixed(3));

function rgba(hex: string, a: number) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const alpha = h.length >= 8 ? (parseInt(h.slice(6, 8), 16) / 255) * a : a;
  return `rgba(${r},${g},${b},${n(alpha)})`;
}

const EASE = { smooth: 'cubic-bezier(.33,1,.68,1)', gentle: 'cubic-bezier(.25,1,.5,1)', snappy: 'cubic-bezier(.33,1,.68,1)', back: 'cubic-bezier(.34,1.56,.64,1)' };

/**
 * HyperFrames adapter: VideoProject IR -> HTML/CSS composition built only from controlled
 * templates (no generated JavaScript), rendered by HyperFrames in headless Chrome. Audio is the
 * same FFmpeg mix as the FFmpeg renderer and is muxed afterwards. Opt-in (renderer: hyperframes).
 */
export class HyperFramesRenderer implements VideoRenderer {
  private cli(): string | undefined {
    try {
      const pkg = require.resolve('hyperframes/package.json');
      const dir = path.dirname(pkg);
      const bin = require(pkg).bin;
      const rel = typeof bin === 'string' ? bin : bin?.hyperframes;
      return rel ? path.join(dir, rel) : undefined;
    } catch {
      return undefined;
    }
  }

  async available() {
    if (!this.cli()) return { ok: false, reason: 'hyperframes package not installed (pnpm add -O hyperframes@0.10.1)' };
    const major = Number(process.versions.node.split('.')[0]);
    const minor = Number(process.versions.node.split('.')[1]);
    if (major < 22 || (major === 22 && minor < 19)) return { ok: false, reason: `Node ${process.versions.node} < 22.19 required by HyperFrames` };
    const chrome = await findChrome();
    if (!chrome.path && process.env.AVC_HF_ALLOW_BROWSER_DOWNLOAD !== '1') return { ok: false, reason: 'no Chrome/Chromium found (set CHROME_PATH, or AVC_HF_ALLOW_BROWSER_DOWNLOAD=1 to let HyperFrames download chrome-headless-shell)' };
    return { ok: true };
  }

  async capabilities(): Promise<RendererCapabilities> {
    return {
      id: 'hyperframes',
      version: HYPERFRAMES_RENDERER_VERSION,
      enterMotions: ['none', 'fade', 'slide_up', 'slide_left', 'scale_in', 'pop', 'text_reveal', 'stagger'],
      imageMotions: ['none', 'slow_zoom_in', 'slow_zoom_out', 'pan_left', 'pan_right', 'float'],
      transitions: ['cut', 'fade', 'slide_left', 'slide_up', 'wipe_left', 'zoom'],
      captions: true,
      audio: true,
      approximations: { slide_left: 'incoming scene slides over the outgoing one (xfade moves both)', zoom: 'incoming scene scales down + fades in', text_reveal: 'block rise + fade' },
      maxCanvas: { width: 2160, height: 3840 },
      needsBrowser: true,
    };
  }

  async validate(project: VideoProject): Promise<ValidationResult> {
    const v = validateProject(project);
    if (project.scenes.some((s) => s.elements.some((e) => e.type === 'video')))
      v.issues.push({ level: 'error', path: 'scenes', message: 'video footage is not supported by the HyperFrames adapter yet (use the FFmpeg renderer)' });
    return { ok: !v.issues.some((i) => i.level === 'error'), issues: v.issues };
  }

  /** Build the HTML composition (exported for tests and for `core:preview --html`). */
  buildHtml(project: VideoProject, fontFiles: Map<string, string>, assetFiles: Map<string, string>): string {
    const { width: W, height: H, fps } = project.canvas;
    const total = project.durationFrames / fps;
    const css: string[] = [];
    const body: string[] = [];
    let k = 0;
    const kf = (frames: string) => {
      const name = `k${++k}`;
      css.push(`@keyframes ${name} { ${frames} }`);
      return name;
    };
    for (const [family, file] of fontFiles) {
      const [fam, weight] = family.split('|');
      css.push(`@font-face { font-family: '${fam}'; src: url('${file}'); font-weight: ${weight}; font-display: block; }`);
    }
    const easing = project.style.motion.easing;
    const unit = Math.min(W, H);

    // Animation times are local to the scene clip: HyperFrames seeks each clip from its own data-start.
    const enterAnim = (el: Element): string | undefined => {
      const e = el.enter;
      if (e.preset === 'none') return undefined;
      const d = n(e.delayFrames / fps);
      const D = n(Math.max(1, e.durationFrames) / fps);
      const ease = e.preset === 'pop' ? EASE.back : EASE[easing];
      let from = 'opacity:0;';
      if (e.preset === 'slide_up' || e.preset === 'stagger') from += `transform: translateY(${n(unit * 0.05)}px);`;
      if (e.preset === 'text_reveal') from += `transform: translateY(${n((el.type === 'text' ? el.font.sizePx : unit * 0.05) * 0.7)}px);`;
      if (e.preset === 'slide_left') from += `transform: translateX(${n(unit * 0.08)}px);`;
      if (e.preset === 'scale_in') from += 'transform: scale(0.86);';
      if (e.preset === 'pop') from += 'transform: scale(0.55);';
      const name = kf(`from { ${from} } to { opacity:1; transform: none; }`);
      return `${name} ${D}s ${ease} ${d}s both`;
    };

    const motionAnim = (el: Element, scene: Scene): string | undefined => {
      if (el.type !== 'image' || el.motion.preset === 'none' || el.motion.intensity <= 0) return undefined;
      const T = n(scene.durationFrames / fps);
      const start = 0;
      const I = el.motion.intensity;
      switch (el.motion.preset) {
        case 'slow_zoom_in':
          return `${kf(`from { transform: scale(1); } to { transform: scale(${n(1 + I)}); }`)} ${T}s linear ${start}s both`;
        case 'slow_zoom_out':
          return `${kf(`from { transform: scale(${n(1 + I)}); } to { transform: scale(1); }`)} ${T}s linear ${start}s both`;
        case 'pan_left':
        case 'pan_right': {
          const range = el.fit === 'cover' ? (el.box.w * I * 1.2) / 2 : el.box.w * I * 0.5;
          const s = el.motion.preset === 'pan_left' ? 1 : -1;
          return `${kf(`from { transform: translateX(${n((s * range) / 2)}px); } to { transform: translateX(${n((-s * range) / 2)}px); }`)} ${T}s linear ${start}s both`;
        }
        case 'float':
          return `${kf(`0%,100% { transform: translateY(0); } 50% { transform: translateY(${n(unit * 0.012)}px); }`)} 3.4s ease-in-out ${start}s infinite`;
      }
      return undefined;
    };

    const elementHtml = (el: Element, scene: Scene) => {
      const b = el.box;
      const enter = enterAnim(el);
      const motion = motionAnim(el, scene);
      const pos = `position:absolute; left:${n(b.x)}px; top:${n(b.y)}px; width:${n(b.w)}px; height:${n(b.h)}px;`;
      let inner = '';
      if (el.type === 'image') {
        const spare = el.fit === 'cover' && el.motion.preset !== 'none' ? 1 + el.motion.intensity * 1.2 : 1;
        const iw = b.w * spare;
        const ih = b.h * spare;
        const shadowPad = Math.round(unit * 0.05);
        const shadow = el.shadow ? (el.card ? `box-shadow: 0 ${n(shadowPad * 0.35)}px ${n(shadowPad * 0.9)}px rgba(0,0,0,.38);` : `filter: drop-shadow(0 ${n(shadowPad * 0.3)}px ${n(shadowPad * 0.4)}px rgba(0,0,0,.45));`) : '';
        inner = `<img src="${esc(assetFiles.get(el.assetId) ?? '')}" style="position:absolute; left:${n((b.w - iw) / 2)}px; top:${n((b.h - ih) / 2)}px; width:${n(iw)}px; height:${n(ih)}px; object-fit:${el.fit === 'cover' ? 'cover' : 'fill'}; border-radius:${el.radius}px; ${shadow}" />`;
      } else if (el.type === 'text') {
        const f = el.font;
        const plate = el.plate ? `background:${el.plate.color}; border-radius:${Math.min(el.plate.radius, b.h / 2)}px; padding:${el.plate.paddingY}px ${el.plate.paddingX}px; box-sizing:border-box;` : '';
        const fam = `'${f.family}'`;
        inner = `<div style="width:100%; height:100%; ${plate} font-family:${fam}; font-weight:${f.weight}; font-size:${f.sizePx}px; line-height:${n(f.sizePx * f.lineHeight)}px; letter-spacing:${n(f.letterSpacingEm)}em; color:${el.color}; text-align:${el.align}; ${f.uppercase ? 'text-transform:uppercase;' : ''} ${el.strike ? 'text-decoration: line-through;' : ''} font-variant-numeric: lining-nums; overflow-wrap:anywhere; white-space:normal;">${esc(el.content)}</div>`;
      } else if (el.type === 'video') {
        inner = ''; // video elements are rejected in validate(): FFmpeg renders footage
      } else {
        const bg =
          el.kind === 'scrim'
            ? `background: linear-gradient(to bottom, ${rgba(el.color, 0)} 0%, ${rgba(el.color, el.opacity * 0.6)} 55%, ${rgba(el.color, el.opacity)} 100%);`
            : `background:${rgba(el.color, el.opacity)}; border-radius:${el.kind === 'circle' || el.kind === 'blob' ? '50%' : `${Math.min(el.radius, b.h / 2, b.w / 2)}px`};`;
        inner = `<div style="width:100%; height:100%; ${bg} ${el.blur ? `filter: blur(${el.blur}px);` : ''}"></div>`;
      }
      // Wrapper = entrance; inner wrapper = continuous motion (separate transforms compose).
      const motionWrap = motion ? `<div style="position:absolute; inset:0; animation:${motion}; transform-origin:50% 50%;">${inner}</div>` : inner;
      return `<div style="${pos} ${enter ? `animation:${enter};` : ''} transform-origin:50% 50%;">${motionWrap}</div>`;
    };

    const bgCss = (s: Scene) => {
      const bg = s.background;
      const [c0, c1 = c0] = bg.colors as [string, string?];
      if (bg.kind === 'solid') return `background:${c0};`;
      if (bg.kind === 'spotlight') return `background: radial-gradient(75% 75% at 50% 38%, ${c0} 0%, ${c1} 55%, ${c1} 100%);`;
      if (bg.kind === 'gradient' || bg.kind === 'pattern') {
        const step = Math.round(unit * 0.045);
        const r = Math.max(1.5, step * 0.08);
        const pat = bg.kind === 'pattern' ? `radial-gradient(circle at ${step / 2}px ${step / 2}px, rgba(255,255,255,.22) ${n(r)}px, transparent ${n(r + 0.8)}px) 0 0 / ${step}px ${step}px, ` : '';
        return `background: ${pat}linear-gradient(${bg.angleDeg}deg, ${c0}, ${c1});`;
      }
      return `background:${c0};`;
    };

    project.scenes.forEach((s, i) => {
      const start = n(s.startFrame / fps);
      const dur = n(s.durationFrames / fps);
      const prev = project.scenes[i - 1];
      let tAnim = '';
      if (prev?.transitionOut && prev.transitionOut.durationFrames > 0) {
        const T = n(prev.transitionOut.durationFrames / fps);
        const map: Record<string, string> = {
          fade: 'from { opacity:0; } to { opacity:1; }',
          slide_left: 'from { transform: translateX(100%); } to { transform: none; }',
          slide_up: 'from { transform: translateY(100%); } to { transform: none; }',
          wipe_left: 'from { clip-path: inset(0 0 0 100%); } to { clip-path: inset(0 0 0 0); }',
          zoom: 'from { opacity:0; transform: scale(1.15); } to { opacity:1; transform: none; }',
        };
        tAnim = `animation: ${kf(map[prev.transitionOut.type] ?? map.fade!)} ${T}s ${EASE.smooth} 0s both;`;
      }
      let bgImg = '';
      if (s.background.kind === 'blurred_image' && s.background.assetId) {
        bgImg = `<img src="${esc(assetFiles.get(s.background.assetId) ?? '')}" style="position:absolute; inset:-5%; width:110%; height:110%; object-fit:cover; filter: blur(${Math.round(unit * 0.05)}px) brightness(.75) saturate(.9);" /><div style="position:absolute; inset:0; background:${rgba(s.background.colors[0]!, 0.35)};"></div>`;
      }
      body.push(
        `<div id="${s.id}" class="clip" data-start="${start}" data-duration="${dur}" data-track-index="${i}" style="position:absolute; inset:0; overflow:hidden; ${bgCss(s)} ${tAnim}">${bgImg}${s.elements.map((e) => elementHtml(e, s)).join('')}</div>`,
      );
    });

    const track = project.captionTracks[0];
    if (track) {
      const st = track.style;
      const plate = st.plateColor ? `background:${rgba(st.plateColor, 1)}; padding:${n(st.sizePx * 0.22)}px ${n(st.sizePx * 0.45)}px; border-radius:${n(st.sizePx * 0.3)}px;` : '';
      const o = Math.max(1, Math.round(st.sizePx * 0.07));
      const outline = st.plateColor ? '' : `text-shadow: ${[-o, 0, o].flatMap((x) => [-o, 0, o].map((y) => `${x}px ${y}px 0 ${st.outlineColor}`)).join(', ')}, 0 ${o * 2}px ${o * 3}px rgba(0,0,0,.5);`;
      const fam = st.fontFamily;
      const weight = /ExtraBold/.test(st.fontFile) ? 800 : /SemiBold/.test(st.fontFile) ? 600 : /Medium/.test(st.fontFile) ? 500 : /Bold/.test(st.fontFile) ? 700 : 400;
      track.cues.forEach((c, i) => {
        body.push(
          `<div class="clip" data-start="${n(c.startFrame / fps)}" data-duration="${n((c.endFrame - c.startFrame) / fps)}" data-track-index="${100 + (i % 2)}" style="position:absolute; left:${st.marginXPx}px; right:${st.marginXPx}px; bottom:${st.marginBottomPx}px; text-align:center;"><span style="display:inline-block; ${plate} font-family:'${fam}'; font-weight:${weight}; font-size:${st.sizePx}px; line-height:${n(st.sizePx * 1.25)}px; color:${st.color}; ${outline}">${esc(c.text)}</span></div>`,
        );
      });
    }

    return `<!doctype html>
<html lang="${esc(project.language.slice(0, 2))}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${W}, height=${H}" />
<style>
* { margin:0; padding:0; box-sizing:border-box; }
html, body { width:${W}px; height:${H}px; overflow:hidden; background:${project.style.colors.background}; }
#root { position:relative; width:${W}px; height:${H}px; overflow:hidden; }
${css.join('\n')}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${n(total)}" data-width="${W}" data-height="${H}" data-fps="${fps}">
${body.join('\n')}
</div>
</body>
</html>
`;
  }

  async prepare(project: VideoProject, opts: Pick<RenderOptions, 'workDir' | 'fontsDir'>) {
    const dir = await ensureDir(path.join(opts.workDir, 'hf-project'));
    await ensureDir(path.join(dir, 'assets'));
    const fontFiles = new Map<string, string>();
    const addFont = async (family: string, weight: number, file: string) => {
      const dst = path.join(dir, 'assets', file);
      if (!(await exists(dst))) await copyFile(path.join(opts.fontsDir, file), dst);
      fontFiles.set(`${family}|${weight}`, `assets/${file}`);
    };
    for (const s of project.scenes) for (const e of s.elements) if (e.type === 'text') await addFont(e.font.family, e.font.weight, e.font.file);
    for (const t of project.captionTracks) {
      const w = /ExtraBold/.test(t.style.fontFile) ? 800 : /SemiBold/.test(t.style.fontFile) ? 600 : /Medium/.test(t.style.fontFile) ? 500 : /Bold/.test(t.style.fontFile) ? 700 : 400;
      await addFont(t.style.fontFamily, w, t.style.fontFile);
    }
    const assetFiles = new Map<string, string>();
    for (const a of project.assets) {
      const name = `${a.id}-${a.sha256.slice(0, 10)}${path.extname(a.path)}`;
      const dst = path.join(dir, 'assets', name);
      if (!(await exists(dst))) await copyFile(a.path, dst);
      assetFiles.set(a.id, `assets/${name}`);
    }
    await writeFile(path.join(dir, 'index.html'), this.buildHtml(project, fontFiles, assetFiles));
    await writeFile(path.join(dir, 'hyperframes.json'), JSON.stringify({ paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' }, media: { autoProxy: false } }, null, 2));
    await writeFile(path.join(dir, 'meta.json'), JSON.stringify({ id: project.projectId, name: project.projectId }));
    return dir;
  }

  async render(project: VideoProject, opts: RenderOptions): Promise<RenderResult> {
    const t0 = Date.now();
    const a = await this.available();
    if (!a.ok) throw new CoreError('render', 'HYPERFRAMES_UNAVAILABLE', a.reason ?? 'unavailable', { retryable: false });
    const v = await this.validate(project);
    if (!v.ok) throw new CoreError('validation', 'PROJECT_INVALID', v.issues.map((i) => i.message).join('; '), { retryable: false });
    await ensureDir(opts.outDir);
    const dir = await this.prepare(project, opts);
    const silent = path.join(opts.workDir, 'hf-silent.mp4');
    const chrome = await findChrome();
    const env = { ...process.env, ...(chrome.path ? { CHROME_PATH: chrome.path, PUPPETEER_EXECUTABLE_PATH: chrome.path } : {}), HYPERFRAMES_SKIP_SKILLS: '1', HYPERFRAMES_NO_TELEMETRY: '1', DO_NOT_TRACK: '1' };
    const fps = project.canvas.fps;
    const r = await run(process.execPath, [this.cli()!, 'render', dir, '-o', silent, '--fps', String(fps), '--workers', '1', '--crf', String(Math.max(14, opts.crf - 2)), '--no-wait', '--quiet'], {
      env,
      signal: opts.signal,
      timeoutMs: opts.timeoutMs,
      monitor: true,
      onStdoutLine: (l) => {
        const m = /^@hf-progress (\{.*\})/.exec(l);
        if (m) opts.onProgress?.(Math.min(0.9, (JSON.parse(m[1]!).pct ?? 0) / 100), 'hyperframes');
      },
      onStderrLine: (l) => {
        const m = /^@hf-progress (\{.*\})/.exec(l);
        if (m) opts.onProgress?.(Math.min(0.9, (JSON.parse(m[1]!).pct ?? 0) / 100), 'hyperframes');
      },
    });
    const audio = await mixProjectAudio(project, opts.workDir, { signal: opts.signal });
    const out = path.join(opts.outDir, 'final.mp4');
    const tmp = path.join(opts.outDir, `.final.${process.pid}.tmp.mp4`);
    const total = (project.durationFrames / fps).toFixed(4);
    try {
      const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', silent];
      if (audio) args.push('-i', audio, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000');
      args.push('-c:v', 'copy', '-t', total, '-movflags', '+faststart', tmp);
      await run('ffmpeg', args, { signal: opts.signal, timeoutMs: 120_000 });
      await rename(tmp, out);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
    opts.onProgress?.(1, 'done');
    const caps = await this.capabilities();
    const used = new Set(project.scenes.map((s) => s.transitionOut?.type).filter(Boolean) as string[]);
    const fallbacks = Object.entries(caps.approximations).filter(([k]) => used.has(k) || project.scenes.some((s) => s.elements.some((e) => e.enter.preset === k))).map(([k, v]) => `${k}: ${v}`);
    return { outputPath: out, durationSeconds: project.durationFrames / fps, renderMs: Date.now() - t0, encoder: 'hyperframes(libx264)', peakRssMb: r.resources?.peakRssMb, scenesRendered: project.scenes.length, scenesReused: 0, fallbacks };
  }
}
