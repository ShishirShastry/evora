import { describe, expect, it } from 'vitest';
import {
  addAnnotation,
  addLayer,
  addReaction,
  aliasChain,
  androidXmlFor,
  annotationCategoryOf,
  annotationPropertyValue,
  annotationsOn,
  bindVariable,
  boxModel,
  cleanCodeOptions,
  composeFor,
  createCollection,
  createComponent,
  createDocument,
  createInstance,
  createVariable,
  cssFor,
  devStatusCounts,
  devStatusList,
  diffLines,
  flutterFor,
  formatColor,
  getLayer,
  getPages,
  handoffChanges,
  inheritedHandoff,
  inspectLayer,
  inspectSelection,
  interactionsOf,
  markChanged,
  newAction,
  newTrigger,
  patchNode,
  reactFor,
  repairDocument,
  setDevStatus,
  setVariableCodeSyntax,
  setVariableValue,
  solidPaint,
  swiftFor,
  tailwindClasses,
  tailwindFor,
  uikitFor,
  updateAnnotation,
  variableCodeName,
  vueFor,
  type Document,
  type LayerPatch,
  type LayerType,
  type NodeId,
} from './core';
import { composeScreenFor, htmlPageFor, swiftScreenFor } from './core/dev/screen';
import { createEditorStore, type EditorStore } from './state/editorStore';

/**
 * Developer Mode enhancements: code settings (units, scales, colour
 * formats), per-platform variable code syntax, more code targets, the
 * Changed status with notes and comparing, structured annotations and
 * what Inspect says about text ranges, interactions, boxes and selections.
 */

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const WHITE = { r: 1, g: 1, b: 1 };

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

function make(store: EditorStore, fn: (doc: Document) => { doc: Document; id: string } | null): string {
  let id = '';
  act(store, (doc) => {
    const out = fn(doc) as { doc: Document; id: string };
    id = out.id;
    return out.doc;
  });
  return id;
}

function card() {
  const store = createEditorStore(createDocument('Dev'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const cardId = add(store, 'FRAME', pageId, { x: 40, y: 60, width: 240, height: 80, name: 'Sign in card', fills: [solidPaint(WHITE)], cornerRadius: 12, layoutMode: 'HORIZONTAL', itemSpacing: 8, paddingLeft: 16, paddingRight: 16, paddingTop: 12, paddingBottom: 12, counterAxisAlignItems: 'CENTER' } as LayerPatch);
  const box = add(store, 'RECTANGLE', cardId, { width: 40, height: 40, name: 'Box', fills: [solidPaint(RED, 0.5)], strokes: [solidPaint(BLUE)], strokeWeight: 2, cornerRadius: 4 } as LayerPatch);
  const label = add(store, 'TEXT', cardId, { characters: 'Hello {you}', name: 'Label', fills: [solidPaint(BLUE)], fontSize: 16, fontWeight: 700, lineHeight: 24 } as LayerPatch);
  return { store, pageId, card: cardId, box, label };
}

describe('code settings', () => {
  it('writes CSS in rem of a chosen root size, for everything or only for type', () => {
    const c = card();
    const css = cssFor(now(c.store), c.card, { cssUnit: 'rem', remBase: 16 });
    expect(css).toContain('width: 15rem;');
    expect(css).toContain('gap: 0.5rem;');
    expect(css).toContain('padding: 0.75rem 1rem;');
    expect(cssFor(now(c.store), c.label, { cssUnit: 'rem', remBase: 10 })).toContain('font-size: 1.6rem;');
    const textOnly = cssFor(now(c.store), c.label, { cssUnit: 'rem', remTextOnly: true });
    expect(textOnly).toContain('font-size: 1rem;');
    expect(textOnly).toContain('line-height: 1.5rem;');
    expect(textOnly).toContain('height: ');
    expect(textOnly).not.toMatch(/^height: [\d.]+rem/m);
    // Without options, pixels as before.
    expect(cssFor(now(c.store), c.card)).toContain('width: 240px;');
  });

  it('writes colours as hex, rgb, hsl or oklch', () => {
    expect(formatColor(RED, 1, 'HEX')).toBe('#FF0000');
    expect(formatColor(RED, 1, 'RGB')).toBe('rgb(255, 0, 0)');
    expect(formatColor(RED, 0.5, 'RGB')).toBe('rgba(255, 0, 0, 0.5)');
    expect(formatColor(RED, 1, 'HSL')).toBe('hsl(0 100% 50%)');
    expect(formatColor(BLUE, 0.5, 'HSL')).toBe('hsl(240 100% 50% / 0.5)');
    expect(formatColor(RED, 1, 'OKLCH')).toBe('oklch(62.8% 0.258 29.2)');
    expect(formatColor(WHITE, 1, 'OKLCH')).toBe('oklch(100% 0 0)');
    const c = card();
    expect(cssFor(now(c.store), c.card, { colorFormat: 'HSL' })).toContain('background: hsl(0 0% 100%);');
  });

  it('scales iOS points and Android dp and sp', () => {
    const c = card();
    const swift = swiftFor(now(c.store), c.box, { iosScale: 2 });
    expect(swift).toContain('.frame(width: 20, height: 20)');
    expect(swiftScreenFor(now(c.store), c.card, { iosScale: 2 })).toContain('HStack(alignment: .center, spacing: 4)');
    const compose = composeFor(now(c.store), c.label, { androidTextUnit: 'dp' });
    expect(compose).toContain('fontSize = 16.dp');
    expect(composeFor(now(c.store), c.box, { androidScale: 2 })).toContain('.size(width = 20.dp, height = 20.dp)');
    expect(composeScreenFor(now(c.store), c.card, { androidScale: 2 })).toContain('Arrangement.spacedBy(4.dp');
  });

  it('cleans stored settings', () => {
    expect(cleanCodeOptions({ cssUnit: 'em', remBase: -3, colorFormat: 'OKLCH', variables: false })).toMatchObject({ cssUnit: 'px', remBase: 16, colorFormat: 'OKLCH', variables: false });
    expect(cleanCodeOptions(null).iosUnit).toBe('pt');
  });
});

describe('variable code syntax', () => {
  it('names variables per platform, from their code syntax or their name, and can be turned off', () => {
    const c = card();
    const collection = make(c.store, (doc) => createCollection(doc, 'Theme'));
    const ink = make(c.store, (doc) => createVariable(doc, collection, 'COLOR', 'Brand/Ink 500', BLUE));
    act(c.store, (doc) => bindVariable(doc, [c.label], 'fills.0', ink));
    const variable = now(c.store).variables[ink];
    if (!variable) throw new Error('no variable');
    expect(variableCodeName(variable, 'WEB')).toBe('var(--brand-ink-500)');
    expect(variableCodeName(variable, 'iOS')).toBe('Color.brandInk500');
    expect(variableCodeName(variable, 'ANDROID')).toBe('AppTheme.brandInk500');
    // Without a code syntax the native code keeps the value; with one it names the token.
    expect(swiftFor(now(c.store), c.label)).toContain('.foregroundStyle(Color(red: 0');
    act(c.store, (doc) => setVariableCodeSyntax(setVariableCodeSyntax(setVariableCodeSyntax(doc, ink, 'WEB', '--ink'), ink, 'iOS', 'Color.ink'), ink, 'ANDROID', 'AppColors.Ink'));
    expect(cssFor(now(c.store), c.label)).toContain('color: var(--ink, #0000FF);');
    expect(swiftFor(now(c.store), c.label)).toContain('.foregroundStyle(Color.ink)');
    expect(composeFor(now(c.store), c.label)).toContain('color = AppColors.Ink,');
    expect(cssFor(now(c.store), c.label, { variables: false })).toContain('color: #0000FF;');
    // A whole expression is used as it is.
    act(c.store, (doc) => setVariableCodeSyntax(doc, ink, 'WEB', 'theme(colors.ink)'));
    expect(cssFor(now(c.store), c.label)).toContain('color: theme(colors.ink);');
    // Clearing a platform takes it away; the file keeps it through a save and load.
    act(c.store, (doc) => setVariableCodeSyntax(doc, ink, 'WEB', ' '));
    expect(now(c.store).variables[ink]?.codeSyntax).toEqual({ iOS: 'Color.ink', ANDROID: 'AppColors.Ink' });
    const repaired = repairDocument(JSON.parse(JSON.stringify(now(c.store)))).doc;
    expect(repaired.variables[ink]?.codeSyntax).toEqual({ iOS: 'Color.ink', ANDROID: 'AppColors.Ink' });
  });

  it('shows the alias chain of a variable in Inspect', () => {
    const c = card();
    const collection = make(c.store, (doc) => createCollection(doc, 'Theme'));
    const base = make(c.store, (doc) => createVariable(doc, collection, 'COLOR', 'Blue 500', BLUE));
    const brand = make(c.store, (doc) => createVariable(doc, collection, 'COLOR', 'Brand', RED));
    const mode = now(c.store).variableCollections[collection]?.modes[0]?.id as string;
    act(c.store, (doc) => setVariableValue(doc, brand, mode, { alias: base }));
    act(c.store, (doc) => bindVariable(doc, [c.label], 'fills.0', brand));
    expect(aliasChain(now(c.store), brand, c.label)).toEqual(['Brand', 'Blue 500']);
    const rows = inspectLayer(now(c.store), c.label).find((section) => section.title === 'Variables and styles')?.rows;
    expect(rows?.[0]?.value).toBe('Blue 500 → #0000FF (--brand)');
  });
});

describe('more code targets', () => {
  it('writes Tailwind classes from the CSS', () => {
    expect(tailwindClasses(['width: 240px;', 'display: flex;', 'gap: 8px;', 'background: #FFFFFF;', 'border-radius: 12px;', 'box-shadow: 0 4px 8px 0 rgba(0, 0, 0, 0.25);', 'clip-path: circle(50%);'])).toBe(
      'w-[240px] flex gap-[8px] bg-[#FFFFFF] rounded-[12px] shadow-[0_4px_8px_0_rgba(0,_0,_0,_0.25)] [clip-path:circle(50%)]',
    );
    const c = card();
    const html = tailwindFor(now(c.store), c.card);
    expect(html).toContain('<div class="w-[240px] h-[80px] flex flex-row justify-start items-center gap-[8px] p-[12px_16px] overflow-hidden bg-[#FFFFFF] rounded-[12px]">');
    expect(html).toContain('<p class=');
  });

  it('writes React and Vue components', () => {
    const c = card();
    const react = reactFor(now(c.store), c.card);
    expect(react).toContain('export function SignInCard() {');
    expect(react).toContain('className="w-[240px]');
    expect(react).toContain("Hello {'{'}you{'}'}");
    const reactCss = reactFor(now(c.store), c.card, { styling: 'CSS' });
    expect(reactCss).toContain("import './SignInCard.css';");
    expect(reactCss).toContain('<div className="sign-in-card">');
    expect(reactCss).toContain('.sign-in-card {');
    const vue = vueFor(now(c.store), c.card);
    expect(vue).toMatch(/^<template>\n {2}<div class="sign-in-card">/);
    expect(vue).toContain('<style scoped>');
    expect(vueFor(now(c.store), c.card, { styling: 'TAILWIND' })).not.toContain('<style');
  });

  it('writes UIKit, Android XML and Flutter', () => {
    const c = card();
    const uikit = uikitFor(now(c.store), c.card);
    expect(uikit).toContain('let signInCard = UIStackView(frame: CGRect(x: 40, y: 60, width: 240, height: 80))');
    expect(uikit).toContain('signInCard.axis = .horizontal');
    expect(uikit).toContain('signInCard.layer.cornerRadius = 12');
    expect(uikitFor(now(c.store), c.label)).toContain('let label = UILabel(');
    const xml = androidXmlFor(now(c.store), c.card);
    expect(xml).toContain('<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"');
    expect(xml).toContain('android:orientation="horizontal"');
    expect(xml).toContain('<TextView');
    expect(xml).toContain('android:textSize="16sp"');
    expect(xml).toContain('<Space android:layout_width="8dp"');
    expect(androidXmlFor(now(c.store), c.card, { androidUnit: 'px' })).toContain('android:layout_width="240px"');
    const flutter = flutterFor(now(c.store), c.card);
    expect(flutter).toContain('Container(');
    expect(flutter).toContain('child: Row(');
    expect(flutter).toContain('SizedBox(width: 8),');
    expect(flutter).toContain("Text(\n");
    expect(flutter).toContain("'Hello {you}',");
    expect(flutter).toContain('borderRadius: BorderRadius.circular(12)');
  });
});

describe('handoff statuses', () => {
  it('marks a ready layer changed when it or anything in it is edited, but not for notes', () => {
    const c = card();
    act(c.store, (doc) => setDevStatus(doc, [c.card], 'READY', { note: 'First cut', at: '2026-01-01T00:00:00.000Z' }));
    expect(getLayer(now(c.store), c.card)?.devHandoff).toMatchObject({ note: 'First cut', markedAt: '2026-01-01T00:00:00.000Z' });
    // A note is not a change of the design.
    make(c.store, (doc) => addAnnotation(doc, c.box, 'Use the brand red'));
    expect(getLayer(now(c.store), c.card)?.devStatus).toBe('READY');
    act(c.store, (doc) => patchNode(doc, c.box, { cornerRadius: 8 } as LayerPatch));
    expect(getLayer(now(c.store), c.card)?.devStatus).toBe('CHANGED');
    // Undo takes the edit and the status back together.
    c.store.getState().undo();
    expect(getLayer(now(c.store), c.card)?.devStatus).toBe('READY');
    // markChanged alone, for documents edited elsewhere.
    const before = now(c.store);
    const after = patchNode(before, c.label, { characters: 'Bye' } as LayerPatch);
    expect(getLayer(markChanged(before, after), c.card)?.devStatus).toBe('CHANGED');
    expect(markChanged(before, before)).toBe(before);
  });

  it('compares what changed since a layer was marked ready: properties and code', () => {
    const c = card();
    act(c.store, (doc) => setDevStatus(doc, [c.card], 'READY'));
    act(c.store, (doc) => patchNode(doc, c.card, { itemSpacing: 12 } as LayerPatch));
    add(c.store, 'ELLIPSE', c.card, { width: 10, height: 10, name: 'Dot' } as LayerPatch);
    const result = handoffChanges(now(c.store), c.card);
    expect(result).not.toBeNull();
    const own = result?.changes.find((change) => change.id === c.card);
    expect(own?.props).toContainEqual({ prop: 'itemSpacing', before: '8', after: '12' });
    expect(result?.changes.some((change) => change.kind === 'added' && change.name === 'Dot')).toBe(true);
    const diff = diffLines(cssFor(result?.before as Document, c.card), cssFor(now(c.store), c.card));
    expect(diff).toContain('- gap: 8px;');
    expect(diff).toContain('+ gap: 12px;');
    // Completed keeps the snapshot of when it was marked ready, with a note.
    act(c.store, (doc) => setDevStatus(doc, [c.card], 'COMPLETED', { note: 'Done with changes: wider gap' }));
    expect(getLayer(now(c.store), c.card)?.devHandoff?.snapshot).toBeTruthy();
    expect(getLayer(now(c.store), c.card)?.devHandoff?.note).toBe('Done with changes: wider gap');
    act(c.store, (doc) => setDevStatus(doc, [c.card], 'NONE'));
    expect(getLayer(now(c.store), c.card)?.devHandoff).toBeUndefined();
  });

  it('lists, counts, filters and sorts marked layers', () => {
    const c = card();
    act(c.store, (doc) => setDevStatus(doc, [c.box], 'READY', { at: '2026-01-01T00:00:00.000Z' }));
    act(c.store, (doc) => setDevStatus(doc, [c.label], 'COMPLETED', { at: '2026-02-01T00:00:00.000Z' }));
    expect(devStatusCounts(now(c.store))).toEqual({ NONE: 0, READY: 1, CHANGED: 0, COMPLETED: 1 });
    expect(devStatusList(now(c.store), { statuses: ['COMPLETED'] }).map((entry) => entry.layer.id)).toEqual([c.label]);
    expect(devStatusList(now(c.store), { sort: 'RECENT' }).map((entry) => entry.layer.id)).toEqual([c.label, c.box]);
  });

  it('keeps the new status and handoff record through a save and load', () => {
    const c = card();
    act(c.store, (doc) => setDevStatus(doc, [c.card], 'READY', { note: 'n', by: 'Ada' }));
    act(c.store, (doc) => patchNode(doc, c.box, { opacity: 0.5 } as LayerPatch));
    const repaired = repairDocument(JSON.parse(JSON.stringify(now(c.store)))).doc;
    expect(getLayer(repaired, c.card)?.devStatus).toBe('CHANGED');
    expect(getLayer(repaired, c.card)?.devHandoff).toMatchObject({ note: 'n', markedBy: 'Ada' });
  });
});

describe('structured annotations', () => {
  it('keeps a category and pinned properties, whose values stay live', () => {
    const c = card();
    const note = make(c.store, (doc) => addAnnotation(doc, c.box, '**Tap** target', { category: 'ACCESSIBILITY', properties: ['width', 'fills'] }));
    expect(getLayer(now(c.store), c.box)?.annotations[0]).toMatchObject({ category: 'ACCESSIBILITY', properties: ['width', 'fills'] });
    expect(annotationPropertyValue(now(c.store), c.box, 'width')).toBe('40px');
    act(c.store, (doc) => patchNode(doc, c.box, { width: 44 } as LayerPatch));
    expect(annotationPropertyValue(now(c.store), c.box, 'width')).toBe('44px');
    expect(annotationPropertyValue(now(c.store), c.box, 'fills')).toBe('rgba(255, 0, 0, 0.5)');
    expect(annotationPropertyValue(now(c.store), c.card, 'padding')).toBe('12px 16px 12px 16px');
    act(c.store, (doc) => updateAnnotation(doc, c.box, note, { category: null, properties: [] }));
    expect(getLayer(now(c.store), c.box)?.annotations[0]).toEqual({ id: note, text: '**Tap** target' });
    act(c.store, (doc) => updateAnnotation(doc, c.box, note, { category: 'CONTENT' }));
    make(c.store, (doc) => addAnnotation(doc, c.label, 'Plain'));
    expect(annotationsOn(now(c.store), c.pageId, ['CONTENT']).map((entry) => entry.annotation.text)).toEqual(['**Tap** target']);
    expect(annotationsOn(now(c.store), c.pageId, ['DEVELOPMENT']).map((entry) => entry.annotation.text)).toEqual(['Plain']);
    // Unknown properties are dropped when a file is read; a category is kept as the ID of one the file may have made
    // (one it does not have reads as no category), and one that is not text is dropped.
    const raw = JSON.parse(JSON.stringify(now(c.store)));
    raw.nodes[c.box].annotations[0].category = 'NOPE';
    raw.nodes[c.box].annotations[0].properties = ['width', 'bogus', 'width'];
    const repaired = repairDocument(raw).doc;
    expect(getLayer(repaired, c.box)?.annotations[0]).toEqual({ id: note, text: '**Tap** target', category: 'NOPE', properties: ['width'] });
    expect(annotationCategoryOf(repaired, 'NOPE')).toBeNull();
    raw.nodes[c.box].annotations[0].category = 42;
    expect(getLayer(repairDocument(raw).doc, c.box)?.annotations[0]).toEqual({ id: note, text: '**Tap** target', properties: ['width'] });
  });

  it('shows a component’s notes and links on its instances', () => {
    const c = card();
    act(c.store, (doc) => (createComponent(patchNode(doc, c.card, { layoutMode: 'NONE' } as LayerPatch), [c.card]) as { doc: Document }).doc);
    make(c.store, (doc) => addAnnotation(doc, c.card, 'Use <Card>'));
    const instance = make(c.store, (doc) => createInstance(doc, c.card, { parentId: c.pageId, at: { x: 400, y: 0 } }));
    const inherited = inheritedHandoff(now(c.store), instance);
    expect(inherited.annotations.map((entry) => entry.text)).toEqual(['Use <Card>']);
    expect(inherited.from).toBe('Sign in card');
    expect(getLayer(now(c.store), instance)?.annotations).toEqual([]);
  });
});

describe('inspect completeness', () => {
  it('lists text ranges, interactions, the box model and what a selection shares', () => {
    const c = card();
    act(c.store, (doc) => patchNode(doc, c.label, { styleRanges: [{ start: 0, end: 5, fontWeight: 400, color: RED }] } as LayerPatch));
    const ranges = inspectLayer(now(c.store), c.label).find((section) => section.title === 'Text ranges')?.rows;
    expect(ranges).toEqual([{ label: '“Hello”', value: '400, #FF0000', color: RED }]);

    make(c.store, (doc) => addReaction(doc, c.box, newTrigger('ON_CLICK'), [newAction('NAVIGATE', { destinationId: c.card, transition: { type: 'SMART_ANIMATE', direction: 'LEFT', duration: 300, delay: 0, easing: 'EASE_OUT', bezier: [0, 0, 0.58, 1] } })]));
    expect(interactionsOf(now(c.store), c.box)).toEqual([{ trigger: 'On click', action: 'Navigate to', destination: 'Sign in card', motion: 'Smart animate, 300ms ease-out', css: 'all 300ms ease-out' }]);
    expect(inspectLayer(now(c.store), c.box).find((section) => section.title === 'Interactions')?.rows[0]?.value).toBe('Navigate to · Sign in card · Smart animate, 300ms ease-out');
    expect(cssFor(now(c.store), c.box)).toContain('cursor: pointer;');

    expect(boxModel(now(c.store), c.card)).toMatchObject({ border: { top: 0 }, padding: { top: 12, right: 16, bottom: 12, left: 16 }, content: { width: 208, height: 56 } });
    expect(boxModel(now(c.store), c.box)?.border).toEqual({ top: 2, right: 2, bottom: 2, left: 2 });

    const shared = inspectSelection(now(c.store), [c.box, c.label]);
    expect(shared.find((row) => row.label === 'Layers')?.value).toBe('2');
    expect(shared.find((row) => row.label === 'Fill')?.value).toBe('Mixed (2 values)');
    const selection = inspectLayer(now(c.store), c.card).find((section) => section.title === 'Selection colours')?.rows;
    expect(selection?.map((row) => row.value)).toEqual(['#0000FF', '#FFFFFF', 'rgba(255, 0, 0, 0.5)']);
  });

  it('writes whole-frame HTML in the chosen units too', () => {
    const c = card();
    expect(htmlPageFor(now(c.store), c.card, { code: { cssUnit: 'rem' } })).toContain('width: 15rem;');
  });
});
