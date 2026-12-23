import {
  annotationsOn,
  annotationColor,
  applyToPoint,
  edgePosition,
  isUprightSide,
  measurementGeometry,
  measurementsOn,
  type MeasurementEnd,
  type MeasurementGeometry,
  connectionsOn,
  devStatusList,
  type AnnotationCategory,
  flowsOf,
  getWorldBounds,
  frameGuides,
  getAncestorIds,
  getChildIds,
  nodesThat,
  shownInPaintOrder,
  textLayoutEpoch,
  getTangent,
  handleVertex,
  isVector,
  shownHandles,
  layoutGridGeometry,
  getWorldCorners,
  getWorldMatrix,
  getWorldRotation,
  isConnector,
  isFrame,
  isLayer,
  isPage,
  rectToPolygon,
  type Document,
  type NodeId,
  type NodeMap,
  type Point,
  type DistanceMark,
  type Rect,
  type SnapGuide,
} from '../../core';
import { ARC_HANDLE_RADIUS_PX, arcHandles } from '../input/arcHandles';
import { RADIUS_HANDLE_RADIUS_PX, radiusHandles } from '../input/radiusHandles';
import { drawMaskOutlines } from './maskOutlines';
import { drawSpacingHandles } from './spacingOverlay';
import type { SpacingOverlay } from '../input/spacingHandles';
import { quickAddButtons, QUICK_ADD_RADIUS_PX, type QuickAddOverlay } from '../input/quickAddButtons';
import type { EvenOverlay } from '../input/evenHandles';
import { drawEvenHandles } from './evenOverlay';
import { drawPixelGrid } from './pixelGrid';
import { drawGridTracks, gridFrameForSelection, type GridDrop } from './gridOverlay';
import type { GridOverlayState } from '../input/gridHandles';
import { CONNECTOR_RADIUS_PX, connectionCurve, connectorHandle, type ConnectionCurve } from '../input/connections';
import { GRADIENT_HANDLE_RADIUS_PX, gradientHandles } from '../input/gradientHandles';
import { cropGeometry } from '../input/cropHandles';
import { drawCropOverlay, drawSliceOutlines } from './cropOverlay';
import type { ImageSource } from '../images/imageCache';
import { getSelectionFrame } from '../input/selectionFrame';
import type { VectorOverlay } from '../input/vectorTool';
import type { BoardOverlay } from '../input/boardTool';
import { drawBoardOverlay } from './boardOverlay';
import type { PaintEdit } from '../../state/editorStore';
import { worldToScreen, type Size, type Viewport } from '../viewport';
import { drawDrawOverlay } from './drawOverlay';
import { traceLayerPath } from './paint';
import { drawFrameGuides, drawGuides, drawRulers, type RulerTheme } from './rulers';

export const ACCENT = '#0d99ff';
const ACCENT_FILL = 'rgba(13, 153, 255, 0.1)';
const LABEL_COLOR = '#a0a0a8';
/**
 * The colours of the editor's own marks on the canvas follow the theme and
 * the contrast setting: a deeper blue and darker labels on a light theme, and
 * stronger ones still with enhanced contrast. Set by `renderOverlay`.
 */
export function overlayPalette(theme: RulerTheme | undefined, contrast: boolean): { accent: string; accentFill: string; label: string; lineScale: number } {
  const light = theme === 'light';
  if (contrast) return { accent: light ? '#0050b3' : '#4db8ff', accentFill: light ? 'rgba(0, 80, 179, 0.16)' : 'rgba(77, 184, 255, 0.18)', label: light ? '#1c1c20' : '#f0f0f4', lineScale: 2 };
  return { accent: light ? '#0a7fe0' : ACCENT, accentFill: ACCENT_FILL, label: light ? '#66666f' : LABEL_COLOR, lineScale: 1 };
}
let accent = ACCENT;
let accentFill = ACCENT_FILL;
let labelColor = LABEL_COLOR;
let lineScale = 1;

const GUIDE_COLOR = '#ff4f7b';
const LABEL_FONT = '11px Inter, "Segoe UI", system-ui, sans-serif';
const LABEL_HEIGHT = 16;
const HANDLE_SIZE = 8;

/** Where a top-level frame's name is drawn, so that clicking it can select the frame. */
export interface FrameLabel {
  id: NodeId;
  /** Screen position of the frame's top-left corner. */
  origin: Point;
  /** Rotation of the label, in degrees. */
  rotation: number;
  width: number;
  height: number;
}

export interface OverlayInput {
  doc: Document;
  pageId: NodeId;
  viewport: Viewport;
  size: Size;
  dpr: number;
  selection: readonly NodeId[];
  hoveredId: NodeId | null;
  /** Marquee rectangle in page space, while one is being dragged. */
  marquee: Rect | null;
  /** Hide handles and the size badge while the selection is being transformed. */
  showHandles: boolean;
  /** Smart guides to draw while something is snapped. */
  guides?: readonly SnapGuide[];
  /** Distances to draw with their lengths: equal gaps while moving, or what Alt measures. */
  distances?: readonly DistanceMark[];
  /** Edges carried on to a measured distance, drawn dashed. */
  distanceGuides?: readonly SnapGuide[];
  /** Draw the layout grids of frames. On by default. */
  showLayoutGrids?: boolean;
  /** Draw the rulers and the page's ruler guides. Off by default. */
  showRulers?: boolean;
  /** Draw a line between the pixels when zoomed in far enough. Off by default. */
  showPixelGrid?: boolean;
  /** The application's theme, which the rulers and the selection colours follow. Dark by default. */
  /** Outline every mask on the page (the mask outlines view). */
  showMaskOutlines?: boolean;
  /** The application's theme, which the rulers follow. Dark by default. */
  theme?: RulerTheme;
  /** Enhanced contrast: stronger selection colours and thicker selection lines. */
  contrast?: boolean;
  /** The points, handles and pen preview of a vector that is being edited or drawn. */
  vector?: VectorOverlay | null;
  /** The dots connectors are pulled from, and where one can be fastened (whiteboards). */
  board?: BoardOverlay | null;
  /** The paint whose handles are shown on the canvas, if one is being edited there. */
  paintEdit?: PaintEdit | null;
  /** The decoded pictures, for crop mode's view of the whole image (optional). */
  images?: ImageSource;
  /**
   * Set while the Prototype tab is open: the connections between layers are
   * drawn, with where flows start and the handle a connection is dragged
   * from; `connecting` is a connection being dragged, to a point of the page.
   */
  prototype?: { connecting: { fromId: NodeId; to: Point } | null } | null;
  /** The padding and gap handles of a selected Auto Layout frame, while the pointer is over it. */
  spacing?: SpacingOverlay | null;
  /** The bars and dots of evenly spaced layers, while the pointer is over them. */
  even?: EvenOverlay | null;
  /** The "+" buttons beside a selected frame, while the pointer is near it. */
  quickAdd?: QuickAddOverlay | null;
  /** The track handles of a selected grid: what the pointer is over, and whether an edge is being dragged. */
  grid?: GridOverlayState | null;
  /** The cell of a grid a dragged layer goes to, or the span a grid child is being resized to. */
  gridDrop?: GridDrop | null;
  /** Where a layer dragged inside an Auto Layout frame goes in its flow: a line across the layout. */
  insertion?: { from: Point; to: Point } | null;
  /** Set while the Inspect tab (Developer Mode) is open: notes on layers are shown as numbered pins, and what is marked for development says so. */
  inspect?: boolean;
  /** With `inspect`: draw the pins of notes (on unless false). */
  annotations?: boolean;
  /** With `inspect`: only the notes of these categories; all when absent. */
  annotationCategories?: readonly AnnotationCategory[] | null;
  /**
   * With `inspect`: the kept measurements are drawn; `selected` is lit, `hover` is
   * the edge the measure tool would start or end on, `pending` one being dragged.
   */
  measure?: MeasureOverlay | null;
}

/** What the measure tool shows besides the kept measurements. */
export interface MeasureOverlay {
  selected: string | null;
  hover: MeasurementEnd | null;
  pending: { start: MeasurementEnd; end: MeasurementEnd | null; point: Point } | null;
}

/** The colour measurements are drawn in, as Figma draws them. */
export const MEASUREMENT_COLOR = '#f24e9b';

/** Where the label of a measurement is on screen: a pill on the middle of its line. The width is worked out from the text, so drawing and clicking agree. */
export function measurementLabelRect(geometry: MeasurementGeometry, viewport: Viewport): Rect {
  const middle = worldToScreen(viewport, geometry.middle);
  const width = Math.round(geometry.label.length * 6.4) + 12;
  return { x: middle.x - width / 2, y: middle.y - 9, width, height: 18 };
}

/** The kept measurement whose label or line is under a point on screen, if any: the last drawn first. */
export function hitMeasurement(doc: Document, pageId: NodeId, viewport: Viewport, point: Point): string | null {
  const all = measurementsOn(doc, pageId);
  for (let index = all.length - 1; index >= 0; index--) {
    const geometry = all[index] as MeasurementGeometry;
    const rect = measurementLabelRect(geometry, viewport);
    if (point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height) return geometry.measurement.id;
    const a = worldToScreen(viewport, geometry.from);
    const b = worldToScreen(viewport, geometry.to);
    const near = geometry.axis === 'X' ? Math.abs(point.y - a.y) <= 4 && point.x >= Math.min(a.x, b.x) - 4 && point.x <= Math.max(a.x, b.x) + 4 : Math.abs(point.x - a.x) <= 4 && point.y >= Math.min(a.y, b.y) - 4 && point.y <= Math.max(a.y, b.y) + 4;
    if (near) return geometry.measurement.id;
  }
  return null;
}

/** A measurement on screen: its line with a bar across each end, dashed lines carrying the edges to it, and its label. */
function drawMeasurement(ctx: Ctx, viewport: Viewport, geometry: MeasurementGeometry, selected: boolean): void {
  const a = worldToScreen(viewport, geometry.from);
  const b = worldToScreen(viewport, geometry.to);
  ctx.save();
  ctx.strokeStyle = MEASUREMENT_COLOR;
  ctx.fillStyle = MEASUREMENT_COLOR;
  ctx.lineWidth = selected ? 2 : 1;
  ctx.setLineDash([3, 3]);
  for (const extension of geometry.extensions) {
    const p = worldToScreen(viewport, extension.from);
    const q = worldToScreen(viewport, extension.to);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  const tick = 4;
  for (const end of [a, b]) {
    if (geometry.axis === 'X') {
      ctx.moveTo(end.x, end.y - tick);
      ctx.lineTo(end.x, end.y + tick);
    } else {
      ctx.moveTo(end.x - tick, end.y);
      ctx.lineTo(end.x + tick, end.y);
    }
  }
  ctx.stroke();
  const rect = measurementLabelRect(geometry, viewport);
  ctx.beginPath();
  ctx.roundRect?.(rect.x, rect.y, rect.width, rect.height, 4);
  if (!ctx.roundRect) ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.fill();
  if (selected) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(geometry.label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
  ctx.restore();
}

/** An edge of a layer lit on screen: where the measure tool would start or end. */
function drawEdge(ctx: Ctx, doc: Document, viewport: Viewport, end: MeasurementEnd): void {
  if (!isLayer(doc.nodes[end.nodeId])) return;
  const box = getWorldBounds(doc, end.nodeId);
  const at = edgePosition(box, end.side);
  const a = worldToScreen(viewport, isUprightSide(end.side) ? { x: at, y: box.y } : { x: box.x, y: at });
  const b = worldToScreen(viewport, isUprightSide(end.side) ? { x: at, y: box.y + box.height } : { x: box.x + box.width, y: at });
  ctx.save();
  ctx.strokeStyle = MEASUREMENT_COLOR;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.restore();
}

/** The kept measurements of a page and what the measure tool is doing. */
function drawMeasurements(ctx: Ctx, input: OverlayInput): void {
  const { doc, pageId, viewport } = input;
  const measure = input.measure ?? null;
  for (const geometry of measurementsOn(doc, pageId)) drawMeasurement(ctx, viewport, geometry, geometry.measurement.id === measure?.selected);
  if (!measure) return;
  if (measure.hover) drawEdge(ctx, doc, viewport, measure.hover);
  const pending = measure.pending;
  if (!pending) return;
  drawEdge(ctx, doc, viewport, pending.start);
  if (pending.end) {
    drawEdge(ctx, doc, viewport, pending.end);
    const geometry = measurementGeometry(doc, { id: 'pending', start: pending.start, end: pending.end, offset: 0 });
    if (geometry) drawMeasurement(ctx, viewport, geometry, true);
    return;
  }
  // Not yet over another edge: a line from the edge to the pointer.
  const box = getWorldBounds(doc, pending.start.nodeId);
  const at = edgePosition(box, pending.start.side);
  const from = worldToScreen(viewport, isUprightSide(pending.start.side) ? { x: at, y: pending.point.y } : { x: pending.point.x, y: at });
  const to = worldToScreen(viewport, pending.point);
  ctx.save();
  ctx.strokeStyle = MEASUREMENT_COLOR;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  ctx.restore();
}

const STATUS_TEXT: Record<string, string> = { READY: 'Ready for dev', CHANGED: 'Changed', COMPLETED: 'Completed' };
const STATUS_COLOR: Record<string, string> = { READY: '#1f9d55', CHANGED: '#d97706', COMPLETED: '#6b7280' };

/** Where the status tag of each marked layer on a page is, on screen: above its top-right corner. The width is worked out from the text, so drawing and clicking agree. */
export function statusChips(doc: Document, pageId: NodeId, viewport: Viewport): { id: NodeId; rect: Rect; text: string; color: string }[] {
  const out: { id: NodeId; rect: Rect; text: string; color: string }[] = [];
  for (const { pageId: page, layer } of devStatusList(doc)) {
    if (page !== pageId) continue;
    const bounds = getWorldBounds(doc, layer.id);
    const corner = worldToScreen(viewport, { x: bounds.x + bounds.width, y: bounds.y });
    const text = STATUS_TEXT[layer.devStatus] ?? '';
    const width = Math.round(text.length * 6.4) + 12;
    out.push({ id: layer.id, rect: { x: corner.x - width, y: corner.y - 22, width, height: 18 }, text, color: STATUS_COLOR[layer.devStatus] ?? '#6b7280' });
  }
  return out;
}

/** The marked layer whose status tag is under a point on screen, if any: clicking a tag selects its layer. */
export function hitStatusChip(doc: Document, pageId: NodeId, viewport: Viewport, point: { x: number; y: number }): NodeId | null {
  const chips = statusChips(doc, pageId, viewport);
  for (let index = chips.length - 1; index >= 0; index--) {
    const { id, rect } = chips[index] as (typeof chips)[number];
    if (point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height) return id;
  }
  return null;
}

/** White or near-black, whichever reads better on a #rrggbb colour. */
function readableOn(color: string): string {
  const value = Number.parseInt(color.slice(1), 16);
  if (!Number.isFinite(value)) return '#ffffff';
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#1a1a1a' : '#ffffff';
}

/** What Developer Mode shows on the canvas: a numbered pin for each note, at the top-right corner of its layer, coloured by its category, and the status of what is marked. */
function drawInspect(ctx: Ctx, input: OverlayInput): void {
  const { doc, pageId, viewport } = input;
  drawMeasurements(ctx, input);
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  for (const chip of statusChips(doc, pageId, viewport)) {
    ctx.fillStyle = chip.color;
    ctx.fillRect(chip.rect.x, chip.rect.y, chip.rect.width, chip.rect.height);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.fillText(chip.text, chip.rect.x + 6, chip.rect.y + 9);
  }
  if (input.annotations === false) return;
  const perLayer = new Map<NodeId, number>();
  ctx.textAlign = 'center';
  for (const placed of annotationsOn(doc, pageId, input.annotationCategories ?? undefined)) {
    const bounds = getWorldBounds(doc, placed.layerId);
    const corner = worldToScreen(viewport, { x: bounds.x + bounds.width, y: bounds.y });
    // Several notes on one layer sit side by side.
    const index = perLayer.get(placed.layerId) ?? 0;
    perLayer.set(placed.layerId, index + 1);
    const x = corner.x - index * 20;
    ctx.beginPath();
    ctx.arc(x, corner.y, 9, 0, Math.PI * 2);
    const color = annotationColor(doc, placed.annotation);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = readableOn(color);
    ctx.fillText(String(placed.number), x, corner.y + 0.5);
  }
  ctx.textAlign = 'left';
}

/** A prototype connection: a curve with a dot where it starts and an arrowhead where it ends. */
function drawConnection(ctx: Ctx, curve: ConnectionCurve, dashed: boolean): void {
  ctx.strokeStyle = accent;
  ctx.fillStyle = accent;
  ctx.lineWidth = 1.5;
  ctx.setLineDash(dashed ? [5, 4] : []);
  ctx.beginPath();
  ctx.moveTo(curve.from.x, curve.from.y);
  ctx.bezierCurveTo(curve.c1.x, curve.c1.y, curve.c2.x, curve.c2.y, curve.to.x, curve.to.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(curve.from.x, curve.from.y, 3, 0, Math.PI * 2);
  ctx.fill();
  // The arrowhead points the way the curve arrives.
  const angle = Math.atan2(curve.to.y - curve.c2.y, curve.to.x - curve.c2.x) || 0;
  ctx.save();
  ctx.translate(curve.to.x, curve.to.y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-9, -4.5);
  ctx.lineTo(-9, 4.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Everything the Prototype tab shows on the canvas. */
function drawPrototype(ctx: Ctx, input: OverlayInput): void {
  const { doc, pageId, viewport } = input;
  for (const connection of connectionsOn(doc, pageId)) {
    drawConnection(ctx, connectionCurve(viewport, getWorldBounds(doc, connection.fromId), getWorldBounds(doc, connection.toId)), connection.type !== 'NAVIGATE');
  }
  // Where each flow starts: its name on a tab at the frame's top-left corner, outside it.
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  for (const flow of flowsOf(doc, pageId)) {
    const bounds = getWorldBounds(doc, flow.startId);
    const corner = worldToScreen(viewport, { x: bounds.x, y: bounds.y });
    const text = `▶ ${flow.name}`;
    const width = ctx.measureText(text).width + 12;
    ctx.fillStyle = accent;
    ctx.fillRect(corner.x - width - 6, corner.y, width, 20);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, corner.x - width, corner.y + 10);
  }
  if (input.prototype?.connecting) {
    const { fromId, to } = input.prototype.connecting;
    if (isLayer(doc.nodes[fromId])) drawConnection(ctx, connectionCurve(viewport, getWorldBounds(doc, fromId), to), false);
  } else if (input.showHandles) {
    const handle = connectorHandle(doc, input.selection, viewport);
    if (handle) {
      ctx.beginPath();
      ctx.arc(handle.screen.x, handle.screen.y, CONNECTOR_RADIUS_PX, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(handle.screen.x - 3, handle.screen.y);
      ctx.lineTo(handle.screen.x + 3, handle.screen.y);
      ctx.moveTo(handle.screen.x, handle.screen.y - 3);
      ctx.lineTo(handle.screen.x, handle.screen.y + 3);
      ctx.stroke();
    }
  }
}

/** The "+" buttons that add a copy beside the selected frame. */
function drawQuickAdd(ctx: Ctx, input: OverlayInput, state: QuickAddOverlay): void {
  for (const { side, screen } of quickAddButtons(input.doc, input.selection, input.viewport)) {
    const hot = side === state.hot;
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, QUICK_ADD_RADIUS_PX, 0, Math.PI * 2);
    ctx.fillStyle = hot ? accent : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(screen.x - 4, screen.y);
    ctx.lineTo(screen.x + 4, screen.y);
    ctx.moveTo(screen.x, screen.y - 4);
    ctx.lineTo(screen.x, screen.y + 4);
    ctx.strokeStyle = hot ? '#ffffff' : accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

const SECTION_LABEL_HEIGHT = 20;
const SECTION_LABEL_PAD = 7;
/** The least room a section's name gets on screen, however small the section is there. */
const SECTION_LABEL_MIN = 90;

function roundedRect(ctx: Ctx, x: number, y: number, width: number, height: number, radius: number): void {
  if (ctx.roundRect) ctx.roundRect(x, y, width, height, radius);
  else ctx.rect(x, y, width, height);
}

const labelledCache = new WeakMap<NodeMap, Map<NodeId, NodeId[]>>();

/** The frames whose names stand on the canvas: those on the page and those in sections, a section before what is in it. Cached per document snapshot. */
function labelledFrames(doc: Document, pageId: NodeId): NodeId[] {
  let perPage = labelledCache.get(doc.nodes);
  if (!perPage) labelledCache.set(doc.nodes, (perPage = new Map()));
  const known = perPage.get(pageId);
  if (known) return known;
  const out: NodeId[] = [];
  const add = (parentId: NodeId): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!isFrame(node) || !node.visible) continue;
      out.push(id);
      if (node.kind === 'SECTION') add(id);
    }
  };
  add(pageId);
  perPage.set(pageId, out);
  return out;
}

const gridFrameCache = new WeakMap<NodeMap, Map<NodeId, NodeId[]>>();

/** The visible frames on a page that have layout grids, outermost first. Cached per document snapshot. */
function framesWithGrids(doc: Document, pageId: NodeId): NodeId[] {
  let perPage = gridFrameCache.get(doc.nodes);
  if (!perPage) {
    perPage = new Map();
    gridFrameCache.set(doc.nodes, perPage);
  }
  const cached = perPage.get(pageId);
  if (cached) return cached;
  const framed = nodesThat(doc.nodes, 'framesWithGrids', (node) => node.type === 'FRAME' && node.layoutGrids.some((grid) => grid.visible));
  // (Frames are in frames and groups alone; what is in a boolean group is drawn as one shape.)
  const out = shownInPaintOrder(doc, pageId, framed).filter((id) => getAncestorIds(doc, id).every((above) => doc.nodes[above]?.type !== 'BOOLEAN_OPERATION'));
  perPage.set(pageId, out);
  return out;
}

/** A uniform grid finer than this on screen is not drawn: it would be a solid wash. */
const MIN_GRID_CELL_PX = 4;

type Ctx = CanvasRenderingContext2D;

function polygon(ctx: Ctx, points: readonly Point[]): void {
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
}

/** Names cut to a width, by font, width and name: a page can show thousands of them, each measured many times to cut it. */
const fitted = new Map<string, string>();
let fittedEpoch = -1;
const FITTED_MAX = 20_000;

function fitText(ctx: Ctx, text: string, maxWidth: number): string {
  // Fonts that arrived measure differently.
  if (fittedEpoch !== textLayoutEpoch() || fitted.size > FITTED_MAX) {
    fitted.clear();
    fittedEpoch = textLayoutEpoch();
  }
  const key = `${ctx.font}|${maxWidth}|${text}`;
  const known = fitted.get(key);
  if (known !== undefined) return known;
  let out = text;
  if (ctx.measureText(text).width > maxWidth) {
    let cut = text;
    while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
    out = `${cut}…`;
  }
  fitted.set(key, out);
  return out;
}

/**
 * Draws everything that sits above the design but is not part of it: frame
 * names, the hover outline, selection outlines and handles, and the marquee.
 * All of it is drawn in screen pixels so it stays crisp at any zoom.
 */
export function renderOverlay(ctx: Ctx, input: OverlayInput): { labels: FrameLabel[] } {
  // Crop mode shows its own handles in place of the selection's.
  const crop = cropGeometry(input.doc, input.paintEdit ?? null, input.viewport);
  if (crop) input = { ...input, showHandles: false };
  const { doc, pageId, viewport, size, dpr, selection } = input;
  const labels: FrameLabel[] = [];
  const toScreen = (p: Point): Point => worldToScreen(viewport, p);
  const selected = new Set(selection);
  const palette = overlayPalette(input.theme, input.contrast === true);
  accent = palette.accent;
  accentFill = palette.accentFill;
  labelColor = palette.label;
  lineScale = palette.lineScale;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, Math.round(size.width * dpr), Math.round(size.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineJoin = 'miter';

  if (input.showPixelGrid) drawPixelGrid(ctx, viewport, size, dpr);

  // Layout grids: guides over frames, never part of the design itself.
  if (input.showLayoutGrids !== false) {
    const z = viewport.zoom;
    for (const id of framesWithGrids(doc, pageId)) {
      const frame = doc.nodes[id];
      if (!isFrame(frame)) continue;
      const m = getWorldMatrix(doc, id);
      ctx.save();
      ctx.transform(m[0] * z, m[1] * z, m[2] * z, m[3] * z, (m[4] - viewport.x) * z, (m[5] - viewport.y) * z);
      ctx.beginPath();
      ctx.rect(0, 0, frame.width, frame.height);
      ctx.clip();
      for (const grid of frame.layoutGrids) {
        if (!grid.visible || grid.opacity <= 0) continue;
        const geometry = layoutGridGeometry(grid, frame.width, frame.height);
        const colour = `rgba(${Math.round(grid.color.r * 255)}, ${Math.round(grid.color.g * 255)}, ${Math.round(grid.color.b * 255)}, ${grid.opacity})`;
        if (grid.pattern === 'GRID') {
          if (grid.size * z < MIN_GRID_CELL_PX) continue;
          ctx.strokeStyle = colour;
          ctx.lineWidth = 1 / z;
          ctx.beginPath();
          for (const x of geometry.xs) {
            ctx.moveTo(x, 0);
            ctx.lineTo(x, frame.height);
          }
          for (const y of geometry.ys) {
            ctx.moveTo(0, y);
            ctx.lineTo(frame.width, y);
          }
          ctx.stroke();
        } else {
          ctx.fillStyle = colour;
          for (const band of geometry.bands) ctx.fillRect(band.x, band.y, band.width, band.height);
        }
      }
      ctx.restore();
    }
  }

  // Names of top-level frames, and of those in sections; a section's own stands on a pill.
  ctx.font = LABEL_FONT;
  ctx.textBaseline = 'alphabetic';
  for (const id of labelledFrames(doc, pageId)) {
    const node = doc.nodes[id];
    // Sticky notes and shapes with text are not places to look for by name.
    if (!isFrame(node) || !node.visible || node.board) continue;
    const corners = getWorldCorners(doc, id);
    const origin = toScreen(corners[0]);
    const section = node.kind === 'SECTION';
    // Too small to read inside its section, whose own name is what is looked for then.
    if (!section && node.parentId !== pageId && node.width * viewport.zoom < 24) continue;
    // A section is what is looked for from far away, so its name is not cut as short as a frame's.
    const maxWidth = Math.max(section ? SECTION_LABEL_MIN : 24, node.width * viewport.zoom - (section ? SECTION_LABEL_PAD * 2 : 0));
    if (origin.x > size.width + maxWidth || origin.y > size.height + maxWidth || origin.x < -maxWidth * 2 || origin.y < -maxWidth * 2) continue;
    const rotation = getWorldRotation(doc, id);
    const text = fitText(ctx, node.name, maxWidth);
    const width = Math.ceil(ctx.measureText(text).width);
    ctx.save();
    ctx.translate(origin.x, origin.y);
    ctx.rotate((rotation * Math.PI) / 180);
    const lit = selected.has(id) || input.hoveredId === id;
    if (section) {
      const light = input.theme === 'light';
      ctx.beginPath();
      roundedRect(ctx, 0, -SECTION_LABEL_HEIGHT - 4, width + SECTION_LABEL_PAD * 2, SECTION_LABEL_HEIGHT, 5);
      ctx.fillStyle = lit ? accent : light ? '#ffffff' : '#3a3a42';
      ctx.fill();
      ctx.strokeStyle = lit ? accent : light ? '#c8c8d0' : '#5a5a64';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = lit ? '#ffffff' : light ? '#1c1c20' : '#f0f0f4';
      ctx.fillText(text, SECTION_LABEL_PAD, -SECTION_LABEL_HEIGHT / 2);
      ctx.restore();
      labels.push({ id, origin, rotation, width: width + SECTION_LABEL_PAD * 2, height: SECTION_LABEL_HEIGHT + 4 });
      continue;
    }
    ctx.fillStyle = lit ? accent : labelColor;
    ctx.fillText(text, 0, -5);
    ctx.restore();
    labels.push({ id, origin, rotation, width, height: LABEL_HEIGHT });
  }

  // Outline in the real shape of a layer.
  const outline = (id: NodeId, lineWidth: number): void => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return;
    const m = getWorldMatrix(doc, id);
    const z = viewport.zoom;
    ctx.save();
    ctx.transform(m[0] * z, m[1] * z, m[2] * z, m[3] * z, (m[4] - viewport.x) * z, (m[5] - viewport.y) * z);
    traceLayerPath(ctx, node, 0, 'stroke');
    ctx.restore();
    ctx.strokeStyle = accent;
    ctx.lineWidth = lineWidth * lineScale;
    ctx.stroke();
  };

  // Slices, which paint nothing, are shown by a dashed outline.
  drawSliceOutlines(ctx, doc, pageId, viewport);
  if (input.hoveredId !== null && !selected.has(input.hoveredId)) outline(input.hoveredId, 2);
  for (const id of selection) outline(id, 1);

  const frame = getSelectionFrame(doc, selection);
  if (frame) {
    const s = frame.corners.map(toScreen) as [Point, Point, Point, Point];
    if (!frame.single) {
      polygon(ctx, s);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    if (input.showHandles) {
      const handlePoints = frame.line ? [s[0], s[1]] : s;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      for (const p of handlePoints) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((frame.rotation * Math.PI) / 180);
        ctx.beginPath();
        ctx.rect(-HANDLE_SIZE / 2, -HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      const node = frame.single ? doc.nodes[frame.single] : undefined;
      // Size badge under the bottom edge. A connector has no size of its own, and the dots of a whiteboard take its place.
      if (!isConnector(node) && !input.board?.dots) {
        const w = isLayer(node) ? node.width : frame.bounds.width;
        const h = isLayer(node) ? node.height : frame.bounds.height;
        const text = `${formatSize(w)} × ${formatSize(h)}`;
        const mid = { x: (s[2].x + s[3].x) / 2, y: (s[2].y + s[3].y) / 2 };
        ctx.font = LABEL_FONT;
        const textWidth = ctx.measureText(text).width;
        ctx.save();
        ctx.translate(mid.x, mid.y);
        ctx.rotate((frame.rotation * Math.PI) / 180);
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.rect(-textWidth / 2 - 5, 7, textWidth + 10, 17);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, -textWidth / 2, 16);
        ctx.restore();
      }
    }
  }

  // The round handles that shape a selected ellipse's arc: its start, its end and its hole.
  const arc = input.showHandles ? arcHandles(doc, selection, viewport) : null;
  if (arc) {
    for (const { screen } of arc.points) {
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, ARC_HANDLE_RADIUS_PX, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // Mask outlines: every mask on the page, in green, as Figma draws them.
  if (input.showMaskOutlines) drawMaskOutlines(ctx, doc, input.pageId, viewport);

  // The corner radius dots inside the corners of a selected rectangle, polygon or star.
  const radius = input.showHandles ? radiusHandles(doc, selection, viewport) : null;
  if (radius) {
    for (const { screen } of radius.points) {
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, RADIUS_HANDLE_RADIUS_PX, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // The padding and gap handles of a selected Auto Layout frame.
  if (input.showHandles || input.spacing?.active) drawSpacingHandles(ctx, doc, selection, viewport, input.spacing);

  if (input.showHandles && input.even) drawEvenHandles(ctx, doc, selection, viewport, input.even);
  if (input.showHandles && input.quickAdd && selected.has(input.quickAdd.id)) drawQuickAdd(ctx, input, input.quickAdd);

  // A gradient being edited on the canvas: a line from where it starts to where it ends, with a handle on each.
  const gradient = gradientHandles(doc, input.paintEdit ?? null, viewport);
  if (gradient) {
    ctx.beginPath();
    ctx.moveTo(gradient.from.x, gradient.from.y);
    ctx.lineTo(gradient.to.x, gradient.to.y);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.stroke();
    for (const [point, start] of [
      [gradient.from, true],
      [gradient.to, false],
    ] as const) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, GRADIENT_HANDLE_RADIUS_PX, 0, Math.PI * 2);
      // The start is hollow, the end solid.
      ctx.fillStyle = start ? '#ffffff' : accent;
      ctx.fill();
      ctx.strokeStyle = start ? accent : '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  if (input.board) drawBoardOverlay(ctx, input.board, accent);

  if (crop) drawCropOverlay(ctx, crop, viewport, accent, input.images);

  if (input.vector) drawVectorEditing(ctx, doc, viewport, input.vector);
  if (input.vector?.draw) drawDrawOverlay(ctx, viewport, input.vector.draw);

  // Smart guides: the lines the selection is currently snapped to.
  if (input.guides && input.guides.length > 0) {
    ctx.strokeStyle = GUIDE_COLOR;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const guide of input.guides) {
      const a = toScreen(guide.axis === 'x' ? { x: guide.position, y: guide.from } : { x: guide.from, y: guide.position });
      const b = toScreen(guide.axis === 'x' ? { x: guide.position, y: guide.to } : { x: guide.to, y: guide.position });
      // Half-pixel offsets keep 1px lines crisp.
      ctx.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5);
      ctx.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5);
    }
    ctx.stroke();
  }

  // Grid Auto Layout: the tracks of the grid that is selected or that places the selection.
  // While a track edge is dragged, or a layer is dragged into a grid, that grid is shown as well.
  const gridFrame = input.gridDrop?.frameId ?? (input.grid?.active ? input.grid.id : input.showHandles ? gridFrameForSelection(doc, input.selection) : null);
  if (gridFrame) drawGridTracks(ctx, doc, gridFrame, viewport, input.grid ?? null, input.gridDrop ?? null);

  if (input.insertion) {
    const a = toScreen(input.insertion.from);
    const b = toScreen(input.insertion.to);
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }

  if (input.distances && input.distances.length > 0) drawDistances(ctx, viewport, input.distances, input.distanceGuides ?? []);

  if (input.marquee) {
    const s = rectToPolygon(input.marquee).map(toScreen);
    polygon(ctx, s);
    ctx.fillStyle = accentFill;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  if (input.prototype) drawPrototype(ctx, input);
  if (input.inspect) drawInspect(ctx, input);

  // Ruler guides run across everything; the rulers themselves sit on top of it all.
  if (input.showRulers) {
    const page = doc.nodes[pageId];
    const guides = isPage(page) ? page.guides : [];
    drawGuides(ctx, { viewport, size, guides });
    drawFrameGuides(ctx, viewport, frameGuides(doc, pageId));
    drawRulers(ctx, { viewport, size, guides, selection: frame ? frame.bounds : null, theme: input.theme });
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { labels };
}

/** Half the length of the little bar across each end of a distance. */
const DISTANCE_TICK = 4;
const DISTANCE_LABEL_HEIGHT = 16;

/**
 * Where the number of a distance is drawn, in screen pixels: below the middle
 * of a horizontal run, to the right of the middle of a vertical one.
 */
export function distanceLabelBox(mark: DistanceMark, viewport: Viewport, textWidth: number): { x: number; y: number; width: number; height: number } {
  const a = worldToScreen(viewport, mark.axis === 'x' ? { x: mark.from, y: mark.at } : { x: mark.at, y: mark.from });
  const b = worldToScreen(viewport, mark.axis === 'x' ? { x: mark.to, y: mark.at } : { x: mark.at, y: mark.to });
  const width = Math.ceil(textWidth) + 8;
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  return mark.axis === 'x'
    ? { x: Math.round(cx - width / 2), y: Math.round(cy + 6), width, height: DISTANCE_LABEL_HEIGHT }
    : { x: Math.round(cx + 6), y: Math.round(cy - DISTANCE_LABEL_HEIGHT / 2), width, height: DISTANCE_LABEL_HEIGHT };
}

/**
 * Draws distances: each a line with a short bar across both ends and its
 * length in a label beside its middle. Edges carried on to a distance are
 * dashed lines.
 */
function drawDistances(ctx: Ctx, viewport: Viewport, marks: readonly DistanceMark[], guides: readonly SnapGuide[]): void {
  ctx.save();
  ctx.strokeStyle = GUIDE_COLOR;
  ctx.lineWidth = 1;
  if (guides.length > 0) {
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    for (const guide of guides) {
      const a = worldToScreen(viewport, guide.axis === 'x' ? { x: guide.position, y: guide.from } : { x: guide.from, y: guide.position });
      const b = worldToScreen(viewport, guide.axis === 'x' ? { x: guide.position, y: guide.to } : { x: guide.to, y: guide.position });
      ctx.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5);
      ctx.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.font = LABEL_FONT;
  ctx.textBaseline = 'middle';
  for (const mark of marks) {
    const a = worldToScreen(viewport, mark.axis === 'x' ? { x: mark.from, y: mark.at } : { x: mark.at, y: mark.from });
    const b = worldToScreen(viewport, mark.axis === 'x' ? { x: mark.to, y: mark.at } : { x: mark.at, y: mark.to });
    const ax = Math.round(a.x) + 0.5;
    const ay = Math.round(a.y) + 0.5;
    const bx = Math.round(b.x) + 0.5;
    const by = Math.round(b.y) + 0.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    if (mark.axis === 'x') {
      ctx.moveTo(ax, ay - DISTANCE_TICK);
      ctx.lineTo(ax, ay + DISTANCE_TICK);
      ctx.moveTo(bx, by - DISTANCE_TICK);
      ctx.lineTo(bx, by + DISTANCE_TICK);
    } else {
      ctx.moveTo(ax - DISTANCE_TICK, ay);
      ctx.lineTo(ax + DISTANCE_TICK, ay);
      ctx.moveTo(bx - DISTANCE_TICK, by);
      ctx.lineTo(bx + DISTANCE_TICK, by);
    }
    ctx.stroke();
    const text = formatSize(Math.abs(mark.to - mark.from));
    const box = distanceLabelBox(mark, viewport, ctx.measureText(text).width);
    ctx.fillStyle = GUIDE_COLOR;
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.width, box.height);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, box.x + 4, box.y + box.height / 2);
  }
  ctx.restore();
}

const POINT_SIZE = 7;
const HANDLE_RADIUS = 3;

/**
 * Draws a vector's points as squares (filled when selected), the handles of
 * the selected points and of their neighbours on the segments that leave
 * them as round knobs on a line, and the segment the pen
 * would add next. All in screen pixels.
 */
function drawVectorEditing(ctx: Ctx, doc: Document, viewport: Viewport, edit: VectorOverlay): void {
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  if (edit.preview) {
    const from = worldToScreen(viewport, edit.preview.from);
    const to = worldToScreen(viewport, edit.preview.to);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    if (edit.preview.control) {
      const control = worldToScreen(viewport, edit.preview.control);
      ctx.bezierCurveTo(control.x, control.y, to.x, to.y, to.x, to.y);
    } else ctx.lineTo(to.x, to.y);
    ctx.strokeStyle = accent;
    ctx.stroke();
  }
  const square = (p: Point, size: number, filled: boolean): void => {
    ctx.beginPath();
    ctx.rect(Math.round(p.x) - size / 2, Math.round(p.y) - size / 2, size, size);
    ctx.fillStyle = filled ? accent : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = filled ? '#ffffff' : accent;
    ctx.stroke();
  };
  const layers = [{ id: edit.id, selected: edit.selected }, ...(edit.others ?? [])];
  for (const layer of layers) {
    const node = layer.id ? doc.nodes[layer.id] : undefined;
    if (!isVector(node)) continue;
    const matrix = getWorldMatrix(doc, node.id);
    const at = (p: Point): Point => worldToScreen(viewport, applyToPoint(matrix, p));
    const selected = new Set(layer.selected);
    // The selected points' handles, and those at the other ends of their segments, so a curve can be shaped from either side.
    for (const ref of shownHandles(node.network, layer.selected)) {
      const point = node.network.vertices[handleVertex(node.network, ref)];
      if (!point) continue;
      const origin = at(point);
      const tangent = getTangent(node.network, ref);
      const tip = at({ x: point.x + tangent.x, y: point.y + tangent.y });
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.strokeStyle = accent;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, HANDLE_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.stroke();
    }
    const main = layer.id === edit.id;
    node.network.vertices.forEach((point, index) => {
      const hovered = edit.hover ? edit.hover.id === node.id && edit.hover.index === index : main && index === edit.hoverVertex;
      const emphasised = hovered || (main && index === edit.penVertex);
      square(at(point), emphasised ? POINT_SIZE + 2 : POINT_SIZE, selected.has(index));
    });
  }
  if (edit.box) {
    // The box round several selected points: its sides and corners scale them, outside a corner rotates them.
    const a = worldToScreen(viewport, { x: edit.box.rect.x, y: edit.box.rect.y });
    const b = worldToScreen(viewport, { x: edit.box.rect.x + edit.box.rect.width, y: edit.box.rect.y + edit.box.rect.height });
    const pad = edit.box.pad;
    const x0 = Math.round(Math.min(a.x, b.x) - pad) + 0.5;
    const y0 = Math.round(Math.min(a.y, b.y) - pad) + 0.5;
    const x1 = Math.round(Math.max(a.x, b.x) + pad) + 0.5;
    const y1 = Math.round(Math.max(a.y, b.y) + pad) + 0.5;
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeStyle = accent;
    ctx.stroke();
    for (const spot of edit.box.handles) {
      const { x, y } = worldToScreen(viewport, spot);
      ctx.beginPath();
      ctx.rect(Math.round(x) - 3.5, Math.round(y) - 3.5, 7, 7);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.stroke();
    }
  }
  if (edit.snap) {
    // The point a dragged point has snapped onto.
    const p = worldToScreen(viewport, edit.snap);
    ctx.beginPath();
    ctx.arc(Math.round(p.x), Math.round(p.y), POINT_SIZE, 0, Math.PI * 2);
    ctx.strokeStyle = accent;
    ctx.stroke();
  }
  if (edit.start) square(worldToScreen(viewport, edit.start), POINT_SIZE, true);
}

function formatSize(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** The frame whose name label is under a screen-space point, top-most first. */
export function hitFrameLabel(labels: readonly FrameLabel[], point: Point): NodeId | null {
  for (let i = labels.length - 1; i >= 0; i--) {
    const label = labels[i] as FrameLabel;
    const r = (-label.rotation * Math.PI) / 180;
    const dx = point.x - label.origin.x;
    const dy = point.y - label.origin.y;
    const lx = dx * Math.cos(r) - dy * Math.sin(r);
    const ly = dx * Math.sin(r) + dy * Math.cos(r);
    if (lx >= -2 && lx <= label.width + 4 && ly <= 0 && ly >= -label.height - 2) return label.id;
  }
  return null;
}
