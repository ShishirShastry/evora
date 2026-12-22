import { isFrame, isLayer, type Document, type LayerNode, type NodeId } from '../document/schema';
import { guidKey, isNoGuid, list, num, obj, str } from './figFields';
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

/**
 * A frame that hugs across its layout while everything in it fills it has nothing to hug: Figma leaves it the size it
 * has, where hugging here asks for what is further in. Such a frame gets that size for good. An instance that is
 * swapped somewhere for another component goes on hugging, as Figma measures what the new component holds.
 */
export function figHugsKept(doc: Document): Document {
  type Changes = Partial<Record<string, unknown>> & { overrides?: Record<NodeId, Changes> };
  const swapped = new Set<NodeId>();
  const look = (overrides: Record<NodeId, Changes>): void => {
    for (const id in overrides) {
      const change = overrides[id] as Changes;
      if (change.componentId !== undefined) swapped.add(id);
      if (change.overrides) look(change.overrides);
    }
  };
  const inside = new Map<NodeId, LayerNode[]>();
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    if (node.propRefs.componentId) swapped.add(id);
    if (node.type === 'FRAME') look(node.overrides as Record<NodeId, Changes>);
    const beside = inside.get(node.parentId);
    if (beside) beside.push(node);
    else inside.set(node.parentId, [node]);
  }
  const nodes = { ...doc.nodes };
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!isFrame(node) || (node.layoutMode !== 'HORIZONTAL' && node.layoutMode !== 'VERTICAL') || node.layoutWrap === 'WRAP' || swapped.has(id)) continue;
    const horizontal = node.layoutMode === 'VERTICAL';
    const key = horizontal ? 'layoutSizingHorizontal' : 'layoutSizingVertical';
    if (node[key] !== 'HUG') continue;
    const instance = node.kind === 'INSTANCE' && node.componentId !== null;
    const flow = (inside.get(instance ? (node.componentId as NodeId) : id) ?? [])
      .map((child): LayerNode => (instance ? ({ ...child, ...(node.overrides as Record<NodeId, Changes>)[child.id] } as LayerNode) : child))
      .filter((child) => child.visible && child.layoutPositioning !== 'ABSOLUTE');
    const fills = (child: LayerNode): boolean => child[key] === 'FILL' && !(child.type === 'TEXT' && (child.textAutoResize === 'WIDTH_AND_HEIGHT' || (!horizontal && child.textAutoResize === 'HEIGHT')));
    if (flow.length > 0 && flow.every(fills)) nodes[id] = { ...node, [key]: 'FIXED' };
  }
  return { ...doc, nodes };
}

/**
 * The turned layers of a file that fill the frame they are in, by their GUIDs.
 * Figma stretches those along their own sides; here a turned layer is a box of
 * a given size to the layout. Kits use them to keep the proportions of a frame.
 */
export function figTurnedFills(changes: readonly KiwiObject[]): Set<string> {
  const out = new Set<string>();
  for (const change of changes) {
    const at = obj(change.transform);
    if (Math.abs(num(at.m01)) + Math.abs(num(at.m10)) > 1e-6 && (num(change.stackChildPrimaryGrow) > 0 || str(change.stackChildAlignSelf) === 'STRETCH')) out.add(guidKey(change.guid));
  }
  return out;
}

/** The sizes Figma worked out for those layers in the instances of a file, by the GUIDs from an instance to the layer. */
export function figTurnedSizes(worked: readonly KiwiObject[], turned: ReadonlySet<string>, changes: readonly KiwiObject[]): { path: string[]; width: number; height: number }[] {
  const byOverrideKey = new Map<string, string>();
  for (const change of changes) if (change.overrideKey && !isNoGuid(change.overrideKey)) byOverrideKey.set(guidKey(change.overrideKey), guidKey(change.guid));
  const out: { path: string[]; width: number; height: number }[] = [];
  for (const change of worked) {
    for (const entry of list(change.derivedSymbolData).map(obj)) {
      if (!entry.size) continue;
      const steps = list(obj(entry.guidPath).guids).map(guidKey);
      const path = steps.map((key) => byOverrideKey.get(key) ?? key);
      if (!turned.has(path[path.length - 1] ?? '')) continue;
      out.push({ path: [guidKey(change.guid), ...path], width: Math.max(0.01, num(obj(entry.size).x)), height: Math.max(0.01, num(obj(entry.size).y)) });
    }
  }
  // From the outside in: a layer's size moves what is in it.
  return out.sort((a, b) => a.path.length - b.path.length);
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
