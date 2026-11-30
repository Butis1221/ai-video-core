import type { Pacing, Storyboard } from '../../core/domain/storyboard.js';

export interface TimelineScene {
  id: string;
  startFrame: number;
  durationFrames: number;
  transitionOutFrames: number;
  narration?: { path: string; startFrame: number; durationFrames: number; text: string };
}

export interface Timeline {
  fps: number;
  totalFrames: number;
  scenes: TimelineScene[];
  warnings: string[];
}

export interface NarrationClip {
  sceneId: string;
  path: string;
  durationSeconds: number;
  text: string;
}

/**
 * Audio-first timeline. Each scene is long enough for its narration (never cut mid-sentence):
 *   scene = max(target, leadIn + voice + tail + transitionOut)
 * Extra time up to the requested total is spread as visual hold; if narration needs more than
 * the requested duration the video gets longer and a warning says so.
 */
export function alignTimeline(storyboard: Storyboard, narration: NarrationClip[], opts: { fps: number; targetSeconds: number; pacing: Pacing; maxSeconds: number }): Timeline {
  const { fps } = opts;
  const F = (s: number) => Math.max(0, Math.round(s * fps));
  const warnings: string[] = [];
  const tail = opts.pacing === 'fast' ? 0.25 : opts.pacing === 'slow' ? 0.55 : 0.4;
  const byScene = new Map(narration.map((n) => [n.sceneId, n]));
  const scenes = storyboard.scenes;
  const last = scenes.length - 1;

  const transOut = scenes.map((s, i) => (i === last || s.transition.type === 'cut' ? 0 : F(s.transition.seconds)));
  const transIn = scenes.map((_, i) => (i === 0 ? 0 : transOut[i - 1]!));
  const leadIn = scenes.map((_, i) => (i === 0 ? F(0.3) : Math.max(F(0.18), Math.round(transIn[i]! * 0.6) + F(0.1))));

  const minFrames = scenes.map((s, i) => {
    const n = byScene.get(s.id);
    const voice = n ? Math.ceil(n.durationSeconds * fps) : 0;
    const need = n ? leadIn[i]! + voice + F(tail) + transOut[i]! : 0;
    // At least ~1.6 s on screen so a scene can be read, even without narration.
    return Math.max(F(1.6), need, transOut[i]! * 2 + 2, transIn[i]! * 2 + 2);
  });
  let dur = scenes.map((s, i) => Math.max(minFrames[i]!, F(s.targetSeconds)));

  const total = () => dur.reduce((a, b) => a + b, 0) - transOut.reduce((a, b) => a + b, 0);
  const target = F(opts.targetSeconds);
  if (total() < target) {
    // Hold visuals longer, proportionally to each scene's planned share.
    const extra = target - total();
    const weights = scenes.map((s) => s.targetSeconds);
    const wsum = weights.reduce((a, b) => a + b, 0);
    let given = 0;
    dur = dur.map((d, i) => {
      const add = i === last ? extra - given : Math.floor((extra * weights[i]!) / wsum);
      given += add;
      return d + add;
    });
  } else if (total() > target) {
    // Shrink scenes that are longer than their narration needs, never below minFrames.
    let over = total() - target;
    for (let pass = 0; pass < 3 && over > 0; pass++) {
      for (let i = 0; i < dur.length && over > 0; i++) {
        const slack = dur[i]! - minFrames[i]!;
        if (slack <= 0) continue;
        const cut = Math.min(slack, Math.ceil(over / (dur.length - i)));
        dur[i] = dur[i]! - cut;
        over -= cut;
      }
    }
    if (total() > target + F(0.5)) warnings.push(`Narration needs ${(total() / fps).toFixed(1)} s, longer than the requested ${opts.targetSeconds} s: the video was extended instead of cutting speech.`);
  }
  if (total() > F(opts.maxSeconds)) warnings.push(`Video is ${(total() / fps).toFixed(1)} s, above the profile maximum of ${opts.maxSeconds} s.`);

  const out: TimelineScene[] = [];
  let start = 0;
  scenes.forEach((s, i) => {
    const n = byScene.get(s.id);
    const ts: TimelineScene = { id: s.id, startFrame: start, durationFrames: dur[i]!, transitionOutFrames: transOut[i]! };
    if (n) ts.narration = { path: n.path, startFrame: start + leadIn[i]!, durationFrames: Math.max(1, Math.ceil(n.durationSeconds * fps)), text: n.text };
    out.push(ts);
    start += dur[i]! - transOut[i]!;
  });
  return { fps, totalFrames: start + transOut[last]!, scenes: out, warnings };
}
