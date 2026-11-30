# Engine benchmark

Measured by `pnpm core:benchmark` on linux/x64, Intel(R) Xeon(R) Processor @ 2.10GHz, 2 cores, 7.8 GB RAM, Node v22.23.5, ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers.
Peak RSS = whole subprocess tree (ffmpeg / Chrome) sampled every 250 ms; Node RSS = this process. Times are wall-clock.

## Renderers (same VideoProject IR)

| Test | Renderer | Runs ok | Median s | Slowest s | Peak RSS tree MB (max) | Node RSS MB | Temp MB | Output MB | Swap Δ MB |
|---|---|---|---|---|---|---|---|---|---|
| A | ffmpeg | 3/3 | 1.0 | 1.0 | 109 | 152 | 0.2 | 0.04 | 0/0/0 |
| A | hyperframes | 3/3 | 9.5 | 9.6 | 1436 | 155 | 0.5 | 0.11 | 0/0/0 |
| B | ffmpeg | 3/3 | 6.9 | 7.1 | 197 | 316 | 3.8 | 0.34 | 0/0/0 |
| B | hyperframes | 3/3 | 23.9 | 24.1 | 1502 | 325 | 3.8 | 0.79 | 0/0/0 |
| C | ffmpeg | 3/3 | 17.0 | 17.0 | 401 | 470 | 7.3 | 1.28 | 0/0/0 |
| C | hyperframes | 3/3 | 34.9 | 35.2 | 1728 | 452 | 5.7 | 2.17 | 0/0/0 |

Visual equivalence (mean absolute grey-level difference 0-255 between the two renderers, one frame at 70% of each scene, 90x160):

- Test A: 2 -> equivalent (small differences: easing, transitions, text rasteriser)
- Test B: 2.5, 1.3, 1.2 -> equivalent (small differences: easing, transitions, text rasteriser)
- Test C: 17, 11.5, 15.3, 11.5, 16.7, 14.2 -> equivalent (small differences: easing, transitions, text rasteriser)

Install size: node_modules 282 MB (hyperframes package itself 27 MB; with its dependencies ~124 MB in a separate install), ffmpeg binary size not measured (shared libraries). HyperFrames: available.

## Voice (sherpa-onnx Piper VITS, CPU, 2 threads)

Intelligibility proxy: the audio is transcribed back by an offline Vietnamese ASR (sherpa-onnx-zipformer-vi-int8-2025-04-20) and compared with the normalised text (CER, lower is better). ASR makes its own mistakes; this is not a naturalness score.

| Voice | Sentence | Audio s | Gen ms | RTF | CER | ASR heard |
|---|---|---|---|---|---|---|
| vi-vais1000 | short | 2.5 | 242 | 0.097 | 0 | XIN CHÀO HÔM NAY MÌNH GIỚI THIỆU MỘT SẢN PHẨM MỚI |
| vi-vais1000 | price | 2.09 | 228 | 0.109 | 0 | GIÁ BÁN LÀ BA TRĂM CHÍN MƯƠI CHÍN NGHÌN ĐỒNG |
| vi-vais1000 | brand | 3.66 | 356 | 0.097 | 0.237 | TAI NGHE OI LAT HEPHONE A KHÔNG MỘT KẾT NỐI BOOD NĂM CHẤM BA VỚI IPHON |
| vi-vais1000 | abbrev | 4.84 | 414 | 0.086 | 0.227 | MUA TẠI THÀNH PHỐ HỒ CHÍ MINH SAU HAI ĐẾN BA NGÀY THÌ BỐN MƯƠI GIỜ SẠC |
| vi-25hours | short | 3.22 | 277 | 0.086 | 0 | XIN CHÀO HÔM NAY MÌNH GIỚI THIỆU MỘT SẢN PHẨM MỚI |
| vi-25hours | price | 3.01 | 256 | 0.085 | 0 | GIÁ BÁN LÀ BA TRĂM CHÍN MƯƠI CHÍN NGHÌN ĐỒNG |
| vi-25hours | brand | 5.18 | 370 | 0.071 | 0.288 | NGHE OẢI LÉT HECFAN A KHÔNG MỘT KẾT NỐI TOP NĂM CHẤM BA VỚI IPHONE |
| vi-25hours | abbrev | 6.34 | 454 | 0.072 | 0.303 | THAI THÀNH PHỐ HỒ CHÍ MINH GIAO HAI ĐẾN BA QUYÊN BỐN MƯƠI GIỜ SẠC CỰU  |
| vi-vivos | short | 3.58 | 220 | 0.061 | 0.128 | XIN CHÀO HÔM NAY MÌNH RỚI TIA MỘT SẢN PHẨM MỚI |
| vi-vivos | price | 2.83 | 274 | 0.097 | 0 | GIÁ BÁN LÀ BA TRĂM CHÍN MƯƠI CHÍN NGHÌN ĐỒNG |
| vi-vivos | brand | 5.82 | 440 | 0.076 | 0.305 | TẠI NGHE QUẠI LEP HÉT PHỒN NGÃ KHÔNG MỘT KẾT NỐI BỰU NĂM CHẤM BÀ VỚI Ả |
| vi-vivos | abbrev | 6.85 | 501 | 0.073 | 0.318 | MÙA TAI TÌNH PHỐ HỒN CHÍ MÌNH RAO HAI ĐẾN BA NGAY BINH BỐN MƯỜI GIỜ SẠ |

Mean CER: vi-vais1000 0.116, vi-25hours 0.148, vi-vivos 0.188. Model load + first sentence: vi-vais1000 815 ms, vi-25hours 1555 ms, vi-vivos 1001 ms.

## Full pipeline, 15 s 720x1280 final (template planner, vi-vais1000 voice, FFmpeg renderer)

| Style | Runs | Median s | Slowest s | Voice s (median) | Render s (median) | Validate s | Render peak MB | Output MB | Swap Δ MB |
|---|---|---|---|---|---|---|---|---|---|
| premium | 3 (COMPLETED, COMPLETED, COMPLETED) | 16.1 | 16.6 | 1.7 | 10.2 | 3.9 | 442 | 0.64 | 0/0/0 |
| energetic | 3 (COMPLETED, COMPLETED, COMPLETED) | 22.3 | 22.8 | 2.0 | 15.1 | 4.7 | 578 | 1.18 | 0/0/0 |
| minimal | 3 (COMPLETED, COMPLETED, COMPLETED) | 14.8 | 15.1 | 1.8 | 8.3 | 3.9 | 706 | 0.52 | 0/0/0 |

Run 1 of each style is a cold run for that job folder (no cache); voice model loading is included in the voice time of every run because each run is a fresh process-level provider.

Note: the voice table was measured before `bluetooth` was respelled from "blu tút" to "bờ lu tút".
