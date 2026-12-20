// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addAnnotation, addAnnotationCategory, addLayer, addMeasurement, annotationCategoryList, createDocument, getPages, measurementsOn, patchNode, setDevStatus, type Document, type LayerPatch, type PageNode } from '../../core';
import { InteractionController, type PointerInput } from '../../engine/input/controller';
import { hitMeasurement, measurementLabelRect, renderOverlay } from '../../engine/render/overlay';
import { worldToScreen } from '../../engine/viewport';
import { ImageCache } from '../../engine/images/imageCache';
import { MemoryStorage } from '../../persistence/storage';
import { COMMANDS, type AppActions } from '../../state/commands';
import { createEditorStore, type EditorStore } from '../../state/editorStore';
import { EditorContext, type EditorContextValue } from '../editor/EditorContext';
import { CompareView } from '../versions/CompareView';
import type { VersionSource } from '../versions/source';
import { CURRENT, HANDOFF, versionsActions, versionsUi } from '../versions/state';
import { FocusMount } from './FocusView';
import { InspectPanel } from './InspectPanel';

/** Developer Mode's leftovers in the interface: the measure tool, the measurements in Inspect, categories, the focus view and comparing one frame. */

afterEach(() => {
  cleanup();
  versionsActions.reset();
});

const now = (store: EditorStore): Document => store.getState().doc;

function setup() {
  const store = createEditorStore(createDocument('Dev'));
  const pageId = (getPages(now(store))[0] as PageNode).id;
  let frame = '';
  let a = '';
  let b = '';
  store.getState().apply('Edit', (doc) => {
    const f = addLayer(doc, 'FRAME', pageId, { name: 'Screen', x: 0, y: 0, width: 400, height: 300 });
    const one = addLayer(f.doc, 'RECTANGLE', f.id, { name: 'A', x: 20, y: 40, width: 100, height: 50 });
    const two = addLayer(one.doc, 'RECTANGLE', f.id, { name: 'B', x: 180, y: 60, width: 80, height: 100 });
    frame = f.id;
    a = one.id;
    b = two.id;
    return two.doc;
  });
  store.getState().setCanvasSize({ width: 800, height: 600 });
  store.getState().setViewport({ x: -50, y: -50, zoom: 1 });
  return { store, pageId, frame, a, b };
}

function mount(store: EditorStore, children: React.ReactNode): void {
  const value: EditorContextValue = { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
  render(<EditorContext.Provider value={value}>{children}</EditorContext.Provider>);
}

const run = (store: EditorStore, id: string, app?: Partial<AppActions>): void => COMMANDS.find((command) => command.id === id)!.run({ store, app: { cancelInteraction: () => false, ...app } } as never);

describe('the measure tool on the canvas', () => {
  const at = (store: EditorStore, x: number, y: number): PointerInput => {
    const p = worldToScreen(store.getState().viewport, { x, y });
    return { x: p.x, y: p.y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1 };
  };

  it('turns on with Shift+M, drags a measurement from an edge to another, moves its line, and deletes it', () => {
    const c = setup();
    const renders: number[] = [];
    const controller = new InteractionController(c.store, { requestRender: () => renders.push(1), setCursor: () => undefined });
    // Shift+M is the shape builder's key in Design mode and the measure tool's in Developer Mode.
    const shiftM = COMMANDS.find((entry) => entry.keys?.some((key) => key.code === 'KeyM' && key.shift && !key.ctrl && !key.alt))!;
    expect(shiftM.id).toBe('tool.shapeBuilder');
    c.store.getState().setRightTab('inspect');
    run(c.store, shiftM.id);
    expect(c.store.getState().measuring).toBe(true);
    expect(c.store.getState().tool).toBe('move');
    run(c.store, 'view.measure');
    run(c.store, 'view.measure');
    expect(c.store.getState().measuring).toBe(true);
    expect(c.store.getState().rightTab).toBe('inspect');

    // Hovering near A's right edge lights it.
    controller.pointerMove(at(c.store, 117, 60));
    expect(controller.measureHover).toEqual({ nodeId: c.a, side: 'RIGHT' });
    // Down there, over to near B's left edge, up.
    controller.pointerDown(at(c.store, 117, 60));
    controller.pointerMove(at(c.store, 185, 100));
    expect(controller.measuring).toMatchObject({ start: { nodeId: c.a, side: 'RIGHT' }, end: { nodeId: c.b, side: 'LEFT' } });
    controller.pointerUp(at(c.store, 185, 100));
    const [made] = measurementsOn(now(c.store), c.pageId);
    expect(made).toMatchObject({ value: 60, measurement: { start: { nodeId: c.a, side: 'RIGHT' }, end: { nodeId: c.b, side: 'LEFT' } } });
    expect(c.store.getState().selectedMeasurement).toBe(made!.measurement.id);
    expect(c.store.getState().undoStack.at(-1)?.label).toBe('Add measurement');

    // Its label is under the pointer: dragging it moves the line down, as one undo step.
    const middle = made!.middle;
    expect(hitMeasurement(now(c.store), c.pageId, c.store.getState().viewport, worldToScreen(c.store.getState().viewport, middle))).toBe(made!.measurement.id);
    controller.pointerDown(at(c.store, middle.x, middle.y));
    controller.pointerMove(at(c.store, middle.x, middle.y + 30));
    controller.pointerUp(at(c.store, middle.x, middle.y + 30));
    expect(measurementsOn(now(c.store), c.pageId)[0]?.measurement.offset).toBe(30);
    expect(c.store.getState().undoStack.at(-1)?.label).toBe('Move measurement');

    // Delete takes away the selected measurement, not the layers.
    run(c.store, 'edit.delete');
    expect(measurementsOn(now(c.store), c.pageId)).toEqual([]);
    expect(now(c.store).nodes[c.a]).toBeDefined();

    // Escape: out of the measure tool; leaving Developer Mode also puts it down.
    run(c.store, 'edit.deselect');
    expect(c.store.getState().measuring).toBe(false);
    run(c.store, 'view.measure');
    c.store.getState().setRightTab('design');
    expect(c.store.getState().measuring).toBe(false);
  });

  it('makes nothing when the drag ends on no layer or on the edge it started from', () => {
    const c = setup();
    const controller = new InteractionController(c.store, { requestRender: () => undefined, setCursor: () => undefined });
    c.store.getState().setMeasuring(true);
    controller.pointerDown(at(c.store, 117, 60));
    controller.pointerMove(at(c.store, 1000, 1000));
    controller.pointerUp(at(c.store, 1000, 1000));
    controller.pointerDown(at(c.store, 117, 60));
    controller.pointerMove(at(c.store, 118, 70));
    controller.pointerUp(at(c.store, 118, 70));
    expect(measurementsOn(now(c.store), c.pageId)).toEqual([]);
  });

  it('draws kept measurements, the lit edge and notes in their category’s colour', () => {
    const c = setup();
    c.store.getState().apply('Measure', (doc) => addMeasurement(doc, { nodeId: c.a, side: 'RIGHT' }, { nodeId: c.b, side: 'LEFT' })!.doc);
    c.store.getState().apply('Note', (doc) => addAnnotationCategory(doc, 'Motion', '#ffeb3b')!.doc);
    const motion = annotationCategoryList(now(c.store)).at(-1)!.id;
    c.store.getState().apply('Note', (doc) => addAnnotation(doc, c.b, 'Bounce', { category: motion })!.doc);
    const texts: unknown[][] = [];
    const fills: string[] = [];
    const target: Record<string, unknown> = {};
    const ctx = new Proxy(target, {
      get(obj, prop: string) {
        if (prop in obj) return obj[prop];
        if (prop === 'measureText') return () => ({ width: 20 });
        return (...args: unknown[]) => {
          if (prop === 'fillText') texts.push(args);
          if (prop === 'fill') fills.push(String(obj.fillStyle));
        };
      },
      set(obj, prop: string, value) {
        obj[prop] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const state = c.store.getState();
    renderOverlay(ctx, {
      doc: state.doc,
      pageId: state.pageId,
      viewport: { x: 0, y: 0, zoom: 1 },
      size: state.canvasSize,
      dpr: 1,
      selection: [],
      hoveredId: null,
      marquee: null,
      showHandles: false,
      inspect: true,
      measure: { selected: null, hover: { nodeId: c.a, side: 'RIGHT' }, pending: null },
    });
    // The number in the middle of the line from 120 to 180 at y = 75; the note's pin in yellow with dark text.
    expect(texts).toContainEqual(['60', 150, 75.5]);
    expect(fills).toContain('#f24e9b');
    expect(fills).toContain('#ffeb3b');
    expect(texts).toContainEqual(['1', 260, 60.5]);
  });

  it('places the label in the middle of the line on screen', () => {
    const c = setup();
    const doc = addMeasurement(now(c.store), { nodeId: c.a, side: 'RIGHT' }, { nodeId: c.b, side: 'LEFT' })!.doc;
    const geometry = measurementsOn(doc, c.pageId)[0]!;
    const rect = measurementLabelRect(geometry, { x: 0, y: 0, zoom: 2 });
    expect(rect.x + rect.width / 2).toBe(300);
    expect(rect.y + rect.height / 2).toBe(150);
  });
});

describe('measurements in Inspect', () => {
  it('lists a layer’s measurements, edits their text and offset, and deletes them', () => {
    const c = setup();
    c.store.getState().apply('Measure', (doc) => addMeasurement(doc, { nodeId: c.a, side: 'RIGHT' }, { nodeId: c.b, side: 'LEFT' })!.doc);
    c.store.getState().setRightTab('inspect');
    c.store.getState().setSelection([c.a]);
    mount(c.store, <InspectPanel />);
    const list = screen.getByRole('list', { name: 'Measurements' });
    expect(within(list).getByText('A right → B left: 60')).toBeTruthy();
    const text = screen.getByLabelText('Text of measurement 1');
    fireEvent.change(text, { target: { value: 'Gutter' } });
    fireEvent.blur(text);
    expect(measurementsOn(now(c.store), c.pageId)[0]?.label).toBe('Gutter');
    expect(within(screen.getByRole('list', { name: 'Measurements' })).getByText('A right → B left: Gutter (60)')).toBeTruthy();
    const offset = screen.getByLabelText('Offset of measurement 1');
    fireEvent.change(offset, { target: { value: '-12' } });
    fireEvent.blur(offset);
    expect(measurementsOn(now(c.store), c.pageId)[0]?.measurement.offset).toBe(-12);
    // The Measure button is the tool.
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    expect(c.store.getState().measuring).toBe(true);
    fireEvent.click(screen.getByLabelText('Delete measurement 1'));
    expect(measurementsOn(now(c.store), c.pageId)).toEqual([]);
  });

  it('shows the measurement selected on the canvas above the rest, and lists the page’s', () => {
    const c = setup();
    let id = '';
    c.store.getState().apply('Measure', (doc) => {
      const out = addMeasurement(doc, { nodeId: c.a, side: 'TOP' }, { nodeId: c.b, side: 'TOP' })!;
      id = out.id;
      return out.doc;
    });
    c.store.getState().setRightTab('inspect');
    mount(c.store, <InspectPanel />);
    expect(within(screen.getByRole('region', { name: 'Measurements on this page' })).getByText('A top → B top: 20')).toBeTruthy();
    act(() => c.store.getState().setSelectedMeasurement(id));
    const section = screen.getByRole('region', { name: 'Measurement' });
    expect(within(section).getByText('A top → B top: 20')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Delete the selected measurement'));
    expect(measurementsOn(now(c.store), c.pageId)).toEqual([]);
    expect(c.store.getState().selectedMeasurement).toBeNull();
  });
});

describe('annotation categories in Inspect', () => {
  it('makes, renames, recolours and deletes categories, which the filters and the note menus offer', () => {
    const c = setup();
    c.store.getState().setRightTab('inspect');
    mount(c.store, <InspectPanel />);
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Motion' } });
    fireEvent.change(screen.getByLabelText('Colour of the new category'), { target: { value: '#14b8a6' } });
    fireEvent.click(within(screen.getByRole('region', { name: 'Annotations on this page' })).getByRole('button', { name: 'Add' }));
    const motion = annotationCategoryList(now(c.store)).find((category) => category.label === 'Motion')!;
    expect(motion.color).toBe('#14b8a6');
    expect(within(screen.getByRole('group', { name: 'Annotation categories' })).getByRole('button', { name: 'Motion' })).toBeTruthy();

    const name = screen.getByLabelText('Name of Motion');
    fireEvent.change(name, { target: { value: 'Animation' } });
    fireEvent.blur(name);
    fireEvent.change(screen.getByLabelText('Colour of Animation'), { target: { value: '#000000' } });
    expect(annotationCategoryList(now(c.store)).find((category) => category.id === motion.id)).toEqual({ id: motion.id, label: 'Animation', color: '#000000' });

    // Filtering by it: off, then on again (all shown means no filter).
    const filter = within(screen.getByRole('group', { name: 'Annotation categories' })).getByRole('button', { name: 'Animation' });
    fireEvent.click(filter);
    expect(c.store.getState().annotationCategories).not.toContain(motion.id);
    fireEvent.click(filter);
    expect(c.store.getState().annotationCategories).toBeNull();

    // A layer's notes can have it.
    act(() => c.store.getState().setSelection([c.a]));
    const options = within(screen.getByLabelText('Category of the new annotation')).getAllByRole('option').map((option) => option.textContent);
    expect(options).toContain('Animation');
    act(() => c.store.getState().setSelection([]));

    fireEvent.click(screen.getByLabelText('Delete category Content'));
    expect(annotationCategoryList(now(c.store)).map((category) => category.label)).toEqual(['Development', 'Interaction', 'Accessibility', 'Animation']);
  });
});

describe('the focus view', () => {
  it('opens a frame on its own, tries it at other widths, sets its status, and goes back', () => {
    const c = setup();
    c.store.getState().setRightTab('inspect');
    c.store.getState().setSelection([c.frame]);
    mount(
      c.store,
      <>
        <InspectPanel />
        <FocusMount />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open in focus view' }));
    const dialog = screen.getByRole('dialog', { name: 'Focus view: Screen' });
    expect(within(dialog).getByLabelText('Screen at 400 wide')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mobile 375' }));
    expect(within(dialog).getByLabelText('Screen at 375 wide')).toBeTruthy();
    expect(within(dialog).getByText('A preview: the file is not changed.')).toBeTruthy();
    expect(now(c.store).nodes[c.frame]).toMatchObject({ width: 400 });
    // The code is written for the preview.
    expect(within(dialog).getByLabelText(/code in the focus view/).textContent).toContain('375px');
    const width = within(dialog).getByLabelText('Preview width');
    fireEvent.change(width, { target: { value: '1000' } });
    fireEvent.keyDown(width, { key: 'Enter' });
    expect(within(dialog).getByLabelText('Screen at 1000 wide')).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText('Development status'), { target: { value: 'READY' } });
    expect(now(c.store).nodes[c.frame]).toMatchObject({ devStatus: 'READY' });
    expect(within(dialog).getByText('Nothing has changed since it was marked ready.')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Compare changes' }));
    expect(versionsUi.getState().compare).toEqual({ a: HANDOFF, b: CURRENT, scope: c.frame });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(c.store.getState().focusId).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens from the ready-for-development list and from the View command, and shows notes and changes', () => {
    const c = setup();
    c.store.getState().apply('Ready', (doc) => setDevStatus(doc, [c.frame], 'READY'));
    c.store.getState().apply('Edit', (doc) => patchNode(doc, c.a, { width: 140 } as LayerPatch));
    c.store.getState().setRightTab('inspect');
    mount(
      c.store,
      <>
        <InspectPanel />
        <FocusMount />
      </>,
    );
    fireEvent.click(screen.getByLabelText('Open Screen in focus view'));
    const dialog = screen.getByRole('dialog', { name: 'Focus view: Screen' });
    expect(within(dialog).getByLabelText('Development status')).toHaveProperty('value', 'CHANGED');
    expect(within(within(dialog).getByRole('list', { name: 'Changed layers' })).getByText('width: 100 → 140')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Inspect on page' }));
    expect(c.store.getState().selection).toEqual([c.frame]);
    expect(c.store.getState().focusId).toBeNull();
    act(() => run(c.store, 'view.focus'));
    expect(c.store.getState().focusId).toBe(c.frame);
  });
});

describe('comparing one frame', () => {
  const source: VersionSource = {
    kind: 'local',
    list: async () => [],
    content: async () => createDocument('Old'),
    create: async () => {
      throw new Error('no');
    },
    update: async () => {
      throw new Error('no');
    },
    remove: async () => undefined,
    restore: async () => '',
  };

  it('compares the frame as it was when marked ready with now: only its layers, side by side or overlaid', async () => {
    const c = setup();
    let other = '';
    c.store.getState().apply('Edit', (doc) => {
      const out = addLayer(doc, 'FRAME', c.pageId, { name: 'Elsewhere', x: 600, y: 0, width: 100, height: 100 });
      other = out.id;
      return out.doc;
    });
    c.store.getState().apply('Ready', (doc) => setDevStatus(doc, [c.frame], 'READY'));
    c.store.getState().apply('Edit', (doc) => patchNode(patchNode(doc, c.a, { width: 140 } as LayerPatch), other, { width: 300 } as LayerPatch));
    render(<CompareView source={source} current={now(c.store)} initial={{ a: HANDOFF, b: CURRENT, scope: c.frame }} onClose={() => undefined} />);
    const dialog = screen.getByRole('dialog', { name: 'Compare changes to Screen' });
    expect(within(dialog).getByText('Compare changes: Screen')).toBeTruthy();
    expect((within(dialog).getByLabelText('Older side') as HTMLSelectElement).value).toBe(HANDOFF);
    const changes = within(dialog).getByRole('list', { name: 'Differences' });
    // A changed; the frame elsewhere on the page changed too, but is not in this frame, so it is left out.
    expect(within(changes).getByText('A')).toBeTruthy();
    expect(within(changes).queryByText('Elsewhere')).toBeNull();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Overlay' }));
    expect(within(dialog).getByLabelText('Show the newer side')).toBeTruthy();
    expect(within(dialog).getByRole('region', { name: 'Overlay' })).toBeTruthy();
  });
});
