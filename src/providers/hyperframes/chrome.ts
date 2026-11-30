import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/** Locate a Chrome/Chromium binary without downloading one. */
export async function findChrome(): Promise<{ path?: string; source?: string }> {
  const env = process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH;
  if (env && existsSync(env)) return { path: env, source: 'env' };
  const candidates: string[] = [];
  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    );
  }
  for (const c of candidates) if (existsSync(c)) return { path: c, source: 'system' };
  for (const bin of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
    try {
      const p = execFileSync('which', [bin], { encoding: 'utf8' }).trim();
      if (p) return { path: p, source: 'PATH' };
    } catch {
      /* not found */
    }
  }
  // Puppeteer's browser cache (chrome-headless-shell or chrome)
  const cache = path.join(os.homedir(), '.cache', 'puppeteer');
  for (const kind of ['chrome-headless-shell', 'chrome']) {
    const dir = path.join(cache, kind);
    if (!existsSync(dir)) continue;
    for (const v of readdirSync(dir)) {
      const base = path.join(dir, v);
      for (const rel of [
        'chrome-headless-shell-linux64/chrome-headless-shell',
        'chrome-headless-shell-mac-arm64/chrome-headless-shell',
        'chrome-linux64/chrome',
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      ]) {
        const p = path.join(base, rel);
        if (existsSync(p)) return { path: p, source: 'puppeteer-cache' };
      }
    }
  }
  return {};
}
