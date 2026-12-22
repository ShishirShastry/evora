import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  booleanNodes,
  canBoolean,
  createDocument,
  getChildIds,
  getWorldBounds,
  isLayer,
  networkFromSubpaths,
  normalizeGroups,
  patchNode,
  pointInNetworkFill,
  setTextOutliner,
  solidPaint,
  type BooleanOperationNode,
  type Document,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type VectorNode,
} from './core';
import { repairDocument } from './core/document/validate';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { clearFontData, ensureFontEngine, registerFontBytes } from './engine/text/fontData';
import { booleanSelection } from './state/commands';
import { createEditorStore, type EditorStore, type ToolId } from './state/editorStore';
import { provideTextOutlines } from './state/textOutliner';
import { setVectorToolSettings } from './state/vectorToolSettings';

const RED = solidPaint({ r: 1, g: 0, b: 0 });
const BLUE = solidPaint({ r: 0, g: 0, b: 1 });

function make(...layers: readonly [LayerType, LayerPatch][]): { doc: Document; page: NodeId; ids: NodeId[] } {
  let doc = createDocument('Tools');
  const page = Object.values(doc.nodes).find((node) => node.type === 'PAGE')!.id;
  const ids = layers.map(([type, props]) => {
    const added = addLayer(doc, type, page, { x: 0, y: 0, width: 100, height: 100, fills: [BLUE], strokes: [], ...props });
    doc = added.doc;
    return added.id;
  });
  return { doc, page, ids };
}

const ptr = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1, ...extra });

function editor(doc: Document, tool: ToolId, selection: NodeId[] = []): { store: EditorStore; controller: InteractionController; drag: (points: [number, number][], extra?: Partial<PointerInput>) => void } {
  const store = createEditorStore(doc);
  store.getState().setCanvasSize({ width: 800, height: 600 });
  store.getState().setSelection(selection);
  store.getState().setTool(tool);
  const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
  const drag = (points: [number, number][], extra: Partial<PointerInput> = {}): void => {
    const [first, ...rest] = points as [[number, number], ...[number, number][]];
    controller.pointerMove(ptr(...first, extra));
    controller.pointerDown(ptr(...first, extra));
    for (const p of rest) controller.pointerMove(ptr(...p, extra));
    controller.pointerUp(ptr(...(points.at(-1) as [number, number]), extra));
  };
  return { store, controller, drag };
}
const undoLabels = (store: EditorStore): string[] => store.getState().undoStack.map((entry) => entry.label);
const layers = (store: EditorStore) => Object.values(store.getState().doc.nodes).filter(isLayer);

describe('the paint bucket on the canvas', () => {
  it('shows the area under the pointer and fills it with its colour, as one step', () => {
    setVectorToolSettings({ bucketColor: { r: 1, g: 0, b: 0 } });
    const { doc, ids } = make(['RECTANGLE', {}]);
    const { store, controller, drag } = editor(doc, 'bucket');
    controller.pointerMove(ptr(50, 50));
    expect(controller.vectorOverlay()?.draw?.area?.polygons.length).toBeGreaterThan(0);
    drag([[50, 50]]);
    const node = store.getState().doc.nodes[ids[0]!]!;
    expect(isLayer(node) && node.fills).toMatchObject([{ color: { r: 1, g: 0, b: 0 } }]);
    expect(undoLabels(store)).toHaveLength(1);
    // The same colour again changes nothing.
    drag([[50, 50]]);
    expect(undoLabels(store)).toHaveLength(1);
    // Alt takes the fill away.
    drag([[50, 50]], { altKey: true });
    expect(undoLabels(store).at(-1)).toBe('Remove fill');
    store.getState().undo();
    store.getState().undo();
    expect(store.getState().doc.nodes[ids[0]!]).toEqual(doc.nodes[ids[0]!]);
  });

  it('fills everything a drag passes over, and Escape takes it back', () => {
    setVectorToolSettings({ bucketColor: { r: 1, g: 0, b: 0 } });
    const { doc, ids } = make(['RECTANGLE', {}], ['RECTANGLE', { x: 200 }]);
    const { store, controller, drag } = editor(doc, 'bucket');
    const red = (id: NodeId): boolean => JSON.stringify((store.getState().doc.nodes[id] as VectorNode).fills).includes('"r":1');
    drag([[50, 50], [150, 50], [250, 50]]);
    expect(ids.map(red)).toEqual([true, true]);
    expect(undoLabels(store)).toHaveLength(1);
    store.getState().undo();
    controller.pointerDown(ptr(50, 50));
    expect(red(ids[0]!)).toBe(true);
    controller.cancel();
    expect(red(ids[0]!)).toBe(false);
  });

  it('changes nothing where the file may only be looked at', () => {
    const { doc } = make(['RECTANGLE', {}]);
    const { store, drag } = editor(doc, 'bucket');
    store.getState().setReadOnly(true);
    drag([[50, 50]]);
    expect(store.getState().doc.nodes).toEqual(doc.nodes);
  });
});

describe('the eraser and the knife on the canvas', () => {
  it('erases what was dragged over when it is let go', () => {
    setVectorToolSettings({ eraserWidth: 20 });
    const { doc } = make(['RECTANGLE', {}]);
    const { store, controller, drag } = editor(doc, 'eraser');
    controller.pointerMove(ptr(50, -20));
    expect(controller.vectorOverlay()?.draw?.eraser).toMatchObject({ width: 20, at: { x: 50, y: -20 } });
    drag([[50, -20], [50, 60], [50, 130]]);
    expect(layers(store).length).toBeGreaterThan(0);
    expect(undoLabels(store)).toEqual(['Erase']);
    const covered = layers(store).some((node) => node.type === 'VECTOR' && pointInNetworkFill(node.network, { x: 50 - node.x, y: 50 - node.y }, node.windingRule));
    expect(covered).toBe(false);
  });

  it('cuts along a drag, straightened with Shift, and selects the pieces of what was selected', () => {
    const { doc, ids } = make(['RECTANGLE', {}]);
    const { store, controller, drag } = editor(doc, 'cut', ids);
    controller.pointerDown(ptr(50, -20, { shiftKey: true }));
    controller.pointerMove(ptr(54, 130, { shiftKey: true }));
    expect(controller.vectorOverlay()?.draw?.cut?.to.x).toBeCloseTo(50);
    controller.cancel();
    drag([[50, -20], [54, 130]], { shiftKey: true });
    expect(undoLabels(store)).toEqual(['Cut']);
    expect(layers(store)).toHaveLength(2);
    expect(store.getState().selection).toHaveLength(2);
    for (const node of layers(store)) expect(getWorldBounds(store.getState().doc, node.id)?.width).toBeCloseTo(50);
  });

  it('cuts a line at a press', () => {
    const { doc } = make(['LINE', { width: 100, height: 0, y: 40, fills: [], strokes: [RED], strokeWeight: 2 }]);
    const { store, drag } = editor(doc, 'cut');
    drag([[30, 41]]);
    expect(layers(store)).toHaveLength(2);
  });
});

const inGroup = (doc: Document, id: NodeId, x: number, y: number): boolean => {
  const node = doc.nodes[id] as BooleanOperationNode;
  return pointInNetworkFill(node.network, { x: x - node.x, y: y - node.y }, 'NONZERO');
};

describe('strokes in boolean groups', () => {
  const line: [LayerType, LayerPatch] = ['LINE', { x: -20, y: 50, width: 140, height: 0, fills: [], strokes: [RED], strokeWeight: 10 }];

  it('takes a line out of a shape', () => {
    const { doc, ids } = make(['RECTANGLE', {}], line);
    const out = booleanNodes(doc, ids, 'SUBTRACT')!;
    const group = out.doc.nodes[out.id] as BooleanOperationNode;
    expect(group.includeStrokes).toBe(true);
    expect(inGroup(out.doc, out.id, 50, 20)).toBe(true);
    expect(inGroup(out.doc, out.id, 50, 50)).toBe(false);
    expect(inGroup(out.doc, out.id, 50, 80)).toBe(true);
    expect(group.fills).toEqual([BLUE]);
  });

  it('makes lines one filled shape, in the colour of their stroke', () => {
    const { doc, ids } = make(line, ['LINE', { ...line[1], y: 50, x: -20, rotation: 90 }]);
    const out = booleanNodes(doc, ids, 'UNION')!;
    const group = out.doc.nodes[out.id] as BooleanOperationNode;
    expect(group.fills).toEqual([RED]);
    expect(group.strokes).toEqual([]);
    expect(inGroup(out.doc, out.id, -10, 50)).toBe(true);
  });

  it('leaves shapes with an outline as they were, until the group is told to include strokes', () => {
    const { doc, ids } = make(['RECTANGLE', { strokes: [RED], strokeWeight: 10, strokeAlign: 'OUTSIDE' }], ['RECTANGLE', { x: 50 }]);
    const out = booleanNodes(doc, ids, 'UNION')!;
    expect((out.doc.nodes[out.id] as BooleanOperationNode).includeStrokes).toBeUndefined();
    expect(getWorldBounds(out.doc, out.id)).toMatchObject({ x: 0, width: 150 });
    const on = normalizeGroups(patchNode(out.doc, out.id, { includeStrokes: true }));
    expect(getWorldBounds(on, out.id)).toMatchObject({ x: -10, width: 160 });
    const off = normalizeGroups(patchNode(on, out.id, { includeStrokes: undefined }));
    expect(getWorldBounds(off, out.id)).toMatchObject({ x: 0, width: 150 });
  });

  it('keeps the choice in the file', () => {
    const { doc, ids } = make(['RECTANGLE', {}], line);
    const out = booleanNodes(doc, ids, 'SUBTRACT')!;
    const read = repairDocument(JSON.parse(JSON.stringify(out.doc)));
    expect(JSON.stringify(read)).toContain('"includeStrokes":true');
  });
});

describe('text in boolean groups', () => {
  let stop: (() => void) | null = null;
  const inter = () => new Uint8Array(readFileSync('node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2'));
  const text: [LayerType, LayerPatch] = ['TEXT', { x: 20, y: 20, characters: 'I', fontFamily: 'Inter', fontSize: 60, fontWeight: 400 } as LayerPatch];
  beforeAll(async () => {
    await ensureFontEngine();
  });
  afterEach(() => {
    stop?.();
    stop = null;
    setTextOutliner(null);
    clearFontData();
  });

  it('cuts letters out of a shape', () => {
    registerFontBytes('Inter', 400, false, inter());
    stop = provideTextOutlines(approximateMeasurer);
    const { doc, ids } = make(['RECTANGLE', {}], text);
    expect(canBoolean(doc, ids)).toBe(true);
    const whole = booleanNodes(doc, ids, 'SUBTRACT')!;
    const group = whole.doc.nodes[whole.id] as BooleanOperationNode;
    expect(group.includeText).toBe(true);
    expect(group.network.segments.length).toBeGreaterThan(4);
    // The words can still be changed, and the hole follows them.
    const letter = getChildIds(whole.doc, whole.id).find((id) => whole.doc.nodes[id]?.type === 'TEXT')!;
    const changed = normalizeGroups(patchNode(whole.doc, letter, { characters: 'III' }));
    expect((changed.nodes[whole.id] as BooleanOperationNode).network.segments.length).toBeGreaterThan(group.network.segments.length);
  });

  it('keeps what was worked out before where the font is missing, and catches up when it is there', () => {
    setTextOutliner(() => networkFromSubpaths([{ closed: true, start: { x: 0, y: 0 }, curves: [[0, 0, 10, 0], [10, 0, 10, 10], [10, 10, 0, 0]].map(([a, b, c, d]) => ({ p0: { x: a!, y: b! }, p1: { x: a!, y: b! }, p2: { x: c!, y: d! }, p3: { x: c!, y: d! } })) }]));
    const { doc, ids } = make(['RECTANGLE', {}], text);
    const out = booleanNodes(doc, ids, 'SUBTRACT')!;
    const before = (out.doc.nodes[out.id] as BooleanOperationNode).network;
    setTextOutliner(null);
    const letter = getChildIds(out.doc, out.id).find((id) => out.doc.nodes[id]?.type === 'TEXT')!;
    const moved = normalizeGroups(patchNode(out.doc, letter, { x: 60 }));
    expect((moved.nodes[out.id] as BooleanOperationNode).network).toBe(before);
    setTextOutliner(() => ({ vertices: [], segments: [] }));
    expect((normalizeGroups(moved).nodes[out.id] as BooleanOperationNode).network.segments).toHaveLength(4);
  });

  it('is left out, and said so, when its font can not be read', async () => {
    const { doc, ids } = make(['RECTANGLE', {}], ['RECTANGLE', { x: 50 }], text);
    const { store } = editor(doc, 'move', ids);
    const said: string[] = [];
    booleanSelection(store, 'UNION', (message) => said.push(message));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(said).toHaveLength(1);
    expect(layers(store).some((node) => node.type === 'BOOLEAN_OPERATION' && !node.includeText)).toBe(true);
    expect(layers(store).some((node) => node.type === 'TEXT')).toBe(true);
  });

  it('takes a whole sentence', () => {
    registerFontBytes('Inter', 400, false, inter());
    stop = provideTextOutlines(approximateMeasurer);
    const { doc, ids } = make(['RECTANGLE', { width: 900, height: 200 }], ['TEXT', { ...text[1], fontSize: 20, characters: 'The quick brown fox jumps over the lazy dog, again and again and again.' } as LayerPatch]);
    const out = booleanNodes(doc, ids, 'SUBTRACT');
    expect((out!.doc.nodes[out!.id] as BooleanOperationNode).network.segments.length).toBeGreaterThan(500);
  });
});
