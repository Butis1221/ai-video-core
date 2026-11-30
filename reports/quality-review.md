# Quality review of the sample videos

Three kinds of evidence, kept apart as the spec asks:

1. **Automated** (`report.json` of each sample, `FfmpegQualityValidator`): container/codec/pixel
   format/resolution/fps/duration, full decode, black frames outside transitions, frozen video,
   audio clipping, silence inside narration, narration not cut, timeline validity, captions inside
   the video, numbers and claims not present in the facts, exact price and product name.
2. **Agent visual assessment**: the agent looked at every contact sheet (frames at the middle of each
   scene, before / during each transition, first and last frame) and at full-resolution crops of
   captions. It cannot hear audio and has no taste authority.
3. **Human review**: not done yet. Required for voice naturalness, pronunciation of brand words,
   caption sync feel and overall commercial appeal.

## Automated results (all five samples)
| Sample | Status | Duration | Gates failed | Output |
|---|---|---|---|---|
| premium (Prompt A) | COMPLETED | 15.000 s | none | 0.64 MB |
| energetic (Prompt B) | COMPLETED | 15.000 s | none | 1.09 MB |
| minimal (Prompt C, no music) | COMPLETED | 15.042 s | none | 0.51 MB |
| app intro (non-affiliate) | COMPLETED | 15.000 s | none | 0.54 MB |
| water cycle (educational) | COMPLETED | 15.000 s | none | 0.44 MB |

All 720x1280, 24 fps, H.264 High yuv420p, AAC 48 kHz, faststart. Peak audio below 0 dBFS (limiter).

## Agent visual assessment (from contact sheets)
Prompt adherence (Prompts A/B/C, same images and facts):
- **A premium**: dark charcoal/spotlight backgrounds, Playfair Display serif headlines in ivory, gold
  accents and hairlines, slow zooms, 0.6 s fades, 5 scenes, few words. Matches "cao cấp, nền tối,
  chuyển động chậm, ít chữ".
- **B energetic**: coral→orange gradients with dot pattern, uppercase Be Vietnam Pro Black, yellow
  price pill, pill bullets, pop entrances, 0.3 s slide/wipe transitions, 6 scenes. Matches "năng động,
  chữ lớn, màu sắc tươi sáng, nhịp nhanh".
- **C minimal**: off-white solid background, black text, plain dot bullets, captions on white plates,
  no music, information-first structure (bullets of all features, "Giá niêm yết"). Matches "tối giản,
  nền sáng, tập trung thông tin, không nhạc nền".
- Product facts identical in the three; price shown exactly "399.000 VND"; no discount, review or
  warranty claims.

Issues seen and fixed during development (evidence that frames were actually inspected): captions
too small; libass vs CSS size mismatch (fixed with font metrics); cut-out products drawn small
(transparent margins now trimmed); a stale cached image stretched; app screenshots matched to the
wrong scenes (semantic matching + optimal assignment); HyperFrames scenes blank after scene 1; zoom
transition showing an almost empty frame; a 1.2 s detail scene (minimum now 1.6 s).

Remaining visible weaknesses (not fixed):
- feature_highlight: the image is small when there are 3 bullets (premium/energetic/minimal).
- Hooks of the app and educational videos are plain (small phone image / small text over a blurred image).
- The educational sample re-uses one illustration three times (the request only has two images).
- Long silent tails at the end of some scenes when the narration is short (visual hold).
- Fixture images are synthetic illustrations: real product photos (non-transparent, busy
  backgrounds) are untested.

## Scorecard (spec §21)
| Criterion (points) | Automated | Agent visual | Human |
|---|---|---|---|
| Prompt adherence (20) | n/a | consistent with A/B/C (see above) | **pending** |
| Visual design (20) | n/a | clean, no overflow/clipping seen; weaknesses listed above | **pending** |
| Product/content accuracy (20) | pass (fact guard, exact price/name) | no wrong info seen | **pending** |
| Animation and pacing (10) | n/a | distinct per style; transitions correct | **pending** |
| Voice quality (10) | CER 0 on Vietnamese text, ~0.23 on English loanwords (ASR proxy) | cannot listen | **pending** |
| Subtitles (10) | inside video, no overlap, phrase-level | readable, inside safe area | **pending** |
| Technical output (10) | 10/10 gates pass | n/a | n/a |

No total is claimed: the 80/100 target needs the human column. Mandatory gates: decode OK, no wrong
product information, no layout error seen, narration not cut, no resource limit exceeded; open
licence question on the default voice (see `docs/license-inventory.md`).
