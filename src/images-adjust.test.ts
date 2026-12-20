import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createDocument,
  getPages,
  imagePaint,
  readFig,
  repairDocument,
  sha256Hex,
  writeFig,
  type Document,
  type FigEnvironment,
  type ImagePaint,
  type LayerNode,
  type LayerPatch,
  type NodeId,
} from './core';
import { figImageCrop, figImageFilters, figPaintFilter } from './core/fig/imagePaint';
import { adjustPixels, pixelAdjustments, rotatedImageSize } from './engine/images/adjust';

/** Image fills: temperature, tint, highlights, shadows, rotation, and their way through `.fig` files. */

const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));

describe('image adjustments on the pixels', () => {
  it('does nothing when all are zero', () => {
    expect(pixelAdjustments(imagePaint('a'.repeat(64)))).toBeNull();
    expect(pixelAdjustments({ temperature: 0.5 })).toEqual({ temperature: 0.5, tint: 0, highlights: 0, shadows: 0 });
  });

  it('warms, tints, and lifts highlights and shadows', () => {
    const grey = (): Uint8Array => new Uint8Array([128, 128, 128, 255]);
    const warm = grey();
    adjustPixels(warm, { temperature: 1, tint: 0, highlights: 0, shadows: 0 });
    expect(warm[0]).toBeGreaterThan(128);
    expect(warm[2]).toBeLessThan(128);
    expect(warm[3]).toBe(255);
    const magenta = grey();
    adjustPixels(magenta, { temperature: 0, tint: 1, highlights: 0, shadows: 0 });
    expect(magenta[1]).toBeLessThan(128);
    const dark = new Uint8Array([20, 20, 20, 255, 240, 240, 240, 255]);
    adjustPixels(dark, { temperature: 0, tint: 0, highlights: 0, shadows: 1 });
    expect(dark[0]).toBeGreaterThan(60);
    // A highlight is barely touched by the shadows control.
    expect(dark[4]).toBe(240);
    const bright = new Uint8Array([20, 20, 20, 255, 230, 230, 230, 255]);
    adjustPixels(bright, { temperature: 0, tint: 0, highlights: -1, shadows: 0 });
    expect(bright[4]).toBeLessThan(200);
    expect(bright[0]).toBe(20);
  });

  it('gives the bounds of a turned picture', () => {
    expect(rotatedImageSize(200, 100, 90).width).toBeCloseTo(100);
    expect(rotatedImageSize(200, 100, 90).height).toBeCloseTo(200);
    expect(rotatedImageSize(100, 100, 45).width).toBeCloseTo(141.42, 1);
  });
});

describe('validation', () => {
  it('keeps the new values when set, and leaves files without them as they were', () => {
    const doc = createDocument('Adjust');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const hash = 'a'.repeat(64);
    const paint: ImagePaint = { ...imagePaint(hash), temperature: 0.4, tint: -2, highlights: 0, shadows: 0.25, rotation: 90 };
    const { doc: withImage, id } = addLayer(doc, 'RECTANGLE', pageId, { fills: [paint] } as LayerPatch);
    const repaired = repairDocument(JSON.parse(JSON.stringify(withImage))).doc as Document;
    const fill = (repaired.nodes[id] as LayerNode).fills[0] as ImagePaint;
    expect(fill).toMatchObject({ temperature: 0.4, tint: -1, shadows: 0.25, rotation: 90 });
    expect('highlights' in fill).toBe(false);
    const plain = repairDocument(JSON.parse(JSON.stringify({ ...withImage, nodes: { ...withImage.nodes, [id]: { ...withImage.nodes[id], fills: [imagePaint(hash)] } } }))).doc as Document;
    expect(Object.keys((plain.nodes[id] as LayerNode).fills[0] as object).sort()).toEqual(Object.keys(imagePaint(hash)).sort());
  });
});

describe('.fig image fills', () => {
  it('maps Figma’s paint filter both ways, and notes what has no counterpart', () => {
    const read = figImageFilters({ exposure: 0.2, temperature: -0.5, vignette: 0.3 });
    expect(read.values).toMatchObject({ exposure: 0.2, contrast: 0, temperature: -0.5 });
    expect(read.unsupported).toBe(true);
    expect(figPaintFilter({ ...imagePaint('a'.repeat(64)), tint: 0.1, contrast: 0.3 })).toEqual({ contrast: 0.3, tint: 0.1 });
    expect(figPaintFilter(imagePaint('a'.repeat(64)))).toBeNull();
  });

  it('reads a crop transform, and refuses a turned one', () => {
    expect(figImageCrop({ m00: 0.5, m01: 0, m02: 0.25, m10: 0, m11: 0.4, m12: 0.1 })).toEqual({ x: 0.25, y: 0.1, width: 0.5, height: 0.4 });
    expect(figImageCrop({ m00: 0.5, m01: 0.2, m02: 0, m10: 0.1, m11: 0.5, m12: 0 })).toBeNull();
  });

  it('round-trips a crop, adjustments and a turn through a .fig file', async () => {
    const hash = await sha256Hex(PNG);
    let doc = createDocument('Fig');
    doc = { ...doc, assets: { [hash]: { mimeType: 'image/png', width: 1, height: 1, name: 'dot.png' } } };
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const paint: ImagePaint = { ...imagePaint(hash), scaleMode: 'CROP', crop: { x: 0.25, y: 0.5, width: 0.5, height: 0.25 }, exposure: 0.5, temperature: 0.3, shadows: -0.2, rotation: 90 };
    doc = addLayer(doc, 'RECTANGLE', pageId, { name: 'Photo', width: 100, height: 80, fills: [paint] } as LayerPatch).doc;
    const written = await writeFig(doc, { [hash]: { bytes: PNG } }, env);
    expect(written.notWritten).toEqual([]);
    const read = await readFig(written.bytes, 'Fig', env);
    expect(read.notConverted).toEqual([]);
    const photo = Object.values(read.doc.nodes).find((node) => node.name === 'Photo') as LayerNode;
    const back = photo.fills[0] as ImagePaint;
    expect(back.scaleMode).toBe('CROP');
    expect(back.crop.x).toBeCloseTo(0.25);
    expect(back.crop.height).toBeCloseTo(0.25);
    expect(back.exposure).toBeCloseTo(0.5);
    expect(back.temperature).toBeCloseTo(0.3);
    expect(back.shadows).toBeCloseTo(-0.2);
    expect(back.rotation).toBe(90);
  });
});
