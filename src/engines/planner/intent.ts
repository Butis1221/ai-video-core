import type { IntentSignals } from '../../core/domain/storyboard.js';
import type { Preferences, StylePresetName } from '../../core/domain/request.js';

/**
 * Rule-based creative-intent extraction (Vietnamese + English keywords). Used by the
 * TemplatePlanner and as a cross-check for the LLM planner. It does not "understand" arbitrary
 * prompts: it recognises style, pace, colour, density, music and voice cues.
 */
const norm = (s: string) => s.toLowerCase().normalize('NFC');

interface Cue {
  re: RegExp;
  label: string;
}
const STYLE_CUES: Record<StylePresetName, Cue[]> = {
  premium: [
    { re: /cao cấp|sang trọng|đẳng cấp|tinh tế|quý phái|thanh lịch|luxury|premium|elegant|high[- ]end|lịch lãm/, label: 'premium wording' },
    { re: /nền tối|tông tối|dark/, label: 'dark background' },
    { re: /chuyển động chậm|nhẹ nhàng|chậm rãi|slow/, label: 'slow motion' },
    { re: /ít chữ|tối thiểu chữ/, label: 'little text' },
  ],
  energetic: [
    { re: /năng động|sôi động|sôi nổi|trẻ trung|giới trẻ|người trẻ|gen ?z|energetic|dynamic|vibrant|hype|cực chất|bùng nổ|vui nhộn|trending|bắt trend/, label: 'energetic wording' },
    { re: /nhịp nhanh|nhanh|fast|dồn dập|tiết tấu nhanh/, label: 'fast pace' },
    { re: /chữ (to|lớn|đậm)|big text|bold/, label: 'big text' },
    { re: /màu sắc tươi|tươi sáng|rực rỡ|nổi bật|bắt mắt|colorful|bright colou?rs?/, label: 'bright colours' },
  ],
  minimal: [
    { re: /tối giản|đơn giản|minimal|minimalist|clean|sạch sẽ|gọn gàng|tinh gọn/, label: 'minimal wording' },
    { re: /nền sáng|nền trắng|tông sáng|light background|white background/, label: 'light background' },
    { re: /tập trung (vào )?thông tin|thông tin sản phẩm|informative|rõ ràng|dễ đọc/, label: 'information focus' },
    { re: /ít hiệu ứng|không (cần )?hiệu ứng|no effects/, label: 'few effects' },
  ],
};

export function extractIntent(prompt: string, prefs: Partial<Preferences> = {}): IntentSignals & { warnings: string[] } {
  const p = norm(prompt);
  const matched: string[] = [];
  const warnings: string[] = [];
  const scores: Record<string, number> = { premium: 0, energetic: 0, minimal: 0 };
  for (const [style, cues] of Object.entries(STYLE_CUES)) {
    for (const c of cues) {
      if (c.re.test(p)) {
        scores[style]! += c.label.includes('wording') ? 2 : 1;
        matched.push(`${style}: ${c.label}`);
      }
    }
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  let style: StylePresetName | undefined = ranked[0]![1] > 0 ? (ranked[0]![0] as StylePresetName) : undefined;

  let pacing: IntentSignals['pacing'];
  if (/nhịp (độ )?nhanh|tiết tấu nhanh|nhanh|fast[- ]paced|\bfast\b|dồn dập/.test(p) && !/không nhanh/.test(p)) pacing = 'fast';
  if (/chậm|slow|thong thả|từ tốn|nhẹ nhàng/.test(p)) pacing = 'slow';
  if (/nhịp vừa|vừa phải|medium pace/.test(p)) pacing = 'medium';

  let colorMood: IntentSignals['colorMood'];
  if (/nền tối|tông tối|màu tối|\bdark\b|đen/.test(p)) colorMood = 'dark';
  if (/nền sáng|nền trắng|tông sáng|màu sáng|\blight\b|white background/.test(p)) colorMood = 'light';
  if (/tươi sáng|rực rỡ|màu sắc tươi|nhiều màu|colorful|vivid|neon/.test(p)) colorMood = 'vivid';

  let textDensity: IntentSignals['textDensity'];
  if (/ít chữ|ít text|ít thông tin|little text|minimal text/.test(p)) textDensity = 'low';
  if (/nhiều thông tin|tập trung (vào )?thông tin|chi tiết thông số|informative|đầy đủ thông tin/.test(p)) textDensity = 'high';

  let music: boolean | undefined;
  if (/không (có )?nhạc|không dùng nhạc|tắt nhạc|no music|without music/.test(p)) music = false;
  else if (/nhạc nền|có nhạc|background music|with music/.test(p)) music = true;

  let voiceGender: IntentSignals['voiceGender'];
  if (/giọng nữ|female voice|nữ đọc/.test(p)) voiceGender = 'female';
  if (/giọng nam|male voice|nam đọc/.test(p)) voiceGender = 'male';

  const aud = /(?:dành cho|hướng tới|cho đối tượng|target(?:ing)?|for)\s+([^,.;]{3,60})/.exec(p);
  const audience = aud ? aud[1]!.trim() : undefined;

  // Explicit preferences win over the prompt; conflicts become warnings (spec §8).
  if (prefs.style && style && prefs.style !== style) warnings.push(`Prompt suggests "${style}" but preferences.style is "${prefs.style}": using "${prefs.style}".`);
  if (prefs.style) style = prefs.style;
  if (prefs.pace && pacing && prefs.pace !== pacing) warnings.push(`Prompt suggests ${pacing} pace but preferences.pace is ${prefs.pace}: using ${prefs.pace}.`);
  if (prefs.pace) pacing = prefs.pace;
  if (prefs.music !== undefined && music !== undefined && prefs.music !== music) warnings.push(`Prompt ${music ? 'asks for' : 'refuses'} music but preferences.music is ${prefs.music}: using preferences.`);
  if (prefs.voice && prefs.voice !== 'auto' && prefs.voice !== 'none' && voiceGender && prefs.voice !== voiceGender) warnings.push(`Prompt asks for a ${voiceGender} voice but preferences.voice is ${prefs.voice}: using ${prefs.voice}.`);

  return { style, styleScores: scores, pacing, colorMood, textDensity, music, voiceGender, audience, matched, warnings };
}
