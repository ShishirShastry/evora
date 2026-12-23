import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { flatKit, seeded } from '../bench/documents';
import {
  addComponentProp,
  addLayer,
  applyAutoLayout,
  applyPatch,
  applyStyle,
  approximateMeasurer,
  bindProp,
  bindVariable,
  createCollection,
  createComponent,
  createComponentSet,
  createDocument,
  createInstance,
  createStyle,
  createVariable,
  deleteNodes,
  detachInstances,
  diffDocuments,
  duplicateNodes,
  getAncestorIds,
  getPages,
  groupNodes,
  isLayer,
  knownInOrder,
  makeSlot,
  moveIntoSlot,
  patchNode,
  reparentNodes,
  resetInstances,
  setLayerBox,
  setVariableMode,
  settleAhead,
  slotPropsOf,
  solidPaint,
  swapInstances,
  ungroupNodes,
  type Document,
  type FrameNode,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type TextMeasurer,
} from './core';
import { changedIds, changedIdsInOrder, idsOf } from './core/document/changes';
import { restoreLayout } from './core/layout/restore';
import { markChanged } from './core/ops/handoff';
import { getChildIds } from './core/scene/tree';
import { clearTextLayoutCache } from './core/text/layout';
import { createEditorStore } from './state/editorStore';

/**
 * After an edit only what the edit changed is looked at (document/changes.ts).
 * What comes out must be what looking at the whole document gives, so every
 * edit here is done both ways and the two are compared to the letter: the
 * same nodes, with the same values, in the same order.
 */

// A deleted component is listed with the time it was deleted.
// IDs are made from a seed, so that a run that fails can be repeated.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  let ids = seeded(0);
  vi.spyOn(crypto, 'getRandomValues').mockImplementation((bytes) => {
    if (bytes instanceof Uint8Array) for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(ids() * 256);
    return bytes;
  });
  repeatable = (seed) => {
    ids = seeded(seed);
  };
});
afterAll(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
let repeatable: (seed: number) => void = () => undefined;

/** The same document with nothing remembered about how it came to be: every pass looks at all of it. */
const forgotten = (doc: Document): Document => ({ ...doc, nodes: { ...doc.nodes } });

function restoredBothWays(previous: Document, next: Document, measurer: TextMeasurer = approximateMeasurer): Document {
  const quick = markChanged(previous, restoreLayout(previous, next, measurer));
  const before = forgotten(previous);
  const full = markChanged(before, restoreLayout(before, forgotten(next), measurer));
  const differing = Object.keys(full.nodes).filter((id) => quick.nodes[id] !== full.nodes[id] && JSON.stringify(quick.nodes[id]) !== JSON.stringify(full.nodes[id]));
  for (const id of differing) expect(quick.nodes[id], id).toEqual(full.nodes[id]);
  expect(differing).toEqual([]);
  expect(Object.keys(quick.nodes).join()).toBe(Object.keys(full.nodes).join());
  expect({ ...quick, nodes: null }).toEqual({ ...full, nodes: null });
  expect(JSON.stringify(diffDocuments(previous, quick))).toBe(JSON.stringify(diffDocuments(before, full)));
  return quick;
}

const layersOf = (doc: Document, test: (node: LayerNode) => boolean = () => true): LayerNode[] => Object.values(doc.nodes).filter((node): node is LayerNode => isLayer(node) && test(node));
const isOfKind = (kind: FrameNode['kind']) => (node: LayerNode): boolean => node.type === 'FRAME' && node.kind === kind;

/** A little of everything that follows from something else: layouts, grids, groups, boolean groups, components with variants, properties and slots, styles, and variables with modes. */
function kit(): Document {
  let doc = createDocument('Kit');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const step = (next: Document): void => {
    doc = restoreLayout(doc, next, approximateMeasurer);
  };
  const add = (type: LayerType, parentId: NodeId, patch: LayerPatch): NodeId => {
    const out = addLayer(doc, type, parentId, patch);
    step(out.doc);
    return out.id;
  };
  const taking = (out: { doc: Document; id: string } | null): string => {
    if (!out) throw new Error('not made');
    step(out.doc);
    return out.id;
  };

  const colours = createCollection(doc, 'Colours');
  step(colours.doc);
  const accent = taking(createVariable(doc, colours.id, 'COLOR', 'accent', { r: 1, g: 0, b: 0, a: 1 }));
  const gap = taking(createVariable(doc, colours.id, 'FLOAT', 'gap', 6));
  const modeId = 'dark';
  const collection = doc.variableCollections[colours.id] as Document['variableCollections'][string];
  const variables = Object.fromEntries(Object.entries(doc.variables).map(([id, variable]) => [id, { ...variable, valuesByMode: { ...variable.valuesByMode, [modeId]: variable.type === 'FLOAT' ? 14 : { r: 0, g: 0, b: 1, a: 1 } } }]));
  step({ ...doc, variables, variableCollections: { ...doc.variableCollections, [colours.id]: { ...collection, modes: [...collection.modes, { id: modeId, name: 'Dark' }] } } } as Document);

  const variants: NodeId[] = [];
  for (let v = 0; v < 3; v++) {
    const frame = add('FRAME', pageId, { name: `Size=${v}`, x: v * 200, width: 120, height: 40, fills: [solidPaint({ r: v / 3, g: 0.5, b: 0.5 })] });
    add('TEXT', frame, { name: 'Label', characters: `Button ${v}` });
    const icon = add('FRAME', frame, { name: 'Icon', width: 20, height: 20 });
    add('ELLIPSE', icon, { width: 16, height: 16, constraints: { horizontal: 'SCALE', vertical: 'SCALE' } });
    step(patchNode(doc, frame, { layoutMode: 'HORIZONTAL', itemSpacing: 4 + v, paddingLeft: 8, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', ...(v === 1 ? { strokesIncludedInLayout: true, strokes: [solidPaint({ r: 0, g: 0, b: 0 })], strokeWeight: 3 } : {}) } as LayerPatch));
    variants.push(taking(createComponent(doc, [frame])));
  }
  step(bindVariable(doc, [variants[0] as NodeId], 'fills.0', accent));
  step(bindVariable(doc, variants, 'itemSpacing', gap));
  const set = taking(createComponentSet(doc, variants));
  const prop = taking(addComponentProp(doc, set, 'TEXT', 'Label'));
  for (const variant of variants) step(bindProp(doc, getChildIds(doc, variant)[0] as NodeId, 'TEXT', prop));

  const card = add('FRAME', pageId, { name: 'Card', y: 200, width: 260, height: 160 });
  const title = add('TEXT', card, { name: 'Title', characters: 'A title that is long enough to wrap in a card', width: 200, textAutoResize: 'HEIGHT' });
  const content = add('FRAME', card, { name: 'Content', width: 200, height: 50 });
  add('RECTANGLE', content, { width: 30, height: 20 });
  for (const variant of variants.slice(0, 2)) taking(createInstance(doc, variant, { parentId: card, at: { x: 0, y: 0 } }));
  step(patchNode(doc, content, { layoutMode: 'VERTICAL', itemSpacing: 3, layoutSizingVertical: 'HUG', layoutSizingHorizontal: 'FILL' } as LayerPatch));
  step(patchNode(doc, card, { layoutMode: 'VERTICAL', itemSpacing: 8, paddingTop: 5, layoutSizingVertical: 'HUG', layoutSizingHorizontal: 'FIXED' } as LayerPatch));
  const component = taking(createComponent(doc, [card]));
  const slot = makeSlot(doc, content);
  if (slot) step(slot.doc);
  const style = createStyle(doc, title, 'text', 'Heading');
  if (style) step(style.doc);

  const screen = add('FRAME', pageId, { name: 'Screen', x: 500, width: 600, height: 700 });
  const grid = add('FRAME', screen, { name: 'Grid', width: 500, height: 300 });
  for (let i = 0; i < 3; i++) taking(createInstance(doc, i === 2 ? (variants[2] as NodeId) : component, { parentId: grid, at: { x: 0, y: 0 } }));
  step(patchNode(doc, grid, { layoutMode: 'GRID', itemSpacing: 6, layoutSizingVertical: 'HUG', layoutSizingHorizontal: 'FIXED' } as LayerPatch));
  const parts = [0, 1, 2].map((i) => add(i === 1 ? 'ELLIPSE' : 'RECTANGLE', screen, { x: i * 30, y: 400 + i * 10, width: 40, height: 40 }));
  taking(groupNodes(doc, parts.slice(0, 2)));
  taking(createInstance(doc, component, { parentId: screen, at: { x: 10, y: 500 } }));
  step(patchNode(doc, screen, { devStatus: 'READY' } as LayerPatch));
  return doc;
}

/** Every slot of every instance on a page. */
const slotsOf = (doc: Document): { instance: NodeId; prop: string }[] =>
  layersOf(doc, (node) => isOfKind('INSTANCE')(node) && node.sourceId === null).flatMap((node) => slotPropsOf(doc, (node as FrameNode).componentId ?? '').map((prop) => ({ instance: node.id, prop: prop.id })));

/** One edit at random. The same document when the one picked cannot be done. */
function edit(doc: Document, random: () => number): Document {
  const pick = <T,>(list: readonly T[]): T | undefined => list[Math.floor(random() * list.length)];
  const any = (test?: (node: LayerNode) => boolean): LayerNode | undefined => pick(layersOf(doc, test));
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const patch = (node: LayerNode | undefined, props: Record<string, unknown>): Document => (node ? patchNode(doc, node.id, props as LayerPatch) : doc);
  const size = (): number => 10 + Math.round(random() * 200);
  const collectionId = Object.keys(doc.variableCollections)[0] as string;
  switch (Math.floor(random() * 26)) {
    case 0:
      return patch(any(), { x: size(), y: size() });
    case 1: {
      const node = any();
      return node ? setLayerBox(doc, node.id, { width: size(), height: size() }) : doc;
    }
    case 2:
      return patch(any((node) => node.type === 'TEXT'), { characters: 'word '.repeat(1 + Math.floor(random() * 12)) });
    case 3:
      return patch(any(), { visible: random() < 0.5 });
    case 4:
      return patch(any(isOfKind('COMPONENT')), { itemSpacing: Math.round(random() * 20), cornerRadius: size() / 10 });
    case 5:
      return patch(any((node) => node.type === 'FRAME'), { layoutMode: pick(['NONE', 'HORIZONTAL', 'VERTICAL', 'GRID']) });
    case 6:
      return patch(any(), { layoutSizingHorizontal: pick(['FIXED', 'HUG', 'FILL']), layoutSizingVertical: pick(['FIXED', 'HUG', 'FILL']) });
    case 7:
      return patch(any(), { layoutPositioning: pick(['AUTO', 'ABSOLUTE']) });
    case 8:
      return patch(any(), { fills: [solidPaint({ r: random(), g: random(), b: random() })] });
    case 9: {
      const node = any();
      return node ? deleteNodes(doc, [node.id]) : doc;
    }
    case 10: {
      const [node, into] = [any(), any((each) => each.type === 'FRAME')];
      if (!node || !into || node.id === into.id || getAncestorIds(doc, into.id).includes(node.id)) return doc;
      return reparentNodes(doc, [node.id], random() < 0.2 ? pageId : into.id, 0);
    }
    case 11:
    case 12: {
      const [component, into] = [any(isOfKind('COMPONENT')), any(isOfKind('FRAME'))];
      return (component && createInstance(doc, component.id, { parentId: into?.id ?? pageId, at: { x: 5, y: 5 } })?.doc) ?? doc;
    }
    case 13: {
      const [instance, component] = [any(isOfKind('INSTANCE')), any(isOfKind('COMPONENT'))];
      return instance && component ? swapInstances(doc, [instance.id], component.id) : doc;
    }
    case 14: {
      const node = any(isOfKind('INSTANCE'));
      return node ? (random() < 0.5 ? detachInstances(doc, [node.id]) : resetInstances(doc, [node.id])) : doc;
    }
    case 15: {
      const node = any((each) => each.sourceId === null);
      return node ? duplicateNodes(doc, [node.id]).doc : doc;
    }
    case 16: {
      const node = any((each) => each.sourceId === null);
      const beside = node ? getChildIds(doc, node.parentId).slice(0, 2) : [];
      return (beside.length > 0 && groupNodes(doc, beside)?.doc) || doc;
    }
    case 17: {
      const node = any((each) => each.type === 'GROUP');
      return node ? ungroupNodes(doc, [node.id]).doc : doc;
    }
    case 18: {
      const mode = pick(doc.variableCollections[collectionId]?.modes ?? []);
      const node = any();
      return node && mode ? setVariableMode(doc, random() < 0.3 ? pageId : node.id, collectionId, random() < 0.3 ? null : mode.id) : doc;
    }
    case 19: {
      const variable = pick(Object.values(doc.variables));
      if (!variable) return doc;
      const value = variable.type === 'FLOAT' ? size() / 10 : { r: random(), g: random(), b: random(), a: 1 };
      return { ...doc, variables: { ...doc.variables, [variable.id]: { ...variable, valuesByMode: Object.fromEntries(Object.keys(variable.valuesByMode).map((mode) => [mode, value])) } } } as Document;
    }
    case 20: {
      const [variable, node] = [pick(Object.values(doc.variables)), any()];
      return variable && node ? bindVariable(doc, [node.id], variable.type === 'FLOAT' ? (pick(['itemSpacing', 'width', 'height', 'cornerRadius']) as string) : 'fills.0', variable.id) : doc;
    }
    case 21: {
      const [style, node] = [pick(Object.values(doc.styles)), any((each) => each.type === 'TEXT')];
      return style && node ? applyStyle(doc, [node.id], 'text', style.id) : doc;
    }
    case 22: {
      const into = any((each) => each.type !== 'TEXT' && each.type === 'FRAME');
      return into ? addLayer(doc, pick(['RECTANGLE', 'TEXT', 'FRAME'] as const) as LayerType, into.id, { width: size(), height: size() }).doc : doc;
    }
    case 23:
      return patch(any((node) => node.type === 'FRAME'), { strokesIncludedInLayout: random() < 0.7, strokes: [solidPaint({ r: 0, g: 0, b: 0 })], strokeWeight: Math.round(random() * 6) });
    case 24: {
      const [node, slot] = [any((each) => each.sourceId === null && each.type !== 'FRAME'), pick(slotsOf(doc))];
      return node && slot && !getAncestorIds(doc, slot.instance).includes(node.id) ? moveIntoSlot(doc, [node.id], slot.instance, slot.prop) : doc;
    }
    default:
      return patch(any((node) => node.type === 'GROUP' || node.type === 'BOOLEAN_OPERATION' || node.rotation === 0), { rotation: Math.round(random() * 4) * 15 });
  }
}

describe('an edit gives what looking at the whole document gives', () => {
  let start: Document;
  beforeAll(() => {
    repeatable(0);
    start = kit();
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('through edits, undo and steps of a drag at random (%i)', (seed) => {
    repeatable(100 + seed);
    const random = seeded(seed);
    let doc = start;
    const undo: NonNullable<ReturnType<typeof diffDocuments>>[] = [];
    for (let i = 0; i < 120; i++) {
      const done = undo.length > 0 && random() < 0.15 ? undo.pop() : undefined;
      if (done) {
        doc = applyPatch(doc, done, 'backward');
        continue;
      }
      // The steps of a drag are each worked out from the document as the drag found it.
      let next = doc;
      for (let step = random() < 0.2 ? 3 : 1; step > 0; step--) next = restoredBothWays(doc, edit(doc, random));
      const patch = diffDocuments(doc, next);
      if (patch) undo.push(patch);
      doc = next;
      if (Object.keys(doc.nodes).length > 700) doc = start;
    }
    expect(doc).not.toBe(start);
  });

  it('when text comes to measure differently', () => {
    let scale = 1;
    const measurer: TextMeasurer = { ...approximateMeasurer, width: (text, style) => approximateMeasurer.width(text, style) * scale };
    const doc = restoreLayout({ ...start, nodes: {} }, start, measurer);
    scale = 1.5;
    clearTextLayoutCache();
    const wider = restoreLayout({ ...doc, nodes: {} }, doc, measurer);
    expect(wider.nodes).toEqual(restoreLayout({ ...doc, nodes: {} }, forgotten(doc), measurer).nodes);
    const size = (of: Document): number[] => layersOf(of, isOfKind('COMPONENT')).map((node) => node.width);
    expect(size(wider)).not.toEqual(size(doc));
    // Fonts that arrived while another document was in front: its frames are laid out again at its next edit too.
    clearTextLayoutCache();
    scale = 2;
    expect(applyAutoLayout(wider, measurer).nodes).toEqual(applyAutoLayout(forgotten(wider), measurer).nodes);
  });
});

describe('what is found ahead of the first edit of a file just opened', () => {
  let start: Document;
  beforeAll(() => {
    repeatable(0);
    start = kit();
  });
  const run = (steps: Generator<void, void>, most = Infinity): boolean => {
    for (let i = 0; i < most; i++) if (steps.next().done) return true;
    return false;
  };

  /** A file as another program may leave it: changed here and there without anything having followed. */
  const outOfStep = (random: () => number): Document => {
    let doc = start;
    for (let i = 0; i < 25; i++) doc = i > 12 || random() < 0.5 ? edit(doc, random) : restoreLayout(doc, edit(doc, random), approximateMeasurer);
    return forgotten(doc);
  };

  it.each(Array.from({ length: 24 }, (_, i) => i))('the edits after it come out as they do without it (%i)', (seed) => {
    repeatable(500 + seed);
    const random = seeded(40 + seed);
    const opened = outOfStep(random);
    const before = JSON.stringify(opened);
    const steps = settleAhead(opened, approximateMeasurer);
    // Every third is edited before it is done, and goes on meanwhile.
    const whole = seed % 3 > 0;
    run(steps, whole ? Infinity : 1 + (seed % 7));
    if (whole) expect(knownInOrder(opened, approximateMeasurer)).toBe(true);
    expect(JSON.stringify(opened)).toBe(before);
    // Something was left undone, so that there is something to find.
    if (seed === 4) expect(changedIds(opened.nodes, restoreLayout({ ...opened, nodes: {} }, opened, approximateMeasurer).nodes).length).toBeGreaterThan(5);
    // Steps of a drag, each from the document as it was opened.
    let doc = opened;
    for (let step = 0; step < 4; step++) doc = restoredBothWays(opened, edit(opened, random));
    if (!whole) run(steps);
    doc = restoredBothWays(opened, edit(opened, random));
    for (let i = 0; i < 12; i++) doc = restoredBothWays(doc, edit(doc, random));
  });

  it('looks again when text comes to measure differently meanwhile', () => {
    let scale = 1;
    const measurer: TextMeasurer = { ...approximateMeasurer, width: (text, style) => approximateMeasurer.width(text, style) * scale };
    const opened = forgotten(start);
    let count = 1;
    for (const steps = settleAhead(forgotten(start), measurer); !steps.next().done; ) count++;
    const steps = settleAhead(opened, measurer);
    // Up to the last pause, which is in the layout.
    expect(run(steps, count - 1)).toBe(false);
    expect(knownInOrder(opened, measurer)).toBe(false);
    scale = 1.5;
    clearTextLayoutCache();
    run(steps);
    expect(knownInOrder(opened, measurer)).toBe(true);
    const random = seeded(3);
    for (let i = 0; i < 5; i++) restoredBothWays(opened, edit(opened, random), measurer);
  });
});

describe('components that hold each other', () => {
  it('stop where the first comes round again, and do not fill the file', () => {
    const page = createDocument('Loop');
    const pageId = (getPages(page)[0] as { id: NodeId }).id;
    let doc = page;
    const step = <T extends { doc: Document }>(out: T | null): T => {
      if (!out) throw new Error('not made');
      doc = restoreLayout(doc, out.doc, approximateMeasurer);
      return out;
    };
    const component = (name: string): NodeId => {
      const frame = step(addLayer(doc, 'FRAME', pageId, { name, width: 200, height: 200 })).id;
      return step(createComponent(doc, [frame])).id;
    };
    const [button, card] = [component('Button'), component('Card')];
    for (let i = 0; i < 3; i++) step(createInstance(doc, button, { parentId: card, at: { x: 0, y: 0 } }));
    const screen = step(addLayer(doc, 'FRAME', pageId, { name: 'Screen', width: 200, height: 200 })).id;
    for (let i = 0; i < 3; i++) step(createInstance(doc, card, { parentId: screen, at: { x: 0, y: 0 } }));
    // The screen holds cards, which hold buttons: now a button holds the screen.
    step({ doc: reparentNodes(doc, [screen], button, 0) });
    expect(Object.keys(doc.nodes).length).toBeLessThan(500);
    expect(restoreLayout(doc, doc, approximateMeasurer)).toBe(doc);
  });
});

describe('what changed between two versions', () => {
  it('is what comparing every node finds, in the same order, across undo and long histories', () => {
    const random = seeded(9);
    const compared = (a: Document, b: Document): NodeId[] => [...Object.keys(b.nodes).filter((id) => a.nodes[id] !== b.nodes[id]), ...Object.keys(a.nodes).filter((id) => !(id in b.nodes))];
    const kept: Document[] = [kit()];
    for (let i = 0; i < 700; i++) {
      const from = kept[Math.floor(random() * kept.length)] as Document;
      const next = edit(from, random);
      expect(idsOf(next.nodes)).toEqual(Object.keys(next.nodes));
      const other = kept[Math.floor(random() * kept.length)] as Document;
      expect(changedIdsInOrder(other.nodes, next.nodes)).toEqual(compared(other, next));
      expect(new Set(changedIds(next.nodes, other.nodes))).toEqual(new Set(compared(next, other)));
      if (Object.keys(next.nodes).length < 700) kept.push(next);
      if (kept.length > 6) kept.shift();
    }
  });
});

describe('a file with more than 10,000 components', () => {
  const { doc: made, components, instances } = flatKit(10_240);
  const doc = restoreLayout({ ...made, nodes: {} }, made, approximateMeasurer);
  const count = (kind: FrameNode['kind']): number => layersOf(doc, isOfKind(kind)).length;

  it('holds them', () => {
    expect(count('COMPONENT')).toBe(10_240);
    expect(count('INSTANCE')).toBeGreaterThanOrEqual(10_240);
  });

  it('is edited with the same result as when all of it is looked at', () => {
    const [component, instance] = [components[77] as NodeId, instances[5000] as NodeId];
    const label = getChildIds(doc, component).find((id) => doc.nodes[id]?.type === 'TEXT') as NodeId;
    const inside = getChildIds(doc, instance).find((id) => doc.nodes[id]?.type === 'TEXT') as NodeId;
    let now = doc;
    const act = (fn: (doc: Document) => Document): void => {
      now = restoredBothWays(now, fn(now));
    };
    act((d) => patchNode(d, instance, { x: 12 }));
    act((d) => patchNode(d, label, { characters: 'A much longer label' } as LayerPatch));
    act((d) => patchNode(d, inside, { characters: 'Changed here' } as LayerPatch));
    act((d) => swapInstances(d, [instance], components[9000] as NodeId));
    act((d) => deleteNodes(d, [components[78] as NodeId]));
    act((d) => duplicateNodes(d, [component]).doc);
  }, 60_000);

  it('takes an edit in a small part of the time it takes to look at all of it', () => {
    const store = createEditorStore(doc);
    const instance = instances[4000] as NodeId;
    const move = (x: number): void => store.getState().apply('Move', (d) => patchNode(d, instance, { x }));
    move(1);
    const time = (fn: () => void): number => {
      const start = performance.now();
      fn();
      return performance.now() - start;
    };
    const middle = (times: number[]): number => times.sort((a, b) => a - b)[times.length >> 1] as number;
    const edits = middle(Array.from({ length: 9 }, (_, i) => time(() => move(10 + i))));
    const whole = middle(Array.from({ length: 3 }, () => { const from = forgotten(doc); const to = forgotten(patchNode(doc, instance, { x: 5 })); return time(() => restoreLayout(from, to, approximateMeasurer)); }));
    expect(edits).toBeLessThan(whole / 3);
  }, 60_000);
});
