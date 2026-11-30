import sharp from 'sharp';
import path from 'node:path';

export interface TextStyle {
  family: string;
  file: string;
  weight: number;
  sizePx: number;
  lineHeight: number; // multiple of sizePx (CSS semantics)
  letterSpacingEm: number;
  uppercase: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function pangoMarkup(text: string, st: TextStyle, opts: { strike?: boolean } = {}) {
  const content = st.uppercase ? text.toLocaleUpperCase('vi-VN') : text;
  const size = Math.round(st.sizePx * 1024);
  const lh = Math.round(st.sizePx * st.lineHeight * 1024);
  const ls = Math.round(st.letterSpacingEm * st.sizePx * 1024);
  return `<span font_family="${esc(st.family)}" font_weight="${st.weight}" size="${size}" line_height="${lh}" letter_spacing="${ls}" font_features="lnum=1" foreground="${st.color}"${opts.strike ? ' strikethrough="true"' : ''}>${esc(content)}</span>`;
}

/** Render text with Pango (same engine for measuring and for the FFmpeg renderer). */
export async function renderText(text: string, st: TextStyle, widthPx: number, fontsDir: string, opts: { strike?: boolean } = {}) {
  const img = sharp({
    text: {
      text: pangoMarkup(text, st, opts),
      fontfile: path.join(fontsDir, st.file),
      width: Math.max(8, Math.floor(widthPx)),
      dpi: 72,
      rgba: true,
      wrap: 'word-char',
      align: st.align === 'center' ? 'centre' : st.align,
      justify: false,
    },
  });
  const { data, info } = await img.png().toBuffer({ resolveWithObject: true });
  const lineH = st.sizePx * st.lineHeight;
  const lines = Math.max(1, Math.round(info.height / lineH));
  return { png: data, width: info.width, height: info.height, lines };
}

export interface FitResult {
  sizePx: number;
  width: number;
  height: number;
  lines: number;
  fits: boolean;
  shrunk: boolean;
}

/**
 * Largest font size (<= requested, >= minScale * requested) whose wrapped text fits the box and
 * the line limit. Reports `fits: false` instead of clipping silently.
 */
export async function fitText(text: string, st: TextStyle, box: { w: number; h: number }, fontsDir: string, opts: { maxLines?: number; minScale?: number } = {}): Promise<FitResult> {
  const minScale = opts.minScale ?? 0.6;
  const maxLines = opts.maxLines ?? 4;
  let size = st.sizePx;
  let last: FitResult | undefined;
  for (let i = 0; i < 14; i++) {
    const r = await renderText(text, { ...st, sizePx: size }, box.w, fontsDir);
    const fits = r.height <= box.h + 1 && r.width <= box.w + Math.ceil(size * 0.08) && r.lines <= maxLines;
    last = { sizePx: size, width: r.width, height: r.height, lines: r.lines, fits, shrunk: size < st.sizePx };
    if (fits) return last;
    const next = Math.floor(size * 0.93);
    if (next < st.sizePx * minScale) break;
    size = next;
  }
  return last!;
}
