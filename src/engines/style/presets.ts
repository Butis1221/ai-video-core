import type { StyleTokens } from '../../core/domain/project.js';
import type { StylePresetName } from '../../core/domain/request.js';
import type { TransitionType } from '../../core/domain/storyboard.js';

export type ColorMood = 'dark' | 'light' | 'vivid';

/**
 * Design tokens. Sizes are expressed as a fraction of the canvas short side so the same preset
 * scales from 360p drafts to 1080p finals. Fonts are OFL (assets/fonts) with full Vietnamese.
 */
interface PresetSpec {
  defaultMood: ColorMood;
  palettes: Partial<Record<ColorMood, StyleTokens['colors']>>;
  fonts: StyleTokens['fonts'];
  type: { headline: number; subline: number; body: number; badge: number; price: number; cta: number; caption: number; headlineLineHeight: number; letterSpacingEm: number; uppercaseHeadline: boolean };
  spacing: { unit: number; margin: number; gap: number };
  radius: { card: number; pill: number };
  shadow: boolean;
  motion: StyleTokens['motion'];
  transitions: { default: TransitionType; seconds: number; alternates: TransitionType[] };
  decor: StyleTokens['decor'];
}

const BVP = (w: 400 | 500 | 600 | 700 | 800 | 900) => {
  const name = { 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' }[w];
  return { family: 'Be Vietnam Pro', file: `BeVietnamPro-${name}.ttf`, weight: w };
};
const PLAYFAIR = { family: 'Playfair Display', file: 'PlayfairDisplay-Variable.ttf', weight: 600 };

export const PRESETS: Record<StylePresetName, PresetSpec> = {
  premium: {
    defaultMood: 'dark',
    palettes: {
      dark: { background: '#111214', backgroundAlt: '#1f2024', surface: '#26272c', text: '#f4efe6', textMuted: '#b8b1a5', accent: '#c9a46a', accentText: '#111214', price: '#e3c48f' },
      light: { background: '#f3efe8', backgroundAlt: '#e6dfd3', surface: '#fbf8f3', text: '#1b1a18', textMuted: '#6e665b', accent: '#9a7440', accentText: '#fbf8f3', price: '#8a6432' },
    },
    fonts: { display: PLAYFAIR, body: BVP(400), strong: BVP(500) },
    type: { headline: 0.078, subline: 0.036, body: 0.036, badge: 0.026, price: 0.085, cta: 0.04, caption: 0.054, headlineLineHeight: 1.12, letterSpacingEm: 0, uppercaseHeadline: false },
    spacing: { unit: 0.012, margin: 0.085, gap: 0.035 },
    radius: { card: 0.03, pill: 0.5 },
    shadow: true,
    motion: { enterSeconds: 0.9, staggerSeconds: 0.18, imageMotionIntensity: 0.06, easing: 'gentle' },
    transitions: { default: 'fade', seconds: 0.6, alternates: ['fade'] },
    decor: { shapes: true, pattern: 'none' },
  },
  energetic: {
    defaultMood: 'vivid',
    palettes: {
      vivid: { background: '#ff3b5c', backgroundAlt: '#ff7a1a', surface: '#ffffff', text: '#ffffff', textMuted: '#fff1e6', accent: '#ffe14d', accentText: '#141414', price: '#ffe14d' },
      light: { background: '#fff6e9', backgroundAlt: '#ffe2c4', surface: '#ffffff', text: '#141414', textMuted: '#4b4038', accent: '#ff3b5c', accentText: '#ffffff', price: '#ff3b5c' },
      dark: { background: '#16112b', backgroundAlt: '#3a1a6b', surface: '#241b45', text: '#ffffff', textMuted: '#d7cffb', accent: '#c6ff3d', accentText: '#141414', price: '#c6ff3d' },
    },
    fonts: { display: BVP(900), body: BVP(600), strong: BVP(800) },
    type: { headline: 0.112, subline: 0.044, body: 0.042, badge: 0.034, price: 0.12, cta: 0.05, caption: 0.062, headlineLineHeight: 1.02, letterSpacingEm: -0.01, uppercaseHeadline: true },
    spacing: { unit: 0.012, margin: 0.07, gap: 0.03 },
    radius: { card: 0.045, pill: 0.5 },
    shadow: true,
    motion: { enterSeconds: 0.38, staggerSeconds: 0.09, imageMotionIntensity: 0.1, easing: 'snappy' },
    // 'zoom' (xfade zoomin) showed an almost empty frame mid-transition on flat backgrounds: not used by default.
    transitions: { default: 'slide_left', seconds: 0.3, alternates: ['slide_left', 'slide_up', 'wipe_left'] },
    decor: { shapes: true, pattern: 'dots' },
  },
  minimal: {
    defaultMood: 'light',
    palettes: {
      light: { background: '#f6f6f3', backgroundAlt: '#ecece7', surface: '#ffffff', text: '#161616', textMuted: '#686864', accent: '#161616', accentText: '#ffffff', price: '#161616' },
      dark: { background: '#121212', backgroundAlt: '#1c1c1c', surface: '#1f1f1f', text: '#f2f2f0', textMuted: '#9c9c98', accent: '#f2f2f0', accentText: '#121212', price: '#f2f2f0' },
    },
    fonts: { display: BVP(600), body: BVP(400), strong: BVP(600) },
    type: { headline: 0.07, subline: 0.036, body: 0.037, badge: 0.026, price: 0.08, cta: 0.038, caption: 0.052, headlineLineHeight: 1.16, letterSpacingEm: -0.01, uppercaseHeadline: false },
    spacing: { unit: 0.012, margin: 0.09, gap: 0.04 },
    radius: { card: 0.02, pill: 0.5 },
    shadow: false,
    motion: { enterSeconds: 0.6, staggerSeconds: 0.12, imageMotionIntensity: 0.035, easing: 'smooth' },
    transitions: { default: 'fade', seconds: 0.45, alternates: ['fade', 'slide_up'] },
    decor: { shapes: false, pattern: 'none' },
  },
};

/** Resolve tokens to pixels for a canvas. `mood` picks the palette when the preset has it. */
export function resolveStyle(preset: StylePresetName, mood: ColorMood | undefined, canvas: { width: number; height: number }): StyleTokens {
  const spec = PRESETS[preset];
  const chosenMood = mood && spec.palettes[mood] ? mood : spec.defaultMood;
  const colors = spec.palettes[chosenMood]!;
  const s = Math.min(canvas.width, canvas.height);
  const px = (f: number) => Math.round(f * s);
  return {
    preset: `${preset}${chosenMood === spec.defaultMood ? '' : `-${chosenMood}`}`,
    colors: { ...colors },
    fonts: spec.fonts,
    type: {
      headline: px(spec.type.headline),
      subline: px(spec.type.subline),
      body: px(spec.type.body),
      badge: px(spec.type.badge),
      price: px(spec.type.price),
      cta: px(spec.type.cta),
      caption: px(spec.type.caption),
      headlineLineHeight: spec.type.headlineLineHeight,
      letterSpacingEm: spec.type.letterSpacingEm,
      uppercaseHeadline: spec.type.uppercaseHeadline,
    },
    spacing: { unit: px(spec.spacing.unit), margin: px(spec.spacing.margin), gap: px(spec.spacing.gap) },
    radius: { card: px(spec.radius.card), pill: 999 },
    shadow: spec.shadow,
    motion: { ...spec.motion },
    transitions: { ...spec.transitions, alternates: [...spec.transitions.alternates] },
    decor: { ...spec.decor },
  };
}

export function presetMood(preset: StylePresetName): ColorMood {
  return PRESETS[preset].defaultMood;
}

/** Platform UI overlays (buttons, caption bars) differ; safe areas are configurable per platform. */
export function safeAreaFor(platform: 'tiktok' | 'reels' | 'shorts' | 'generic', canvas: { width: number; height: number }) {
  const vertical = canvas.height > canvas.width;
  if (!vertical) return { top: Math.round(canvas.height * 0.06), bottom: Math.round(canvas.height * 0.08), left: Math.round(canvas.width * 0.05), right: Math.round(canvas.width * 0.05) };
  const f = {
    tiktok: { top: 0.1, bottom: 0.2, left: 0.06, right: 0.15 },
    reels: { top: 0.1, bottom: 0.18, left: 0.06, right: 0.12 },
    shorts: { top: 0.09, bottom: 0.17, left: 0.06, right: 0.12 },
    generic: { top: 0.08, bottom: 0.14, left: 0.07, right: 0.07 },
  }[platform];
  return { top: Math.round(canvas.height * f.top), bottom: Math.round(canvas.height * f.bottom), left: Math.round(canvas.width * f.left), right: Math.round(canvas.width * f.right) };
}
