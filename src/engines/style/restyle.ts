import type { Storyboard, StoryboardScene } from '../../core/domain/storyboard.js';
import type { StylePresetName } from '../../core/domain/request.js';
import { PRESETS } from './presets.js';

/**
 * Change the visual treatment of a storyboard to another preset while keeping every text,
 * voiceover, fact reference and image choice. No LLM and no TTS are needed afterwards.
 */
export function restyleStoryboard(sb: Storyboard, style: StylePresetName): Storyboard {
  const T = PRESETS[style].transitions;
  const motions = style === 'minimal' ? (['slow_zoom_in', 'none'] as const) : style === 'energetic' ? (['slow_zoom_in', 'slow_zoom_out', 'float'] as const) : (['slow_zoom_in', 'slow_zoom_out'] as const);
  const scenes: StoryboardScene[] = sb.scenes.map((s, i) => {
    const last = i === sb.scenes.length - 1;
    const background: StoryboardScene['background'] =
      s.background === 'blurred_image' ? 'blurred_image' : style === 'minimal' ? 'solid' : style === 'energetic' ? (i % 2 === 0 ? 'pattern' : 'gradient') : s.layout === 'product_hero' || s.layout === 'price_reveal' ? 'spotlight' : i % 2 ? 'gradient' : 'solid';
    return {
      ...s,
      background,
      motion: { image: s.layout === 'story' ? s.motion.image : motions[i % motions.length]!, text: style === 'energetic' ? 'pop' : style === 'premium' ? 'slide_up' : 'fade' },
      transition: last ? { type: 'cut', seconds: 0 } : { type: style === 'energetic' ? T.alternates[i % T.alternates.length]! : T.default, seconds: T.seconds },
    };
  });
  return { ...sb, scenes };
}
