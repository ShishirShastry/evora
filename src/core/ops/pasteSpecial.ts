import { patchNodes } from '../document/mutate';
import { isLayer, type Document, type LayerNode, type LayerPatch, type NodeId } from '../document/schema';
import { unionRects } from '../math/geometry';
import { getChildIds, getPageIdOf, getWorldBounds } from '../scene/tree';
import { reparentNodes } from './arrange';
import { pasteNodes, type ClipboardPayload } from './clipboard';
import { deleteNodes } from './nodes';
import { worldCenterOf } from './transform';

/**
 * Pasting in other ways than in place: replacing layers, over the selection,
 * and a layer's look (its properties) onto others. Figma's "Paste to
 * replace", "Paste over selection" and "Copy/Paste properties".
 */

/**
 * Pastes the copied layers in place of each target, at its centre and at its
 * place in the layer list, and removes the targets. Returns the new layers.
 */
export function pasteToReplace(doc: Document, payload: ClipboardPayload, targets: readonly NodeId[]): { doc: Document; ids: NodeId[] } {
  let next = doc;
  const created: NodeId[] = [];
  for (const target of targets) {
    const node = next.nodes[target];
    if (!isLayer(node)) continue;
    const pageId = getPageIdOf(next, target);
    if (pageId === null) continue;
    const center = worldCenterOf(next, target);
    const index = getChildIds(next, node.parentId).indexOf(target);
    const out = pasteNodes(next, payload, { pageId, center });
    // Where the replaced layer was in the list: in its parent, just above it.
    next = reparentNodes(out.doc, out.ids, node.parentId, index + 1);
    next = deleteNodes(next, [target]);
    created.push(...out.ids);
  }
  return { doc: next, ids: created };
}

/** Pastes the copied layers centred over what is selected, on top of everything on the page. */
export function pasteOverSelection(doc: Document, payload: ClipboardPayload, selection: readonly NodeId[], pageId: NodeId): { doc: Document; ids: NodeId[] } {
  const box = unionRects(selection.filter((id) => isLayer(doc.nodes[id])).map((id) => getWorldBounds(doc, id)));
  return pasteNodes(doc, payload, { pageId, center: box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : undefined });
}

/** The properties that make a layer's look, which "Copy properties" takes. Text styles go with text only. */
const LOOK = ['fills', 'strokes', 'strokeWeight', 'strokeAlign', 'strokeCap', 'strokeJoin', 'dashPattern', 'effects', 'opacity', 'blendMode', 'cornerRadius', 'cornerRadii', 'cornerSmoothing'] as const;
const TEXT_LOOK = ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'letterSpacing', 'lineHeight', 'textAlign', 'textDecoration', 'textCase', 'paragraphSpacing'] as const;

/** Parts of the look a layer only has when they are set: copied even when they are not, so that pasting takes them away too. */
const OPTIONAL_LOOK = ['strokeMiterAngle', 'dashCap'] as const;

export type CopiedProperties = Partial<Record<(typeof LOOK)[number] | (typeof OPTIONAL_LOOK)[number] | (typeof TEXT_LOOK)[number], unknown>> & { sourceType: LayerNode['type'] };

/** A layer's look, to paste onto others. */
export function copyProperties(node: LayerNode): CopiedProperties {
  const out: CopiedProperties = { sourceType: node.type };
  const record = node as unknown as Record<string, unknown>;
  for (const key of [...LOOK, ...(node.type === 'TEXT' ? TEXT_LOOK : [])]) {
    if (key in record) out[key] = structuredClone(record[key]);
  }
  for (const key of OPTIONAL_LOOK) out[key] = record[key];
  return out;
}

/**
 * Pastes a look onto layers: each takes the copied properties it has itself
 * (a rectangle's corners do not go onto an ellipse, a text style only onto
 * text), or only those in `only` when given.
 */
export function pasteProperties(doc: Document, ids: readonly NodeId[], properties: CopiedProperties, only?: readonly string[]): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    const record = node as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const key in properties) {
      if (key === 'sourceType' || (only && !only.includes(key))) continue;
      if (!(key in record) && !((OPTIONAL_LOOK as readonly string[]).includes(key) && (properties as Record<string, unknown>)[key] !== undefined)) continue;
      patch[key] = structuredClone((properties as Record<string, unknown>)[key]);
    }
    if (Object.keys(patch).length > 0) patches[id] = patch as LayerPatch;
  }
  return patchNodes(doc, patches);
}

/** A link that opens the file with these layers selected: the file's own address with `/node/<id>,<id>` after its route. */
export function selectionLink(address: string, ids: readonly NodeId[]): string {
  const [path, hash = '#/'] = address.split('#');
  return `${path}#${stripNodeLink(`#${hash}`).slice(1)}/node/${ids.join(',')}`;
}

/** The address part after `#` without the layers a link names. */
export function stripNodeLink(hash: string): string {
  return hash.replace(/\/node\/[0-9A-Za-z,]*$/, '');
}

/** The layers a link names, from the part of an address after `#`. */
export function nodesFromLink(hash: string): NodeId[] {
  const match = /\/node\/([0-9A-Za-z,]+)$/.exec(hash);
  return match ? (match[1] as string).split(',').filter((id) => id !== '') : [];
}

/** Whether pasted text is an SVG drawing that can come in as layers. */
export function looksLikeSvg(text: string): boolean {
  return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(text);
}
