import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CaptionCue, CaptionTrack, StyleTokens, VideoProject } from '../../core/domain/project.js';

/**
 * libass sizes text so that usWinAscent + usWinDescent equals the ASS Fontsize, while CSS / Pango
 * size the em square. Read the ratio from the font file so captions match the HTML renderer.
 */
export function assSizeScale(fontFile: string): number {
  try {
    const b = readFileSync(fontFile);
    const numTables = b.readUInt16BE(4);
    let os2 = -1;
    let head = -1;
    for (let i = 0; i < numTables; i++) {
      const rec = 12 + i * 16;
      const tag = b.toString('latin1', rec, rec + 4);
      const off = b.readUInt32BE(rec + 8);
      if (tag === 'OS/2') os2 = off;
      if (tag === 'head') head = off;
    }
    if (os2 < 0 || head < 0) return 1.25;
    const upm = b.readUInt16BE(head + 18);
    const winAscent = b.readUInt16BE(os2 + 74);
    const winDescent = b.readUInt16BE(os2 + 76);
    const r = (winAscent + winDescent) / upm;
    return r > 0.8 && r < 2.5 ? r : 1.25;
  } catch {
    return 1.25;
  }
}

/**
 * Phrase-level captions. Timing is estimated inside each measured narration clip (length of the
 * audio from ffprobe, split by characters + pauses at punctuation). It is NOT word-aligned.
 */
export function splitPhrases(text: string, maxChars: number, keepTogether: string[] = []): string[] {
  let clean = text.replace(/\s+/g, ' ').trim();
  // Never break inside a product name or other protected phrase.
  const NB = '\u00a0';
  for (const k of keepTogether.filter((x) => x.includes(' ') && x.length <= maxChars).sort((a, b) => b.length - a.length)) clean = clean.split(k).join(k.replace(/ /g, NB));
  if (!clean) return [];
  // First split at sentence / clause punctuation, keeping the punctuation.
  const parts = clean.split(/(?<=[.!?…;:,])\s+/).filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (part.length <= maxChars) {
      out.push(part);
      continue;
    }
    // Long clause: break on words into balanced chunks.
    const words = part.split(' ');
    const chunks = Math.ceil(part.length / maxChars);
    const target = part.length / chunks;
    let cur = '';
    for (const w of words) {
      if (cur && (cur + ' ' + w).length > target * 1.15 && out.length < 50) {
        out.push(cur);
        cur = w;
      } else cur = cur ? `${cur} ${w}` : w;
    }
    if (cur) out.push(cur);
  }
  // Merge very short tails ("ạ.", "nhé!") into the previous phrase.
  const merged: string[] = [];
  for (const p of out) {
    const prev = merged[merged.length - 1];
    if (prev && p.length < 8 && (prev + ' ' + p).length <= maxChars * 1.2) merged[merged.length - 1] = `${prev} ${p}`;
    else merged.push(p);
  }
  return merged.map((p) => p.replace(/\u00a0/g, ' '));
}

const pauseWeight = (s: string) => (/[.!?…]$/.test(s) ? 6 : /[,;:]$/.test(s) ? 3 : 0);

/** Distribute phrases across [startFrame, startFrame + durationFrames). */
export function timePhrases(phrases: string[], startFrame: number, durationFrames: number, sceneId?: string): CaptionCue[] {
  if (!phrases.length || durationFrames <= 0) return [];
  const weights = phrases.map((p) => p.length + pauseWeight(p));
  const total = weights.reduce((a, b) => a + b, 0);
  const cues: CaptionCue[] = [];
  let acc = 0;
  phrases.forEach((p, i) => {
    const s = startFrame + Math.round((acc / total) * durationFrames);
    acc += weights[i]!;
    const e = i === phrases.length - 1 ? startFrame + durationFrames : startFrame + Math.round((acc / total) * durationFrames);
    if (e > s) cues.push({ startFrame: s, endFrame: e, text: p.replace(/[,;:]$/, ''), sceneId });
  });
  return cues;
}

export function captionStyle(style: StyleTokens, canvas: { width: number; height: number }, safeBottom: number, safeLeft: number, safeRight: number): CaptionTrack['style'] {
  const energetic = style.motion.easing === 'snappy';
  const minimal = style.motion.easing === 'smooth';
  const font = energetic ? style.fonts.strong : minimal ? style.fonts.strong : { ...style.fonts.body, file: 'BeVietnamPro-Medium.ttf', weight: 500 };
  return {
    fontFamily: font.family,
    fontFile: font.file,
    sizePx: style.type.caption,
    color: energetic ? '#ffffff' : minimal ? style.colors.text : '#ffffff',
    outlineColor: energetic ? '#111111' : '#000000',
    plateColor: minimal ? (style.colors.background === '#f6f6f3' ? '#ffffffE6' : '#000000B3') : undefined,
    marginBottomPx: safeBottom + Math.round(style.spacing.unit * 1.5),
    marginXPx: Math.max(safeLeft, safeRight, Math.round(canvas.width * 0.06)),
    maxLines: 2,
  };
}

/* ---------------- ASS (libass) output for the FFmpeg renderer ---------------- */

const assColor = (hex: string) => {
  // #RRGGBB[AA] -> &HAABBGGRR (ASS alpha: 00 opaque, FF transparent)
  const h = hex.replace('#', '');
  const r = h.slice(0, 2);
  const g = h.slice(2, 4);
  const b = h.slice(4, 6);
  const a = h.length >= 8 ? (255 - parseInt(h.slice(6, 8), 16)).toString(16).padStart(2, '0') : '00';
  return `&H${a}${b}${g}${r}`.toUpperCase();
};

const assTime = (frames: number, fps: number) => {
  const cs = Math.round((frames / fps) * 100);
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
};

export function toAss(project: VideoProject, track: CaptionTrack, fontsDir?: string): string {
  const { width: W, height: H, fps } = project.canvas;
  const st0 = track.style;
  const scale = fontsDir ? assSizeScale(path.join(fontsDir, st0.fontFile)) : 1.25;
  const st = { ...st0, sizePx: Math.round(st0.sizePx * scale) };
  const plate = !!st.plateColor;
  const outline = plate ? Math.round(st.sizePx * 0.28) : Math.max(1, Math.round(st.sizePx * 0.07));
  // Static TTFs: non-RIBBI weights are their own legacy family ("Be Vietnam Pro Medium").
  const weightName = /-(Medium|SemiBold|ExtraBold|Black|Light|Thin)\.ttf$/.exec(st.fontFile)?.[1];
  const bold = /-Bold\.ttf$/.test(st.fontFile) ? -1 : 0;
  const family = weightName ? `${st.fontFamily} ${weightName}` : st.fontFamily;
  const style = [
    'Default',
    family,
    st.sizePx,
    assColor(st.color),
    assColor(st.color),
    assColor(plate ? st.plateColor! : st.outlineColor),
    assColor(plate ? st.plateColor! : '#00000080'),
    bold,
    0,
    0,
    0,
    100,
    100,
    0,
    0,
    plate ? 3 : 1,
    outline,
    plate ? 0 : Math.max(0, Math.round(st.sizePx * 0.04)),
    2,
    st.marginXPx,
    st.marginXPx,
    st.marginBottomPx,
    1,
  ].join(',');
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}').replace(/\n/g, '\\N');
  const events: string[] = [];
  // Inline colour override format is &HBBGGRR& (no alpha byte).
  const inline = (hex: string) => `&H${assColor(hex).slice(4)}&`;
  const hl = st.highlightColor ? inline(st.highlightColor) : undefined;
  const base = inline(st.color);
  for (const c of track.cues) {
    if (!hl || !c.words?.length) {
      events.push(`Dialogue: 0,${assTime(c.startFrame, fps)},${assTime(c.endFrame, fps)},Default,,0,0,0,,${esc(c.text)}`);
      continue;
    }
    // Active-word highlight: one event per word, the spoken word in the highlight colour.
    const ws = c.words;
    const line = (k: number) => ws.map((w, j) => (j === k ? `{\\c${hl}}${esc(w.text)}{\\c${base}}` : esc(w.text))).join(' ');
    if (ws[0]!.startFrame > c.startFrame) events.push(`Dialogue: 0,${assTime(c.startFrame, fps)},${assTime(ws[0]!.startFrame, fps)},Default,,0,0,0,,${line(-1)}`);
    ws.forEach((w, k) => {
      const s = Math.max(c.startFrame, w.startFrame);
      const e = k + 1 < ws.length ? Math.min(c.endFrame, ws[k + 1]!.startFrame) : c.endFrame;
      if (e > s) events.push(`Dialogue: 0,${assTime(s, fps)},${assTime(e, fps)},Default,,0,0,0,,${line(k)}`);
    });
  }
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: ${style}`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

/** SRT for players / platforms that accept a sidecar file. */
export function toSrt(project: VideoProject, track: CaptionTrack): string {
  const fps = project.canvas.fps;
  const t = (f: number) => {
    const ms = Math.round((f / fps) * 1000);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
  };
  return track.cues.map((c, i) => `${i + 1}\n${t(c.startFrame)} --> ${t(c.endFrame)}\n${c.text}\n`).join('\n');
}
