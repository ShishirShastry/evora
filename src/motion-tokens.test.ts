import { beforeEach, describe, expect, it } from 'vitest';
import {
  addLayer,
  addMode,
  applyMotionPreset,
  applyMotionStyle,
  bindMotionTiming,
  bindSegmentEasing,
  newMotionSound,
  copyTokens,
  createCollection,
  createDocument,
  createMotionStyle,
  createVariable,
  deleteStyle,
  deleteVariable,
  exportCss,
  exportDtcg,
  exportTokens,
  filterVariables,
  getPages,
  importDtcg,
  motionCss,
  moveKeyframe,
  moveMotionStyle,
  newAction,
  parseTokenClip,
  pasteTokens,
  patchNodes,
  Player,
  redefineMotionStyle,
  removeMotionStyle,
  repairDocument,
  sampleTrack,
  setDuration,
  setKeyframe,
  setMotionStyleEasing,
  setMotionStyleTiming,
  setSegmentEasing,
  setVariableMode,
  setVariableValue,
  solidPaint,
  tokenClipText,
  updateStyle,
  variableUsage,
  approximateMeasurer,
  type Document,
  type FrameNode,
  type Keyframe,
  type Motion,
  type MotionProperty,
  type NodeId,
  type VariableType,
  type VariableValue,
} from './core';
import { publishedTokens } from './core/tokens/publishing';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { posedStore } from './state/motionPose';
import { setTimeline } from './state/timeline';

/** Motion with variables (easing and timing, by mode) and one's own animation styles. */

interface Scene {
  store: EditorStore;
  pageId: NodeId;
  frameId: NodeId;
  boxId: NodeId;
  otherId: NodeId;
}

function start(): Scene {
  const empty = createDocument('Motion');
  const pageId = (getPages(empty)[0] as { id: NodeId }).id;
  const frame = addLayer(empty, 'FRAME', pageId, { name: 'Screen', x: 50, y: 60, width: 400, height: 800 });
  const box = addLayer(frame.doc, 'RECTANGLE', frame.id, { name: 'Box', x: 20, y: 30, width: 100, height: 100, fills: [solidPaint({ r: 1, g: 0, b: 0 })] });
  const other = addLayer(box.doc, 'RECTANGLE', frame.id, { name: 'Other', x: 200, y: 300, width: 50, height: 50, opacity: 0.5, fills: [solidPaint({ r: 0, g: 0, b: 1 })] });
  return { store: createEditorStore(other.doc), pageId, frameId: frame.id, boxId: box.id, otherId: other.id };
}

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Test', fn);
function make(store: EditorStore, fn: (doc: Document) => { doc: Document; id: string } | null): string {
  let id = '';
  act(store, (doc) => {
    const made = fn(doc);
    if (!made) throw new Error('Not made');
    id = made.id;
    return made.doc;
  });
  return id;
}
const motionIn = ({ store, frameId }: Pick<Scene, 'store' | 'frameId'>): Motion => (now(store).nodes[frameId] as FrameNode).motion as Motion;
const setMotion = ({ store, frameId }: Scene, fn: (motion: Motion) => Motion | undefined): void => act(store, (doc) => patchNodes(doc, { [frameId]: { motion: fn((doc.nodes[frameId] as FrameNode).motion as Motion) } as Partial<FrameNode> }));
const frames = (scene: Scene, id: NodeId, property: MotionProperty): Keyframe[] => motionIn(scene).tracks.find((track) => track.nodeId === id && track.property === property)?.keyframes ?? [];
const keys = (scene: Scene, id: NodeId, property: MotionProperty): [number, unknown][] => frames(scene, id, property).map((frame) => [frame.time, frame.value]);
const slide = (id: NodeId): Motion => setKeyframe(setKeyframe(undefined, id, 'x', 100, 20, 'LINEAR'), id, 'x', 400, 220, 'LINEAR');

/** A variable with a value in each of two modes. */
function twoModes(store: EditorStore, type: VariableType, name: string, one: VariableValue, two: VariableValue): { id: string; collection: string; second: string } {
  const collection = make(store, (doc) => createCollection(doc, `${name} set`));
  const id = make(store, (doc) => createVariable(doc, collection, type, name));
  const second = make(store, (doc) => addMode(doc, collection, 'Fast'));
  const first = now(store).variableCollections[collection]!.modes[0]!.id;
  act(store, (doc) => setVariableValue(setVariableValue(doc, id, first, one), id, second, two));
  return { id, collection, second };
}

beforeEach(() => setTimeline({ open: false, time: 0, playing: false, scrubbing: false, autoKey: false, frameId: null }));

describe('easing and timing variables', () => {
  it('take values of their own type only, and survive saving', () => {
    const { store } = start();
    const easing = twoModes(store, 'EASING', 'ease', { easing: 'CUSTOM', bezier: [0.1, 0.2, 0.3, 0.4] }, { easing: 'BOUNCY' });
    const timing = twoModes(store, 'TIMING', 'time', 200, 100);
    const doc = now(store);
    const mode = doc.variableCollections[timing.collection]!.modes[0]!.id;
    expect(setVariableValue(doc, timing.id, mode, -1)).toBe(doc);
    expect(setVariableValue(doc, timing.id, mode, { easing: 'LINEAR' })).toBe(doc);
    expect(setVariableValue(doc, easing.id, easing.second, 3)).toBe(doc);
    expect(setVariableValue(doc, easing.id, easing.second, { r: 1, g: 0, b: 0 })).toBe(doc);
    expect(setVariableValue(doc, easing.id, easing.second, { alias: timing.id })).toBe(doc);
    const saved = repairDocument(JSON.parse(JSON.stringify(doc))).doc;
    expect(saved.variables).toEqual(doc.variables);
    expect(filterVariables(doc, { query: 'bouncy' }).map((variable) => variable.id)).toEqual([easing.id]);
  });

  it('a duration follows its variable by mode, keyframes with it, and comes back exactly', () => {
    const scene = start();
    setMotion(scene, () => setKeyframe(slide(scene.boxId), scene.boxId, 'x', 333, 100));
    const time = twoModes(scene.store, 'TIMING', 'time', 1000, 300);
    setMotion(scene, (motion) => bindMotionTiming(motion, 'duration', time.id));
    const before = motionIn(scene);
    act(scene.store, (doc) => setVariableMode(doc, scene.frameId, time.collection, time.second));
    expect(motionIn(scene).duration).toBe(300);
    expect(frames(scene, scene.boxId, 'x').map((frame) => frame.time)).toEqual([30, 99.9, 120]);
    // A keyframe set where one is shown replaces it, also between milliseconds.
    expect(setKeyframe(motionIn(scene), scene.boxId, 'x', 100, 5).tracks[0]!.keyframes.map((frame) => frame.time)).toEqual([30, 99.9, 120]);
    act(scene.store, (doc) => setVariableMode(doc, scene.frameId, time.collection, null));
    expect(motionIn(scene)).toEqual(before);
    // Typing a duration takes it off the variable, and a deleted variable leaves what it gave.
    expect(setDuration(motionIn(scene), 700).durationVariable).toBeUndefined();
    act(scene.store, (doc) => deleteVariable(doc, time.id));
    expect(motionIn(scene).duration).toBe(1000);
    expect('durationVariable' in motionIn(scene)).toBe(false);
  });

  it('the start of a sound moves with it', () => {
    const scene = start();
    const time = twoModes(scene.store, 'TIMING', 'time', 1000, 500);
    setMotion(scene, () => bindMotionTiming({ ...slide(scene.boxId), sounds: [newMotionSound('s', 'a'.repeat(64), 'Beep.wav', 0.3, 600)] }, 'duration', time.id));
    act(scene.store, (doc) => setVariableMode(doc, scene.frameId, time.collection, time.second));
    // Later, but as fast as before.
    expect(motionIn(scene).sounds).toMatchObject([{ start: 300, trimStart: 0, trimEnd: 300 }]);
    act(scene.store, (doc) => setVariableMode(doc, scene.frameId, time.collection, null));
    expect(motionIn(scene).sounds).toMatchObject([{ start: 600 }]);
  });

  it('a very short duration loses no keyframes', () => {
    const scene = start();
    const time = twoModes(scene.store, 'TIMING', 'time', 1000, 0);
    setMotion(scene, () => bindMotionTiming(slide(scene.boxId), 'duration', time.id));
    const before = motionIn(scene);
    act(scene.store, (doc) => setVariableMode(doc, scene.frameId, time.collection, time.second));
    expect(motionIn(scene).duration).toBe(1);
    act(scene.store, (doc) => setVariableMode(doc, scene.frameId, time.collection, null));
    expect(motionIn(scene)).toEqual(before);
  });

  it('an easing follows its variable in the mode of the layer it moves', () => {
    const scene = start();
    const ease = twoModes(scene.store, 'EASING', 'ease', { easing: 'EASE_OUT' }, { easing: 'CUSTOM', bezier: [0.9, 0, 0.1, 1] });
    setMotion(scene, () => bindSegmentEasing(slide(scene.boxId), scene.boxId, 'x', 100, ease.id));
    expect(frames(scene, scene.boxId, 'x')[0]).toMatchObject({ easing: 'EASE_OUT', easingVariable: ease.id });
    act(scene.store, (doc) => setVariableMode(doc, scene.boxId, ease.collection, ease.second));
    expect(frames(scene, scene.boxId, 'x')[0]).toMatchObject({ easing: 'CUSTOM', bezier: [0.9, 0, 0.1, 1] });
    // Choosing an easing by hand takes it off the variable.
    expect(setSegmentEasing(motionIn(scene), scene.boxId, 'x', 100, 'LINEAR').tracks[0]!.keyframes[0]).not.toHaveProperty('easingVariable');
    expect(variableUsage(now(scene.store))[ease.id]!.layers).toEqual([scene.frameId]);
    const saved = repairDocument(JSON.parse(JSON.stringify(now(scene.store)))).doc;
    expect((saved.nodes[scene.frameId] as FrameNode).motion).toEqual(motionIn(scene));
  });

  it('a variable set in a prototype changes the animation', () => {
    const scene = start();
    const time = twoModes(scene.store, 'TIMING', 'time', 1000, 500);
    const ease = twoModes(scene.store, 'EASING', 'ease', { easing: 'LINEAR' }, { easing: 'QUICK' });
    setMotion(scene, () => bindMotionTiming(slide(scene.boxId), 'duration', time.id));
    const id = 'set-time';
    act(scene.store, (doc) =>
      patchNodes(doc, { [scene.otherId]: { reactions: [{ id, trigger: { type: 'ON_CLICK', delay: 0, key: '' }, actions: [newAction('SET_VARIABLE', { variableId: time.id, expression: '500' })] }] } as never }),
    );
    const player = new Player({ doc: now(scene.store), startId: scene.frameId, measurer: approximateMeasurer });
    expect(player.value('time')).toBe(1000);
    // Expressions cannot work with an easing.
    expect(ease.id && player.value('ease')).toBeNull();
    player.pointerDown({ x: 210, y: 310 });
    player.pointerUp({ x: 210, y: 310 });
    expect(player.value('time')).toBe(500);
    expect(((player as unknown as { doc: Document }).doc.nodes[scene.frameId] as FrameNode).motion).toMatchObject({ duration: 500, tracks: [{ keyframes: [{ time: 50 }, { time: 200 }] }] });
    expect(motionIn(scene).duration).toBe(1000);
  });

  it('CSS reads the variables, and the token exports write them', () => {
    const scene = start();
    const ease = twoModes(scene.store, 'EASING', 'motion/ease', { easing: 'EASE_OUT' }, { easing: 'GENTLE' });
    const time = twoModes(scene.store, 'TIMING', 'motion/time', 1000, 250);
    setMotion(scene, () => bindMotionTiming(bindSegmentEasing(slide(scene.boxId), scene.boxId, 'x', 100, ease.id), 'duration', time.id));
    const css = motionCss(now(scene.store), scene.frameId, motionIn(scene));
    // Not in the stops, where browsers do not read variables. One segment without the variable, and each has its own.
    expect(css).toContain('animation-timing-function: cubic-bezier(0, 0, 0.58, 1);');
    expect(css).toContain('var(--motion-time, 1000ms) 1 forwards');
    const all = motionCss(now(scene.store), scene.frameId, bindSegmentEasing(motionIn(scene), scene.boxId, 'x', 400, ease.id));
    expect(all).toContain('var(--motion-time, 1000ms) var(--motion-ease, cubic-bezier(0, 0, 0.58, 1)) 1 forwards');
    expect(all).not.toContain('animation-timing-function');
    const tokens = exportCss(now(scene.store));
    expect(tokens).toContain('--motion-ease: cubic-bezier(0, 0, 0.58, 1);');
    expect(tokens).toContain('--motion-time: 250ms;');
    for (const format of ['scss', 'tailwind', 'swift', 'kotlin'] as const) expect(exportTokens(now(scene.store), format)[0]!.text).not.toMatch(/undefined|NaN|\[object/);
    // Design tokens: as the format has them, and back exactly, springs too.
    const json = exportDtcg(now(scene.store), ease.collection, ease.second) as { motion: { ease: { $type: string; $value: number[] } } };
    expect(json.motion.ease).toMatchObject({ $type: 'cubicBezier' });
    expect(json.motion.ease.$value).toHaveLength(4);
    const back = importDtcg(createDocument('Other'), [{ modeName: 'A', json: { ...json, t: { $type: 'duration', $value: { value: 0.2, unit: 's' } }, c: { $type: 'cubicBezier', $value: [0.1, 0, 0.2, 1] } } }]);
    const values = Object.fromEntries(Object.values(back.doc.variables).map((variable) => [variable.name, [variable.type, Object.values(variable.valuesByMode)[0]]]));
    expect(values).toEqual({ 'motion/ease': ['EASING', { easing: 'GENTLE' }], t: ['TIMING', 200], c: ['EASING', { easing: 'CUSTOM', bezier: [0.1, 0, 0.2, 1] }] });
  });
});

describe('animation styles', () => {
  /** The box slides 200 to the right and fades in, from 100 to 400 ms; that becomes a style. */
  function styled(): Scene & { styleId: string } {
    const scene = start();
    setMotion(scene, () => {
      let motion = slide(scene.boxId);
      motion = setKeyframe(motion, scene.boxId, 'opacity', 100, 0, 'EASE_OUT');
      return setKeyframe(motion, scene.boxId, 'opacity', 250, 1);
    });
    const styleId = make(scene.store, (doc) => createMotionStyle(doc, scene.frameId, scene.boxId, 'Enter'));
    return { ...scene, styleId };
  }

  it('is made from a layer, which looks the same after it', () => {
    const plain = start();
    setMotion(plain, () => slide(plain.boxId));
    const before = frames(plain, plain.boxId, 'x');
    make(plain.store, (doc) => createMotionStyle(doc, plain.frameId, plain.boxId));
    expect(frames(plain, plain.boxId, 'x').map(({ style, ...frame }) => (expect(style).toBeTruthy(), frame))).toEqual(before);
    expect(motionIn(plain).styles).toHaveLength(1);
    expect(createMotionStyle(now(plain.store), plain.frameId, plain.otherId)).toBeNull();
  });

  it('moves another layer from its own place, and follows it, by its own opacity', () => {
    const scene = styled();
    setMotion(scene, () => applyMotionStyle(now(scene.store), scene.frameId, [scene.otherId], scene.styleId, 900));
    expect(keys(scene, scene.otherId, 'x')).toEqual([[900, 200], [1200, 400]]);
    expect(keys(scene, scene.otherId, 'opacity')).toEqual([[900, 0], [1050, 0.5]]);
    // It ran past the end, so the timeline is longer.
    expect(motionIn(scene).duration).toBe(1200);
    act(scene.store, (doc) => patchNodes(doc, { [scene.otherId]: { x: 100 } }));
    expect(keys(scene, scene.otherId, 'x')).toEqual([[900, 100], [1200, 300]]);
    const undo = scene.store.getState().undo;
    undo();
    expect(keys(scene, scene.otherId, 'x')).toEqual([[900, 200], [1200, 400]]);
  });

  it('every layer follows a change of the style, and the timeline makes room', () => {
    const scene = styled();
    setMotion(scene, () => applyMotionStyle(now(scene.store), scene.frameId, [scene.otherId], scene.styleId, 700));
    expect(motionIn(scene).duration).toBe(1000);
    act(scene.store, (doc) => setMotionStyleTiming(doc, scene.styleId, { duration: 600 }));
    expect(frames(scene, scene.boxId, 'x').map((frame) => frame.time)).toEqual([100, 700]);
    expect(frames(scene, scene.otherId, 'x').map((frame) => frame.time)).toEqual([700, 1300]);
    expect(motionIn(scene).duration).toBe(1300);
    act(scene.store, (doc) => setMotionStyleEasing(doc, scene.styleId, { easing: 'BOUNCY' }));
    expect(frames(scene, scene.otherId, 'opacity')[0]!.easing).toBe('BOUNCY');
    // A shorter timeline cuts it short, and it is whole again in a longer one.
    setMotion(scene, (motion) => setDuration(motion, 1000));
    expect(motionIn(scene).duration).toBe(1000);
    expect(frames(scene, scene.otherId, 'x').map((frame) => frame.time)).toEqual([700, 1000]);
    setMotion(scene, (motion) => setDuration(motion, 2000));
    expect(frames(scene, scene.otherId, 'x').map((frame) => frame.time)).toEqual([700, 1300]);
  });

  it('follows variables by the mode of each layer', () => {
    const scene = styled();
    const time = twoModes(scene.store, 'TIMING', 'time', 300, 150);
    const ease = twoModes(scene.store, 'EASING', 'ease', { easing: 'EASE_IN' }, { easing: 'QUICK' });
    act(scene.store, (doc) => setMotionStyleEasing(setMotionStyleTiming(doc, scene.styleId, { variableId: time.id }), scene.styleId, { variableId: ease.id }));
    setMotion(scene, () => applyMotionStyle(now(scene.store), scene.frameId, [scene.otherId], scene.styleId, 0));
    act(scene.store, (doc) => setVariableMode(setVariableMode(doc, scene.otherId, time.collection, time.second), scene.otherId, ease.collection, ease.second));
    expect(frames(scene, scene.boxId, 'x').map((frame) => [frame.time, frame.easing])).toEqual([[100, 'EASE_IN'], [400, 'EASE_IN']]);
    expect(frames(scene, scene.otherId, 'x').map((frame) => [frame.time, frame.easing])).toEqual([[0, 'QUICK'], [150, 'QUICK']]);
    expect(variableUsage(now(scene.store))[time.id]!.styles).toEqual([scene.styleId]);
  });

  it('editing a keyframe by hand takes the layer off the style, keeping the rest', () => {
    const scene = styled();
    for (const edit of [
      (motion: Motion) => setKeyframe(motion, scene.boxId, 'x', 400, 50),
      (motion: Motion) => moveKeyframe(motion, scene.boxId, 'x', 400, 500),
      (motion: Motion) => setSegmentEasing(motion, scene.boxId, 'x', 100, 'SLOW'),
    ]) {
      const edited = edit(motionIn(scene));
      expect(edited.styles).toBeUndefined();
      expect(edited.tracks.flatMap((track) => track.keyframes).some((frame) => frame.style)).toBe(false);
      expect(edited.tracks.find((track) => track.property === 'opacity')!.keyframes).toHaveLength(2);
    }
    // Selecting the same value again is no edit.
    expect(setKeyframe(motionIn(scene), scene.boxId, 'x', 400, 220).styles).toHaveLength(1);
    // A keyframe of its own beside the style's stays when the style changes.
    setMotion(scene, (motion) => setKeyframe(motion, scene.boxId, 'x', 800, 0));
    act(scene.store, (doc) => setMotionStyleTiming(doc, scene.styleId, { duration: 150 }));
    expect(keys(scene, scene.boxId, 'x')).toEqual([[100, 20], [250, 220], [800, 0]]);
  });

  it('can be made anew from a layer, moved, removed, and replaced by a preset', () => {
    const scene = styled();
    setMotion(scene, () => applyMotionStyle(now(scene.store), scene.frameId, [scene.otherId], scene.styleId, 0));
    setMotion(scene, (motion) => setKeyframe(motion, scene.boxId, 'x', 400, 70));
    act(scene.store, (doc) => redefineMotionStyle(doc, scene.styleId, scene.frameId, scene.boxId));
    expect(keys(scene, scene.otherId, 'x')).toEqual([[0, 200], [300, 250]]);
    expect(motionIn(scene).styles).toHaveLength(2);
    const use = motionIn(scene).styles!.find((entry) => entry.nodeId === scene.otherId)!;
    setMotion(scene, (motion) => moveMotionStyle(motion, use.id, 900));
    expect(frames(scene, scene.otherId, 'x').map((frame) => frame.time)).toEqual([900, 1200]);
    expect(motionIn(scene).duration).toBe(1200);
    const preset = applyMotionPreset(now(scene.store), scene.frameId, [scene.otherId], 'FADE_OUT', 900)!;
    expect(preset.styles!.map((entry) => entry.nodeId)).toEqual([scene.boxId]);
    setMotion(scene, (motion) => removeMotionStyle(motion, use.id));
    expect(frames(scene, scene.otherId, 'x')).toEqual([]);
    expect(motionIn(scene).styles).toHaveLength(1);
  });

  it('a deleted style leaves the animation as the timeline’s own', () => {
    const scene = styled();
    act(scene.store, (doc) => deleteStyle(doc, scene.styleId));
    expect(motionIn(scene).styles).toBeUndefined();
    expect(frames(scene, scene.boxId, 'x')).toEqual([{ time: 100, value: 20, easing: 'LINEAR' }, { time: 400, value: 220, easing: 'LINEAR' }]);
  });

  it('is saved, copied to another file with its variables, and published', () => {
    const scene = styled();
    const time = twoModes(scene.store, 'TIMING', 'time', 300, 150);
    act(scene.store, (doc) => setMotionStyleTiming(doc, scene.styleId, { variableId: time.id }));
    const doc = now(scene.store);
    const saved = repairDocument(JSON.parse(JSON.stringify(doc))).doc;
    expect(saved.styles).toEqual(doc.styles);
    expect((saved.nodes[scene.frameId] as FrameNode).motion).toEqual(motionIn(scene));
    const clip = parseTokenClip(tokenClipText(copyTokens(doc, { styles: [scene.styleId], collections: [time.collection] })))!;
    const pasted = pasteTokens(createDocument('Other'), clip).doc;
    const style = Object.values(pasted.styles)[0]!;
    expect(style.motion!.tracks).toEqual(doc.styles[scene.styleId]!.motion!.tracks);
    expect(pasted.variables[style.motion!.durationVariable!]!.name).toBe('time');
    // Without its collection the style keeps the value.
    const alone = Object.values(pasteTokens(createDocument('Other'), copyTokens(doc, { styles: [scene.styleId] })).doc.styles)[0]!;
    expect(alone.motion).toMatchObject({ duration: 300 });
    expect(alone.motion).not.toHaveProperty('durationVariable');
    const hidden = { ...doc, variables: { ...doc.variables, [time.id]: { ...doc.variables[time.id]!, hiddenFromPublishing: true } } };
    expect(Object.keys(publishedTokens(hidden, {}).variables)).toContain(time.id);
    // One from a library is not changed here.
    const remote = { ...doc, styles: { ...doc.styles, [scene.styleId]: { ...doc.styles[scene.styleId]!, remote: 'lib' } } };
    expect(setMotionStyleTiming(remote, scene.styleId, { duration: 5 })).toBe(remote);
    expect(redefineMotionStyle(remote, scene.styleId, scene.frameId, scene.boxId)).toBe(remote);
    expect(updateStyle(doc, scene.styleId, { name: 'Leave' }).styles[scene.styleId]!.motion).toEqual(doc.styles[scene.styleId]!.motion);
  });

  it('keeps what it wrote right while changes are recorded as keyframes', () => {
    const scene = styled();
    const { store, boxId } = scene;
    store.getState().setSelection([boxId]);
    setTimeline({ open: true, autoKey: true, time: 250, frameId: scene.frameId });
    const middle = sampleTrack(motionIn(scene).tracks.find((track) => track.property === 'x')!, 250);
    expect(middle).toBeCloseTo(120, 6);
    posedStore(store).getState().apply('Move', (doc) => patchNodes(doc, { [boxId]: { x: 150 } }));
    // The design is where it was, the style's keyframes are too, and there is one more.
    expect(now(store).nodes[boxId]).toMatchObject({ x: 20 });
    expect(keys(scene, boxId, 'x')).toEqual([[100, 20], [250, 150], [400, 220]]);
    expect(motionIn(scene).styles).toHaveLength(1);
  });
});
