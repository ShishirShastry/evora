import type { Document, NodeId, VectorNetwork } from '../document/schema';
import type { Point, Rect } from '../math/geometry';
import { applyToPoint, applyToVector, invert, multiply, rotation, translation, type Matrix } from '../math/matrix';
import { getWorldMatrix } from '../scene/tree';
import { setNetwork } from './vector';

/**
 * Point editing across several vector layers at once (Figma's multi-edit):
 * which layers' points are shown, and which of each are selected. The
 * operations here change every layer in one document, so the caller makes one
 * undo step of them.
 */
export interface PointPart {
  id: NodeId;
  /** Indices into the layer's network. */
  vertices: number[];
}


/** Moves the vertices, and turns the handles of the segments at them, by a matrix in the network's own coordinates. */
export function transformVertices(network: VectorNetwork, indices: readonly number[], m: Matrix): VectorNetwork {
  if (indices.length === 0) return network;
  const moving = new Set(indices);
  return {
    vertices: network.vertices.map((v, i) => (moving.has(i) ? { ...v, ...applyToPoint(m, v) } : v)),
    segments: network.segments.map((s) => {
      const a = moving.has(s.start);
      const b = moving.has(s.end);
      if (!a && !b) return s;
      return {
        ...s,
        tangentStart: a ? applyToVector(m, s.tangentStart) : s.tangentStart,
        tangentEnd: b ? applyToVector(m, s.tangentEnd) : s.tangentEnd,
      };
    }),
  };
}

/** Applies a page-space transform to the selected points of every layer, as one document. */
export function transformPoints(doc: Document, parts: readonly PointPart[], page: Matrix): Document {
  let next = doc;
  for (const part of parts) {
    const node = doc.nodes[part.id];
    if (!node || node.type !== 'VECTOR' || part.vertices.length === 0) continue;
    const world = getWorldMatrix(doc, part.id);
    const local = multiply(invert(world), multiply(page, world));
    next = setNetwork(next, part.id, transformVertices(node.network, part.vertices, local));
  }
  return next;
}

/** Moves the selected points of every layer by a page-space offset. */
export function movePoints(doc: Document, parts: readonly PointPart[], dx: number, dy: number): Document {
  if (dx === 0 && dy === 0) return doc;
  return transformPoints(doc, parts, translation(dx, dy));
}

/** The selected points, in page space. */
export function selectedPagePoints(doc: Document, parts: readonly PointPart[]): Point[] {
  const out: Point[] = [];
  for (const part of parts) {
    const node = doc.nodes[part.id];
    if (!node || node.type !== 'VECTOR') continue;
    const world = getWorldMatrix(doc, part.id);
    for (const index of part.vertices) {
      const v = node.network.vertices[index];
      if (v) out.push(applyToPoint(world, v));
    }
  }
  return out;
}

/** The page-space box round the selected points, or null with fewer than two. */
export function pointsBounds(doc: Document, parts: readonly PointPart[]): Rect | null {
  const points = selectedPagePoints(doc, parts);
  if (points.length < 2) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** A scale about a fixed page point. */
export function scaleAbout(origin: Point, sx: number, sy: number): Matrix {
  return multiply(translation(origin.x, origin.y), multiply([sx, 0, 0, sy, 0, 0], translation(-origin.x, -origin.y)));
}

/** A rotation (degrees, clockwise on screen) about a fixed page point. */
export function rotateAbout(origin: Point, degrees: number): Matrix {
  return multiply(translation(origin.x, origin.y), multiply(rotation(degrees), translation(-origin.x, -origin.y)));
}

/**
 * The point nearest `target` within `tolerance` among the points of the given
 * vector layers, leaving out the selected ones (they move with the drag).
 */
export function nearestPoint(
  doc: Document,
  ids: readonly NodeId[],
  exclude: readonly PointPart[],
  target: Point,
  tolerance: number,
): Point | null {
  const skip = new Map(exclude.map((p) => [p.id, new Set(p.vertices)]));
  let best: Point | null = null;
  let bestDistance = tolerance;
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!node || node.type !== 'VECTOR') continue;
    const world = getWorldMatrix(doc, id);
    const skipped = skip.get(id);
    node.network.vertices.forEach((v, i) => {
      if (skipped?.has(i)) return;
      const p = applyToPoint(world, v);
      const d = Math.hypot(p.x - target.x, p.y - target.y);
      if (d <= bestDistance) {
        bestDistance = d;
        best = p;
      }
    });
  }
  return best;
}
