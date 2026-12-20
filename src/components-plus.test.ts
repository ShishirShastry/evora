import { describe, expect, it } from 'vitest';
import {
  addComponentProp,
  addLayer,
  arrangeVariants,
  bindProp,
  booleanVariantValue,
  canPushToMain,
  createComponent,
  createComponentSet,
  createDocument,
  createInstance,
  defaultVariant,
  detachNested,
  getLayer,
  getPages,
  inferVariantProps,
  instancePropValue,
  instancesOf,
  isBooleanVariant,
  isInstance,
  isPreferred,
  listOverrides,
  mirrorId,
  moveComponentProp,
  overriddenKeys,
  parseFileText,
  serializeFile,
  toFile,
  parseVariantName,
  patchNode,
  pushOverridesToMain,
  renameVariantValue,
  reorderVariantProperty,
  repairDocument,
  resetOverrides,
  resetPropValue,
  resolveVariantConflicts,
  setDefaultVariant,
  setInstanceProp,
  setInstanceVariant,
  setPropDefault,
  setPropDescription,
  setPropPreferred,
  setVariantValue,
  solidPaint,
  swapInstances,
  variantConflicts,
  variantOptions,
  variantsOf,
  type Document,
  type FrameNode,
  type NodeId,
  type TextNode,
} from './core';
import { createEditorStore, type EditorStore } from './state/editorStore';

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const GREEN = { r: 0, g: 1, b: 0 };

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
const frameOf = (store: EditorStore, id: NodeId): FrameNode => getLayer(now(store), id) as FrameNode;
const text = (store: EditorStore, id: NodeId): TextNode => getLayer(now(store), id) as TextNode;

function card() {
  const store = createEditorStore(createDocument('Components'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids = { componentId: '', rectId: '', textId: '' };
  act(store, (doc) => {
    const frame = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 100, name: 'Card' });
    const rect = addLayer(frame.doc, 'RECTANGLE', frame.id, { x: 10, y: 10, width: 60, height: 40, name: 'Picture', fills: [solidPaint(BLUE)] });
    const t = addLayer(rect.doc, 'TEXT', frame.id, { x: 10, y: 60, characters: 'Title', name: 'Title' });
    Object.assign(ids, { componentId: frame.id, rectId: rect.id, textId: t.id });
    return (createComponent(t.doc, [frame.id]) as { doc: Document }).doc;
  });
  return { store, pageId, ...ids };
}

function place(store: EditorStore, componentId: NodeId, at = { x: 300, y: 0 }): NodeId {
  let id = '';
  act(store, (doc) => {
    const out = createInstance(doc, componentId, { parentId: store.getState().pageId, at }) as { doc: Document; id: NodeId };
    id = out.id;
    return out.doc;
  });
  return id;
}

describe('per-layer and per-property reset, and the override list', () => {
  it('lists each override with the component’s value beside it, and resets one property of one layer', () => {
    const c = card();
    const a = place(c.store, c.componentId);
    const pic = mirrorId(a, c.rectId);
    act(c.store, (doc) => patchNode(doc, pic, { fills: [solidPaint(RED)], opacity: 0.5 }));
    act(c.store, (doc) => patchNode(doc, a, { fills: [solidPaint(GREEN)] }));
    const { entries } = listOverrides(now(c.store), a);
    expect(entries.map((entry) => `${entry.layerName}.${entry.key}`)).toEqual(['Card.fills', 'Picture.fills', 'Picture.opacity']);
    expect(entries.find((entry) => entry.key === 'opacity')).toMatchObject({ value: 0.5, mainValue: 1, layerId: pic });
    expect(overriddenKeys(now(c.store), pic)).toEqual(['fills', 'opacity']);
    expect(overriddenKeys(now(c.store), a)).toEqual(['fills']);

    act(c.store, (doc) => resetOverrides(doc, pic, ['opacity']));
    expect(frameOf(c.store, a).overrides[c.rectId]).toEqual({ fills: [solidPaint(RED)] });
    expect(getLayer(now(c.store), pic)).toMatchObject({ opacity: 1, fills: [solidPaint(RED)] });
    // The whole layer, then the instance's own look.
    act(c.store, (doc) => resetOverrides(doc, pic));
    expect(getLayer(now(c.store), pic)).toMatchObject({ fills: [solidPaint(BLUE)] });
    act(c.store, (doc) => resetOverrides(doc, a, ['fills']));
    expect(frameOf(c.store, a).overrides).toEqual({});
    // Nothing to reset changes nothing.
    expect(resetOverrides(now(c.store), pic)).toBe(now(c.store));
  });

  it('resets a bound text by resetting the property value, and a property alone', () => {
    const c = card();
    let propId = '';
    act(c.store, (doc) => {
      const out = addComponentProp(doc, c.componentId, 'TEXT', 'Title') as { doc: Document; id: string };
      propId = out.id;
      return bindProp(out.doc, c.textId, 'TEXT', propId);
    });
    const a = place(c.store, c.componentId);
    act(c.store, (doc) => setInstanceProp(doc, [a], propId, 'Hello'));
    expect(overriddenKeys(now(c.store), mirrorId(a, c.textId))).toEqual(['characters']);
    expect(listOverrides(now(c.store), a).props).toEqual([{ propId, name: 'Title', value: 'Hello' }]);
    act(c.store, (doc) => resetOverrides(doc, mirrorId(a, c.textId), ['characters']));
    expect(text(c.store, mirrorId(a, c.textId)).characters).toBe('Title');
    act(c.store, (doc) => setInstanceProp(doc, [a], propId, 'Again'));
    act(c.store, (doc) => resetPropValue(doc, [a], propId));
    expect(frameOf(c.store, a).propValues).toEqual({});
  });

  it('takes Auto Layout spacing and padding, text resizing and layout grids as overrides', () => {
    const c = card();
    act(c.store, (doc) => patchNode(doc, c.componentId, { layoutMode: 'HORIZONTAL', itemSpacing: 10, paddingLeft: 4 }));
    const a = place(c.store, c.componentId);
    act(c.store, (doc) => patchNode(doc, a, { itemSpacing: 24, paddingLeft: 12 }));
    act(c.store, (doc) => patchNode(doc, c.componentId, { itemSpacing: 2, paddingTop: 3 }));
    expect(frameOf(c.store, a)).toMatchObject({ itemSpacing: 24, paddingLeft: 12, paddingTop: 3 });
    expect(frameOf(c.store, a).overrides[c.componentId]).toEqual({ itemSpacing: 24, paddingLeft: 12 });
    act(c.store, (doc) => patchNode(doc, mirrorId(a, c.textId), { textAutoResize: 'HEIGHT' }));
    expect(frameOf(c.store, a).overrides[c.textId]).toMatchObject({ textAutoResize: 'HEIGHT' });
    act(c.store, (doc) => resetOverrides(doc, a, ['itemSpacing']));
    expect(frameOf(c.store, a).itemSpacing).toBe(2);
  });
});

describe('push changes to the main component', () => {
  it('writes the instance’s changes to the component in one step; other instances follow and keep theirs', () => {
    const c = card();
    const a = place(c.store, c.componentId);
    const b = place(c.store, c.componentId, { x: 600, y: 0 });
    act(c.store, (doc) => patchNode(doc, mirrorId(b, c.textId), { characters: 'Mine' }));
    act(c.store, (doc) => patchNode(doc, mirrorId(a, c.rectId), { fills: [solidPaint(RED)] }));
    act(c.store, (doc) => patchNode(doc, a, { cornerRadius: 8 }));
    expect(canPushToMain(now(c.store), a)).toBe(true);
    act(c.store, (doc) => pushOverridesToMain(doc, a));
    // One undo step takes it all back.
    c.store.getState().undo();
    expect(frameOf(c.store, c.componentId).cornerRadius).toBe(0);
    expect(Object.keys(frameOf(c.store, a).overrides).length).toBe(2);
    c.store.getState().redo();
    expect(getLayer(now(c.store), c.rectId)).toMatchObject({ fills: [solidPaint(RED)] });
    expect(frameOf(c.store, c.componentId).cornerRadius).toBe(8);
    expect(frameOf(c.store, a).overrides).toEqual({});
    expect(getLayer(now(c.store), mirrorId(b, c.rectId))).toMatchObject({ fills: [solidPaint(RED)] });
    expect(frameOf(c.store, b).cornerRadius).toBe(8);
    expect(text(c.store, mirrorId(b, c.textId)).characters).toBe('Mine');
    expect(canPushToMain(now(c.store), a)).toBe(false);
  });

  it('pushes only the chosen layers, and property values as defaults', () => {
    const c = card();
    let propId = '';
    act(c.store, (doc) => {
      const out = addComponentProp(doc, c.componentId, 'BOOLEAN', 'Show picture') as { doc: Document; id: string };
      propId = out.id;
      return bindProp(out.doc, c.rectId, 'BOOLEAN', propId);
    });
    const a = place(c.store, c.componentId);
    act(c.store, (doc) => patchNode(doc, mirrorId(a, c.rectId), { opacity: 0.3 }));
    act(c.store, (doc) => patchNode(doc, mirrorId(a, c.textId), { opacity: 0.6 }));
    act(c.store, (doc) => pushOverridesToMain(doc, a, [c.rectId]));
    expect(getLayer(now(c.store), c.rectId)).toMatchObject({ opacity: 0.3 });
    expect(getLayer(now(c.store), c.textId)).toMatchObject({ opacity: 1 });
    expect(Object.keys(frameOf(c.store, a).overrides)).toEqual([c.textId]);
    act(c.store, (doc) => setInstanceProp(doc, [a], propId, false));
    act(c.store, (doc) => pushOverridesToMain(doc, a));
    expect(getLayer(now(c.store), c.rectId)).toMatchObject({ visible: false });
    expect(frameOf(c.store, a).propValues).toEqual({});
  });
});

describe('select all instances and detach nested instances', () => {
  it('finds every instance of a component or of any variant of a set', () => {
    const c = card();
    const a = place(c.store, c.componentId);
    const b = place(c.store, c.componentId, { x: 600, y: 0 });
    expect(instancesOf(now(c.store), c.componentId)).toEqual([a, b].sort());
  });

  it('detaches an instance inside an instance: the outer one first, then it', () => {
    const c = card();
    // An outer component that holds an instance of the card.
    let outer = '';
    let inner = '';
    act(c.store, (doc) => {
      const frame = addLayer(doc, 'FRAME', c.pageId, { x: 0, y: 400, width: 400, height: 200, name: 'Outer' });
      const made = createInstance(frame.doc, c.componentId, { parentId: frame.id, at: { x: 0, y: 0 } }) as { doc: Document; id: NodeId };
      inner = made.id;
      outer = frame.id;
      return (createComponent(made.doc, [frame.id]) as { doc: Document }).doc;
    });
    const o = place(c.store, outer, { x: 600, y: 400 });
    const nested = mirrorId(o, inner);
    expect(isInstance(getLayer(now(c.store), nested))).toBe(true);
    act(c.store, (doc) => detachNested(doc, nested));
    expect(frameOf(c.store, o).kind).toBe('FRAME');
    expect(frameOf(c.store, nested).kind).toBe('FRAME');
    expect(getLayer(now(c.store), mirrorId(nested, c.rectId))?.sourceId ?? null).toBe(null);
  });
});

function buttons() {
  const store = createEditorStore(createDocument('Variants'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const out: Record<string, NodeId> = {};
  act(store, (doc) => {
    let next = doc;
    const make = (name: string, y: number, fill: typeof RED): void => {
      const frame = addLayer(next, 'FRAME', pageId, { x: 0, y, width: 120, height: 40, name, fills: [solidPaint(fill)] });
      const icon = addLayer(frame.doc, 'ELLIPSE', frame.id, { x: 8, y: 12, width: 16, height: 16, name: 'Icon', fills: [solidPaint(fill)] });
      const label = addLayer(icon.doc, 'TEXT', frame.id, { x: 32, y: 10, characters: name, name: 'Label' });
      next = (createComponent(label.doc, [frame.id]) as { doc: Document }).doc;
      out[name] = frame.id;
      out[`${name}.icon`] = icon.id;
      out[`${name}.label`] = label.id;
    };
    make('State=Default, Size=Small', 0, BLUE);
    make('State=Hover, Size=Small', 60, RED);
    return next;
  });
  return { store, pageId, ids: out };
}

describe('variants', () => {
  it('reads properties from Prop=Value names and from slash names when combining', () => {
    expect(parseVariantName('State=Hover, Size=Small')).toEqual({ State: 'Hover', Size: 'Small' });
    expect(parseVariantName('Primary')).toBeNull();
    expect(inferVariantProps(['Button/Primary/Small', 'Button/Secondary/Large'])).toEqual({
      setName: 'Button',
      props: [
        { 'Property 1': 'Primary', 'Property 2': 'Small' },
        { 'Property 1': 'Secondary', 'Property 2': 'Large' },
      ],
    });
    expect(inferVariantProps(['A', 'A']).props).toEqual([{ 'Property 1': 'A' }, { 'Property 1': 'A 2' }]);
    const b = buttons();
    let setId = '';
    act(b.store, (doc) => {
      const out = createComponentSet(doc, [b.ids['State=Default, Size=Small'] as NodeId, b.ids['State=Hover, Size=Small'] as NodeId]) as { doc: Document; id: NodeId };
      setId = out.id;
      return out.doc;
    });
    expect(variantOptions(now(b.store), setId)).toEqual([
      { name: 'State', values: ['Default', 'Hover'] },
      { name: 'Size', values: ['Small'] },
    ]);
  });

  it('drops an override on a switch where the variants differ in that property, keeps texts, and says how many were dropped', () => {
    const b = buttons();
    let setId = '';
    act(b.store, (doc) => {
      const out = createComponentSet(doc, [b.ids['State=Default, Size=Small'] as NodeId, b.ids['State=Hover, Size=Small'] as NodeId]) as { doc: Document; id: NodeId };
      setId = out.id;
      return out.doc;
    });
    const a = place(b.store, b.ids['State=Default, Size=Small'] as NodeId, { x: 400, y: 0 });
    const icon = mirrorId(a, b.ids['State=Default, Size=Small.icon'] as NodeId);
    act(b.store, (doc) => patchNode(doc, icon, { fills: [solidPaint(GREEN)], opacity: 0.5 }));
    act(b.store, (doc) => patchNode(doc, mirrorId(a, b.ids['State=Default, Size=Small.label'] as NodeId), { characters: 'Buy' }));
    const report = { dropped: 0 };
    act(b.store, (doc) => setInstanceVariant(doc, [a], 'State', 'Hover', report));
    const hoverIcon = mirrorId(a, b.ids['State=Hover, Size=Small.icon'] as NodeId);
    // The fill differs between the variants (blue, red): Hover's own is shown. Opacity was the same: kept.
    expect(getLayer(now(b.store), hoverIcon)).toMatchObject({ fills: [solidPaint(RED)], opacity: 0.5 });
    expect(text(b.store, mirrorId(a, b.ids['State=Hover, Size=Small.label'] as NodeId)).characters).toBe('Buy');
    expect(report.dropped).toBe(1);
    expect(setId).not.toBe('');
  });

  it('warns of clashing variants and fixes them in one step; renames values across the set; reorders properties', () => {
    const b = buttons();
    let setId = '';
    act(b.store, (doc) => {
      const out = createComponentSet(doc, [b.ids['State=Default, Size=Small'] as NodeId, b.ids['State=Hover, Size=Small'] as NodeId]) as { doc: Document; id: NodeId };
      setId = out.id;
      return out.doc;
    });
    act(b.store, (doc) => setVariantValue(doc, b.ids['State=Hover, Size=Small'] as NodeId, 'State', 'Default'));
    expect(variantConflicts(now(b.store), setId)).toEqual([{ kind: 'duplicate', ids: variantsOf(now(b.store), setId).map((v) => v.id), label: 'State=Default, Size=Small' }]);
    act(b.store, (doc) => resolveVariantConflicts(doc, setId));
    expect(variantConflicts(now(b.store), setId)).toEqual([]);
    act(b.store, (doc) => renameVariantValue(doc, setId, 'Size', 'Small', 'S'));
    expect(variantOptions(now(b.store), setId)[1]).toEqual({ name: 'Size', values: ['S'] });
    act(b.store, (doc) => reorderVariantProperty(doc, setId, 'Size', 0));
    expect(variantOptions(now(b.store), setId).map((o) => o.name)).toEqual(['Size', 'State']);
    expect(frameOf(b.store, b.ids['State=Default, Size=Small'] as NodeId).name).toMatch(/^Size=S, State=/);
  });

  it('has a default variant at the top left, which can be chosen, and lays the set out as a matrix', () => {
    const b = buttons();
    let setId = '';
    act(b.store, (doc) => {
      const out = createComponentSet(doc, [b.ids['State=Default, Size=Small'] as NodeId, b.ids['State=Hover, Size=Small'] as NodeId]) as { doc: Document; id: NodeId };
      setId = out.id;
      return out.doc;
    });
    expect(defaultVariant(now(b.store), setId)?.id).toBe(b.ids['State=Default, Size=Small']);
    act(b.store, (doc) => setDefaultVariant(doc, setId, b.ids['State=Hover, Size=Small'] as NodeId));
    expect(defaultVariant(now(b.store), setId)?.id).toBe(b.ids['State=Hover, Size=Small']);
    act(b.store, (doc) => reorderVariantProperty(doc, setId, 'Size', 0));
    act(b.store, (doc) => arrangeVariants(doc, setId));
    const [x, y] = variantsOf(now(b.store), setId);
    // One row (Size=Small), a column per State.
    expect(x?.y).toBe(y?.y);
    expect(Math.abs((x?.x ?? 0) - (y?.x ?? 0))).toBe(140);
    expect(frameOf(b.store, setId)).toMatchObject({ width: 300, height: 80 });
  });

  it('shows true/false variant properties as toggles', () => {
    expect(isBooleanVariant(['True', 'False'])).toBe(true);
    expect(isBooleanVariant(['on', 'off'])).toBe(true);
    expect(isBooleanVariant(['Small', 'Large'])).toBe(false);
    expect(booleanVariantValue(['false', 'true'], true)).toBe('true');
  });

  it('carries property values across a swap to a property of the same name and type', () => {
    const c = card();
    let p1 = '';
    let other = '';
    let p2 = '';
    act(c.store, (doc) => {
      const out = addComponentProp(doc, c.componentId, 'BOOLEAN', 'Show') as { doc: Document; id: string };
      p1 = out.id;
      const frame = addLayer(out.doc, 'FRAME', c.pageId, { x: 0, y: 300, width: 100, height: 100, name: 'Other' });
      other = frame.id;
      const made = createComponent(frame.doc, [frame.id]) as { doc: Document };
      const prop = addComponentProp(made.doc, frame.id, 'BOOLEAN', 'Show') as { doc: Document; id: string };
      p2 = prop.id;
      return prop.doc;
    });
    const a = place(c.store, c.componentId);
    act(c.store, (doc) => setInstanceProp(doc, [a], p1, false));
    act(c.store, (doc) => swapInstances(doc, [a], other));
    expect(frameOf(c.store, a).propValues).toEqual({ [p2]: false });
  });
});

describe('component property defaults, descriptions, preferred values and order', () => {
  it('sets a default that the component’s bound layers and new instances show, and keeps the extras through a file', () => {
    const c = card();
    let propId = '';
    let swap = '';
    act(c.store, (doc) => {
      const out = addComponentProp(doc, c.componentId, 'TEXT', 'Title') as { doc: Document; id: string };
      propId = out.id;
      const s = addComponentProp(bindProp(out.doc, c.textId, 'TEXT', propId), c.componentId, 'INSTANCE_SWAP', 'Icon') as { doc: Document; id: string };
      swap = s.id;
      return s.doc;
    });
    act(c.store, (doc) => setPropDefault(doc, c.componentId, propId, 'Default title'));
    expect(text(c.store, c.textId).characters).toBe('Default title');
    const a = place(c.store, c.componentId);
    expect(instancePropValue(now(c.store), a, propId)).toBe('Default title');
    expect(text(c.store, mirrorId(a, c.textId)).characters).toBe('Default title');
    act(c.store, (doc) => setPropDescription(doc, c.componentId, propId, 'The heading'));
    act(c.store, (doc) => setPropPreferred(doc, c.componentId, swap, ['Icons/*', c.componentId]));
    act(c.store, (doc) => moveComponentProp(doc, c.componentId, swap, 0));
    const props = frameOf(c.store, c.componentId).componentProps;
    expect(props.map((p) => p.name)).toEqual(['Icon', 'Title']);
    expect(props[1]).toMatchObject({ defaultValue: 'Default title', description: 'The heading' });
    expect(isPreferred(now(c.store), props[0] as never, c.componentId)).toBe(true);
    // Through saving and opening, and repairing.
    const reopened = parseFileText(serializeFile(toFile(now(c.store), { createdAt: '', updatedAt: '' })));
    expect(reopened.repairs).toEqual([]);
    const doc = reopened.file.document;
    expect((doc.nodes[c.componentId] as FrameNode).componentProps).toEqual(props);
    expect(repairDocument(JSON.parse(JSON.stringify(doc))).repairs).toEqual([]);
  });

  it('matches preferred values by name pattern, so new components qualify by themselves', () => {
    const c = card();
    let icon = '';
    act(c.store, (doc) => {
      const frame = addLayer(doc, 'FRAME', c.pageId, { x: 0, y: 300, width: 24, height: 24, name: 'Icons/Star' });
      icon = frame.id;
      return (createComponent(frame.doc, [frame.id]) as { doc: Document }).doc;
    });
    const prop = { id: 'p', name: 'Icon', type: 'INSTANCE_SWAP' as const, preferred: ['Icons/*'] };
    expect(isPreferred(now(c.store), prop, icon)).toBe(true);
    expect(isPreferred(now(c.store), prop, c.componentId)).toBe(false);
  });
});

describe('.fig import of component property extras', () => {
  it('keeps defaults and descriptions, and reports preferred values', async () => {
    const { figPropExtras } = await import('./core/fig/figComponentProps');
    const missed: string[] = [];
    const miss = (what: string): void => void missed.push(what);
    expect(figPropExtras({ id: 'a', name: 'Show', type: 'BOOLEAN' }, { initialValue: { boolValue: false }, description: 'Icon on' }, miss)).toEqual({ id: 'a', name: 'Show', type: 'BOOLEAN', defaultValue: false, description: 'Icon on' });
    expect(figPropExtras({ id: 'b', name: 'Label', type: 'TEXT' }, { initialValue: { textValue: { characters: 'OK' } } }, miss)).toMatchObject({ defaultValue: 'OK' });
    expect(figPropExtras({ id: 'c', name: 'Icon', type: 'INSTANCE_SWAP' }, { preferredValues: { instanceSwapValues: [{ key: 'x' }] } }, miss)).toEqual({ id: 'c', name: 'Icon', type: 'INSTANCE_SWAP' });
    expect(missed).toEqual(['Preferred values of instance swap properties']);
  });
});
