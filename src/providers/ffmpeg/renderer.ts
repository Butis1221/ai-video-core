import path from 'node:path';
import { rename, rm, writeFile } from 'node:fs/promises';
import type { RenderOptions, RenderResult, RendererCapabilities, VideoRenderer } from '../../core/contracts/index.js';
import { validateProject, type Scene, type VideoProject, type ValidationResult } from '../../core/domain/project.js';
import { CoreError } from '../../core/errors.js';
import { run } from '../../infrastructure/process/run.js';
import { ensureDir, exists, hashJson } from '../../infrastructure/filesystem/safe.js';
import { renderBackground, renderLayers, type Layer } from './layers.js';
import { layerAnimation, XFADE, type Easing } from './motion.js';
import { mixProjectAudio } from './audio.js';
import { toAss } from '../../engines/captions/captions.js';

export const FFMPEG_RENDERER_VERSION = 'ffmpeg-renderer-5';

/** Escape a path for use as a filter option value inside single quotes. */
export function filterPath(p: string) {
  return `'${p.replace(/\\/g, '/').replace(/'/g, "'\\''").replace(/:/g, '\\:')}'`;
}

let videotoolboxOk: boolean | undefined;
export async function resolveEncoder(pref: RenderOptions['encoder']): Promise<'libx264' | 'h264_videotoolbox'> {
  if (pref === 'libx264') return 'libx264';
  if (process.platform !== 'darwin') return 'libx264';
  if (videotoolboxOk === undefined) {
    try {
      await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24:duration=0.5', '-c:v', 'h264_videotoolbox', '-b:v', '1M', '-f', 'null', '-'], { timeoutMs: 30_000 });
      videotoolboxOk = true;
    } catch {
      videotoolboxOk = false;
    }
  }
  if (pref === 'h264_videotoolbox' && !videotoolboxOk) throw new CoreError('render', 'ENCODER_UNAVAILABLE', 'h264_videotoolbox requested but its smoke test failed');
  return videotoolboxOk ? 'h264_videotoolbox' : 'libx264';
}

function encoderArgs(encoder: string, opts: { crf: number; preset: string; width: number; height: number; fps: number }) {
  if (encoder === 'h264_videotoolbox') {
    const bitrate = Math.round(opts.width * opts.height * opts.fps * 0.14);
    return ['-c:v', 'h264_videotoolbox', '-b:v', String(bitrate), '-maxrate', String(Math.round(bitrate * 1.5)), '-bufsize', String(bitrate * 2), '-profile:v', 'high', '-allow_sw', '1'];
  }
  return ['-c:v', 'libx264', '-preset', opts.preset, '-crf', String(opts.crf), '-profile:v', 'high'];
}

/**
 * Lightweight renderer: Sharp/Pango rasterise every element once (cached PNG layers), FFmpeg
 * animates them (overlay/scale/fade expressions), joins scenes with xfade, burns captions with
 * libass and muxes the mixed audio. No browser, low memory, one scene clip in flight at a time.
 */
export class FfmpegRenderer implements VideoRenderer {
  async capabilities(): Promise<RendererCapabilities> {
    return {
      id: 'ffmpeg',
      version: FFMPEG_RENDERER_VERSION,
      enterMotions: ['none', 'fade', 'slide_up', 'slide_left', 'scale_in', 'pop', 'text_reveal', 'stagger'],
      imageMotions: ['none', 'slow_zoom_in', 'slow_zoom_out', 'pan_left', 'pan_right', 'float'],
      transitions: ['cut', 'fade', 'slide_left', 'slide_up', 'wipe_left', 'zoom'],
      captions: true,
      audio: true,
      approximations: { text_reveal: 'block rise + fade (no per-line mask)', stagger: 'same as slide_up; stagger comes from element delays' },
      maxCanvas: { width: 3840, height: 3840 },
      needsBrowser: false,
    };
  }

  async validate(project: VideoProject): Promise<ValidationResult> {
    const v = validateProject(project);
    const caps = await this.capabilities();
    for (const s of project.scenes) {
      if (s.transitionOut && !caps.transitions.includes(s.transitionOut.type)) v.issues.push({ level: 'error', path: s.id, message: `transition ${s.transitionOut.type} unsupported` });
      for (const e of s.elements) {
        if (!caps.enterMotions.includes(e.enter.preset)) v.issues.push({ level: 'error', path: `${s.id}.${e.id}`, message: `enter ${e.enter.preset} unsupported` });
        if (e.type === 'image' && !caps.imageMotions.includes(e.motion.preset)) v.issues.push({ level: 'error', path: `${s.id}.${e.id}`, message: `motion ${e.motion.preset} unsupported` });
      }
    }
    return { ok: !v.issues.some((i) => i.level === 'error'), issues: v.issues };
  }

  private easing(project: VideoProject): Easing {
    return project.style.motion.easing;
  }

  /** Build the filtergraph for one scene clip. */
  private sceneGraph(project: VideoProject, scene: Scene, layers: Layer[]) {
    const fps = project.canvas.fps;
    const secs = scene.durationFrames / fps;
    const parts: string[] = [`[0:v]format=rgba,setsar=1[base0]`];
    let cur = 'base0';
    layers.forEach((L, i) => {
      const idx = i + 1;
      const el = L.element;
      const spareW = el.type === 'image' && el.fit === 'cover' ? (L.w - 2 * L.pad - el.box.w) / 2 : undefined;
      const anim = layerAnimation(el.enter, el.type === 'image' || el.type === 'video' ? el.motion : undefined, {
        fps,
        sceneSeconds: secs,
        canvas: project.canvas,
        easing: this.easing(project),
        layerW: L.w,
        spareW,
        textSize: el.type === 'text' ? el.font.sizePx : undefined,
      });
      const chain: string[] = [`[${idx}:v]format=rgba`];
      if (L.video && el.type === 'video') {
        // Real footage: constant fps, fit into the box (cover / blurred fill / contain), punch-in zoom.
        const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
        const bw = even(L.w);
        const bh = even(L.h);
        const { srcW, srcH } = L.video;
        const head = `[${idx}:v]setpts=PTS-STARTPTS,fps=${fps},tpad=stop_mode=clone:stop_duration=1,trim=duration=${secs.toFixed(4)},setsar=1`;
        if (el.fit === 'blurfill') {
          const sC = Math.max(bw / srcW, bh / srcH);
          const sF = Math.min(bw / srcW, bh / srcH) * el.zoom;
          const fw = even(Math.min(bw, srcW * sF));
          const fh = even(Math.min(bh, srcH * sF));
          parts.push(`${head},split=2[vbg${idx}][vfg${idx}]`);
          parts.push(`[vbg${idx}]scale=${even(srcW * sC / 4)}:${even(srcH * sC / 4)},crop=${even(bw / 4)}:${even(bh / 4)},boxblur=10:2,eq=brightness=-0.06:saturation=0.9,scale=${bw}:${bh}[vbgb${idx}]`);
          parts.push(`[vfg${idx}]scale=${fw}:${fh}:flags=lanczos[vfgs${idx}]`);
          parts.push(`[vbgb${idx}][vfgs${idx}]overlay=x=${(bw - fw) / 2}:y=${(bh - fh) / 2},format=rgba[vsrc${idx}]`);
        } else {
          const s = (el.fit === 'cover' ? Math.max(bw / srcW, bh / srcH) : Math.min(bw / srcW, bh / srcH)) * el.zoom;
          const sw = even(srcW * s);
          const sh = even(srcH * s);
          const cw = Math.min(bw, sw);
          const ch = Math.min(bh, sh);
          const cx = Math.round((sw - cw) * el.focusX);
          const cy = Math.round((sh - ch) * el.focusY);
          parts.push(`${head},scale=${sw}:${sh}:flags=lanczos,crop=${cw}:${ch}:${cx}:${cy},format=rgba[vsrc${idx}]`);
        }
        chain[0] = `[vsrc${idx}]format=rgba`;
      }
      if (anim.fade) chain.push(`fade=t=in:st=${anim.fade.start.toFixed(3)}:d=${anim.fade.duration.toFixed(3)}:alpha=1`);
      if (anim.scale) chain.push(`scale=w='max(2,trunc(${L.w}*${anim.scale}/2)*2)':h='max(2,trunc(${L.h}*${anim.scale}/2)*2)':eval=frame:flags=bicubic`);
      parts.push(`${chain.join(',')}[l${idx}]`);
      const cx = L.x + L.w / 2;
      const cy = L.y + L.h / 2;
      const x = anim.scale ? `${cx.toFixed(1)}-overlay_w/2` : `${L.x}`;
      const y = anim.scale ? `${cy.toFixed(1)}-overlay_h/2` : `${L.y}`;
      const xe = anim.dx ? `${x}+${anim.dx}` : x;
      const ye = anim.dy ? `${y}+${anim.dy}` : y;
      const dyn = !!(anim.scale || anim.dx || anim.dy);
      const next = `base${idx}`;
      parts.push(`[${cur}][l${idx}]overlay=x='${xe}':y='${ye}':eval=${dyn ? 'frame' : 'init'}:format=auto[${next}]`);
      cur = next;
    });
    parts.push(`[${cur}]format=yuv420p[vout]`);
    return parts.join(';');
  }

  private async renderScene(project: VideoProject, scene: Scene, opts: RenderOptions, assets: Map<string, VideoProject['assets'][number]>) {
    const fps = project.canvas.fps;
    const layerDir = await ensureDir(path.join(opts.workDir, 'layers'));
    const clipDir = await ensureDir(path.join(opts.workDir, 'scenes'));
    const sceneKey = hashJson({ v: FFMPEG_RENDERER_VERSION, scene: { ...scene, startFrame: 0 }, canvas: project.canvas, style: project.style, assets: scene.elements.filter((e) => e.type === 'image' || e.type === 'video').map((e) => { const a = assets.get((e as { assetId: string }).assetId); return a ? [a.sha256, a.path, a.width, a.height] : undefined; }), bgAsset: scene.background.assetId ? assets.get(scene.background.assetId)?.sha256 : undefined }).slice(0, 20);
    const clip = path.join(clipDir, `${scene.id}-${sceneKey}.mp4`);
    if (await exists(clip)) return { clip, reused: true, peakRssMb: 0 };

    const bgFile = path.join(layerDir, `bg-${hashJson({ bg: scene.background, c: project.canvas, a: scene.background.assetId ? assets.get(scene.background.assetId)?.sha256 : '' }).slice(0, 16)}.png`);
    await renderBackground(scene.background, project.canvas, assets, bgFile);
    const layers = await renderLayers(scene.elements, { canvas: project.canvas, assets, fontsDir: opts.fontsDir, dir: layerDir });
    const secs = (scene.durationFrames / fps).toFixed(4);
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-framerate', String(fps), '-t', secs, '-i', bgFile];
    for (const L of layers) {
      if (L.video) args.push('-ss', L.video.inSeconds.toFixed(3), '-t', (Number(secs) + 0.5).toFixed(3), '-i', L.file);
      else args.push('-loop', '1', '-framerate', String(fps), '-t', secs, '-i', L.file);
    }
    const graph = this.sceneGraph(project, scene, layers);
    const graphFile = path.join(clipDir, `${scene.id}-${sceneKey}.filtergraph.txt`);
    await writeFile(graphFile, graph.replace(/;/g, ';\n'));
    const tmp = `${clip}.tmp.mp4`;
    args.push('-filter_complex', graph, '-map', '[vout]', '-frames:v', String(scene.durationFrames), '-r', String(fps), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', '-g', String(fps), '-an', tmp);
    const r = await run('ffmpeg', args, { signal: opts.signal, timeoutMs: opts.timeoutMs, monitor: true });
    await rename(tmp, clip);
    return { clip, reused: false, peakRssMb: r.resources?.peakRssMb ?? 0 };
  }

  async render(project: VideoProject, opts: RenderOptions): Promise<RenderResult> {
    const t0 = Date.now();
    const v = await this.validate(project);
    if (!v.ok) throw new CoreError('validation', 'PROJECT_INVALID', `Project is not renderable: ${v.issues.filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`).join('; ')}`, { retryable: false, details: v.issues });
    await ensureDir(opts.outDir);
    await ensureDir(opts.workDir);
    const fps = project.canvas.fps;
    const assets = new Map(project.assets.map((a) => [a.id, a]));
    const fallbacks: string[] = [];
    let peak = 0;
    let reused = 0;
    const clips: string[] = [];
    const n = project.scenes.length;
    for (const [i, scene] of project.scenes.entries()) {
      opts.onProgress?.((i / (n + 1)) * 0.75, `scene ${i + 1}/${n}`);
      const r = await this.renderScene(project, scene, opts, assets);
      if (r.reused) reused++;
      peak = Math.max(peak, r.peakRssMb);
      clips.push(r.clip);
      if (scene.elements.some((e) => e.enter.preset === 'text_reveal')) fallbacks.push(`${scene.id}: text_reveal drawn as rise + fade (no per-line mask)`);
    }

    // Final pass: transitions, captions, audio, encode.
    opts.onProgress?.(0.78, 'assembling');
    const args = ['-hide_banner', '-loglevel', 'error', '-y'];
    for (const c of clips) args.push('-i', c);
    const parts: string[] = [];
    clips.forEach((_, i) => parts.push(`[${i}:v]settb=AVTB,fps=${fps},format=yuv420p[s${i}]`));
    let cur = 's0';
    for (let i = 1; i < clips.length; i++) {
      const prev = project.scenes[i - 1]!;
      const t = prev.transitionOut;
      const next = `x${i}`;
      if (!t || t.type === 'cut' || t.durationFrames === 0) parts.push(`[${cur}][s${i}]concat=n=2:v=1:a=0[${next}]`);
      else parts.push(`[${cur}][s${i}]xfade=transition=${XFADE[t.type] ?? 'fade'}:duration=${(t.durationFrames / fps).toFixed(4)}:offset=${(project.scenes[i]!.startFrame / fps).toFixed(4)}[${next}]`);
      cur = next;
    }
    const capTrack = project.captionTracks[0];
    if (capTrack && capTrack.cues.length) {
      const assFile = path.join(opts.workDir, 'captions.ass');
      await writeFile(assFile, toAss(project, capTrack, opts.fontsDir));
      parts.push(`[${cur}]ass=filename=${filterPath(assFile)}:fontsdir=${filterPath(opts.fontsDir)}[cap]`);
      cur = 'cap';
    }
    parts.push(`[${cur}]format=yuv420p[vfinal]`);
    const audio = await mixProjectAudio(project, opts.workDir, { signal: opts.signal });
    if (audio) args.push('-i', audio);
    const encoder = await resolveEncoder(opts.encoder);
    const total = project.durationFrames / fps;
    const outFile = path.join(opts.outDir, 'final.mp4');
    const tmp = path.join(opts.outDir, `.final.${process.pid}.tmp.mp4`);
    args.push('-filter_complex', parts.join(';'), '-map', '[vfinal]');
    if (audio) args.push('-map', `${clips.length}:a`, '-c:a', 'aac', '-b:a', '160k', '-ar', '48000');
    args.push(...encoderArgs(encoder, { crf: opts.crf, preset: opts.x264Preset, ...project.canvas }), '-pix_fmt', 'yuv420p', '-r', String(fps), '-frames:v', String(project.durationFrames), '-t', total.toFixed(4), '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', tmp);
    let lastPct = 0;
    try {
      const r = await run('ffmpeg', args, {
        signal: opts.signal,
        timeoutMs: opts.timeoutMs,
        monitor: true,
        onStdoutLine: (l) => {
          const m = /^out_time_us=(\d+)/.exec(l);
          if (m) {
            const pct = Math.min(1, Number(m[1]) / 1e6 / total);
            if (pct - lastPct > 0.05) {
              lastPct = pct;
              opts.onProgress?.(0.78 + pct * 0.22, 'encoding');
            }
          }
        },
      });
      peak = Math.max(peak, r.resources?.peakRssMb ?? 0);
      await rename(tmp, outFile); // atomic final output
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
    opts.onProgress?.(1, 'done');
    return { outputPath: outFile, durationSeconds: total, renderMs: Date.now() - t0, encoder, peakRssMb: peak, scenesRendered: clips.length - reused, scenesReused: reused, fallbacks };
  }
}
