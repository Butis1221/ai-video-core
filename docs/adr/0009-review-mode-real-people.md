# ADR 0009: Review mode: real people and real words are the spine

Status: accepted

## Context
Feedback on v1: videos felt like slideshows, narration was broken scene by scene, the TTS voice
sounded synthetic, and there was no human element. Products are real; the owner wants a person
reviewing them.

## Decision
A second flow, chosen automatically when a request contains video or audio, `reviewNotes`, or
`contentType: "product_review"`:

1. **Speech spine.** The reviewer's recording (a talking clip or a voice memo) is transcribed
   offline (sherpa-onnx Vietnamese Zipformer, word timestamps; silencedetect for reliable pauses).
   Sentences are split at real pauses, leading fillers and retakes are dropped, long pauses become
   jump cuts, and when the recording is longer than the target the hook, fact-bearing sentences
   (price, features) and the conclusion are kept. The reviewer's words are never rewritten.
2. **Edit decision list** (`edit.json`): the person on camera (A-roll, lip-synced because video
   and audio share source time; punch-in alternates at each cut), B-roll clips / photos inserted in
   the second part of sentences that talk about something the footage shows (description +
   role keywords + fact mentions), best clip window by sharpness / no scene cut / brightness.
   Overlays are facts only: product name hook, reviewer lower third, price when it is said,
   feature label when the picture matches, end card with price + CTA.
3. **Word-level captions** from the recognised words, spoken facts restored to their written form
   ("mười hai nghìn đồng" → "12.000 VND"), active word highlighted.
4. **Without a recording**, the reviewer's own `reviewNotes` become a first-person script read in
   one continuous TTS take (no per-scene gaps), reported as such.

## What we do not do
No avatar or synthetic person, no generated "experience", no reuse of other creators' reviews.
Captions from real speech that mention numbers or claims outside the facts are flagged for the
human, not auto-corrected and not silently published.

## Consequences
+ One continuous voice, real footage, human presence: the main v1 complaints.
+ Human-in-the-loop edits are plain JSON: `spine.json` (fix a recognised word, drop a sentence),
  `edit.json` (swap a B-roll), then re-run from `BUILDING_COMPOSITION` / `ALIGNING_TIMELINE`.
- ASR mistakes appear in captions until a human fixes them (reported on every job).
- Cover-cropping 16:9 talking footage to 9:16 can cut the face when the person moves; vertical
  phone footage avoids it. Face-aware reframing is a next step.
- HyperFrames does not render footage yet; review videos always use the FFmpeg renderer.
