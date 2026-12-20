/**
 * The memory limiter. Every couple of seconds it looks at how much memory the
 * editor uses and puts it at a level: normal, elevated or critical. When the
 * level changes it sets the render budget (`budget.ts`), trims the renderer's
 * caches to it and tells its listeners (the canvas trims its tiles and says
 * so). Levels go up at one share of the limit and come down only below a
 * lower one, so that they do not flicker at the edge.
 *
 * Where the numbers come from, first found first:
 *   1. the desktop app's preload (`window.evoraDesktop.memoryInfo`): the
 *      renderer process's private memory, which includes its canvases;
 *   2. `performance.measureUserAgentSpecificMemory()` where the page is
 *      cross-origin isolated;
 *   3. `performance.memory` (Chromium): the JavaScript heap, plus the
 *      estimate below, since canvas pixels are not on the heap;
 *   4. an estimate from what the renderer keeps (tiles, shader pictures,
 *      GPU targets: width × height × 4 bytes each).
 *
 * Settings, beside `evora.tiles` and `evora.gpuBlur`:
 *   localStorage['evora.memGuard'] = 'off'   no limiter
 *   localStorage['evora.memGuard'] = 'elevated' | 'critical'   hold that level (for trying it out)
 *   localStorage['evora.memLimit'] = '1536' (MB, or '1.5GB', '800MB')   the limit the shares are of
 */
import { BUDGETS, setBudgetLevel, type MemoryLevel } from './budget';
import { trimShaderPictures, shaderPictureBytes } from '../render/shaders';
import { trimRenderCaches } from '../render/scene';
import { gpuBytes, releaseGpuMemory } from '../render/gpu';

export type { MemoryLevel } from './budget';

export interface MemorySample {
  /** Bytes in use. */
  used: number;
  /** Bytes the shares are of. */
  limit: number;
  source: 'desktop' | 'measure' | 'heap' | 'estimate';
}

export interface Thresholds {
  /** Share of the limit at which the level goes up to elevated, and to critical. */
  elevated: number;
  critical: number;
  /** Share below which it comes back down from elevated, and from critical. */
  elevatedExit: number;
  criticalExit: number;
}

export const DEFAULT_THRESHOLDS: Readonly<Thresholds> = { elevated: 0.7, critical: 0.85, elevatedExit: 0.6, criticalExit: 0.75 };

const MB = 1024 * 1024;
const GB = 1024 * MB;
const ORDER: Record<MemoryLevel, number> = { normal: 0, elevated: 1, critical: 2 };

/** The level for a sample, given the level before it: up at the entry shares, down only below the exit shares. */
export function computeLevel(sample: Pick<MemorySample, 'used' | 'limit'> | null, previous: MemoryLevel, thresholds: Thresholds = DEFAULT_THRESHOLDS): MemoryLevel {
  if (!sample || !(sample.limit > 0) || !Number.isFinite(sample.used)) return previous;
  const share = sample.used / sample.limit;
  if (share >= thresholds.critical) return 'critical';
  if (previous === 'critical' && share >= thresholds.criticalExit) return 'critical';
  if (share >= thresholds.elevated) return 'elevated';
  if (previous !== 'normal' && share >= thresholds.elevatedExit) return 'elevated';
  return 'normal';
}

/** A size in bytes from '1536' (MB), '1536MB', '1.5GB' or '1.5 GB'; null when it is not one. */
export function parseMemLimit(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(mb|m|gb|g)?\s*$/i.exec(value);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] ?? 'mb').toLowerCase();
  const bytes = amount * (unit.startsWith('g') ? GB : MB);
  // Less than 64 MB would hold the editor at critical all the time.
  return bytes >= 64 * MB ? bytes : null;
}

export interface GuardSettings {
  enabled: boolean;
  /** A level held whatever the memory, or null. */
  forced: MemoryLevel | null;
  /** The limit set by hand, in bytes, or null. */
  limit: number | null;
}

/** The limiter's settings from `evora.memGuard` and `evora.memLimit`. */
export function parseGuardSettings(get: (key: string) => string | null): GuardSettings {
  const mode = (get('evora.memGuard') ?? '').trim().toLowerCase();
  return {
    enabled: mode !== 'off',
    forced: mode === 'elevated' || mode === 'critical' ? mode : null,
    limit: parseMemLimit(get('evora.memLimit')),
  };
}

function readSetting(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** What the desktop app's preload gives (kilobytes, as Electron reports them). */
interface DesktopMemory {
  privateKB: number;
  systemTotalKB?: number;
}

type Estimator = () => number;
const estimators = new Set<Estimator>();

/** Adds to the estimate of what the editor keeps outside the JavaScript heap. Returns how to stop. */
export function addMemoryEstimator(estimate: Estimator): () => void {
  estimators.add(estimate);
  return () => estimators.delete(estimate);
}

/** Bytes kept by the renderer, as far as it knows: tiles (by the estimators), shader pictures and GPU targets. */
export function estimateBytes(): number {
  let bytes = shaderPictureBytes() + gpuBytes();
  for (const estimate of estimators) {
    try {
      bytes += estimate();
    } catch {
      // An estimator of a canvas that is gone counts nothing.
    }
  }
  return bytes;
}

/** Takes a sample from the best source there is. `limit` is the limit set by hand, if any. */
export async function sampleMemory(limit: number | null): Promise<MemorySample | null> {
  const g = globalThis as {
    evoraDesktop?: { memoryInfo?: () => Promise<DesktopMemory | null> };
    crossOriginIsolated?: boolean;
    performance?: Performance & {
      memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
      measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }>;
    };
  };
  const heap = g.performance?.memory;
  const memoryInfo = g.evoraDesktop?.memoryInfo;
  if (typeof memoryInfo === 'function') {
    try {
      const info = await memoryInfo();
      if (info && info.privateKB > 0) {
        const total = (info.systemTotalKB ?? 0) * 1024;
        // A quarter of the computer's memory, between 1 and 4 GB, unless set by hand.
        const fallback = total > 0 ? Math.min(4 * GB, Math.max(1 * GB, total / 4)) : 2 * GB;
        return { used: info.privateKB * 1024, limit: limit ?? fallback, source: 'desktop' };
      }
    } catch {
      // Fall through to what the page can see.
    }
  }
  if (g.crossOriginIsolated && typeof g.performance?.measureUserAgentSpecificMemory === 'function') {
    try {
      const { bytes } = await g.performance.measureUserAgentSpecificMemory();
      return { used: bytes, limit: limit ?? heap?.jsHeapSizeLimit ?? 2 * GB, source: 'measure' };
    } catch {
      // Not allowed here after all.
    }
  }
  if (heap && heap.jsHeapSizeLimit > 0) {
    return { used: heap.usedJSHeapSize + estimateBytes(), limit: limit ?? heap.jsHeapSizeLimit, source: 'heap' };
  }
  return { used: estimateBytes(), limit: limit ?? 1 * GB, source: 'estimate' };
}

/** Trims the renderer's caches to the budget of a level, and on critical lets go of the GPU's spare memory. */
export function applyMemoryLevel(level: MemoryLevel): void {
  setBudgetLevel(level);
  trimShaderPictures();
  trimRenderCaches(level === 'critical');
  if (level === 'critical') releaseGpuMemory();
}

export type LevelListener = (level: MemoryLevel, previous: MemoryLevel, sample: MemorySample | null) => void;

export interface MemoryGuardOptions {
  sample?: (limit: number | null) => Promise<MemorySample | null>;
  settings?: () => GuardSettings;
  thresholds?: Thresholds;
  intervalMs?: number;
  /** What a change of level does to the renderer. */
  apply?: (level: MemoryLevel) => void;
}

/** A memory limiter: sampling runs while anyone is subscribed. */
export class MemoryGuard {
  private level: MemoryLevel = 'normal';
  private last: MemorySample | null = null;
  private readonly listeners = new Set<LevelListener>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;

  constructor(private readonly options: MemoryGuardOptions = {}) {}

  currentLevel(): MemoryLevel {
    return this.level;
  }

  lastSample(): MemorySample | null {
    return this.last;
  }

  /** Calls `listener` whenever the level changes, and starts sampling. Returns how to stop. */
  subscribe(listener: LevelListener): () => void {
    this.listeners.add(listener);
    if (!this.timer && this.settings().enabled) {
      void this.tick();
      this.timer = setInterval(() => void this.tick(), this.options.intervalMs ?? 2000);
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stop();
    };
  }

  /** Stops sampling and goes back to normal. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.set('normal', null);
  }

  /** Takes one sample and moves the level. */
  async tick(): Promise<MemoryLevel> {
    if (this.busy) return this.level;
    this.busy = true;
    try {
      const settings = this.settings();
      if (!settings.enabled) {
        this.set('normal', null);
        return this.level;
      }
      const sample = await (this.options.sample ?? sampleMemory)(settings.limit);
      this.last = sample;
      const measured = computeLevel(sample, this.level, this.options.thresholds ?? DEFAULT_THRESHOLDS);
      const next = settings.forced && ORDER[settings.forced] > ORDER[measured] ? settings.forced : measured;
      this.set(next, sample);
      return this.level;
    } finally {
      this.busy = false;
    }
  }

  private settings(): GuardSettings {
    return (this.options.settings ?? (() => parseGuardSettings(readSetting)))();
  }

  private set(level: MemoryLevel, sample: MemorySample | null): void {
    if (level === this.level) return;
    const previous = this.level;
    this.level = level;
    (this.options.apply ?? applyMemoryLevel)(level);
    for (const listener of [...this.listeners]) listener(level, previous, sample);
  }
}

/** The editor's one limiter. */
export const memoryGuard = new MemoryGuard();

export function currentLevel(): MemoryLevel {
  return memoryGuard.currentLevel();
}

export function subscribe(listener: LevelListener): () => void {
  return memoryGuard.subscribe(listener);
}

/** The tiles kept at a level. */
export function maxTilesFor(level: MemoryLevel): number {
  return BUDGETS[level].maxTiles;
}
