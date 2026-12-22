import { isFrame, type Document, type LayerNode } from '../document/schema';
import { num, obj, str } from './figFields';
import type { KiwiObject } from './kiwi';

/**
 * What an instance changes about how its layers are sized in Auto Layout, and
 * the arcs of its ellipses, between the fields of Figma and the properties
 * here. Figma says it along and across a layout (the layer's own for hugging,
 * its parent's for filling); here it is said for the width and the height.
 */

type Sizing = LayerNode['layoutSizingHorizontal'];

const OWN = ['stackPrimarySizing', 'stackCounterSizing'] as const;
const IN_PARENT = ['stackChildPrimaryGrow', 'stackChildAlignSelf'] as const;
/** The fields a change may give about sizing. */
export const FIG_SIZING: readonly string[] = [...OWN, ...IN_PARENT];

const LAID_OUT = ['HORIZONTAL', 'VERTICAL', 'GRID'];

/**
 * The sizing a change gives a layer, in the directions it is about.
 * `merged` is the layer's node with the change laid over it, `mode` the
 * direction of its own layout, `parentMode` that of the frame it is in.
 * A text that does not fill hugs in the directions its box follows it.
 */
export function figSizingIn(change: KiwiObject, merged: KiwiObject, mode: string, parentMode: string): { layoutSizingHorizontal?: Sizing; layoutSizingVertical?: Sizing } {
  const own = LAID_OUT.includes(mode);
  const inParent = LAID_OUT.includes(parentMode);
  const read = (horizontal: boolean): Sizing | undefined => {
    // A grid's first direction is across the page, as a row's is.
    const ownField = OWN[(mode !== 'VERTICAL') === horizontal ? 0 : 1];
    const parentField = IN_PARENT[(parentMode !== 'VERTICAL') === horizontal ? 0 : 1];
    if (!(own && change[ownField] !== undefined) && !(inParent && change[parentField] !== undefined)) return undefined;
    if (inParent && (parentField === 'stackChildPrimaryGrow' ? num(merged[parentField]) > 0 : str(merged[parentField]) === 'STRETCH')) return 'FILL';
    if (merged.type === 'TEXT') return str(merged.textAutoResize) === 'WIDTH_AND_HEIGHT' || (!horizontal && str(merged.textAutoResize) === 'HEIGHT') ? 'HUG' : 'FIXED';
    if (!own) return 'FIXED';
    // Along its layout a frame hugs unless the file says otherwise; across, only when it says so (as in fig.ts).
    return ownField === 'stackPrimarySizing' ? (str(merged[ownField], 'RESIZE_TO_FIT') !== 'FIXED' ? 'HUG' : 'FIXED') : str(merged[ownField]).startsWith('RESIZE_TO_FIT') ? 'HUG' : 'FIXED';
  };
  const horizontal = read(true);
  const vertical = read(false);
  return { ...(horizontal ? { layoutSizingHorizontal: horizontal } : {}), ...(vertical ? { layoutSizingVertical: vertical } : {}) };
}

/** The sizing of a layer as a change says it: every field, so that what the component says no longer holds. */
export function figSizingOut(doc: Document, node: LayerNode): KiwiObject {
  const out: KiwiObject = {};
  const hug = (value: Sizing): string => (value === 'HUG' ? 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE' : 'FIXED');
  if (isFrame(node) && node.layoutMode !== 'NONE') {
    const across = node.layoutMode !== 'VERTICAL';
    out.stackPrimarySizing = hug(across ? node.layoutSizingHorizontal : node.layoutSizingVertical);
    out.stackCounterSizing = hug(across ? node.layoutSizingVertical : node.layoutSizingHorizontal);
  }
  const parent = doc.nodes[node.parentId];
  if (isFrame(parent) && parent.layoutMode !== 'NONE' && node.layoutPositioning !== 'ABSOLUTE') {
    const across = parent.layoutMode !== 'VERTICAL';
    const stretched = parent.layoutMode !== 'GRID' && parent.counterAxisAlignItems === 'STRETCH' && node.rotation === 0;
    out.stackChildPrimaryGrow = (across ? node.layoutSizingHorizontal : node.layoutSizingVertical) === 'FILL' ? 1 : 0;
    out.stackChildAlignSelf = stretched || (across ? node.layoutSizingVertical : node.layoutSizingHorizontal) === 'FILL' ? 'STRETCH' : 'AUTO';
  }
  return out;
}

/** An ellipse's arc. `flipped`: the ellipse is mirrored in the file. */
export function figArcIn(change: KiwiObject, flipped: boolean): { arcStart: number; arcSweep: number; arcRatio: number } {
  const arc = obj(change.arcData);
  const from = (num(arc.startingAngle) * 180) / Math.PI;
  const to = (num(arc.endingAngle, Math.PI * 2) * 180) / Math.PI;
  // An arc may run backwards (a gauge swept to the left ends before it starts): it covers what is between the two.
  const start = Math.min(from, to);
  const arcSweep = Math.min(360, Math.max(1, Math.abs(to - from)));
  // Mirrored top to bottom, an arc from one angle to another runs back from the second's mirror to the first's.
  return { arcSweep, arcStart: flipped ? (((-(start + arcSweep)) % 360) + 360) % 360 : start, arcRatio: Math.min(0.99, Math.max(0, num(arc.innerRadius))) };
}

export function figArcOut(node: { arcStart: number; arcSweep: number; arcRatio: number }): KiwiObject {
  return { startingAngle: (node.arcStart * Math.PI) / 180, endingAngle: ((node.arcStart + node.arcSweep) * Math.PI) / 180, innerRadius: node.arcRatio };
}
