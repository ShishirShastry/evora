import { changedIds } from '../document/changes';
import { patchNodes, setNodes } from '../document/mutate';
import { isFrame, type DesignNode, type Document, type FrameNode, type LayerPatch, type NodeId } from '../document/schema';
import { factsOf } from '../scene/facts';

/** The four sides of a box. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const NONE: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * How much room a frame's own stroke takes inside it when the frame includes
 * strokes in its layout: an inside stroke its whole weight, a centred one
 * half of it, an outside one none. A side with its own weight uses that.
 * Nothing when the frame does not include strokes or has no stroke that shows.
 */
export function strokeInsets(frame: FrameNode): Insets {
  if (!frame.strokesIncludedInLayout || frame.layoutMode === 'NONE') return NONE;
  if (!frame.strokes.some((paint) => paint.visible !== false)) return NONE;
  const part = frame.strokeAlign === 'INSIDE' ? 1 : frame.strokeAlign === 'CENTER' ? 0.5 : 0;
  if (part === 0) return NONE;
  const sides = frame.strokeSides ?? { top: frame.strokeWeight, right: frame.strokeWeight, bottom: frame.strokeWeight, left: frame.strokeWeight };
  return { top: sides.top * part, right: sides.right * part, bottom: sides.bottom * part, left: sides.left * part };
}

/**
 * Runs a layout with every frame that includes its strokes padded by them, and
 * gives each frame back the padding it was set to afterwards. The layout itself
 * never needs to know: to it the stroke is padding, which is exactly how it
 * behaves (in what is placed, and in how big a hugging frame is).
 */
export function withStrokeInsets(doc: Document, run: (doc: Document) => Document): Document {
  const inflated: Record<NodeId, LayerPatch> = {};
  const original: Record<NodeId, LayerPatch> = {};
  for (const id of factsOf(doc.nodes).strokeFrames) {
    const node = doc.nodes[id];
    if (!isFrame(node) || !node.strokesIncludedInLayout) continue;
    const inset = strokeInsets(node);
    if (inset.top === 0 && inset.right === 0 && inset.bottom === 0 && inset.left === 0) continue;
    original[id] = { paddingTop: node.paddingTop, paddingRight: node.paddingRight, paddingBottom: node.paddingBottom, paddingLeft: node.paddingLeft };
    inflated[id] = { paddingTop: node.paddingTop + inset.top, paddingRight: node.paddingRight + inset.right, paddingBottom: node.paddingBottom + inset.bottom, paddingLeft: node.paddingLeft + inset.left };
  }
  if (Object.keys(inflated).length === 0) return run(doc);
  const padded = patchNodes(doc, inflated);
  const result = run(padded);
  if (result === padded) return doc;
  // What the layout changed is written into the document as it was, with the padding its frames were set to. A frame
  // it did not touch is left as the very node it was, so that nothing looks changed.
  const changes: Record<NodeId, DesignNode> = {};
  for (const id of changedIds(padded.nodes, result.nodes)) {
    const node = result.nodes[id];
    if (node) changes[id] = id in original ? ({ ...node, ...original[id] } as DesignNode) : node;
  }
  return setNodes(doc, changes);
}
