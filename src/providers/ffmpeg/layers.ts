import sharp, { type Sharp, type OverlayOptions } from 'sharp';
import path from 'node:path';
import type { Background, Element, ImageElement, ProjectAsset, ShapeElement, TextElement } from '../../core/domain/project.js';
import { renderText } from '../../engines/layout/text.js';
import { atomicWrite, exists, hashJson } from '../../infrastructure/filesystem/safe.js';

export interface Layer {
  file: string;
  /** Top-left position of the layer PNG on the canvas (may be negative). */
  x: number;
  y: number;
  w: number;
  h: number;
  element: Element;
  /** Extra pixels around the element box baked into the PNG (shadow, blur). */
  pad: number;
  /** Real footage: `file` is the clip proxy, read from `inSeconds` (no PNG raster). */
  video?: { inSeconds: number; srcW: number; srcH: number };
}

const svg = (w: number, h: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);

function hexToRgb(hex: string) {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  return { r: parseInt(v.slice(0, 2), 16), g: parseInt(v.slice(2, 4), 16), b: parseInt(v.slice(4, 6), 16) };
}

/** Background raster for a scene (canvas size). */
export async function renderBackground(bg: Background, canvas: { width: number; height: number }, assets: Map<string, ProjectAsset>, out: string) {
  if (await exists(out)) return out;
  const { width: W, height: H } = canvas;
  const [c0, c1 = c0, c2 = c1] = bg.colors as [string, string?, string?];
  let img: Sharp;
  if (bg.kind === 'blurred_image' && bg.assetId && assets.get(bg.assetId)) {
    const a = assets.get(bg.assetId)!;
    const blur = Math.max(8, Math.round(Math.min(W, H) * 0.05));
    const base = await sharp(a.path).flatten({ background: c0 }).resize(W, H, { fit: 'cover' }).blur(blur).modulate({ brightness: 0.75, saturation: 0.9 }).png().toBuffer();
    img = sharp(base).composite([{ input: svg(W, H, `<rect width="${W}" height="${H}" fill="${c0}" fill-opacity="0.35"/>`) }]);
  } else {
    let body = '';
    if (bg.kind === 'solid') body = `<rect width="${W}" height="${H}" fill="${c0}"/>`;
    else if (bg.kind === 'gradient' || bg.kind === 'pattern') {
      const a = ((bg.angleDeg ?? 160) * Math.PI) / 180;
      const x2 = 0.5 + Math.sin(a) * 0.5;
      const y2 = 0.5 - Math.cos(a) * 0.5;
      body = `<defs><linearGradient id="g" x1="${1 - x2}" y1="${1 - y2}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${c0}"/><stop offset="1" stop-color="${c1}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/>`;
      if (bg.kind === 'pattern') {
        const step = Math.round(Math.min(W, H) * 0.045);
        const r = Math.max(1.5, step * 0.08);
        if (bg.pattern === 'grid') body += `<defs><pattern id="p" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><path d="M ${step} 0 L 0 0 0 ${step}" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="1"/></pattern></defs><rect width="${W}" height="${H}" fill="url(#p)"/>`;
        else if (bg.pattern === 'diagonal') body += `<defs><pattern id="p" width="${step}" height="${step}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="${step * 0.18}" height="${step}" fill="#ffffff" fill-opacity="0.08"/></pattern></defs><rect width="${W}" height="${H}" fill="url(#p)"/>`;
        else body += `<defs><pattern id="p" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><circle cx="${step / 2}" cy="${step / 2}" r="${r}" fill="#ffffff" fill-opacity="0.22"/></pattern></defs><rect width="${W}" height="${H}" fill="url(#p)"/>`;
      }
    } else {
      // spotlight: soft light behind the subject (upper-middle), falling to the base colour.
      body = `<defs><radialGradient id="g" cx="0.5" cy="0.38" r="0.75"><stop offset="0" stop-color="${c0}"/><stop offset="0.55" stop-color="${c2 === c0 ? c1 : c1}" stop-opacity="1"/><stop offset="1" stop-color="${c1}"/></radialGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/>`;
    }
    img = sharp(svg(W, H, body));
  }
  await atomicWrite(out, await img.png().toBuffer());
  return out;
}

async function imageLayer(el: ImageElement, asset: ProjectAsset, file: string, canvas: { width: number; height: number }): Promise<Omit<Layer, 'file' | 'element'>> {
  const { w, h } = el.box;
  // Motion that moves/zooms a cover image needs spare pixels so edges never show.
  const spare = el.fit === 'cover' && el.motion.preset !== 'none' ? 1 + el.motion.intensity * 1.2 : 1;
  const iw = Math.round(w * spare);
  const ih = Math.round(h * spare);
  let pipe = sharp(asset.path).resize(iw, ih, { fit: el.fit === 'cover' ? 'cover' : 'fill', kernel: 'lanczos3' });
  if (!asset.hasAlpha) pipe = pipe.ensureAlpha();
  let body = await pipe.png().toBuffer();
  if (el.radius > 0) {
    const mask = svg(iw, ih, `<rect width="${iw}" height="${ih}" rx="${el.radius}" ry="${el.radius}" fill="#fff"/>`);
    body = await sharp(body).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  }
  let pad = 0;
  if (el.shadow) {
    pad = Math.round(Math.min(canvas.width, canvas.height) * 0.05);
    const W2 = iw + pad * 2;
    const H2 = ih + pad * 2;
    const blur = Math.max(2, pad / 2.6);
    let shadowSrc: Buffer;
    if (el.card) {
      shadowSrc = await sharp(svg(W2, H2, `<rect x="${pad}" y="${pad + pad * 0.35}" width="${iw}" height="${ih}" rx="${el.radius}" fill="#000" fill-opacity="0.38"/>`)).png().toBuffer();
    } else {
      // Cut-out: shadow follows the alpha of the product.
      const alpha = await sharp(body).extractChannel(3).linear(0.45, 0).png().toBuffer();
      const black = await sharp({ create: { width: iw, height: ih, channels: 3, background: '#000' } }).joinChannel(alpha).png().toBuffer();
      shadowSrc = await sharp({ create: { width: W2, height: H2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: black, left: pad, top: Math.round(pad + pad * 0.3) }])
        .png()
        .toBuffer();
    }
    const shadow = await sharp(shadowSrc).blur(blur).png().toBuffer();
    body = await sharp(shadow).composite([{ input: body, left: pad, top: pad }]).png().toBuffer();
  }
  await atomicWrite(file, body);
  return { x: el.box.x - pad - Math.round((iw - w) / 2), y: el.box.y - pad - Math.round((ih - h) / 2), w: iw + pad * 2, h: ih + pad * 2, pad };
}

async function textLayer(el: TextElement, file: string, fontsDir: string): Promise<Omit<Layer, 'file' | 'element'>> {
  const st = { family: el.font.family, file: el.font.file, weight: el.font.weight, sizePx: el.font.sizePx, lineHeight: el.font.lineHeight, letterSpacingEm: el.font.letterSpacingEm, uppercase: el.font.uppercase, color: el.color, align: el.align };
  const padX = el.plate?.paddingX ?? 0;
  const padY = el.plate?.paddingY ?? 0;
  const t = await renderText(el.content, st, el.box.w - padX * 2, fontsDir, { strike: el.strike });
  const W = el.box.w;
  const H = Math.max(el.box.h, t.height + padY * 2);
  const left = el.plate ? Math.round((W - t.width) / 2) : el.align === 'center' ? Math.round((W - t.width) / 2) : el.align === 'right' ? W - t.width : 0;
  const layers: OverlayOptions[] = [];
  if (el.plate) {
    const r = Math.min(el.plate.radius, H / 2);
    layers.push({ input: svg(W, H, `<rect width="${W}" height="${H}" rx="${r}" ry="${r}" fill="${el.plate.color}"/>`), left: 0, top: 0 });
  }
  layers.push({ input: t.png, left: Math.max(0, left), top: padY });
  const img = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toBuffer();
  await atomicWrite(file, img);
  return { x: el.box.x, y: el.box.y, w: W, h: H, pad: 0 };
}

async function shapeLayer(el: ShapeElement, file: string): Promise<Omit<Layer, 'file' | 'element'>> {
  const { w, h } = el.box;
  const pad = Math.ceil(el.blur * 3);
  const W = w + pad * 2;
  const H = h + pad * 2;
  const { r, g, b } = hexToRgb(el.color);
  let body: string;
  switch (el.kind) {
    case 'circle':
    case 'blob':
      body = `<ellipse cx="${W / 2}" cy="${H / 2}" rx="${w / 2}" ry="${h / 2}" fill="rgb(${r},${g},${b})" fill-opacity="${el.opacity}"/>`;
      break;
    case 'scrim':
      body = `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgb(${r},${g},${b})" stop-opacity="0"/><stop offset="0.55" stop-color="rgb(${r},${g},${b})" stop-opacity="${el.opacity * 0.6}"/><stop offset="1" stop-color="rgb(${r},${g},${b})" stop-opacity="${el.opacity}"/></linearGradient></defs><rect x="${pad}" y="${pad}" width="${w}" height="${h}" fill="url(#s)"/>`;
      break;
    default:
      body = `<rect x="${pad}" y="${pad}" width="${w}" height="${h}" rx="${Math.min(el.radius, h / 2, w / 2)}" fill="rgb(${r},${g},${b})" fill-opacity="${el.opacity}"/>`;
  }
  let img = sharp(svg(W, H, body));
  if (el.blur > 0) img = sharp(await img.png().toBuffer()).blur(Math.max(0.3, el.blur));
  await atomicWrite(file, await img.png().toBuffer());
  return { x: el.box.x - pad, y: el.box.y - pad, w: W, h: H, pad };
}

/** Rasterise every element of a scene into cached PNG layers (cache key = element content). */
export async function renderLayers(elements: Element[], ctx: { canvas: { width: number; height: number }; assets: Map<string, ProjectAsset>; fontsDir: string; dir: string }): Promise<Layer[]> {
  const out: Layer[] = [];
  for (const el of elements) {
    if (el.type === 'video') {
      const a = ctx.assets.get(el.assetId);
      if (!a) continue;
      out.push({ file: a.path, x: el.box.x, y: el.box.y, w: el.box.w, h: el.box.h, pad: 0, element: el, video: { inSeconds: el.inSeconds, srcW: a.width, srcH: a.height } });
      continue;
    }
    const asset = el.type === 'image' ? ctx.assets.get(el.assetId) : undefined;
    const key = hashJson({ v: 'layer-2', el: { ...el, enter: undefined, id: undefined }, asset: asset ? [asset.sha256, asset.path, asset.width, asset.height] : undefined, canvas: ctx.canvas }).slice(0, 16);
    const file = path.join(ctx.dir, `${el.type}-${key}.png`);
    const metaFile = `${file}.json`;
    if ((await exists(file)) && (await exists(metaFile))) {
      const m = JSON.parse(await (await import('node:fs/promises')).readFile(metaFile, 'utf8'));
      out.push({ ...m, file, element: el });
      continue;
    }
    let geo: Omit<Layer, 'file' | 'element'>;
    if (el.type === 'image') {
      if (!asset) continue;
      geo = await imageLayer(el, asset, file, ctx.canvas);
    } else if (el.type === 'text') geo = await textLayer(el, file, ctx.fontsDir);
    else geo = await shapeLayer(el, file);
    await atomicWrite(metaFile, JSON.stringify(geo));
    out.push({ ...geo, file, element: el });
  }
  return out;
}
