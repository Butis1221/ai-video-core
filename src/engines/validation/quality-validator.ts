import path from 'node:path';
import sharp from 'sharp';
import type { QualityReport, QualityValidator } from '../../core/contracts/index.js';
import { validateProject, type VideoProject } from '../../core/domain/project.js';
import { unsupportedClaims, unsupportedNumbers, type Fact } from '../../core/domain/facts.js';
import { ensureDir, exists } from '../../infrastructure/filesystem/safe.js';
import { run } from '../../infrastructure/process/run.js';
import { ffprobe } from '../../providers/ffmpeg/probe.js';

type Check = QualityReport['technical'][number];

/**
 * Automated checks (ffprobe, decode, black/freeze/silence/clipping), factual checks against the
 * facts and frame extraction + contact sheet for visual review. It does not judge aesthetics:
 * everything a machine cannot judge is listed in `needsHumanReview`.
 */
export class FfmpegQualityValidator implements QualityValidator {
  /** Things the reviewer said that differ from the facts: shown to the human, never auto-fixed. */
  speechFlags: string[] = [];
  async validate(videoPath: string, project: VideoProject, opts: { outDir: string; requireAudio: boolean; signal?: AbortSignal }): Promise<QualityReport> {
    const technical: Check[] = [];
    const add = (name: string, ok: boolean, detail: string, severity: Check['severity'] = 'gate') => technical.push({ name, ok, detail, severity });
    const fps = project.canvas.fps;
    const expected = project.durationFrames / fps;

    if (!(await exists(videoPath))) {
      add('file exists', false, videoPath);
      return { ok: false, technical, factual: [], frames: [], needsHumanReview: [] };
    }
    add('file exists', true, videoPath);
    const p = await ffprobe(videoPath, opts.signal);
    add('container mp4', /mp4/.test(p.format), p.format);
    add('codec h264', p.video?.codec === 'h264', p.video?.codec ?? 'no video stream');
    add('pixel format yuv420p', p.video?.pixFmt === 'yuv420p', p.video?.pixFmt ?? '-');
    add('resolution', p.video?.width === project.canvas.width && p.video?.height === project.canvas.height, `${p.video?.width}x${p.video?.height} (expected ${project.canvas.width}x${project.canvas.height})`);
    add('fps', Math.abs((p.video?.fps ?? 0) - fps) < 0.05, `${p.video?.fps?.toFixed(3)} (expected ${fps})`);
    add('duration', Math.abs(p.durationSeconds - expected) <= Math.max(0.1, 2 / fps), `${p.durationSeconds.toFixed(3)} s (expected ${expected.toFixed(3)} s)`);
    if (opts.requireAudio) add('audio stream', !!p.audio, p.audio ? `${p.audio.codec} ${p.audio.sampleRate} Hz ${p.audio.channels}ch` : 'missing');
    else add('audio stream', true, p.audio ? `${p.audio.codec}` : 'none (not required)', 'warn');

    // Full decode: catches truncated / corrupt output.
    const dec = await run('ffmpeg', ['-hide_banner', '-v', 'error', '-i', videoPath, '-f', 'null', '-'], { signal: opts.signal, timeoutMs: 300_000, okCodes: [1] });
    add('decodes without errors', dec.code === 0 && !dec.stderr.trim(), dec.stderr.trim().slice(0, 200) || 'clean');

    // Black frames (outside intended fades) and frozen video.
    const transitionWindows = project.scenes.filter((s) => s.transitionOut).map((s) => [(s.startFrame + s.durationFrames - s.transitionOut!.durationFrames) / fps, (s.startFrame + s.durationFrames) / fps] as const);
    const vf = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', videoPath, '-vf', 'blackdetect=d=0.2:pix_th=0.04:pic_th=0.985,freezedetect=n=0.0008:d=2.5', '-an', '-f', 'null', '-'], { signal: opts.signal, timeoutMs: 300_000 });
    const blacks = [...vf.stderr.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    const badBlack = blacks.filter(([s, e]) => !transitionWindows.some(([ts, te]) => s >= ts - 0.05 && e <= te + 0.05));
    add('no unintended black frames', badBlack.length === 0, badBlack.length ? badBlack.map(([s, e]) => `${s.toFixed(2)}-${e.toFixed(2)}s`).join(', ') : `${blacks.length} black segment(s), all inside transitions`);
    const freezes = [...vf.stderr.matchAll(/freeze_start: ([\d.]+)[\s\S]*?freeze_end: ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    add('no long frozen video (>2.5 s)', freezes.length === 0, freezes.length ? freezes.map(([s, e]) => `${s.toFixed(2)}-${e.toFixed(2)}s`).join(', ') : 'none', 'warn');

    if (p.audio) {
      const af = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', videoPath, '-vn', '-af', 'volumedetect,silencedetect=n=-45dB:d=1.6', '-f', 'null', '-'], { signal: opts.signal, timeoutMs: 300_000 });
      const max = Number(/max_volume: (-?[\d.]+) dB/.exec(af.stderr)?.[1] ?? -99);
      const mean = Number(/mean_volume: (-?[\d.]+) dB/.exec(af.stderr)?.[1] ?? -99);
      add('no audio clipping', max < -0.05, `peak ${max} dB, mean ${mean} dB`);
      const narrations = project.audioTracks.filter((a) => a.kind === 'narration');
      const silences = [...af.stderr.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
      // Silence that overlaps a narration clip means a dropout inside speech.
      const dropouts = silences.filter(([s, e]) => narrations.some((n) => s < (n.startFrame + n.durationFrames) / fps - 0.2 && e > n.startFrame / fps + 0.2));
      add('no silence inside narration', dropouts.length === 0, dropouts.length ? dropouts.map(([s, e]) => `${s.toFixed(2)}-${e.toFixed(2)}s`).join(', ') : `${silences.length} pause(s) between clips`, narrations.length ? 'gate' : 'warn');
      if (narrations.length) {
        const lastEnd = Math.max(...narrations.map((n) => (n.startFrame + n.durationFrames) / fps));
        add('narration not cut at the end', lastEnd <= expected + 0.01, `last narration ends ${lastEnd.toFixed(2)} s / video ${expected.toFixed(2)} s`);
      }
    }

    const pv = validateProject(project);
    add('project timeline valid (assets, durations, overlaps, captions)', pv.ok, pv.ok ? `${pv.issues.length} warning(s)` : pv.issues.filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`).join('; '));
    for (const t of project.captionTracks) add('captions within video', t.cues.every((c) => c.endFrame <= project.durationFrames), `${t.cues.length} cues, ${t.granularity}-level timing`);

    const factual = this.factual(project);
    const frames = await this.frames(videoPath, project, opts.outDir, opts.signal);
    const contactSheet = await this.contactSheet(frames, project, path.join(opts.outDir, 'contact-sheet.jpg'));

    const needsHumanReview = [
      ...this.speechFlags,
      'Visual design quality and brand fit (agent can only inspect extracted frames)',
      'Voice naturalness and pronunciation (no automated listening test in this validator)',
      'Caption/voice synchronisation feel (timing is phrase-level, estimated from clip length)',
    ];
    const ok = technical.every((c) => c.ok || c.severity === 'warn') && factual.every((f) => f.ok);
    return { ok, technical, factual, frames, contactSheet, needsHumanReview };
  }

  /** Every on-screen and spoken text is checked against the facts. */
  factual(project: VideoProject): QualityReport['factual'] {
    const facts = project.meta.facts as Fact[];
    const out: QualityReport['factual'] = [];
    const texts: { where: string; text: string; refs: string[] }[] = [];
    for (const s of project.scenes) for (const e of s.elements) if (e.type === 'text') texts.push({ where: `${s.id}/${e.role}`, text: e.content, refs: e.factRefs });
    // Captions of real speech are the reviewer's own words: checked, but reported for human review
    // instead of failing the video.
    const speechTexts: { where: string; text: string }[] = [];
    for (const t of project.captionTracks)
      for (const c of t.cues) (t.source === 'speech' ? speechTexts : texts).push({ where: `caption@${(c.startFrame / project.canvas.fps).toFixed(1)}s`, text: c.text, refs: [] } as never);
    const allow = [String(Math.round(project.durationFrames / project.canvas.fps))];
    // Step / ordinal badges ("Bước 2") are not claims.
    const stepAllow = project.scenes.map((_, i) => String(i + 1));
    let numbersOk = true;
    let claimsOk = true;
    for (const t of texts) {
      const nums = unsupportedNumbers(t.text, facts, [...allow, ...stepAllow]);
      if (nums.length) {
        numbersOk = false;
        out.push({ name: `unsupported number in ${t.where}`, ok: false, detail: `"${t.text}" contains ${nums.join(', ')} which is not in the facts` });
      }
      const claims = unsupportedClaims(t.text, facts);
      if (claims.length) {
        claimsOk = false;
        out.push({ name: `unsupported claim in ${t.where}`, ok: false, detail: `"${t.text}": ${claims.join(', ')}` });
      }
    }
    for (const t of speechTexts) {
      const nums = unsupportedNumbers(t.text, facts, allow);
      const claims = unsupportedClaims(t.text, facts);
      if (nums.length || claims.length) this.speechFlags.push(`${t.where}: reviewer said "${t.text}" (${[...nums, ...claims].join(', ')}): check before publishing`);
    }
    out.unshift({ name: 'no numbers outside the facts (prices, specs)', ok: numbersOk, detail: `${texts.length} texts checked${speechTexts.length ? `; ${speechTexts.length} speech captions reviewed separately` : ''}` });
    out.splice(1, 0, { name: 'no invented discounts / reviews / experience claims', ok: claimsOk, detail: `${texts.length} texts checked` });
    const price = facts.find((f) => f.id === 'price');
    const priceEls = project.scenes.flatMap((s) => s.elements).filter((e) => e.type === 'text' && e.role === 'price');
    if (priceEls.length) out.push({ name: 'price shown exactly as provided', ok: !!price && priceEls.every((e) => e.type === 'text' && e.content === price.value), detail: `shown: ${priceEls.map((e) => (e.type === 'text' ? e.content : '')).join(', ')} / fact: ${price?.value ?? 'none'}` });
    const name = facts.find((f) => f.id === 'name');
    const nameRefs = project.scenes.flatMap((s) => s.elements).filter((e) => e.type === 'text' && e.factRefs.includes('name'));
    if (name && nameRefs.length) out.push({ name: 'product name spelled exactly', ok: nameRefs.some((e) => e.type === 'text' && e.content.includes(name.value)), detail: name.value });
    return out;
  }

  private async frames(video: string, project: VideoProject, outDir: string, signal?: AbortSignal) {
    const dir = await ensureDir(path.join(outDir, 'frames'));
    const fps = project.canvas.fps;
    const total = project.durationFrames / fps;
    const marks: { label: string; t: number }[] = [{ label: 'first', t: 0 }];
    for (const s of project.scenes) {
      const start = s.startFrame / fps;
      const end = (s.startFrame + s.durationFrames) / fps;
      const tag = `${s.id} ${s.layout}${s.purpose === 'price' ? ' (price)' : s.purpose === 'cta' ? ' (CTA)' : ''}`;
      marks.push({ label: `${tag} mid`, t: start + (end - start) * 0.62 });
      if (s.transitionOut) {
        const tt = s.transitionOut.durationFrames / fps;
        marks.push({ label: `${s.id} before transition`, t: end - tt - 0.05 }, { label: `${s.id}→next during`, t: end - tt / 2 });
      }
    }
    marks.push({ label: 'last', t: Math.max(0, total - 1 / fps) });
    const out: QualityReport['frames'] = [];
    for (const [i, m] of marks.entries()) {
      const file = path.join(dir, `${String(i).padStart(2, '0')}-${m.label.replace(/[^\w-]+/g, '_')}.jpg`);
      await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', m.t.toFixed(3), '-i', video, '-frames:v', '1', '-q:v', '3', file], { signal, timeoutMs: 60_000 });
      // Seeking to the very end can yield no frame: fall back to decoding the last 0.3 s.
      if (!(await exists(file))) await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-sseof', '-0.3', '-i', video, '-update', '1', '-q:v', '3', file], { signal, timeoutMs: 60_000 });
      if (!(await exists(file))) continue;
      out.push({ label: m.label, file, timeSeconds: Number(m.t.toFixed(3)) });
    }
    return out;
  }

  async contactSheet(frames: QualityReport['frames'], project: VideoProject, file: string) {
    if (!frames.length) return undefined;
    const tw = 270;
    const th = Math.round((tw * project.canvas.height) / project.canvas.width);
    const label = 26;
    const cols = Math.min(6, frames.length);
    const rows = Math.ceil(frames.length / cols);
    const tiles = await Promise.all(
      frames.map(async (f) => {
        const img = await sharp(f.file).resize(tw, th).toBuffer();
        const txt = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tw}" height="${label}"><rect width="${tw}" height="${label}" fill="#111"/><text x="6" y="17" font-family="DejaVu Sans, sans-serif" font-size="12" fill="#eee">${f.timeSeconds.toFixed(2)}s ${f.label.replace(/&/g, '&amp;').replace(/</g, '&lt;').slice(0, 34)}</text></svg>`);
        return sharp({ create: { width: tw, height: th + label, channels: 3, background: '#111' } })
          .composite([{ input: img, top: 0, left: 0 }, { input: txt, top: th, left: 0 }])
          .png()
          .toBuffer();
      }),
    );
    await sharp({ create: { width: cols * tw + (cols + 1) * 6, height: rows * (th + label) + (rows + 1) * 6, channels: 3, background: '#2a2a2a' } })
      .composite(tiles.map((b, i) => ({ input: b, left: 6 + (i % cols) * (tw + 6), top: 6 + Math.floor(i / cols) * (th + label + 6) })))
      .jpeg({ quality: 86 })
      .toFile(file);
    return file;
  }
}
