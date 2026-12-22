import type { NodeId, TextNode, VectorNetwork } from '../document/schema';

/**
 * Where the outlines of text come from. The core knows shapes but not fonts,
 * so whoever has the fonts (the editor) says here how a text layer's letters
 * are turned into outlines. Without that, or while a font is still on its
 * way, there is no outline to be had, which is not the same as text that has
 * nothing to show.
 */

/** Gives a text layer's letters as outlines in the layer's own space, or null while they are not to be had. */
export type TextOutliner = (node: TextNode) => VectorNetwork | null;

let outliner: TextOutliner | null = null;
/** The last outlines of each layer, with the layer as it was then. */
const known = new Map<NodeId, { node: TextNode; network: VectorNetwork }>();

/** What can change about a text layer without changing its letters' outlines. */
const NOT_THE_LETTERS = new Set(['x', 'y', 'rotation', 'parentId', 'order', 'name', 'visible', 'locked', 'opacity', 'fills', 'strokes', 'effects', 'constraints', 'blendMode']);

function sameLetters(a: TextNode, b: TextNode): boolean {
  if (a === b) return true;
  const before = a as unknown as Record<string, unknown>;
  const after = b as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].every((key) => NOT_THE_LETTERS.has(key) || before[key] === after[key]);
}

export function setTextOutliner(next: TextOutliner | null): void {
  outliner = next;
  known.clear();
}

/** Forgets the outlines worked out so far: a better font has arrived. */
export function forgetTextOutlines(): void {
  known.clear();
}

const EMPTY: VectorNetwork = { vertices: [], segments: [] };

/** The outlines of a text layer's letters, or null when they are not to be had here and now. */
export function textNetwork(node: TextNode): VectorNetwork | null {
  if (node.characters.trim() === '') return EMPTY;
  const cached = known.get(node.id);
  if (cached && sameLetters(cached.node, node)) return cached.network;
  const network = outliner?.(node) ?? null;
  if (network) known.set(node.id, { node, network });
  return network;
}
