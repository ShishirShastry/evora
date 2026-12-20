import { afterEach, describe, expect, it } from 'vitest';
import { addLayer, createDocument, getPages, type NodeId } from './core';
import { budgetLevel, BUDGETS, renderBudget, setBudgetLevel } from './engine/perf/budget';
import { computeLevel, DEFAULT_THRESHOLDS, MemoryGuard, parseGuardSettings, parseMemLimit, type MemoryLevel, type MemorySample } from './engine/perf/memoryGuard';
import { MAX_TILES, TileCache } from './engine/render/tiles';

const MB = 1024 * 1024;
const at = (share: number) => ({ used: share * 1000, limit: 1000 });

describe('memory levels', () => {
  it('goes up at 70% and 85%', () => {
    expect(computeLevel(at(0.5), 'normal')).toBe('normal');
    expect(computeLevel(at(0.7), 'normal')).toBe('elevated');
    expect(computeLevel(at(0.84), 'normal')).toBe('elevated');
    expect(computeLevel(at(0.85), 'normal')).toBe('critical');
    expect(computeLevel(at(0.99), 'elevated')).toBe('critical');
  });

  it('comes down only below 75% and 60%', () => {
    expect(computeLevel(at(0.8), 'critical')).toBe('critical');
    expect(computeLevel(at(0.75), 'critical')).toBe('critical');
    expect(computeLevel(at(0.74), 'critical')).toBe('elevated');
    expect(computeLevel(at(0.65), 'elevated')).toBe('elevated');
    expect(computeLevel(at(0.65), 'normal')).toBe('normal');
    expect(computeLevel(at(0.59), 'elevated')).toBe('normal');
    expect(computeLevel(at(0.5), 'critical')).toBe('normal');
  });

  it('keeps the level without a usable sample', () => {
    expect(computeLevel(null, 'elevated')).toBe('elevated');
    expect(computeLevel({ used: 10, limit: 0 }, 'critical')).toBe('critical');
  });

  it('takes other thresholds', () => {
    const t = { ...DEFAULT_THRESHOLDS, elevated: 0.5, elevatedExit: 0.4 };
    expect(computeLevel(at(0.55), 'normal', t)).toBe('elevated');
    expect(computeLevel(at(0.45), 'elevated', t)).toBe('elevated');
  });
});

describe('limiter settings', () => {
  it('reads a limit in MB or GB', () => {
    expect(parseMemLimit('1536')).toBe(1536 * MB);
    expect(parseMemLimit('800MB')).toBe(800 * MB);
    expect(parseMemLimit(' 1.5 gb ')).toBe(1.5 * 1024 * MB);
    expect(parseMemLimit('2G')).toBe(2048 * MB);
    expect(parseMemLimit('lots')).toBeNull();
    expect(parseMemLimit('-5')).toBeNull();
    expect(parseMemLimit('10')).toBeNull();
    expect(parseMemLimit(null)).toBeNull();
  });

  it('reads evora.memGuard and evora.memLimit', () => {
    const from = (values: Record<string, string>) => parseGuardSettings((key) => values[key] ?? null);
    expect(from({})).toEqual({ enabled: true, forced: null, limit: null });
    expect(from({ 'evora.memGuard': 'off' }).enabled).toBe(false);
    expect(from({ 'evora.memGuard': 'Critical' }).forced).toBe('critical');
    expect(from({ 'evora.memGuard': 'on', 'evora.memLimit': '1024' })).toEqual({ enabled: true, forced: null, limit: 1024 * MB });
  });
});

describe('memory guard', () => {
  afterEach(() => setBudgetLevel('normal'));

  it('moves with the samples, tells its listeners and sets the budget', async () => {
    let share = 0.5;
    const guard = new MemoryGuard({
      sample: async () => ({ ...at(share), source: 'estimate' }) satisfies MemorySample,
      settings: () => ({ enabled: true, forced: null, limit: null }),
      intervalMs: 1e9,
      apply: setBudgetLevel,
    });
    const seen: MemoryLevel[] = [];
    const stop = guard.subscribe((level) => seen.push(level));
    await guard.tick();
    expect(guard.currentLevel()).toBe('normal');
    share = 0.9;
    await guard.tick();
    expect(guard.currentLevel()).toBe('critical');
    expect(renderBudget()).toEqual(BUDGETS.critical);
    share = 0.7;
    await guard.tick();
    expect(guard.currentLevel()).toBe('elevated');
    share = 0.3;
    await guard.tick();
    expect(seen).toEqual(['critical', 'elevated', 'normal']);
    expect(budgetLevel()).toBe('normal');
    stop();
  });

  it('holds a forced level, and does nothing when off', async () => {
    let settings = { enabled: true, forced: 'elevated' as MemoryLevel | null, limit: null };
    const guard = new MemoryGuard({ sample: async () => ({ ...at(0.1), source: 'estimate' }), settings: () => settings, apply: () => {} });
    expect(await guard.tick()).toBe('elevated');
    settings = { enabled: false, forced: null, limit: null };
    expect(await guard.tick()).toBe('normal');
  });
});

function stubContext(): CanvasRenderingContext2D {
  return new Proxy({} as Record<string, unknown>, {
    get: (obj, prop: string) => (prop in obj ? obj[prop] : () => undefined),
    set: (obj, prop: string, value) => ((obj[prop] = value), true),
  }) as unknown as CanvasRenderingContext2D;
}
const stubCanvas = (width: number, height: number) => ({ width, height, getContext: () => stubContext() }) as unknown as HTMLCanvasElement;

describe('tile cache under a memory limit', () => {
  it('lets go of the oldest tiles down to a lowered limit, keeping the ones in view', () => {
    const doc = createDocument('Mem');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const a = addLayer(doc, 'RECTANGLE', pageId, { x: 10, y: 10 });
    const cache = new TileCache(stubCanvas);
    expect(cache.limit).toBe(MAX_TILES);
    const frame = (x: number) => ({ size: { width: 1000, height: 1000 }, dpr: 1, viewport: { x, y: 0, zoom: 1 } });
    // Pan across: 2 × 2 tiles in view each time, 2 new ones per step.
    for (let step = 0; step < 20; step++) cache.draw(stubContext(), a.doc, pageId, frame(step * 512));
    expect(cache.size).toBe(42);
    const bytes = cache.bytes;
    cache.setMaxTiles(BUDGETS.elevated.maxTiles);
    expect(cache.size).toBe(40);
    expect(cache.bytes).toBeLessThanOrEqual(bytes);
    // The tiles in view are still there.
    expect(cache.draw(stubContext(), a.doc, pageId, frame(19 * 512)).drawn).toBe(0);
    // More panning stays within the limit.
    for (let step = 20; step < 40; step++) cache.draw(stubContext(), a.doc, pageId, frame(step * 512));
    expect(cache.size).toBeLessThanOrEqual(40);
    cache.setMaxTiles(4);
    expect(cache.size).toBe(4);
    // Four tiles and at most two spare canvases.
    expect(cache.bytes).toBeLessThan(bytes / 5);
    cache.dropHidden();
    expect(cache.size).toBe(4);
    cache.setMaxTiles(MAX_TILES);
    expect(cache.limit).toBe(MAX_TILES);
  });

  it('drops the tiles out of view', () => {
    const doc = createDocument('Mem');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const cache = new TileCache(stubCanvas);
    const frame = (x: number) => ({ size: { width: 1000, height: 1000 }, dpr: 1, viewport: { x, y: 0, zoom: 1 } });
    cache.draw(stubContext(), doc, pageId, frame(0));
    cache.draw(stubContext(), doc, pageId, frame(5120));
    expect(cache.size).toBe(8);
    cache.dropHidden();
    expect(cache.size).toBe(4);
  });
});
