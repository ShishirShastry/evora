import { patchNodes } from '../document/mutate';
import {
  isLayer,
  type BooleanOperation,
  type BooleanOperationNode,
  type DesignNode,
  type Document,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type Paint,
  type VectorNetwork,
} from '../document/schema';
import { transformedBounds, unionRects, type Rect } from '../math/geometry';
import { applyToPoint } from '../math/matrix';
import { getChildIds, getDescendantIds, getLocalMatrix } from '../scene/tree';
import { booleanNetworks, type BooleanOperand } from '../vector/boolean';
import { mapNetwork, networkBounds, sameNetwork, translateNetwork } from '../vector/network';
import { shapeNetwork } from '../vector/shapes';
import { strokeOutline } from '../vector/stroke';
import { textNetwork } from '../vector/textOutlines';
import { clean } from './transform';

/**
 * Boolean groups: layers that keep the shapes they combine as children and
 * show the result of combining them. The result is worked out from the
 * children whenever any of them changes, and kept on the group.
 */

const EPSILON = 0.001;

/** What of the layers a boolean group combines. */
export interface BooleanContents {
  includeStrokes?: boolean;
  includeText?: boolean;
}

/** Thrown inside this file when the letters of a text layer are not to be had (its font is not here yet). */
const NO_LETTERS = Symbol('no letters');

const shown = (paints: readonly Paint[]): boolean => paints.some((paint) => paint.visible && paint.opacity > 0);

/** What a shape covers: the area it encloses, and with `includeStrokes` what its fill and its stroke paint. */
function coverOf(node: LayerNode, contents: BooleanContents): BooleanOperand | null {
  if (node.type === 'TEXT') {
    if (!contents.includeText) return null;
    const letters = textNetwork(node);
    if (!letters) throw NO_LETTERS;
    return letters.segments.length > 0 ? { network: letters, windingRule: 'NONZERO' } : null;
  }
  const network = shapeNetwork(node);
  if (!network || network.segments.length === 0) return null;
  const area: BooleanOperand = { network, windingRule: node.type === 'VECTOR' ? node.windingRule : 'NONZERO' };
  if (!contents.includeStrokes || !shown(node.strokes)) return area;
  const stroke = strokeOutline(node);
  if (!stroke || stroke.segments.length === 0) return area;
  const painted: BooleanOperand = { network: stroke, windingRule: 'NONZERO' };
  // A line has no inside, and a shape without a fill shows only its stroke.
  if (node.type === 'LINE' || !shown(node.fills)) return painted;
  return { network: booleanNetworks([area, painted], 'UNION'), windingRule: 'NONZERO' };
}

function placed(doc: Document, id: NodeId, contents: BooleanContents): BooleanOperand | null {
  const node = doc.nodes[id];
  if (!isLayer(node) || !node.visible) return null;
  const matrix = getLocalMatrix(node);
  const place = (network: VectorNetwork): VectorNetwork => mapNetwork(network, (p) => applyToPoint(matrix, p));
  // A frame or an instance (an icon, say) is what is in it, as in Figma: its own box, fill and clipping count for nothing.
  if (node.type === 'GROUP' || node.type === 'FRAME') {
    const parts: BooleanOperand[] = [];
    for (const childId of getChildIds(doc, id)) {
      const part = placed(doc, childId, contents);
      if (part) parts.push(part);
    }
    const only = parts[0];
    if (!only) return null;
    if (parts.length === 1) return { network: place(only.network), windingRule: only.windingRule };
    return { network: place(booleanNetworks(parts, 'UNION')), windingRule: 'NONZERO' };
  }
  const cover = coverOf(node, contents);
  return cover && { network: place(cover.network), windingRule: cover.windingRule };
}

/**
 * The outline of a layer in its parent's coordinates, as something a boolean
 * operation can combine. A group or a frame counts as the union of what is
 * in it. Hidden layers, and layers that have no outline (text unless
 * `contents` includes it), count for nothing. Returns `undefined` when the
 * letters of some text are not to be had.
 */
export function outlineInParent(doc: Document, id: NodeId, contents: BooleanContents = {}): BooleanOperand | null | undefined {
  try {
    return placed(doc, id, contents);
  } catch (error) {
    if (error === NO_LETTERS) return undefined;
    throw error;
  }
}

interface Remembered {
  /** Everything inside the group, as it was when the result was worked out. */
  parts: readonly DesignNode[];
  operation: BooleanOperation;
  strokes: boolean;
  /** Which text layers' letters went into it: they change when a font arrives. */
  letters: readonly (VectorNetwork | null)[];
  network: VectorNetwork;
}

/** The last result for each boolean group, so that an edit elsewhere does not work it out again. */
const remembered = new Map<NodeId, Remembered>();
/** How many results are kept before those of groups that no longer exist are looked for. */
const FEW = 2000;
let limit = FEW;

/** Results by what was combined: the same icon in a thousand instances is worked out once. */
const combined = new Map<string, VectorNetwork>();

function combine(operands: readonly BooleanOperand[], operation: BooleanOperation): VectorNetwork {
  const key = operation + JSON.stringify(operands);
  let network = combined.get(key);
  if (!network) {
    network = booleanNetworks(operands, operation);
    if (combined.size >= FEW) combined.clear();
    combined.set(key, network);
  }
  return network;
}

function sameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

const lettersOf = (node: BooleanOperationNode, parts: readonly DesignNode[]): (VectorNetwork | null)[] =>
  node.includeText ? parts.map((part) => (part.type === 'TEXT' ? textNetwork(part) : null)) : [];

const partsOf = (doc: Document, id: NodeId): DesignNode[] => getDescendantIds(doc, id).map((child) => doc.nodes[child] as DesignNode);

/**
 * What brings a boolean group up to date with its children: works out the
 * combined outline, and makes the group's box the bounding box of that
 * outline (or of the children, when nothing is left of them) without moving
 * anything on the page. `null` when there is nothing to work it out from.
 */
export function booleanPatches(doc: Document, id: NodeId): Record<NodeId, LayerPatch> | null {
  const node = doc.nodes[id];
  if (!node || node.type !== 'BOOLEAN_OPERATION') return null;
  const parts = partsOf(doc, id);
  const known = remembered.get(id);
  const strokes = node.includeStrokes === true;
  const letters = lettersOf(node, parts);
  let network: VectorNetwork;
  if (known && known.operation === node.operation && known.strokes === strokes && sameList(known.parts, parts) && sameList(known.letters, letters)) network = known.network;
  else {
    const operands: BooleanOperand[] = [];
    for (const childId of getChildIds(doc, id)) {
      let operand = outlineInParent(doc, childId, node);
      if (operand === undefined) {
        // Without the letters there is nothing better to show than what was worked out where the font was.
        if (node.network.segments.length > 0) return null;
        operand = outlineInParent(doc, childId, { includeStrokes: strokes });
      }
      if (operand) operands.push(operand);
    }
    network = combine(operands, node.operation);
  }
  // An unchanged result keeps the object the group already has, so that nothing appears to have changed.
  if (sameNetwork(network, node.network)) network = node.network;

  let bounds: Rect | null = networkBounds(network);
  if (!bounds) {
    // Nothing is left (an intersection of shapes that do not overlap): the box is that of the shapes.
    const rects: Rect[] = [];
    for (const childId of getChildIds(doc, id)) {
      const child = doc.nodes[childId];
      if (isLayer(child)) rects.push(transformedBounds(getLocalMatrix(child), child.width, child.height));
    }
    bounds = unionRects(rects);
  }
  const fits =
    !bounds ||
    (Math.abs(bounds.x) < EPSILON &&
      Math.abs(bounds.y) < EPSILON &&
      Math.abs(bounds.width - node.width) < EPSILON &&
      Math.abs(bounds.height - node.height) < EPSILON);
  if (fits || !bounds) return network === node.network ? {} : { [id]: { network } };
  const shifted = translateNetwork(network, -bounds.x, -bounds.y);
  const center = applyToPoint(getLocalMatrix(node), { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
  const patches: Record<NodeId, LayerPatch> = {
    [id]: {
      x: clean(center.x - bounds.width / 2),
      y: clean(center.y - bounds.height / 2),
      width: clean(bounds.width),
      height: clean(bounds.height),
      network: shifted,
    },
  };
  for (const childId of getChildIds(doc, id)) {
    const child = doc.nodes[childId];
    if (isLayer(child)) patches[childId] = { x: clean(child.x - bounds.x), y: clean(child.y - bounds.y) };
  }
  return patches;
}

/** Keeps what was worked out for a boolean group, once `booleanPatches` has been written into the document. */
export function rememberBoolean(doc: Document, id: NodeId): void {
  const node = doc.nodes[id];
  if (!node || node.type !== 'BOOLEAN_OPERATION') return;
  const parts = partsOf(doc, id);
  remembered.set(id, { parts, operation: node.operation, strokes: node.includeStrokes === true, letters: lettersOf(node, parts), network: node.network });
  if (remembered.size > limit) {
    // Entries for groups that no longer exist are of no use to anyone. A document with a great many groups keeps
    // them all, and they are not all looked at again for each one that is added.
    for (const key of remembered.keys()) if (!doc.nodes[key]) remembered.delete(key);
    limit = Math.max(FEW, remembered.size * 2);
  }
}

/**
 * Brings a boolean group up to date with its children (see `booleanPatches`).
 * Returns the same document when nothing changed.
 */
export function refreshBoolean(doc: Document, id: NodeId): Document {
  const patches = booleanPatches(doc, id);
  if (!patches) return doc;
  const next = patchNodes(doc, patches);
  rememberBoolean(next, id);
  return next;
}
