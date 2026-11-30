# PROJECT: LOCAL-FIRST AI VIDEO GENERATION CORE

## 1. ROLE

You are acting as a Principal Software Engineer, AI Engineer, Video Processing Engineer, Solution Architect, and Creative Technologist.

Nhiệm vụ của bạn là nghiên cứu, thiết kế, triển khai và kiểm thử một AI Video Generation Core có khả năng chạy local trên máy tính cấu hình hạn chế.

Không chỉ đưa ra plan hoặc pseudo-code. Phải triển khai phần mềm thực tế, chạy thử nghiệm, đo lường hiệu năng và xuất ra video MP4 có thể xem được.

Ưu tiên tính thực dụng, chất lượng đầu ra, khả năng tái sử dụng, sự ổn định và khả năng mở rộng.

---

## 2. PRODUCT VISION

Xây dựng một video generation engine dùng chung cho nhiều lĩnh vực:

- Affiliate Marketing.
- TikTok Shop Product Marketing.
- E-commerce Advertising.
- Product Introduction.
- Application Introduction.
- Short-form Content.
- Storytelling.
- Educational Content.
- Social Media Marketing.

Affiliate Marketing là use case đầu tiên, nhưng không được hardcode toàn bộ kiến trúc chỉ dành cho affiliate.

Mục tiêu cuối cùng:

**Prompt + Images + Information → AI-generated video MP4**

Người dùng không cần biết chỉnh sửa video, viết storyboard hoặc thiết kế animation.

Hệ thống phải tự động chuyển đổi yêu cầu của người dùng thành một video có nội dung, phong cách và cách trình bày tương ứng.

---

## 3. PRIMARY OBJECTIVES

### P0 — Bắt buộc

- Nhận prompt dạng natural language.
- Nhận một hoặc nhiều hình ảnh.
- Nhận thông tin sản phẩm hoặc thông tin chủ đề.
- Phân tích mục đích và phong cách video.
- Tạo kịch bản.
- Tạo storyboard.
- Lựa chọn hình ảnh phù hợp cho từng scene.
- Tạo bố cục hình ảnh và typography.
- Tạo animation và transition.
- Tạo giọng đọc tiếng Việt bằng giải pháp local nếu máy hỗ trợ.
- Tạo phụ đề đồng bộ với audio.
- Render video MP4.
- Lưu toàn bộ dữ liệu composition để chỉnh sửa và render lại.
- Đo lường tài nguyên sử dụng.

### P1 — Sau khi P0 hoạt động

- Chỉnh sửa scene riêng lẻ.
- Tạo lại kịch bản mà không cần upload lại hình ảnh.
- Thay đổi phong cách, màu sắc, font, nhịp độ.
- Thay đổi voice.
- Hỗ trợ tiếng Anh.
- Nhiều video từ cùng một bộ asset.
- Preview từng scene.
- Background removal.
- Tích hợp vision model nhẹ nếu benchmark cho phép.

### Out of scope

Chưa phát triển các tính năng sau:

- Authentication.
- Subscription.
- Payment.
- Multi-tenant SaaS.
- Kubernetes.
- Microservices phức tạp.
- Full-featured video editor.
- Cloud storage bắt buộc.
- GPU cloud.
- Auto-post TikTok.
- AI Avatar.
- Text-to-Video diffusion model.
- Image-to-Video diffusion model.

Các tính năng ngoài phạm vi có thể được nghiên cứu nhưng không được làm ảnh hưởng đến việc hoàn thành core.

---

## 4. NON-NEGOTIABLE ENGINEERING PRINCIPLES

### 4.1 Open-source first

Ưu tiên sử dụng công nghệ và module open source đã được kiểm chứng.

Không tự implement lại:

- Video encoder.
- Audio encoder.
- Image processing engine.
- Text-to-Speech model.
- LLM inference engine.
- Browser rendering engine.
- Animation framework.

Chỉ tự phát triển business logic, creative planning, orchestration và abstraction khi cần thiết.

### 4.2 Local-first

Core phải có thể hoạt động offline sau khi dependency và model cần thiết đã được tải về.

Không phụ thuộc bắt buộc vào bất kỳ paid API nào.

Không sử dụng API không chính thức, tài khoản dùng thử luân phiên, dịch vụ reverse-engineered hoặc phương pháp vượt quota để tạo ra chi phí bằng 0 giả tạo.

### 4.3 Hardware-aware

Máy của developer có thể có RAM và dung lượng lưu trữ thấp.

Không được mặc định có NVIDIA GPU, CUDA hoặc nhiều RAM.

Không được tải nhiều model lớn hoặc cài đặt toàn bộ AI stack cùng lúc.

Không được chạy nhiều tác vụ inference hoặc rendering song song trước khi benchmark.

### 4.4 Modular architecture

Mỗi engine phải có interface riêng.

Việc thay thế LLM, TTS hoặc renderer không được yêu cầu viết lại toàn bộ hệ thống.

### 4.5 Quality over feature count

Một video 15 giây có chất lượng tốt, nội dung chính xác, hoạt động ổn định có giá trị cao hơn việc tích hợp nhiều AI model nhưng không tạo được sản phẩm hoàn chỉnh.

### 4.6 Engineering autonomy

Bạn được phép:

- Nghiên cứu công nghệ khác ngoài danh sách đề xuất.
- Thay đổi thư viện khi có giải pháp tốt hơn.
- Sử dụng một phần code từ open source nếu giấy phép cho phép.
- Điều chỉnh kiến trúc.
- Giảm tài nguyên sử dụng.
- Đề xuất hoặc triển khai thuật toán tốt hơn.
- Thay đổi thứ tự thực hiện nếu cần.

Mọi quyết định thay đổi đáng kể phải có lý do, bằng chứng, trade-off và được ghi vào ADR.

Không bảo vệ một lựa chọn công nghệ chỉ vì nó được đề xuất trong prompt này.

---

## 5. PHASE 0 — ENVIRONMENT AUDIT AND HARDWARE PREFLIGHT

Đây là bước bắt buộc đầu tiên.

### 5.1 Existing project audit

Trước khi tạo project hoặc cài dependency:

- Kiểm tra working directory.
- Kiểm tra git status.
- Kiểm tra README, AGENTS.md, CLAUDE.md nếu có.
- Xác định package manager hiện tại.
- Xác định module system.
- Kiểm tra các dependency đã được cài đặt.
- Xác định có code hoặc engine nào có thể tái sử dụng.
- Không overwrite hoặc xóa các file hiện có khi chưa xác định mục đích.

Nếu là repository trống, có thể khởi tạo TypeScript project sử dụng pnpm.

### 5.2 Hardware inspection

Kiểm tra thông qua các command tương ứng:

    uname -m
    sw_vers
    sysctl -n hw.memsize
    sysctl -n hw.logicalcpu
    sysctl -n machdep.cpu.brand_string
    df -h .
    df -h /System/Volumes/Data
    vm_stat
    memory_pressure

Kiểm tra phiên bản các công cụ:

    node --version
    pnpm --version
    python3 --version
    uv --version
    ffmpeg -version
    ffprobe -version
    ollama --version
    ollama list

Các command không tồn tại phải được ghi nhận thay vì làm toàn bộ preflight thất bại.

Không thu thập serial number, thông tin tài khoản hoặc dữ liệu cá nhân không liên quan.

### 5.3 FFmpeg capabilities

Kiểm tra:

    ffmpeg -encoders
    ffmpeg -filters
    ffmpeg -hwaccels

Xác định khả năng sử dụng:

- h264_videotoolbox.
- libx264.
- AAC encoder.
- scale.
- overlay.
- zoompan.
- subtitles.
- drawtext.
- fade.
- xfade.
- Audio mixing.

Không kết luận hardware acceleration hoạt động chỉ vì encoder xuất hiện trong danh sách. Phải chạy smoke test thực tế.

### 5.4 Resource report

Tạo file reports/hardware-report.json và reports/hardware-report.md bao gồm:

- OS.
- CPU architecture.
- CPU cores.
- RAM.
- Memory pressure.
- Available disk.
- Các công cụ đã có.
- AI model đã có.
- Video encoder có thể sử dụng.
- Hardware profile đề xuất.
- Các limitation.
- Estimated installation size.
- Các dependency cần cài thêm.
- Các dependency không nên cài.

### 5.5 Hardware profile

Hỗ trợ các profile:

- LOW.
- BALANCED.
- HIGH.
- CUSTOM.

LOW profile:

- Render concurrency: 1.
- AI inference concurrency: 1.
- Draft resolution: 360 × 640.
- Final resolution: tối đa 720p nếu benchmark đạt.
- Default FPS: 24.
- Default duration: 15 giây.
- LLM context nhỏ.
- Không bắt buộc vision model.
- Không chạy diffusion model.
- Không bắt buộc Whisper.
- Không bắt buộc PyTorch.

Các profile khác phải được điều chỉnh dựa trên kết quả benchmark.

### 5.6 Resource protection

Mặc định:

- Không tự tải model mới nếu dung lượng còn trống dưới 10 GB.
- Phải dự trù dung lượng sau khi giải nén, cài dependency và tạo temporary assets.
- Duy trì disk safety reserve có thể cấu hình.
- Giới hạn kích thước ảnh, tổng số ảnh và video duration.
- Không lưu toàn bộ raw video frames trong RAM.
- Không ghi hàng nghìn frame trung gian ra disk nếu renderer có phương án streaming tốt hơn.
- Không cài Docker Desktop chỉ để phục vụ POC.
- Không chạy model hoặc process tiêu thụ tài nguyên liên tục khi không sử dụng.

Mọi download lớn hơn 2 GB hoặc vượt resource budget phải được đánh giá trước khi thực hiện.

### Phase 0 exit criteria

- Xác định được máy có thể thực hiện các bước nào.
- Có hardware report thực tế.
- Có danh sách engine khả thi.
- Có phương án fallback.
- Không tải dependency hoặc model lớn một cách không kiểm soát.

---

## 6. PHASE 1 — OPEN SOURCE RESEARCH AND BENCHMARK

Nghiên cứu trực tiếp documentation, source code, release, issue và license của các repository sau.

### 6.1 Primary candidates

HyperFrames:

https://github.com/heygen-com/hyperframes

FFmpeg:

https://github.com/FFmpeg/FFmpeg

MoneyPrinterTurbo:

https://github.com/harry0703/MoneyPrinterTurbo

VieNeu-TTS:

https://github.com/pnnbao97/VieNeu-TTS

Ollama:

https://github.com/ollama/ollama

Sharp:

https://github.com/lovell/sharp

### 6.2 Optional candidates

Editly:

https://github.com/mifi/editly

Whisper.cpp:

https://github.com/ggml-org/whisper.cpp

Rembg:

https://github.com/danielgatis/rembg

Motion Canvas:

https://github.com/motion-canvas/motion-canvas

Không bắt buộc phải sử dụng tất cả.

### 6.3 Evaluation criteria

Đối với từng repository, kiểm tra:

- License của source code.
- License của model weights.
- Commercial usage.
- Dependency license.
- macOS ARM64 compatibility.
- RAM requirement.
- Disk requirement.
- CPU inference support.
- Offline support.
- API hoặc CLI integration.
- Khả năng customize.
- Khả năng tiếp tục maintain.
- Độ phức tạp khi tích hợp.
- Các issue ảnh hưởng trực tiếp đến POC.

Không đánh giá chất lượng chỉ dựa trên GitHub stars.

Pin phiên bản hoặc commit đã kiểm thử. Không sử dụng latest không kiểm soát.

### 6.4 Reuse strategy

Đối với HyperFrames:

- Nghiên cứu HTML composition.
- Nghiên cứu template, timeline và animation.
- Nghiên cứu local rendering CLI hoặc programmatic API.
- Nghiên cứu audio mixing.
- Nghiên cứu preview, lint, frame inspection.
- Ưu tiên sử dụng cơ chế tích hợp chính thức.
- Không fork toàn bộ repo nếu adapter đã đủ.

Đối với MoneyPrinterTurbo:

- Nghiên cứu pipeline orchestration.
- Nghiên cứu asset processing.
- Nghiên cứu audio, subtitle, video composition.
- Nghiên cứu local media input.
- Chỉ reuse module thực sự có lợi.
- Không khởi chạy toàn bộ ứng dụng nếu dependency quá nặng.

### 6.5 Benchmark matrix

Thực hiện benchmark nhỏ cho từng engine trước khi tích hợp:

Test A:

- 1 image.
- 5 seconds.
- 360 × 640.
- 24 FPS.
- Text overlay.
- Simple motion.

Test B:

- 3 images.
- 15 seconds.
- 540 × 960.
- Voice.
- Subtitle.
- Transition.

Test C:

- 3–5 images.
- 15 seconds.
- 720 × 1280.
- Voice.
- Subtitle.
- Animation.
- Full composition.

Test C chỉ chạy nếu Test A và B an toàn.

Ưu tiên so sánh FFmpeg và HyperFrames trên composition tương đương.

Thu thập:

- Installation size.
- Cold-start time.
- Render time.
- Peak process-tree RSS nếu đo được.
- System memory pressure.
- Swap delta.
- Temporary disk usage.
- Output file size.
- CPU usage.
- Render failures.
- Visual quality.

Nếu không thể đo một metric chính xác, ghi rõ metric chưa được xác minh.

Không fabricate benchmark.

Lưu kết quả vào reports/engine-benchmark.md.

### Phase 1 exit criteria

Chọn được:

- Một renderer chính.
- Một lightweight renderer hoặc phương án fallback.
- Một TTS provider khả thi.
- Một script generation strategy.
- Dependency versions đã xác minh.

Không chuyển sang tích hợp toàn bộ nếu chưa render được video smoke test.

---

## 7. PHASE 2 — CORE PROJECT ARCHITECTURE

### 7.1 Preferred stack

- TypeScript.
- Node.js phiên bản tương thích.
- pnpm.
- Zod.
- Sharp.
- FFmpeg.
- HyperFrames nếu benchmark đạt.
- Vitest.
- Python hoặc uv riêng cho các AI module thực sự cần Python.

Ưu tiên giữ runtime đơn giản.

Chưa cần NestJS, PostgreSQL, Redis hoặc BullMQ ở giai đoạn thử nghiệm core.

Có thể tích hợp NestJS ở giai đoạn phát triển API sau này.

### 7.2 Suggested project structure

    ai-video-core/
      src/
        core/
          contracts/
          domain/
          pipeline/
          errors/
          config/
        engines/
          planner/
          assets/
          voice/
          captions/
          style/
          renderer/
          validation/
        providers/
          ollama/
          template-planner/
          vieneu/
          system-tts/
          ffmpeg/
          hyperframes/
        templates/
          premium/
          energetic/
          minimal/
        infrastructure/
          filesystem/
          process/
          cache/
          resources/
          logging/
        cli/
      schemas/
      fixtures/
      tests/
        unit/
        integration/
        e2e/
      scripts/
      workspace/
      reports/
      docs/
        adr/
      README.md

Điều chỉnh structure nếu cần, nhưng phải duy trì separation of concerns.

### 7.3 Engine interfaces

Thiết kế interfaces tương ứng với:

    CreativePlanner
    AssetProcessor
    VoiceProvider
    CaptionProvider
    StyleResolver
    VideoRenderer
    QualityValidator
    ResourceManager

Ví dụ VideoRenderer phải có các khả năng tương đương:

    interface VideoRenderer {
      capabilities(): Promise<RendererCapabilities>;
      validate(project: VideoProject): Promise<ValidationResult>;
      render(
        project: VideoProject,
        options: RenderOptions
      ): Promise<RenderResult>;
    }

RenderOptions nên hỗ trợ progress reporting, cancellation, timeout và quality profile.

Không để business logic gọi trực tiếp FFmpeg hoặc Ollama ở nhiều nơi.

---

## 8. PHASE 3 — INPUT CONTRACT

Thiết kế VideoGenerationRequest schema có thể mở rộng.

Ví dụ request:

    {
      "prompt": "Tạo video quảng cáo tai nghe phong cách cao cấp, giọng nữ, nhịp nhanh.",
      "contentType": "product_marketing",
      "language": "vi-VN",
      "durationSeconds": 15,
      "aspectRatio": "9:16",
      "assets": [
        {
          "id": "image-01",
          "type": "image",
          "path": "./assets/front.jpg",
          "description": "Mặt trước sản phẩm"
        },
        {
          "id": "image-02",
          "type": "image",
          "path": "./assets/detail.jpg",
          "description": "Chi tiết sản phẩm"
        }
      ],
      "information": {
        "name": "Wireless Headphone A01",
        "price": "399.000 VND",
        "features": [
          "Bluetooth",
          "Thiết kế gập gọn",
          "Đệm tai mềm"
        ]
      },
      "preferences": {
        "voice": "female",
        "captions": true,
        "music": false,
        "quality": "auto"
      }
    }

Yêu cầu:

- Prompt là nguồn thể hiện creative intent.
- Information là nguồn dữ liệu factual.
- Assets là nguồn hình ảnh thực tế.
- Preferences chứa các constraint do người dùng chọn.
- Không tự tạo dữ liệu giá hoặc tính năng không có trong information.
- Nếu preference và prompt xung đột, ưu tiên constraint được khai báo rõ và ghi warning.
- Không biến tất cả contentType thành cấu trúc product marketing.
- Validate input bằng Zod hoặc JSON Schema.
- Có version cho schema.
- Có thông báo lỗi dễ hiểu.

Hỗ trợ tối thiểu JPG, PNG và WebP.

HEIC, video input, audio input có thể được bổ sung sau khi POC hoạt động.

---

## 9. PHASE 4 — CREATIVE DIRECTOR AND STORYBOARD

Đây là phần tạo ra giá trị khác biệt của sản phẩm.

### 9.1 Creative intent extraction

AI phải phân tích:

- Mục đích video.
- Target audience nếu được cung cấp.
- Ngôn ngữ.
- Tone of voice.
- Content category.
- Desired visual style.
- Pace.
- Duration.
- Key messages.
- Call to action.
- Constraints.
- Information được phép sử dụng.

CreativePlan có thể bao gồm:

    objective
    audience
    contentStrategy
    visualDirection
    colorPalette
    typography
    pacing
    narrationStyle
    hook
    keyMessages
    callToAction
    scenePlan
    factualReferences

### 9.2 Storyboard generation

Mỗi scene phải có:

- Scene ID.
- Scene purpose.
- Start time hoặc duration.
- Asset references.
- Layout type.
- Background style.
- Text overlay.
- Voiceover text.
- Motion preset.
- Transition preset.
- Caption style.
- Factual source references.

Không chỉ chọn ảnh ngẫu nhiên rồi thêm một đoạn text lên ảnh.

Ví dụ cấu trúc video affiliate 15 giây:

- Scene 1: Hook — 2.5 giây.
- Scene 2: Product introduction — 3 giây.
- Scene 3: Product features — 4.5 giây.
- Scene 4: Product detail — 3 giây.
- Scene 5: CTA — 2 giây.

Đây chỉ là một cấu trúc tham khảo, không hardcode cho mọi video.

### 9.3 Planner providers

Implement ít nhất hai provider:

**TemplatePlanner**

- Hoạt động không cần LLM.
- Dùng cho smoke test.
- Là fallback khi máy không đủ tài nguyên.
- Kết quả cần thay đổi theo contentType và style.
- Không giả vờ hiểu mọi natural-language prompt.

**LocalLLMPlanner**

- Sử dụng Ollama hoặc inference engine phù hợp.
- Ưu tiên model đã có trên máy.
- Nếu cần tải model, bắt đầu từ model nhỏ đã được đánh giá.
- Sử dụng structured JSON output.
- Validate output.
- Giới hạn context.
- Giới hạn retry.
- Timeout rõ ràng.
- Unload model sau khi hoàn thành khi cần thiết.

Qwen3 0.6B, 1.7B và 4B là các candidate, không phải lựa chọn bắt buộc.

Model nhỏ phải được kiểm tra chất lượng tiếng Việt và khả năng tạo structured output.

Nếu model nhỏ không đủ chất lượng, báo cáo trung thực thay vì tăng kích thước model vượt giới hạn phần cứng.

### 9.4 Image understanding

Phân biệt rõ ba mức:

Level 1 — Basic image analysis:

- Dimensions.
- Aspect ratio.
- Dominant colors.
- Orientation.
- Transparency.
- Duplicate detection.

Level 2 — User-provided semantics:

- Image description.
- Asset role.
- Product detail information.
- Front view, side view, lifestyle, detail.

Level 3 — Vision model:

- Hiểu nội dung thực tế trong ảnh.
- Asset classification.
- Semantic matching giữa ảnh và scene.

P0 có thể sử dụng Level 1 + Level 2.

Vision model là optional feature và cần benchmark riêng.

Không giả vờ rằng text-only LLM có thể nhìn thấy nội dung ảnh.

Không tự động tải multimodal model lớn nếu chưa cần thiết.

### Phase 4 exit criteria

Từ cùng một bộ ảnh và thông tin:

- Prompt premium tạo storyboard premium.
- Prompt energetic tạo storyboard energetic.
- Hai storyboard khác nhau về creative direction, layout, pacing và nội dung.
- Không xuất hiện thông tin sản phẩm không được cung cấp.
- Toàn bộ storyboard có thể lưu và chỉnh sửa.

---

## 10. PHASE 5 — VIDEO COMPOSITION INTERMEDIATE REPRESENTATION

Thiết kế một VideoProject schema độc lập với renderer.

Đây là source of truth cho toàn bộ project.

Không sử dụng HTML của HyperFrames làm định dạng dữ liệu duy nhất của sản phẩm.

Ví dụ:

    {
      "schemaVersion": "1.0",
      "projectId": "demo-001",
      "canvas": {
        "width": 720,
        "height": 1280,
        "fps": 24
      },
      "durationSeconds": 15,
      "style": {
        "preset": "premium",
        "primaryColor": "#F5F5F5",
        "backgroundColor": "#171717",
        "fontFamily": "ConfiguredFont"
      },
      "scenes": [
        {
          "id": "scene-01",
          "startFrame": 0,
          "durationFrames": 72,
          "elements": [
            {
              "type": "image",
              "assetId": "image-01",
              "layout": "product_hero",
              "fit": "contain",
              "animation": {
                "preset": "slow_zoom_in",
                "intensity": 0.08
              }
            },
            {
              "type": "text",
              "content": "Thiết kế gọn gàng",
              "role": "headline"
            }
          ],
          "transition": {
            "type": "fade",
            "durationFrames": 8
          }
        }
      ],
      "audioTracks": [],
      "captionTracks": []
    }

Đây là schema minh họa, không bắt buộc copy nguyên bản.

### Requirements

- Renderer-independent.
- Schema versioning.
- Stable identifiers.
- Có frame-accurate timing.
- Không cho phép reference asset không tồn tại.
- Không cho phép scene duration âm hoặc bằng 0.
- Có validation overlap.
- Có validation total duration.
- Có validation animation capability.
- Cho phép thay thế asset.
- Cho phép thay đổi text.
- Cho phép thay đổi voice.
- Cho phép đổi phong cách.
- Cho phép render lại một phần.

Ưu tiên integer frame hoặc một đơn vị thời gian chuẩn duy nhất để tránh floating-point timing errors.

Các transition phải được tính chính xác vào total duration.

Renderer không hỗ trợ một effect phải báo lỗi hoặc sử dụng fallback được ghi nhận, không được âm thầm bỏ qua.

---

## 11. PHASE 6 — ASSET PROCESSING ENGINE

Sử dụng Sharp hoặc công nghệ phù hợp.

Implement:

- Image validation.
- EXIF orientation correction.
- Resize.
- Format normalization.
- Alpha preservation.
- Aspect ratio calculation.
- Thumbnail generation.
- Dominant color extraction.
- Duplicate detection bằng hash khi phù hợp.
- Asset cache.
- Safe file handling.

Không upscale ảnh chất lượng thấp một cách không cần thiết.

Không crop sản phẩm làm mất chi tiết quan trọng.

Ưu tiên contain đối với ảnh sản phẩm.

Sử dụng background hoặc layout phù hợp để lấp khoảng trống thay vì kéo giãn ảnh.

Background removal chỉ triển khai nếu:

- Chất lượng tốt trên ảnh thực tế.
- Không làm mất các chi tiết sản phẩm.
- Model có license phù hợp.
- Chi phí tài nguyên chấp nhận được.

Không chỉnh sửa logo, màu sắc, cấu tạo hoặc tính năng thực tế của sản phẩm.

---

## 12. PHASE 7 — VOICE AND SUBTITLE ENGINE

### 12.1 Voice provider

Ưu tiên nghiên cứu VieNeu-TTS ONNX CPU.

Trước khi cài đặt:

- Xác định phiên bản model phù hợp.
- Kiểm tra license.
- Kiểm tra model size.
- Kiểm tra khả năng chạy macOS ARM64.
- Kiểm tra existing Python environment.

Không cài PyTorch nếu ONNX CPU đã đáp ứng.

Thực hiện voice benchmark bằng:

- Một đoạn tiếng Việt ngắn.
- Một đoạn chứa giá tiền.
- Một đoạn chứa thương hiệu tiếng Anh.
- Một đoạn có từ viết tắt và dấu câu.

Đánh giá:

- Pronunciation.
- Naturalness.
- Generation time.
- Peak memory.
- Audio artifacts.
- Voice consistency.

### 12.2 Fallback

Có thể dùng system TTS trên macOS để smoke test nếu có voice tiếng Việt phù hợp.

Nếu không có voice đạt yêu cầu:

- Cho phép render silent preview.
- Cho phép sử dụng narration audio có sẵn do người dùng cung cấp.
- Ghi rõ trạng thái degraded mode.

System TTS dùng trong smoke test không mặc nhiên được coi là có quyền phân phối thương mại.

Video không có giọng đọc không được đánh dấu đạt toàn bộ P0 nếu yêu cầu đầu vào có voice.

### 12.3 Text normalization

Cần xử lý:

- Tiền tệ.
- Số.
- Đơn vị.
- Viết tắt.
- Dấu câu.
- Tiếng Việt có dấu.
- Từ tiếng Anh phổ biến.

Không thay đổi ý nghĩa factual khi normalize.

### 12.4 Subtitle timing

Không bắt buộc sử dụng Whisper ngay từ đầu.

Ưu tiên:

1. Chia narration theo scene hoặc phrase.
2. Generate audio cho từng đoạn phù hợp.
3. Đo duration thực tế bằng FFprobe.
4. Tạo subtitle timestamps dựa trên thời lượng audio.
5. Ghép audio theo timeline.
6. Điều chỉnh scene timing nếu cần.

Nếu provider hỗ trợ timestamp chính xác, tận dụng capability đó.

Whisper chỉ tích hợp khi cần word-level alignment hoặc độ chính xác cao hơn.

Không quảng cáo word-level karaoke subtitle nếu chỉ có sentence-level timestamps.

### 12.5 Timing adjustment

Nếu voice dài hơn scene:

- Rút gọn script mà không mất thông tin quan trọng.
- Điều chỉnh scene duration.
- Phân bổ lại timeline.
- Hoặc tăng tốc giọng đọc trong giới hạn tự nhiên.

Không cắt lời thoại giữa câu.

Không kéo giãn tốc độ audio quá mức chỉ để đạt duration.

### 12.6 Audio quality

- Không clipping.
- Không có khoảng lặng bất thường.
- Voice volume nhất quán.
- Background music phải giảm âm lượng khi có voice.
- Không tự tải nhạc không rõ bản quyền.
- Có thể tắt nhạc hoàn toàn.

---

## 13. PHASE 8 — VISUAL DESIGN AND MOTION SYSTEM

Video phải có chất lượng hình ảnh đủ tốt để đánh giá tiềm năng thương mại.

Không chấp nhận kết quả chỉ là slideshow đơn giản với text mặc định, trừ khi đó là smoke test.

### 13.1 Design tokens

Thiết kế hệ thống:

- Color tokens.
- Typography tokens.
- Spacing tokens.
- Safe area.
- Border radius.
- Shadow.
- Gradient.
- Background treatment.
- Motion timing.
- Easing presets.
- Transition presets.

Font phải hỗ trợ tiếng Việt đầy đủ và có giấy phép phù hợp.

### 13.2 Style presets

Implement ít nhất ba style có sự khác biệt rõ ràng.

**Premium**

- Màu sắc tinh tế.
- Typography có hierarchy.
- Negative space.
- Chuyển động nhẹ nhàng.
- Product hero lớn.
- Hạn chế hiệu ứng dư thừa.

**Energetic**

- Màu sắc tương phản.
- Typography đậm.
- Nhịp độ nhanh.
- Pop-in.
- Motion graphics.
- Chuyển cảnh ngắn.

**Minimal**

- Bố cục sạch.
- Nhiều khoảng trắng.
- Chữ dễ đọc.
- Chuyển động đơn giản.
- Tập trung vào nội dung và sản phẩm.

Style phải ảnh hưởng tới cả creative plan và render output.

### 13.3 Reusable scene layouts

Implement tối thiểu các layout:

- Product hero.
- Product detail.
- Feature highlight.
- Text-first hook.
- Split image and text.
- Price reveal.
- CTA end card.
- General storytelling scene.

Không tạo hàng chục layout nếu chưa có layout nào đạt chất lượng.

### 13.4 Motion presets

- Fade in/out.
- Slide in.
- Scale in.
- Slow zoom.
- Pan.
- Text reveal.
- Staggered entrance.
- Simple crossfade.

Optional:

- Parallax.
- Mask reveal.
- Kinetic typography.
- Dynamic background.

Chỉ sử dụng optional effects nếu hardware profile cho phép.

### 13.5 Visual constraints

- Không text overflow.
- Không text clipping.
- Không bóp méo ảnh.
- Không đặt chữ che toàn bộ sản phẩm.
- Không subtitle nằm ngoài safe area.
- Không animation rung giật bất thường.
- Không chữ quá nhỏ.
- Không thay đổi layout thiếu nhất quán.
- Không sử dụng chuyển cảnh phức tạp chỉ để làm video trông có nhiều hiệu ứng.

Thiết kế safe area có thể cấu hình theo nền tảng.

Không giả định một safe area cố định sẽ luôn phù hợp với mọi giao diện TikTok, Shorts và Reels.

---

## 14. PHASE 9 — RENDER ENGINE

### 14.1 FFmpeg adapter

Implement lightweight rendering với:

- Image to scene.
- Scale.
- Crop hoặc contain.
- Background.
- Text overlay.
- Subtitle rendering.
- Basic animation.
- Basic transition.
- Audio muxing.
- Final MP4 encoding.

Ưu tiên pipeline giảm intermediate files và giới hạn memory.

Sử dụng hardware encoder nếu benchmark xác nhận hoạt động và output đạt chất lượng.

Fallback sang software encoder phù hợp nếu cần.

### 14.2 HyperFrames adapter

Nếu benchmark đạt:

- Chuyển VideoProject IR thành HTML composition.
- Sử dụng template và animation tái sử dụng.
- Resolve asset paths.
- Validate composition.
- Preview.
- Inspect frames.
- Local render.
- Capture progress.
- Handle process failure.

Không để LLM tự sinh arbitrary JavaScript rồi thực thi trực tiếp.

AI chỉ trả về dữ liệu declarative đã validate.

HTML, CSS và animation code phải được tạo từ template và preset được kiểm soát.

### 14.3 Renderer selection

Renderer được chọn dựa trên:

- Hardware profile.
- Benchmark results.
- Animation requirements.
- Target resolution.
- Available memory.
- Renderer capabilities.

Cho phép override bằng configuration.

Nếu HyperFrames không khả thi trên máy hiện tại, tiếp tục bằng FFmpeg thay vì làm toàn bộ dự án bị block.

### 14.4 Output specification

Default:

- MP4 container.
- H.264 video.
- AAC audio nếu có audio.
- yuv420p.
- Vertical 9:16.
- 24 hoặc 30 FPS.
- Fast start nếu hỗ trợ.
- 15 giây mặc định.
- 720 × 1280 nếu benchmark đạt.

Draft:

- 360 × 640 hoặc 540 × 960.
- Ưu tiên tốc độ.

1080 × 1920 là optional profile, không phải mặc định bắt buộc.

---

## 15. PHASE 10 — PIPELINE ORCHESTRATION AND RELIABILITY

Implement pipeline theo thứ tự:

    RECEIVED
    VALIDATING_INPUT
    CHECKING_RESOURCES
    PROCESSING_ASSETS
    GENERATING_CREATIVE_PLAN
    GENERATING_STORYBOARD
    GENERATING_VOICE
    ALIGNING_TIMELINE
    GENERATING_CAPTIONS
    BUILDING_COMPOSITION
    RENDERING
    VALIDATING_OUTPUT
    COMPLETED

Additional states:

    FAILED
    CANCELLED
    DEGRADED
    RETRYING

### Requirements

- Checkpoint cho từng stage.
- Progress reporting.
- Stage-specific timeout.
- Error classification.
- Có thể retry từ stage lỗi.
- Không regenerate toàn bộ nếu chỉ lỗi ở render.
- Không retry deterministic validation error.
- Cache theo content hash, provider version và configuration.
- Invalidate downstream cache khi input liên quan thay đổi.
- Tách workspace giữa các job.
- Render concurrency mặc định 1.
- Cancel phải dừng subprocess và child process liên quan.
- Cleanup file tạm an toàn.
- Atomic final output khi có thể.
- Không đánh dấu COMPLETED trước khi QualityValidator pass.

Chưa cần Redis, distributed queue hoặc database server.

Có thể sử dụng local manifest hoặc SQLite nếu thực sự cần persistence.

### Security

- Validate file magic bytes.
- Giới hạn image dimensions và file size.
- Chống path traversal.
- Không sử dụng shell command được nối từ prompt.
- Spawn subprocess bằng argument array.
- Không thực thi code do LLM tạo.
- Không đọc file ngoài workspace khi xử lý request.
- Không tự tải URL từ nội dung prompt.
- Không upload ảnh hoặc thông tin sản phẩm ra dịch vụ bên ngoài khi chưa được phép.
- Không xóa file nguồn của người dùng.

---

## 16. PHASE 11 — CLI AND MINIMAL USER EXPERIENCE

POC phải có CLI hoạt động trước.

Đề xuất commands:

    pnpm core:doctor
    pnpm core:benchmark
    pnpm core:generate --input ./fixtures/product-demo/request.json
    pnpm core:preview --project ./workspace/demo/project.json
    pnpm core:render --project ./workspace/demo/project.json
    pnpm core:validate --video ./workspace/demo/output.mp4

Có thể thay đổi command naming cho phù hợp, nhưng phải document đầy đủ.

CLI generate phải tự chạy toàn bộ pipeline từ input đến MP4.

Không yêu cầu developer chỉnh code hoặc sửa storyboard thủ công giữa các stage trong happy path.

Nếu CLI đã hoàn thành, có thể bổ sung minimal local web UI:

- Upload images.
- Nhập prompt.
- Nhập information.
- Chọn duration.
- Chọn voice.
- Chọn quality.
- Generate button.
- Hiển thị progress.
- Preview video.
- Download MP4.

Không đầu tư vào UI phức tạp ở giai đoạn này.

---

## 17. PHASE 12 — EDITABILITY

Sau khi generate thành công, lưu project với cấu trúc tương đương:

    workspace/job-id/
      request.json
      manifest.json
      assets/
      creative-plan.json
      storyboard.json
      project.json
      audio/
      captions/
      composition/
      output/
        final.mp4
        thumbnail.jpg
      logs/
      report.json

Người dùng hoặc developer phải có khả năng:

- Thay đổi một đoạn text.
- Thay đổi màu sắc.
- Thay đổi ảnh.
- Thay đổi animation preset.
- Thay đổi scene duration.
- Thay đổi voiceover.
- Render lại project.

Không cần gọi LLM lại cho việc đổi màu hoặc thay ảnh nếu creative plan không thay đổi.

Không cần tạo lại voice khi chỉ thay đổi visual.

Đây là yêu cầu quan trọng để tránh phụ thuộc vào AI generation không thể kiểm soát.

---

## 18. PHASE 13 — QUALITY VALIDATION

### 18.1 Automated technical validation

Sử dụng FFprobe và các phương pháp thích hợp để kiểm tra:

- Output file tồn tại.
- File có thể decode.
- Codec đúng.
- Resolution đúng.
- FPS đúng.
- Duration phù hợp.
- Audio stream tồn tại khi được yêu cầu.
- Không có lỗi encode nghiêm trọng.
- Không có black frame ngoài các transition chủ đích.
- Không có freeze bất thường.
- Không có audio clipping.
- Asset references hợp lệ.
- Subtitle không vượt video duration.

### 18.2 Visual validation

Trích xuất:

- Frame đầu.
- Frame cuối.
- Frame giữa từng scene.
- Frame trước và sau transition.
- Frame tại thời điểm hiển thị giá.
- Frame tại thời điểm CTA.

Tạo contact sheet để review toàn bộ bố cục.

Kiểm tra:

- Typography.
- Text overflow.
- Product visibility.
- Aspect ratio.
- Visual hierarchy.
- Safe area.
- Transition consistency.
- Subtitle readability.
- Brand consistency.

Agent phải thực sự xem các frame nếu có khả năng visual inspection.

Nếu agent không thể xem video hoặc frame, phải báo rõ những phần cần human review. Không tự kết luận video đẹp.

### 18.3 Factual validation

- Tên sản phẩm chính xác.
- Giá chính xác nếu được cung cấp.
- Tính năng chỉ lấy từ information.
- Không tự tạo discount.
- Không tự tạo review hoặc testimonial.
- Không claim đã trải nghiệm sản phẩm khi không có bằng chứng.
- Không sinh kết quả sử dụng sai thực tế.
- Không thay đổi sản phẩm thành một sản phẩm khác.

### 18.4 Prompt adherence validation

Kiểm tra cùng một bộ ảnh với ba prompt khác nhau.

Prompt A:

“Tạo video giới thiệu sản phẩm phong cách cao cấp, nền tối, chuyển động chậm, ít chữ.”

Prompt B:

“Tạo video năng động, dành cho người trẻ, chữ lớn, màu sắc tươi sáng, nhịp nhanh.”

Prompt C:

“Tạo video tối giản, nền sáng, tập trung vào thông tin sản phẩm, không nhạc nền.”

Expected:

- Creative plan khác nhau.
- Scene arrangement có khác biệt phù hợp.
- Typography khác nhau.
- Color palette khác nhau.
- Animation và pace khác nhau.
- Voice tone phù hợp trong phạm vi provider hỗ trợ.
- Music disabled cho Prompt C.
- Product facts không thay đổi.

Không đánh giá prompt adherence chỉ bằng việc output có chứa từ premium hoặc energetic.

---

## 19. PHASE 14 — END-TO-END TEST CASES

### TC01 — Basic generation

Input:

- 1 image.
- Prompt.
- Product information.

Expected:

- Video 10–15 giây.
- Có nội dung phù hợp.
- Có composition project.
- Có MP4 hợp lệ.

### TC02 — Multiple images

Input:

- 3–5 images.
- Asset descriptions.
- Product features.

Expected:

- Sử dụng hình ảnh phù hợp với các scene.
- Không crop sai sản phẩm.
- Không lặp hình ảnh một cách vô nghĩa.

### TC03 — Premium versus energetic

Input:

- Cùng assets.
- Cùng product facts.
- Hai prompt khác nhau.

Expected:

- Hai video khác biệt rõ về style và pacing.

### TC04 — Vietnamese narration

Input:

- Tiếng Việt có dấu.
- Giá tiền.
- Từ tiếng Anh.

Expected:

- Giọng đọc dễ hiểu.
- Không mất chữ.
- Subtitle đúng với narration.
- Audio không bị cắt giữa câu.

### TC05 — Weak hardware mode

Input:

- LOW profile.

Expected:

- Concurrency 1.
- Không tải model lớn ngoài dự kiến.
- Có thể giảm resolution.
- Có thể lựa chọn renderer nhẹ hơn.
- Không crash toàn hệ thống.

### TC06 — Invalid image

Expected:

- Validation error rõ ràng.
- Không gọi LLM hoặc TTS không cần thiết.
- Không tạo output giả.

### TC07 — LLM unavailable

Expected:

- Có thể dùng template fallback nếu cho phép.
- Ghi rõ degraded mode.
- Không giả vờ đã hoàn thành natural-language planning.

### TC08 — TTS unavailable

Expected:

- Có thể dùng voice fallback hoặc silent preview.
- Ghi rõ voice generation chưa đạt yêu cầu.

### TC09 — Render failure

Expected:

- Có log.
- Audio và storyboard đã tạo được giữ lại.
- Có thể retry riêng render stage.

### TC10 — Cache and rerender

Thay đổi một màu hoặc animation.

Expected:

- Không gọi lại LLM.
- Không tạo lại voice.
- Có video mới.

### TC11 — Non-affiliate use case

Input:

- Hình ảnh ứng dụng hoặc chủ đề giáo dục.
- Prompt giới thiệu tính năng hoặc giải thích kiến thức.

Expected:

- Không bắt buộc có giá tiền.
- Không tự chèn shopping CTA.
- Sử dụng chung core pipeline.

### TC12 — Cancellation and cleanup

Expected:

- Subprocess được dừng.
- Không có process chạy ngầm ngoài dự kiến.
- Không xóa file nguồn.
- Temporary files được xử lý an toàn.

---

## 20. PERFORMANCE ACCEPTANCE TARGETS

Đây là mục tiêu thử nghiệm, không phải kết quả đã xác minh.

Initial low-hardware targets:

- 5-second 360p smoke test render: mục tiêu dưới 60 giây.
- 15-second draft: mục tiêu dưới 120 giây.
- 15-second 720p final video: mục tiêu render dưới 180 giây.
- Full pipeline 15 giây: mục tiêu dưới 5 phút sau khi setup hoàn tất.
- Không có out-of-memory.
- Không có sustained critical memory pressure.
- Không tăng swap liên tục trong các lần chạy liên tiếp.
- Không vượt disk safety reserve.
- Không sử dụng paid API.

Đo riêng thời gian tải/cài đặt model, cold start và warm run.

Thực hiện tối thiểu ba lần benchmark đối với profile được lựa chọn nếu tài nguyên cho phép.

Báo cáo median và kết quả chậm nhất quan sát được.

Nếu không đạt mục tiêu:

- Xác định bottleneck.
- Giảm resolution.
- Giảm FPS nếu phù hợp.
- Tối ưu animation.
- Giảm browser workers.
- Chuyển renderer.
- Giảm LLM context.
- Giải phóng model khỏi memory.
- Tận dụng hardware encoder khi đã kiểm chứng.
- Cache các thành phần có thể tái sử dụng.

Không giảm chất lượng một cách âm thầm.

Mọi thay đổi output phải xuất hiện trong report.

---

## 21. QUALITY SCORECARD

Đánh giá mỗi video theo thang 100 điểm:

- Prompt adherence: 20 điểm.
- Visual design: 20 điểm.
- Product/content accuracy: 20 điểm.
- Animation and pacing: 10 điểm.
- Voice quality: 10 điểm.
- Subtitle readability and synchronization: 10 điểm.
- Technical output quality: 10 điểm.

Target: tối thiểu 80/100 trong human-assisted review.

Mandatory gates:

- Video phải mở và decode được.
- Không có thông tin sản phẩm sai.
- Không có lỗi layout nghiêm trọng.
- Không cắt mất narration khi voice được yêu cầu.
- Không vượt resource safety limits.
- Không có lỗi license đã xác định mà chưa được xử lý.

Video không được coi là đạt chỉ vì tổng điểm cao trong khi vi phạm mandatory gate.

Phân biệt rõ automated score, agent visual assessment và human review.

Không tự chấm điểm tối đa nếu chưa thực hiện kiểm tra.

---

## 22. REQUIRED DELIVERABLES

Khi kết thúc POC, phải cung cấp:

1. Source code có thể chạy được.
2. Dependency lockfiles.
3. README với setup instructions.
4. AGENTS.md để agent khác có thể tiếp tục.
5. Hardware report.
6. Open source evaluation report.
7. Engine benchmark report.
8. Architecture documentation.
9. Architecture Decision Records.
10. Input schema.
11. Video composition schema.
12. Sample requests.
13. Editable sample projects.
14. Automated tests.
15. Actual test results.
16. Ít nhất ba video MP4 nếu phần cứng cho phép:
    - Premium affiliate video.
    - Energetic affiliate video.
    - Non-affiliate video.
17. Contact sheets của video đã tạo.
18. Resource usage report.
19. Known limitations.
20. License inventory và third-party notices.
21. Recommendations cho giai đoạn tiếp theo.

Nếu không thể hoàn thành tất cả, phải giữ lại deliverable thực tế đã hoàn thành và chỉ rõ blocker.

Không thay thế file MP4 thực tế bằng mockup hoặc screenshot rồi tuyên bố đã tạo video.

---

## 23. IMPLEMENTATION ORDER

Thực hiện theo milestones:

M0 — Hardware audit.

M1 — FFmpeg smoke test.

M2 — HyperFrames comparison nếu khả thi.

M3 — Manual JSON composition to MP4.

M4 — Asset processing.

M5 — Template planner.

M6 — Local LLM planner.

M7 — Voice generation.

M8 — Subtitle and timeline alignment.

M9 — Premium, energetic và minimal styles.

M10 — End-to-end generation.

M11 — Cache, retry, cancellation và resource protection.

M12 — Quality validation and optimization.

M13 — Final benchmark and documentation.

Mỗi milestone phải có deliverable, validation và actual result.

Không tích hợp LLM trước khi có khả năng render video từ manual JSON.

Không xây UI hoàn chỉnh trước khi CLI end-to-end hoạt động.

---

## 24. WORKING PROTOCOL

Bắt đầu ngay bằng Phase 0.

Sau khi hoàn thành từng milestone, ghi nhận:

- What was implemented.
- Files changed.
- Dependencies added.
- Commands executed.
- Actual test results.
- Resource usage.
- Problems discovered.
- Decisions made.
- Remaining limitations.
- Next implementation step.

Chủ động sửa lỗi và tiếp tục các bước khả thi.

Không hỏi developer về các quyết định kỹ thuật nhỏ có thể tự xác minh.

Chỉ cần dừng hoặc yêu cầu xác nhận khi:

- Có nguy cơ làm mất dữ liệu.
- Cần thao tác hệ thống nhạy cảm.
- Vượt resource budget.
- Cần tải model lớn ngoài phạm vi.
- Cần sử dụng dịch vụ trả phí.
- Cần gửi dữ liệu người dùng ra bên ngoài.
- Có vấn đề license nghiêm trọng.

Nếu công nghệ đề xuất không khả thi, nghiên cứu lựa chọn thay thế và tiếp tục bằng phương án nhẹ hơn.

Không over-engineer.

Không fabricate test results.

Không tự tuyên bố hoàn thành khi chưa có output MP4 thực tế.

Final objective:

**Build a working, resource-efficient, modular, editable AI Video Generation Core that transforms prompts, images and structured information into high-quality short-form videos using free and locally executable technologies.**