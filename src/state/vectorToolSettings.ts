/**
 * Settings of the tools that work on what is already drawn, which are not
 * part of the document: the colour the Paint bucket fills with, and how wide
 * the Eraser is. Kept per session.
 */
import type { RGB } from '../core/document/schema';

export interface VectorToolSettings {
  bucketColor: RGB;
  /** In the units of the page, so it covers the same at any zoom. */
  eraserWidth: number;
}

let settings: VectorToolSettings = { bucketColor: { r: 13 / 255, g: 153 / 255, b: 1 }, eraserWidth: 20 };
const listeners = new Set<() => void>();

export function vectorToolSettings(): VectorToolSettings {
  return settings;
}

export function setVectorToolSettings(patch: Partial<VectorToolSettings>): void {
  settings = { ...settings, ...patch };
  settings.eraserWidth = Math.max(0.5, Math.min(2000, settings.eraserWidth));
  for (const listener of listeners) listener();
}

export function subscribeVectorToolSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
