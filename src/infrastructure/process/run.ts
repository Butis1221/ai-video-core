import { spawn } from 'node:child_process';
import { CoreError } from '../../core/errors.js';
import { ProcessTreeMonitor, type ProcessTreeSample } from '../resources/monitor.js';

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
  stdin?: string | Buffer;
  /** Called for every stderr line (ffmpeg progress, etc.). */
  onStderrLine?: (line: string) => void;
  onStdoutLine?: (line: string) => void;
  /** Sample the RSS of the whole process tree while it runs. */
  monitor?: boolean;
  /** Keep at most this many bytes of stdout/stderr (tail). */
  maxBuffer?: number;
  /** Non-zero exit codes that should not throw. */
  okCodes?: number[];
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  resources?: ProcessTreeSample;
}

const KILL_GRACE_MS = 3000;

/**
 * Spawn a subprocess with an argument array (never a shell string), in its own process group so a
 * cancel or timeout kills every child it started (ffmpeg, chrome, python...).
 */
export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const maxBuffer = opts.maxBuffer ?? 4 * 1024 * 1024;
  const started = Date.now();
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new CoreError('cancelled', 'CANCELLED', `Cancelled before starting ${cmd}`, { retryable: false }));
      return;
    }
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    const monitor = opts.monitor && child.pid ? new ProcessTreeMonitor(child.pid) : undefined;
    monitor?.start();

    let stdout = '';
    let stderr = '';
    let outLineBuf = '';
    let errLineBuf = '';
    let killedBy: 'timeout' | 'cancel' | undefined;

    const append = (cur: string, chunk: string) => {
      const s = cur + chunk;
      return s.length > maxBuffer ? s.slice(s.length - maxBuffer) : s;
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c: string) => {
      stdout = append(stdout, c);
      if (opts.onStdoutLine) {
        outLineBuf += c;
        const lines = outLineBuf.split(/\r?\n|\r/);
        outLineBuf = lines.pop() ?? '';
        for (const l of lines) opts.onStdoutLine(l);
      }
    });
    child.stderr.on('data', (c: string) => {
      stderr = append(stderr, c);
      if (opts.onStderrLine) {
        errLineBuf += c;
        const lines = errLineBuf.split(/\r?\n|\r/);
        errLineBuf = lines.pop() ?? '';
        for (const l of lines) opts.onStderrLine(l);
      }
    });

    const killTree = (sig: NodeJS.Signals) => {
      if (!child.pid) return;
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, sig);
        else child.kill(sig);
      } catch {
        /* already gone */
      }
    };
    const terminate = (why: 'timeout' | 'cancel') => {
      if (killedBy) return;
      killedBy = why;
      killTree('SIGTERM');
      setTimeout(() => killTree('SIGKILL'), KILL_GRACE_MS).unref();
    };

    const timer = opts.timeoutMs ? setTimeout(() => terminate('timeout'), opts.timeoutMs) : undefined;
    timer?.unref();
    const onAbort = () => terminate('cancel');
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      monitor?.stop();
      opts.signal?.removeEventListener('abort', onAbort);
      reject(new CoreError('provider', 'SPAWN_FAILED', `Cannot start ${cmd}: ${err.message}`, { cause: err, retryable: false }));
    });

    child.on('close', (code, sig) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      const resources = monitor?.stop();
      const durationMs = Date.now() - started;
      if (killedBy === 'cancel') {
        reject(new CoreError('cancelled', 'CANCELLED', `${cmd} was cancelled`, { retryable: false }));
        return;
      }
      if (killedBy === 'timeout') {
        reject(new CoreError('timeout', 'TIMEOUT', `${cmd} exceeded ${opts.timeoutMs} ms`, { details: { stderr: stderr.slice(-2000) } }));
        return;
      }
      const exit = code ?? (sig ? 128 : 1);
      if (exit !== 0 && !(opts.okCodes ?? []).includes(exit)) {
        reject(
          new CoreError('render', 'PROCESS_FAILED', `${cmd} exited with ${exit}${sig ? ` (${sig})` : ''}`, {
            details: { args: args.slice(0, 60), stderr: stderr.slice(-4000) },
          }),
        );
        return;
      }
      resolve({ code: exit, stdout, stderr, durationMs, resources });
    });

    if (opts.stdin !== undefined) child.stdin.end(opts.stdin);
    else child.stdin.end();
  });
}

/** Run and return stdout, or undefined when the command is missing / fails (for preflight probes). */
export async function probe(cmd: string, args: string[], timeoutMs = 15000): Promise<string | undefined> {
  try {
    const r = await run(cmd, args, { timeoutMs });
    return (r.stdout || r.stderr).trim();
  } catch {
    return undefined;
  }
}
