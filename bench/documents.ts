import { createDocument, createLayer, getPages, setNodes, type DesignNode, type Document, type LayerPatch, type LayerType, type NodeId } from '../src/core';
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
