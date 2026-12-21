import { applyToPoint, getWorldMatrix, gridCellRect, isGridLayout, type Document, type NodeId, type Point } from '../../core';
import { gridFrameForSelection, gridHandleLayout, PILL_HEIGHT, PLUS_RADIUS, type GridOverlayState } from '../input/gridHandles';
import { worldToScreen, type Viewport } from '../viewport';

export { gridFrameForSelection };

/**
 * On-canvas track indicators of grid Auto Layout, as Figma shows them while a
 * grid or one of its children is selected: the edges of every column and row
 * as faint dashed lines across the frame, and each track's size ("1fr",
 * "120px", "auto") in a small pill above each column and left of each row.
 * Hovering over the pills shows "+" buttons between the tracks and a "×" in
 * each pill; the edge under the pointer, or being dragged, is drawn solid. A
 * layer dragged into the grid shows the cell (or cells) it will take; a pill
 * dragged to move its track is drawn darker. On a rotated frame all of it is
 * turned with the frame.
 */

const LINE = 'rgba(13, 153, 255, 0.55)';
const PILL = '#0d99ff';
const DROP_FILL = 'rgba(13, 153, 255, 0.16)';
/** A pill being dragged to move its track. */
const PILL_HELD = '#0768b5';
/** How far the "×" sits in from a pill's end (as `gridHandleLayout` places it). */
const REMOVE_OFFSET = 8;

/** The cell a dragged layer goes to, or the span a grid child's edge is dragged to. */
export interface GridDrop {
  frameId: NodeId;
  column: number;
  row: number;
  columnSpan: number;
  rowSpan: number;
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

export function drawGridTracks(
  ctx: CanvasRenderingContext2D,
  doc: Document,
  frameId: NodeId,
  viewport: Viewport,
  state: GridOverlayState | null = null,
  drop: GridDrop | null = null,
): void {
  const frame = doc.nodes[frameId];
  if (!isGridLayout(frame)) return;
  const layout = gridHandleLayout(doc, frameId, viewport, state);
  if (!layout) return;
  ctx.save();

  // The cell a dragged layer goes to.
  if (drop && drop.frameId === frameId) {
    const rect = gridCellRect(doc, frame, drop);
    if (rect) {
      const matrix = getWorldMatrix(doc, frameId);
      const at = (x: number, y: number): Point => worldToScreen(viewport, applyToPoint(matrix, { x, y }));
      const corners = [at(rect.x, rect.y), at(rect.x + rect.width, rect.y), at(rect.x + rect.width, rect.y + rect.height), at(rect.x, rect.y + rect.height)];
      ctx.beginPath();
      corners.forEach((p, index) => (index === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = DROP_FILL;
      ctx.fill();
      ctx.strokeStyle = PILL;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  for (const line of layout.lines) {
    ctx.moveTo(line.from.x, line.from.y);
    ctx.lineTo(line.to.x, line.to.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // The edge under the pointer or being dragged.
  const hot = state && state.id === frameId ? state.hot : null;
  if (hot?.kind === 'edge') {
    const edge = layout.edges.find((e) => e.axis === hot.axis && e.index === hot.index);
    if (edge) {
      ctx.strokeStyle = PILL;
      ctx.lineWidth = state?.active ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(edge.from.x, edge.from.y);
      ctx.lineTo(edge.to.x, edge.to.y);
      ctx.stroke();
    }
  }

  ctx.font = '600 10px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const roundRect = (x: number, y: number, w: number, h: number, r: number): void => {
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  };
  for (const pill of layout.pills) {
    // Turned with the frame, about the pill's centre.
    const turned = layout.angle !== 0;
    if (turned) {
      ctx.save();
      ctx.translate(pill.centre.x, pill.centre.y);
      ctx.rotate(layout.angle);
    }
    const cx = turned ? 0 : pill.centre.x;
    const cy = turned ? 0 : pill.centre.y;
    const x = cx - pill.width / 2;
    const held = hot?.kind === 'pill' && hot.axis === pill.axis && hot.index === pill.index;
    ctx.fillStyle = held ? PILL_HELD : PILL;
    roundRect(x, cy - PILL_HEIGHT / 2, pill.width, PILL_HEIGHT, PILL_HEIGHT / 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(pill.text, x + 5, cy + 0.5);
    if (pill.remove) {
      const active = hot?.kind === 'remove' && hot.axis === pill.axis && hot.index === pill.index;
      ctx.fillStyle = active ? '#ffffff' : 'rgba(255, 255, 255, 0.75)';
      ctx.fillText('×', cx + pill.width / 2 - REMOVE_OFFSET - 3, cy);
    }
    if (turned) ctx.restore();
  }
  for (const plus of layout.pluses) {
    const active = hot?.kind === 'add' && hot.axis === plus.axis && hot.index === plus.index;
    ctx.beginPath();
    ctx.arc(plus.centre.x, plus.centre.y, PLUS_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = active ? PILL : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = PILL;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = active ? '#ffffff' : PILL;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(plus.centre.x - 3.5, plus.centre.y);
    ctx.lineTo(plus.centre.x + 3.5, plus.centre.y);
    ctx.moveTo(plus.centre.x, plus.centre.y - 3.5);
    ctx.lineTo(plus.centre.x, plus.centre.y + 3.5);
    ctx.stroke();
  }
  ctx.restore();
}
