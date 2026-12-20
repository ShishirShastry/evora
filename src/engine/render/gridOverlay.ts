import { approximateMeasurer, applyToPoint, formatGridTrack, getWorldMatrix, gridColumns, gridGeometry, gridRows, isGridLayout, isLayer, type Document, type NodeId, type Point } from '../../core';

/**
 * On-canvas track indicators of grid Auto Layout, as Figma shows them while a
 * grid or one of its children is selected: the edges of every column and row
 * as faint dashed lines across the frame, and each track's size ("1fr",
 * "120px", "auto") in a small pill above each column and left of each row.
 */

const LINE = 'rgba(13, 153, 255, 0.55)';
const PILL = '#0d99ff';

/** The grid frame whose tracks to show for a selection: a selected grid, or the grid a selected layer is placed by. */
export function gridFrameForSelection(doc: Document, selection: readonly NodeId[]): NodeId | null {
  if (selection.length !== 1) return null;
  const node = doc.nodes[selection[0] as NodeId];
  if (!isLayer(node)) return null;
  if (isGridLayout(node)) return node.id;
  const parent = doc.nodes[node.parentId];
  return isGridLayout(parent) && node.layoutPositioning === 'AUTO' ? parent.id : null;
}

/** Where each track edge lies inside the frame: [start, end] of every track, from the padding. */
export function trackEdges(sizes: readonly number[], gap: number, start: number): [number, number][] {
  const edges: [number, number][] = [];
  let cursor = start;
  for (const size of sizes) {
    edges.push([cursor, cursor + size]);
    cursor += size + gap;
  }
  return edges;
}

export function drawGridTracks(ctx: CanvasRenderingContext2D, doc: Document, frameId: NodeId, toScreen: (p: Point) => Point): void {
  const frame = doc.nodes[frameId];
  if (!isGridLayout(frame)) return;
  // The layout is already applied, so text is not measured again here.
  const geometry = gridGeometry(doc, frame, approximateMeasurer);
  const matrix = getWorldMatrix(doc, frameId);
  const at = (x: number, y: number): Point => toScreen(applyToPoint(matrix, { x, y }));
  const columns = trackEdges(geometry.columns, frame.itemSpacing, frame.paddingLeft);
  const rows = trackEdges(geometry.rows, frame.counterAxisSpacing, frame.paddingTop);
  const top = frame.paddingTop;
  const bottom = Math.max(top, (rows[rows.length - 1]?.[1] ?? top));
  const left = frame.paddingLeft;
  const right = Math.max(left, (columns[columns.length - 1]?.[1] ?? left));
  ctx.save();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  for (const [a, b] of columns) {
    for (const x of [a, b]) {
      const p = at(x, top);
      const q = at(x, bottom);
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
  }
  for (const [a, b] of rows) {
    for (const y of [a, b]) {
      const p = at(left, y);
      const q = at(right, y);
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = '600 10px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const pill = (text: string, centre: Point): void => {
    const width = ctx.measureText(text).width + 8;
    ctx.fillStyle = PILL;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(centre.x - width / 2, centre.y - 7, width, 14, 7);
    else ctx.rect(centre.x - width / 2, centre.y - 7, width, 14);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, centre.x - width / 2 + 4, centre.y + 0.5);
  };
  const columnTracks = gridColumns(frame);
  const rowTracks = gridRows(frame);
  columns.forEach(([a, b], index) => {
    const p = at((a + b) / 2, 0);
    pill(formatGridTrack(columnTracks[index] ?? { type: 'HUG', value: 0 }), { x: p.x, y: p.y - 12 });
  });
  rows.forEach(([a, b], index) => {
    const p = at(0, (a + b) / 2);
    pill(formatGridTrack(rowTracks[index] ?? { type: 'HUG', value: 0 }), { x: p.x - 22, y: p.y });
  });
  ctx.restore();
}
