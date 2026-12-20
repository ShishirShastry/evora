/**
 * How much the renderer may keep and how hard it may work, by how much memory
 * is in use (see `memoryGuard.ts`). The render modules read the current
 * budget; the memory guard changes it. Plain data, so it has no imports.
 */
export type MemoryLevel = 'normal' | 'elevated' | 'critical';

export interface RenderBudget {
  /** Canvas tiles kept by the editor (`tiles.ts`). */
  maxTiles: number;
  /** Pictures of shader fills kept (`shaders.ts`). */
  shaderPictures: number;
  /** Pattern tiles kept per document version (`scene.ts`). */
  patternTiles: number;
  /** Noise and texture grain pictures kept (`scene.ts`). */
  grainPictures: number;
  /** The most blur levels a progressive blur is blended from. */
  progressiveLevels: number;
  /** Progressive blur levels made at a lower resolution, also on the GPU. */
  lowResBlur: boolean;
  /** Shader fills that play are drawn as a still picture. */
  pauseAnimation: boolean;
}

export const BUDGETS: Readonly<Record<MemoryLevel, Readonly<RenderBudget>>> = {
  normal: { maxTiles: 120, shaderPictures: 32, patternTiles: Infinity, grainPictures: 24, progressiveLevels: 5, lowResBlur: false, pauseAnimation: false },
  elevated: { maxTiles: 40, shaderPictures: 8, patternTiles: 16, grainPictures: 8, progressiveLevels: 5, lowResBlur: false, pauseAnimation: false },
  critical: { maxTiles: 24, shaderPictures: 2, patternTiles: 4, grainPictures: 4, progressiveLevels: 3, lowResBlur: true, pauseAnimation: true },
};

let level: MemoryLevel = 'normal';

export function renderBudget(): Readonly<RenderBudget> {
  return BUDGETS[level];
}

export function budgetLevel(): MemoryLevel {
  return level;
}

export function setBudgetLevel(next: MemoryLevel): void {
  level = next;
}
