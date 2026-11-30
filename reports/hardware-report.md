# Hardware report

Generated 2026-11-30T15:57:19.234Z by `pnpm core:doctor`. Measured on this machine, nothing assumed.

| Item | Value |
|---|---|
| OS | darwin 27.2.1 (27.2.0) |
| CPU | Apple M1, 8 logical cores, arm64 |
| RAM | 16.0 GB total, 2.9 GB available |
| Memory pressure | normal (macos-memory_pressure-free-percent = 37) |
| Swap used | 2866 MB |
| Free disk (project) | 22.3 GB, Data volume 22.3 GB |
| Recommended profile | **BALANCED** |

## Tools

- node: v22.23.2
- pnpm: not installed
- python3: Python 3.9.6
- uv: uv 0.12.4 (77803aa22 2026-08-13 aarch64-apple-darwin)
- ffmpeg: ffmpeg version 6.0 Copyright (c) 2000-2023 the FFmpeg developers
- ffprobe: ffprobe version 8.1.1 Copyright (c) 2007-2026 the FFmpeg developers
- ollama: Warning: could not connect to a running Ollama instance
- git: git version 2.39.5 (Apple Git-154)
- Chrome/Chromium: /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
- Ollama server: not reachable; models: none

## FFmpeg

| Encoder | Listed | Smoke test |
|---|---|---|
| libx264 | yes | pass (69 ms) |
| h264_videotoolbox | yes | pass (244 ms) |
| aac | yes | skipped |

libass: yes, freetype: yes, hwaccels: videotoolbox

Filters: scale, overlay, zoompan, subtitles, ass, drawtext, fade, xfade, amix, adelay, sidechaincompress, loudnorm, alimiter, blackdetect, freezedetect, astats, tile, concat

## Voices

- vi-vais1000: installed (~79 MB, Dataset CC BY 4.0 (VAIS-1000); fine-tuned from Piper en_US lessac)
- vi-25hours: not installed (~79 MB, Unknown (model card))
- vi-vivos: not installed (~45 MB, CC BY-NC-SA 4.0 (VIVOS))

## What this machine can do

| Step | OK | Note |
|---|---|---|
| FFmpeg render (software x264) | yes | smoke test passed |
| FFmpeg hardware encode (VideoToolbox) | yes | smoke test passed |
| Subtitles via libass | yes | ok |
| HyperFrames renderer (headless Chrome) | yes | chrome: /Applications/Google Chrome.app/Contents/MacOS/Google Chrome |
| Local LLM planner (Ollama) | no | Ollama server not reachable on 127.0.0.1:11434 |
| Vietnamese TTS (sherpa-onnx Piper vi) | yes | voice installed |

## Limitations

- none detected

## Install plan

Needed (estimated 250 MB):
- Optional: Ollama + one small model (qwen3:1.7b ~1.4 GB) for natural-language planning

Not recommended on this machine:
- PyTorch / CUDA stacks (not needed: TTS runs on ONNX CPU)
- Diffusion text-to-video / image-to-video models (out of scope, too heavy)
- Docker Desktop (not needed for the core)
- Vision-language models on LOW profile

## Verification context

This report used Node 22.23.2 and a temporary, project-external FFmpeg 6.0 build with libass;
the installed Homebrew FFmpeg 8.1.1 lacks `ass`, `subtitles`, and `drawtext`. The temporary
build advertises `--enable-nonfree`; it is for local verification only, not a recommended
commercial or distribution solution. Corepack ran pnpm 10.28.0; the `pnpm: not installed`
entry above reflects the doctor's direct executable probe, not the Corepack result. The JSON
report redacts the project path. Ollama was subsequently reachable but had no local models.
