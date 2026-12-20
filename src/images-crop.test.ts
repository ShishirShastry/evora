import { describe, expect, it } from 'vitest';
import {
  addLayer,
  applyToPoint,
  approximateMeasurer,
  asCropPaint,
  createDocument,
  cropFromImageRect,
  cropImageRect,
  cssFor,
  dragCropBoxHandle,
  dragCropImageHandle,
  dragTileHandle,
  flowChildren,
  getPages,
  getWorldMatrix,
  hitTestDeepest,
  imagePaint,
  moveCrop,
  newExportSetting,
  readFig,
  repairDocument,
  resizeCropImage,
  sha256Hex,
  solidPaint,
  tileScaleAt,
  writeFig,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type ImagePaint,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type Paint,
} from './core';
import { exportAreaFor, exportOne, type ExportEnvironment } from './engine/export/export';
import { exportPdf } from './engine/export/pdf';
import { exportSvg } from './engine/export/svg';
import { buildVectorScene } from './engine/export/vector';
import { cropGeometry, cropHandleAt } from './engine/input/cropHandles';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { COMPOSITE_OF, withPaintBlend } from './engine/render/paintBlend';
import { getCommand, runCommand, type AppActions, type Command } from './state/commands';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { startCrop } from './state/imageCrop';

/** Crop mode for image fills, a blend mode for each paint, and slices. */

const HASH = 'a'.repeat(64);
const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const close = (value: number, expected: number): void => expect(value).toBeCloseTo(expected, 4);

/** A page with a 200 × 100 rectangle at (100, 100) filled with a 400 × 100 image. */
function imageDoc(paint: Partial<ImagePaint> = {}, patch: LayerPatch = {}): { doc: Document; id: NodeId; pageId: NodeId } {
  const base = createDocument('Crop');
  const pageId = (getPages(base)[0] as { id: NodeId }).id;
  const doc: Document = { ...base, assets: { [HASH]: { mimeType: 'image/png', width: 400, height: 100, name: 'wide.png' } } };
  const made = addLayer(doc, 'RECTANGLE', pageId, { x: 100, y: 100, width: 200, height: 100, fills: [{ ...imagePaint(HASH), ...paint }], ...patch });
  return { doc: made.doc, id: made.id, pageId };
}

const fillOf = (doc: Document, id: NodeId): ImagePaint => (doc.nodes[id] as LayerNode).fills[0] as ImagePaint;
const layerOf = (doc: Document, id: NodeId): LayerNode => doc.nodes[id] as LayerNode;
const target = (id: NodeId) => ({ id, key: 'fills' as const, index: 0 });
/** Where a point of the image (in its unit square) lies on the page. */
function imagePointOnPage(doc: Document, id: NodeId, u: number, v: number): { x: number; y: number } {
  const node = layerOf(doc, id);
  const rect = cropImageRect(fillOf(doc, id).crop, node.width, node.height);
  return applyToPoint(getWorldMatrix(doc, id), { x: rect.x + u * rect.width, y: rect.y + v * rect.height });
}

describe('crop geometry', () => {
  it('turns a crop into where the whole image lies, and back', () => {
    const crop = { x: 0.25, y: 0.1, width: 0.5, height: 0.8 };
    const rect = cropImageRect(crop, 200, 100);
    expect(rect).toEqual({ x: -100, y: -12.5, width: 400, height: 125 });
    expect(cropFromImageRect(rect, 200, 100)).toEqual(crop);
  });

  it('makes a crop of what a filling image shows', () => {
    const paint = asCropPaint(imagePaint(HASH), 200, 100, 400, 100);
    // The image is twice as wide as the box: the middle half of it shows.
    expect(paint.scaleMode).toBe('CROP');
    expect(paint.crop).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
    const tall = asCropPaint(imagePaint(HASH), 100, 100, 100, 400);
    expect(tall.crop).toEqual({ x: 0, y: 0.375, width: 1, height: 0.25 });
  });

  it('resizes the image from a handle, keeping the opposite edge and covering the box', () => {
    const paint: ImagePaint = { ...imagePaint(HASH), scaleMode: 'CROP', crop: { x: 0.25, y: 0, width: 0.5, height: 1 } };
    // The right edge (at 300) dragged to 500: the image is 600 wide from -100.
    const wider = resizeCropImage(paint, 200, 100, { hx: 1, hy: 0 }, { x: 500, y: 50 }, false);
    const wide = cropImageRect(wider.crop, 200, 100);
    expect(wide.x).toBeCloseTo(-100, 2);
    expect(wide.width).toBeCloseTo(600, 2);
    expect(wide.height).toBe(100);
    // Dragged inside the box, it stops at the box's edge.
    const short = resizeCropImage(paint, 200, 100, { hx: 1, hy: 0 }, { x: 50, y: 50 }, false);
    close(cropImageRect(short.crop, 200, 100).x + cropImageRect(short.crop, 200, 100).width, 200);
    // A corner with the ratio kept scales both ways from the opposite corner.
    const bigger = resizeCropImage(paint, 200, 100, { hx: 1, hy: 1 }, { x: 700, y: 150 }, true);
    const rect = cropImageRect(bigger.crop, 200, 100);
    close(rect.x, -100);
    close(rect.y, 0);
    close(rect.width / rect.height, 4);
    close(rect.width, 800);
  });

  it('sets the size of tiles from the handle at the first tile’s corner', () => {
    expect(tileScaleAt(400, 100, { x: 200, y: 50 })).toBe(0.5);
    expect(tileScaleAt(400, 100, { x: 0, y: 0 })).toBe(0.01);
  });
});

describe('crop mode on a document', () => {
  it('moves the image and stops at its edges', () => {
    const { doc, id } = imageDoc({ scaleMode: 'CROP', crop: { x: 0.25, y: 0, width: 0.5, height: 1 } });
    expect(fillOf(moveCrop(doc, target(id), 100, 0), id).crop.x).toBe(0);
    expect(fillOf(moveCrop(doc, target(id), -1000, 0), id).crop.x).toBe(0.5);
    // Mirrored, the picture moves the other way in its own terms.
    const mirrored = imageDoc({ scaleMode: 'CROP', crop: { x: 0.25, y: 0, width: 0.5, height: 1 }, flipX: true });
    expect(fillOf(moveCrop(mirrored.doc, target(mirrored.id), 100, 0), mirrored.id).crop.x).toBe(0.5);
  });

  it('resizes the crop box while the image stays where it is on the canvas', () => {
    const { doc, id } = imageDoc({ scaleMode: 'CROP', crop: { x: 0.25, y: 0, width: 0.5, height: 1 } });
    const before = imagePointOnPage(doc, id, 0, 0);
    // The left edge of the box (local x 0) dragged 60 to the left: the layer grows to the left.
    const wider = dragCropBoxHandle(doc, target(id), { hx: -1, hy: 0 }, { x: -60, y: 50 });
    expect(layerOf(wider, id)).toMatchObject({ x: 40, width: 260, height: 100 });
    const after = imagePointOnPage(wider, id, 0, 0);
    close(after.x, before.x);
    close(after.y, before.y);
    // It cannot go past the image: the image's left edge is at local -100.
    const most = dragCropBoxHandle(doc, target(id), { hx: -1, hy: 0 }, { x: -500, y: 50 });
    expect(layerOf(most, id)).toMatchObject({ x: 0, width: 300 });
    expect(fillOf(most, id).crop).toMatchObject({ x: 0, width: 0.75 });
    // The bottom edge pulled up: the layer is shorter and the image keeps its place.
    const shorter = dragCropBoxHandle(doc, target(id), { hx: 0, hy: 1 }, { x: 100, y: 40 });
    expect(layerOf(shorter, id)).toMatchObject({ y: 100, height: 40 });
    close(imagePointOnPage(shorter, id, 1, 1).y, 200);
  });

  it('keeps the image in place on a turned layer when the box is resized', () => {
    const { doc, id } = imageDoc({ scaleMode: 'CROP', crop: { x: 0.25, y: 0, width: 0.5, height: 1 } }, { rotation: 30 });
    const before = imagePointOnPage(doc, id, 0.1, 0.9);
    const next = dragCropBoxHandle(doc, target(id), { hx: 1, hy: 1 }, { x: 250, y: 70 });
    expect(layerOf(next, id)).toMatchObject({ width: 250, height: 70, rotation: 30 });
    const after = imagePointOnPage(next, id, 0.1, 0.9);
    close(after.x, before.x);
    close(after.y, before.y);
  });

  it('resizes the image by its handles, and tiles by theirs', () => {
    const { doc, id } = imageDoc({ scaleMode: 'CROP', crop: { x: 0.25, y: 0, width: 0.5, height: 1 } });
    const next = dragCropImageHandle(doc, target(id), { hx: 1, hy: 0 }, { x: 500, y: 50 }, false);
    close(fillOf(next, id).crop.x, 1 / 6);
    close(fillOf(next, id).crop.width, 1 / 3);
    const tiled = imageDoc({ scaleMode: 'TILE', tileScale: 1 });
    expect(fillOf(dragTileHandle(tiled.doc, target(tiled.id), { x: 100, y: 25 }), tiled.id).tileScale).toBe(0.25);
  });
});

const ptr = (x: number, y: number, detail = 1, shiftKey = false): PointerInput => ({ x, y, button: 0, shiftKey, altKey: false, ctrlKey: false, detail });

function editor(paint: Partial<ImagePaint> = {}): { store: EditorStore; controller: InteractionController; app: AppActions; id: NodeId } {
  const { doc, id } = imageDoc(paint);
  const store = createEditorStore(doc);
  store.getState().setCanvasSize({ width: 800, height: 600 });
  const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
  const app: AppActions = { cancelInteraction: () => controller.cancel(), openShortcuts: () => undefined, saveNow: () => undefined, saveAs: () => undefined, placeImage: () => undefined, goHome: () => undefined };
  return { store, controller, app, id };
}

const drag = (controller: InteractionController, from: [number, number], to: [number, number], shift = false): void => {
  controller.pointerDown(ptr(from[0], from[1], 1, shift));
  controller.pointerMove(ptr((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 1, shift));
  controller.pointerMove(ptr(to[0], to[1], 1, shift));
  controller.pointerUp(ptr(to[0], to[1], 1, shift));
};

describe('crop mode in the editor', () => {
  it('opens with a double-click, crops by the handles, and Enter applies', () => {
    const { store, controller, app, id } = editor();
    store.getState().setSelection([id]);
    controller.pointerDown(ptr(200, 150, 1));
    controller.pointerUp(ptr(200, 150, 1));
    controller.pointerDown(ptr(200, 150, 2));
    controller.pointerUp(ptr(200, 150, 2));
    // The filling image became the crop it showed, and crop mode is on.
    expect(store.getState().paintEdit).toEqual({ id, key: 'fills', index: 0 });
    expect(fillOf(store.getState().doc, id)).toMatchObject({ scaleMode: 'CROP', crop: { x: 0.25, y: 0, width: 0.5, height: 1 } });
    const geometry = cropGeometry(store.getState().doc, store.getState().paintEdit, store.getState().viewport);
    expect(geometry?.imageCorners?.[0]).toEqual({ x: 0, y: 100 });
    // The image's top-right handle at (400, 100); the box's right handle at (300, 150).
    expect(cropHandleAt(store.getState().doc, store.getState().paintEdit, store.getState().viewport, { x: 400, y: 100 })).toEqual({ kind: 'image', handle: { hx: 1, hy: -1 } });
    expect(cropHandleAt(store.getState().doc, store.getState().paintEdit, store.getState().viewport, { x: 300, y: 150 })).toEqual({ kind: 'box', handle: { hx: 1, hy: 0 } });

    // The box's right edge 50 to the left: the layer is narrower, the image stays.
    drag(controller, [300, 150], [250, 150]);
    expect(layerOf(store.getState().doc, id)).toMatchObject({ x: 100, width: 150 });
    expect(fillOf(store.getState().doc, id).crop).toMatchObject({ x: 0.25, width: 0.375 });
    // The image dragged 30 to the right.
    drag(controller, [150, 150], [180, 150]);
    expect(fillOf(store.getState().doc, id).crop.x).toBeCloseTo(0.175, 4);
    // Each is one undo step.
    store.getState().undo();
    expect(fillOf(store.getState().doc, id).crop.x).toBe(0.25);
    expect(store.getState().paintEdit).not.toBeNull();

    // Enter applies (and does not start editing anything else).
    const enter = getCommand('object.editText') as Command;
    runCommand(enter, { store, app });
    expect(store.getState().paintEdit).toBeNull();
    expect(store.getState().vectorEdit).toBeNull();
  });

  it('starts from the Crop button, and shows a tile handle for a tiled image', () => {
    const { store, controller, id } = editor({ scaleMode: 'TILE', tileScale: 0.5 });
    expect(startCrop(store, { id, key: 'fills', index: 0 })).toBe(true);
    // Tiles stay tiles; the handle is at the corner of the first 200 × 50 tile.
    expect(fillOf(store.getState().doc, id).scaleMode).toBe('TILE');
    expect(cropHandleAt(store.getState().doc, store.getState().paintEdit, store.getState().viewport, { x: 300, y: 150 })).toEqual({ kind: 'tile' });
    drag(controller, [300, 150], [200, 125]);
    expect(fillOf(store.getState().doc, id).tileScale).toBe(0.25);
  });
});

describe('a blend mode for each paint', () => {
  it('is kept through validation when it is not Normal', () => {
    const { doc, id } = imageDoc();
    const fills: Paint[] = [{ ...solidPaint(RED), blendMode: 'MULTIPLY' }, { ...solidPaint(BLUE), blendMode: 'NORMAL' }, { ...solidPaint(BLUE), blendMode: 'NOPE' as never }];
    const withBlends = { ...doc, nodes: { ...doc.nodes, [id]: { ...layerOf(doc, id), fills } } };
    const repaired = repairDocument(JSON.parse(JSON.stringify(withBlends))).doc as Document;
    const [a, b, c] = layerOf(repaired, id).fills;
    expect(a?.blendMode).toBe('MULTIPLY');
    expect(b && 'blendMode' in b).toBe(false);
    expect(c && 'blendMode' in c).toBe(false);
  });

  it('draws the paint by its mode, and leaves the context as it was', () => {
    const ctx = { globalCompositeOperation: 'source-over' } as CanvasRenderingContext2D;
    let during = '';
    withPaintBlend(ctx, { ...solidPaint(RED), blendMode: 'SCREEN' }, () => (during = ctx.globalCompositeOperation));
    expect(during).toBe(COMPOSITE_OF.SCREEN);
    expect(ctx.globalCompositeOperation).toBe('source-over');
    // Without one, what the caller set stays.
    ctx.globalCompositeOperation = 'source-in';
    withPaintBlend(ctx, solidPaint(RED), () => (during = ctx.globalCompositeOperation));
    expect(during).toBe('source-in');
  });

  it('is written to SVG, PDF and CSS', async () => {
    const base = createDocument('Blend');
    const pageId = (getPages(base)[0] as { id: NodeId }).id;
    const made = addLayer(base, 'RECTANGLE', pageId, { x: 0, y: 0, width: 50, height: 50, fills: [solidPaint(RED), { ...solidPaint(BLUE), blendMode: 'MULTIPLY' }] });
    const scene = buildVectorScene(made.doc, [made.id], { measurer: approximateMeasurer, origin: { x: 0, y: 0 } });
    const { svg } = exportSvg(scene, { width: 50, height: 50 });
    expect(svg).toContain('mix-blend-mode:multiply');
    expect(svg.match(/mix-blend-mode/g)?.length).toBe(1);
    const { bytes } = await exportPdf([{ width: 50, height: 50, scene }], { measurer: approximateMeasurer });
    expect(new TextDecoder('latin1').decode(bytes)).toContain('/BM /Multiply');
    expect(cssFor(made.doc, made.id)).toContain('background-blend-mode: multiply, normal');
  });
});

const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const figEnv: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};

function sliceDoc(): { doc: Document; pageId: NodeId; slice: NodeId; card: NodeId } {
  const base = createDocument('Slices');
  const pageId = (getPages(base)[0] as { id: NodeId }).id;
  const card = addLayer(base, 'RECTANGLE', pageId, { name: 'Card', x: 0, y: 0, width: 100, height: 100, fills: [solidPaint(RED)] });
  const other = addLayer(card.doc, 'ELLIPSE', pageId, { name: 'Dot', x: 300, y: 300, width: 20, height: 20, fills: [solidPaint(BLUE)] });
  const slice = addLayer(other.doc, 'SLICE', pageId, { name: 'Icon slice', x: 50, y: 50, width: 100, height: 100 });
  return { doc: slice.doc, pageId, slice: slice.id, card: card.id };
}

describe('slices', () => {
  it('are made with one PNG export setting, paint nothing, and are picked by their area', () => {
    const { doc, pageId, slice } = sliceDoc();
    const node = layerOf(doc, slice);
    expect(node).toMatchObject({ type: 'SLICE', fills: [], strokes: [] });
    expect(node.exportSettings).toEqual([newExportSetting()]);
    expect(hitTestDeepest(doc, pageId, { x: 140, y: 140 })).toBe(slice);
    // Kept as they are through validation, and never given paints.
    const painted = { ...doc, nodes: { ...doc.nodes, [slice]: { ...node, fills: [solidPaint(RED)] } } };
    const repaired = repairDocument(JSON.parse(JSON.stringify(painted))).doc as Document;
    expect(layerOf(repaired, slice)).toMatchObject({ type: 'SLICE', fills: [] });
  });

  it('export what lies under them on the page, and do not grow the page', async () => {
    const { doc, pageId, slice } = sliceDoc();
    expect(exportAreaFor(doc, slice, {})).toMatchObject({ bounds: { x: 50, y: 50, width: 100, height: 100 }, roots: null });
    // The page's picture runs from the card to the dot, not to the slice's edge beyond them.
    expect(exportAreaFor(doc, pageId, {})?.bounds).toEqual({ x: 0, y: 0, width: 320, height: 320 });
    const env: ExportEnvironment = { measurer: approximateMeasurer, createCanvas: () => { throw new Error('no canvas'); }, encode: async () => new Uint8Array(), loadAsset: async () => null };
    const out = await exportOne(doc, { nodeId: slice, fileName: 'Icon slice.svg', setting: newExportSetting({ format: 'SVG' }) }, env);
    const svg = new TextDecoder().decode(out.file.bytes);
    expect(svg).toContain('width="100" height="100"');
    expect(svg).toContain('#ff0000');
    const pdf = await exportOne(doc, { nodeId: slice, fileName: 'Icon slice.pdf', setting: newExportSetting({ format: 'PDF' }) }, env);
    expect(pdf.file.width).toBe(100);
  });

  it('take no place in Auto Layout', () => {
    const base = createDocument('Row');
    const pageId = (getPages(base)[0] as { id: NodeId }).id;
    const frame = addLayer(base, 'FRAME', pageId, { x: 0, y: 0, width: 300, height: 100, layoutMode: 'HORIZONTAL' });
    const box = addLayer(frame.doc, 'RECTANGLE', frame.id, { width: 50, height: 50 });
    const slice = addLayer(box.doc, 'SLICE', frame.id, { width: 50, height: 50 });
    expect(flowChildren(slice.doc, slice.doc.nodes[frame.id] as FrameNode).map((child) => child.id)).toEqual([box.id]);
  });

  it('are drawn with the Slice tool (S)', () => {
    const { doc } = imageDoc();
    const store = createEditorStore(doc);
    store.getState().setCanvasSize({ width: 800, height: 600 });
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    const app: AppActions = { cancelInteraction: () => controller.cancel(), openShortcuts: () => undefined, saveNow: () => undefined, saveAs: () => undefined, placeImage: () => undefined, goHome: () => undefined };
    const command = getCommand('tool.slice') as Command;
    expect(command.keys).toEqual([{ code: 'KeyS' }]);
    runCommand(command, { store, app });
    expect(store.getState().tool).toBe('slice');
    drag(controller, [400, 300], [480, 360]);
    const made = layerOf(store.getState().doc, store.getState().selection[0] as NodeId);
    expect(made).toMatchObject({ type: 'SLICE', x: 400, y: 300, width: 80, height: 60, name: 'Slice 1' });
  });

  it('go through .fig files as SLICE nodes with their export settings, and paints keep their blend mode', async () => {
    const { doc, slice, card } = sliceDoc();
    const settings = [newExportSetting({ format: 'SVG', suffix: '-icon' }), newExportSetting({ format: 'JPG', constraint: { type: 'WIDTH', value: 512 }, quality: 0.8 })];
    let next: Document = { ...doc, nodes: { ...doc.nodes, [slice]: { ...layerOf(doc, slice), exportSettings: settings } } };
    next = { ...next, nodes: { ...next.nodes, [card]: { ...layerOf(next, card), fills: [solidPaint(RED), { ...solidPaint(BLUE), blendMode: 'SCREEN' }] } } };
    const written = await writeFig(next, {}, figEnv);
    expect(written.notWritten).toEqual([]);
    const read = await readFig(written.bytes, 'Slices', figEnv);
    expect(read.notConverted).toEqual([]);
    const nodes = Object.values(read.doc.nodes).filter((node): node is LayerNode => node.type !== 'PAGE');
    const readSlice = nodes.find((node) => node.name === 'Icon slice');
    expect(readSlice).toMatchObject({ type: 'SLICE', x: 50, y: 50, width: 100, height: 100 });
    expect(readSlice?.exportSettings.map((s) => [s.format, s.suffix, s.constraint])).toEqual([
      ['SVG', '-icon', { type: 'SCALE', value: 1 }],
      ['JPG', '', { type: 'WIDTH', value: 512 }],
    ]);
    const readCard = nodes.find((node) => node.name === 'Card');
    expect(readCard?.fills.map((paint) => paint.blendMode)).toEqual([undefined, 'SCREEN']);
  });
});
