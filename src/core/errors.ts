/**
 * Error taxonomy for the pipeline. `retryable` tells the orchestrator whether retrying the same
 * stage can help: deterministic validation errors are never retried.
 */
export type ErrorKind =
  | 'validation' // bad input / bad plan / bad composition: deterministic, never retried
  | 'resource' // not enough RAM / disk, limits exceeded
  | 'provider' // LLM / TTS / renderer unavailable or returned garbage
  | 'render' // ffmpeg / browser failure
  | 'timeout'
  | 'cancelled'
  | 'internal';

export class CoreError extends Error {
  readonly kind: ErrorKind;
  readonly code: string;
  readonly retryable: boolean;
  readonly details?: unknown;
  stage?: string;

  constructor(kind: ErrorKind, code: string, message: string, opts: { retryable?: boolean; details?: unknown; cause?: unknown; stage?: string } = {}) {
    super(message, { cause: opts.cause });
    this.name = 'CoreError';
    this.kind = kind;
    this.code = code;
    this.retryable = opts.retryable ?? (kind === 'provider' || kind === 'render' || kind === 'timeout');
    this.details = opts.details;
    this.stage = opts.stage;
  }

  toJSON() {
    return { kind: this.kind, code: this.code, message: this.message, retryable: this.retryable, stage: this.stage, details: this.details };
  }
}

export const isCoreError = (e: unknown): e is CoreError => e instanceof CoreError;

export function toCoreError(e: unknown, fallbackKind: ErrorKind = 'internal'): CoreError {
  if (e instanceof CoreError) return e;
  if (e instanceof Error && e.name === 'AbortError') return new CoreError('cancelled', 'CANCELLED', 'Job was cancelled', { cause: e, retryable: false });
  const msg = e instanceof Error ? e.message : String(e);
  return new CoreError(fallbackKind, 'UNEXPECTED', msg, { cause: e });
}
