import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  acceptsSlotContent,
  addLayer,
  applyToPoint,
  blurEffect,
  childrenNear,
  clickReach,
  containerAt,
  convexPolygonsIntersect,
  createDocument,
  createLayer,
  deepNodesInRect,
  deleteNodes,
  dropShadow,
  getChildIds,
  getPages,
  getWorldBounds,
  getWorldCorners,
  getWorldMatrix,
  hitsShape,
  hitTestDeepest,
  inFrame,
  invert,
  isFrame,
  isLayer,
  layersAtPoint,
  nodesInRect,
  paintOrderChildIds,
  patchNode,
  patchNodes,
  rectContainsRect,
  rectsIntersect,
  rectToPolygon,
  reparentNodes,
  setNodes,
  solidPaint,
  spatialIndex,
  type DesignNode,
  type Document,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type Point,
  type Rect,
} from './core';
import { freshKeys } from './core/order';
import { hitsTextOnPath } from './core/text/textOnPath';
import { renderScene, type RenderOptions } from './engine/render/scene';

/*
 * What the spatial index must not change: the walks as they were before it,
 * looking at every child. They are frozen here; do not bring them up to date
 * with the source unless what a click finds is meant to change.
 */

function inBox(p: Point, width: number, height: number, grow: number): boolean {
  return p.x >= -grow && p.y >= -grow && p.x <= width + grow && p.y <= height + grow;
}

function maskFor(doc: Document, siblings: readonly NodeId[], index: number): LayerNode | null {
  for (let i = index - 1; i >= 0; i--) {
    const node = doc.nodes[siblings[i] as NodeId];
    if (isLayer(node) && node.isMask) return node.visible ? node : null;
  }
  return null;
}

function maskCovers(doc: Document, mask: LayerNode, point: Point): boolean {
  const local = applyToPoint(invert(getWorldMatrix(doc, mask.id)), point);
  if (mask.type === 'FRAME') return inFrame(mask, local);
  if (mask.type === 'GROUP' || mask.type === 'TEXT') return inBox(local, mask.width, mask.height, 0);
  return hitsShape(mask, local, 0);
}

function oldHitTestDeepest(doc: Document, pageId: NodeId, point: Point, tolerance = 0, masks = false): NodeId | null {
  const search = (parentId: NodeId): NodeId | null => {
    const children = paintOrderChildIds(doc, parentId);
    for (let i = children.length - 1; i >= 0; i--) {
      const id = children[i] as NodeId;
      const node = doc.nodes[id];
      if (!isLayer(node) || !node.visible || node.locked) continue;
      if (node.isMask) {
        if (masks && hitsShape(node, applyToPoint(invert(getWorldMatrix(doc, id)), point), Math.max(tolerance, 3))) return id;
        continue;
      }
      const mask = maskFor(doc, children, i);
      if (mask && !maskCovers(doc, mask, point)) continue;
      const local = applyToPoint(invert(getWorldMatrix(doc, id)), point);
      if (node.type === 'FRAME') {
        const inside = inFrame(node, local);
        if (node.clipsContent && !inside) continue;
        const child = search(id);
        if (child) return child;
        if (inside) return id;
        continue;
      }
      if (node.type === 'GROUP') {
        const child = search(id);
        if (child) return child;
        continue;
      }
      if (node.type === 'BOOLEAN_OPERATION') {
        if (!hitsShape(node, local, tolerance)) continue;
        return search(id) ?? id;
      }
      const onPath = node.type === 'TEXT' ? hitsTextOnPath(doc, node, local, tolerance) : null;
      if (onPath ?? hitsShape(node, local, tolerance)) return id;
    }
    return null;
  };
  return search(pageId);
}

function boxIntersectsRect(doc: Document, id: NodeId, rect: Rect): boolean {
  return convexPolygonsIntersect(getWorldCorners(doc, id), rectToPolygon(rect));
}

function selectable(node: DesignNode | undefined): node is LayerNode {
  return isLayer(node) && node.visible && !node.locked;
}

function oldNodesInRect(doc: Document, pageId: NodeId, rect: Rect): NodeId[] {
  const out: NodeId[] = [];
  for (const id of getChildIds(doc, pageId)) {
    if (!selectable(doc.nodes[id])) continue;
    const children = getChildIds(doc, id);
    const frame = doc.nodes[id];
    if (isFrame(frame) && !frame.widget && children.length > 0) {
      if (rectContainsRect(rect, getWorldBounds(doc, id))) out.push(id);
      else for (const childId of children) if (selectable(doc.nodes[childId]) && boxIntersectsRect(doc, childId, rect)) out.push(childId);
    } else if (boxIntersectsRect(doc, id, rect)) out.push(id);
  }
  return out;
}

function oldDeepNodesInRect(doc: Document, pageId: NodeId, rect: Rect): NodeId[] {
  const out: NodeId[] = [];
  const visit = (parentId: NodeId): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!selectable(node)) continue;
      const bounds = getWorldBounds(doc, id);
      if (!rectsIntersect(bounds, rect)) continue;
      const kids = getChildIds(doc, id);
      const instance = isFrame(node) && node.kind === 'INSTANCE';
      if (kids.length > 0 && !instance && (node.type === 'FRAME' || node.type === 'GROUP' || node.type === 'BOOLEAN_OPERATION')) {
        const before = out.length;
        visit(id);
        if (out.length === before && node.type === 'FRAME' && rectContainsRect(rect, bounds)) out.push(id);
      } else out.push(id);
    }
  };
  visit(pageId);
  return out;
}

function oldLayersAtPoint(doc: Document, pageId: NodeId, point: Point, tolerance = 0): NodeId[] {
  const out: NodeId[] = [];
  const visit = (parentId: NodeId): void => {
    const children = getChildIds(doc, parentId);
    for (let i = children.length - 1; i >= 0; i--) {
      const id = children[i] as NodeId;
      const node = doc.nodes[id];
      if (!selectable(node)) continue;
      const local = applyToPoint(invert(getWorldMatrix(doc, id)), point);
      if (node.type === 'FRAME') {
        const inside = inFrame(node, local);
        if (node.clipsContent && !inside) continue;
        const before = out.length;
        visit(id);
        if (inside || out.length > before) out.splice(before, 0, id);
        continue;
      }
      if (node.type === 'GROUP' || node.type === 'BOOLEAN_OPERATION') {
        const before = out.length;
        visit(id);
        if (out.length > before) out.splice(before, 0, id);
        continue;
      }
      if (hitsShape(node, local, tolerance)) out.push(id);
    }
  };
  visit(pageId);
  return out;
}

function oldContainerAt(doc: Document, pageId: NodeId, point: Point, exclude: ReadonlySet<NodeId> = new Set()): NodeId {
  const search = (parentId: NodeId): NodeId | null => {
    const children = getChildIds(doc, parentId);
    for (let i = children.length - 1; i >= 0; i--) {
      const id = children[i] as NodeId;
      const node = doc.nodes[id];
      if (isFrame(node) && node.kind === 'INSTANCE' && node.visible && !node.locked && !exclude.has(id)) {
        const inner = search(id);
        if (inner !== null && acceptsSlotContent(doc, inner)) return inner;
        continue;
      }
      if (!isFrame(node) || node.kind === 'INSTANCE' || node.widget || !node.visible || node.locked || exclude.has(id)) continue;
      const local = applyToPoint(invert(getWorldMatrix(doc, id)), point);
      if (!inBox(local, node.width, node.height, 0)) continue;
      return search(id) ?? id;
    }
    return null;
  };
  return search(pageId) ?? pageId;
}

// --- Random documents ---

/** Numbers in [0, 1) that are the same on every run (mulberry32). */
function seeded(seed: number): Rng {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p) => next() < p,
    between: (min, max) => min + next() * (max - min),
    pick: (list) => list[Math.floor(next() * list.length)] as (typeof list)[number],
  };
}

interface Rng {
  chance: (p: number) => boolean;
  between: (min: number, max: number) => number;
  pick: <T>(list: readonly T[]) => T;
}

type Props = LayerPatch & Record<string, unknown>;

const RED = solidPaint({ r: 1, g: 0, b: 0 });
/** The part of the page the random layers are spread over. */
const FIELD = { width: 2400, height: 1800 };
const LEAVES: readonly LayerType[] = ['RECTANGLE', 'RECTANGLE', 'ELLIPSE', 'LINE', 'POLYGON', 'STAR', 'TEXT', 'VECTOR', 'SLICE'];

/** A curve whose handles, and so its line, reach outside the layer's box. */
function curve(rng: Rng, width: number, height: number): Props['network'] {
  const handle = (): Point => ({ x: rng.between(-60, 60), y: rng.between(-60, 60) });
  const vertices = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }];
  const ends = rng.chance(0.5) ? [[0, 1], [1, 2], [2, 0]] : [[0, 1], [1, 2]];
  return { vertices, segments: ends.map(([start, end]) => ({ start: start as number, end: end as number, tangentStart: handle(), tangentEnd: handle() })) };
}

/** Builds a tree of layers in one go, with ids that are the same on every run. */
class Builder {
  readonly nodes: Record<NodeId, DesignNode> = {};
  private readonly lists = new Map<NodeId, LayerNode[]>();
  private count = 0;

  constructor(private readonly rng: Rng) {}

  add(type: LayerType, parentId: NodeId, props: Props = {}): NodeId {
    const id = `${type.toLowerCase()}-${++this.count}`;
    const list = this.lists.get(parentId) ?? [];
    this.lists.set(parentId, list);
    list.push({ ...createLayer(type, parentId, '', { name: id, ...props }), id } as LayerNode);
    return id;
  }

  leaf(parentId: NodeId, width: number, height: number, props: Props = {}): NodeId {
    const { rng } = this;
    const type = rng.pick(LEAVES);
    return this.add(type, parentId, { ...randomLeaf(rng, type, width, height), ...props });
  }

  into(doc: Document): Document {
    for (const list of this.lists.values()) {
      const keys = freshKeys(list.length);
      list.forEach((node, i) => (this.nodes[node.id] = { ...node, order: keys[i] as string }));
    }
    return setNodes(doc, this.nodes);
  }
}

/** Where and how a random layer is in a container of this size, a little of it outside. */
function randomPlace(rng: Rng, width: number, height: number): Props {
  return {
    x: rng.between(-0.15, 1.05) * width,
    y: rng.between(-0.15, 1.05) * height,
    rotation: rng.chance(0.4) ? rng.between(-180, 180) : 0,
    visible: !rng.chance(0.06),
    locked: rng.chance(0.06),
  };
}

function randomLeaf(rng: Rng, type: LayerType, width: number, height: number): Props {
  const size = { width: rng.between(10, 120), height: type === 'LINE' ? 0 : rng.between(10, 120) };
  const props: Props = { ...randomPlace(rng, width, height), ...size };
  if (type !== 'SLICE' && type !== 'TEXT' && rng.chance(0.4)) {
    // A thick outline, half the time with nothing inside it.
    Object.assign(props, { strokes: [RED], strokeWeight: rng.between(1, 40) });
    if (rng.chance(0.5)) props.fills = [];
  }
  if (type === 'RECTANGLE' && rng.chance(0.3)) props.cornerRadius = 12;
  if (type === 'ELLIPSE' && rng.chance(0.3)) Object.assign(props, { arcSweep: 200, arcRatio: 0.4 });
  if (type === 'TEXT') Object.assign(props, { characters: 'Some text', textAutoResize: 'NONE' });
  if (type === 'VECTOR') {
    props.network = curve(rng, size.width, size.height);
    if (rng.chance(0.4)) props.fills = [RED];
  }
  if (rng.chance(0.15)) props.effects = [{ ...dropShadow(), offsetX: rng.between(-60, 60), blur: rng.between(0, 30) }];
  else if (rng.chance(0.08)) props.effects = [blurEffect('LAYER_BLUR', rng.between(1, 20))];
  if (rng.chance(0.1)) props.opacity = 0.5;
  return props;
}

interface Scene {
  doc: Document;
  pageId: NodeId;
  /** Paths that texts elsewhere follow. */
  paths: NodeId[];
}

/**
 * A page of more than 64 layers of every kind, among them long lists in a
 * frame, an open frame, a group, a turned frame and one stacked the other way
 * round. `masks` leaves out the masks: the renderer looks at every child of a
 * container that has one.
 */
function randomScene(seed: number, { masks = true, repeats = false } = {}): Scene {
  const rng = seeded(seed);
  const doc = createDocument('Spatial');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const made = new Builder(rng);
  const paths: NodeId[] = [];

  /** A visible mask over the next few layers, ended by a hidden one, which masks nothing. */
  const masked = (parentId: NodeId, width: number, height: number): void => {
    const at = randomPlace(rng, width, height);
    const type = rng.pick<LayerType>(['ELLIPSE', 'RECTANGLE', 'FRAME', 'TEXT']);
    made.add(type, parentId, { ...at, width: 300, height: 260, visible: true, locked: false, isMask: true });
    for (let i = 0; i < 6; i++) made.leaf(parentId, 200, 200, { x: (at.x as number) + rng.between(-100, 300), y: (at.y as number) + rng.between(-100, 260) });
    made.add('RECTANGLE', parentId, { ...at, isMask: true, visible: false });
  };
  const fill = (parentId: NodeId, width: number, height: number, count: number, depth: number): void => {
    for (let i = 0; i < count; i++) {
      if (masks && rng.chance(0.03)) masked(parentId, width, height);
      if (depth === 0 || !rng.chance(0.25)) {
        made.leaf(parentId, width, height);
        continue;
      }
      const at = { ...randomPlace(rng, width, height), width: rng.between(80, 300), height: rng.between(80, 300) };
      const kind = rng.pick(['clip', 'open', 'group', 'boolean', 'instance', 'path']);
      if (kind === 'clip' || kind === 'open') {
        const id = made.add('FRAME', parentId, { ...at, clipsContent: kind === 'clip', cornerRadius: rng.chance(0.3) ? 30 : 0, fills: rng.chance(0.5) ? [] : [RED] });
        fill(id, at.width * 1.4, at.height * 1.4, 4, depth - 1);
      } else if (kind === 'group') {
        fill(made.add('GROUP', parentId, at), at.width, at.height, 4, depth - 1);
      } else if (kind === 'boolean') {
        const id = made.add('BOOLEAN_OPERATION', parentId, { ...at, network: curve(rng, at.width, at.height), strokes: [RED], strokeWeight: 6 });
        for (let k = 0; k < 2; k++) made.add('RECTANGLE', id, { x: k * 40, y: k * 40, width: 60, height: 60 });
      } else if (kind === 'instance') {
        // Its slot is beside it, and still takes what is dropped there.
        const id = made.add('FRAME', parentId, { ...at, kind: 'INSTANCE' });
        fill(id, at.width, at.height, 2, 0);
        made.add('FRAME', id, { x: at.width + 30, y: 10, width: 90, height: 90, propRefs: { slot: 'content' } });
      } else {
        // The path is on the page, somewhere else altogether.
        const size = { width: 200, height: 120 };
        const path = made.add('VECTOR', pageId, { ...randomPlace(rng, FIELD.width, FIELD.height), ...size, network: curve(rng, size.width, size.height) });
        paths.push(path);
        made.add('TEXT', parentId, { ...at, height: 20, characters: 'Along a path that is elsewhere', textPath: { pathId: path } });
      }
    }
  };

  fill(pageId, FIELD.width, FIELD.height, 90, 2);
  const long = (type: LayerType, props: Props, count = 80): NodeId => {
    const id = made.add(type, pageId, { width: 900, height: 700, ...props });
    fill(id, 900, 700, count, 1);
    return id;
  };
  long('FRAME', { x: 100, y: 100 });
  long('FRAME', { x: 1200, y: 80, clipsContent: false, fills: [] });
  long('GROUP', { x: 150, y: 950 });
  long('FRAME', { x: 1300, y: 900, rotation: 25 });
  const turned = made.add('FRAME', pageId, { x: 700, y: 600, width: 500, height: 400, layoutMode: 'HORIZONTAL', itemReverseZIndex: true });
  for (let i = 0; i < 70; i++) made.leaf(turned, 500, 400, { layoutPositioning: rng.chance(0.2) ? 'ABSOLUTE' : 'AUTO' });
  fill(pageId, FIELD.width, FIELD.height, 20, 1);

  let done = made.into(doc);
  if (repeats) {
    const layers = Object.values(done.nodes).filter((node) => isLayer(node) && node.visible && !node.isMask);
    for (let i = 0; i < 12; i++) {
      const repeat = rng.chance(0.5) ? { kind: 'LINEAR' as const, count: 4, dx: 130, dy: 40, angle: 15 } : { kind: 'RADIAL' as const, count: 5, cy: -200 };
      done = patchNode(done, rng.pick(layers).id, { repeat });
    }
  }
  return { doc: done, pageId, paths };
}

// --- Comparing ---

/** Points all over the page and, as most mistakes are at edges, about the corners of layers. */
function randomPoint(rng: Rng, doc: Document, ids: readonly NodeId[]): Point {
  if (rng.chance(0.4)) return { x: rng.between(-0.1, 1.1) * FIELD.width, y: rng.between(-0.1, 1.1) * FIELD.height };
  const corners = getWorldCorners(doc, rng.pick(ids));
  const corner = rng.pick(corners);
  if (rng.chance(0.4)) {
    // Straight out from the corner, where a click with some tolerance, or on a thick outline, reaches furthest.
    const [cx, cy] = [(corners[0].x + corners[2].x) / 2, (corners[0].y + corners[2].y) / 2];
    const angle = Math.atan2(corner.y - cy, corner.x - cx);
    const out = rng.between(0, 60);
    return { x: corner.x + Math.cos(angle) * out, y: corner.y + Math.sin(angle) * out };
  }
  const off = rng.pick([1, 6, 25]);
  return { x: corner.x + rng.between(-off, off), y: corner.y + rng.between(-off, off) };
}

/** Everything asked at some random places whose answer is not the old one. */
function differences(doc: Document, pageId: NodeId, rng: Rng, places: number): string[] {
  const out: string[] = [];
  const same = (question: string, found: unknown, expected: unknown): void => {
    const [a, b] = [JSON.stringify(found), JSON.stringify(expected)];
    if (a !== b) out.push(`${question}: ${a}, not ${b}`);
  };
  const ids = Object.keys(doc.nodes).filter((id) => isLayer(doc.nodes[id]));
  const frames = ids.filter((id) => isFrame(doc.nodes[id]));
  for (let i = 0; i < places; i++) {
    const p = randomPoint(rng, doc, ids);
    const at = `${p.x}, ${p.y}`;
    const tolerance = rng.pick([0, 0, 2, 4, 10, 40]);
    for (const masks of [false, true]) {
      same(`hitTestDeepest(${at}, ${tolerance}, ${masks})`, hitTestDeepest(doc, pageId, p, tolerance, masks), oldHitTestDeepest(doc, pageId, p, tolerance, masks));
    }
    same(`layersAtPoint(${at}, ${tolerance})`, layersAtPoint(doc, pageId, p, tolerance), oldLayersAtPoint(doc, pageId, p, tolerance));
    same(`containerAt(${at})`, containerAt(doc, pageId, p), oldContainerAt(doc, pageId, p));
    const exclude = new Set([rng.pick(frames), oldContainerAt(doc, pageId, p)]);
    same(`containerAt(${at}) without ${[...exclude].join()}`, containerAt(doc, pageId, p, exclude), oldContainerAt(doc, pageId, p, exclude));
    // Either side may be 0, or both: a marquee just begun, or dragged straight down or across.
    const size = rng.pick([1, 20, 200, 1200]);
    const rect = { x: p.x, y: p.y, width: rng.chance(0.1) ? 0 : rng.between(0, size), height: rng.chance(0.1) ? 0 : rng.between(0, size) };
    same(`nodesInRect(${JSON.stringify(rect)})`, nodesInRect(doc, pageId, rect), oldNodesInRect(doc, pageId, rect));
    same(`deepNodesInRect(${JSON.stringify(rect)})`, deepNodesInRect(doc, pageId, rect), oldDeepNodesInRect(doc, pageId, rect));
  }
  return out;
}

const EDITS = ['move', 'move', 'restyle', 'mask', 'path', 'container', 'turn', 'deep', 'many', 'few', 'add', 'delete', 'reparent'] as const;

function randomEdit(scene: Scene, doc: Document, rng: Rng, edit: (typeof EDITS)[number]): Document {
  const { pageId } = scene;
  const layers = Object.values(doc.nodes).filter(isLayer);
  const containers = layers.filter((node) => node.type === 'FRAME' || node.type === 'GROUP');
  const long = containers.filter((node) => getChildIds(doc, node.id).length >= 64);
  const by = (node: LayerNode, most: number): LayerPatch => ({ x: node.x + rng.between(-most, most), y: node.y + rng.between(-most, most) });
  const move = (nodes: readonly LayerNode[], most: number): Document => patchNodes(doc, Object.fromEntries(nodes.map((node) => [node.id, by(node, most)])));
  const layer = rng.pick(layers);
  switch (edit) {
    case 'move':
      return patchNode(doc, layer.id, by(layer, 800));
    case 'restyle':
      return patchNode(doc, layer.id, { visible: !layer.visible, strokes: [RED], strokeWeight: rng.between(0, 60), width: layer.width * 2 });
    case 'mask':
      return patchNode(doc, layer.id, { isMask: !layer.isMask });
    case 'path': {
      const path = doc.nodes[rng.pick(scene.paths)];
      return isLayer(path) ? patchNode(doc, path.id, by(path, 1000)) : doc;
    }
    case 'container':
      return move([rng.pick(long)], 500);
    case 'turn': {
      const container = rng.pick(long);
      return patchNode(doc, container.id, { rotation: container.rotation === 0 ? 30 : 0 });
    }
    case 'deep': {
      const deep = layers.filter((node) => isLayer(doc.nodes[node.parentId]) && node.parentId !== pageId && isLayer(doc.nodes[(doc.nodes[node.parentId] as LayerNode).parentId]));
      return move([rng.pick(deep)], 900);
    }
    case 'many':
      return move(layers.filter(() => rng.chance(0.4)), 300);
    case 'few':
      return move(layers.filter(() => rng.chance(0.02)), 300);
    case 'add':
      return addLayer(doc, 'RECTANGLE', rng.pick([pageId, rng.pick(long).id]), { ...randomLeaf(rng, 'RECTANGLE', 900, 700) }).doc;
    case 'delete':
      return deleteNodes(doc, layers.filter((node) => getChildIds(doc, node.id).length === 0 && rng.chance(0.01)).map((node) => node.id));
    case 'reparent':
      return reparentNodes(doc, [layer.id], rng.pick([pageId, rng.pick(containers).id]));
  }
}

// Every question goes to the index, the first one too.
beforeEach(() => {
  spatialIndex.eager = true;
});

afterEach(() => {
  spatialIndex.minChildren = 64;
  spatialIndex.eager = false;
});

describe('spatial index', () => {
  it('is in use in the documents of these tests, and leaves most layers out', () => {
    const { doc, pageId } = randomScene(1);
    const long = [pageId, ...getChildIds(doc, pageId)].filter((id) => getChildIds(doc, id).length >= 64);
    expect(long).toHaveLength(6);
    // The first question is answered by walking the list.
    spatialIndex.eager = false;
    expect(childrenNear(doc, pageId, { x: 600, y: 600, width: 1, height: 1 }, clickReach)).toBeNull();
    const near = childrenNear(doc, pageId, { x: 600, y: 600, width: 1, height: 1 }, clickReach);
    expect(near).not.toBeNull();
    expect((near as readonly number[]).length).toBeLessThan(getChildIds(doc, pageId).length / 2);
  });

  it.each([1, 2, 3, 4])('finds what a walk over every layer finds (document %i)', (seed) => {
    const { doc, pageId } = randomScene(seed);
    expect(differences(doc, pageId, seeded(seed + 100), 200)).toEqual([]);
  });

  it.each([5, 6, 7])('still does after edits, and back in an older document (document %i)', (seed) => {
    const scene = randomScene(seed);
    const rng = seeded(seed + 100);
    const history = [scene.doc];
    let doc = scene.doc;
    for (let round = 0; round < 4; round++) {
      for (const edit of EDITS) {
        doc = randomEdit(scene, doc, rng, edit);
        history.push(doc);
        // Asked after each edit, so that the indexes are there to be handed on to the next.
        expect(differences(doc, scene.pageId, rng, 6), `round ${round}, after "${edit}"`).toEqual([]);
      }
    }
    for (const older of [40, 21, 3, 0]) {
      doc = history[older] as Document;
      expect(differences(doc, scene.pageId, rng, 10), `back at ${older}`).toEqual([]);
      // Another way on from there.
      doc = randomEdit(scene, doc, rng, 'few');
      expect(differences(doc, scene.pageId, rng, 10), `on from ${older}`).toEqual([]);
    }
  });
});

// --- Painting ---

/** Canvas contexts that write down every call and every setting, on the page's own canvas and the scratch ones. */
function recorder(): { ctx: CanvasRenderingContext2D; createCanvas: (width: number, height: number) => HTMLCanvasElement; calls: string[] } {
  const calls: string[] = [];
  let count = 0;
  const make = (name: string): CanvasRenderingContext2D =>
    new Proxy({ globalAlpha: 1, globalCompositeOperation: 'source-over', filter: 'none' } as Record<string, unknown>, {
      get(obj, prop: string) {
        if (prop === 'canvas') return { name };
        if (prop in obj) return obj[prop];
        return (...args: unknown[]) => void calls.push(`${name}.${prop}(${JSON.stringify(args)})`);
      },
      set(obj, prop: string, value) {
        obj[prop] = value;
        calls.push(`${name}.${prop} = ${JSON.stringify(value)}`);
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
  return {
    ctx: make('page'),
    calls,
    createCanvas: (width, height) => {
      const name = `scratch${++count}`;
      const ctx = make(name);
      return { name, width, height, getContext: () => ctx } as unknown as HTMLCanvasElement;
    },
  };
}

function painted(doc: Document, pageId: NodeId, options: Partial<RenderOptions>): { calls: string[]; drawn: number } {
  const { ctx, createCanvas, calls } = recorder();
  // `culled` is not compared: with the index, hidden layers out of view count as left out, where the walk passes over them uncounted.
  const { drawn } = renderScene(ctx, doc, pageId, { size: { width: 500, height: 400 }, dpr: 1, viewport: { x: 0, y: 0, zoom: 1 }, createCanvas, ...options });
  return { calls, drawn };
}

/** Paints with the index and without, and says at which call they part. */
function paintingDiffers(doc: Document, pageId: NodeId, options: Partial<RenderOptions>): string | null {
  const on = painted(doc, pageId, options);
  spatialIndex.minChildren = Infinity;
  // A copy of the list of nodes has none of the caches of the document.
  const off = painted({ ...doc, nodes: { ...doc.nodes } }, pageId, options);
  spatialIndex.minChildren = 64;
  const at = off.calls.findIndex((call, i) => call !== on.calls[i]);
  if (at >= 0) return `call ${at}: ${on.calls[at]}, not ${off.calls[at]}`;
  if (on.calls.length !== off.calls.length) return `${on.calls.length} calls, not ${off.calls.length}`;
  return on.drawn === off.drawn ? null : `${on.drawn} drawn, not ${off.drawn}`;
}

function paintingDifferences(doc: Document, pageId: NodeId, rng: Rng, views: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < views; i++) {
    const viewport = { x: rng.between(-600, FIELD.width + 200), y: rng.between(-500, FIELD.height + 200), zoom: rng.pick([0.5, 1, 4]) };
    for (const outline of [false, true]) {
      const differs = paintingDiffers(doc, pageId, { viewport, outline });
      if (differs) out.push(`${JSON.stringify(viewport)}, outline ${outline}: ${differs}`);
    }
  }
  return out;
}

describe('painting with the spatial index', () => {
  it.each([
    ['no masks', 11, { masks: false }],
    ['masks', 12, { masks: true }],
    ['live repeats', 13, { masks: false, repeats: true }],
    ['live repeats and masks', 14, { masks: true, repeats: true }],
  ])('makes the same canvas calls as without it (%s)', (_, seed, options) => {
    const { doc, pageId } = randomScene(seed, options);
    expect(painted(doc, pageId, {}).drawn).toBeGreaterThan(5);
    expect(paintingDifferences(doc, pageId, seeded(seed), 12)).toEqual([]);
  });

  it('still does after edits', () => {
    const scene = randomScene(15, { masks: false });
    const rng = seeded(15);
    let doc = scene.doc;
    // Without masks until the end: a mask on the page has the renderer look at every layer.
    const edits = EDITS.filter((name) => name !== 'mask');
    for (const edit of [...edits, ...edits, 'mask', 'move'] as const) {
      doc = randomEdit(scene, doc, rng, edit);
      expect(paintingDifferences(doc, scene.pageId, rng, 2), `after "${edit}"`).toEqual([]);
    }
    expect(paintingDifferences(scene.doc, scene.pageId, rng, 4), 'back at the start').toEqual([]);
  });
});

// --- Cases by name ---

/** A page with a row of small squares far from everything, enough of them for an index. */
function crowded(): { doc: Document; pageId: NodeId } {
  const doc = createDocument('Crowded');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const made = new Builder(seeded(0));
  for (let i = 0; i < 100; i++) made.add('RECTANGLE', pageId, { x: 5000 + i * 20, y: 5000, width: 10, height: 10 });
  return { doc: made.into(doc), pageId };
}

describe('clicking among many layers', () => {
  it('finds a turned layer where it is, not where its box was', () => {
    const { doc, pageId } = crowded();
    // 200 by 20 about (100, 10), stood on end.
    const bar = addLayer(doc, 'RECTANGLE', pageId, { x: 0, y: 0, width: 200, height: 20, rotation: 90 });
    expect(hitTestDeepest(bar.doc, pageId, { x: 100, y: 100 })).toBe(bar.id);
    expect(hitTestDeepest(bar.doc, pageId, { x: 10, y: 10 })).toBeNull();
    const back = patchNode(bar.doc, bar.id, { rotation: 0 });
    expect(hitTestDeepest(back, pageId, { x: 100, y: 100 })).toBeNull();
    expect(hitTestDeepest(back, pageId, { x: 10, y: 10 })).toBe(bar.id);
  });

  it('finds a turned text within the tolerance past its corner', () => {
    const { doc, pageId } = crowded();
    // Its top corner is at (50, 50 - 70.7): the box grown by 10 has its own corner 14.1 above that.
    const text = addLayer(doc, 'TEXT', pageId, { x: 0, y: 0, width: 100, height: 100, rotation: 45, characters: 'Hi', textAutoResize: 'NONE' });
    const point = { x: 50, y: 50 - 50 * Math.SQRT2 - 12 };
    expect(oldHitTestDeepest(text.doc, pageId, point, 10)).toBe(text.id);
    expect(hitTestDeepest(text.doc, pageId, point, 10)).toBe(text.id);
    expect(layersAtPoint(text.doc, pageId, point, 10)).toEqual([text.id]);
  });

  it('finds the corner of a thick outline on a turned square', () => {
    const { doc, pageId } = crowded();
    // Half the outline is 20 wide, and its corner 28.3 above that of the square.
    const square = addLayer(doc, 'RECTANGLE', pageId, { x: 0, y: 0, width: 100, height: 100, rotation: 45, fills: [], strokes: [RED], strokeWeight: 40 });
    const point = { x: 50, y: 50 - 50 * Math.SQRT2 - 26 };
    expect(oldHitTestDeepest(square.doc, pageId, point)).toBe(square.id);
    expect(hitTestDeepest(square.doc, pageId, point)).toBe(square.id);
  });

  it('finds what sticks out of an open frame, and not out of one that clips', () => {
    const { doc, pageId } = crowded();
    const frame = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 100, height: 100, clipsContent: false });
    const inside = addLayer(frame.doc, 'RECTANGLE', frame.id, { x: 300, y: 0, width: 50, height: 50 });
    const point = { x: 320, y: 20 };
    expect(hitTestDeepest(inside.doc, pageId, point)).toBe(inside.id);
    const clipped = patchNode(inside.doc, frame.id, { clipsContent: true });
    expect(hitTestDeepest(clipped, pageId, point)).toBeNull();
    // A marquee selects the children of a frame it touches even where they are clipped.
    expect(nodesInRect(clipped, pageId, { x: 310, y: 10, width: 5, height: 5 })).toEqual([inside.id]);
    // Moved within the open frame, which itself does not change.
    const moved = patchNode(inside.doc, inside.id, { x: 600 });
    expect(hitTestDeepest(moved, pageId, point)).toBeNull();
    expect(hitTestDeepest(moved, pageId, { x: 620, y: 20 })).toBe(inside.id);
  });

  it('passes over hidden and locked layers to the one below', () => {
    const { doc, pageId } = crowded();
    const below = addLayer(doc, 'RECTANGLE', pageId, { x: 0, y: 0 });
    const above = addLayer(below.doc, 'RECTANGLE', pageId, { x: 0, y: 0 });
    const point = { x: 50, y: 50 };
    expect(hitTestDeepest(above.doc, pageId, point)).toBe(above.id);
    const hidden = patchNode(above.doc, above.id, { visible: false });
    expect(hitTestDeepest(hidden, pageId, point)).toBe(below.id);
    expect(layersAtPoint(hidden, pageId, point)).toEqual([below.id]);
    expect(hitTestDeepest(patchNode(above.doc, above.id, { locked: true }), pageId, point)).toBe(below.id);
    expect(hitTestDeepest(patchNode(hidden, above.id, { visible: true }), pageId, point)).toBe(above.id);
  });

  it('knows of a mask that is nowhere near what it masks', () => {
    const { doc, pageId } = crowded();
    const mask = addLayer(doc, 'RECTANGLE', pageId, { x: -9000, y: -9000, isMask: true });
    const square = addLayer(mask.doc, 'RECTANGLE', pageId, { x: 0, y: 0 });
    const point = { x: 50, y: 50 };
    expect(hitTestDeepest(square.doc, pageId, point)).toBeNull();
    // Hidden it masks nothing, and moved over the square it lets the click through.
    expect(hitTestDeepest(patchNode(square.doc, mask.id, { visible: false }), pageId, point)).toBe(square.id);
    expect(hitTestDeepest(patchNode(square.doc, mask.id, { x: 0, y: 0 }), pageId, point)).toBe(square.id);
    expect(paintingDiffers(square.doc, pageId, {})).toBeNull();
  });

  it('looks at a few of 20,000 layers, not at all of them', () => {
    const empty = createDocument('Many');
    const pageId = (getPages(empty)[0] as { id: NodeId }).id;
    const made = new Builder(seeded(0));
    for (let i = 0; i < 20_000; i++) made.add('RECTANGLE', pageId, { x: (i % 200) * 20, y: Math.floor(i / 200) * 20, width: 10, height: 10 });
    let reads = 0;
    const nodes = new Proxy(made.into(empty).nodes, {
      get(target, id: string) {
        reads++;
        return target[id];
      },
    });
    const doc = { ...empty, nodes };
    const count = (ask: () => unknown): number => {
      reads = 0;
      ask();
      return reads;
    };
    // The first question builds the index: a few looks at each layer.
    expect(count(() => hitTestDeepest(doc, pageId, { x: 15, y: 15 }))).toBeLessThan(20_000 * 20);
    // The bottom layer of all, then a gap between layers.
    expect(count(() => expect(hitTestDeepest(doc, pageId, { x: 5, y: 5 })).toBe(getChildIds(doc, pageId)[0]))).toBeLessThan(200);
    expect(count(() => expect(hitTestDeepest(doc, pageId, { x: 2015, y: 1015 }, 2)).toBeNull())).toBeLessThan(200);
    expect(count(() => layersAtPoint(doc, pageId, { x: 2005, y: 1005 }))).toBeLessThan(200);
    expect(count(() => containerAt(doc, pageId, { x: 2005, y: 1005 }))).toBeLessThan(200);
  });
});
