# Hardware report (cloud Linux build sandbox, NOT the target Mac: run `pnpm core:doctor` on the Mac)

Generated 2026-11-30T13:44:22.830Z by `pnpm core:doctor`. Measured on this machine, nothing assumed.

| Item | Value |
|---|---|
| OS | linux Ubuntu 24.04.5 LTS (6.18.44-fc-v880) |
| CPU | Intel(R) Xeon(R) Processor @ 2.10GHz, 2 logical cores, x64 |
| RAM | 7.8 GB total, 7.3 GB available |
| Memory pressure | normal (linux-psi-some-avg10 = 0) |
| Swap used | 0 MB |
| Free disk (project) | 28.8 GB |
| Recommended profile | **LOW** |

## Tools

- node: v22.23.5
- pnpm: 10.28.0
- python3: Python 3.13.18
- uv: uv 0.11.32 (x86_64-unknown-linux-gnu)
- ffmpeg: ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers
- ffprobe: ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers
- ollama: not installed
- git: git version 2.43.0
- Chrome/Chromium: /usr/bin/google-chrome
- Ollama server: not reachable; models: none

## FFmpeg

| Encoder | Listed | Smoke test |
|---|---|---|
| libx264 | yes | pass (180 ms) |
| h264_videotoolbox | no | skipped |
| aac | yes | skipped |

libass: yes, freetype: yes, hwaccels: vdpau, cuda, vaapi, qsv, drm, opencl, vulkan

Filters: scale, overlay, zoompan, subtitles, ass, drawtext, fade, xfade, amix, adelay, sidechaincompress, loudnorm, alimiter, blackdetect, freezedetect, astats, tile, concat

## Voices

- vi-vais1000: installed (~79 MB, Dataset CC BY 4.0 (VAIS-1000); fine-tuned from Piper en_US lessac)
- vi-25hours: installed (~79 MB, Unknown (model card))
- vi-vivos: installed (~45 MB, CC BY-NC-SA 4.0 (VIVOS))

## What this machine can do

| Step | OK | Note |
|---|---|---|
| FFmpeg render (software x264) | yes | smoke test passed |
| FFmpeg hardware encode (VideoToolbox) | no | macOS only |
| Subtitles via libass | yes | ok |
| HyperFrames renderer (headless Chrome) | yes | chrome: /usr/bin/google-chrome |
| Local LLM planner (Ollama) | no | Ollama server not reachable on 127.0.0.1:11434 |
| Vietnamese TTS (sherpa-onnx Piper vi) | yes | voice installed |

## Limitations

- 8 GB RAM or less: run one heavy task at a time (LLM, then TTS, then render); keep LLM <= 1.7B parameters.

## Install plan

Needed (estimated 250 MB):
- Optional: Ollama + one small model (qwen3:1.7b ~1.4 GB) for natural-language planning

Not recommended on this machine:
- PyTorch / CUDA stacks (not needed: TTS runs on ONNX CPU)
- Diffusion text-to-video / image-to-video models (out of scope, too heavy)
- Docker Desktop (not needed for the core)
- Vision-language models on LOW profile
- LLMs above ~2B parameters
