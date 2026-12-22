import { describe, expect, it } from 'vitest';
import {
  addComponentProp,
  addLayer,
  approximateMeasurer,
  bindProp,
  compileSchema,
  createComponent,
  createComponentSet,
  createDocument,
  createInstance,
  decodeBinarySchema,
  getChildIds,
  getPages,
  makeSlot,
  mirrorId,
  patchNode,
  patchNodes,
  repairDocument,
  readFig,
  readZip,
  setInstanceProp,
  setLayerBox,
  sha256Hex,
  solidPaint,
  swapInstances,
  writeFig,
  type Action,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type KiwiObject,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type PageNode,
  type Reaction,
  type TextNode,
  type Transition,
  type Trigger,
  type Variable,
} from './core';
import { createEditorStore } from './state/editorStore';
import { documentDifferences } from './fig-shape';
import { figDirectionIn, figLanguageIn, figLanguageOut } from './core/fig/figText';

/**
 * Prototypes, changes inside instances, component properties, slots and links
 * to variables in `.fig` files: each written by Evora and read back the same,
 * and the written data checked field by field. The numbers of the fields are
 * checked against the schema inside a file Figma made (`fixtures/fig/slots.fig`).
 */

const fs = (await import('node:fs' as string)) as { readFileSync(path: string): Uint8Array };
const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array; zstdDecompressSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};
const fixture = (name: string): Uint8Array => new Uint8Array(fs.readFileSync(`fixtures/fig/${name}.fig`));

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const GREEN = { r: 0, g: 1, b: 0 };

/** The two parts of a file's canvas: its schema and its message, unpacked. */
async function partsOf(bytes: Uint8Array): Promise<[Uint8Array, Uint8Array]> {
  const canvas = bytes[0] === 0x50 ? (await readZip(bytes, env.inflateRaw)).find((entry) => entry.name === 'canvas.fig')!.bytes : bytes;
  const view = new DataView(canvas.buffer, canvas.byteOffset, canvas.byteLength);
  const parts: Uint8Array[] = [];
  for (let at = 12; at + 4 <= canvas.length; ) {
    const size = view.getUint32(at, true);
    const part = canvas.subarray(at + 4, at + 4 + size);
    parts.push(new Uint8Array(part[0] === 0x28 && part[1] === 0xb5 ? zlib.zstdDecompressSync(part) : zlib.inflateRawSync(part)));
    at += 4 + size;
  }
  return [parts[0]!, parts[1]!];
}
const schemaOf = async (bytes: Uint8Array) => decodeBinarySchema((await partsOf(bytes))[0]);
const changesOf = async (bytes: Uint8Array, schema?: Awaited<ReturnType<typeof schemaOf>>): Promise<KiwiObject[]> => {
  const [own, message] = await partsOf(bytes);
  return compileSchema(schema ?? decodeBinarySchema(own)).decode('Message', message).nodeChanges as KiwiObject[];
};
const named = (changes: KiwiObject[], name: string): KiwiObject => changes.find((change) => change.name === name) as KiwiObject;
const objects = (value: unknown): KiwiObject[] => (value ?? []) as KiwiObject[];
const pageOf = (doc: Document): NodeId => (getPages(doc)[0] as PageNode).id;

/** Writes a document and reads it back: nothing left out, and nothing different. */
async function trip(doc: Document, expected: { notWritten?: string[]; differences?: RegExp } = {}): Promise<{ changes: KiwiObject[]; doc: Document }> {
  const out = await writeFig(doc, {}, env);
  expect(out.notWritten).toEqual(expected.notWritten ?? []);
  const read = await readFig(out.bytes, doc.name, env);
  expect(read.notConverted).toEqual([]);
  if (!expected.notWritten) expect(documentDifferences(doc, read.doc).filter((line) => !expected.differences?.test(line))).toEqual([]);
  // Figma's own schema reads the file as Evora's does.
  const [figma, evora] = await Promise.all([changesOf(out.bytes, await schemaOf(fixture('slots'))), changesOf(out.bytes)]);
  expect(figma).toEqual(evora);
  return { changes: evora, doc: read.doc };
}

/** Builds a document in an editor, so that instances follow their components as they do there. */
function editor(name: string) {
  const store = createEditorStore(createDocument(name));
  const doc = (): Document => store.getState().doc;
  const act = (fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
  const add = (type: LayerNode['type'], parentId: NodeId, patch: LayerPatch): NodeId => {
    let id = '';
    act((before) => {
      const out = addLayer(before, type as 'FRAME', parentId, patch);
      id = out.id;
      return out.doc;
    });
    return id;
  };
  const made = (fn: (doc: Document) => { doc: Document; id: string } | null): string => {
    let id = '';
    act((before) => {
      const out = fn(before)!;
      id = out.id;
      return out.doc;
    });
    return id;
  };
  return { doc, act, add, made, page: pageOf(doc()), component: (id: NodeId) => made((before) => createComponent(before, [id])), instance: (componentId: NodeId, parentId: NodeId, at = { x: 0, y: 0 }) => made((before) => createInstance(before, componentId, { parentId, at })) };
}

describe('the fields of written .fig files', () => {
  it('are Figma’s own: every name, number and type is in the schema of a file Figma made', async () => {
    const figma = new Map((await schemaOf(fixture('slots'))).definitions.map((definition) => [definition.name, definition]));
    const evora = await schemaOf((await writeFig(createDocument('Empty'), {}, env)).bytes);
    const wrong: string[] = [];
    for (const definition of evora.definitions) {
      const theirs = figma.get(definition.name);
      if (!theirs || theirs.kind !== definition.kind) {
        wrong.push(`${definition.name}: ${theirs ? theirs.kind : 'not in Figma’s schema'}`);
        continue;
      }
      for (const field of definition.fields) {
        const same = theirs.fields.find((entry) => entry.name === field.name);
        if (!same || same.value !== field.value || same.type !== field.type || same.isArray !== field.isArray) wrong.push(`${definition.name}.${field.name} = ${field.value}: ${JSON.stringify(same)}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('files made by Figma, written again', () => {
  it.each([
    ['components', []],
    ['slots', []],
    ['variable-override-precedence', []],
    ['circle-text', []],
  ])('%s.fig comes back the same, with the layers inside its instances', async (name) => {
    const read = await readFig(fixture(name), name, env);
    const out = await writeFig(read.doc, read.images ?? {}, env);
    expect(out.notWritten).toEqual([]);
    expect(documentDifferences(read.doc, (await readFig(out.bytes, name, env)).doc)).toEqual([]);
  });

  it('shows in an instance what Figma shows: a component’s newer link comes before an older text, and a link taken away gives the text', async () => {
    const { doc } = await readFig(fixture('variable-override-precedence'), 'Precedence', env);
    const shown = (name: string): string[] => {
      const instance = Object.values(doc.nodes).find((node) => node.type === 'FRAME' && node.kind === 'INSTANCE' && node.name === name && node.sourceId === null);
      const out: string[] = [];
      const walk = (id: NodeId): void => {
        const node = doc.nodes[id];
        if (node?.type === 'TEXT') out.push(node.characters);
        for (const child of getChildIds(doc, id)) walk(child);
      };
      if (instance) walk(instance.id);
      return out;
    };
    // The texts are those Figma draws for this file (OpenPencil's test of it).
    expect(['same-literal', 'different-literal', 'return-to-inherited', 'staged'].map(shown)).toEqual([['Button-sm'], ['Button-sm'], ['Button-sm'], ['Learn more']]);
  });

  it('reads slots: what an instance has in its own, and in those of instances inside it', async () => {
    const { doc } = await readFig(fixture('slots'), 'Slots', env);
    const texts = Object.values(doc.nodes).filter((node): node is TextNode => node.type === 'TEXT').map((node) => node.characters);
    expect(texts).toContain('INNER');
    expect(texts).toContain('OUTER');
  });
});

const TRANSITION: Transition = { type: 'INSTANT', direction: 'LEFT', duration: 300, delay: 0, easing: 'EASE_OUT', bezier: [0.25, 0.1, 0.25, 1] };
const action = (type: Action['type'], extra: Partial<Action> = {}): Action => ({ type, destinationId: null, transition: TRANSITION, variableId: null, expression: '', then: [], otherwise: [], ...extra });
const trigger = (type: Trigger['type'], extra: Partial<Trigger> = {}): Trigger => ({ type, delay: 800, key: '', ...extra });

describe('prototypes in .fig files', () => {
  const screens = () => {
    const e = editor('Prototype');
    const home = e.add('FRAME', e.page, { name: 'Home', x: 0, y: 0, width: 300, height: 400 });
    const next = e.add('FRAME', e.page, { name: 'Next', x: 400, y: 0, width: 300, height: 400 });
    const button = e.add('RECTANGLE', home, { name: 'Button', x: 10, y: 10, width: 80, height: 30 });
    return { ...e, home, next, button };
  };
  const reactions = (list: [Trigger, Action[]][]): Reaction[] => list.map(([on, actions], i) => ({ id: `r${i}`, trigger: on, actions }));

  it('keeps click and drag, and what they go to, in Figma’s fields', async () => {
    const e = screens();
    e.act((doc) =>
      patchNode(doc, e.button, {
        reactions: reactions([
          [trigger('ON_CLICK'), [action('NAVIGATE', { destinationId: e.next, transition: { ...TRANSITION, type: 'SMART_ANIMATE', duration: 450 } })]],
          [trigger('ON_DRAG'), [action('NAVIGATE', { destinationId: e.next, transition: { ...TRANSITION, type: 'PUSH', direction: 'LEFT' } })]],
        ]),
      }),
    );
    const { changes } = await trip(e.doc());
    const button = named(changes, 'Button');
    const next = named(changes, 'Next').guid;
    expect(objects(button.prototypeInteractions)).toMatchObject([
      { event: { interactionType: 'ON_CLICK' }, actions: [{ transitionNodeID: next, connectionType: 'INTERNAL_NODE', navigationType: 'NAVIGATE', transitionType: 'SMART_ANIMATE', easingType: 'OUT_CUBIC' }], isDeleted: false },
      { event: { interactionType: 'DRAG' }, actions: [{ transitionNodeID: next, transitionType: 'PUSH_FROM_RIGHT' }], isDeleted: false },
    ]);
    expect((objects(objects(button.prototypeInteractions)[0]!.actions)[0] as { transitionDuration: number }).transitionDuration).toBeCloseTo(0.45, 5);
  });

  it('keeps every other trigger', async () => {
    const e = screens();
    const back = [action('BACK')];
    e.act((doc) =>
      patchNode(doc, e.button, {
        reactions: reactions([
          [trigger('MOUSE_ENTER'), back],
          [trigger('MOUSE_ENTER_ONCE', { wait: 200 }), back],
          [trigger('ON_PRESS'), back],
          [trigger('MOUSE_DOWN'), back],
          [trigger('MOUSE_UP', { wait: 100 }), back],
          [trigger('MOUSE_LEAVE'), back],
          [trigger('ON_KEY', { key: 'Ctrl+Shift+K' }), back],
          [trigger('ON_KEY', { key: 'ArrowRight' }), back],
          [trigger('ON_KEY', { key: 'Enter' }), back],
          [trigger('AFTER_VIDEO_ENDS'), back],
          [trigger('VIDEO_HITS_TIME', { videoTime: 2.5 }), back],
        ]),
      }),
    );
    e.act((doc) => patchNode(doc, e.home, { reactions: reactions([[trigger('AFTER_DELAY', { delay: 1500 }), [action('NAVIGATE', { destinationId: e.next })]]]) }));
    await trip(e.doc());
  });

  it('keeps every transition, side and easing', async () => {
    const e = screens();
    const list: [Trigger, Action[]][] = [];
    const go = (transition: Partial<Transition>): void => void list.push([trigger('ON_CLICK'), [action('NAVIGATE', { destinationId: e.next, transition: { ...TRANSITION, ...transition } })]]);
    for (const type of ['SLIDE_IN', 'SLIDE_OUT', 'PUSH', 'MOVE_IN', 'MOVE_OUT'] as const) for (const direction of ['LEFT', 'RIGHT', 'TOP', 'BOTTOM'] as const) go({ type, direction, matchLayers: type === 'PUSH' });
    for (const easing of ['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_OUT', 'EASE_IN_BACK', 'EASE_OUT_BACK', 'EASE_IN_OUT_BACK', 'GENTLE', 'QUICK', 'BOUNCY', 'SLOW'] as const) go({ type: 'DISSOLVE', easing });
    go({ type: 'DISSOLVE', easing: 'CUSTOM', bezier: [0.1, 0.2, 0.3, 0.9] });
    go({ type: 'SMART_ANIMATE', easing: 'CUSTOM_SPRING', spring: { mass: 1, stiffness: 120, damping: 14 } });
    e.act((doc) => patchNode(doc, e.button, { reactions: reactions(list) }));
    await trip(e.doc());
  });

  it('keeps overlays, scrolling, links, video actions and where flows start', async () => {
    const e = screens();
    const sheet = e.add('FRAME', e.page, { name: 'Sheet', x: 800, y: 0, width: 200, height: 100, overlayPosition: 'BOTTOM_CENTER', overlayCloseOutside: false, overlayBackground: { color: RED, opacity: 0.25 } } as LayerPatch);
    const menu = e.add('FRAME', e.page, { name: 'Menu', x: 800, y: 200, width: 200, height: 100, overlayPosition: 'MANUAL', overlayCloseOutside: true } as LayerPatch);
    const header = e.add('RECTANGLE', e.home, { name: 'Header', x: 0, y: 0, width: 300, height: 20, scrollBehavior: 'FIXED' } as LayerPatch);
    const sticky = e.add('RECTANGLE', e.home, { name: 'Sticky', x: 0, y: 100, width: 300, height: 20, scrollBehavior: 'STICKY' } as LayerPatch);
    e.act((doc) => patchNode(doc, e.home, { overflow: 'VERTICAL', clipsContent: true }));
    e.act((doc) =>
      patchNode(doc, e.button, {
        reactions: reactions([
          [trigger('ON_CLICK'), [action('OPEN_OVERLAY', { destinationId: sheet, transition: { ...TRANSITION, type: 'MOVE_IN', direction: 'TOP' } })]],
          [trigger('MOUSE_ENTER'), [action('OPEN_OVERLAY', { destinationId: menu, overlayOffset: { x: 12, y: -8 } })]],
          [trigger('ON_CLICK'), [action('SWAP_OVERLAY', { destinationId: sheet }), action('CLOSE_OVERLAY')]],
          [trigger('ON_CLICK'), [action('SCROLL_TO', { destinationId: sticky }), action('OPEN_LINK', { expression: 'https://example.com/a', newTab: false }), action('OPEN_LINK', { expression: 'https://example.com/b' })]],
          [trigger('ON_CLICK'), [action('NAVIGATE', { destinationId: e.next, preserveScroll: true, resetComponents: true })]],
          [trigger('ON_CLICK'), (['PLAY', 'PAUSE', 'TOGGLE_PLAY', 'MUTE', 'UNMUTE', 'TOGGLE_MUTE'] as const).map((videoAction) => action('VIDEO', { destinationId: header, videoAction }))],
          [trigger('ON_CLICK'), [action('VIDEO', { videoAction: 'JUMP_TO', videoTime: 3 }), action('VIDEO', { videoAction: 'JUMP_FORWARD', videoTime: 10 }), action('VIDEO', { videoAction: 'JUMP_BACKWARD', videoTime: 5 })]],
        ]),
      }),
    );
    e.act((doc) => ({ ...doc, nodes: { ...doc.nodes, [e.page]: { ...(doc.nodes[e.page] as PageNode), flows: [{ id: 'f1', name: 'Sign up', startId: e.next, description: 'Try to sign up' }, { id: 'f2', name: 'Browse', startId: e.home }] } } }));
    const { changes, doc } = await trip(e.doc());
    expect(named(changes, 'Next').prototypeStartingPoint).toMatchObject({ name: 'Sign up', description: 'Try to sign up' });
    expect((getPages(doc)[0] as PageNode).flows.map((flow) => flow.name)).toEqual(['Sign up', 'Browse']);
    expect(named(changes, 'Home')).toMatchObject({ scrollDirection: 'VERTICAL' });
    expect(named(changes, 'Sheet')).toMatchObject({ overlayPositionType: 'BOTTOM_CENTER', overlayBackgroundInteraction: 'NONE', overlayBackgroundAppearance: { backgroundType: 'SOLID_COLOR', backgroundColor: { r: 1, a: 0.25 } } });
  });

  const variables = (doc: Document): Document => {
    const variable = (id: string, name: string, type: Variable['type'], value: number | string | boolean): Variable => ({ id, name, description: '', collectionId: 'c', type, scopes: [], valuesByMode: { m1: value, m2: value }, remote: null });
    return {
      ...doc,
      variableCollections: { c: { id: 'c', name: 'State', modes: [{ id: 'm1', name: 'One' }, { id: 'm2', name: 'Two' }], remote: null } },
      variables: { count: variable('count', 'count', 'FLOAT', 1), title: variable('title', 'title', 'STRING', 'Hi'), open: variable('open', 'open', 'BOOLEAN', false) },
    };
  };

  it('keeps variables set by expressions, modes, and conditions with “else if”', async () => {
    const e = screens();
    e.act(variables);
    const set = (variableId: string, expression: string): Action => action('SET_VARIABLE', { variableId, expression });
    e.act((doc) =>
      patchNode(doc, e.button, {
        reactions: reactions([
          [trigger('ON_CLICK'), [set('count', '{count} + 1'), set('count', '({count} + 2) * 3'), set('count', '{count} - (2 - 1)'), set('title', '"Hello"'), set('open', 'not ({open})'), set('open', 'true')]],
          [trigger('ON_CLICK'), [action('SET_VARIABLE_MODE', { collectionId: 'c', modeId: 'm2' })]],
          [trigger('ON_CLICK'), [action('CONDITIONAL', { expression: '({count} > 3) and {open}', then: [set('count', '0')], otherwise: [action('CONDITIONAL', { expression: '{title} == "x"', then: [action('BACK')], otherwise: [set('open', 'false')] })] })]],
        ]),
      }),
    );
    const { changes } = await trip(e.doc());
    const actions = objects(objects(named(changes, 'Button').prototypeInteractions)[2]!.actions);
    expect(objects(actions[0]!.conditionalActions)).toHaveLength(3);
    expect(objects(actions[0]!.conditionalActions)[2]!.condition).toBeUndefined();
  });

  it('says what Figma has no place for, and writes the rest', async () => {
    const e = screens();
    e.act(variables);
    e.act((doc) =>
      patchNode(doc, e.button, {
        reactions: reactions([
          [trigger('ON_CLICK'), [action('INPUT', { variableId: 'title' }), action('BACK')]],
          [trigger('ON_CLICK'), [action('SET_VARIABLE_MODE', { collectionId: 'c' })]],
          [trigger('ON_CLICK'), [action('NAVIGATE', { destinationId: e.next, transition: { ...TRANSITION, delay: 100 } })]],
        ]),
      }),
    );
    const out = await writeFig(e.doc(), {}, env);
    expect(out.notWritten.map((line) => line.replace(/: \d+$/, '')).sort()).toEqual(['Delays before prototype transitions', 'Prototype actions that go to the next mode of a collection (Figma goes only to a named one)', 'Typing into a variable in prototypes (Figma has no such action)']);
    expect(objects(named(await changesOf(out.bytes), 'Button').prototypeInteractions).map((entry) => objects(entry.actions).map((one) => one.connectionType))).toEqual([['BACK'], ['INTERNAL_NODE']]);
  });
});

describe('components in .fig files', () => {
  const FULL = { fontFamily: 'Inter', fontSize: 14 };
  /** A button (a label and an icon) used in a card, and an instance of the card. */
  const setup = () => {
    const e = editor('Library');
    const icon = e.component(e.add('FRAME', e.page, { name: 'Icon', x: 0, y: 300, width: 16, height: 16, fills: [solidPaint(RED)] }));
    const icon2 = e.component(e.add('FRAME', e.page, { name: 'Icon 2', x: 50, y: 300, width: 16, height: 16, fills: [solidPaint(GREEN)] }));
    const frame = e.add('FRAME', e.page, { name: 'Button', x: 0, y: 200, width: 120, height: 32, fills: [solidPaint(BLUE)], cornerRadius: 6 });
    const label = e.add('TEXT', frame, { name: 'Label', x: 30, y: 8, characters: 'Save', ...FULL } as LayerPatch);
    const button = e.component(frame);
    const glyph = e.instance(icon, button, { x: 8, y: 8 });
    const cardFrame = e.add('FRAME', e.page, { name: 'Card', x: 200, y: 200, width: 200, height: 100, fills: [solidPaint(RED)] });
    const picture = e.add('RECTANGLE', cardFrame, { name: 'Picture', x: 10, y: 10, width: 60, height: 40, fills: [solidPaint(BLUE)] });
    const card = e.component(cardFrame);
    const inner = e.instance(button, card, { x: 10, y: 60 });
    return { ...e, icon, icon2, button, label, glyph, card, picture, inner };
  };
  const overridesIn = (changes: KiwiObject[], name: string): KiwiObject[] => objects(((changes.filter((change) => change.name === name && change.type === 'INSTANCE').pop() as KiwiObject).symbolData as KiwiObject).symbolOverrides);

  it('keeps what is changed in an instance, at each depth, by Figma’s paths', async () => {
    const s = setup();
    const use = s.instance(s.card, s.page, { x: 500, y: 0 });
    const inner = mirrorId(use, s.inner);
    s.act((doc) => patchNodes(doc, { [use]: { name: 'Use', opacity: 0.5, fills: [solidPaint(GREEN)] }, [mirrorId(use, s.picture)]: { fills: [solidPaint(GREEN)], visible: false } }));
    s.act((doc) => patchNodes(doc, { [inner]: { cornerRadii: [1, 2, 3, 4] } as LayerPatch, [mirrorId(inner, s.label)]: { characters: 'Buy now', fontSize: 18, fontWeight: 700 } as LayerPatch }));
    const { changes, doc } = await trip(s.doc());
    const guid = (id: NodeId): unknown => named(changes, (s.doc().nodes[id] as LayerNode).name).guid;
    const entries = objects(((named(changes, 'Use').symbolData as KiwiObject).symbolOverrides));
    const at = (...path: unknown[]): KiwiObject => entries.find((entry) => JSON.stringify((entry.guidPath as KiwiObject).guids) === JSON.stringify(path)) as KiwiObject;
    const innerGuid = changes.find((change) => change.type === 'INSTANCE' && JSON.stringify((change.parentIndex as KiwiObject | undefined)?.guid) === JSON.stringify(guid(s.card)))!.guid;
    expect(at(guid(s.card))).toMatchObject({ name: 'Use', opacity: 0.5 });
    expect(at(guid(s.picture))).toMatchObject({ visible: false });
    expect(at(innerGuid)).toMatchObject({ rectangleTopLeftCornerRadius: 1, rectangleBottomLeftCornerRadius: 4, rectangleCornerRadiiIndependent: true });
    expect(at(innerGuid, guid(s.label))).toMatchObject({ textData: { characters: 'Buy now' }, fontSize: 18, fontName: { family: 'Inter', style: 'Bold' } });
    // Only what was changed is written.
    expect(Object.keys(at(guid(s.picture))).sort()).toEqual(['fillPaints', 'guidPath', 'visible']);
    expect(Object.values(doc.nodes).some((node) => node.type === 'TEXT' && node.characters === 'Buy now' && node.sourceId !== null)).toBe(true);
  });

  it('keeps changes on top of what a component changes in the instances it holds', async () => {
    const s = setup();
    s.act((doc) => patchNodes(doc, { [mirrorId(s.inner, s.label)]: { characters: 'In card', fills: [solidPaint(RED)] } as LayerPatch }));
    const use = s.instance(s.card, s.page, { x: 500, y: 0 });
    s.act((doc) => patchNodes(doc, { [use]: { name: 'Use' }, [mirrorId(mirrorId(use, s.inner), s.label)]: { characters: 'In use' } as LayerPatch }));
    s.act((doc) => swapInstances(doc, [mirrorId(mirrorId(use, s.inner), s.glyph)], s.icon2));
    const { changes } = await trip(s.doc());
    expect(objects((named(changes, 'Use').symbolData as KiwiObject).symbolOverrides).find((entry) => entry.overriddenSymbolID)).toMatchObject({ overriddenSymbolID: named(changes, 'Icon 2').guid });
  });

  it('keeps every kind of value changed in an instance', async () => {
    const s = setup();
    s.act((doc) => patchNode(doc, s.card, { layoutMode: 'HORIZONTAL', itemSpacing: 4, counterAxisSpacing: 4, paddingLeft: 5 }));
    const use = s.instance(s.card, s.page, { x: 500, y: 0 });
    const picture = mirrorId(use, s.picture);
    const label = mirrorId(mirrorId(use, s.inner), s.label);
    const shadow = { type: 'DROP_SHADOW', color: RED, opacity: 0.25, offsetX: 1, offsetY: 2, blur: 4, spread: 0, visible: true } as const;
    s.act((doc) =>
      patchNodes(doc, {
        [use]: { name: 'Use', effects: [shadow], clipsContent: false, blendMode: 'MULTIPLY' } as LayerPatch,
        [picture]: { name: 'Renamed', strokes: [solidPaint(RED)], strokeWeight: 3, strokeAlign: 'OUTSIDE', dashPattern: [2, 4], strokeJoin: 'ROUND', cornerRadius: 9, opacity: 0.75 } as LayerPatch,
        [label]: { characters: 'One\nTwo', lineHeight: 30, letterSpacing: 2, textAlign: 'CENTER', verticalAlign: 'BOTTOM', textDecoration: 'UNDERLINE', textCase: 'UPPER', paragraphSpacing: 6, italic: true, blendMode: 'SCREEN' } as LayerPatch,
      }),
    );
    await trip(s.doc());
  });

  it('keeps sizes given to an instance and to layers in it', async () => {
    const s = setup();
    s.act((doc) => patchNode(doc, s.picture, { constraints: { horizontal: 'STRETCH', vertical: 'SCALE' } }));
    const use = s.instance(s.card, s.page, { x: 500, y: 0 });
    s.act((doc) => setLayerBox(patchNode(doc, use, { name: 'Wide' }), use, { width: 320, height: 150 }));
    const { changes } = await trip(s.doc());
    expect(named(changes, 'Wide').size).toEqual({ x: 320, y: 150 });
    expect(named(changes, 'Picture')).toMatchObject({ horizontalConstraint: 'STRETCH', verticalConstraint: 'SCALE' });
  });

  it('keeps the size and layers of an instance swapped for a bigger component inside another, and of a hidden layer in a layout', async () => {
    const s = setup();
    const big = s.component(s.add('FRAME', s.page, { name: 'Big', x: 0, y: 500, width: 90, height: 50, fills: [solidPaint(GREEN)] }));
    const dot = s.add('RECTANGLE', big, { name: 'Dot', x: 10, y: 10, width: 30, height: 30, fills: [solidPaint(RED)], constraints: { horizontal: 'SCALE', vertical: 'STRETCH' } });
    s.act((doc) => patchNode(doc, s.button, { layoutMode: 'HORIZONTAL', itemSpacing: 4, counterAxisSpacing: 4, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' }));
    s.act((doc) => patchNode(doc, s.label, { constraints: { horizontal: 'STRETCH', vertical: 'STRETCH' } }));
    const use = s.instance(s.button, s.page, { x: 500, y: 0 });
    s.act((doc) => patchNodes(doc, { [use]: { name: 'Use' }, [mirrorId(use, s.label)]: { visible: false } }));
    s.act((doc) => swapInstances(doc, [mirrorId(use, s.glyph)], big));
    const { doc } = await trip(s.doc());
    const shown = Object.values(doc.nodes).filter((node): node is LayerNode => node.type !== 'PAGE' && node.name === 'Dot');
    expect(shown.map((node) => [node.x, node.y, node.width, node.height])).toEqual([[10, 10, 30, 30], [10, 10, 30, 30]]);
    expect((s.doc().nodes[dot] as LayerNode).width).toBe(30);
  });

  it('keeps component properties: what they are, what is bound to them and what instances give them', async () => {
    const s = setup();
    const show = s.made((doc) => addComponentProp(doc, s.button, 'BOOLEAN', 'Has icon'));
    const text = s.made((doc) => addComponentProp(doc, s.button, 'TEXT', 'Label'));
    const swap = s.made((doc) => addComponentProp(doc, s.button, 'INSTANCE_SWAP', 'Icon'));
    s.act((doc) => bindProp(bindProp(bindProp(doc, s.glyph, 'BOOLEAN', show), s.label, 'TEXT', text), s.glyph, 'INSTANCE_SWAP', swap));
    const use = s.instance(s.button, s.page, { x: 500, y: 0 });
    s.act((doc) => patchNode(doc, use, { name: 'Use' }));
    s.act((doc) => setInstanceProp(setInstanceProp(setInstanceProp(doc, [use], show, false), [use], text, 'Go'), [use], swap, s.icon2));
    // An instance inside a component, given values where the component is used.
    const card = s.instance(s.card, s.page, { x: 800, y: 0 });
    s.act((doc) => setInstanceProp(doc, [mirrorId(card, s.inner)], text, 'Nested'));
    const out = await writeFig(s.doc(), {}, env);
    expect(out.notWritten).toEqual([]);
    const changes = await changesOf(out.bytes);
    const button = named(changes, 'Button');
    expect(objects(button.componentPropDefs).map((definition) => [definition.name, definition.type])).toEqual([['Has icon', 'BOOL'], ['Label', 'TEXT'], ['Icon', 'INSTANCE_SWAP']]);
    expect(objects(named(changes, 'Label').componentPropRefs)).toMatchObject([{ defID: objects(button.componentPropDefs)[1]!.id, componentPropNodeField: 'TEXT_DATA' }]);
    expect(objects(named(changes, 'Use').componentPropAssignments)).toHaveLength(3);
    const back = (await readFig(out.bytes, 'Library', env)).doc;
    // Figma gives every property a default; one without is written with what the component shows. An instance’s is that of its layer.
    const button2 = Object.values(back.nodes).find((node): node is FrameNode => node.type === 'FRAME' && node.kind === 'COMPONENT' && node.name === 'Button')!;
    expect(button2.componentProps.map((prop) => prop.defaultValue)).toEqual([true, 'Save', undefined]);
    const strip = (doc: Document): Document => ({ ...doc, nodes: Object.fromEntries(Object.entries(doc.nodes).map(([id, node]) => [id, node.type === 'FRAME' ? { ...node, componentProps: node.componentProps.map(({ defaultValue: _value, ...prop }) => prop) } : node])) });
    expect(documentDifferences(strip(s.doc()), strip(back))).toEqual([]);
  });

  it('keeps variants, their properties and the properties of a set', async () => {
    const e = editor('Variants');
    const make = (name: string, x: number, color: typeof RED): NodeId => {
      const frame = e.add('FRAME', e.page, { name, x, y: 0, width: 80, height: 30, fills: [solidPaint(color)] });
      e.add('TEXT', frame, { name: 'Label', x: 4, y: 4, characters: name });
      return e.component(frame);
    };
    const ids = [make('State=On, Size=Large', 0, RED), make('State=Off, Size=Large', 100, BLUE), make('State=Off, Size=Small', 200, GREEN)];
    const set = e.made((doc) => createComponentSet(doc, ids));
    e.act((doc) => patchNode(doc, set, { name: 'Switch' }));
    const text = e.made((doc) => addComponentProp(doc, set, 'TEXT', 'Text'));
    e.act((doc) => patchNode(doc, set, { componentProps: (doc.nodes[set] as FrameNode).componentProps.map((prop) => ({ ...prop, defaultValue: 'Default' })) }));
    e.act((doc) => ids.reduce((next, id) => bindProp(next, getChildIds(next, id)[0]!, 'TEXT', text), doc));
    const use = e.instance(ids[1]!, e.page, { x: 0, y: 300 });
    e.act((doc) => setInstanceProp(patchNode(doc, use, { name: 'Use' }), [use], text, 'Mine'));
    const { changes } = await trip(e.doc());
    const setChange = named(changes, 'Switch');
    expect(setChange).toMatchObject({ isStateGroup: true });
    expect(objects(setChange.componentPropDefs).map((definition) => definition.type)).toEqual(['VARIANT', 'VARIANT', 'TEXT']);
    const variant = changes.find((change) => change.type === 'SYMBOL' && change.variantPropSpecs) as KiwiObject;
    expect(objects(variant.variantPropSpecs)).toHaveLength(2);
    // A variant's layers and instances name the variant's own copy of the set's property.
    const copies = objects(variant.componentPropDefs);
    expect(copies).toMatchObject([{ parentPropDefId: objects(setChange.componentPropDefs)[2]!.id }]);
  });

  it('keeps slots: their default, what instances have in them, and slots emptied', async () => {
    const e = editor('Slots');
    const frame = e.add('FRAME', e.page, { name: 'Panel', x: 0, y: 0, width: 200, height: 200 });
    const content = e.add('FRAME', frame, { name: 'Content', x: 10, y: 10, width: 100, height: 100 });
    e.add('RECTANGLE', content, { name: 'Default', x: 0, y: 0, width: 20, height: 20, fills: [solidPaint(RED)] });
    const other = e.component(e.add('FRAME', e.page, { name: 'Chip', x: 400, y: 0, width: 30, height: 10 }));
    const panel = e.component(frame);
    e.made((doc) => makeSlot(doc, content));
    e.instance(panel, e.page, { x: 0, y: 300 });
    const filled = e.instance(panel, e.page, { x: 300, y: 300 });
    e.act((doc) => patchNode(doc, filled, { name: 'Filled' }));
    e.add('TEXT', mirrorId(filled, content), { name: 'Own', x: 5, y: 50, characters: 'Mine' });
    e.instance(other, mirrorId(filled, content), { x: 5, y: 80 });
    const { changes } = await trip(e.doc());
    const slot = changes.find((change) => change.isSlotContent === true) as KiwiObject;
    expect(slot).toMatchObject({ type: 'FRAME', name: 'Content' });
    expect(objects(named(changes, 'Filled').componentPropAssignments)).toMatchObject([{ varValue: { value: { slotContentIdValue: { guid: slot.guid } }, dataType: 'SLOT_CONTENT_ID' } }]);
    expect(changes.filter((change) => JSON.stringify((change.parentIndex as KiwiObject | undefined)?.guid) === JSON.stringify(slot.guid)).map((change) => change.name)).toEqual(['Default', 'Own', 'Chip']);
    expect(overridesIn(changes, 'Filled').length).toBeLessThanOrEqual(1);
  });
});

describe('links to variables in .fig files', () => {
  const tokens = (doc: Document): Document => {
    const variable = (id: string, type: Variable['type'], value: Variable['valuesByMode'][string]): Variable => ({ id, name: id, description: '', collectionId: 'c', type, scopes: [], valuesByMode: { m: value }, remote: null });
    return { ...doc, variableCollections: { c: { id: 'c', name: 'Tokens', modes: [{ id: 'm', name: 'Mode' }], remote: null } }, variables: { four: variable('four', 'FLOAT', 4), eight: variable('eight', 'FLOAT', 8), ink: variable('ink', 'COLOR', { ...BLUE }), paper: variable('paper', 'COLOR', { ...GREEN }), hi: variable('hi', 'STRING', 'Hi'), no: variable('no', 'BOOLEAN', false) } };
  };
  const fieldsOf = (change: KiwiObject): unknown[] => objects((change.parameterConsumptionMap as KiwiObject | undefined)?.entries).map((entry) => entry.variableField);

  it('keeps a corner radius and a border linked as a whole, corner by corner and side by side', async () => {
    const e = editor('Links');
    e.act(tokens);
    e.add('RECTANGLE', e.page, { name: 'All corners', width: 50, height: 50, cornerRadius: 8, boundVariables: { cornerRadius: 'eight' } });
    e.add('RECTANGLE', e.page, { name: 'Each corner', width: 50, height: 50, cornerRadii: [4, 0, 8, 0], boundVariables: { 'cornerRadii.0': 'four', 'cornerRadii.2': 'eight' } } as LayerPatch);
    e.add('FRAME', e.page, { name: 'Border', width: 50, height: 50, strokes: [solidPaint(RED)], strokeWeight: 4, boundVariables: { strokeWeight: 'four' } });
    e.add('FRAME', e.page, { name: 'Sides', width: 50, height: 50, strokes: [solidPaint(RED)], strokeSides: { top: 4, right: 1, bottom: 8, left: 1 }, boundVariables: { 'strokeSides.top': 'four', 'strokeSides.bottom': 'eight' } } as LayerPatch);
    const { changes } = await trip(e.doc());
    expect(fieldsOf(named(changes, 'All corners'))).toEqual(['TOP_LEFT', 'TOP_RIGHT', 'BOTTOM_RIGHT', 'BOTTOM_LEFT'].map((corner) => `RECTANGLE_${corner}_CORNER_RADIUS`));
    expect(named(changes, 'All corners')).toMatchObject({ rectangleTopLeftCornerRadius: 8, rectangleBottomRightCornerRadius: 8 });
    expect(fieldsOf(named(changes, 'Each corner'))).toEqual(['RECTANGLE_TOP_LEFT_CORNER_RADIUS', 'RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS']);
    expect(fieldsOf(named(changes, 'Sides'))).toEqual(['BORDER_TOP_WEIGHT', 'BORDER_BOTTOM_WEIGHT']);
  });

  it('keeps links in shadows, gradients and layout grids, and of sizes, spacing, text and visibility', async () => {
    const e = editor('Links');
    e.act(tokens);
    const frame = e.add('FRAME', e.page, {
      name: 'Box',
      width: 200,
      height: 100,
      layoutMode: 'HORIZONTAL',
      layoutSizingHorizontal: 'FIXED',
      layoutSizingVertical: 'FIXED',
      itemSpacing: 8,
      counterAxisSpacing: 8,
      paddingLeft: 4,
      effects: [{ type: 'DROP_SHADOW', color: BLUE, opacity: 1, offsetX: 4, offsetY: 8, blur: 8, spread: 4, visible: true }],
      layoutGrids: [{ pattern: 'COLUMNS', size: 10, count: 4, gutter: 8, offset: 4, alignment: 'STRETCH', sectionSize: 10, color: RED, opacity: 0.25, visible: true }],
      boundVariables: { itemSpacing: 'eight', paddingLeft: 'four', 'effects.0.color': 'ink', 'effects.0.radius': 'eight', 'effects.0.spread': 'four', 'effects.0.offsetX': 'four', 'effects.0.offsetY': 'eight', 'layoutGrids.0.count': 'four', 'layoutGrids.0.gutter': 'eight', 'layoutGrids.0.offset': 'four' },
    } as LayerPatch);
    e.add('TEXT', frame, { name: 'Text', characters: 'Hi', fontSize: 8, boundVariables: { characters: 'hi', fontSize: 'eight' } } as LayerPatch);
    e.add('RECTANGLE', frame, { name: 'Hidden', width: 8, height: 4, visible: false, boundVariables: { visible: 'no', width: 'eight', height: 'four' } });
    const { changes } = await trip(e.doc());
    expect(objects(named(changes, 'Box').effects)[0]).toMatchObject({ colorVar: { dataType: 'ALIAS' }, radiusVar: {}, spreadVar: {}, xVar: {}, yVar: {} });
    expect(objects(named(changes, 'Box').layoutGrids)[0]).toMatchObject({ numSectionsVar: {}, gutterSizeVar: {}, offsetVar: {} });
  });

  it('keeps links changed and taken away in an instance', async () => {
    const e = editor('Links');
    e.act(tokens);
    const frame = e.add('FRAME', e.page, { name: 'Tag', width: 100, height: 40, fills: [solidPaint(BLUE)], cornerRadius: 4, boundVariables: { 'fills.0': 'ink', cornerRadius: 'four' } });
    const text = e.add('TEXT', frame, { name: 'Text', x: 4, y: 4, characters: 'Hi', boundVariables: { characters: 'hi' } } as LayerPatch);
    const tag = e.component(frame);
    const use = e.instance(tag, e.page, { x: 0, y: 100 });
    e.act((doc) => patchNodes(doc, { [use]: { name: 'Use', fills: [solidPaint(RED)] }, [mirrorId(use, text)]: { characters: 'Other' } as LayerPatch }));
    const again = e.instance(tag, e.page, { x: 0, y: 200 });
    e.act((doc) => patchNodes(doc, { [again]: { name: 'Again', fills: [solidPaint(GREEN)], boundVariables: { 'fills.0': 'paper', cornerRadius: 'four' } } }));
    e.act((doc) => patchNodes(doc, { [again]: { opacity: 0.5 } }));
    // A linked fill is read with the colour it shows as well.
    const { changes } = await trip(e.doc(), { differences: /Again\/overrides\/.*\/fills: nothing/ });
    const entries = objects((named(changes, 'Use').symbolData as KiwiObject).symbolOverrides);
    // Without this entry, Figma would go on showing the variable's text.
    expect(entries.find((entry) => entry.textData)).toMatchObject({ textData: { characters: 'Other' }, parameterConsumptionMap: { entries: [{ variableField: 'TEXT_DATA' }] } });
  });

  it('keeps what a component changes two instances deep when an instance changes more there', async () => {
    const e = editor('Deep');
    const dot = e.add('FRAME', e.page, { name: 'Dot', width: 40, height: 40 });
    const mark = e.add('RECTANGLE', dot, { name: 'Mark', width: 20, height: 20 });
    const inner = e.component(dot);
    const middleFrame = e.add('FRAME', e.page, { name: 'Middle', x: 100, width: 100, height: 100 });
    const dotInMiddle = e.instance(inner, middleFrame, { x: 0, y: 0 });
    const middle = e.component(middleFrame);
    const outerFrame = e.add('FRAME', e.page, { name: 'Outer', x: 300, width: 200, height: 200 });
    const middleInOuter = e.instance(middle, outerFrame, { x: 0, y: 0 });
    const outer = e.component(outerFrame);
    const use = e.instance(outer, e.page, { x: 0, y: 300 });
    const markIn = (instance: NodeId): NodeId => mirrorId(mirrorId(instance, dotInMiddle), mark);
    const markInUse = markIn(mirrorId(use, middleInOuter));
    // The use changes one thing, and only then the component another: both hold.
    e.act((doc) => patchNode(doc, markInUse, { opacity: 0.5 }));
    e.act((doc) => patchNode(doc, markIn(middleInOuter), { cornerRadii: [1, 2, 3, 4] } as LayerPatch));
    expect(e.doc().nodes[markInUse]).toMatchObject({ opacity: 0.5, cornerRadii: [1, 2, 3, 4] });
    await trip(e.doc());
  });

  it('gives an instance that hugged its content the size of what it is swapped for, and keeps changes to its layout', async () => {
    const e = editor('Swapped');
    const plain = e.add('FRAME', e.page, { name: 'Plain', width: 200, height: 100 });
    e.add('RECTANGLE', plain, { name: 'Scaled', x: 50, y: 20, width: 30, height: 30, constraints: { horizontal: 'SCALE', vertical: 'MIN' } });
    const big = e.component(plain);
    const row = e.add('FRAME', e.page, { name: 'Row', x: 300, layoutMode: 'HORIZONTAL', layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' } as LayerPatch);
    e.add('RECTANGLE', row, { name: 'Block', width: 30, height: 30 });
    const small = e.component(row);
    const holder = e.add('FRAME', e.page, { name: 'Holder', x: 600, width: 400, height: 300 });
    const a = e.instance(small, holder, { x: 0, y: 0 });
    const b = e.instance(big, holder, { x: 0, y: 150 });
    const card = e.component(holder);
    const use = e.instance(card, e.page, { x: 0, y: 400 });
    e.act((doc) => swapInstances(doc, [mirrorId(use, a)], big));
    e.act((doc) => swapInstances(doc, [mirrorId(use, b)], small));
    e.act((doc) => patchNode(doc, mirrorId(use, b), { paddingLeft: 7 } as LayerPatch));
    expect(e.doc().nodes[mirrorId(use, a)]).toMatchObject({ width: 200, height: 100 });
    const { doc: back } = await trip(e.doc());
    const pads = Object.values(back.nodes).filter((node) => (node as LayerNode).type === 'FRAME' && (node as FrameNode).paddingLeft === 7);
    expect(pads).toHaveLength(1);
    expect(pads[0]).toMatchObject({ paddingRight: 0, layoutMode: 'HORIZONTAL' });
  });

  it('places what a resized instance in a component holds by its constraints, in every use and after a swap', async () => {
    const e = editor('Resized');
    const button = (name: string, x: number, width: number): NodeId => {
      const frame = e.add('FRAME', e.page, { name, x, width, height: 40 });
      e.add('RECTANGLE', frame, { name: 'Edge', x: width - 20, y: 0, width: 10, height: 10, constraints: { horizontal: 'MAX', vertical: 'MIN' } });
      return e.component(frame);
    };
    const wide = button('Wide', 0, 100);
    const small = button('Small', 200, 50);
    const holder = e.add('FRAME', e.page, { name: 'Holder', y: 100, width: 400, height: 100 });
    const inHolder = e.instance(wide, holder);
    e.act((doc) => setLayerBox(doc, inHolder, { width: 200 }));
    const use = e.instance(e.component(holder), e.page, { x: 0, y: 300 });
    const edgeIn = (instance: NodeId): LayerNode => e.doc().nodes[getChildIds(e.doc(), instance)[0] as NodeId] as LayerNode;
    expect(edgeIn(inHolder).x).toBe(180);
    expect(edgeIn(mirrorId(use, inHolder)).x).toBe(180);
    const alone = e.instance(wide, e.page, { x: 0, y: 500 });
    e.act((doc) => setLayerBox(doc, alone, { width: 200 }));
    e.act((doc) => swapInstances(doc, [alone], small));
    expect(edgeIn(alone).x).toBe(180);
    // One swapped inside the use keeps its size when the layer it replaced changes in the component.
    e.act((doc) => swapInstances(doc, [mirrorId(use, inHolder)], small));
    const { width } = e.doc().nodes[mirrorId(use, inHolder)] as LayerNode;
    e.act((doc) => setLayerBox(doc, inHolder, { width: 300 }));
    expect((e.doc().nodes[mirrorId(use, inHolder)] as LayerNode).width).toBe(width);
    await trip(e.doc());
  });

  it('keeps how sharp corners may be, changed inside an instance, and says that line ends are not written', async () => {
    const e = editor('Corners');
    const frame = e.add('FRAME', e.page, { name: 'Icon', width: 100, height: 100 });
    const box = e.add('RECTANGLE', frame, { name: 'Box', width: 50, height: 50, strokes: [solidPaint(RED)] });
    const line = e.add('LINE', frame, { name: 'Line', y: 80, width: 50, strokes: [solidPaint(RED)] } as LayerPatch);
    const use = e.instance(e.component(frame), e.page, { x: 0, y: 200 });
    e.act((doc) => patchNode(doc, mirrorId(use, box), { strokeMiterAngle: 45 } as LayerPatch));
    await trip(e.doc());
    e.act((doc) => patchNode(doc, mirrorId(use, line), { endCap: 'ROUND' } as LayerPatch));
    expect((await writeFig(e.doc(), {}, env)).notWritten.join()).toContain('Line ends');
  });

  it('says that code changed inside an instance is not written', async () => {
    const e = editor('Code');
    const frame = e.add('FRAME', e.page, { name: 'Clock', width: 100, height: 100 });
    const layer = e.add('RECTANGLE', frame, { name: 'Code', width: 100, height: 100, code: { html: '<b>1</b>', css: '', js: '' } } as LayerPatch);
    const use = e.instance(e.component(frame), e.page, { x: 0, y: 200 });
    expect((await writeFig(e.doc(), {}, env)).notWritten).toEqual([]);
    e.act((doc) => patchNode(doc, mirrorId(use, layer), { code: { html: '<b>2</b>', css: '', js: '' } } as LayerPatch));
    expect((await writeFig(e.doc(), {}, env)).notWritten.join()).toContain('Code changed on code layers inside instances');
  });

  it('keeps the place of a text made wider in an instance before it was centred', async () => {
    const e = editor('Grown');
    const frame = e.add('FRAME', e.page, { name: 'Tag', width: 200, height: 40 });
    const text = e.add('TEXT', frame, { name: 'Text', x: 50, y: 4, characters: 'Hi' });
    const tag = e.component(frame);
    const first = e.instance(tag, e.page, { x: 0, y: 100 });
    e.act((doc) => patchNode(doc, mirrorId(first, text), { characters: 'Much longer' } as LayerPatch));
    e.act((doc) => patchNode(doc, mirrorId(first, text), { textAlign: 'CENTER' } as LayerPatch));
    const second = e.instance(tag, e.page, { x: 0, y: 200 });
    e.act((doc) => patchNode(doc, mirrorId(second, text), { textAlign: 'CENTER' } as LayerPatch));
    e.act((doc) => patchNode(doc, mirrorId(second, text), { characters: 'Much longer' } as LayerPatch));
    expect((e.doc().nodes[mirrorId(first, text)] as LayerNode).x).not.toBe((e.doc().nodes[mirrorId(second, text)] as LayerNode).x);
    await trip(e.doc());
  });

  it('keeps constraints, guides and smoothed corners', async () => {
    const e = editor('Rest');
    const frame = e.add('FRAME', e.page, { name: 'Frame', width: 200, height: 200, guides: [{ axis: 'X', position: 20 }, { axis: 'Y', position: 40 }], cornerRadius: 20, cornerSmoothing: 0.6 } as LayerPatch);
    e.add('RECTANGLE', frame, { name: 'Pinned', x: 10, y: 10, width: 20, height: 20, constraints: { horizontal: 'MAX', vertical: 'CENTER' } });
    const { changes } = await trip(e.doc());
    expect(objects(named(changes, 'Frame').guides)).toMatchObject([{ axis: 'X', offset: 20 }, { axis: 'Y', offset: 40 }]);
  });

  it('keeps how layers inside instances are sized, locked, smoothed and swept', async () => {
    const e = editor('Sized inside');
    const icon = e.add('FRAME', e.page, { name: 'Tag', x: 400, width: 40, height: 20, layoutMode: 'VERTICAL', layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' });
    e.add('RECTANGLE', icon, { name: 'Dot', width: 30, height: 10 });
    const tag = e.component(icon);
    const row = e.add('FRAME', e.page, { name: 'Row', width: 300, height: 60, layoutMode: 'HORIZONTAL', itemSpacing: 4, counterAxisSpacing: 4 });
    const nested = e.instance(tag, row, { x: 0, y: 0 });
    const box = e.add('FRAME', row, { name: 'Box', width: 50, height: 30, layoutMode: 'VERTICAL', layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG', cornerRadius: 8, locked: true });
    e.add('RECTANGLE', box, { name: 'In', width: 20, height: 20 });
    const gauge = e.add('ELLIPSE', row, { name: 'Gauge', width: 40, height: 40, arcStart: 0, arcSweep: 90, arcRatio: 0.8 } as LayerPatch);
    const use = e.instance(e.component(row), e.page, { x: 0, y: 200 });
    const at = (id: NodeId): LayerNode => e.doc().nodes[mirrorId(use, id)] as LayerNode;
    e.act((doc) => patchNode(doc, mirrorId(use, box), { layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FILL', locked: false, cornerSmoothing: 0.6 } as LayerPatch));
    e.act((doc) => patchNode(doc, mirrorId(use, nested), { layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FIXED' } as LayerPatch));
    e.act((doc) => patchNode(doc, mirrorId(use, gauge), { arcSweep: 200 } as LayerPatch));
    expect(at(box)).toMatchObject({ layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FILL', height: 60, locked: false });
    // A change to the component leaves them as they are.
    e.act((doc) => patchNode(doc, box, { opacity: 0.5 } as LayerPatch));
    expect(at(box)).toMatchObject({ layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FILL', locked: false, opacity: 0.5 });
    expect(at(gauge)).toMatchObject({ arcSweep: 200 });
    await trip(e.doc());
  });

  it('reads an arc that runs backwards as what is between its ends', async () => {
    const { figArcIn } = await import('./core/fig/figInside');
    // From a kit of Figma's community: a gauge from 180° back to 135°, which Figma draws as an eighth of a ring.
    const arc = figArcIn({ arcData: { startingAngle: Math.PI, endingAngle: (Math.PI * 3) / 4, innerRadius: 0.9 } }, false);
    expect(arc.arcStart).toBeCloseTo(135);
    expect(arc.arcSweep).toBeCloseTo(45);
  });

  it('keeps the even-odd rule of a shape whose holes run the same way round', async () => {
    const e = editor('Rule');
    const zero = { x: 0, y: 0 };
    const square = (at: number, size: number): { x: number; y: number }[] => [{ x: at, y: at }, { x: at + size, y: at }, { x: at + size, y: at + size }, { x: at, y: at + size }];
    const vertices = [...square(0, 60), ...square(20, 20)];
    const segments = vertices.map((_, i) => ({ start: i, end: i % 4 === 3 ? i - 3 : i + 1, tangentStart: zero, tangentEnd: zero }));
    e.add('VECTOR', e.page, { name: 'Ring', width: 60, height: 60, network: { vertices, segments }, windingRule: 'EVENODD', fills: [solidPaint({ r: 1, g: 0, b: 0 })] } as LayerPatch);
    await trip(e.doc());
  });

  it('keeps what is set on a component that a property of a nested instance swapped in', async () => {
    const e = editor('Swapped by property');
    const icons = ['One', 'Two'].map((name, i) => {
      const frame = e.add('FRAME', e.page, { name, x: 400 + i * 50, width: 20, height: 20 });
      const dot = e.add('RECTANGLE', frame, { name: 'Dot', width: 10, height: 10 });
      return { id: e.component(frame), dot };
    });
    const [one, two] = icons as [{ id: NodeId; dot: NodeId }, { id: NodeId; dot: NodeId }];
    const cellFrame = e.add('FRAME', e.page, { name: 'Cell', x: 0, width: 80, height: 40 });
    const icon = e.instance(one.id, cellFrame, { x: 5, y: 5 });
    const text = e.add('TEXT', cellFrame, { name: 'Label', x: 30, y: 5, characters: '1' });
    const cell = e.component(cellFrame);
    const swap = e.made((doc) => addComponentProp(doc, cell, 'INSTANCE_SWAP', 'Icon'));
    const label = e.made((doc) => addComponentProp(doc, cell, 'TEXT', 'Label'));
    e.act((doc) => bindProp(bindProp(doc, icon, 'INSTANCE_SWAP', swap), text, 'TEXT', label));
    e.act((doc) => patchNode(doc, cell, { componentProps: (doc.nodes[cell] as FrameNode).componentProps.map((prop) => (prop.id === label ? { ...prop, defaultValue: '1' } : prop)) } as LayerPatch));
    const rowFrame = e.add('FRAME', e.page, { name: 'Row', x: 0, y: 100, width: 100, height: 60 });
    const inRow = e.instance(cell, rowFrame, { x: 10, y: 10 });
    e.act((doc) => setInstanceProp(doc, [inRow], label, '28'));
    const row = e.component(rowFrame);
    const use = e.instance(row, e.page, { x: 0, y: 200 });
    const inner = mirrorId(use, inRow);
    e.act((doc) => setInstanceProp(doc, [inner], swap, two.id));
    // Back to what the cell itself says, which the row says otherwise.
    e.act((doc) => setInstanceProp(doc, [inner], label, '1'));
    const dot = mirrorId(mirrorId(inner, icon), two.dot);
    expect(e.doc().nodes[dot]).toBeDefined();
    e.act((doc) => patchNode(doc, dot, { opacity: 0.3 } as LayerPatch));
    // Another one, with only the icon changed: its label stays what the row says.
    const second = e.instance(row, e.page, { x: 200, y: 200 });
    e.act((doc) => setInstanceProp(doc, [mirrorId(second, inRow)], swap, two.id));
    // (Here it comes before the component in the file, whose own values are then not read yet.)
    e.act((doc) => patchNode(doc, second, { order: '!' } as LayerPatch));
    expect((e.doc().nodes[mirrorId(mirrorId(second, inRow), text)] as TextNode).characters).toBe('28');
    await trip(e.doc());
    expect((e.doc().nodes[mirrorId(inner, text)] as TextNode).characters).toBe('1');
  });

  it('scales what is in a layer that starts to fill its frame once in every instance', async () => {
    const e = editor('Once');
    const icon = e.add('FRAME', e.page, { name: 'Icon', x: 400, width: 100, height: 20 });
    const dot = e.add('RECTANGLE', icon, { name: 'Dot', x: 0, width: 50, height: 10, constraints: { horizontal: 'SCALE', vertical: 'MIN' } });
    const row = e.add('FRAME', e.page, { name: 'Row', width: 60, height: 40, layoutMode: 'HORIZONTAL' });
    const nested = e.instance(e.component(icon), row);
    const other = e.add('RECTANGLE', row, { name: 'Other', width: 10, height: 10 });
    const use = e.instance(e.component(row), e.page, { x: 0, y: 200 });
    e.act((doc) => patchNode(doc, mirrorId(use, other), { layoutSizingHorizontal: 'FILL' } as LayerPatch));
    e.act((doc) => patchNode(doc, nested, { layoutSizingHorizontal: 'FILL' } as LayerPatch));
    const icons = [nested, mirrorId(use, nested)].map((id) => [e.doc().nodes[id], e.doc().nodes[mirrorId(id, dot)]] as [LayerNode, LayerNode]);
    for (const [frame, inside] of icons) expect(inside.width / frame.width).toBeCloseTo(0.5, 3);
    await trip(e.doc());
  });

  it('keeps the scale of what is in a layer that fills more of its frame in an instance when the component gets wider', async () => {
    const e = editor('Bar');
    const row = e.add('FRAME', e.page, { name: 'Player', width: 200, height: 20, layoutMode: 'HORIZONTAL' });
    const track = e.add('FRAME', row, { name: 'Track', width: 100, height: 4 });
    const loaded = e.add('FRAME', track, { name: 'Loaded', x: 0, width: 50, height: 4, constraints: { horizontal: 'SCALE', vertical: 'MIN' } });
    const active = e.add('RECTANGLE', loaded, { name: 'Active', x: 0, width: 25, height: 4, constraints: { horizontal: 'SCALE', vertical: 'MIN' } });
    const label = e.add('RECTANGLE', row, { name: 'Label', width: 50, height: 10 });
    e.act((doc) => patchNode(doc, track, { layoutSizingHorizontal: 'FILL' } as LayerPatch));
    const main = e.component(row);
    const use = e.instance(main, e.page, { x: 0, y: 200 });
    e.act((doc) => patchNode(doc, mirrorId(use, label), { visible: false } as LayerPatch));
    e.act((doc) => patchNode(doc, main, { width: 300 } as LayerPatch));
    for (const of of [(id: NodeId) => id, (id: NodeId) => mirrorId(use, id)]) {
      const [whole, part, inner] = [track, loaded, active].map((id) => (e.doc().nodes[of(id)] as LayerNode).width) as [number, number, number];
      expect(part / whole).toBeCloseTo(0.5, 2);
      expect(inner / whole).toBeCloseTo(0.25, 2);
    }
    await trip(e.doc());
  });

  it('has a text that an instance keeps at a fixed size say so in Auto Layout too', async () => {
    const e = editor('Fixed text');
    const row = e.add('FRAME', e.page, { name: 'Row', width: 200, height: 40, layoutMode: 'HORIZONTAL' });
    const text = e.add('TEXT', row, { characters: 'Label' });
    const use = e.instance(e.component(row), e.page, { x: 0, y: 200 });
    e.act((doc) => patchNode(doc, use, { overrides: { [text]: { textAutoResize: 'NONE' } } } as LayerPatch));
    const fixed = { textAutoResize: 'NONE', layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED' };
    expect(e.doc().nodes[mirrorId(use, text)]).toMatchObject(fixed);
    expect(repairDocument(e.doc()).repairs).toEqual([]);
    await trip(e.doc());
  });

  it('keeps the direction a text is set to and its language, also where an instance changes them', async () => {
    const e = editor('Languages');
    const kept = 'The language of texts (Figma does not show it; kept for Evora): 2';
    e.add('TEXT', e.page, { name: 'Plain', characters: 'Plain' });
    e.add('TEXT', e.page, { name: 'Arabic', characters: 'مرحبا\nEvora 1.4', direction: 'RTL', language: 'ar' } as LayerPatch);
    e.add('TEXT', e.page, { name: 'List', characters: 'a\nb', listType: 'BULLETED', direction: 'LTR' } as LayerPatch);
    const frame = e.add('FRAME', e.page, { name: 'Button', width: 100, height: 40 });
    const label = e.add('TEXT', frame, { name: 'Label', characters: 'Buy', language: 'en' } as LayerPatch);
    const button = e.component(frame);
    const arabic = e.instance(button, e.page, { x: 0, y: 200 });
    const unsaid = e.instance(button, e.page, { x: 0, y: 300 });
    e.act((doc) => patchNode(doc, mirrorId(arabic, label), { characters: 'شراء', direction: 'RTL', language: 'ar' } as LayerPatch));
    e.act((doc) => patchNode(doc, mirrorId(unsaid, label), { language: '' } as LayerPatch));
    const { changes, doc } = await trip(e.doc(), { notWritten: [kept] });
    expect(documentDifferences(e.doc(), doc)).toEqual([]);
    const lines = (name: string): unknown => (named(changes, name).textData as KiwiObject).lines;
    expect(lines('Plain')).toBeUndefined();
    expect(lines('Arabic')).toMatchObject([{ sourceDirectionality: 'RTL' }, { sourceDirectionality: 'RTL' }]);
    expect(lines('List')).toMatchObject([{ lineType: 'UNORDERED_LIST', sourceDirectionality: 'LTR' }, { lineType: 'UNORDERED_LIST', sourceDirectionality: 'LTR' }]);
    const texts = Object.values(doc.nodes).filter((node): node is TextNode => node.type === 'TEXT');
    expect(texts.find((node) => node.characters === 'شراء')).toMatchObject({ direction: 'RTL', language: 'ar' });
  });

  it('takes the direction paragraphs agree on, and a language Figma names over its own', () => {
    const line = (sourceDirectionality?: string): KiwiObject => (sourceDirectionality ? { sourceDirectionality } : {});
    expect(figDirectionIn(undefined, 'a')).toEqual({ direction: 'AUTO', mixed: false });
    expect(figDirectionIn([line('RTL'), line('RTL')], 'a\nb')).toEqual({ direction: 'RTL', mixed: false });
    expect(figDirectionIn([line('RTL'), line('LTR')], 'a\nb')).toEqual({ direction: 'AUTO', mixed: true });
    expect(figDirectionIn([line('RTL')], 'a\nb')).toEqual({ direction: 'AUTO', mixed: true });
    expect(figLanguageIn({})).toBeUndefined();
    expect(figLanguageIn({ pluginData: [figLanguageOut('ar')] })).toBe('ar');
    expect(figLanguageIn({ pluginData: [figLanguageOut('ar')], textLanguage: 'he' })).toBe('he');
    expect(figLanguageIn({ textLanguage: '?!' })).toBeUndefined();
  });
});
