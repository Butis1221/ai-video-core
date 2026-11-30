import { CoreError } from '../../core/errors.js';

export const ollamaHost = () => {
  const h = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
  return h.startsWith('http') ? h.replace(/\/$/, '') : `http://${h}`;
};

async function call<T>(pathname: string, init: RequestInit & { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), init.timeoutMs ?? 10_000);
  const onAbort = () => ctrl.abort(new Error('cancelled'));
  init.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(`${ollamaHost()}${pathname}`, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new CoreError('provider', 'OLLAMA_HTTP', `Ollama ${pathname} returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof CoreError) throw e;
    if (init.signal?.aborted) throw new CoreError('cancelled', 'CANCELLED', 'LLM request cancelled', { retryable: false });
    if (ctrl.signal.aborted) throw new CoreError('timeout', 'OLLAMA_TIMEOUT', `Ollama ${pathname} timed out after ${init.timeoutMs ?? 10000} ms`);
    throw new CoreError('provider', 'OLLAMA_UNREACHABLE', `Ollama not reachable at ${ollamaHost()}: ${(e as Error).message}`, { cause: e });
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener('abort', onAbort);
  }
}

export async function listOllamaModels(): Promise<{ name: string; sizeGb: number }[]> {
  const r = await call<{ models: { name: string; size: number }[] }>('/api/tags', { timeoutMs: 3000 });
  return r.models.map((m) => ({ name: m.name, sizeGb: Number((m.size / 1e9).toFixed(2)) }));
}

export interface OllamaChatRequest {
  model: string;
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  /** JSON schema for structured output (Ollama >= 0.5). */
  format?: unknown;
  options?: { num_ctx?: number; temperature?: number; num_predict?: number; seed?: number };
  keepAlive?: string | number;
  think?: boolean;
}

export async function ollamaChat(req: OllamaChatRequest, opts: { timeoutMs: number; signal?: AbortSignal }) {
  const body = {
    model: req.model,
    messages: req.messages,
    stream: false,
    format: req.format,
    options: req.options,
    keep_alive: req.keepAlive ?? '30s',
    ...(req.think !== undefined ? { think: req.think } : {}),
  };
  const r = await call<{ message: { content: string }; eval_count?: number; prompt_eval_count?: number; total_duration?: number; load_duration?: number }>('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: opts.timeoutMs,
    signal: opts.signal,
  });
  return {
    content: r.message.content,
    stats: {
      promptTokens: r.prompt_eval_count,
      outputTokens: r.eval_count,
      totalMs: r.total_duration ? Math.round(r.total_duration / 1e6) : undefined,
      loadMs: r.load_duration ? Math.round(r.load_duration / 1e6) : undefined,
    },
  };
}

/** Ask Ollama to drop the model from memory now (keep_alive: 0). */
export async function unloadOllamaModel(model: string) {
  try {
    await call('/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, keep_alive: 0 }), timeoutMs: 10_000 });
  } catch {
    /* best effort */
  }
}
