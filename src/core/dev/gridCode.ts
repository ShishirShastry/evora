import type { Document, FrameNode, LayerNode } from '../document/schema';
import { formatGridTrack, gridCellOf } from '../ops/gridLayout';
import { gridColumns, gridRows } from '../layout/grid';

/**
 * Code for grid Auto Layout: CSS grid for the frame and its children, and a
 * best-effort note for SwiftUI (`Grid`) and Compose (`LazyVerticalGrid`),
 * whose whole-frame code places a grid's children by their offsets instead.
 */

const px = (value: number): string => (value === 0 ? '0' : `${Math.round(value * 100) / 100}px`);

/** The CSS of a grid frame, as property and value pairs. */
export function gridFrameCss(frame: FrameNode): [string, string][] {
  const out: [string, string][] = [['display', 'grid']];
  const template = (tracks: readonly { type: string; value: number }[]): string => tracks.map((track) => formatGridTrack(track as Parameters<typeof formatGridTrack>[0])).join(' ');
  out.push(['grid-template-columns', template(gridColumns(frame))]);
  out.push(['grid-template-rows', template(gridRows(frame))]);
  out.push(['grid-auto-rows', 'auto']);
  if (frame.itemSpacing !== 0 || frame.counterAxisSpacing !== 0) {
    out.push(['gap', frame.itemSpacing === frame.counterAxisSpacing ? px(frame.itemSpacing) : `${px(frame.counterAxisSpacing)} ${px(frame.itemSpacing)}`]);
  }
  out.push(['justify-items', 'start'], ['align-items', 'start']);
  return out;
}

const SELF: Record<string, string> = { MIN: 'start', CENTER: 'center', MAX: 'end' };

/** The CSS that places a child of a grid: its cell, its spans, its alignment, and a fill as a stretch. */
export function gridChildCss(doc: Document, node: LayerNode): [string, string][] {
  const out: [string, string][] = [];
  const cell = gridCellOf(doc, node.id);
  const columnSpan = node.gridColumnSpan ?? 1;
  const rowSpan = node.gridRowSpan ?? 1;
  // A child placed in order keeps CSS's own auto-placement, which is the same order; one that names its cell says so.
  const line = (anchor: number | undefined, span: number): string | null => {
    if (anchor !== undefined) return span > 1 ? `${anchor + 1} / span ${span}` : String(anchor + 1);
    return span > 1 ? `span ${span}` : null;
  };
  const named = node.gridColumnAnchorIndex !== undefined || node.gridRowAnchorIndex !== undefined;
  // A cell named on one axis only is written on both, as the layout found it, so that CSS agrees.
  const column = line(node.gridColumnAnchorIndex ?? (named ? cell?.column : undefined), columnSpan);
  const row = line(node.gridRowAnchorIndex ?? (named ? cell?.row : undefined), rowSpan);
  if (column) out.push(['grid-column', column]);
  if (row) out.push(['grid-row', row]);
  if (node.layoutSizingHorizontal === 'FILL') out.push(['justify-self', 'stretch']);
  else if (node.gridChildHorizontalAlign && node.gridChildHorizontalAlign !== 'AUTO') out.push(['justify-self', SELF[node.gridChildHorizontalAlign] as string]);
  if (node.layoutSizingVertical === 'FILL') out.push(['align-self', 'stretch']);
  else if (node.gridChildVerticalAlign && node.gridChildVerticalAlign !== 'AUTO') out.push(['align-self', SELF[node.gridChildVerticalAlign] as string]);
  return out;
}

/** The head of a SwiftUI grid for a grid frame (best effort: rows are written as they fall in order). */
export function swiftGridHead(frame: FrameNode): string {
  return `Grid(alignment: .topLeading, horizontalSpacing: ${Math.round(frame.itemSpacing * 100) / 100}, verticalSpacing: ${Math.round(frame.counterAxisSpacing * 100) / 100})`;
}

/** The head of a Compose grid for a grid frame (best effort: fixed column count, flexible widths). */
export function composeGridHead(frame: FrameNode, modifier: string): string {
  return `LazyVerticalGrid(\n    columns = GridCells.Fixed(${gridColumns(frame).length}),\n    horizontalArrangement = Arrangement.spacedBy(${Math.round(frame.itemSpacing * 100) / 100}.dp),\n    verticalArrangement = Arrangement.spacedBy(${Math.round(frame.counterAxisSpacing * 100) / 100}.dp),\n    ${modifier},\n) {`;
}
