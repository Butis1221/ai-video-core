import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import os from 'node:os';

export interface ProcessTreeSample {
  peakRssMb: number;
  avgCpuPercent?: number;
  samples: number;
}

interface PsRow {
  pid: number;
  ppid: number;
  rssKb: number;
  cpu: number;
}

function ps(): Promise<PsRow[]> {
  return new Promise((resolve) => {
    execFile('ps', ['-A', '-o', 'pid=,ppid=,rss=,%cpu='], { maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve([]);
      const rows: PsRow[] = [];
      for (const line of out.split('\n')) {
        const p = line.trim().split(/\s+/);
        if (p.length < 4) continue;
        rows.push({ pid: Number(p[0]), ppid: Number(p[1]), rssKb: Number(p[2]), cpu: Number(p[3]) });
      }
      resolve(rows);
    });
  });
}

/** Sum RSS and CPU of a process and all its descendants. Works on macOS and Linux via `ps`. */
export async function sampleTree(rootPid: number): Promise<{ rssMb: number; cpu: number }> {
  const rows = await ps();
  const children = new Map<number, PsRow[]>();
  for (const r of rows) {
    const list = children.get(r.ppid) ?? [];
    list.push(r);
    children.set(r.ppid, list);
  }
  let rssKb = 0;
  let cpu = 0;
  const root = rows.find((r) => r.pid === rootPid);
  const stack = root ? [root] : [];
  const seen = new Set<number>();
  while (stack.length) {
    const r = stack.pop()!;
    if (seen.has(r.pid)) continue;
    seen.add(r.pid);
    rssKb += r.rssKb;
    cpu += r.cpu;
    for (const c of children.get(r.pid) ?? []) stack.push(c);
  }
  return { rssMb: rssKb / 1024, cpu };
}

/** Polls the process tree RSS while a subprocess runs and keeps the peak. */
export class ProcessTreeMonitor {
  private timer?: NodeJS.Timeout;
  private peak = 0;
  private cpuSum = 0;
  private n = 0;
  private busy = false;
  constructor(private readonly pid: number, private readonly intervalMs = 250) {}

  start() {
    this.timer = setInterval(async () => {
      if (this.busy) return;
      this.busy = true;
      try {
        const s = await sampleTree(this.pid);
        if (s.rssMb > 0) {
          this.peak = Math.max(this.peak, s.rssMb);
          this.cpuSum += s.cpu;
          this.n++;
        }
      } finally {
        this.busy = false;
      }
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): ProcessTreeSample {
    if (this.timer) clearInterval(this.timer);
    return { peakRssMb: Math.round(this.peak), avgCpuPercent: this.n ? Math.round(this.cpuSum / this.n) : undefined, samples: this.n };
  }
}

/** Samples the current Node process (in-process work such as sharp or sherpa-onnx). */
export class InProcessMonitor {
  private timer?: NodeJS.Timeout;
  private peak = process.memoryUsage().rss;
  start(intervalMs = 100) {
    this.timer = setInterval(() => {
      this.peak = Math.max(this.peak, process.memoryUsage().rss);
    }, intervalMs);
    this.timer.unref();
    return this;
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.peak = Math.max(this.peak, process.memoryUsage().rss);
    return Math.round(this.peak / 1024 / 1024);
  }
}

export interface SystemMemorySnapshot {
  totalMb: number;
  availableMb: number;
  swapUsedMb?: number;
  /** macOS: "free percentage" from memory_pressure; Linux: PSI some avg10. */
  pressure?: { source: string; value: number; level: 'normal' | 'warn' | 'critical' };
}

async function cmd(file: string, args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 5000 }, (err, out) => resolve(err ? undefined : out));
  });
}

export async function systemMemory(): Promise<SystemMemorySnapshot> {
  const totalMb = Math.round(os.totalmem() / 1048576);
  let availableMb = Math.round(os.freemem() / 1048576);
  let swapUsedMb: number | undefined;
  let pressure: SystemMemorySnapshot['pressure'];
  if (process.platform === 'linux') {
    try {
      const mi = await readFile('/proc/meminfo', 'utf8');
      const get = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(mi)?.[1] ?? NaN) / 1024;
      if (!Number.isNaN(get('MemAvailable'))) availableMb = Math.round(get('MemAvailable'));
      swapUsedMb = Math.round(get('SwapTotal') - get('SwapFree'));
    } catch {
      /* ignore */
    }
    try {
      const psi = await readFile('/proc/pressure/memory', 'utf8');
      const v = Number(/some avg10=([\d.]+)/.exec(psi)?.[1]);
      if (!Number.isNaN(v)) pressure = { source: 'linux-psi-some-avg10', value: v, level: v > 20 ? 'critical' : v > 5 ? 'warn' : 'normal' };
    } catch {
      /* PSI not available in every container */
    }
  } else if (process.platform === 'darwin') {
    const sw = await cmd('sysctl', ['-n', 'vm.swapusage']);
    const used = sw && /used = ([\d.]+)M/.exec(sw)?.[1];
    if (used) swapUsedMb = Math.round(Number(used));
    const mp = await cmd('memory_pressure', ['-Q']);
    const free = mp && /free percentage:\s*(\d+)%/.exec(mp)?.[1];
    if (free) {
      const v = Number(free);
      pressure = { source: 'macos-memory_pressure-free-percent', value: v, level: v < 10 ? 'critical' : v < 25 ? 'warn' : 'normal' };
    }
    // macOS freemem() ignores reclaimable cache; use vm_stat for a fairer "available".
    const vm = await cmd('vm_stat', []);
    if (vm) {
      const page = Number(/page size of (\d+)/.exec(vm)?.[1] ?? 16384);
      const pages = (k: string) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(vm)?.[1] ?? 0);
      availableMb = Math.round(((pages('Pages free') + pages('Pages inactive') + pages('Pages purgeable') + pages('Pages speculative')) * page) / 1048576);
    }
  }
  return { totalMb, availableMb, swapUsedMb, pressure };
}
