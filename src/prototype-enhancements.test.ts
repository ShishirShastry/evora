import { describe, expect, it } from 'vitest';
import {
  addElseIf,
  addFlow,
  addLayer,
  addMode,
  addReaction,
  adjacentFrame,
  approximateMeasurer,
  carryScroll,
  compileSchema,
  createCollection,
  createComponent,
  createComponentSet,
  createDocument,
  createInstance,
  createVariable,
  DEFAULT_TRANSITION,
  describeFlow,
  durationOf,
  ease,
  encodeBinarySchema,
  flowsOf,
  formatCubicBezier,
  getLayer,
  getPages,
  imagePaint,
  matchedLayers,
  momentumStep,
  moveItem,
  newAction,
  newTrigger,
  parseCubicBezier,
  parseSchemaText,
  patchNode,
  placeManualOverlay,
  Player,
  readFig,
  repairDocument,
  scrollbarFor,
  setVariableValue,
  sha256Hex,
  smartAnimate,
  solidPaint,
  springAt,
  springDuration,
  SPRING_PRESETS,
  type Action,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type GradientPaint,
  type KiwiObject,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type ShadowEffect,
  type Transition,
} from './core';
import { presentOptions, parsePresentHash, withPresentOptions } from './ui/prototype/links';
import { parseRoute } from './ui/App';
import { createEditorStore, type EditorStore } from './state/editorStore';

/**
 * The prototyping additions that go past Figma's or catch up with it:
 * one-way mouse enter and mouse down with waits, back and spring easings,
 * overlays placed beside what opened them, what navigation keeps and resets,
 * richer Smart Animate, set variable mode, else-if and reordering, flick
 * scrolling and scroll bars, flow descriptions and the presentation's keys
 * and link options. Played with the headless player.
 */

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const INSTANT: Transition = { ...DEFAULT_TRANSITION, type: 'INSTANT' };
const linear = (type: Transition['type'], duration: number, more: Partial<Transition> = {}): Transition => ({ ...DEFAULT_TRANSITION, type, duration, easing: 'LINEAR', ...more });

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);

function make(store: EditorStore, fn: (doc: Document) => { doc: Document; id: string } | null): string {
  let id = '';
  act(store, (doc) => {
    const out = fn(doc) as { doc: Document; id: string };
    id = out.id;
    return out.doc;
  });
  return id;
}
const add = (store: EditorStore, type: LayerType, parentId: NodeId, props: LayerPatch): NodeId => make(store, (doc) => addLayer(doc, type, parentId, props));
const react = (store: EditorStore, layerId: NodeId, trigger: Parameters<typeof newTrigger>, actions: Action[]): string => make(store, (doc) => addReaction(doc, layerId, newTrigger(...trigger), actions));
const play = (store: EditorStore, startId: NodeId, viewport?: { width: number; height: number }): Player => new Player({ doc: now(store), startId, measurer: approximateMeasurer, viewport });
const staged = (player: Player, id: NodeId): LayerNode => player.stage().nodes[id] as LayerNode;

/** Two 200 × 300 screens; the first has a 100 × 40 button at (20, 20). */
function screens(): { store: EditorStore; pageId: NodeId; a: NodeId; b: NodeId; button: NodeId } {
  const store = createEditorStore(createDocument('Prototype'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const a = add(store, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 300, name: 'Home' });
  const b = add(store, 'FRAME', pageId, { x: 400, y: 0, width: 200, height: 300, name: 'Detail', fills: [solidPaint(BLUE)] });
  const button = add(store, 'RECTANGLE', a, { x: 20, y: 20, width: 100, height: 40, name: 'Button', fills: [solidPaint(RED)] });
  return { store, pageId, a, b, button };
}

describe('back and spring easings, and the curve as CSS', () => {
  it('overshoots with the back curves and ends where it should', () => {
    const at = (easing: Transition['easing'], t: number): number => ease({ ...DEFAULT_TRANSITION, easing }, t);
    expect(Math.min(...[0.1, 0.2, 0.3].map((t) => at('EASE_IN_BACK', t)))).toBeLessThan(0);
    expect(Math.max(...[0.5, 0.6, 0.7, 0.8].map((t) => at('EASE_OUT_BACK', t)))).toBeGreaterThan(1);
    for (const easing of ['EASE_IN_BACK', 'EASE_OUT_BACK', 'EASE_IN_OUT_BACK'] as const) {
      expect(at(easing, 0)).toBe(0);
      expect(at(easing, 1)).toBe(1);
    }
  });

  it('runs springs for as long as they take to settle, bouncy ones past the end and back', () => {
    for (const spring of Object.values(SPRING_PRESETS)) {
      const ms = springDuration(spring);
      expect(ms).toBeGreaterThan(100);
      expect(ms).toBeLessThan(3000);
      expect(Math.abs(springAt(spring, ms / 1000) - 1)).toBeLessThan(2e-3);
    }
    // A bouncy spring overshoots; a heavily damped one never does.
    const bouncy = Array.from({ length: 50 }, (_, i) => ease({ ...DEFAULT_TRANSITION, easing: 'BOUNCY' }, i / 50));
    expect(Math.max(...bouncy)).toBeGreaterThan(1.05);
    const damped = { mass: 1, stiffness: 100, damping: 40 };
    expect(Math.max(...Array.from({ length: 50 }, (_, i) => springAt(damped, i / 20)))).toBeLessThanOrEqual(1);
    expect(springAt({ mass: 1, stiffness: 100, damping: 20 }, 0.5)).toBeCloseTo(1 - Math.exp(-5) * 6, 6);
    // The time of a spring transition is its settling time, whatever duration it was given.
    const custom: Transition = { ...DEFAULT_TRANSITION, easing: 'CUSTOM_SPRING', duration: 50, spring: { mass: 1, stiffness: 300, damping: 20 } };
    expect(durationOf(custom)).toBe(springDuration(SPRING_PRESETS.QUICK));
    expect(durationOf({ ...DEFAULT_TRANSITION, duration: 450 })).toBe(450);
    expect(ease(custom, 1)).toBe(1);
  });

  it('plays a spring transition for its settling time', () => {
    const s = screens();
    react(s.store, s.button, ['ON_CLICK'], [newAction('NAVIGATE', { destinationId: s.b, transition: { ...DEFAULT_TRANSITION, type: 'PUSH', easing: 'SLOW', duration: 10 } })]);
    const player = play(s.store, s.a);
    player.pointerMove({ x: 30, y: 30 });
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    const settle = springDuration(SPRING_PRESETS.SLOW);
    player.advance(settle / 2);
    expect(player.busy).toBe(true);
    player.advance(settle + 1);
    expect(player.busy).toBe(false);
  });

  it('reads and writes curves as CSS', () => {
    expect(parseCubicBezier('cubic-bezier(0.2, 0.8, 0.2, 1)')).toEqual([0.2, 0.8, 0.2, 1]);
    expect(parseCubicBezier(' 0.3, -0.5, 0.7, 1.5 ')).toEqual([0.3, -0.5, 0.7, 1.5]);
    expect(parseCubicBezier('ease-in-out')).toEqual([0.42, 0, 0.58, 1]);
    expect(parseCubicBezier('cubic-bezier(2, 0, 0, 1)')).toBeNull();
    expect(parseCubicBezier('bounce')).toBeNull();
    expect(formatCubicBezier([0.42, 0, 0.58, 1])).toBe('cubic-bezier(0.42, 0, 0.58, 1)');
  });
});

describe('one-way mouse enter and mouse down, and waits on pointer triggers', () => {
  it('runs mouse enter once and keeps it; a wait is called off when the pointer leaves first', () => {
    const s = screens();
    react(s.store, s.button, ['MOUSE_ENTER_ONCE'], [newAction('NAVIGATE', { destinationId: s.b, transition: INSTANT })]);
    const player = play(s.store, s.a);
    player.pointerMove({ x: 30, y: 30 });
    expect(player.screenId).toBe(s.b);
    player.pointerMove({ x: 190, y: 290 });
    expect(player.screenId).toBe(s.b);

    act(s.store, (doc) => patchNode(doc, s.button, { reactions: [] } as LayerPatch));
    react(s.store, s.button, ['MOUSE_ENTER_ONCE', { wait: 300 }], [newAction('NAVIGATE', { destinationId: s.b, transition: INSTANT })]);
    const waiting = play(s.store, s.a);
    waiting.pointerMove({ x: 30, y: 30 });
    waiting.advance(200);
    expect(waiting.screenId).toBe(s.a);
    waiting.pointerMove({ x: 190, y: 290 });
    waiting.advance(600);
    expect(waiting.screenId).toBe(s.a);
    waiting.pointerMove({ x: 30, y: 30 });
    waiting.advance(950);
    expect(waiting.screenId).toBe(s.b);
  });

  it('runs mouse down when pressed, before the press is let go, and keeps it', () => {
    const s = screens();
    react(s.store, s.button, ['MOUSE_DOWN'], [newAction('OPEN_OVERLAY', { destinationId: s.b, transition: INSTANT })]);
    const player = play(s.store, s.a);
    // A layer with mouse down is shown among what can be clicked.
    expect(player.hotspots().length).toBe(1);
    player.pointerMove({ x: 30, y: 30 });
    player.pointerDown({ x: 30, y: 30 });
    expect(player.overlays).toEqual([s.b]);
    player.pointerUp({ x: 30, y: 30 });
    expect(player.overlays).toEqual([s.b]);

    // With a wait, letting go first calls it off; holding on runs it.
    act(s.store, (doc) => patchNode(doc, s.button, { reactions: [] } as LayerPatch));
    react(s.store, s.button, ['MOUSE_DOWN', { wait: 500 }], [newAction('OPEN_OVERLAY', { destinationId: s.b, transition: INSTANT })]);
    const held = play(s.store, s.a);
    held.pointerDown({ x: 30, y: 30 });
    held.advance(200);
    held.pointerUp({ x: 30, y: 30 });
    held.advance(900);
    expect(held.overlays).toEqual([]);
    held.pointerDown({ x: 30, y: 30 });
    held.advance(1500);
    expect(held.overlays).toEqual([s.b]);
  });

  it('waits before mouse leave and mouse up when asked, and keeps the wait through saving', () => {
    const s = screens();
    const leave = react(s.store, s.button, ['MOUSE_LEAVE', { wait: 250 }], [newAction('NAVIGATE', { destinationId: s.b, transition: INSTANT })]);
    const player = play(s.store, s.a);
    player.pointerMove({ x: 30, y: 30 });
    player.pointerMove({ x: 150, y: 200 });
    expect(player.screenId).toBe(s.a);
    player.advance(260);
    expect(player.screenId).toBe(s.b);
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(s.store))));
    expect(reopened.repairs).toEqual([]);
    expect(getLayer(reopened.doc, s.button)?.reactions.find((reaction) => reaction.id === leave)?.trigger).toEqual({ type: 'MOUSE_LEAVE', delay: 800, key: '', wait: 250 });
  });
});

describe('overlays beside what opened them', () => {
  function popover(): ReturnType<typeof screens> & { menu: NodeId } {
    const s = screens();
    const menu = add(s.store, 'FRAME', s.pageId, { x: 800, y: 0, width: 80, height: 100, name: 'Menu' });
    act(s.store, (doc) => patchNode(doc, menu, { overlayPosition: 'MANUAL', overlayBackground: { color: RED, opacity: 0.4, blur: 12 } } as LayerPatch));
    return { ...s, menu };
  }

  it('opens a manual overlay at an offset from the layer that opened it, kept on the screen', () => {
    const s = popover();
    react(s.store, s.button, ['ON_CLICK'], [newAction('OPEN_OVERLAY', { destinationId: s.menu, transition: INSTANT, overlayOffset: { x: 0, y: 44 } })]);
    const player = play(s.store, s.a);
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    expect(player.overlays).toEqual([s.menu]);
    expect(staged(player, s.menu)).toMatchObject({ x: 20, y: 64 });
    // The screen behind it is blurred as well as tinted.
    expect((player.stage().nodes[`dim:${s.menu}`] as LayerNode).effects).toMatchObject([{ type: 'BACKGROUND_BLUR', radius: 12 }]);
  });

  it('flips above the layer near the bottom, and stays inside the screen', () => {
    expect(placeManualOverlay({ x: 20, y: 250, width: 100, height: 40 }, { x: 0, y: 44 }, { width: 80, height: 100 }, { width: 200, height: 300 })).toEqual({ x: 20, y: 146 });
    expect(placeManualOverlay({ x: 180, y: 10, width: 10, height: 10 }, { x: 0, y: 0 }, { width: 80, height: 100 }, { width: 200, height: 300 })).toEqual({ x: 120, y: 10 });
    expect(placeManualOverlay(null, { x: 5, y: 6 }, { width: 80, height: 100 }, { width: 200, height: 300 })).toEqual({ x: 5, y: 6 });
  });

  it('closes with Back the way it opened, and with Escape when a click outside would close it', () => {
    const s = popover();
    react(s.store, s.button, ['ON_CLICK'], [newAction('OPEN_OVERLAY', { destinationId: s.menu, transition: linear('MOVE_IN', 100, { direction: 'BOTTOM' }) })]);
    const player = play(s.store, s.a);
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    player.advance(200);
    player.back();
    expect(player.overlays).toEqual([]);
    // Still on its way out, back up the way it came in.
    player.advance(250);
    expect(staged(player, s.menu).y).toBeLessThan(20);
    expect(staged(player, s.menu).y).toBeCloseTo(20 - 150);
    player.advance(400);
    expect(player.stage().nodes[s.menu]?.parentId).not.toBe('prototype-stage');
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    player.advance(600);
    expect(player.key('Escape')).toBe(true);
    expect(player.overlays).toEqual([]);
  });

  it('swaps the screen, with no step back, when no overlay is open', () => {
    const s = screens();
    react(s.store, s.button, ['ON_CLICK'], [newAction('SWAP_OVERLAY', { destinationId: s.b, transition: INSTANT })]);
    const player = play(s.store, s.a);
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    expect(player.screenId).toBe(s.b);
    expect(player.overlays).toEqual([]);
    expect(player.canGoBack).toBe(false);
  });
});

describe('what navigation keeps and resets', () => {
  it('keeps how far frames of the same name are scrolled when asked', () => {
    const s = screens();
    const list = (parent: NodeId): NodeId => {
      const frame = add(s.store, 'FRAME', parent, { x: 0, y: 100, width: 200, height: 100, name: 'List' });
      act(s.store, (doc) => patchNode(doc, frame, { overflow: 'VERTICAL' } as LayerPatch));
      add(s.store, 'RECTANGLE', frame, { x: 0, y: 0, width: 200, height: 400, name: 'Items' });
      return frame;
    };
    const one = list(s.a);
    const two = list(s.b);
    react(s.store, s.button, ['ON_CLICK'], [newAction('NAVIGATE', { destinationId: s.b, transition: INSTANT, preserveScroll: true })]);
    const player = play(s.store, s.a);
    player.wheel({ x: 50, y: 150 }, 0, 120);
    expect(player.scrollOf(one)).toEqual({ x: 0, y: 120 });
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    expect(player.scrollOf(two)).toEqual({ x: 0, y: 120 });
    expect(carryScroll(now(s.store), s.a, { [one]: { x: 0, y: 5 } }, s.b)).toEqual({ [two]: { x: 0, y: 5 } });
  });

  it('resets component state on the destination when asked; otherwise it remembers', () => {
    const s = screens();
    const variant = (name: string, y: number): NodeId => {
      const frame = add(s.store, 'FRAME', s.pageId, { x: 800, y, width: 40, height: 20, name });
      act(s.store, (doc) => (createComponent(doc, [frame]) as { doc: Document }).doc);
      return frame;
    };
    const off = variant('Off', 0);
    const on = variant('On', 40);
    make(s.store, (doc) => createComponentSet(doc, [off, on]));
    react(s.store, off, ['ON_CLICK'], [newAction('CHANGE_TO', { destinationId: on, transition: INSTANT })]);
    const toggle = make(s.store, (doc) => createInstance(doc, off, { parentId: s.b, at: { x: 0, y: 0 } }));
    react(s.store, s.button, ['ON_CLICK'], [newAction('NAVIGATE', { destinationId: s.b, transition: INSTANT })]);
    const back = add(s.store, 'RECTANGLE', s.b, { x: 100, y: 200, width: 50, height: 50, name: 'Back' });
    react(s.store, back, ['ON_CLICK'], [newAction('NAVIGATE', { destinationId: s.a, transition: INSTANT })]);
    const tap = (player: Player, x: number, y: number): void => {
      player.pointerDown({ x, y });
      player.pointerUp({ x, y });
    };
    const shown = (player: Player): NodeId | null => (player.doc.nodes[toggle] as FrameNode).componentId;

    const remembering = play(s.store, s.a);
    tap(remembering, 30, 30);
    tap(remembering, 10, 10);
    expect(shown(remembering)).toBe(on);
    tap(remembering, 120, 220);
    tap(remembering, 30, 30);
    expect(shown(remembering)).toBe(on);

    const button = getLayer(now(s.store), s.button) as LayerNode;
    act(s.store, (doc) => patchNode(doc, s.button, { reactions: [{ ...button.reactions[0]!, actions: [newAction('NAVIGATE', { destinationId: s.b, transition: INSTANT, resetComponents: true })] }] } as LayerPatch));
    const resetting = play(s.store, s.a);
    tap(resetting, 30, 30);
    tap(resetting, 10, 10);
    expect(shown(resetting)).toBe(on);
    tap(resetting, 120, 220);
    tap(resetting, 30, 30);
    expect(shown(resetting)).toBe(off);
  });
});

describe('Smart Animate, richer', () => {
  it('moves gradients, shadows and corners, turns the short way, and cross-fades images', () => {
    const s = screens();
    const gradient = (color: typeof RED, x: number): GradientPaint => ({ type: 'GRADIENT_LINEAR', stops: [{ position: 0, color, opacity: 1 }, { position: 1, color: BLUE, opacity: 1 }], from: { x, y: 0 }, to: { x: 1, y: 1 }, opacity: 1, visible: true });
    const shadow = (offsetY: number, blur: number): ShadowEffect => ({ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0 }, opacity: 0.5, offsetX: 0, offsetY, blur, spread: 0, visible: true });
    const card = (parent: NodeId, props: LayerPatch): NodeId => add(s.store, 'RECTANGLE', parent, { name: 'Card', width: 50, height: 50, ...props });
    card(s.a, { fills: [gradient(RED, 0)], effects: [shadow(0, 0)], rotation: 350, cornerRadii: [0, 0, 0, 0], strokes: [imagePaint('a'.repeat(64))] } as LayerPatch);
    const to = card(s.b, { fills: [gradient({ r: 0, g: 1, b: 0 }, 1)], effects: [shadow(10, 20)], rotation: 10, cornerRadii: [8, 8, 0, 0], strokes: [imagePaint('b'.repeat(64))] } as LayerPatch);
    const doc = now(s.store);
    const half = smartAnimate(doc, s.a, doc, s.b, 0.5)[to] as LayerNode & { cornerRadii: number[] };
    const fill = half.fills[0] as GradientPaint;
    expect(fill.stops[0]?.color).toEqual({ r: 0.5, g: 0.5, b: 0 });
    expect(fill.from.x).toBe(0.5);
    expect(half.effects[0]).toMatchObject({ offsetY: 5, blur: 10 });
    expect(Math.abs(half.rotation % 360)).toBeCloseTo(0);
    expect(half.cornerRadii).toEqual([4, 4, 0, 0]);
    expect(half.strokes.map((paint) => paint.type)).toEqual(['IMAGE', 'IMAGE']);
    expect(half.strokes[1]?.opacity).toBe(0.5);
    // Overshoot never makes a size or an opacity less than nothing.
    const over = smartAnimate(doc, s.b, doc, s.a, -0.6)[s.button] as LayerNode | undefined;
    expect(over === undefined || over.opacity >= 0).toBe(true);
  });

  it('Smart-Animates matching layers in a push while the rest pushes', () => {
    const s = screens();
    add(s.store, 'RECTANGLE', s.b, { x: 60, y: 120, width: 100, height: 40, name: 'Button' });
    const other = add(s.store, 'RECTANGLE', s.b, { x: 0, y: 250, width: 20, height: 20, name: 'Only here' });
    react(s.store, s.button, ['ON_CLICK'], [newAction('NAVIGATE', { destinationId: s.b, transition: linear('PUSH', 100, { direction: 'LEFT', matchLayers: true }) })]);
    const doc = now(s.store);
    expect(matchedLayers(doc, s.a, doc, s.b, 0.5)?.top.length).toBe(1);
    const player = play(s.store, s.a);
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    player.advance(50);
    const target = Object.values(player.stage().nodes).find((node) => node.name === 'Button' && node.parentId === s.b) as LayerNode;
    // Halfway between (20, 20) and (60, 120), on the screen, though its screen is half pushed in.
    expect(target.x + (staged(player, s.b).x)).toBeCloseTo(40);
    expect(target.y).toBeCloseTo(70);
    expect(staged(player, other).x).toBe(0);
    expect(staged(player, s.b).x).toBeCloseTo(100);
    // The source's own copy is hidden while the destination's moves.
    expect(staged(player, s.button).opacity).toBe(0);
  });
});

describe('set variable mode, else if and reordering', () => {
  it('switches a collection to a mode, or to the next one round', () => {
    const s = screens();
    const theme = make(s.store, (doc) => createCollection(doc, 'Theme'));
    const dark = make(s.store, (doc) => addMode(doc, theme, 'Dark'));
    const light = now(s.store).variableCollections[theme]!.modes[0]!.id;
    const ink = make(s.store, (doc) => createVariable(doc, theme, 'STRING', 'ink', 'black'));
    act(s.store, (doc) => setVariableValue(doc, ink, dark, 'white'));
    react(s.store, s.button, ['ON_CLICK'], [newAction('SET_VARIABLE_MODE', { collectionId: theme })]);
    react(s.store, s.a, ['ON_KEY', { key: 'l' }], [newAction('SET_VARIABLE_MODE', { collectionId: theme, modeId: light })]);
    const player = play(s.store, s.a);
    expect(player.value('ink')).toBe('black');
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    expect(player.value('ink')).toBe('white');
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    expect(player.value('ink')).toBe('black');
    player.pointerDown({ x: 30, y: 30 });
    player.pointerUp({ x: 30, y: 30 });
    player.key('l');
    expect(player.value('ink')).toBe('black');
    // The design is as it was, and the action is kept through saving and opening.
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(s.store))));
    expect(reopened.repairs).toEqual([]);
    expect(getLayer(reopened.doc, s.a)?.reactions[0]?.actions[0]).toMatchObject({ type: 'SET_VARIABLE_MODE', collectionId: theme, modeId: light });
  });

  it('adds else-if blocks as a chain of conditions and moves actions', () => {
    const condition = newAction('CONDITIONAL', { expression: 'true' });
    const once = addElseIf(condition);
    expect(once.otherwise.map((action) => action.type)).toEqual(['CONDITIONAL']);
    const twice = addElseIf(once);
    expect(twice.otherwise[0]?.otherwise.map((action) => action.type)).toEqual(['CONDITIONAL']);
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });

  it('keeps every new field through saving and opening, and leaves out what is not set', () => {
    const s = screens();
    const transition: Transition = { ...DEFAULT_TRANSITION, type: 'PUSH', easing: 'CUSTOM_SPRING', spring: { mass: 2, stiffness: 200, damping: 12 }, matchLayers: true };
    react(s.store, s.button, ['ON_CLICK'], [
      newAction('NAVIGATE', { destinationId: s.b, transition, preserveScroll: true, resetComponents: true }),
      newAction('OPEN_OVERLAY', { destinationId: s.b, overlayOffset: { x: 4, y: -8 } }),
      newAction('OPEN_LINK', { expression: 'https://example.com', newTab: false }),
    ]);
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(s.store))));
    expect(reopened.repairs).toEqual([]);
    const actions = getLayer(reopened.doc, s.button)?.reactions[0]?.actions ?? [];
    expect(actions[0]).toMatchObject({ preserveScroll: true, resetComponents: true, transition: { easing: 'CUSTOM_SPRING', spring: { mass: 2, stiffness: 200, damping: 12 }, matchLayers: true } });
    expect(actions[1]?.overlayOffset).toEqual({ x: 4, y: -8 });
    expect(actions[2]?.newTab).toBe(false);
    const plain = repairDocument(JSON.parse(JSON.stringify(createDocument('Plain')))).doc;
    expect(JSON.stringify(plain)).not.toContain('preserveScroll');
    // Out of range springs are mended.
    const raw = JSON.parse(JSON.stringify(now(s.store))) as { nodes: Record<string, { reactions: { actions: { transition: { spring: { mass: number } } }[] }[] }> };
    raw.nodes[s.button]!.reactions[0]!.actions[0]!.transition.spring.mass = -5;
    expect(getLayer(repairDocument(raw).doc, s.button)?.reactions[0]?.actions[0]?.transition.spring?.mass).toBe(0.01);
  });
});

describe('scrolling like a device', () => {
  it('carries a flick on, slowing down, and stops when touched', () => {
    const s = screens();
    const long = add(s.store, 'RECTANGLE', s.a, { x: 0, y: 0, width: 200, height: 2000, name: 'Long' });
    act(s.store, (doc) => patchNode(doc, s.a, { overflow: 'VERTICAL' } as LayerPatch));
    expect(long).toBeTruthy();
    const player = play(s.store, s.a);
    player.advance(1000);
    player.pointerDown({ x: 100, y: 250 });
    player.advance(1010);
    player.pointerMove({ x: 100, y: 230 });
    player.advance(1020);
    player.pointerMove({ x: 100, y: 200 });
    player.pointerUp({ x: 100, y: 200 });
    const released = player.scrollOf(s.a).y;
    expect(player.busy).toBe(true);
    player.advance(1200);
    const later = player.scrollOf(s.a).y;
    expect(later).toBeGreaterThan(released);
    expect(player.scrollbars().length).toBe(1);
    player.advance(4000);
    player.advance(6000);
    expect(player.busy).toBe(false);
    expect(player.scrollbars()).toEqual([]);
    const step = momentumStep({ x: 0, y: 1 }, 16);
    expect(step.delta.y).toBeGreaterThan(15);
    expect(step.delta.y).toBeLessThan(16);
    expect(momentumStep({ x: 0, y: 0.01 }, 16).velocity).toBeNull();
  });

  it('draws scroll bars as long as the view is of the content, and fades them', () => {
    const [bar] = scrollbarFor({ x: 0, y: 0, width: 100, height: 200 }, { x: 0, y: 200 }, { x: 0, y: 200 }, 0);
    expect(bar).toMatchObject({ x: 94, height: 100, y: 100, opacity: 1 });
    expect(scrollbarFor({ x: 0, y: 0, width: 100, height: 200 }, { x: 0, y: 0 }, { x: 0, y: 200 }, 950)[0]?.opacity).toBeCloseTo(0.5);
    expect(scrollbarFor({ x: 0, y: 0, width: 100, height: 200 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 0)).toEqual([]);
  });
});

describe('flows and the presentation', () => {
  it('describes flows, and keeps the description', () => {
    const s = screens();
    const flow = make(s.store, (doc) => addFlow(doc, s.a, 'Checkout'));
    act(s.store, (doc) => describeFlow(doc, s.pageId, flow, '  Buy a red shirt.  '));
    expect(flowsOf(now(s.store), s.pageId)[0]).toMatchObject({ name: 'Checkout', description: 'Buy a red shirt.' });
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(s.store))));
    expect(flowsOf(reopened.doc, s.pageId)[0]?.description).toBe('Buy a red shirt.');
    act(s.store, (doc) => describeFlow(doc, s.pageId, flow, ''));
    expect(flowsOf(now(s.store), s.pageId)[0]).toEqual({ id: flow, name: 'Checkout', startId: s.a });
  });

  it('goes to the next and previous frame, round the ends', () => {
    const s = screens();
    expect(adjacentFrame(now(s.store), s.a, 1)).toBe(s.b);
    expect(adjacentFrame(now(s.store), s.a, -1)).toBe(s.b);
    const player = play(s.store, s.a);
    expect(player.goTo(s.b)).toBe(true);
    expect(player.screenId).toBe(s.b);
    expect(player.goTo(s.b)).toBe(false);
    player.back();
    expect(player.screenId).toBe(s.a);
  });

  it('reads hide-ui and scaling from a prototype link, which still opens', () => {
    expect(presentOptions('#/doc/abc/present/f1?hide-ui=1&scaling=width')).toEqual({ hideUi: true, scaling: 'WIDTH' });
    expect(presentOptions('#/doc/abc/present')).toEqual({ hideUi: false, scaling: null });
    expect(parsePresentHash('#/doc/abc/present/f1?hide-ui=1')).toEqual({ docId: 'abc', startId: 'f1' });
    expect(parseRoute('#/proto/abc/f1?scaling=fit')).toMatchObject({ screen: 'prototype', id: 'abc', startId: 'f1' });
    expect(withPresentOptions('https://x.test/#/doc/abc/present', { hideUi: true, scaling: 'ACTUAL' })).toBe('https://x.test/#/doc/abc/present?hide-ui=1&scaling=actual');
  });
});

describe('a Figma file with these', () => {
  const SCHEMA = `
    struct GUID { uint sessionID; uint localID; }
    struct Vector { float x; float y; }
    struct Matrix { float m00; float m01; float m02; float m10; float m11; float m12; }
    message ParentIndex { GUID guid = 1; string position = 2; }
    message PrototypeEvent { string interactionType = 1; float transitionTimeout = 2; }
    message PrototypeAction { string connectionType = 1; string navigationType = 2; GUID transitionNodeID = 3; string transitionType = 4; float transitionDuration = 5; string easingType = 6; float[] easingFunction = 7; bool transitionShouldSmartAnimate = 8; Vector overlayRelativePosition = 9; bool transitionPreserveScroll = 10; bool transitionResetInteractiveComponents = 11; }
    message PrototypeInteraction { PrototypeEvent event = 1; PrototypeAction[] actions = 2; }
    message PrototypeStartingPoint { string name = 1; string description = 2; }
    message NodeChange {
      GUID guid = 1; ParentIndex parentIndex = 2; string type = 3; string name = 4; Vector size = 5; Matrix transform = 6;
      PrototypeInteraction[] prototypeInteractions = 7; string overlayPositionType = 8; PrototypeStartingPoint prototypeStartingPoint = 9;
    }
    message Blob { byte[] bytes = 1; }
    message Message { uint type = 1; NodeChange[] nodeChanges = 2; Blob[] blobs = 3; }
  `;
  const g = (session: number, local: number): KiwiObject => ({ sessionID: session, localID: local });
  const at = (x: number, y: number): KiwiObject => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });

  it('reads one-way mouse enter and mouse down with delays, back and spring easings, matching layers, manual overlays and flow descriptions', async () => {
    const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
    const env: FigEnvironment = { inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)), deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)), sha256Hex, measurer: approximateMeasurer };
    const schema = parseSchemaText(SCHEMA);
    const to = (extra: KiwiObject): KiwiObject[] => [{ connectionType: 'INTERNAL_NODE', navigationType: 'NAVIGATE', transitionNodeID: g(1, 2), transitionType: 'PUSH_LEFT', transitionDuration: 0.3, ...extra }];
    const message = compileSchema(schema).encode('Message', {
      type: 1,
      blobs: [],
      nodeChanges: [
        { guid: g(0, 0), type: 'DOCUMENT', name: 'Document' },
        { guid: g(0, 1), type: 'CANVAS', name: 'Page', parentIndex: { guid: g(0, 0), position: 'a' } },
        {
          guid: g(1, 1),
          type: 'FRAME',
          name: 'Screen',
          parentIndex: { guid: g(0, 1), position: 'a' },
          size: { x: 200, y: 300 },
          transform: at(0, 0),
          prototypeStartingPoint: { name: 'Onboarding', description: 'Sign up and land on Home.' },
          prototypeInteractions: [
            { event: { interactionType: 'MOUSE_ENTER', transitionTimeout: 0.4 }, actions: to({ easingType: 'OUT_BACK_CUBIC', transitionShouldSmartAnimate: true, transitionPreserveScroll: true }) },
            { event: { interactionType: 'MOUSE_DOWN' }, actions: to({ easingType: 'CUSTOM_SPRING', easingFunction: [1, 300, 20], transitionResetInteractiveComponents: true }) },
            { event: { interactionType: 'ON_HOVER' }, actions: [{ connectionType: 'INTERNAL_NODE', navigationType: 'OVERLAY', transitionNodeID: g(1, 2), transitionType: 'DISSOLVE', overlayRelativePosition: { x: 4, y: 40 } }] },
          ],
        },
        { guid: g(1, 2), type: 'FRAME', name: 'Menu', parentIndex: { guid: g(0, 1), position: 'b' }, size: { x: 80, y: 100 }, transform: at(400, 0), overlayPositionType: 'MANUAL' },
      ],
    });
    const parts = [encodeBinarySchema(schema), message].map((bytes) => new Uint8Array(zlib.deflateRawSync(bytes)));
    const file = new Uint8Array(12 + parts.reduce((sum, part) => sum + 4 + part.length, 0));
    const view = new DataView(file.buffer);
    file.set(new TextEncoder().encode('fig-kiwi'));
    view.setUint32(8, 101, true);
    let offset = 12;
    for (const part of parts) {
      view.setUint32(offset, part.length, true);
      file.set(part, offset + 4);
      offset += 4 + part.length;
    }
    const read = await readFig(file, 'Figma', env);
    const layers = Object.values(read.doc.nodes) as LayerNode[];
    const screen = layers.find((node) => node.name === 'Screen')!;
    const menu = layers.find((node) => node.name === 'Menu') as FrameNode;
    expect(screen.reactions.map((reaction) => reaction.trigger.type)).toEqual(['MOUSE_ENTER_ONCE', 'MOUSE_DOWN', 'MOUSE_ENTER']);
    expect(screen.reactions[0]?.trigger.wait).toBe(400);
    expect(screen.reactions[0]?.actions[0]).toMatchObject({ preserveScroll: true, transition: { type: 'PUSH', easing: 'EASE_OUT_BACK', matchLayers: true } });
    expect(screen.reactions[1]?.actions[0]).toMatchObject({ resetComponents: true, transition: { easing: 'CUSTOM_SPRING', spring: { mass: 1, stiffness: 300, damping: 20 } } });
    expect(screen.reactions[2]?.actions[0]).toMatchObject({ type: 'OPEN_OVERLAY', overlayOffset: { x: 4, y: 40 } });
    expect(menu.overlayPosition).toBe('MANUAL');
    const pageId = getPages(read.doc)[0]!.id;
    expect(flowsOf(read.doc, pageId)[0]).toMatchObject({ name: 'Onboarding', description: 'Sign up and land on Home.' });
    expect(read.notConverted.join(' ')).not.toMatch(/Spring|beside|own position/);
  });
});
