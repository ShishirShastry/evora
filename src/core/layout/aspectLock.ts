import type { Document, LayerNode, LayerPatch, NodeId } from '../document/schema';

/**
 * The aspect-ratio lock beside W and H in the design panel ("Constrain
 * proportions" in Figma). A locked layer keeps the ratio of its width to its
 * height whenever one of them is changed: by a number typed in, by a resize
 * handle, or by Auto Layout making it fill its parent's width.
 */

export function isAspectLocked(node: { constrainProportions?: boolean; width: number; height: number } | undefined): boolean {
  return node !== undefined && node.constrainProportions === true && node.width > 0 && node.height > 0;
}

/**
 * The size a layer takes when it is given a width and/or a height. Unlocked, or
 * with both given, it takes them as they are; locked, the one not given
 * follows the one that is, keeping the ratio.
 */
export function lockedSize(node: LayerNode, size: { width?: number; height?: number }): { width?: number; height?: number } {
  if (!isAspectLocked(node) || node.type === 'LINE') return size;
  const ratio = node.width / node.height;
  if (size.width !== undefined && size.height === undefined) return { width: size.width, height: Math.max(0.01, round2(size.width / ratio)) };
  if (size.height !== undefined && size.width === undefined) return { width: Math.max(0.01, round2(size.height * ratio)), height: size.height };
  return size;
}

/**
 * The height Auto Layout gives a locked layer whose width it has set to
 * `width` (by filling, or as a nested layout): its height follows, unless it
 * fills or hugs its height too. Null where the lock does not apply.
 */
export function lockedHeightFor(node: LayerNode, width: number | undefined): number | null {
  if (width === undefined || !isAspectLocked(node) || node.rotation !== 0) return null;
  if (node.layoutSizingVertical !== 'FIXED') return null;
  if (node.type === 'TEXT' && node.textAutoResize !== 'NONE') return null;
  if (Math.abs(width - node.width) < 1e-6) return null;
  return Math.max(0.01, (width * node.height) / node.width);
}

/**
 * The width Auto Layout gives a locked layer whose height it has set to
 * `height` by filling its parent's height: the width follows, keeping the
 * ratio, when the width is fixed. Null where the lock does not apply.
 */
export function lockedWidthFor(node: LayerNode, height: number | undefined): number | null {
  if (height === undefined || !isAspectLocked(node) || node.rotation !== 0 || node.type === 'LINE') return null;
  if (node.layoutSizingVertical !== 'FILL' || node.layoutSizingHorizontal !== 'FIXED') return null;
  if (node.type === 'TEXT' && node.textAutoResize !== 'NONE') return null;
  if (Math.abs(height - node.height) < 1e-6) return null;
  return Math.max(0.01, (height * node.width) / node.height);
}

/** Patches that set the lock on (or off) for each layer; with `on` undefined, each is flipped as the first one is. */
export function aspectLockPatches(doc: Document, ids: readonly NodeId[], on?: boolean): Record<NodeId, LayerPatch> {
  const layers = ids.map((id) => doc.nodes[id]).filter((n): n is LayerNode => n !== undefined && n.type !== 'PAGE');
  const value = on ?? !layers.every((layer) => layer.constrainProportions === true);
  const patches: Record<NodeId, LayerPatch> = {};
  for (const layer of layers) patches[layer.id] = { constrainProportions: value ? true : undefined };
  return patches;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
