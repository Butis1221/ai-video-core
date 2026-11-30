# ADR 0007: Security boundaries

Status: accepted

- Asset paths resolve inside the request file's folder (or explicit `allowedAssetRoots`); traversal is refused.
- Image type from magic bytes, size / pixel / dimension limits before decoding; JPG, PNG, WebP only.
- Subprocesses are spawned with argument arrays in their own process group (cancel kills the tree).
- LLM output is data only: Zod-validated enums and strings; no code from the model is executed.
  HyperFrames HTML comes from fixed templates; text is HTML-escaped.
- No URL from a prompt is fetched; nothing is uploaded. The only network use is the explicit
  `core:models install` (GitHub release, disk check first) and optional Ollama on localhost.
- Final outputs are written to a temp name and renamed (atomic); user source files are never modified.
