# AGENTS.md: working on ai-video-core

Read `docs/architecture.md` and `docs/adr/` first. The original product brief is in
`docs/SPEC.md`; it wins over this file when they disagree.

## Ground rules
- English for code, comments, commits and docs. Commit messages: short outcome sentence.
- Never fabricate benchmark numbers or test results. Measure with `pnpm core:benchmark` /
  `pnpm test`; if a metric cannot be measured, write "not verified".
- Never claim a video is good from the JSON: render it, then look at
  `workspace/<job>/output/contact-sheet.jpg` (and frames). Aesthetics and voice need human review.
- Facts come only from `request.information`. Do not add copy with numbers, discounts, reviews,
  warranties or experience claims; `unsupportedNumbers` / `unsupportedClaims` must stay green.
- LLM output is data: enums + short strings, validated. Never execute model-generated code.
- Spawn subprocesses through `infrastructure/process/run.ts` (argument arrays, process groups).
- Keep the LOW profile working: one heavy task at a time, no model downloads without a disk check.

## Caches: bump the version when behaviour changes
| Change in | Bump |
|---|---|
| `engines/planner/*` | `TEMPLATE_PLANNER_VERSION` |
| `engines/layout/*`, `engines/style/*` | `LAYOUT_VERSION` |
| `engines/assets/*` | `ASSET_PROCESSOR_VERSION` |
| `providers/ffmpeg/*` | `FFMPEG_RENDERER_VERSION` |
| `providers/hyperframes/*` | `HYPERFRAMES_RENDERER_VERSION` |
| `engines/review/compose-review.ts` | `REVIEW_COMPOSE_VERSION` |
| `engines/media/lipsync.ts`, `providers/vision/*` | `'lipsync-N'` in the PROCESSING_ASSETS hash (pipeline.ts) |
| review plan / edit logic | `'review-plan-N'` / `'review-edit-N'` (pipeline.ts) |

Forgetting this makes `core:generate --job` reuse stale stage output (it happened during development).

## Commands
```
pnpm install
pnpm core:models install vi-vais1000      # ~80 MB voice
pnpm core:doctor                          # reports/hardware-report.md
pnpm typecheck && pnpm test               # unit + e2e (~1 min, renders small videos)
pnpm core:generate --input fixtures/product-demo/request.premium.json --job demo
pnpm core:benchmark renderers 3 | voice | pipeline 3
```

## Where to extend
- New layout: `LayoutType` enum (storyboard.ts) + case in `layouts.ts` + both renderers draw it for free.
- New effect: add to `EnterMotion` / `ImageMotion`, implement in `providers/ffmpeg/motion.ts` and
  `providers/hyperframes/renderer.ts`, declare in both `capabilities()`; approximations go in `approximations`.
- New voice: `providers/sherpa/voices.ts` (record licence + commercial status) or a new `VoiceProvider`.
- New planner: implement `CreativePlanner`; output must pass `Storyboard` + fact guard.

## Status
See `reports/final-report.md` for what is done, measured numbers, known limitations and next steps.
