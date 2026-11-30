# Final report: AI Video Generation Core (POC)

Status: **core working end to end**: request JSON → plan → Vietnamese voice → captions → layout →
MP4 → automated validation, with editable stage files and re-render without LLM/TTS.
Originally built and measured in a cloud Linux sandbox (2 vCPU, 7.8 GB RAM, no GPU). See the macOS verification below for target-machine results and limitations.

## macOS arm64 verification (2026-11-30)

Apple M1, 16 GB RAM, Node 22.23.2 and pnpm 10.28.0 via Corepack: typecheck and 76/76 tests passed using a temporary FFmpeg 6.0 build with libass. The installed Homebrew FFmpeg 8.1.1 lacks libass and cannot render captions; the temporary build advertises `--enable-nonfree` and is not a recommended commercial or distribution solution. A redistributable FFmpeg build with libass remains needed. VideoToolbox smoke encoding passed. Vietnamese sherpa TTS and ASR and ONNX Runtime Web face inference ran locally. The dubbed fixture was rejected (`ratio=0.49`, `correlation=-0.169`, face coverage 100%); the rendered contact sheet was inspected and showed a duplicate price caption. A real synced talking clip and real person-product interaction remain unverified. Ollama had no local models; its planner was not verified.

Nine pipeline benchmark runs completed: median premium 8.601 s, energetic 7.956 s, minimal 6.110 s; see `mac-pipeline-benchmark.json`. The numbers are for the temporary FFmpeg build and this machine only. Voice commercial licensing remains unclear. Face and lip motion detection do not establish that a person touches the correct product: roles and descriptions are user-supplied metadata, not visual proof.

## Milestones
| # | Milestone | Result |
|---|---|---|
| M0 | Hardware audit | `core:doctor`: OS/CPU/RAM/pressure/swap/disk, tool versions, FFmpeg encoders with real smoke encodes (VideoToolbox on macOS), filters, libass, Chrome, Ollama models, voices, profile, limitations, install plan → `reports/hardware-report.*` (cloud run in `reports/cloud-linux/`). |
| M1 | FFmpeg smoke test | Done (Test A: 1.0 s render). |
| M2 | HyperFrames comparison | Done: same IR, Test A/B/C × 3 runs + visual equivalence. FFmpeg default, HyperFrames opt-in (ADR 0002). |
| M3 | Manual JSON → MP4 | Done before any LLM work (commit "M3"). |
| M4 | Asset processing | Magic bytes, limits, EXIF, normalisation, cut-out trim, dHash duplicates, dominant colour, cache. |
| M5 | Template planner | Intent cues (vi/en), content-type structures, style-aware scenes, narration word budget, fact-only copy, Level-2 image matching with optimal assignment. |
| M6 | Local LLM planner | Ollama structured output + fact guard + retries + unload, fallback = DEGRADED. Tested against a fake server; **real model quality not verified**. |
| M7 | Voice | sherpa-onnx Piper vi (default), VieNeu sidecar (not verified), macOS say, user narration, silent. Vietnamese normaliser. |
| M8 | Captions + timeline | Audio-first timeline (never cuts speech), phrase captions (ASS + SRT), font-metric-correct sizes. |
| M9 | Styles | premium / energetic / minimal tokens + 10 layouts + 8 entrance and 6 image motions + 5 transitions. |
| M10 | End-to-end | `core:generate`; 5 sample videos in `samples/`. |
| M11 | Cache, retry, cancel, resources | Stage checkpoints with input hashes, edit detection, per-line TTS cache, stage timeouts, retry of transient errors only, cancel kills process groups, disk reserve, temp cleanup, atomic output. |
| M12 | Quality validation | ffprobe/decode/black/freeze/silence/clipping/fact gates, frames + contact sheet, scorecard (automated part). |
| M13 | Benchmarks + docs | `reports/engine-benchmark.md`, ADRs, README, AGENTS.md, licence inventory. |

## Measured (cloud sandbox; all numbers from `reports/*.json`)
- Full pipeline, 15 s 720x1280, voice + captions, 3 runs per style: median **14.8-22.3 s**, slowest
  22.8 s (target < 5 min). Render stage median 8.3-15.1 s (target < 180 s). Peak render process
  tree 442-706 MB. Swap delta 0. Output 0.5-1.2 MB.
- Renderers: FFmpeg 1.0 / 6.9 / 17.0 s vs HyperFrames 9.5 / 23.9 / 34.9 s (Test A/B/C), peak
  109-401 MB vs 1436-1728 MB.
- Voice vi-vais1000: RTF ~0.1 on 2 threads, ~200 MB; ASR round-trip CER 0 on Vietnamese and price
  sentences, ~0.23 on sentences with English brand words (measured before the "Bluetooth" lexicon tweak).
- Tests: 54/54 pass (`reports/test-results.md`), ~70 s including e2e renders.
- Install: node_modules 282 MB (HyperFrames + its dependencies ≈ 124 MB of it, optional), voice 79 MB.

## Deliverables (spec §22)
| # | Item | Where |
|---|---|---|
| 1-2 | Source + lockfile | `src/`, `pnpm-lock.yaml` |
| 3-4 | README, AGENTS.md | root |
| 5 | Hardware report | `reports/cloud-linux/hardware-report.md` (Mac: pending, `pnpm core:doctor`) |
| 6 | Open-source evaluation | `docs/open-source-evaluation.md` |
| 7 | Engine benchmark | `reports/engine-benchmark.md` (+ `.json`, `voice-benchmark.json`, `pipeline-benchmark.json`) |
| 8-9 | Architecture, ADRs | `docs/architecture.md`, `docs/adr/0001-0008` |
| 10-11 | Schemas | `schemas/*.schema.json` (generated from Zod: `npx tsx scripts/export-schemas.ts`) |
| 12-13 | Sample requests, editable projects | `fixtures/*/request*.json`, `samples/*/{storyboard,project}.json` (+ media, re-renderable) |
| 14-15 | Tests + results | `tests/`, `reports/test-results.md` |
| 16-17 | MP4s + contact sheets | `samples/{premium,energetic,minimal,app,edu}/` |
| 18 | Resource usage | `reports/engine-benchmark.md`, per-job `report.json` |
| 19 | Known limitations | below + `reports/quality-review.md` |
| 20 | Licences | `docs/license-inventory.md`, `THIRD_PARTY_NOTICES.md` |
| 21 | Recommendations | below |

## v3: filmed reviews (ADR 0010)
- `pnpm core:shotlist` writes a Vietnamese filming plan (talking hook, unboxing, one hands-on demo per
  feature, close-up, talking review) and, with `--clips`, a request built from the filmed files.
- Lip-sync gate (YuNet + onnxruntime-web): the fixture's dubbed "talking" clip measured ratio 0.46,
  correlation −0.19 → `not_synced`; it is no longer shown, its audio becomes voice-over (e2e test).
  ~3 s per 17 s clip on the cloud CPU. **Positive threshold not verified on real talking footage.**
- A-roll cover crops follow the detected face; warnings when nobody is on camera or no hands-on clip.
- Tests: 76/76 (`pnpm test`).

## Known limitations
0. **Lip-sync acceptance of real footage is not verified** (no real talking clip available yet). The
   first real clips must be checked: `workspace/<job>/assets/analysis.json` → `media[].lipSync`.
1. **Not run on the Mac yet.** Hardware report, VideoToolbox, sherpa-onnx darwin-arm64, Ollama and
   macOS `say` paths are implemented but unverified there.
2. **LLM planner quality unverified** with a real model (sandbox could not reach the Ollama registry).
   Jobs without a usable LLM are DEGRADED (template planner), which is honest but limits free-form prompts.
3. **Default voice licence unclear for commercial use** (vais1000 fine-tuned from lessac). VieNeu not benchmarked.
4. English loanwords in Vietnamese narration are the weakest part of the voice (lexicon-based).
5. Captions are phrase-level estimates, not word-aligned.
6. Visual weaknesses listed in `reports/quality-review.md` (small image in feature scenes, plain hooks
   for app/edu). Fixture images are synthetic; real product photos untested.
7. No background removal, no vision model, no English voice bundled, no music library (by design / P1).
8. `text_reveal` is an approximation in both renderers (rise + fade, reported).

## Recommendations / next steps
0. Film one real review with `shotlist.md` (phone, own voice, hands on the product), run it, and
   calibrate the lip-sync thresholds from its `lipSync` numbers.
1. On the Mac: `pnpm install && pnpm core:models install vi-vais1000 && pnpm core:doctor && pnpm test &&
   pnpm core:benchmark` and commit the reports; then `--planner llm --model qwen3:1.7b` (and 4b if
   RAM allows) on the three product prompts to measure Vietnamese copy quality and JSON validity.
2. Human review of the 5 samples with the scorecard; listen for pronunciation and fix the lexicon.
3. Replace the fixtures with 3-5 real product photos per product (marketplace style) and review.
4. Decide the commercial voice: verify VieNeu weights' licence and benchmark it with the existing
   ASR round-trip; or record / license a Vietnamese voice.
5. P1 next: scene-level preview UI, per-scene regenerate, background removal with a clearly licensed
   model, English voice, layout polish for feature scenes.
