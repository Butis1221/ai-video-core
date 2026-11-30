# ai-video-core

Local-first AI video generation core: **prompt + images + information → MP4**, on a modest laptop,
without paid APIs. First use case: affiliate / TikTok Shop product videos; the same core makes
app introductions, explainers and short stories.

```
pnpm core:generate --input fixtures/product-demo/request.premium.json
→ workspace/<job>/output/final.mp4  (720x1280, H.264/AAC, Vietnamese voice + captions)
```

What it does, in order: validates the request and images, analyses the images, plans the video
(intent → scene structure → script built only from the provided facts), synthesises Vietnamese
narration locally, aligns the timeline to the measured audio, lays out every scene with design
tokens, renders, then checks the result (decode, duration, black frames, audio clipping, invented
numbers or claims) and writes a contact sheet for review. Every stage's output is a JSON file you
can edit; re-running reuses everything that did not change.

## Review mode (real people, real words) — v2
When the request contains clips or recordings (or `information.reviewNotes`, or
`contentType: "product_review"`), the video is built around the reviewer:

| You provide | The core does |
|---|---|
| A clip of you talking about the product (`"role": "talking"`) | Transcribes it offline, drops fillers / retakes / long pauses (jump cuts with punch-in), keeps the hook, the price and your conclusion if it is too long |
| Product clips (unboxing, demo, close-up, shop/brand footage) and photos | Picks the sharpest window of each clip and cuts it in when your sentence talks about it |
| A voice memo instead of a talking clip (`"type": "audio"`) | Same spine; visuals are all clips / photos |
| Only written notes (`information.reviewNotes`) | Reads your notes in one continuous synthetic take (reported; record your voice for a natural result) |
| Facts (`name`, `price`, `features`) | Name hook, price tag when you say the price, feature labels on matching footage, end card with price + CTA, word-by-word captions |

### Filming a real review (recommended)
The video is only as real as the footage: a person must talk on camera with their own voice and
handle the product. The core plans the shoot and checks the result:

```bash
pnpm core:models install vi-zipformer        # offline Vietnamese speech recognition (~75 MB)
pnpm core:models install face                # YuNet face detector (0.2 MB) for lip-sync checks + face framing
pnpm core:shotlist --input my-product/request.json            # -> my-product/shotlist.md (kịch bản quay)
# film the clips on a phone, copy them to my-product/clips/
pnpm core:shotlist --input my-product/request.json --clips clips   # -> request.filmed.json, lists missing shots
pnpm core:generate --input my-product/request.filmed.json
```
A "talking" clip whose mouth does not move with its voice (dubbed / voice-over) is never shown as
the reviewer on camera: its audio becomes voice-over and a warning says why (ADR 0010).

```bash
pnpm core:generate --input fixtures/review-demo/request.json   # test fixture (dubbed clip: rejected as on-camera)
```
Human review: fix a misheard word in `workspace/<job>/spine.json` (or swap a B-roll in `edit.json`)
and run `pnpm core:generate --job <job> --from BUILDING_COMPOSITION` (or `--from ALIGNING_TIMELINE`).
`fixtures/review-demo` is a **test** made of CC BY sample footage and a synthetic voice; it is not a review.

## Requirements
- Node.js >= 20 (>= 22.19 for the optional HyperFrames renderer), pnpm
- FFmpeg + FFprobe with libx264, libass, libfreetype (`brew install ffmpeg` / `apt install ffmpeg`)
- ~400 MB disk (node_modules ~280 MB incl. the optional HyperFrames, voice ~80 MB)
- Optional: Ollama + a small model (`qwen3:1.7b`) for natural-language planning; Chrome for HyperFrames
- Review mode: the speech recognition model (`pnpm core:models install vi-zipformer`)

## Setup
```bash
pnpm install
pnpm core:models install vi-vais1000   # Vietnamese voice (~80 MB, from the sherpa-onnx GitHub release)
pnpm core:doctor                       # writes reports/hardware-report.{json,md}, recommends a profile
pnpm test                              # 54 tests incl. end-to-end renders (~1 min)
```

## Commands
| Command | What it does |
|---|---|
| `pnpm core:doctor` | Hardware + tools audit (real encoder smoke tests, VideoToolbox on macOS), profile recommendation |
| `pnpm core:models [list \| install <voice>]` | Local voices and their licences |
| `pnpm core:generate --input <request.json> [--job id] [--profile LOW] [--quality draft\|final] [--planner auto\|template\|llm] [--model qwen3:1.7b] [--renderer ffmpeg\|hyperframes]` | Full pipeline |
| `pnpm core:generate --job <id> --from <STAGE>` | Re-run from a stage (e.g. `RENDERING`) |
| `pnpm core:restyle --job <id> --style energetic` | New look, same script and same voice clips (no LLM, no TTS) |
| `pnpm core:render --job <id>` | Re-render after editing `workspace/<id>/project.json` |
| `pnpm core:preview --project <project.json> [--scene scene-02] [--html]` | Fast draft / one scene / HTML composition |
| `pnpm core:validate --video <mp4> --project <project.json>` | Quality checks + contact sheet |
| `pnpm core:benchmark renderers 3 \| voice \| pipeline 3` | Measured benchmarks → `reports/engine-benchmark.md` |

Ctrl-C cancels: subprocesses are killed, temp files removed, the job is marked `CANCELLED`.

## Request
```json
{
  "prompt": "Tạo video quảng cáo tai nghe phong cách cao cấp, giọng nữ, nhịp nhanh.",
  "contentType": "product_marketing",
  "language": "vi-VN",
  "durationSeconds": 15,
  "aspectRatio": "9:16",
  "assets": [{ "id": "front", "type": "image", "path": "./assets/front.jpg", "description": "Mặt trước sản phẩm", "role": "front" }],
  "information": { "name": "Wireless Headphone A01", "price": "399.000 VND", "features": ["Bluetooth", "Thiết kế gập gọn", "Đệm tai mềm"] },
  "preferences": { "voice": "female", "captions": true, "music": false, "platform": "tiktok" }
}
```
- `prompt` = creative intent; `information` = the only source of facts; `assets` = real images
  (JPG/PNG/WebP; paths relative to the request file and not allowed outside its folder);
  `preferences` = explicit constraints (they win over the prompt, with a warning).
- `contentType`: `product_marketing | app_intro | educational | storytelling | social | generic`.
  Non-product types never get a price or a shopping call to action.
- Schemas: `schemas/video-generation-request.schema.json`, `schemas/video-project.schema.json`.
- Samples: `fixtures/product-demo/request.{premium,energetic,minimal}.json`, `fixtures/app-demo`, `fixtures/edu-demo`.

## Outputs
`workspace/<job>/`: `creative-plan.json`, `storyboard.json`, `project.json` (the editable source of
truth), `audio/`, `captions/` (`.srt`, `.ass`), `output/final.mp4`, `thumbnail.jpg`,
`contact-sheet.jpg`, `report.json` (status, degraded reasons, warnings, per-stage time and peak
memory, quality gates, automated part of the scorecard).

Job status is `COMPLETED`, `DEGRADED` (finished, but something requested could not be done:
e.g. no LLM → template planner, no TTS → silent preview; the reason is in the report), `FAILED`
or `CANCELLED`.

## Profiles (from `core:doctor`)
| | LOW (≤ 8 GB) | BALANCED | HIGH |
|---|---|---|---|
| Final / draft | 720x1280 / 360x640 | 720x1280 / 540x960 | 1080x1920 / 540x960 |
| fps | 24 | 30 | 30 |
| LLM ctx | 2048 | 4096 | 8192 |
| Concurrency | 1 | 1 | 2 render |

## Documentation
- `docs/architecture.md`, `docs/adr/` (decisions with evidence), `AGENTS.md` (for the next agent)
- `docs/open-source-evaluation.md`, `docs/license-inventory.md` / `THIRD_PARTY_NOTICES.md`
- `docs/voice.md` (voices, VieNeu, macOS)
- `reports/`: hardware report, engine/voice/pipeline benchmarks, test results, quality review, final report
- `docs/SPEC.md`: the original brief

## Licence notes (read before commercial use)
The default Vietnamese voice (`vi-vais1000`) has an unclear commercial status (see
`docs/license-inventory.md`). FFmpeg builds with libx264 are GPL when redistributed. Fixture images
are synthetic illustrations, not product photos.

### Render a verified hands-on example

The bottle example uses three visually inspected intervals from one Intel IoT DevKit recording.
Each interval has a source timestamp and an action label. The builder checks the recording's SHA-256
before rendering. These selections are editorial annotations. New products need their own inspected
footage and timings. The Vietnamese synthetic voice describes visible actions.

With the vi-vais1000 voice installed, run from the repository root:

```sh
mkdir -p workspace/hands-on
curl -fL https://raw.githubusercontent.com/intel-iot-devkit/sample-videos/master/bottle-detection.mp4 -o workspace/hands-on/source.mp4
node --import tsx scripts/hands-on.ts fixtures/hands-on/bottles.json workspace/hands-on/source.mp4 workspace/hands-on
pnpm core:render --project workspace/hands-on/project.json
pnpm core:validate --project workspace/hands-on/project.json --video workspace/hands-on/output/final.mp4
```

Source: [Intel IoT DevKit sample videos](https://github.com/intel-iot-devkit/sample-videos/blob/master/bottle-detection.mp4),
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The edit crops and trims the recording and adds text and narration.
