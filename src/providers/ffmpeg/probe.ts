import { run } from '../../infrastructure/process/run.js';

export interface ProbeResult {
  durationSeconds: number;
  format: string;
  sizeBytes: number;
  video?: { codec: string; width: number; height: number; fps: number; pixFmt: string; frames?: number; profile?: string };
  audio?: { codec: string; sampleRate: number; channels: number; durationSeconds?: number };
}

const rate = (r?: string) => {
  if (!r) return 0;
  const [a, b] = r.split('/').map(Number);
  return b ? a! / b : a!;
};

export async function ffprobe(file: string, signal?: AbortSignal): Promise<ProbeResult> {
  const r = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 30_000, signal });
  const j = JSON.parse(r.stdout) as { format: { duration?: string; format_name: string; size?: string }; streams: Record<string, string | number>[] };
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio');
  return {
    durationSeconds: Number(j.format.duration ?? 0),
    format: j.format.format_name,
    sizeBytes: Number(j.format.size ?? 0),
    video: v
      ? { codec: String(v.codec_name), width: Number(v.width), height: Number(v.height), fps: rate(String(v.avg_frame_rate || v.r_frame_rate)), pixFmt: String(v.pix_fmt), frames: v.nb_frames ? Number(v.nb_frames) : undefined, profile: v.profile ? String(v.profile) : undefined }
      : undefined,
    audio: a ? { codec: String(a.codec_name), sampleRate: Number(a.sample_rate), channels: Number(a.channels), durationSeconds: a.duration ? Number(a.duration) : undefined } : undefined,
  };
}

export async function audioDuration(file: string) {
  const p = await ffprobe(file);
  return p.audio?.durationSeconds ?? p.durationSeconds;
}
