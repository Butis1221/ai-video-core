import type { EnterAnimation } from '../../core/domain/project.js';
import type { ImageMotion } from '../../core/domain/storyboard.js';

/**
 * FFmpeg expression builders for layer animation. `t` is the clip-local time in seconds.
 * Values are rounded to keep filtergraphs short and deterministic.
 */
const f = (n: number) => Number(n.toFixed(4)).toString();

export type Easing = 'smooth' | 'snappy' | 'gentle';

export function progress(delay: number, dur: number) {
  return dur > 0 ? `clip((t-${f(delay)})/${f(dur)},0,1)` : `gte(t,${f(delay)})`;
}

export function ease(p: string, kind: 'out' | 'outQuart' | 'back') {
  if (kind === 'back') return `(1+2.70158*pow(${p}-1,3)+1.70158*pow(${p}-1,2))`;
  if (kind === 'outQuart') return `(1-pow(1-${p},4))`;
  return `(1-pow(1-${p},3))`;
}

export interface LayerAnim {
  /** Scale factor expression (undefined = constant 1). */
  scale?: string;
  dx?: string;
  dy?: string;
  fade?: { start: number; duration: number };
}

/** Translate an entrance + continuous motion into expressions. */
export function layerAnimation(
  enter: EnterAnimation,
  motion: { preset: ImageMotion; intensity: number } | undefined,
  opts: { fps: number; sceneSeconds: number; canvas: { width: number; height: number }; easing: Easing; layerW: number; spareW?: number; textSize?: number },
): LayerAnim {
  const d = enter.delayFrames / opts.fps;
  const D = Math.max(1, enter.durationFrames) / opts.fps;
  const p = progress(d, D);
  const out = ease(p, opts.easing === 'gentle' ? 'outQuart' : 'out');
  const res: LayerAnim = {};
  const scales: string[] = [];
  const dxs: string[] = [];
  const dys: string[] = [];
  const unit = Math.min(opts.canvas.width, opts.canvas.height);
  if (enter.preset !== 'none') res.fade = { start: d, duration: Math.max(1 / opts.fps, D * (enter.preset === 'pop' ? 0.5 : 0.85)) };
  switch (enter.preset) {
    case 'slide_up':
    case 'stagger':
      dys.push(`${f(unit * 0.05)}*(1-${out})`);
      break;
    case 'text_reveal':
      dys.push(`${f((opts.textSize ?? unit * 0.05) * 0.7)}*(1-${out})`);
      break;
    case 'slide_left':
      dxs.push(`${f(unit * 0.08)}*(1-${out})`);
      break;
    case 'scale_in':
      scales.push(`(0.86+0.14*${out})`);
      break;
    case 'pop':
      scales.push(`(0.55+0.45*${ease(p, 'back')})`);
      break;
    default:
      break;
  }
  if (motion && motion.preset !== 'none' && motion.intensity > 0) {
    const T = Math.max(0.1, opts.sceneSeconds);
    const I = motion.intensity;
    const lin = `clip(t/${f(T)},0,1)`;
    switch (motion.preset) {
      case 'slow_zoom_in':
        scales.push(`(1+${f(I)}*${lin})`);
        break;
      case 'slow_zoom_out':
        scales.push(`(1+${f(I)}*(1-${lin}))`);
        break;
      case 'pan_left':
      case 'pan_right': {
        const range = opts.spareW && opts.spareW > 0 ? opts.spareW : opts.layerW * I * 0.5;
        const sign = motion.preset === 'pan_left' ? -1 : 1;
        dxs.push(`${f(sign * range)}*(${lin}-0.5)`);
        break;
      }
      case 'float':
        dys.push(`${f(unit * 0.012)}*sin(2*PI*t/3.4)`);
        break;
    }
  }
  if (scales.length) res.scale = scales.join('*');
  if (dxs.length) res.dx = dxs.join('+');
  if (dys.length) res.dy = dys.join('+');
  return res;
}

/** IR transition -> xfade transition name. */
export const XFADE: Record<string, string> = {
  fade: 'fade',
  slide_left: 'slideleft',
  slide_up: 'slideup',
  wipe_left: 'wipeleft',
  zoom: 'zoomin',
};
