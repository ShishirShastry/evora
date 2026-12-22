import { createLayer } from '../document/factory';
import { setNodes } from '../document/mutate';
import type { DesignNode, Document, NodeId, Paint, VectorNetwork, VectorNode } from '../document/schema';
import { freshKeys } from '../order';
import { hasVisiblePaint } from '../scene/shapes';
import { fitVectorNode } from '../vector/fit';
import { regionPainting, type Region } from '../vector/regions';

/** The outlines of some regions as a network of their own. */
function outlineOf(regions: readonly Region[]): VectorNetwork {
  const out: VectorNetwork = { vertices: [], segments: [] };
  for (const { network, loops } of regions) {
    const places = new Map<number, number>();
    const place = (vertex: number): number => {
      const known = places.get(vertex);
      if (known !== undefined) return known;
      const { x, y } = network.vertices[vertex] as { x: number; y: number };
      places.set(vertex, out.vertices.length);
      return out.vertices.push({ x, y }) - 1;
    };
    for (const step of loops.flat()) {
      const segment = network.segments[step.segment];
      if (segment) out.segments.push({ ...segment, start: place(segment.start), end: place(segment.end) });
    }
  }
  return out;
}

/**
 * A copy of the document for formats in which a shape has one fill: every
 * vector with areas in colours of their own becomes a group of the same name
 * and look, holding a shape for each of them and the stroke on top. A vector
 * a boolean group combines stays, since only its outline counts there.
 */
export function splitRegionFills(doc: Document): Document {
  const changes: Record<NodeId, DesignNode> = {};
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (node?.type !== 'VECTOR' || doc.nodes[node.parentId]?.type === 'BOOLEAN_OPERATION') continue;
    const painting = regionPainting(node);
    if (!painting) continue;
    const parts: { name: string; network: VectorNetwork; fills: Paint[]; strokes: Paint[] }[] = [];
    if (painting.plain.length > 0 && hasVisiblePaint(node.fills)) parts.push({ name: 'Area', network: outlineOf(painting.plain), fills: node.fills, strokes: [] });
    for (const { region, fills } of painting.own) if (hasVisiblePaint(fills)) parts.push({ name: 'Area', network: outlineOf([region]), fills, strokes: [] });
    if (hasVisiblePaint(node.strokes)) parts.push({ name: 'Stroke', network: node.network, fills: [], strokes: node.strokes });
    if (parts.length === 0) continue;
    const { constraints, x, y, width, height, rotation, name, visible, locked, opacity, blendMode, effects, isMask } = node;
    changes[id] = { ...createLayer('GROUP', node.parentId, node.order, { constraints, x, y, width, height, rotation, name, visible, locked, opacity, blendMode, effects, isMask }), id, sourceId: node.sourceId } as DesignNode;
    const keys = freshKeys(parts.length);
    parts.forEach((part, i) => {
      const { regionFills: _fills, pathEffects, cornerRadius, ...rest } = node as VectorNode;
      const stroke = part.fills.length === 0;
      const child: VectorNode = {
        ...rest,
        ...(stroke && pathEffects ? { pathEffects } : {}),
        ...(stroke && cornerRadius !== undefined ? { cornerRadius } : {}),
        id: `${id}:area-${i}`,
        parentId: id,
        order: keys[i] as string,
        sourceId: null,
        name: part.name,
        x: 0,
        y: 0,
        rotation: 0,
        visible: true,
        opacity: 1,
        blendMode: 'NORMAL',
        effects: [],
        isMask: false,
        network: part.network,
        // The outlines of areas and of their holes are filled so that the holes stay holes.
        windingRule: stroke ? node.windingRule : 'EVENODD',
        fills: part.fills,
        strokes: part.strokes,
      };
      changes[child.id] = fitVectorNode(child);
    });
  }
  return Object.keys(changes).length > 0 ? setNodes(doc, changes) : doc;
}
