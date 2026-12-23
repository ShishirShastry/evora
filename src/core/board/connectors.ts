import type { BoardItem, BoardSide, Connector, ConnectorEnd } from '../document/boardTypes';
import { patchNode, setNodes } from '../document/mutate';
import { isFrame, isLayer, isVector, type DesignNode, type Document, type FrameNode, type LayerNode, type LayerPatch, type NodeId, type VectorNetwork, type VectorNode } from '../document/schema';
import { type Point, type Rect } from '../math/geometry';
import { applyToPoint, applyToVector, invert, multiply, type Matrix } from '../math/matrix';
import { addLayer } from '../ops/nodes';
import { nodesThat, type NodeTest } from '../scene/facts';
import { getAncestorIds, getChildIds, getDescendantIds, getPageIdOf, getWorldBounds, getWorldMatrix } from '../scene/tree';
import { layersAtPoint } from '../scene/select';
import { fitVectorNode } from '../vector/fit';
import { fractionNear, mapNetwork, pointAlong } from '../vector/network';
import { sideInset } from './shapes';
import { facingSide, routeNetwork, sideDirection, type RouteEnd } from './route';

/**
 * Connectors: lines of a whiteboard that join layers. A connector is a vector
 * whose path is worked out here, after every change (`restoreLayout`), from
 * the layers its ends are fastened to. The path is stored like any vector's,
 * so painting, export and other people's copies need to know nothing of it.
 */

/** How close two paths must be to count as the same, so that settling a settled document changes nothing. */
const SAME = 0.02;

export type ConnectorNode = VectorNode & { connector: Connector };

export function isConnector(node: DesignNode | undefined): node is ConnectorNode {
  return isVector(node) && node.connector !== undefined;
}

/** What is written on a connector: a frame round a text, kept on the connector's path here. */
export type ConnectorLabelNode = FrameNode & { board: Extract<BoardItem, { type: 'LABEL' }> };

export function isConnectorLabel(node: DesignNode | undefined): node is ConnectorLabelNode {
  return isFrame(node) && node.board?.type === 'LABEL';
}

/** The ID of the first thing written on a connector: the same for two people who start writing on it at the same moment, so that it is one text and not two. */
export const connectorLabelId = (connectorId: NodeId): NodeId => `${connectorId}-label`;

/** Where the middle of a side of a layer is on the page. */
export function sidePoint(doc: Document, id: NodeId, side: BoardSide): Point {
  const node = doc.nodes[id] as LayerNode;
  const d = sideDirection(side);
  // How far out from the middle of the box: all the way, or to the outline of a shape that does not reach the side there.
  const out = isFrame(node) && node.board?.type === 'SHAPE' ? 1 - 2 * sideInset(node.board.shape, side) : 1;
  return applyToPoint(getWorldMatrix(doc, id), { x: (node.width * (1 + d.x * out)) / 2, y: (node.height * (1 + d.y * out)) / 2 });
}

/** The side of the page that a side of a layer faces, which differs when the layer is turned. */
function worldSide(matrix: Matrix, side: BoardSide): BoardSide {
  const d = applyToVector(matrix, sideDirection(side));
  if (Math.abs(d.x) >= Math.abs(d.y)) return d.x >= 0 ? 'RIGHT' : 'LEFT';
  return d.y >= 0 ? 'BOTTOM' : 'TOP';
}

/** An end as it is asked for: fastened to a layer, or loose at a point of the page. */
export type EndSpec = ConnectorEnd | Point;

function isFastened(end: EndSpec): end is ConnectorEnd {
  return 'nodeId' in end;
}

function boxOf(doc: Document, end: EndSpec): Rect {
  return isFastened(end) ? getWorldBounds(doc, end.nodeId) : { x: end.x, y: end.y, width: 0, height: 0 };
}

function routeEnd(doc: Document, end: EndSpec, other: EndSpec): RouteEnd {
  if (!isFastened(end)) return { point: end, side: null, box: null };
  const box = getWorldBounds(doc, end.nodeId);
  const matrix = getWorldMatrix(doc, end.nodeId);
  const faced = facingSide(box, boxOf(doc, other));
  // AUTO: the side of the layer that, as it is turned, faces the other end.
  const side = end.side !== 'AUTO' ? end.side : ((['TOP', 'RIGHT', 'BOTTOM', 'LEFT'] as const).find((candidate) => worldSide(matrix, candidate) === faced) ?? faced);
  return { point: sidePoint(doc, end.nodeId, side), side: worldSide(matrix, side), box };
}

/** The first and last points of a connector's path, on the page. */
export function connectorPoints(doc: Document, id: NodeId): [Point, Point] | null {
  const node = doc.nodes[id];
  if (!isVector(node) || node.network.vertices.length < 2) return null;
  const matrix = getWorldMatrix(doc, id);
  const { vertices } = node.network;
  return [applyToPoint(matrix, vertices[0] as Point), applyToPoint(matrix, vertices[vertices.length - 1] as Point)];
}

function sameNetwork(a: VectorNetwork, b: VectorNetwork): boolean {
  const near = (p: Point, q: Point): boolean => Math.abs(p.x - q.x) < SAME && Math.abs(p.y - q.y) < SAME;
  return (
    a.vertices.length === b.vertices.length &&
    a.segments.length === b.segments.length &&
    a.vertices.every((vertex, i) => near(vertex, b.vertices[i] as Point)) &&
    a.segments.every((segment, i) => {
      const other = b.segments[i] as (typeof b.segments)[number];
      return segment.start === other.start && segment.end === other.end && near(segment.tangentStart, other.tangentStart) && near(segment.tangentEnd, other.tangentEnd);
    })
  );
}

/** A layer that connectors go round, with the sections and groups it is in. */
interface Obstacle {
  id: NodeId;
  box: Rect;
  within: readonly NodeId[];
}

/** What lies on top of other things and is not one of them to a connector: what is written on one, and stamps. */
const isMark = (node: DesignNode | undefined): boolean => isFrame(node) && (node.board?.type === 'LABEL' || node.board?.type === 'STAMP');

/** Whether a layer is something to go round. Lines and strokes drawn by hand are not: their boxes are mostly empty. Nor are what is written on a connector and stamps. */
function isObstacle(node: LayerNode): boolean {
  if (isMark(node)) return false;
  if (node.type === 'LINE' || node.type === 'SLICE' || node.isMask) return false;
  return !isVector(node) || (node.connector === undefined && node.fills.some((fill) => fill.visible));
}

/** The layers of a page, or of the frame a connector is in, that connectors go round. A section and a group stand for what is in them. */
class Obstacles {
  private readonly found = new Map<NodeId, readonly Obstacle[]>();

  constructor(private readonly doc: Document) {}

  private listed(parentId: NodeId): readonly Obstacle[] {
    let list = this.found.get(parentId);
    if (!list) {
      const out: Obstacle[] = [];
      const look = (id: NodeId, within: readonly NodeId[]): void => {
        for (const childId of getChildIds(this.doc, id)) {
          const node = this.doc.nodes[childId];
          if (!isLayer(node) || !node.visible) continue;
          if (node.type === 'GROUP' || (isFrame(node) && node.kind === 'SECTION')) look(childId, [...within, childId]);
          else if (isObstacle(node)) out.push({ id: childId, box: getWorldBounds(this.doc, childId), within });
        }
      };
      look(parentId, []);
      this.found.set(parentId, (list = out));
    }
    return list;
  }

  /** The boxes a connector goes round: not those of the layers it joins, nor of what they are in or hold. */
  around(node: ConnectorNode, ends: readonly EndSpec[]): Rect[] {
    let parentId = node.parentId;
    for (let parent = this.doc.nodes[parentId]; isLayer(parent) && (parent.type === 'GROUP' || (isFrame(parent) && parent.kind === 'SECTION')); parent = this.doc.nodes[parentId]) parentId = parent.parentId;
    const joined = new Set(ends.filter(isFastened).map((end) => end.nodeId));
    const besides = new Set([...joined].flatMap((id) => [id, ...getAncestorIds(this.doc, id)]));
    return this.listed(parentId).flatMap(({ id, box, within }) => (besides.has(id) || within.some((each) => joined.has(each)) ? [] : [box]));
  }
}

/** The connector with its path drawn between two ends; the same object when it already is. */
function drawn(doc: Document, node: ConnectorNode, start: EndSpec, end: EndSpec, obstacles: Obstacles): ConnectorNode {
  const connector: Connector = { ...node.connector, start: isFastened(start) ? start : null, end: isFastened(end) ? end : null };
  const path = routeNetwork(connector.route, routeEnd(doc, start, end), routeEnd(doc, end, start), connector.route === 'STRAIGHT' ? [] : obstacles.around(node, [start, end]));
  const toParent = invert(getWorldMatrix(doc, node.parentId));
  const network = mapNetwork(path, (p) => applyToPoint(toParent, p));
  const next = fitVectorNode({ ...node, connector, x: 0, y: 0, width: 0, height: 0, rotation: 0, network }) as ConnectorNode;
  const same =
    Math.abs(next.x - node.x) < SAME &&
    Math.abs(next.y - node.y) < SAME &&
    node.rotation === 0 &&
    connector.start === node.connector.start &&
    connector.end === node.connector.end &&
    sameNetwork(next.network, node.network);
  return same ? node : next;
}

/** An end that is fastened to a layer that is still there, on the same page; anything else is loose. */
function heldEnd(doc: Document, node: ConnectorNode, end: ConnectorEnd | null): ConnectorEnd | null {
  if (!end || end.nodeId === node.id || !isLayer(doc.nodes[end.nodeId])) return null;
  return getPageIdOf(doc, end.nodeId) === getPageIdOf(doc, node.id) ? end : null;
}

/**
 * An end of a connector that was just detached with the instance it was in.
 * It names the component's own layer; the one it joins is that layer's copy
 * beside it.
 */
function detachedEnd(previous: Document, doc: Document, id: NodeId, end: ConnectorEnd | null): ConnectorEnd | null {
  if (!end) return null;
  for (const around of getAncestorIds(doc, id)) {
    const copy = getDescendantIds(doc, around).find((each) => {
      const was = previous.nodes[each];
      return isLayer(was) && was.sourceId === end.nodeId;
    });
    if (copy) return { ...end, nodeId: copy };
  }
  return null;
}

/** In an instance a connector is as its component has it. */
const ownConnector = (node: DesignNode): boolean => isConnector(node) && node.sourceId === null;

export const CONNECTORS: NodeTest = ['connectors', ownConnector];

/** Whether a layer is where it was, as big and turned as it was. */
function inPlace(previous: Document, doc: Document, id: NodeId): boolean {
  const [was, node] = [previous.nodes[id], doc.nodes[id]];
  if (!isLayer(was) || !isLayer(node) || was.width !== node.width || was.height !== node.height) return false;
  const before = getWorldMatrix(previous, id);
  return getWorldMatrix(doc, id).every((value, i) => value === before[i]);
}

/**
 * Draws every connector to the layers it joins and round those in between.
 * An end whose layer is gone stays where it was. The path follows from the
 * layers as they are now, not from how they came there, so that everyone's
 * copy of a file has the same one.
 *
 * With `underWay`, while something is being dragged or written, only the
 * connectors that are changed or whose layers move are drawn. The others keep
 * their path until the end of it, rather than jump aside for whatever is
 * dragged over them; `settleConnectors` without it must follow.
 */
export function settleConnectors(previous: Document, doc: Document, underWay = false): Document {
  if (previous.nodes === doc.nodes) return doc;
  const changes: Record<NodeId, DesignNode> = {};
  const obstacles = new Obstacles(doc);
  for (const id of nodesThat(doc.nodes, ...CONNECTORS)) {
    const node = doc.nodes[id];
    if (!isConnector(node)) continue;
    const points = connectorPoints(doc, id);
    if (!points) continue;
    const was = previous.nodes[id];
    const detached = isConnector(was) && was.sourceId !== null;
    const held = (each: ConnectorEnd | null): ConnectorEnd | null => heldEnd(doc, node, detached ? detachedEnd(previous, doc, id, each) : each);
    const start = held(node.connector.start);
    const end = held(node.connector.end);
    // Loose at both ends and not touched: nothing to follow.
    if (!start && !end && !node.connector.start && !node.connector.end && previous.nodes[id] === node) continue;
    if (underWay && previous.nodes[id] === node && [node.connector.start, node.connector.end].every((each) => !each || inPlace(previous, doc, each.nodeId))) continue;
    const next = drawn(doc, node, start ?? points[0], end ?? points[1], obstacles);
    if (next !== node) changes[id] = next;
  }
  return settleLabels(previous, doc, setNodes(doc, changes));
}

/** In an instance what is written on a connector is where its component has it. */
const ownLabel = (node: DesignNode): boolean => isConnectorLabel(node) && node.sourceId === null;
export const CONNECTOR_LABELS: NodeTest = ['connector labels', ownLabel];

/**
 * Puts what is written on connectors on their paths, after an edit took the
 * document from `previous` to `edited` and the paths were drawn in `doc`. One
 * that was moved itself stays as near as its path allows; one whose connector
 * was deleted goes with it.
 */
function settleLabels(previous: Document, edited: Document, doc: Document): Document {
  const changes: Record<NodeId, DesignNode | null> = {};
  for (const id of nodesThat(doc.nodes, ...CONNECTOR_LABELS)) {
    const node = doc.nodes[id];
    if (!isConnectorLabel(node)) continue;
    const was = previous.nodes[id];
    let { of, at } = node.board;
    if (isConnectorLabel(was) && was.sourceId !== null) of = detachedEnd(previous, doc, id, { nodeId: of, side: 'AUTO' })?.nodeId ?? of;
    const connector = doc.nodes[of];
    if (!isConnector(connector)) {
      // Deleted here, or by someone else while this was being written. Any other without a connector is left as a text.
      if (isConnector(previous.nodes[of]) || id === connectorLabelId(of)) for (const each of [id, ...getDescendantIds(doc, id)]) changes[each] = null;
      continue;
    }
    const matrix = getWorldMatrix(doc, of);
    const moved = isConnectorLabel(was) && was.parentId === node.parentId && (was.x !== node.x || was.y !== node.y) && previous.nodes[of] === edited.nodes[of];
    if (moved) {
      const center = applyToPoint(getWorldMatrix(doc, node.parentId), { x: node.x + node.width / 2, y: node.y + node.height / 2 });
      at = Math.round(fractionNear(connector.network, applyToPoint(invert(matrix), center)) * 10000) / 10000;
    }
    const point = applyToPoint(multiply(invert(getWorldMatrix(doc, connector.parentId)), matrix), pointAlong(connector.network, at));
    const x = point.x - node.width / 2;
    const y = point.y - node.height / 2;
    const placed = node.parentId === connector.parentId && node.rotation === 0 && Math.abs(x - node.x) < SAME && Math.abs(y - node.y) < SAME;
    if (placed && at === node.board.at && of === node.board.of) continue;
    changes[id] = { ...node, x, y, rotation: 0, parentId: connector.parentId, board: { type: 'LABEL', of, at } };
  }
  return Object.keys(changes).length > 0 ? setNodes(doc, changes) : doc;
}

/** The layer with what is written on a connector, if anything is. */
export function connectorLabelOf(doc: Document, connectorId: NodeId): NodeId | null {
  for (const id of nodesThat(doc.nodes, ...CONNECTOR_LABELS)) {
    const node = doc.nodes[id];
    if (isConnectorLabel(node) && node.board.of === connectorId) return id;
  }
  return null;
}

/** Layers, and with each connector among them what is written on it. */
export function withLabels(doc: Document, ids: readonly NodeId[]): readonly NodeId[] {
  const labels = ids.filter((id) => isConnector(doc.nodes[id])).flatMap((id) => connectorLabelOf(doc, id) ?? []).filter((id) => !ids.includes(id));
  return labels.length > 0 ? [...ids, ...labels] : ids;
}

/** Adds a connector between two ends, on top of what is in `parentId`. */
export function addConnector(doc: Document, parentId: NodeId, start: EndSpec, end: EndSpec, props: LayerPatch & { connector: Connector }): { doc: Document; id: NodeId } {
  const added = addLayer(doc, 'VECTOR', parentId, props);
  return { doc: placeConnector(added.doc, added.id, start, end), id: added.id };
}

/** Moves the ends of a connector. */
export function placeConnector(doc: Document, id: NodeId, start: EndSpec, end: EndSpec): Document {
  const node = doc.nodes[id];
  return isConnector(node) ? setNodes(doc, { [id]: drawn(doc, node, start, end, new Obstacles(doc)) }) : doc;
}

/** The two ends of a connector as they are now: what they are fastened to, or where they are. */
export function connectorEnds(doc: Document, id: NodeId): [EndSpec, EndSpec] | null {
  const node = doc.nodes[id];
  const points = connectorPoints(doc, id);
  if (!isConnector(node) || !points) return null;
  return [node.connector.start ?? points[0], node.connector.end ?? points[1]];
}

/**
 * After layers were copied: a copied connector joins the copies of the layers
 * it joined, and is loose where a layer was not copied with it. What was
 * written on a connector is on its copy, or an ordinary text without one.
 * `copies` maps each layer to its copy.
 */
export function relinkConnectors(doc: Document, copies: ReadonlyMap<NodeId, NodeId>): Document {
  let next = doc;
  for (const id of copies.values()) {
    const node = next.nodes[id];
    if (isConnectorLabel(node)) {
      const of = copies.get(node.board.of);
      const { board, ...plain } = node;
      next = setNodes(next, { [id]: of ? { ...node, board: { ...board, of } } : plain });
      continue;
    }
    if (!isConnector(node)) continue;
    const linked = (end: ConnectorEnd | null): ConnectorEnd | null => {
      const nodeId = end ? copies.get(end.nodeId) : undefined;
      return end && nodeId ? { ...end, nodeId } : null;
    };
    next = patchNode(next, id, { connector: { ...node.connector, start: linked(node.connector.start), end: linked(node.connector.end) } });
  }
  return next;
}

/**
 * The layer a connector's end would be fastened to at a point: the outermost
 * one there, looking through sections, past other connectors, what is
 * written on them and stamps, and past whatever holds the connector itself.
 */
export function connectableAt(doc: Document, pageId: NodeId, point: Point, tolerance: number, connectorId: NodeId | null): NodeId | null {
  const around = new Set(connectorId ? [connectorId, ...getAncestorIds(doc, connectorId)] : []);
  for (const id of layersAtPoint(doc, pageId, point, tolerance)) {
    const node = doc.nodes[id];
    if (isConnector(node) || [id, ...getAncestorIds(doc, id)].some((each) => isMark(doc.nodes[each])) || (isFrame(node) && node.kind === 'SECTION') || around.has(id)) continue;
    return id;
  }
  return null;
}
