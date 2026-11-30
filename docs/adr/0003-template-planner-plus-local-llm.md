# ADR 0003: Deterministic TemplatePlanner + optional local LLM planner with slot-filled facts

Status: accepted

## Context
Small local models (Qwen3 0.6B-4B) are unreliable at Vietnamese copy and strict JSON, and must
never invent prices, discounts or reviews. The machine may not run an LLM at all.

## Decision
- `TemplatePlanner` (no LLM): extracts intent cues from the prompt (style, pace, colour, density,
  music, voice, audience; Vietnamese + English keywords), picks a scene structure per content type
  and style, budgets narration words for the duration, writes copy only from `information` facts.
  It does not claim to understand arbitrary instructions: matched cues are recorded in the plan.
- `LocalLLMPlanner` (Ollama, `format` = JSON schema, `num_ctx` from the profile, `think:false` for
  Qwen3, timeout, at most `maxRetries` retries with the validation errors fed back, model unloaded
  with `keep_alive: 0` afterwards). The LLM only chooses enums and short copy, and references facts
  by id. Every number / claim is checked by the fact guard; failures fall back to the template
  planner and the job is marked DEGRADED.
- `planner: auto` uses the LLM when a suitable model is installed, otherwise the template planner
  (DEGRADED). `planner: template` is a normal, non-degraded choice.

## Consequences
The same facts reach the video whatever the planner. Quality of LLM copy still needs a benchmark on
the target Mac (`--planner llm --model qwen3:1.7b`); it could not be run in the cloud sandbox
(no Ollama registry access) and is reported as not verified.
