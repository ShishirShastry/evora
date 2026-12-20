import { describe, expect, it } from 'vitest';
import {
  addLayer,
  apcaContrast,
  backdropOf,
  contrastRatio,
  createDocument,
  getChildIds,
  getPages,
  nearestPassing,
  oklchToRgb,
  relativeLuminance,
  rgbToOklch,
  simulateVision,
  solidPaint,
  textCategory,
  visionFilterValues,
  wcagCheck,
  type NodeId,
} from './core';
import { overlayPalette } from './engine/render/overlay';
import { renderScene } from './engine/render/scene';
import { DEFAULT_PREFERENCES, loadPreferences, savePreferences } from './persistence/prefs';
import { clearClipboard, commandForKey, copySelection, getCommand, pasteReplacing as pasteToReplace, runCommand, type AppActions } from './state/commands';
import { createEditorStore } from './state/editorStore';
import { replaceWithImage } from './state/rasterize';
import { matchingLayers, matchSignature } from './state/selectCommands';
import { enhancedContrast, setViewModes, viewModes } from './state/viewModes';
import { actionIndex, fuzzyScore, loadRecentActions, rememberAction, searchActions } from './ui/editor/actions';
import { canvasMenu, layerMenu, mainMenu } from './ui/editor/menus';
import { systemTheme, systemWantsContrast, watchSystemAppearance, type MatchMedia } from './ui/theme';

const white = { r: 1, g: 1, b: 1 };
const black = { r: 0, g: 0, b: 0 };
const grey = (v: number) => ({ r: v, g: v, b: v });

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

const app: AppActions = { cancelInteraction: () => false, openShortcuts: () => undefined, saveNow: () => undefined, saveAs: () => undefined, placeImage: () => undefined, goHome: () => undefined };

function page(doc: ReturnType<typeof createDocument>): NodeId {
  return (getPages(doc)[0] as { id: NodeId }).id;
}

describe('contrast checker', () => {
  it('computes WCAG ratios and verdicts', () => {
    expect(relativeLuminance(white)).toBeCloseTo(1);
    expect(contrastRatio(black, white)).toBeCloseTo(21);
    expect(contrastRatio(white, white)).toBeCloseTo(1);
    // #767676 is the classic lightest grey that passes AA on white.
    const g = grey(0x76 / 255);
    expect(wcagCheck(g, white, 'NORMAL')).toMatchObject({ AA: true, AAA: false });
    expect(wcagCheck(grey(0x77 / 255), white, 'NORMAL').AA).toBe(false);
    expect(wcagCheck(grey(0x77 / 255), white, 'LARGE').AA).toBe(true);
    expect(wcagCheck(grey(0x77 / 255), white, 'GRAPHICS').AAA).toBeNull();
  });

  it('says which text is large', () => {
    expect(textCategory(24, 400)).toBe('LARGE');
    expect(textCategory(19, 700)).toBe('LARGE');
    expect(textCategory(19, 400)).toBe('NORMAL');
  });

  it('computes APCA lightness contrast with its polarity', () => {
    expect(apcaContrast(black, white)).toBeCloseTo(106.04, 0);
    expect(apcaContrast(white, black)).toBeCloseTo(-107.88, 0);
    expect(apcaContrast(grey(0.5), grey(0.5))).toBe(0);
  });

  it('round-trips OKLCH and fixes a colour by its lightness only', () => {
    const blue = { r: 0.2, g: 0.4, b: 0.9 };
    const back = oklchToRgb(rgbToOklch(blue));
    expect(back.r).toBeCloseTo(blue.r, 3);
    expect(back.b).toBeCloseTo(blue.b, 3);
    const light = { r: 0.6, g: 0.75, b: 1 };
    const fixed = nearestPassing(light, white, 4.5);
    expect(fixed).not.toBeNull();
    expect(contrastRatio(fixed!, white)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(fixed!, white)).toBeLessThan(4.7);
    // The hue is kept.
    expect(rgbToOklch(fixed!).h).toBeCloseTo(rgbToOklch(light).h, 0);
    // Already passing: unchanged. Impossible: null.
    expect(nearestPassing(black, white, 7)).toEqual(black);
    expect(nearestPassing(grey(0.5), grey(0.5), 22)).toBeNull();
  });

  it('finds the backdrop under a layer and its category', () => {
    let doc = createDocument('C');
    const pageId = page(doc);
    const frame = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 400, height: 400, fills: [solidPaint({ r: 0.1, g: 0.1, b: 0.1 })] });
    doc = frame.doc;
    const card = addLayer(doc, 'RECTANGLE', frame.id, { x: 10, y: 10, width: 200, height: 200, fills: [solidPaint({ r: 1, g: 0, b: 0 })] });
    doc = card.doc;
    const text = addLayer(doc, 'TEXT', frame.id, { x: 20, y: 20, width: 50, height: 20, fontSize: 32 } as never);
    doc = text.doc;
    const found = backdropOf(doc, text.id);
    expect(found?.color).toEqual({ r: 1, g: 0, b: 0 });
    expect(found?.from).toBe(card.id);
    expect(found?.category).toBe('LARGE');
    // Outside the card: the frame's colour.
    const outside = addLayer(doc, 'RECTANGLE', frame.id, { x: 300, y: 300, width: 20, height: 20 });
    expect(backdropOf(outside.doc, outside.id)?.color).toEqual({ r: 0.1, g: 0.1, b: 0.1 });
    // A half-transparent ground is mixed onto what is under it.
    let d2 = createDocument('Half');
    const p2 = page(d2);
    const ground = addLayer(d2, 'RECTANGLE', p2, { x: 0, y: 0, width: 100, height: 100, fills: [{ ...solidPaint(black), opacity: 0.5 }] });
    d2 = ground.doc;
    const dot = addLayer(d2, 'RECTANGLE', p2, { x: 10, y: 10, width: 10, height: 10 });
    const mixed = backdropOf(dot.doc, dot.id)?.color;
    expect(mixed?.r).toBeCloseTo(0.5 * (dot.doc.nodes[p2] as unknown as { backgroundColor: { r: number } }).backgroundColor.r, 5);
  });
});

describe('colour-vision simulation', () => {
  it('turns colours into what each deficiency sees', () => {
    const red = { r: 1, g: 0, b: 0 };
    const mono = simulateVision(red, 'ACHROMATOPSIA');
    expect(mono.r).toBeCloseTo(mono.g, 6);
    expect(mono.g).toBeCloseTo(mono.b, 6);
    expect(simulateVision(red, 'NONE')).toBe(red);
    // Red and green are close for someone without green cones.
    const green = { r: 0, g: 0.6, b: 0 };
    const before = Math.abs(red.r - green.r) + Math.abs(red.g - green.g);
    const a = simulateVision(red, 'DEUTERANOPIA');
    const b = simulateVision(green, 'DEUTERANOPIA');
    expect(Math.abs(a.r - b.r) + Math.abs(a.g - b.g)).toBeLessThan(before);
    // White stays white.
    for (const kind of ['PROTANOPIA', 'DEUTERANOPIA', 'TRITANOPIA', 'ACHROMATOPSIA'] as const) {
      const w = simulateVision(white, kind);
      expect(w.r).toBeCloseTo(1, 1);
      expect(visionFilterValues(kind).split(' ')).toHaveLength(20);
    }
  });

  it('has a View command for each, with one checked at a time', () => {
    const store = createEditorStore(createDocument('S'));
    runCommand(getCommand('view.simulate.tritanopia')!, { store, app });
    expect(viewModes.getState().simulation).toBe('TRITANOPIA');
    expect(getCommand('view.simulate.tritanopia')!.checked!(store.getState())).toBe(true);
    expect(getCommand('view.simulate.none')!.checked!(store.getState())).toBe(false);
    runCommand(getCommand('view.simulate.none')!, { store, app });
    expect(viewModes.getState().simulation).toBe('NONE');
  });
});

describe('selection commands', () => {
  function scene() {
    let doc = createDocument('Sel');
    const pageId = page(doc);
    const red = solidPaint({ r: 1, g: 0, b: 0 });
    const a = addLayer(doc, 'RECTANGLE', pageId, { x: 0, fills: [red] });
    doc = a.doc;
    const b = addLayer(doc, 'RECTANGLE', pageId, { x: 200, width: 30, fills: [red] });
    doc = b.doc;
    const c = addLayer(doc, 'ELLIPSE', pageId, { x: 400, fills: [red] });
    doc = c.doc;
    const f = addLayer(doc, 'FRAME', pageId, { x: 600 });
    doc = f.doc;
    const d = addLayer(doc, 'RECTANGLE', f.id, { x: 0, fills: [solidPaint({ r: 0, g: 0, b: 1 })] });
    doc = d.doc;
    return { doc, pageId, ids: { a: a.id, b: b.id, c: c.id, f: f.id, d: d.id } };
  }

  it('selects matching layers, ignoring position and size', () => {
    const { doc, pageId, ids } = scene();
    const store = createEditorStore(doc);
    store.getState().setSelection([ids.a]);
    runCommand(getCommand('edit.selectMatching')!, { store, app });
    expect(store.getState().selection.sort()).toEqual([ids.a, ids.b].sort());
    expect(matchSignature(doc.nodes[ids.a] as never)).toBe(matchSignature(doc.nodes[ids.b] as never));
    // Same fill reaches the ellipse too.
    expect(matchingLayers(doc, pageId, [ids.a], 'FILL').sort()).toEqual([ids.a, ids.b, ids.c].sort());
    expect(commandForKey({ code: 'KeyA', ctrlKey: true, metaKey: false, altKey: true, shiftKey: false })?.id).toBe('edit.selectMatching');
  });

  it('selects all frames, and the inverse', () => {
    const { doc, ids } = scene();
    const store = createEditorStore(doc);
    runCommand(getCommand('edit.selectAllFrames')!, { store, app });
    expect(store.getState().selection).toEqual([ids.f]);
    store.getState().setSelection([ids.a]);
    runCommand(getCommand('edit.selectInverse')!, { store, app });
    expect(store.getState().selection.sort()).toEqual([ids.b, ids.c, ids.f].sort());
  });

  it('pastes to replace, in the same parent, place and depth', () => {
    const { doc, ids } = scene();
    const store = createEditorStore(doc);
    clearClipboard();
    expect(getCommand('edit.pasteToReplace')!.enabled!(store.getState())).toBe(false);
    store.getState().setSelection([ids.c]);
    copySelection(store);
    store.getState().setSelection([ids.d]);
    pasteToReplace(store);
    const state = store.getState();
    expect(state.doc.nodes[ids.d]).toBeUndefined();
    const [made] = state.selection;
    const node = state.doc.nodes[made as NodeId];
    expect(node?.type).toBe('ELLIPSE');
    expect(node?.parentId).toBe(ids.f);
    expect(getChildIds(state.doc, ids.f)).toEqual([made]);
    store.getState().undo();
    expect(store.getState().doc.nodes[ids.d]).toBeDefined();
    clearClipboard();
  });

  it('rasterizes into an image rectangle in the layer’s place', () => {
    const { doc, ids } = scene();
    const out = replaceWithImage(doc, ids.b, 'abc', { x: 200, y: 0, width: 30, height: 100 });
    expect(out.doc.nodes[ids.b]).toBeUndefined();
    const node = out.doc.nodes[out.id!];
    expect(node).toMatchObject({ type: 'RECTANGLE', x: 200, width: 30, height: 100 });
    expect((node as { fills: { type: string; imageHash: string }[] }).fills[0]).toMatchObject({ type: 'IMAGE', imageHash: 'abc' });
    const pageId = page(doc);
    expect(getChildIds(out.doc, pageId).indexOf(out.id!)).toBe(getChildIds(doc, pageId).indexOf(ids.b));
  });
});

describe('Actions menu', () => {
  it('scores fuzzy matches, best first', () => {
    expect(fuzzyScore('zoom', 'Zoom to fit')).not.toBeNull();
    expect(fuzzyScore('ztf', 'Zoom to fit')).not.toBeNull();
    expect(fuzzyScore('xyz', 'Zoom to fit')).toBeNull();
    expect(fuzzyScore('zo', 'Zoom in')!).toBeGreaterThan(fuzzyScore('zo', 'Bring to front zoo')!);
  });

  it('indexes commands, components and pages, and runs them', () => {
    let doc = createDocument('A');
    const pageId = page(doc);
    const comp = addLayer(doc, 'FRAME', pageId, { name: 'Button', kind: 'COMPONENT' } as never);
    doc = comp.doc;
    const store = createEditorStore(doc);
    const entries = actionIndex({ store, app }, store.getState());
    expect(entries.some((e) => e.id === 'view.outline')).toBe(true);
    expect(entries.some((e) => e.id === 'help.actions')).toBe(false);
    expect(entries.some((e) => e.section === 'Pages')).toBe(true);
    const insert = searchActions(entries, 'insert button')[0];
    expect(insert?.label).toBe('Insert Button');
    insert!.run();
    const made = store.getState().selection[0] as NodeId;
    expect((store.getState().doc.nodes[made] as { kind: string }).kind).toBe('INSTANCE');
    // Keywords find commands by other names.
    expect(searchActions(entries, 'wireframe')[0]?.id).toBe('view.outline');
    expect(searchActions(entries, 'select match')[0]?.id).toBe('edit.selectMatching');
  });

  it('puts recent actions first and remembers five', () => {
    const storage = memoryStorage();
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'b']) rememberAction(id, storage);
    expect(loadRecentActions(storage)).toEqual(['b', 'f', 'e', 'd', 'c']);
    const entries = ['a', 'b', 'c'].map((id) => ({ id, label: id, section: 'X', disabled: false, run: () => undefined }));
    expect(searchActions(entries, '', ['c']).map((e) => e.id)).toEqual(['c', 'a', 'b']);
  });

  it('is Ctrl+K and in the Help menu; the new commands are in the menus', () => {
    expect(commandForKey({ code: 'KeyK', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })?.id).toBe('help.actions');
    let opened = false;
    const store = createEditorStore(createDocument('M'));
    runCommand(getCommand('help.actions')!, { store, app: { ...app, openActions: () => (opened = true) } });
    expect(opened).toBe(true);
    const labels = (items: ReturnType<typeof mainMenu>): string[] => items.flatMap((item) => (item.type === 'submenu' ? [item.label, ...labels(item.items)] : item.type === 'separator' ? [] : [item.label]));
    const all = labels(mainMenu({ store, app }, store.getState(), { renameFile: () => undefined }));
    for (const label of ['Actions…', 'Outline mode', 'Show / hide UI', 'Select matching layers', 'Paste to replace', 'Rasterize selection', 'Follow system theme', 'Enhanced contrast', 'Simulate deuteranopia (no green)']) expect(all).toContain(label);
    expect(layerMenu({ store, app }, store.getState()).some((item) => item.type !== 'separator' && item.type !== 'submenu' && item.label === 'Rasterize selection')).toBe(true);
    expect(canvasMenu({ store, app }, store.getState()).length).toBeGreaterThan(0);
  });
});

describe('view modes and theme', () => {
  it('toggles hide UI and outline mode by their shortcuts', () => {
    const store = createEditorStore(createDocument('V'));
    const hide = commandForKey({ code: 'Backslash', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })!;
    expect(hide.id).toBe('view.hideUI');
    runCommand(hide, { store, app });
    expect(viewModes.getState().hideUI).toBe(true);
    runCommand(hide, { store, app });
    expect(viewModes.getState().hideUI).toBe(false);
    const outline = commandForKey({ code: 'KeyY', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true })!;
    expect(outline.id).toBe('view.outline');
    runCommand(outline, { store, app });
    expect(viewModes.getState().outline).toBe(true);
    setViewModes({ outline: false });
  });

  it('draws outline mode as hairlines with no fills', () => {
    let doc = createDocument('O');
    const pageId = page(doc);
    doc = addLayer(doc, 'RECTANGLE', pageId, { fills: [solidPaint({ r: 1, g: 0, b: 0 })] }).doc;
    const calls: string[] = [];
    const target: Record<string, unknown> = {};
    const ctx = new Proxy(target, {
      get: (obj, prop: string) => (prop in obj ? obj[prop] : () => calls.push(`${prop}:${String(obj.fillStyle ?? '')}:${String(obj.strokeStyle ?? '')}`)),
      set: (obj, prop: string, value) => ((obj[prop] = value), true),
    }) as unknown as CanvasRenderingContext2D;
    const stats = renderScene(ctx, doc, pageId, { size: { width: 400, height: 300 }, dpr: 1, viewport: { x: 0, y: 0, zoom: 1 }, outline: true });
    expect(stats.drawn).toBe(1);
    expect(calls.filter((c) => c.startsWith('fill:'))).toEqual([]);
    expect(calls.some((c) => c.startsWith('stroke:'))).toBe(true);
    expect(target.lineWidth).toBe(1);
  });

  it('follows the system theme and contrast, and remembers the choice', () => {
    const fake = (matches: Record<string, boolean>): MatchMedia => (q) => ({ matches: matches[q] === true });
    expect(systemTheme(fake({ '(prefers-color-scheme: light)': true }))).toBe('light');
    expect(systemTheme(fake({}))).toBe('dark');
    expect(systemWantsContrast(fake({ '(prefers-contrast: more)': true }))).toBe(true);
    expect(systemWantsContrast(fake({ '(forced-colors: active)': true }))).toBe(true);
    let listeners = 0;
    const stop = watchSystemAppearance(() => undefined, () => ({ matches: false, addEventListener: () => void listeners++, removeEventListener: () => void listeners-- }) as never);
    expect(listeners).toBe(3);
    stop();
    expect(listeners).toBe(0);
    expect(enhancedContrast({ ...viewModes.getState(), contrast: 'AUTO', systemWantsContrast: true })).toBe(true);
    expect(enhancedContrast({ ...viewModes.getState(), contrast: 'STANDARD', systemWantsContrast: true })).toBe(false);
    const storage = memoryStorage();
    expect(loadPreferences(storage)).toMatchObject({ followSystemTheme: false, contrast: 'AUTO' });
    savePreferences({ followSystemTheme: true, contrast: 'MORE' }, storage);
    expect(loadPreferences(storage)).toEqual({ ...DEFAULT_PREFERENCES, followSystemTheme: true, contrast: 'MORE' });
  });

  it('colours the canvas overlays for the theme and contrast', () => {
    expect(overlayPalette('dark', false).accent).toBe('#0d99ff');
    expect(overlayPalette('light', false).accent).not.toBe('#0d99ff');
    expect(overlayPalette('light', true).lineScale).toBe(2);
    // The enhanced light accent passes AA against white.
    const hex = overlayPalette('light', true).accent;
    const rgb = { r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255 };
    expect(contrastRatio(rgb, white)).toBeGreaterThan(4.5);
  });
});
