# ADR 0010: Filmed reviews — shot list, lip-sync gate, face framing

## Context
The v2 review test showed a face whose mouth did not move while a voice played, and nobody
touching the product. Both come from the input, not the edit: stock footage with a voice laid
over it. Nothing in the edit can make a person hold, open or use a product they never touched,
and generating a fake person doing it would be a fake review. The user chose: the creator films
real clips, the core plans the shoot, verifies the footage and edits it.

## Decision
1. **Shot list** (`pnpm core:shotlist`): from `information`, a Vietnamese filming plan with fixed
   file names (talking hook, unboxing, one hands-on demo per feature, close-up, talking review).
   Talking shots get *questions* to answer in the reviewer's own words; no first-person lines are
   written for them. `--clips <dir>` turns the filmed files into `request.filmed.json`
   (roles from the planned names, or from words in loose file names) and lists missing
   required shots.
2. **Lip-sync gate**: every clip with ≥ 6 recognised words is checked before it may be A-roll.
   YuNet (OpenCV Zoo, MIT, 232 KB) on onnxruntime-web (WASM, MIT, optional dependency) finds the
   face at 2 fps; mouth-box frame difference minus upper-face difference at 12 fps gives mouth
   activity; it is compared with the speech regions from silence detection:
   - `synced`: speech/pause activity ratio ≥ 1.35 and correlation ≥ 0.12 → A-roll;
   - `not_synced`: ratio < 1.12 or correlation < 0.05 → never shown; its audio is used as voice-over;
   - `no_face`: face in < 50 % of frames → voice-over;
   - `uncertain` / `unverified` (model missing) → A-roll with a warning to check by eye.
3. **Face framing**: the median face centre over each A-roll shot sets `focusX/focusY` of the
   cover crop (landscape → 9:16 keeps the face in frame).
4. **Warnings** when nobody is on camera or there is no hands-on footage.

## Calibration status (honest)
- Negative case measured: the fixture's dubbed clip → ratio 0.46, correlation −0.19 → `not_synced`.
- Positive case **not verified on real footage**: no CC-licensed talking-head clip with its own audio
  was reachable from the sandbox. Unit tests cover the decision rule on synthetic activity series
  only. Thresholds must be re-checked on the first real clips (`analysis.json` → `lipSync`).
- Cost: ~3 s for a 17 s clip on the cloud CPU (WASM, 1 thread).

## Consequences
- A dubbed or voice-over "talking" clip can no longer appear on screen with a voice it does not
  speak. False rejections of real footage fall back to voice-over + B-roll with a clear warning.
- onnxruntime-node (294 MB, all platforms) was rejected in favour of onnxruntime-web (WASM).
