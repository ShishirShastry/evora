import { isFrame, type Document, type FrameNode, type LayerNode, type TextNode } from '../document/schema';

/**
 * The Auto Layout settings written to a `.fig` file, beyond direction,
 * spacing, padding and alignment: how a frame and its children are sized
 * (hug, fill, stretch), wrapping, the gap between lines, children taken out
 * of the flow, size limits, strokes in the layout and canvas stacking. The
 * field names are those of Figma's own file format, which `fig.ts` also reads.
 */

type Fields = Record<string, unknown>;

/** What a frame with Auto Layout says about itself. */
export function figLayoutFrameOut(frame: FrameNode): Fields {
  const horizontal = frame.layoutMode === 'HORIZONTAL';
  const along = horizontal ? frame.layoutSizingHorizontal : frame.layoutSizingVertical;
  const across = horizontal ? frame.layoutSizingVertical : frame.layoutSizingHorizontal;
  const out: Fields = {
    stackPrimarySizing: along === 'HUG' ? 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE' : 'FIXED',
    stackCounterSizing: across === 'HUG' ? 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE' : 'FIXED',
  };
  if (frame.layoutWrap === 'WRAP') {
    out.stackWrap = 'WRAP';
    out.stackCounterSpacing = frame.counterAxisSpacing;
    out.stackCounterAlignContent = frame.counterAxisAlignContent === 'AUTO' ? 'AUTO' : 'SPACE_BETWEEN';
  }
  if (frame.itemReverseZIndex) out.stackReverseZIndex = true;
  if (frame.strokesIncludedInLayout) out.bordersTakeSpace = true;
  return out;
}

/** What a layer says about its place in the layout of the frame it is in, and its size limits. */
export function figLayoutChildOut(doc: Document, node: LayerNode): Fields {
  const out: Fields = {};
  const hasMin = node.minWidth !== null || node.minHeight !== null;
  const hasMax = node.maxWidth !== null || node.maxHeight !== null;
  if (hasMin) out.minSize = { value: { x: node.minWidth ?? 0, y: node.minHeight ?? 0 } };
  if (hasMax) out.maxSize = { value: { x: node.maxWidth ?? 1e9, y: node.maxHeight ?? 1e9 } };
  const parent = doc.nodes[node.parentId];
  // A grid's children are written where it puts them (the format has no grid).
  if (!isFrame(parent) || parent.layoutMode === 'NONE' || parent.layoutMode === 'GRID') return out;
  if (node.layoutPositioning === 'ABSOLUTE') {
    out.stackPositioning = 'ABSOLUTE';
    return out;
  }
  const horizontal = parent.layoutMode === 'HORIZONTAL';
  const along = horizontal ? node.layoutSizingHorizontal : node.layoutSizingVertical;
  const across = horizontal ? node.layoutSizingVertical : node.layoutSizingHorizontal;
  if (along === 'FILL') out.stackChildPrimaryGrow = 1;
  // Fill across, and a frame that stretches every child, are Figma's "stretch" of one child.
  if (across === 'FILL' || (parent.counterAxisAlignItems === 'STRETCH' && node.rotation === 0)) out.stackChildAlignSelf = 'STRETCH';
  return out;
}

/** Truncation and max lines of a text. Figma cuts only at the end, so middle truncation is written as that. */
export function figTextOut(node: TextNode): Fields {
  const out: Fields = {};
  if (node.textTruncation && node.textTruncation !== 'DISABLED') out.textTruncation = 'ENDING';
  if (node.maxLines) out.maxLines = node.maxLines;
  return out;
}
