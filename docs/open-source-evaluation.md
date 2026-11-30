# Open-source evaluation

What was checked for each candidate, how it is used, and what was not verified. Versions pinned
in `package.json` / `pnpm-lock.yaml`. "Verified" = run in this project; "documented" = read from
the project page; "not verified" = could not be tested here.

| Candidate | Licence (code) | Model / data licence | Used? | Evidence and reason |
|---|---|---|---|---|
| **FFmpeg** (system binary, tested 6.1.1 Linux) | LGPL/GPL depending on build (Ubuntu build is `--enable-gpl` with libx264) | n/a | **Yes, default renderer + audio + validation** | Verified: smoke encode, xfade, libass, loudnorm, blackdetect/freezedetect. Invoked as a separate process (not linked). Bundling a GPL build in a commercial package brings GPL obligations for that binary. |
| **HyperFrames** `hyperframes@0.10.1` | Apache-2.0 | n/a | **Yes, opt-in renderer** | Verified: renders our IR -> HTML/CSS offline with Chrome for Testing, CSS animations, local fonts, Vietnamese. Needs Node >= 22.19 and Chrome (~256 MB per worker per its CLI help). Slower than FFmpeg in our benchmark (`reports/engine-benchmark.md`). Its default project template loads GSAP from a CDN, so we do not use the template; we generate CSS animations. |
| **Sharp** `0.35.6` | Apache-2.0 (bundled libvips LGPL-3.0, dynamically linked prebuilt) | n/a | **Yes** | Verified: EXIF rotate, resize, alpha trim, dHash, dominant colour, Pango text rendering with font files (Vietnamese shaping OK), SVG shapes. |
| **sherpa-onnx** `sherpa-onnx-node@1.13.8` | Apache-2.0 (onnxruntime MIT) | per voice, see licence inventory | **Yes, default TTS** | Verified: Piper vi voices offline on CPU, RTF ~0.1, ~200 MB. 2.x removed the built-in espeak phonemizer (segfault on our test), hence the pin. Also used (benchmark only) for an offline Vietnamese ASR round-trip. |
| **VieNeu-TTS** | Apache-2.0 (repo) | Weights terms not stated on the repo page; v4 is proprietary/API only | **Adapter only, not verified** | Documented: `pip install vieneu` is CPU / torch-free; v3 Turbo 48 kHz, Nano ~282 MB 24 kHz; RTF ~0.5 on a 12th-gen i5. Weights come from Hugging Face, not reachable from the build sandbox. Sidecar adapter `scripts/vieneu_tts.py` is opt-in (`AVC_ENABLE_VIENEU=1`) for the Mac. |
| **Ollama** | MIT | model-specific (Qwen3: Apache-2.0) | **Yes, optional planner** | Verified against a fake server in tests (structured `format`, `num_ctx`, `keep_alive:0`, retries). Real model quality not verified: registry not reachable from the sandbox. Run `--planner llm` on the Mac. |
| **MoneyPrinterTurbo** | MIT | n/a | No (studied) | Documented: Python 3.11+ app; its default TTS is Edge TTS (Microsoft online service) and default subtitles use Edge timestamps; stock footage from Pexels/Pixabay; local Whisper is ~1.6-3 GB. Its pipeline ideas (script -> voice -> subtitles -> compose) match ours, but its defaults depend on online services, which conflicts with local-first and "no unofficial APIs"; reusing its modules would pull a Python/MoviePy stack for little gain. |
| **Editly** | MIT | n/a | No | Documented: declarative Node + ffmpeg editor; needs headless-gl native build. Overlaps with our FFmpeg renderer while adding native GL dependencies; no release cadence visible. |
| **Whisper.cpp** | MIT | Whisper MIT | No | Not needed: TTS clip lengths give phrase timing (ADR 0005). Keep for word-level captions on user-supplied narration. |
| **Rembg** | MIT | per model; its default `bria-rmbg` (~1 GB) requires a paid agreement for commercial use | No | Background removal is P1. If added, use a model with clear terms (e.g. u2net / isnet, licences to check) and keep originals. Cut-out PNGs are already supported (alpha kept, trimmed). |
| **Motion Canvas** | MIT | n/a | No | Programmatic TS animation, browser-rendered like HyperFrames; no advantage for our declarative IR. |
| **Remotion** | Source-available; company licence needed for companies over 3 people | n/a | No | Not open source for most commercial users. |
| **Zod** `3.25.x`, **Vitest**, **tsx**, **TypeScript** | MIT / MIT / MIT / Apache-2.0 | n/a | Yes | Standard tooling. |

GitHub stars were not used as a quality signal. Things to re-check before production: licence of the
voice weights used commercially, FFmpeg build licence if it is redistributed, Chrome licence if
bundled.
