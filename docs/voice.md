# Voice providers

| Provider | How | Status |
|---|---|---|
| `sherpa-piper` (default) | `sherpa-onnx-node@1.13.8`, Piper VITS ONNX on CPU, in-process | Verified (Linux x64). darwin-arm64 binaries ship in the same npm package; run `pnpm test` on the Mac to confirm. |
| `vieneu` | `scripts/vieneu_tts.py` via `uv run --with vieneu`, one batch per job | Adapter written, **not verified** (weights from Hugging Face). Enable with `AVC_ENABLE_VIENEU=1` and `"voiceId": "vieneu"`. |
| `macos-say` | `say -v Linh` (vi) / `Samantha` (en) → WAV via ffmpeg | Smoke tests only; commercial use not assumed. `"voiceId": "say:Linh"`. |
| user narration | `preferences.narrationPath` | Captions are spread over the whole clip (approximate). |
| none | `preferences.voice: "none"` or no provider available | Silent video; DEGRADED when a voice was requested. |

## Install voices
```bash
pnpm core:models                    # list + licences
pnpm core:models install vi-vais1000
```
Downloads go to `models/` (or `AVC_MODELS_DIR`) and are refused when free disk is under 10 GB.

## Text normalisation (`src/engines/voice/normalize-vi.ts`)
Prices (`399.000 VND` → *ba trăm chín mươi chín nghìn đồng*, `399k`, `1,5 triệu`, `$19.99`),
percentages, units (h, mAh, kg, GB...), versions (`5.3` → *năm chấm ba*), ranges, model codes
(`A01` → *a không một*), acronyms, `TP.HCM`, and a lexicon for English words common in
e-commerce. Extend `DEFAULT_LEXICON` (or pass `extraLexicon`) when a brand is mispronounced.
Captions always show the written text.

## Measuring a voice
`pnpm core:benchmark voice` synthesises four test sentences (plain, price, English brand,
abbreviations) with every installed voice and transcribes them back with an offline Vietnamese ASR
(sherpa-onnx Zipformer, put in `models/` or `AVC_ASR_MODEL_DIR`). The CER is an intelligibility
proxy, not a naturalness score; listen before choosing a voice for production.

## VieNeu on macOS (Apple Silicon)
```bash
brew install uv
uv run --with vieneu python -c "from vieneu import Vieneu; Vieneu()"   # downloads weights once
export AVC_ENABLE_VIENEU=1
# request.preferences.voiceId = "vieneu"
```
Check the licence of the weights you download before commercial use.
