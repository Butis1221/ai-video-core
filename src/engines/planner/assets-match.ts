import type { AssetAnalysis } from '../assets/asset-processor.js';
import type { ScenePurpose } from '../../core/domain/storyboard.js';

/** Level 2 semantics: role from the user, else inferred from the description, else from geometry. */
export function inferRole(a: Pick<AssetAnalysis, 'role' | 'description' | 'isCutout' | 'orientation' | 'id'>): string {
  if (a.role) return a.role;
  const d = `${a.description ?? ''} ${a.id}`.toLowerCase();
  if (/mặt trước|chính diện|front|tổng thể|toàn cảnh sản phẩm/.test(d)) return 'front';
  if (/chi tiết|cận|close[- ]?up|detail|macro|đệm|nút|cổng/.test(d)) return 'detail';
  if (/lifestyle|đang dùng|sử dụng|đeo|bối cảnh|trên bàn|ngoài trời|người mẫu|in use/.test(d)) return 'lifestyle';
  if (/mặt bên|side|nghiêng/.test(d)) return 'side';
  if (/mặt sau|back|phía sau/.test(d)) return 'back';
  if (/hộp|bao bì|packag|unbox/.test(d)) return 'packaging';
  if (/màn hình|screen|screenshot|giao diện|ui\b|app/.test(d)) return 'screenshot';
  if (/sơ đồ|biểu đồ|diagram|chart|minh họa|illustration|infographic/.test(d)) return 'diagram';
  if (a.isCutout) return 'hero';
  return 'other';
}

const WANT: Record<ScenePurpose, string[]> = {
  hook: ['hero', 'front', 'lifestyle', 'other', 'side'],
  intro: ['hero', 'front', 'side', 'other', 'lifestyle'],
  feature: ['side', 'lifestyle', 'back', 'other', 'front', 'detail', 'hero'],
  detail: ['detail', 'side', 'back', 'other', 'front'],
  price: ['hero', 'front', 'packaging', 'other'],
  cta: ['hero', 'front', 'packaging', 'lifestyle', 'other'],
  story: ['lifestyle', 'illustration', 'diagram', 'other', 'front'],
  explain: ['diagram', 'illustration', 'screenshot', 'other', 'lifestyle'],
  summary: ['diagram', 'screenshot', 'hero', 'front', 'other'],
  outro: ['hero', 'front', 'lifestyle', 'other'],
};

const STOP = new Set(['màn', 'hình', 'ảnh', 'của', 'và', 'các', 'những', 'một', 'cho', 'với', 'là', 'có', 'được', 'trong', 'the', 'a', 'of', 'and', 'screen', 'image', 'photo', 'minh', 'họa', 'sản', 'phẩm']);
export const tokens = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFC')
    .split(/[^\p{L}\d]+/u)
    .filter((t) => t.length > 1 && !STOP.has(t));

/**
 * Level-2 semantic match: shared words between the scene text and the image description,
 * weighted so words found in every description (e.g. "tai nghe") count little.
 */
export function semanticScore(sceneText: string, asset: Pick<AssetAnalysis, 'description' | 'id'>, all: Pick<AssetAnalysis, 'description' | 'id'>[]): number {
  const st = new Set(tokens(sceneText));
  if (!st.size || !asset.description) return 0;
  const docs = all.map((a) => new Set(tokens(`${a.description ?? ''}`)));
  const mine = new Set(tokens(asset.description));
  let score = 0;
  for (const t of mine) {
    if (!st.has(t)) continue;
    const df = docs.filter((d) => d.has(t)).length;
    score += Math.log(1 + all.length / Math.max(1, df));
  }
  return score;
}

/**
 * Pick the best image for a scene purpose. Prefers the wanted roles, avoids reusing an image
 * (except hero shots for price/CTA), skips duplicates, and prefers cut-outs for hero layouts.
 */
export function pickAsset(assets: AssetAnalysis[], purpose: ScenePurpose, used: Map<string, number>, opts: { preferCutout?: boolean; preferLandscape?: boolean; allowReuse?: boolean; text?: string } = {}): string | undefined {
  const usable = assets.filter((a) => !a.duplicateOf);
  if (!usable.length) return undefined;
  const want = WANT[purpose];
  let best: { id: string; score: number } | undefined;
  for (const a of usable) {
    const role = inferRole(a);
    const rank = want.indexOf(role);
    let score = rank === -1 ? 0 : (want.length - rank) * 10;
    const n = used.get(a.id) ?? 0;
    score -= n * (opts.allowReuse ? 8 : 40);
    if (opts.preferCutout && a.isCutout) score += 15;
    if (opts.preferLandscape && a.orientation === 'landscape') score += 6;
    if (a.lowResolution) score -= 5;
    // Description matching matters for content scenes; hero / price / CTA scenes want the hero shot.
    if (opts.text && !['hook', 'intro', 'price', 'cta', 'outro'].includes(purpose)) score += semanticScore(opts.text, a, usable) * 25;
    if (!best || score > best.score) best = { id: a.id, score };
  }
  if (best) used.set(best.id, (used.get(best.id) ?? 0) + 1);
  return best?.id;
}
