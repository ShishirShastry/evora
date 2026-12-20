/**
 * Putting text on a path and taking it off. The text keeps its own box,
 * which is used again when it is taken off; the vector stays an ordinary layer.
 */
import { patchNodes } from '../document/mutate';
import type { Document, NodeId, TextPathSettings } from '../document/schema';

/** The text and the vector of a selection that is exactly one of each, or null. */
export function textPathPair(doc: Document, selection: readonly NodeId[]): { textId: NodeId; pathId: NodeId } | null {
  if (selection.length !== 2) return null;
  const nodes = selection.map((id) => doc.nodes[id]);
  const text = nodes.find((n) => n?.type === 'TEXT');
  const path = nodes.find((n) => n?.type === 'VECTOR');
  return text && path ? { textId: text.id, pathId: path.id } : null;
}

export function attachTextToPath(doc: Document, textId: NodeId, pathId: NodeId, settings: Partial<Omit<TextPathSettings, 'pathId'>> = {}): Document {
  const text = doc.nodes[textId];
  const path = doc.nodes[pathId];
  if (!text || text.type !== 'TEXT' || !path || path.type !== 'VECTOR') return doc;
  // Wrapping would break the line into pieces along the path; text on a path is one line per paragraph.
  return patchNodes(doc, { [textId]: { textPath: { pathId, ...settings }, textAutoResize: 'WIDTH_AND_HEIGHT' } });
}

export function detachTextFromPath(doc: Document, textId: NodeId): Document {
  const text = doc.nodes[textId];
  if (!text || text.type !== 'TEXT' || !text.textPath) return doc;
  return patchNodes(doc, { [textId]: { textPath: undefined } });
}

export function setTextPath(doc: Document, textId: NodeId, patch: Partial<Omit<TextPathSettings, 'pathId'>>): Document {
  const text = doc.nodes[textId];
  if (!text || text.type !== 'TEXT' || !text.textPath) return doc;
  return patchNodes(doc, { [textId]: { textPath: { ...text.textPath, ...patch } } });
}
