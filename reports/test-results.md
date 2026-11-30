# Test results

`pnpm test` (Vitest), 2026-11-30 on the cloud Linux sandbox (2 vCPU, 7.8 GB). Includes end-to-end renders.

```
 ✓ tests/e2e/pipeline.test.ts > end-to-end pipeline > TC01 + TC05: one image -> valid 10 s MP4 with voice and captions on the LOW profile 7704ms
 ✓ tests/e2e/pipeline.test.ts > end-to-end pipeline > TC06: an invalid image fails validation before any LLM / TTS / render work 10ms
 ✓ tests/e2e/pipeline.test.ts > end-to-end pipeline > refuses asset paths outside the request folder 3ms
 ✓ tests/e2e/pipeline.test.ts > end-to-end pipeline > TC07: LLM unavailable -> template planner, clearly DEGRADED 7568ms
 ✓ tests/e2e/pipeline.test.ts > end-to-end pipeline > TC08: TTS unavailable -> silent preview, DEGRADED, voice requirement reported as not met 4953ms
 ✓ tests/e2e/pipeline.test.ts > end-to-end pipeline > TC09: a render failure keeps voice + storyboard and retries only the render stage 11794ms
 ✓ tests/e2e/pipeline.test.ts > end-to-end pipeline > TC10: changing a colour re-renders without calling the planner or the TTS again 13037ms
 ✓ tests/e2e/pipeline.test.ts > end-to-end pipeline > TC10b: restyle keeps the script and the voice, changes the look 16870ms
 ✓ tests/e2e/pipeline.test.ts > end-to-end pipeline > TC12: cancelling stops subprocesses, cleans temp files and keeps the source files 2718ms
 ✓ tests/unit/assets-process.test.ts > asset processor > TC06: refuses a text file named .jpg (magic bytes) with a clear message 4ms
 ✓ tests/unit/assets-process.test.ts > asset processor > fixes EXIF orientation and never upscales 34ms
 ✓ tests/unit/assets-process.test.ts > asset processor > trims cut-outs, keeps alpha and detects duplicates 406ms
 ✓ tests/unit/assets-process.test.ts > asset processor > rejects tiny and empty files 4ms
 ✓ tests/unit/assets-process.test.ts > subprocess control (TC12) > cancel kills the whole process tree 735ms
 ✓ tests/unit/assets-process.test.ts > subprocess control (TC12) > timeouts are reported as timeouts 207ms
 ✓ tests/unit/assets-process.test.ts > subprocess control (TC12) > measures the RSS of a process tree 11ms
 ✓ tests/unit/llm-planner.test.ts > LocalLLMPlanner > picks an installed model and accepts a faithful structured plan 43ms
 ✓ tests/unit/llm-planner.test.ts > LocalLLMPlanner > rejects invented prices / unknown images, retries with the errors, then gives up 15ms
 ✓ tests/unit/llm-planner.test.ts > LocalLLMPlanner > audit flags non-JSON-schema facts and price layouts without a price fact 0ms
 ✓ tests/unit/planner.test.ts > intent extraction > maps the three spec prompts to three styles 4ms
 ✓ tests/unit/planner.test.ts > intent extraction > lets explicit preferences win and warns about the conflict 0ms
 ✓ tests/unit/planner.test.ts > TemplatePlanner (TC03 prompt adherence) > premium and energetic plans differ in structure, layout, pacing and transitions 10ms
 ✓ tests/unit/planner.test.ts > TemplatePlanner (TC03 prompt adherence) > minimal prompt disables music and keeps product facts identical 4ms
 ✓ tests/unit/planner.test.ts > TemplatePlanner (TC03 prompt adherence) > never states numbers or claims that are not in information 12ms
 ✓ tests/unit/planner.test.ts > TemplatePlanner (TC03 prompt adherence) > TC11: an app intro has no price and no shopping call to action 2ms
 ✓ tests/unit/planner.test.ts > TemplatePlanner (TC03 prompt adherence) > matches screenshots to the scene that describes them 2ms
 ✓ tests/unit/planner.test.ts > TemplatePlanner (TC03 prompt adherence) > does not repeat an image without need 1ms
 ✓ tests/unit/domain.test.ts > VideoGenerationRequest > applies defaults and versions the schema 3ms
 ✓ tests/unit/domain.test.ts > VideoGenerationRequest > gives readable errors 1ms
 ✓ tests/unit/domain.test.ts > fact guard > accepts numbers that come from facts 1ms
 ✓ tests/unit/domain.test.ts > fact guard > rejects invented numbers, discounts and reviews 2ms
 ✓ tests/unit/domain.test.ts > fact guard > allows a claim that the facts themselves contain 0ms
 ✓ tests/unit/domain.test.ts > validateProject > accepts a consistent project 2ms
 ✓ tests/unit/domain.test.ts > validateProject > rejects unknown assets, overlaps and wrong totals 1ms
 ✓ tests/unit/domain.test.ts > validateProject > rejects zero / negative durations and captions past the end 5ms
 ✓ tests/unit/domain.test.ts > alignTimeline > hits the requested duration with transitions counted 1ms
 ✓ tests/unit/domain.test.ts > alignTimeline > never cuts narration: extends the video and warns 0ms
 ✓ tests/unit/domain.test.ts > captions > splits at punctuation and keeps phrases short 0ms
 ✓ tests/unit/domain.test.ts > captions > times cues inside the narration clip without overlap 0ms
 ✓ tests/unit/domain.test.ts > path safety > refuses traversal outside the base folder 1ms
 ✓ tests/unit/normalize-vi.test.ts > numberToWordsVi > 0 -> không 2ms
 ✓ tests/unit/normalize-vi.test.ts > numberToWordsVi > 15 -> mười lăm 0ms
 ✓ tests/unit/normalize-vi.test.ts > numberToWordsVi > 21 -> hai mươi mốt 0ms
 ✓ tests/unit/normalize-vi.test.ts > numberToWordsVi > 24 -> hai mươi tư 0ms
 ✓ tests/unit/normalize-vi.test.ts > numberToWordsVi > 105 -> một trăm linh năm 0ms
 ✓ tests/unit/normalize-vi.test.ts > numberToWordsVi > 1005 -> một nghìn không trăm linh năm 0ms
 ✓ tests/unit/normalize-vi.test.ts > numberToWordsVi > 399000 -> ba trăm chín mươi chín nghìn 0ms
 ✓ tests/unit/normalize-vi.test.ts > numberToWordsVi > 1250000 -> một triệu hai trăm năm mươi nghìn 0ms
 ✓ tests/unit/normalize-vi.test.ts > numberToWordsVi > 2000000000 -> hai tỷ 0ms
 ✓ tests/unit/normalize-vi.test.ts > parseLocaleNumber > reads Vietnamese thousand separators and decimal commas 1ms
 ✓ tests/unit/normalize-vi.test.ts > normalizeVi > reads prices without changing the value 3ms
 ✓ tests/unit/normalize-vi.test.ts > normalizeVi > reads percentages, units and versions 1ms
 ✓ tests/unit/normalize-vi.test.ts > normalizeVi > spells model codes, acronyms and English brand words 1ms
 ✓ tests/unit/normalize-vi.test.ts > normalizeVi > keeps Vietnamese text and punctuation intact 0ms
 Test Files  6 passed (6)
      Tests  54 passed (54)
   Duration  67.18s (tests 99%)
```

## Spec test-case coverage
| Case | Where | Result |
|---|---|---|
| TC01 basic generation (1 image) | e2e `TC01 + TC05` | pass: valid H.264/AAC MP4, 10 s, all job files present |
| TC02 multiple images | unit planner "does not repeat an image", e2e samples (5 images) | pass; visual check on contact sheets |
| TC03 premium vs energetic | unit `TemplatePlanner (TC03)` + `samples/` | pass: different style, pace, layouts, transitions, scene count |
| TC04 Vietnamese narration | unit `normalizeVi`, voice benchmark (ASR round-trip) | pass for Vietnamese + prices (CER 0); English loanwords weaker (CER ~0.23) |
| TC05 weak hardware (LOW) | e2e `TC01 + TC05`, profiles | pass: concurrency 1, 360x640 draft, no model download |
| TC06 invalid image | e2e `TC06`, unit magic bytes | pass: clear error, no plan/voice/render stage, no output |
| TC07 LLM unavailable | e2e `TC07` | pass: template planner, job DEGRADED with reason |
| TC08 TTS unavailable | e2e `TC08` | pass on Linux: silent preview, DEGRADED, "voice requirement not met" |
| TC09 render failure | e2e `TC09` | pass: failure logged, audio + storyboard kept, re-run executes only RENDERING |
| TC10 cache + re-render | e2e `TC10`, `TC10b` (restyle) | pass: plan + voice reused, new video; restyle keeps script, all clips from cache |
| TC11 non-affiliate | unit `TC11`, `samples/app`, `samples/edu` | pass: no price, no shopping CTA |
| TC12 cancellation | e2e `TC12`, unit process tree | pass: no ffmpeg left, no temp files, source unchanged |
| LLM planner (structured output, fact guard, retries, unload) | unit `LocalLLMPlanner` with a fake Ollama server | pass; real model quality **not verified** (no model registry access in the sandbox) |
| Path traversal | unit + e2e | pass |
