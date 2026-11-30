# ADR 0004: Vietnamese TTS through sherpa-onnx (Piper VITS, ONNX CPU) by default

Status: accepted, licence caveat open

## Context
The spec prefers VieNeu-TTS (ONNX CPU). Its weights download from Hugging Face, which was not
reachable from the build sandbox, so VieNeu could not be benchmarked here.

## Decision
Default provider `SherpaPiperVoice` (`sherpa-onnx-node@1.13.8`, Apache-2.0; 2.x dropped the
built-in espeak phonemizer, hence the pin) with the Piper `vi_VN-vais1000-medium` voice (~80 MB).
Runs in-process, no Python, no PyTorch, RTF ~0.1 on 2 vCPU, ~200 MB RSS.
Fallbacks: VieNeu sidecar (`uv run --with vieneu`, opt-in `AVC_ENABLE_VIENEU=1`), macOS `say -v Linh`
(smoke tests only), user-supplied narration, silent preview (DEGRADED).

## Evidence
`reports/engine-benchmark.md`, voice section: round-trip ASR (offline sherpa-onnx Vietnamese
Zipformer) gives CER 0 on plain Vietnamese and prices for vais1000; English loanwords remain the
weak point (lexicon in `normalize-vi.ts`).

## Licence caveat
vais1000 is trained on VAIS-1000 (CC BY 4.0) but fine-tuned from Piper's en_US "lessac" voice,
whose dataset terms are research-oriented. Commercial use is marked **unclear** in the job report
until verified or a voice with clear terms (e.g. VieNeu weights, if their licence allows) replaces it.
