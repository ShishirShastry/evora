import { createDocument, createLayer, getPages, setNodes, type DesignNode, type Document, type FrameNode, type LayerPatch, type LayerType, type NodeId } from '../src/core';
import { freshKeys } from '../src/core/order';

/**
 * Documents for the benchmarks. They are made from a seed, so every run and
 * every machine measures the same ones.
 */

export interface BenchDocument {
  name: string;
  doc: Document;
  pageId: NodeId;
  layers: number;
  /** The side of the square of the page the layers cover. */
  extent: number;
}

/** A small repeatable random number generator (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Builder {
  readonly doc = createDocument('Benchmark');
  readonly pageId = (getPages(this.doc)[0] as { id: NodeId }).id;
  readonly nodes: Record<NodeId, DesignNode> = {};
  count = 0;

  add(type: LayerType, parentId: NodeId, order: string, props: LayerPatch): NodeId {
    const id = `n${this.count++}`;
    this.nodes[id] = { ...createLayer(type, parentId, order, props), id };
    return id;
  }

  finish(name: string, extent: number): BenchDocument {
    return { name, doc: setNodes(this.doc, this.nodes), pageId: this.pageId, layers: this.count, extent };
  }
}

/** Every layer directly on the page, in a grid: an icon sheet, a map, or an imported drawing. One in ten is turned. */
export function flatDocument(layers: number): BenchDocument {
  const b = new Builder();
  const random = seeded(1);
  const columns = Math.ceil(Math.sqrt(layers));
  const keys = freshKeys(layers);
  for (let i = 0; i < layers; i++) {
    b.add(i % 3 === 0 ? 'ELLIPSE' : 'RECTANGLE', b.pageId, keys[i] as string, {
      x: (i % columns) * 60,
      y: Math.floor(i / columns) * 60,
      width: 30 + random() * 40,
      height: 30 + random() * 40,
      rotation: i % 10 === 0 ? random() * 360 : 0,
    });
  }
  return b.finish('flat', columns * 60);
}

/** App screens in rows on the page: each a clipping frame of 12 cards, each a frame of a picture, a group of two shapes, and four labels. */
export function screensDocument(layers: number): BenchDocument {
  const b = new Builder();
  const perScreen = 1 + 12 * 9;
  const screens = Math.ceil(layers / perScreen);
  const columns = Math.ceil(Math.sqrt(screens));
  const screenKeys = freshKeys(screens);
  const cardKeys = freshKeys(12);
  const partKeys = freshKeys(6);
  const pairKeys = freshKeys(2);
  for (let s = 0; s < screens; s++) {
    const screen = b.add('FRAME', b.pageId, screenKeys[s] as string, { x: (s % columns) * 500, y: Math.floor(s / columns) * 1000, width: 400, height: 900 });
    for (let c = 0; c < 12; c++) {
      const card = b.add('FRAME', screen, cardKeys[c] as string, { x: 16 + (c % 2) * 188, y: 16 + Math.floor(c / 2) * 146, width: 180, height: 138 });
      b.add('RECTANGLE', card, partKeys[0] as string, { x: 8, y: 8, width: 164, height: 60 });
      const group = b.add('GROUP', card, partKeys[1] as string, { x: 140, y: 40, width: 24, height: 24 });
      b.add('ELLIPSE', group, pairKeys[0] as string, { x: 0, y: 0, width: 24, height: 24 });
      b.add('STAR', group, pairKeys[1] as string, { x: 4, y: 4, width: 16, height: 16 });
      for (let t = 0; t < 4; t++) b.add('RECTANGLE', card, partKeys[2 + t] as string, { x: 8, y: 74 + t * 15, width: 60 + t * 20, height: 11 });
    }
  }
  return b.finish('screens', columns * 1000);
}

/** A kit of components, sixteen variants to a set, each a row with an icon and a label, and one instance of each. */
export function flatKit(count: number): BenchDocument & { components: NodeId[]; instances: NodeId[] } {
  const b = new Builder();
  const sets = Math.ceil(count / 16);
  const keys = freshKeys(sets + count);
  const inner = freshKeys(16);
  const components: NodeId[] = [];
  const instances: NodeId[] = [];
  for (let i = 0; i < count; i++) {
    const s = Math.floor(i / 16);
    const v = i % 16;
    if (v === 0) b.add('FRAME', b.pageId, keys[s] as string, { x: (s % 40) * 700, y: Math.floor(s / 40) * 300, width: 640, height: 240 });
    const set = `n${b.count - 1 - v * 3}`;
    if (v === 0) b.nodes[set] = { ...(b.nodes[set] as FrameNode), kind: 'COMPONENT_SET', name: `Set ${s}` };
    const id = b.add('FRAME', set, inner[v] as string, {
      name: `Kind=${v}`, x: (v % 4) * 160, y: Math.floor(v / 4) * 60, width: 100, height: 32,
      layoutMode: 'HORIZONTAL', itemSpacing: 4 + (v % 3), paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG',
    } as LayerPatch);
    b.nodes[id] = { ...(b.nodes[id] as FrameNode), kind: 'COMPONENT' };
    components.push(id);
    b.add('ELLIPSE', id, inner[0] as string, { width: 16, height: 16 });
    b.add('TEXT', id, inner[1] as string, { name: 'Label', characters: `Button ${i}` });
  }
  const top = Math.ceil(sets / 40) * 300;
  components.forEach((componentId, i) => {
    const id = b.add('FRAME', b.pageId, keys[sets + i] as string, { name: 'Use', x: (i % 200) * 150, y: top + Math.floor(i / 200) * 60, width: 100, height: 32 });
    b.nodes[id] = { ...(b.nodes[id] as FrameNode), kind: 'INSTANCE', componentId };
    instances.push(id);
  });
  return { ...b.finish('kit', 30_000), components, instances };
}
