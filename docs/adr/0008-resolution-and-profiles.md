# ADR 0008: Hardware profiles and default output

Status: accepted

LOW (<= 8.5 GB RAM or <= 4 cores): concurrency 1, 24 fps, draft 360x640, final 720x1280 (benchmark
showed 15 s at 720p rendering well under the 180 s target), LLM context 2048, no vision model.
BALANCED / HIGH raise fps, context and allow 1080x1920. `core:doctor` recommends one from measured
RAM / cores; the benchmark numbers in `reports/` justify the defaults. Output: MP4, H.264 High,
yuv420p, AAC 48 kHz, +faststart, 9:16 by default. VideoToolbox is used on macOS only after a real
encode smoke test passes, otherwise libx264.
