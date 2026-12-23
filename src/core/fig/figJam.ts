import { addBoardItem, addConnectorLabel, BOARD_COLORS, connectorProps, type BoardColor, type NoteItem } from '../board/items';
import { connectorLabelId, isConnector } from '../board/connectors';
import type { BoardShape, BoardSide, ConnectorEnd, ConnectorRoute } from '../document/boardTypes';
import { solidPaint } from '../document/factory';
import { isLayer, isPage, type ArrowType, type DesignNode, type Document, type LayerNode, type LayerPatch, type NodeId, type PageNode } from '../document/schema';
import type { Point } from '../math/geometry';
import { freshKeys, keysBetween } from '../order';
import { ARROW_OF } from './figVectors';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * What FigJam boards have that designs do not: sticky notes, shapes with
 * text and connectors, made into those of a whiteboard here.
 *
 * The names of the types, fields and values are those of the schema Figma's
 * own files carry (design files carry the whole of it). What FigJam writes in
 * them could not be checked against a file made by FigJam. Taken to be so:
 *
 * - `fillPaints` of a sticky note or a shape is its own colour, and not that
 *   of what is written in it.
 * - An end of a connector with an `endpointNodeID` is fastened to that layer,
 *   on the side its `magnet` names; one without is at its `position`, in its
 *   parent or in its own box, whichever is nearer to where its box is.
 * - `offset` of what is written on a connector runs from the middle (0) to
 *   the end its `section` names (1).
 *
 * Whatever does not read so falls back to the sides facing each other, the
 * corners of the box, and the middle of the path.
 */

const obj = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});
const str = (value: KiwiValue | undefined): string => (typeof value === 'string' ? value : '');
const finite = (value: KiwiValue | undefined): value is number => typeof value === 'number' && Number.isFinite(value);

export type JamKind = 'STICKY' | 'SHAPE_WITH_TEXT' | 'CONNECTOR';
export const isJamKind = (kind: string): kind is JamKind => kind === 'STICKY' || kind === 'SHAPE_WITH_TEXT' || kind === 'CONNECTOR';

/** FigJam's shapes by the names here. */
const SHAPES: Readonly<Record<string, BoardShape>> = {
  SQUARE: 'RECTANGLE',
  ELLIPSE: 'ELLIPSE',
  DIAMOND: 'DIAMOND',
  TRIANGLE_UP: 'TRIANGLE',
  TRIANGLE_DOWN: 'TRIANGLE_DOWN',
  ROUNDED_RECTANGLE: 'ROUNDED',
  PARALLELOGRAM_RIGHT: 'PARALLELOGRAM',
  ENG_DATABASE: 'CYLINDER',
  ENG_FOLDER: 'FOLDER',
  TRAPEZOID: 'TRAPEZOID',
  PREDEFINED_PROCESS: 'PROCESS',
  SHIELD: 'SHIELD',
  DOCUMENT_SINGLE: 'DOCUMENT',
  MANUAL_INPUT: 'MANUAL_INPUT',
  HEXAGON: 'HEXAGON',
  CHEVRON: 'CHEVRON',
  PENTAGON: 'PENTAGON',
  OCTAGON: 'OCTAGON',
  STAR: 'STAR',
  PLUS: 'PLUS',
  ARROW_LEFT: 'ARROW_LEFT',
  ARROW_RIGHT: 'ARROW_RIGHT',
  SPEECH_BUBBLE: 'SPEECH',
};
/** Those there is no shape for here, by the nearest there is. */
const NEAREST: Readonly<Record<string, BoardShape>> = { PARALLELOGRAM_LEFT: 'PARALLELOGRAM', ENG_QUEUE: 'CYLINDER', ENG_FILE: 'DOCUMENT', DOCUMENT_MULTIPLE: 'DOCUMENT', SUMMING_JUNCTION: 'ELLIPSE', OR: 'ELLIPSE', INTERNAL_STORAGE: 'PROCESS' };
const ROUTES: Readonly<Record<string, ConnectorRoute>> = { ELBOWED: 'ELBOW', STRAIGHT: 'STRAIGHT', CURVED: 'CURVED' };

/** A document of one page with nothing else in it: an item is made in it, and not in the whole file, which would be copied for each. */
const alone = (page: PageNode): Document => ({ nodes: { [page.id]: page }, assets: {}, styles: {}, variables: {}, variableCollections: {} }) as unknown as Document;

/** Whether writing on this layer is to be light. */
function isDark(paints: LayerNode['fills']): boolean {
  const paint = paints.find((each) => each.visible && each.opacity > 0.5);
  return paint?.type === 'SOLID' && 0.2126 * paint.color.r + 0.7152 * paint.color.g + 0.0722 * paint.color.b < 0.4;
}

const inkOn = (fills: LayerNode['fills']): LayerPatch => (isDark(fills) ? { fills: [solidPaint({ r: 1, g: 1, b: 1 })] } : {});

/** The name of a layer: its own, or as here what is written on it. */
const named = (change: KiwiObject, text: LayerPatch | null, usual: string): string => str(change.name) || ((text as { characters?: string } | null)?.characters ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) || usual;

/** A connector until its ends are known, and its writing. */
export interface JamConnector {
  id: NodeId;
  change: KiwiObject;
  text: LayerPatch | null;
}

/**
 * The layers of a sticky note or a shape with text. `made` is the frame the
 * rest of the reader made of it; `text` what is written on it, with its look.
 */
export function jamNote(change: KiwiObject, made: LayerNode, page: PageNode, text: LayerPatch, idOf: (key: string) => NodeId, key: string, miss: (what: string) => void): Record<NodeId, DesignNode> {
  const shape = str(change.shapeWithTextType);
  if (change.type === 'SHAPE_WITH_TEXT' && shape && !SHAPES[shape]) miss(`Shapes of the kind “${shape}” (shown as the nearest shape there is)`);
  const item: NoteItem = change.type === 'STICKY' ? { type: 'STICKY' } : { type: 'SHAPE', shape: SHAPES[shape] ?? NEAREST[shape] ?? 'RECTANGLE' };
  const built = addBoardItem(alone(page), page.id, item, { x: 0, y: 0, width: made.width, height: made.height }, BOARD_COLORS[0] as BoardColor);
  const out: Record<NodeId, DesignNode> = {};
  for (const node of Object.values(built.doc.nodes)) {
    if (!isLayer(node)) continue;
    if (node.id === built.id) {
      const { x, y, rotation, visible, locked, opacity, blendMode, constraints, scrollBehavior, reactions } = made;
      const fills = item.type === 'STICKY' && change.fillPaints ? { fills: made.fills } : {};
      out[made.id] = { ...node, name: named(change, text, node.name), x, y, rotation, visible, locked, opacity, blendMode, constraints, scrollBehavior, reactions, ...fills, id: made.id, parentId: made.parentId, order: made.order } as DesignNode;
    } else if (node.id === built.textId) {
      const id = idOf(`text:${key}`);
      out[id] = { ...node, ...inkOn(made.fills), ...text, id, parentId: made.id } as DesignNode;
    } else {
      // The outline has the look of the shape.
      const id = idOf(`outline:${key}`);
      const { fills, strokes, strokeWeight, strokeAlign, dashPattern, effects } = made;
      out[id] = { ...node, fills, strokes, strokeWeight, strokeAlign, dashPattern, effects, id, parentId: made.id } as DesignNode;
    }
  }
  return out;
}

/** A place an end may be at, by how far it is from the box the file gives the connector. */
function placeOf(value: KiwiValue | undefined, box: LayerNode): Point | null {
  const { x, y } = obj(value);
  if (!finite(x) || !finite(y)) return null;
  const off = (p: Point): number => Math.max(0, box.x - p.x, p.x - box.x - box.width) + Math.max(0, box.y - p.y, p.y - box.y - box.height);
  const inParent = { x, y };
  const inBox = { x: x + box.x, y: y + box.y };
  return off(inBox) < off(inParent) ? inBox : inParent;
}

const SIDES: readonly string[] = ['TOP', 'RIGHT', 'BOTTOM', 'LEFT'];

/** Where along the path writing is, from 0 to 1. */
function placeOnPath(value: KiwiValue | undefined): number {
  const { section, offset } = obj(value);
  if (!finite(offset) || offset < 0 || offset > 1) return 0.5;
  return section === 'MIDDLE_TO_START' ? 0.5 - offset / 2 : section === 'MIDDLE_TO_END' ? 0.5 + offset / 2 : 0.5;
}

/** Fastens the connectors to their layers, now that all have been made, and puts on what is written on them. Changes `nodes`. */
export function jamConnectors(connectors: readonly JamConnector[], nodes: Record<NodeId, DesignNode>, idOfNode: (guid: KiwiValue | undefined) => NodeId | undefined, pageOf: (id: NodeId) => NodeId | undefined): void {
  const lines = new Set(connectors.map(({ id }) => id));
  const labelled: { connector: JamConnector; text: LayerPatch }[] = [];
  for (const connector of connectors) {
    const { id, change, text } = connector;
    const made = nodes[id];
    if (!isLayer(made)) continue;
    const route = ROUTES[str(change.connectorLineStyle)] ?? 'ELBOW';
    const endOf = (value: KiwiValue | undefined): ConnectorEnd | null => {
      const nodeId = idOfNode(obj(value).endpointNodeID);
      const node = nodeId ? nodes[nodeId] : undefined;
      if (!nodeId || !isLayer(node) || lines.has(nodeId) || pageOf(nodeId) !== pageOf(id)) return null;
      const magnet = str(obj(value).magnet);
      return { nodeId, side: SIDES.includes(magnet) ? (magnet as BoardSide) : 'AUTO' };
    };
    const from = placeOf(obj(change.connectorStart).position, made) ?? { x: made.x, y: made.y };
    const to = placeOf(obj(change.connectorEnd).position, made) ?? { x: made.x + made.width, y: made.y + made.height };
    const x = Math.min(from.x, to.x);
    const y = Math.min(from.y, to.y);
    const none = { x: 0, y: 0 };
    const arrow = (value: KiwiValue | undefined): ArrowType => ARROW_OF[str(value)] ?? 'NONE';
    const look = connectorProps(route);
    nodes[id] = {
      ...made,
      name: str(change.name) || 'Connector',
      x,
      y,
      rotation: 0,
      width: Math.max(0.01, Math.abs(from.x - to.x)),
      height: Math.max(0.01, Math.abs(from.y - to.y)),
      fills: [],
      strokes: change.strokePaints ? made.strokes : look.strokes,
      strokeWeight: change.strokeWeight === undefined ? 2 : made.strokeWeight,
      strokeAlign: 'CENTER',
      strokeJoin: 'ROUND',
      startArrow: arrow(change.connectorStartCap),
      endArrow: arrow(change.connectorEndCap),
      network: { vertices: [from, to].map((p) => ({ x: p.x - x, y: p.y - y })), segments: [{ start: 0, end: 1, tangentStart: none, tangentEnd: none }] },
      connector: { start: endOf(change.connectorStart), end: endOf(change.connectorEnd), route },
    } as unknown as DesignNode;
    if (text) labelled.push({ connector, text });
  }
  if (labelled.length === 0) return;

  // What is written on connectors goes over everything beside them.
  const last = new Map<NodeId, string>();
  for (const id in nodes) {
    const node = nodes[id] as DesignNode;
    if (isLayer(node) && node.order > (last.get(node.parentId) ?? '')) last.set(node.parentId, node.order);
  }
  for (const { connector, text } of labelled) {
    const node = nodes[connector.id];
    const page = nodes[pageOf(connector.id) ?? ''];
    if (!isConnector(node) || !isPage(page)) continue;
    const made = addConnectorLabel({ ...alone(page), nodes: { [page.id]: page, [node.id]: { ...node, parentId: page.id } } }, node.id);
    const frame = made?.doc.nodes[connectorLabelId(node.id)];
    const writing = made?.doc.nodes[made.textId];
    if (!isLayer(frame) || !isLayer(writing)) continue;
    const order = keysBetween(last.get(node.parentId) ?? null, null, 1)?.[0] ?? (freshKeys(1)[0] as string);
    last.set(node.parentId, order);
    nodes[frame.id] = { ...frame, name: named({}, text, frame.name), parentId: node.parentId, order, board: { type: 'LABEL', of: node.id, at: placeOnPath(connector.change.connectorTextMidpoint) } } as DesignNode;
    nodes[writing.id] = { ...writing, ...text } as DesignNode;
  }
}
