import { describe, expect, it } from 'vitest';
import {
  addAnnotation,
  addAnnotationCategory,
  addAutoLayout,
  addLayer,
  addMeasurement,
  addPage,
  annotationCategoryList,
  annotationCategoryOf,
  annotationColor,
  annotationsOn,
  approximateMeasurer,
  bindVariable,
  canFocus,
  createCollection,
  createDocument,
  createVariable,
  describeMeasurement,
  diffDocuments,
  focusModeChoices,
  focusPreviewDocument,
  getLayer,
  getPages,
  measurementAt,
  measurementById,
  measurementGeometry,
  measurementsOf,
  measurementsOn,
  moveAnnotationCategory,
  nearestSide,
  patchNode,
  rangeCssFor,
  removeAnnotationCategory,
  removeMeasurement,
  repairDocument,
  setDevStatus,
  setVariableValue,
  solidPaint,
  updateAnnotationCategory,
  updateMeasurement,
  addMode,
  type Document,
  type FrameNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type PageNode,
  type TextNode,
} from './core';
import { htmlFor, htmlPageFor, textRuns } from './core/dev/screen';
import { reactFor } from './core';
import { createEditorStore, type EditorStore } from './state/editorStore';

/**
 * Developer Mode's leftovers: measurements kept in the file, custom
 * annotation categories, the focus view's preview (other widths and modes),
 * and whole-frame HTML with spans for text styled in stretches.
 */

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);

function add(store: EditorStore, type: LayerType, parentId: NodeId, props: LayerPatch): NodeId {
  let id = '';
  act(store, (doc) => {
    const out = addLayer(doc, type, parentId, props);
    id = out.id;
    return out.doc;
  });
  return id;
}

function scene() {
  const store = createEditorStore(createDocument('Leftovers'));
  const pageId = (getPages(now(store))[0] as PageNode).id;
  const frame = add(store, 'FRAME', pageId, { name: 'Screen', x: 0, y: 0, width: 400, height: 300 });
  const a = add(store, 'RECTANGLE', frame, { name: 'A', x: 20, y: 40, width: 100, height: 50 });
  const b = add(store, 'RECTANGLE', frame, { name: 'B', x: 180, y: 60, width: 80, height: 100 });
  return { store, pageId, frame, a, b };
}

describe('kept measurements', () => {
  it('measures between parallel edges, stays live, and is kept with the page', () => {
    const c = scene();
    let id = '';
    act(c.store, (doc) => {
      const out = addMeasurement(doc, { nodeId: c.a, side: 'RIGHT' }, { nodeId: c.b, side: 'LEFT' });
      id = out!.id;
      return out!.doc;
    });
    const page = now(c.store).nodes[c.pageId] as PageNode;
    expect(page.measurements).toEqual([{ id, start: { nodeId: c.a, side: 'RIGHT' }, end: { nodeId: c.b, side: 'LEFT' }, offset: 0 }]);
    const [geometry] = measurementsOn(now(c.store), c.pageId);
    // 120 to 180, along x, through the middle of where A (40..90) and B (60..160) overlap: 75.
    expect(geometry).toMatchObject({ axis: 'X', value: 60, label: '60', from: { x: 120, y: 75 }, to: { x: 180, y: 75 }, extensions: [] });
    // Live: B moved, the number follows.
    act(c.store, (doc) => patchNode(doc, c.b, { x: 200 } as LayerPatch));
    expect(measurementsOn(now(c.store), c.pageId)[0]?.value).toBe(80);
    expect(measurementsOf(now(c.store), c.b)).toHaveLength(1);
    expect(measurementsOf(now(c.store), c.frame)).toHaveLength(0);
    expect(describeMeasurement(now(c.store), measurementsOn(now(c.store), c.pageId)[0]!)).toBe('A right → B left: 80');
    // Through a save and a reload.
    const reread = repairDocument(JSON.parse(JSON.stringify(now(c.store)))).doc;
    expect((reread.nodes[c.pageId] as PageNode).measurements).toEqual((now(c.store).nodes[c.pageId] as PageNode).measurements);
    // Undo takes it away with the step that made it.
    c.store.getState().undo();
    c.store.getState().undo();
    expect((now(c.store).nodes[c.pageId] as PageNode).measurements).toBeUndefined();
  });

  it('refuses edges that are not parallel, the same edge twice, and layers on different pages', () => {
    const c = scene();
    const doc = now(c.store);
    expect(addMeasurement(doc, { nodeId: c.a, side: 'RIGHT' }, { nodeId: c.b, side: 'TOP' })).toBeNull();
    expect(addMeasurement(doc, { nodeId: c.a, side: 'TOP' }, { nodeId: c.a, side: 'TOP' })).toBeNull();
    const other = addPage(doc, 'Two');
    const lone = addLayer(other.doc, 'RECTANGLE', other.id, { x: 0, y: 0, width: 10, height: 10 });
    expect(addMeasurement(lone.doc, { nodeId: c.a, side: 'LEFT' }, { nodeId: lone.id, side: 'LEFT' })).toBeNull();
    // A layer's own height: top to bottom of the same layer.
    const own = addMeasurement(doc, { nodeId: c.b, side: 'TOP' }, { nodeId: c.b, side: 'BOTTOM' })!;
    expect(measurementsOn(own.doc, c.pageId)[0]).toMatchObject({ axis: 'Y', value: 100 });
  });

  it('carries edges to a line moved off them, gives it its own text, and deletes it', () => {
    const c = scene();
    const made = addMeasurement(now(c.store), { nodeId: c.a, side: 'TOP' }, { nodeId: c.b, side: 'TOP' })!;
    let doc = updateMeasurement(made.doc, made.id, { offset: 200, freeText: 'Baseline' });
    const geometry = measurementGeometry(doc, measurementById(doc, made.id)!)!;
    // Down from 40 to 60 at x = (20..120 overlapping 180..260: none, so between middles 70 and 220 = 145) + 200 = 345.
    expect(geometry).toMatchObject({ axis: 'Y', value: 20, label: 'Baseline', from: { x: 345, y: 40 }, to: { x: 345, y: 60 } });
    // Both edges end before the line: each is carried on to it, dashed.
    expect(geometry.extensions).toEqual([
      { from: { x: 120, y: 40 }, to: { x: 345, y: 40 } },
      { from: { x: 260, y: 60 }, to: { x: 345, y: 60 } },
    ]);
    expect(measurementAt(doc, c.pageId, { x: 345, y: 50 }, 2)).toBe(made.id);
    expect(measurementAt(doc, c.pageId, { x: 300, y: 50 }, 2)).toBeNull();
    doc = updateMeasurement(doc, made.id, { freeText: null });
    expect(measurementById(doc, made.id)?.freeText).toBeUndefined();
    doc = removeMeasurement(doc, made.id);
    expect((doc.nodes[c.pageId] as PageNode).measurements).toBeUndefined();
  });

  it('hides a measurement whose layer is gone, and brings it back when the layer comes back', () => {
    const c = scene();
    act(c.store, (doc) => addMeasurement(doc, { nodeId: c.a, side: 'LEFT' }, { nodeId: c.b, side: 'RIGHT' })!.doc);
    c.store.getState().setSelection([c.b]);
    act(c.store, (doc) => ({ ...doc, nodes: Object.fromEntries(Object.entries(doc.nodes).filter(([id]) => id !== c.b)) }));
    expect(measurementsOn(now(c.store), c.pageId)).toEqual([]);
    c.store.getState().undo();
    expect(measurementsOn(now(c.store), c.pageId)).toHaveLength(1);
  });

  it('finds the nearest edge of a layer to a point, on either axis or one', () => {
    const c = scene();
    const doc = now(c.store);
    expect(nearestSide(doc, c.a, { x: 22, y: 70 })).toBe('LEFT');
    expect(nearestSide(doc, c.a, { x: 70, y: 88 })).toBe('BOTTOM');
    expect(nearestSide(doc, c.a, { x: 70, y: 88 }, 'X')).toBe('LEFT');
  });

  it('repairs what a file says about measurements: bad ones are dropped, the schema stays', () => {
    const c = scene();
    const raw = JSON.parse(JSON.stringify(now(c.store)));
    raw.nodes[c.pageId].measurements = [
      { id: 'm1', start: { nodeId: c.a, side: 'LEFT' }, end: { nodeId: c.b, side: 'RIGHT' }, offset: 'x', freeText: 'Gutter' },
      { id: 'm2', start: { nodeId: c.a, side: 'LEFT' }, end: { nodeId: c.b, side: 'TOP' }, offset: 0 },
      { id: 'm1', start: { nodeId: c.a, side: 'TOP' }, end: { nodeId: c.b, side: 'TOP' }, offset: 0 },
      { start: { nodeId: c.a, side: 'TOP' }, end: { nodeId: c.b, side: 'TOP' } },
      { id: 'm3', start: { nodeId: c.a, side: 'MIDDLE' }, end: { nodeId: c.b, side: 'TOP' } },
    ];
    const page = repairDocument(raw).doc.nodes[c.pageId] as PageNode;
    expect(page.measurements).toEqual([{ id: 'm1', start: { nodeId: c.a, side: 'LEFT' }, end: { nodeId: c.b, side: 'RIGHT' }, offset: 0, freeText: 'Gutter' }]);
  });
});

describe('custom annotation categories', () => {
  it('starts with the four built in and makes, renames, recolours, moves and deletes categories, kept on every page', () => {
    const c = scene();
    act(c.store, (doc) => addPage(doc, 'Second').doc);
    expect(annotationCategoryList(now(c.store)).map((category) => category.label)).toEqual(['Development', 'Interaction', 'Accessibility', 'Content']);
    let motion = '';
    act(c.store, (doc) => {
      const out = addAnnotationCategory(doc, '  Motion ', '#0EA5E9')!;
      motion = out.id;
      return out.doc;
    });
    expect(addAnnotationCategory(now(c.store), ' ', '#000000')).toBeNull();
    expect(addAnnotationCategory(now(c.store), 'Bad', 'blue')).toBeNull();
    const list = annotationCategoryList(now(c.store));
    expect(list.at(-1)).toEqual({ id: motion, label: 'Motion', color: '#0ea5e9' });
    // Every page has the same list, so it survives the first page being deleted or moved.
    for (const page of getPages(now(c.store))) expect(page.annotationCategories).toEqual(list);
    act(c.store, (doc) => updateAnnotationCategory(doc, 'CONTENT', { label: 'Copy', color: '#112233' }));
    expect(annotationCategoryOf(now(c.store), 'CONTENT')).toEqual({ id: 'CONTENT', label: 'Copy', color: '#112233' });
    act(c.store, (doc) => moveAnnotationCategory(doc, motion, 0));
    expect(annotationCategoryList(now(c.store))[0]?.id).toBe(motion);

    // Notes use it: filtered, coloured; deleting it leaves the notes without one.
    let note = '';
    act(c.store, (doc) => {
      const out = addAnnotation(doc, c.a, 'Eases in', { category: motion })!;
      note = out.id;
      return out.doc;
    });
    act(c.store, (doc) => addAnnotation(doc, c.b, 'Plain')!.doc);
    expect(annotationsOn(now(c.store), c.pageId, [motion]).map((placed) => placed.annotation.text)).toEqual(['Eases in']);
    expect(annotationColor(now(c.store), getLayer(now(c.store), c.a)!.annotations[0]!)).toBe('#0ea5e9');
    act(c.store, (doc) => removeAnnotationCategory(doc, motion));
    expect(annotationCategoryOf(now(c.store), motion)).toBeNull();
    expect(getLayer(now(c.store), c.a)?.annotations[0]).toEqual({ id: note, text: 'Eases in' });
    expect(annotationColor(now(c.store), getLayer(now(c.store), c.a)!.annotations[0]!)).toBe('#f59e0b');
    // A built-in one can be deleted too, and undo brings it and its notes back.
    act(c.store, (doc) => setCategoryOfNotes(doc, c.b, 'ACCESSIBILITY'));
    c.store.getState().undo();
    c.store.getState().undo();
    expect(annotationCategoryOf(now(c.store), motion)?.label).toBe('Motion');
    expect(getLayer(now(c.store), c.a)?.annotations[0]?.category).toBe(motion);
  });

  it('repairs the list a file keeps: ids unique, colours #rrggbb, names present', () => {
    const c = scene();
    const raw = JSON.parse(JSON.stringify(now(c.store)));
    raw.nodes[c.pageId].annotationCategories = [{ id: 'DEVELOPMENT', label: 'Dev', color: '#ABCDEF' }, { id: 'x', label: '', color: 'red' }, { id: 'DEVELOPMENT', label: 'Again', color: '#000000' }, { label: 'No id' }];
    expect(annotationCategoryList(repairDocument(raw).doc)).toEqual([
      { id: 'DEVELOPMENT', label: 'Dev', color: '#abcdef' },
      { id: 'x', label: 'Category', color: '#6b7280' },
    ]);
  });

  it('is part of what an undo step and a shared change carry (a change to the page)', () => {
    const c = scene();
    const before = now(c.store);
    const after = addAnnotationCategory(before, 'Motion', '#123456')!.doc;
    const patch = diffDocuments(before, after);
    expect(Object.keys(patch?.nodes ?? {})).toEqual([c.pageId]);
  });
});

/** Gives every note of a layer a category. */
function setCategoryOfNotes(doc: Document, layerId: NodeId, category: string): Document {
  const layer = getLayer(doc, layerId)!;
  return patchNode(doc, layerId, { annotations: layer.annotations.map((annotation) => ({ ...annotation, category })) } as LayerPatch);
}

describe('the focus view preview', () => {
  it('tries a frame at another width, its children following their constraints and its layout, without changing the file', () => {
    const c = scene();
    act(c.store, (doc) => patchNode(doc, c.b, { constraints: { horizontal: 'MAX', vertical: 'MIN' } } as LayerPatch));
    const doc = now(c.store);
    const preview = focusPreviewDocument(doc, c.frame, { width: 800 }, approximateMeasurer);
    expect(getLayer(preview, c.frame)?.width).toBe(800);
    // B kept its distance to the right edge: 400 - 260 = 140, so at 800 it starts at 580.
    expect(getLayer(preview, c.b)?.x).toBe(580);
    expect(getLayer(now(c.store), c.frame)?.width).toBe(400);
    expect(focusPreviewDocument(doc, c.frame, {}, approximateMeasurer)).toBe(doc);
    expect(focusPreviewDocument(doc, c.frame, { width: 400 }, approximateMeasurer)).toBe(doc);
  });

  it('lays out an Auto Layout frame again at the width tried', () => {
    const c = scene();
    act(c.store, (doc) => addAutoLayout(doc, [c.frame])?.doc ?? doc);
    act(c.store, (doc) => patchNode(doc, c.frame, { layoutSizingHorizontal: 'FIXED', width: 400 } as LayerPatch));
    act(c.store, (doc) => patchNode(doc, c.a, { layoutSizingHorizontal: 'FILL' } as LayerPatch));
    const before = getLayer(now(c.store), c.a)!.width;
    const preview = focusPreviewDocument(now(c.store), c.frame, { width: (getLayer(now(c.store), c.frame)!.width) + 300 }, approximateMeasurer);
    expect(getLayer(preview, c.a)!.width).toBe(before + 300);
  });

  it('shows the frame in another mode of a collection (dark, say)', () => {
    const c = scene();
    let collection = '';
    let variable = '';
    act(c.store, (doc) => {
      const made = createCollection(doc, 'Theme');
      collection = made.id;
      return made.doc;
    });
    act(c.store, (doc) => addMode(doc, collection, 'Dark')?.doc ?? doc);
    const [light, dark] = (now(c.store).variableCollections[collection] as { modes: { id: string }[] }).modes as [{ id: string }, { id: string }];
    act(c.store, (doc) => {
      const made = createVariable(doc, collection, 'COLOR', 'Surface', { r: 1, g: 1, b: 1, a: 1 })!;
      variable = made.id;
      return made.doc;
    });
    act(c.store, (doc) => setVariableValue(doc, variable, dark.id, { r: 0, g: 0, b: 0, a: 1 }));
    act(c.store, (doc) => patchNode(doc, c.frame, { fills: [solidPaint({ r: 1, g: 1, b: 1 })] } as LayerPatch));
    act(c.store, (doc) => bindVariable(doc, [c.frame], 'fills.0', variable));
    const choices = focusModeChoices(now(c.store), c.frame);
    expect(choices).toEqual([{ collectionId: collection, name: 'Theme', modes: [{ id: light.id, name: expect.any(String) }, { id: dark.id, name: 'Dark' }], current: light.id }]);
    const preview = focusPreviewDocument(now(c.store), c.frame, { modes: { [collection]: dark.id } }, approximateMeasurer);
    const fill = (getLayer(preview, c.frame) as FrameNode).fills[0];
    expect(fill?.type === 'SOLID' && fill.color).toEqual({ r: 0, g: 0, b: 0 });
    expect(getLayer(now(c.store), c.frame)?.variableModes).toEqual({});
  });

  it('opens frames and anything marked for development', () => {
    const c = scene();
    expect(canFocus(now(c.store), c.frame)).toBe(true);
    expect(canFocus(now(c.store), c.a)).toBe(false);
    act(c.store, (doc) => setDevStatus(doc, [c.a], 'READY'));
    expect(canFocus(now(c.store), c.a)).toBe(true);
  });
});

describe('whole-frame HTML for text styled in stretches', () => {
  function textScene() {
    const c = scene();
    const text = add(c.store, 'TEXT', c.frame, { name: 'Copy', x: 10, y: 200, characters: 'Hello bold red world', fontFamily: 'Inter', fontSize: 16 } as LayerPatch);
    act(c.store, (doc) =>
      patchNode(doc, text, {
        styleRanges: [
          { start: 6, end: 10, fontWeight: 700 },
          { start: 11, end: 14, color: { r: 1, g: 0, b: 0 }, italic: true },
          { start: 15, end: 20, hyperlink: 'https://example.com/?a=1&b=2', textDecoration: 'UNDERLINE' },
        ],
      } as LayerPatch),
    );
    return { ...c, text };
  }

  it('writes a span for each stretch with what it changes, and an anchor for a link', () => {
    const c = textScene();
    const node = getLayer(now(c.store), c.text) as TextNode;
    expect(textRuns(node).map((run) => [run.text, run.declarations, run.href])).toEqual([
      ['Hello ', [], null],
      ['bold', ['font-weight: 700;'], null],
      [' ', [], null],
      ['red', ['color: #FF0000;', 'font-style: italic;'], null],
      [' ', [], null],
      ['world', ['text-decoration: underline;'], 'https://example.com/?a=1&b=2'],
    ]);
    const { html, css } = htmlFor(now(c.store), c.frame);
    expect(html).toContain('<p class="copy">Hello <span class="copy-span">bold</span> <span class="copy-span-2">red</span> <a class="copy-span-3" href="https://example.com/?a=1&amp;b=2">world</a></p>');
    expect(css).toContain('.copy-span {\n  font-weight: 700;\n}');
    expect(css).toContain('.copy-span-2 {\n  color: #FF0000;\n  font-style: italic;\n}');
    expect(htmlPageFor(now(c.store), c.frame)).toContain('<style>');
  });

  it('shares a class between stretches styled alike, and leaves text styled all alike as it was', () => {
    const c = scene();
    const text = add(c.store, 'TEXT', c.frame, { name: 'Copy', x: 10, y: 200, characters: 'a b c' } as LayerPatch);
    expect(htmlFor(now(c.store), c.frame).html).toContain('<p class="copy">a b c</p>');
    act(c.store, (doc) => patchNode(doc, text, { styleRanges: [{ start: 0, end: 1, fontWeight: 700 }, { start: 4, end: 5, fontWeight: 700 }] } as LayerPatch));
    const { html, css } = htmlFor(now(c.store), c.frame);
    expect(html).toContain('<p class="copy"><span class="copy-span">a</span> b <span class="copy-span">c</span></p>');
    expect(css.match(/\.copy-span \{/g)).toHaveLength(1);
  });

  it('refuses links that could run, and writes JSX for React', () => {
    const c = scene();
    const text = add(c.store, 'TEXT', c.frame, { name: 'Copy', x: 10, y: 200, characters: 'tap here' } as LayerPatch);
    act(c.store, (doc) => patchNode(doc, text, { styleRanges: [{ start: 4, end: 8, hyperlink: 'javascript:alert(1)', fontWeight: 600 }] } as LayerPatch));
    const { html } = htmlFor(now(c.store), c.frame);
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<span class="copy-span">here</span>');
    // React with Tailwind: the stretch's CSS as utility classes.
    expect(reactFor(now(c.store), c.frame)).toContain('tap <span className="font-[600]">here</span></p>');
  });

  it('writes the CSS of a stretch: family, size, line height and spacing in their units, decoration details, features', () => {
    const c = scene();
    const text = add(c.store, 'TEXT', c.frame, { name: 'T', characters: 'x', fontFamily: 'Inter', fontSize: 16, lineHeight: 20 } as LayerPatch);
    const node = getLayer(now(c.store), text) as TextNode;
    expect(rangeCssFor(node, { fontFamily: 'Open Sans', fontSize: 20, lineHeight: 28, letterSpacing: 1, textDecorationStyle: 'WAVY', textDecorationColor: { r: 0, g: 0, b: 1 }, fontFeatures: { liga: 0 } })).toEqual([
      'font-family: "Open Sans";',
      'font-size: 20px;',
      'line-height: 28px;',
      'letter-spacing: 1px;',
      'text-decoration-style: wavy;',
      'text-decoration-color: #0000FF;',
      'font-feature-settings: "liga" 0;',
    ]);
    expect(rangeCssFor(node, { fontSize: 20 }, { cssUnit: 'rem', remBase: 16 })).toEqual(['font-size: 1.25rem;']);
    // What the stretch sets as the layer already has it is not repeated.
    expect(rangeCssFor(node, { fontFamily: 'Inter', fontSize: 16 })).toEqual([]);
    expect(rangeCssFor(node, { lineHeightPercent: 150, letterSpacingPercent: 5 })).toEqual(['line-height: 150%;', 'letter-spacing: 0.05em;']);
  });
});
