# ADR 0002: FFmpeg (+ Sharp/Pango layers) is the default renderer; HyperFrames is opt-in

Status: accepted (revisit after the macOS benchmark)

## Context
The spec proposes HyperFrames and asks to benchmark it against FFmpeg on an equivalent composition,
on a machine that may have 8 GB of RAM and no GPU.

## Evidence
`reports/engine-benchmark.md` (cloud Linux, 2 vCPU, 7.8 GB). Same IR, three runs each:
| Test | FFmpeg median / peak tree RSS | HyperFrames median / peak tree RSS |
|---|---|---|
| A 1 image 5 s 360x640 | 1.0 s / 109 MB | 9.5 s / 1436 MB |
| B 3 images 15 s 540x960 + voice + captions | 6.9 s / 197 MB | 23.9 s / 1502 MB |
| C 5 images 16.7 s 720x1280 full composition | 17.0 s / 401 MB | 34.9 s / 1728 MB |

FFmpeg is 2x-9.5x faster and uses 4x-13x less memory. Both renderers produce visually equivalent
frames from the same IR (mean grey-level difference 1-17 / 255 per scene). HyperFrames runs fully
offline (CSS animations, local fonts, Vietnamese) with a local Chrome. A first version of the
adapter used absolute animation delays and rendered blank scenes after scene 1 while "succeeding";
the benchmark now includes the automatic equivalence check that would have caught it.

## Decision
- Default renderer: `FfmpegRenderer`. Sharp/Pango rasterise each element once (cached PNG layers,
  same text engine used for measuring), FFmpeg animates them with overlay/scale/fade expressions,
  joins scenes with `xfade`, burns captions with libass, muxes the shared audio mix. Scene clips
  are cached by content hash, so a change re-renders only the scenes it touches.
- `HyperFramesRenderer` (`renderer: "hyperframes"`, optional dependency `hyperframes@0.10.1`): IR ->
  HTML/CSS from controlled templates only (no generated JavaScript), rendered with `--workers 1`,
  audio muxed afterwards. Selected only on request; falls back to FFmpeg with a warning.

## Trade-offs
FFmpeg expressions limit some effects (no per-line mask reveal: `text_reveal` is drawn as rise +
fade and reported). HyperFrames gives CSS freedom (blur, clip-path, richer typography) at several
times the render time and a Chrome process. Approximations of either renderer are listed in the
job report, never silent.
