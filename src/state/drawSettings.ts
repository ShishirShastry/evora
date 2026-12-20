/**
 * Settings of the Draw tools that are not part of the document: the brush
 * the Brush tool (B) draws with and its stroke weight. Kept per session.
 */
import type { StrokeBrush } from '../core/document/schema';

let brush: StrokeBrush = { id: 'ink' };
let weight = 6;
const listeners = new Set<() => void>();

export function currentBrush(): StrokeBrush {
  return brush;
}

export function brushWeight(): number {
  return weight;
}

export function setCurrentBrush(next: StrokeBrush, nextWeight: number = weight): void {
  brush = { ...next };
  weight = Math.max(0.1, Math.min(500, nextWeight));
  for (const listener of listeners) listener();
}

export function subscribeDrawSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
