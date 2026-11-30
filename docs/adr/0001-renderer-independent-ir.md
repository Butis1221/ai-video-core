# ADR 0001: A renderer-independent VideoProject IR is the source of truth

Status: accepted

## Context
The spec requires editing a video (text, colour, image, duration, voice) and re-rendering it without
calling the LLM or the TTS again, and swapping renderers without rewriting the system.

## Decision
`src/core/domain/project.ts` defines `VideoProject` (Zod, `schemaVersion: "1.0"`): integer frames at
one fps, canvas-pixel boxes, resolved style tokens, assets with content hashes, audio tracks and
caption tracks. Layout is resolved into the IR (boxes, font sizes after fitting) so every renderer
draws the same composition. HyperFrames HTML is generated from the IR and is never stored as the
product format.

Timeline convention: an outgoing transition overlaps the next scene;
`next.start = start + duration - transitionOut` and `total = last.start + last.duration`.
`validateProject` enforces it, plus unknown assets, overlaps, durations and captions.

## Consequences
+ Editing `project.json` and running `core:render --job` re-renders only.
+ Both renderers are compared on the exact same input (benchmark Test A/B/C).
- Layout changes need a rebuild from the storyboard (`--from BUILDING_COMPOSITION`), not just a render.
