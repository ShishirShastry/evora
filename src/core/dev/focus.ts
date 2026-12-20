import { isFrame, isLayer, type Document, type NodeId } from '../document/schema';
import { restoreLayout } from '../layout/restore';
import { releaseSizing } from '../ops/autoLayout';
import { setVariableMode } from '../ops/tokens';
import { setLayerBox } from '../ops/transform';
import type { TextMeasurer } from '../text/layout';
import { modeFor } from '../tokens/tokens';

/**
 * Focus view (Figma's Dev Mode focus view): one frame on its own, which can
 * be tried at other widths and in other variable modes (light and dark, say)
 * without changing the file. The preview is a copy of the document with the
 * frame resized (its constraints and Auto Layout followed) and its modes
 * set, laid out again; the file itself is never touched.
 */

/** Widths to try a frame at, as Figma's focus view and the browser's device toolbar offer. */
export const FOCUS_WIDTHS: readonly { label: string; width: number }[] = [
  { label: 'Mobile', width: 375 },
  { label: 'Tablet', width: 768 },
  { label: 'Laptop', width: 1280 },
  { label: 'Desktop', width: 1440 },
];

/** What the focus view tries a frame with: a width in place of its own, and a mode for some variable collections. */
export interface FocusPreview {
  width?: number | null;
  /** Collection ID → mode ID. */
  modes?: Readonly<Record<string, string>>;
}

/** The smallest width a frame is tried at. */
const MIN_WIDTH = 1;
const MAX_WIDTH = 100_000;

/**
 * The document with the frame tried at a width and in modes: a copy, laid
 * out again as an edit would be, so its children follow their constraints
 * and its Auto Layout. The same document when nothing is asked.
 */
export function focusPreviewDocument(doc: Document, id: NodeId, preview: FocusPreview, measurer: TextMeasurer): Document {
  const node = doc.nodes[id];
  if (!isLayer(node)) return doc;
  let next = doc;
  const width = preview.width;
  if (width !== undefined && width !== null && Number.isFinite(width)) {
    const clamped = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));
    if (clamped !== node.width) {
      next = setLayerBox(next, id, { width: clamped });
      // A frame that hugs or fills would snap back to its content's width: tried at a width, it keeps it.
      next = releaseSizing(next, [id], { horizontal: true });
    }
  }
  for (const [collectionId, modeId] of Object.entries(preview.modes ?? {})) {
    if (modeFor(next, id, collectionId) !== modeId) next = setVariableMode(next, id, collectionId, modeId);
  }
  return next === doc ? doc : restoreLayout(doc, next, measurer);
}

/** A variable collection the frame can be tried in: its modes and the one that applies to the frame now. */
export interface FocusModeChoice {
  collectionId: string;
  name: string;
  modes: { id: string; name: string }[];
  current: string | null;
}

/** The variable collections with more than one mode (light and dark, say): what the focus view offers to switch. */
export function focusModeChoices(doc: Document, id: NodeId): FocusModeChoice[] {
  if (!doc.nodes[id]) return [];
  const out: FocusModeChoice[] = [];
  for (const collection of Object.values(doc.variableCollections)) {
    if (collection.modes.length < 2) continue;
    out.push({ collectionId: collection.id, name: collection.name, modes: collection.modes.map((mode) => ({ id: mode.id, name: mode.name })), current: modeFor(doc, id, collection.id) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether a layer is one the focus view opens: a frame (or component, or instance), or any layer marked for development. */
export function canFocus(doc: Document, id: NodeId): boolean {
  const node = doc.nodes[id];
  return isLayer(node) && (isFrame(node) || node.devStatus !== 'NONE');
}
