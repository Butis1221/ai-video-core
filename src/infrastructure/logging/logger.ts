import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const order: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
  child(scope: string): Logger;
}

/** JSON-lines log file per job plus human-readable lines on stderr. */
export function createLogger(opts: { file?: string; level?: LogLevel; scope?: string; quiet?: boolean } = {}): Logger {
  const level = opts.level ?? ((process.env.LOG_LEVEL as LogLevel) || 'info');
  if (opts.file) mkdirSync(path.dirname(opts.file), { recursive: true });
  const write = (lvl: LogLevel, msg: string, data?: Record<string, unknown>) => {
    const rec = { t: new Date().toISOString(), level: lvl, scope: opts.scope, msg, ...data };
    if (opts.file) appendFileSync(opts.file, JSON.stringify(rec) + '\n');
    if (!opts.quiet && order[lvl] >= order[level]) {
      const extra = data && Object.keys(data).length ? ' ' + JSON.stringify(data) : '';
      process.stderr.write(`${lvl === 'info' ? '' : lvl.toUpperCase() + ' '}${opts.scope ? `[${opts.scope}] ` : ''}${msg}${extra}\n`);
    }
  };
  return {
    debug: (m, d) => write('debug', m, d),
    info: (m, d) => write('info', m, d),
    warn: (m, d) => write('warn', m, d),
    error: (m, d) => write('error', m, d),
    child: (scope) => createLogger({ ...opts, scope: opts.scope ? `${opts.scope}.${scope}` : scope }),
  };
}

export const silentLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child: () => silentLogger,
};
