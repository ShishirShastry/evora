import type { LayerNode, VectorNetwork } from '../document/schema';
import { effectiveRadii, hasArc, polygonPoints, starPoints } from '../scene/shapes';
import { KAPPA } from './bezier';
import { boxPoints, cornerSmoothingOf, hasSmoothing, roundedPolygonNetwork, shapeCornerRadius } from './corners';
import { displayNetworkOf } from './pathEffects';
import { mapNetwork, NetworkBuilder } from './network';

/** Layer types whose outline can be turned into a vector network. */
export function hasOutline(node: LayerNode): boolean {
  return (
    node.type === 'RECTANGLE' ||
    node.type === 'ELLIPSE' ||
    node.type === 'LINE' ||
    node.type === 'POLYGON' ||
    node.type === 'STAR' ||
    node.type === 'VECTOR' ||
    node.type === 'BOOLEAN_OPERATION'
  );
}

/**
 * Adds an arc of an ellipse to a path, from one angle to another (degrees,
 * clockwise on screen from three o'clock; backwards if `to` is less than
 * `from`), as curves of at most a quarter turn each. The arc is joined to
 * what is already in the path by a straight line, or starts a new path.
 */
function addArc(path: NetworkBuilder, cx: number, cy: number, rx: number, ry: number, from: number, to: number, start: 'move' | 'line'): void {
  const a0 = (from * Math.PI) / 180;
  const a1 = (to * Math.PI) / 180;
  const count = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2) - 1e-9));
  const step = (a1 - a0) / count;
  const k = (4 / 3) * Math.tan(step / 4);
  const point = (a: number): [number, number] => [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  const first = point(a0);
  if (start === 'move') path.moveTo(first[0], first[1]);
  else path.lineTo(first[0], first[1]);
  for (let i = 0; i < count; i++) {
    const a = a0 + step * i;
    const b = a + step;
    const [ax, ay] = point(a);
    const [bx, by] = point(b);
    path.curveTo(ax - k * rx * Math.sin(a), ay + k * ry * Math.cos(a), bx + k * rx * Math.sin(b), by - k * ry * Math.cos(b), bx, by);
  }
}

const outlineCache = new WeakMap<LayerNode, VectorNetwork | null>();

/** `shapeNetwork`, remembered for each layer object. */
export function outlineNetwork(node: LayerNode): VectorNetwork | null {
  let network = outlineCache.get(node);
  if (network === undefined) {
    network = shapeNetwork(node);
    outlineCache.set(node, network);
  }
  return network;
}

/**
 * The outline of a shape layer as a vector network in the layer's own space,
 * or null for layers that have no outline of their own (frames, groups) or
 * whose outline is not available (text). All outlines run clockwise on screen.
 */
export function shapeNetwork(node: LayerNode): VectorNetwork | null {
  const { width: w, height: h } = node;
  const k = KAPPA;
  switch (node.type) {
    case 'VECTOR':
    case 'BOOLEAN_OPERATION':
      return displayNetworkOf(node);
    case 'RECTANGLE': {
      const [tl, tr, br, bl] = effectiveRadii(w, h, node.cornerRadius, node.cornerRadii);
      if (hasSmoothing(cornerSmoothingOf(node)) && tl + tr + br + bl > 0) return roundedPolygonNetwork(boxPoints(w, h), [tl, tr, br, bl], cornerSmoothingOf(node));
      const path = new NetworkBuilder().moveTo(tl, 0).lineTo(w - tr, 0);
      if (tr > 0) path.curveTo(w - tr + k * tr, 0, w, tr - k * tr, w, tr);
      path.lineTo(w, h - br);
      if (br > 0) path.curveTo(w, h - br + k * br, w - br + k * br, h, w - br, h);
      path.lineTo(bl, h);
      if (bl > 0) path.curveTo(bl - k * bl, h, 0, h - bl + k * bl, 0, h - bl);
      path.lineTo(0, tl);
      if (tl > 0) path.curveTo(0, tl - k * tl, tl - k * tl, 0, tl, 0);
      return path.close().build();
    }
    case 'ELLIPSE': {
      const rx = w / 2;
      const ry = h / 2;
      if (hasArc(node)) {
        const path = new NetworkBuilder();
        const end = node.arcStart + node.arcSweep;
        if (node.arcSweep >= 360) {
          // A ring: the hole runs the other way round, so it is a hole under either fill rule.
          addArc(path, rx, ry, rx, ry, 0, 360, 'move');
          path.close();
          addArc(path, rx, ry, rx * node.arcRatio, ry * node.arcRatio, 360, 0, 'move');
        } else {
          addArc(path, rx, ry, rx, ry, node.arcStart, end, 'move');
          // Back along the inner edge, or for a slice straight to the centre.
          if (node.arcRatio > 0) addArc(path, rx, ry, rx * node.arcRatio, ry * node.arcRatio, end, node.arcStart, 'line');
          else path.lineTo(rx, ry);
        }
        return path.close().build();
      }
      return new NetworkBuilder()
        .moveTo(rx, 0)
        .curveTo(rx + k * rx, 0, w, ry - k * ry, w, ry)
        .curveTo(w, ry + k * ry, rx + k * rx, h, rx, h)
        .curveTo(rx - k * rx, h, 0, ry + k * ry, 0, ry)
        .curveTo(0, ry - k * ry, rx - k * rx, 0, rx, 0)
        .close()
        .build();
    }
    case 'LINE':
      return new NetworkBuilder()
        .moveTo(0, h / 2)
        .lineTo(w, h / 2)
        .build();
    case 'POLYGON':
    case 'STAR': {
      const points = node.type === 'POLYGON' ? polygonPoints(w, h, node.pointCount) : starPoints(w, h, node.pointCount, node.innerRadius);
      const radius = shapeCornerRadius(node);
      if (radius > 0) return roundedPolygonNetwork(points, points.map(() => radius), cornerSmoothingOf(node));
      const path = new NetworkBuilder();
      points.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
      return path.close().build();
    }
    default:
      return null;
  }
}

/** A network mirrored within a `width × height` box: left to right for 'horizontal', top to bottom for 'vertical'. */
export function mirrorNetwork(network: VectorNetwork, width: number, height: number, axis: 'horizontal' | 'vertical'): VectorNetwork {
  return mapNetwork(network, (p) => (axis === 'horizontal' ? { x: width - p.x, y: p.y } : { x: p.x, y: height - p.y }));
}

/** Joins several networks into one. Their points keep their coordinates. */
export function combineNetworks(networks: readonly VectorNetwork[]): VectorNetwork {
  const vertices: VectorNetwork['vertices'] = [];
  const segments: VectorNetwork['segments'] = [];
  for (const network of networks) {
    const offset = vertices.length;
    for (const vertex of network.vertices) vertices.push(vertex);
    for (const segment of network.segments) segments.push({ ...segment, start: segment.start + offset, end: segment.end + offset });
  }
  return { vertices, segments };
}
