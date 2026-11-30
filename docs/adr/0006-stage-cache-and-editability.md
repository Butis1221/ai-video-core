# ADR 0006: File-based stage checkpoints with input hashes (no database / queue)

Status: accepted

Each job lives in `workspace/<job-id>/` with one output file per stage and `manifest.json`
recording, per stage, its input hash, output hash, attempts, time and peak RSS. Re-running a job
reuses every stage whose input hash is unchanged; `--from <STAGE>` forces later stages. Hashes
include code versions (`TEMPLATE_PLANNER_VERSION`, `LAYOUT_VERSION`, `ASSET_PROCESSOR_VERSION`,
renderer versions), provider identity and the content hashes of inputs.

Hand edits are detected: an edited `storyboard.json` or `project.json` is used and reported.
TTS clips are cached per (provider, voice, normalised text, speed), so restyling or re-laying out a
video never calls the TTS again (TC10, TC10b in `tests/e2e`).

Retries: provider / render / timeout errors are retried once at the stage level; deterministic
validation errors are not. Cancel aborts the stage signal, which kills the subprocess group.
No Redis, queue or SQL server is needed at this stage.
