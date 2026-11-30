# Architecture

```
request.json ──► VALIDATING_INPUT ─► CHECKING_RESOURCES ─► PROCESSING_ASSETS
 (prompt,         Zod + magic bytes    disk reserve, RAM      Sharp: EXIF, trim cut-outs,
  images,         + path sandbox       pressure snapshot      dHash dupes, dominant colour
  information,
  preferences)
        ─► GENERATING_CREATIVE_PLAN ─► GENERATING_STORYBOARD ─► GENERATING_VOICE
           TemplatePlanner | Ollama     fact guard (numbers,       normalizeVi -> sherpa-onnx
           (structured JSON, retries,   claims), asset ids         Piper vi (cached per line)
            unload)                                                 | VieNeu | say | user audio
        ─► ALIGNING_TIMELINE ─► GENERATING_CAPTIONS ─► BUILDING_COMPOSITION ─► RENDERING ─► VALIDATING_OUTPUT
           audio-first frames     phrase cues from        layout engine (Pango    FFmpeg (default)   ffprobe, decode,
           (never cut speech)     measured clips          fit) + style tokens     | HyperFrames      black/freeze/silence,
                                                          -> VideoProject IR                         clipping, facts, frames,
                                                                                                     contact sheet
```

## Modules (`src/`)
| Folder | Responsibility | Key files |
|---|---|---|
| `core/contracts` | Engine interfaces: `CreativePlanner`, `VoiceProvider`, `VideoRenderer`, `QualityValidator`, `AssetProcessor`, `StyleResolver`, `CaptionProvider`, `ResourceManager` | `index.ts` |
| `core/domain` | Schemas (Zod, versioned): request, facts, creative plan, storyboard, VideoProject IR + validation | `request.ts`, `facts.ts`, `storyboard.ts`, `project.ts` |
| `core/pipeline` | Stage orchestration, checkpoints, cache, retry, cancel, report; composition builder | `pipeline.ts`, `compose.ts` |
| `core/config` | Hardware profiles LOW / BALANCED / HIGH / CUSTOM | `profiles.ts` |
| `engines/planner` | Intent extraction, asset matching (roles + description semantics), copy kits, template + LLM planners | `intent.ts`, `assets-match.ts`, `copy.ts`, `template-planner.ts`, `llm-planner.ts` |
| `engines/layout` | Layout per scene type, Pango text fitting (no overflow), vertical balance, safe area | `layouts.ts`, `text.ts` |
| `engines/style` | Design tokens and the three presets; restyle | `presets.ts`, `restyle.ts` |
| `engines/voice` | Vietnamese normalisation, audio-first timeline | `normalize-vi.ts`, `timeline.ts` |
| `engines/captions` | Phrase split / timing, ASS (libass metrics-aware) and SRT | `captions.ts` |
| `engines/assets` | Validation + normalisation of images | `asset-processor.ts` |
| `engines/validation` | Output quality gates and contact sheet | `quality-validator.ts` |
| `providers/*` | FFmpeg renderer (layers, motion, audio mix, probe), HyperFrames adapter, sherpa TTS + voice registry, macOS say, VieNeu sidecar, Ollama client | |
| `infrastructure/*` | Subprocess runner (arg arrays, process groups, timeout, cancel, RSS sampling), safe filesystem (sandbox, atomic writes, hashes), logging, doctor | |

Business logic never calls FFmpeg or Ollama directly: only providers do, through `run()` / the Ollama client.

## Data flow guarantees
- **Facts:** `information` is flattened into fact ids (`name`, `price`, `feature:0`...). Planners
  reference facts by id; the price on screen is the literal fact value; every on-screen / spoken /
  caption text is checked for numbers and claims not present in the facts (storyboard stage and
  output validation).
- **Images:** Level 1 (dimensions, alpha, orientation, colour, duplicates) + Level 2 (user role and
  description, matched to scene text). No vision model on LOW: the planner says so instead of
  pretending to see the images.
- **Timing:** integer frames everywhere; transitions overlap and are part of the total; narration
  defines minimum scene length.
- **Editability:** every stage output is a JSON file in the job folder; edits are detected by hash and
  reused (see ADR 0006). TTS cache by normalised text means visual changes never re-synthesise speech.

## Job folder
```
workspace/<job-id>/
  request.json  request.source.json  manifest.json  facts.json
  assets/        analysis.json + normalised images + thumbnails
  creative-plan.json  storyboard.json  timeline.json  project.json
  audio/         per-scene WAV (cache) + narration.json + mix
  captions/      captions.json, .srt, .ass
  composition/   ffmpeg/{layers,scenes,audio,captions.ass} | hyperframes/hf-project/index.html
  output/        final.mp4  thumbnail.jpg  contact-sheet.jpg  frames/  quality.json  render.json
  logs/          pipeline.jsonl  resources-start.json
  report.json
```
