import { describe, expect, it } from 'vitest';
import { addLayer, createDocument, getPages, glassEffect, patchNode, patternPaint, solidPaint, type Document, type NodeId } from './core';
import { TILE_SIZE, TileCache } from './engine/render/tiles';

/** A context that accepts every call: the tests count tiles, not pixels. */
function stubContext(): CanvasRenderingContext2D {
  const target: Record<string, unknown> = {};
  return new Proxy(target, {
    get(obj, prop: string) {
      if (prop in obj) return obj[prop];
      return () => undefined;
    },
    set(obj, prop: string, value) {
      obj[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

function stubCanvas(width: number, height: number): HTMLCanvasElement {
  const ctx = stubContext();
  return { width, height, getContext: () => ctx } as unknown as HTMLCanvasElement;
}

function setup(): { doc: Document; pageId: NodeId } {
  const doc = createDocument('Tiles');
  return { doc, pageId: (getPages(doc)[0] as { id: NodeId }).id };
}

const frame = (x = 0, y = 0, zoom = 1, zooming = false) => ({ size: { width: 1000, height: 1000 }, dpr: 1, viewport: { x, y, zoom }, zooming });

describe('tile cache', () => {
  it('draws the tiles in view once, then copies them', () => {
    const { doc, pageId } = setup();
    const a = addLayer(doc, 'RECTANGLE', pageId, { x: 10, y: 10 });
    const cache = new TileCache(stubCanvas);
    // 1000 pixels from 0: tiles 0 and 1 across and down.
    expect(cache.draw(stubContext(), a.doc, pageId, frame())).toEqual({ drawn: 4, reused: 0, preview: false });
    expect(cache.draw(stubContext(), a.doc, pageId, frame())).toEqual({ drawn: 0, reused: 4, preview: false });
    // Panning by a tile brings one new column into view.
    const panned = cache.draw(stubContext(), a.doc, pageId, frame(TILE_SIZE, 0));
    expect(panned).toEqual({ drawn: 2, reused: 2, preview: false });
  });

  it('draws again only the tiles over a layer that changed, where it was and where it is', () => {
    const { doc, pageId } = setup();
    const a = addLayer(doc, 'RECTANGLE', pageId, { x: 10, y: 10, width: 50, height: 50 });
    const b = addLayer(a.doc, 'RECTANGLE', pageId, { x: 900, y: 900, width: 50, height: 50 });
    const cache = new TileCache(stubCanvas);
    cache.draw(stubContext(), b.doc, pageId, frame());
    const recoloured = patchNode(b.doc, a.id, { fills: [solidPaint({ r: 1, g: 0, b: 0 })] });
    expect(cache.draw(stubContext(), recoloured, pageId, frame()).drawn).toBe(1);
    // Moved from the first tile into the middle one: both are drawn again.
    const moved = patchNode(recoloured, a.id, { x: 600, y: 600 });
    expect(cache.draw(stubContext(), moved, pageId, frame()).drawn).toBe(2);
  });

  it('draws again a glass layer whose backdrop changed, and a pattern whose source did', () => {
    const { doc, pageId } = setup();
    const under = addLayer(doc, 'RECTANGLE', pageId, { x: 10, y: 10, width: 50, height: 50 });
    const glass = addLayer(under.doc, 'RECTANGLE', pageId, { x: 0, y: 0, width: 700, height: 100, effects: [glassEffect()] });
    const source = addLayer(glass.doc, 'STAR', pageId, { x: 10, y: 900, width: 20, height: 20 });
    const filled = addLayer(source.doc, 'RECTANGLE', pageId, { x: 600, y: 600, width: 50, height: 50, fills: [patternPaint(source.id)] });
    const cache = new TileCache(stubCanvas);
    cache.draw(stubContext(), filled.doc, pageId, frame());
    // The square under the glass is in tile (0, 0); the glass reaches into tile (1, 0) too.
    const recoloured = patchNode(filled.doc, under.id, { fills: [solidPaint({ r: 1, g: 0, b: 0 })] });
    expect(cache.draw(stubContext(), recoloured, pageId, frame()).drawn).toBe(2);
    // The star is in tile (0, 1); the pattern made from it is in tile (1, 1).
    const star = patchNode(recoloured, source.id, { fills: [solidPaint({ r: 0, g: 0, b: 1 })] });
    expect(cache.draw(stubContext(), star, pageId, frame()).drawn).toBe(2);
  });

  it('draws everything again for a mask, a page colour, or another page', () => {
    const { doc, pageId } = setup();
    const a = addLayer(doc, 'RECTANGLE', pageId, { x: 10, y: 10, width: 50, height: 50 });
    const cache = new TileCache(stubCanvas);
    cache.draw(stubContext(), a.doc, pageId, frame());
    expect(cache.draw(stubContext(), patchNode(a.doc, a.id, { isMask: true }), pageId, frame()).drawn).toBe(4);
    const recoloured = patchNode(a.doc, pageId, { backgroundColor: { r: 1, g: 1, b: 1 } });
    expect(cache.draw(stubContext(), recoloured, pageId, frame()).drawn).toBe(4);
  });

  it('shows the old tiles scaled while a zoom is under way, and draws sharp after', () => {
    const { doc, pageId } = setup();
    const a = addLayer(doc, 'RECTANGLE', pageId, { x: 10, y: 10 });
    const cache = new TileCache(stubCanvas);
    cache.draw(stubContext(), a.doc, pageId, frame());
    expect(cache.draw(stubContext(), a.doc, pageId, frame(0, 0, 1.1, true))).toEqual({ drawn: 0, reused: 0, preview: true });
    expect(cache.draw(stubContext(), a.doc, pageId, frame(0, 0, 1.1, false)).drawn).toBe(4);
  });

  it('draws the layer being edited in place again when editing starts and stops', () => {
    const { doc, pageId } = setup();
    const a = addLayer(doc, 'TEXT', pageId, { x: 10, y: 10, characters: 'Hi' });
    const cache = new TileCache(stubCanvas);
    cache.draw(stubContext(), a.doc, pageId, frame());
    expect(cache.draw(stubContext(), a.doc, pageId, { ...frame(), hiddenIds: new Set([a.id]) }).drawn).toBe(1);
    expect(cache.draw(stubContext(), a.doc, pageId, { ...frame(), hiddenIds: new Set([a.id]) }).drawn).toBe(0);
    expect(cache.draw(stubContext(), a.doc, pageId, frame()).drawn).toBe(1);
  });
});
