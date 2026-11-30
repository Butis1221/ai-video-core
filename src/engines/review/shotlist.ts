import path from 'node:path';
import { readdir } from 'node:fs/promises';
import type { AssetInput, AssetRole, VideoGenerationRequest } from '../../core/domain/request.js';

/**
 * Filming plan ("kịch bản quay") for a real product review. The creator films these clips on a
 * phone; the core then verifies and edits them. We never write lines for the reviewer to say as
 * if they were their experience: we give questions to answer in their own words.
 */
export interface PlannedShot {
  file: string;
  role: AssetRole;
  title: string;
  seconds: [number, number];
  /** What must be visible. */
  show: string;
  /** Questions to talk about (own words), only for talking shots. */
  talkAbout?: string[];
  /** Asset description written into the request (used to match B-roll to what is said). */
  description: string;
  required: boolean;
}

export interface ShotList {
  product: string;
  targetSeconds: number;
  orientation: 'vertical' | 'horizontal' | 'square';
  shots: PlannedShot[];
  setup: string[];
  rules: string[];
}

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 28) || 'x';

export function buildShotList(req: VideoGenerationRequest): ShotList {
  const info = req.information;
  const name = info.name ?? 'sản phẩm';
  const features = (info.features ?? []).slice(0, 3);
  const orientation = req.aspectRatio === '9:16' ? 'vertical' : req.aspectRatio === '1:1' ? 'square' : 'horizontal';
  const shots: PlannedShot[] = [
    {
      file: '01-talking-hook.mp4',
      role: 'talking',
      title: 'Câu mở đầu, nhìn thẳng camera, cầm sản phẩm',
      seconds: [3, 6],
      show: `Mặt bạn và ${name} trong khung (cầm sản phẩm ngang ngực hoặc cạnh mặt).`,
      talkAbout: [`Một câu: vì sao bạn mua / đang dùng ${name}?`, 'Hoặc vấn đề bạn gặp trước khi có nó.'],
      description: `Người review cầm ${name} nói câu mở đầu`,
      required: true,
    },
    {
      file: '02-unboxing.mp4',
      role: 'unboxing',
      title: 'Mở hộp bằng tay',
      seconds: [8, 15],
      show: 'Hai tay mở hộp, lấy sản phẩm ra, đặt lên bàn. Quay gần, từ trên xuống hoặc ngang tầm bàn.',
      description: `Tay mở hộp ${name}, lấy sản phẩm ra`,
      required: false,
    },
    ...features.map(
      (f, i): PlannedShot => ({
        file: `${String(3 + i).padStart(2, '0')}-demo-${slug(f)}.mp4`,
        role: 'demo',
        title: `Dùng thử: ${f}`,
        seconds: [5, 10],
        show: `Tay bạn đang dùng sản phẩm để thấy rõ: "${f}". Một thao tác, quay liền, không cắt.`,
        description: `Tay dùng ${name}: ${f}`,
        required: i === 0,
      }),
    ),
    {
      file: `${String(3 + features.length).padStart(2, '0')}-closeup.mp4`,
      role: 'closeup',
      title: 'Cận cảnh chi tiết',
      seconds: [5, 8],
      show: 'Xoay chậm sản phẩm trong tay gần cửa sổ: logo, chất liệu, nút bấm, cổng. Giữ máy yên.',
      description: `Cận cảnh chi tiết ${name}`,
      required: false,
    },
    {
      file: `${String(4 + features.length).padStart(2, '0')}-talking-review.mp4`,
      role: 'talking',
      title: 'Nói chuyện với camera: trải nghiệm thật',
      seconds: [30, 60],
      show: 'Mặt bạn, có thể cầm hoặc chỉ vào sản phẩm khi nhắc tới.',
      talkAbout: [
        ...(features.length ? [`Bạn thấy thế nào về: ${features.join('; ')}?`] : []),
        'Điều bạn thích nhất sau khi dùng (kể một tình huống cụ thể).',
        'Một điểm chưa ưng (người xem tin review có cả điểm trừ).',
        'Sản phẩm hợp với ai, không hợp với ai?',
        info.price ? `Với giá ${info.price}, bạn thấy có đáng không? (nói đúng giá như trên)` : 'Bạn thấy có đáng tiền không?',
        `Kết: ${info.callToAction ?? 'mời xem sản phẩm ở giỏ hàng'}.`,
      ],
      description: `Người review nói trải nghiệm với ${name}`,
      required: true,
    },
  ];
  const frame = orientation === 'vertical' ? 'Quay DỌC (9:16)' : orientation === 'square' ? 'Quay dọc hoặc vuông' : 'Quay NGANG (16:9)';
  return {
    product: name,
    targetSeconds: req.durationSeconds,
    orientation,
    shots,
    setup: [
      `${frame}, 1080p, 30 fps. Lau ống kính. Khoá lấy nét/phơi sáng (giữ ngón tay lên mặt bạn trên màn hình).`,
      'Ánh sáng: đứng đối diện cửa sổ, không ngồi quay lưng ra cửa sổ.',
      'Âm thanh: phòng yên tĩnh, tắt quạt/điều hoà ồn; điện thoại cách miệng 30–50 cm hoặc dùng mic cài áo. Không mở nhạc khi quay (core tự thêm nhạc).',
      'Mắt ở khoảng 1/3 trên khung hình, chừa khoảng trống phía dưới cho phụ đề.',
    ],
    rules: [
      'Clip nói chuyện phải là giọng thật thu cùng lúc với hình. Clip lồng tiếng/voice-over sẽ bị core phát hiện (miệng không khớp tiếng) và không dùng làm cảnh nói.',
      'Nói bằng lời của bạn, không cần thuộc lòng. Nói vấp thì dừng một nhịp rồi nói lại cả câu: core tự bỏ câu vấp, bỏ "ờ, à" và khoảng lặng.',
      'Chỉ nói điều bạn đã thật sự trải nghiệm. Giá, thông số hiện trên màn hình lấy từ phần information; nếu nói con số, nói đúng như information (core sẽ báo con số lạ để bạn kiểm tra).',
      'Cảnh tay cầm, mở, dùng sản phẩm là thứ làm video giống review thật nhất: ưu tiên quay đủ các cảnh có đánh dấu bắt buộc.',
      'Đặt tên file đúng như danh sách để core tự nhận vai trò từng clip (hoặc sửa role trong request.filmed.json).',
    ],
  };
}

export function shotListMarkdown(s: ShotList): string {
  const L: string[] = [];
  L.push(`# Kịch bản quay: ${s.product}`, '');
  L.push(`Video đích: ~${s.targetSeconds} giây. Quay nhiều hơn cần dùng, core sẽ chọn đoạn tốt nhất.`, '');
  L.push('## Chuẩn bị', '', ...s.setup.map((x) => `- ${x}`), '');
  L.push('## Danh sách cảnh', '');
  for (const [i, sh] of s.shots.entries()) {
    L.push(`### ${i + 1}. ${sh.title}${sh.required ? ' (bắt buộc)' : ''}`, '');
    L.push(`- File: \`${sh.file}\` · dài ${sh.seconds[0]}–${sh.seconds[1]} giây`);
    L.push(`- Cần thấy: ${sh.show}`);
    if (sh.talkAbout?.length) {
      L.push('- Gợi ý nói (trả lời bằng lời của bạn, không đọc kịch bản):');
      for (const q of sh.talkAbout) L.push(`  - ${q}`);
    }
    L.push('');
  }
  L.push('## Quy tắc', '', ...s.rules.map((x) => `- ${x}`), '');
  L.push('## Sau khi quay', '', '1. Chép các clip vào thư mục `clips/` cạnh file này.', '2. Chạy: `pnpm core:shotlist --input request.json --clips clips` để tạo `request.filmed.json` từ các file có thật.', '3. Chạy: `pnpm core:generate --input request.filmed.json`.', '');
  return L.join('\n');
}

const VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i;
const AUDIO = /\.(m4a|mp3|wav|aac|ogg|opus|flac)$/i;
const IMAGE = /\.(jpe?g|png|webp|heic|avif)$/i;

/** Role from a file name: the shot-list names, plus common Vietnamese / English words. */
export function roleFromName(file: string): AssetRole | undefined {
  const t = new Set(slug(file.replace(/\.[^.]+$/, '')).split('-'));
  const any = (...w: string[]) => w.some((x) => t.has(x));
  if (any('unbox', 'unboxing', 'khui') || (t.has('mo') && t.has('hop'))) return 'unboxing';
  if (any('demo', 'use', 'using', 'test', 'dung', 'thu')) return 'demo';
  if (any('talk', 'talking', 'review', 'selfie', 'aroll')) return 'talking';
  if (any('closeup', 'close', 'detail', 'chitiet') || (t.has('can') && t.has('canh'))) return 'closeup';
  if (any('brand', 'shop')) return 'brand_clip';
  if (any('voice', 'giong', 'thuam')) return 'voice';
  if (any('front', 'hero', 'main')) return 'front';
  if (any('pack', 'packaging', 'box', 'hop')) return 'packaging';
  if (any('life', 'lifestyle')) return 'lifestyle';
  return undefined;
}

/**
 * Assets for the files that actually exist in `clipsDir` (paths relative to `baseDir`).
 * Shot-list files get the planned description; other files get a role from their name.
 */
export async function assetsFromFolder(clipsDir: string, baseDir: string, plan?: ShotList): Promise<AssetInput[]> {
  const files = (await readdir(clipsDir, { withFileTypes: true })).filter((d) => d.isFile() && !d.name.startsWith('.')).map((d) => d.name).sort();
  const out: AssetInput[] = [];
  const used = new Set<string>();
  for (const f of files) {
    const type = VIDEO.test(f) ? 'video' : AUDIO.test(f) ? 'audio' : IMAGE.test(f) ? 'image' : undefined;
    if (!type) continue;
    const stem = f.replace(/\.[^.]+$/, '');
    const bare = (x: string) => slug(x.replace(/\.[^.]+$/, '')).replace(/^\d+-/, '');
    const planned = plan?.shots.find((s) => s.file.replace(/\.[^.]+$/, '') === stem) ?? plan?.shots.find((s) => bare(s.file) === bare(stem));
    let id = slug(stem).slice(0, 60) || 'asset';
    while (used.has(id)) id += '-2';
    used.add(id);
    let rel = path.relative(baseDir, path.join(clipsDir, f)).split(path.sep).join('/');
    if (!rel.startsWith('.')) rel = `./${rel}`;
    out.push({ id, type, path: rel, role: planned?.role ?? roleFromName(stem), description: planned?.description ?? stem.replace(/[-_]+/g, ' ').slice(0, 300) });
  }
  return out;
}

/** Missing required shots (by role) given the files found. */
export function missingShots(plan: ShotList, assets: AssetInput[]): PlannedShot[] {
  const have = new Set(assets.map((a) => a.path.split('/').pop()!.replace(/\.[^.]+$/, '')));
  return plan.shots.filter((s) => s.required && !have.has(s.file.replace(/\.[^.]+$/, '')) && !(s.role === 'talking' ? assets.some((a) => a.role === 'talking') : s.role === 'demo' ? assets.some((a) => a.role === 'demo') : false));
}
