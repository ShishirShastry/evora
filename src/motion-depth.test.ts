import { beforeEach, describe, expect, it } from 'vitest';
import {
  addLayer,
  applyMotionPreset,
  approximateMeasurer,
  createDocument,
  documentAt,
  getPages,
  MOTION_PRESETS,
  motionCss,
  motionJavaScript,
  motionJson,
  motionReact,
  patchNodes,
  poseDocument,
  recordEdit,
  sampleTrack,
  setKeyframe,
  solidPaint,
  type Document,
  type FrameNode,
  type LayerNode,
  type Motion,
  type MotionProperty,
  type NodeId,
  type RGB,
} from './core';
import { exportAnimatedSvg, mergeScenes, sampleTimes } from './engine/export/animatedSvg';
import type { ExportEnvironment } from './engine/export/export';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { COMMANDS, runCommand } from './state/commands';
import { paintedDocument, posedStore, sourceStore } from './state/motionPose';
import { getTimeline, setTimeline } from './state/timeline';

/** Motion beyond the first timeline: auto-keyframing, presets, code for Motion and JSON, animated SVG. */

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };

function scene(): { doc: Document; pageId: NodeId; frameId: NodeId; boxId: NodeId; otherId: NodeId } {
  const start = createDocument('Motion');
  const pageId = (getPages(start)[0] as { id: NodeId }).id;
  const frame = addLayer(start, 'FRAME', pageId, { name: 'Screen', x: 50, y: 60, width: 400, height: 800, fills: [solidPaint({ r: 1, g: 1, b: 1 })] });
  const box = addLayer(frame.doc, 'RECTANGLE', frame.id, { name: 'Box', x: 20, y: 30, width: 100, height: 100, fills: [solidPaint(RED)] });
  const other = addLayer(box.doc, 'RECTANGLE', frame.id, { name: 'Other', x: 200, y: 30, width: 50, height: 50, fills: [solidPaint(BLUE)] });
  return { doc: other.doc, pageId, frameId: frame.id, boxId: box.id, otherId: other.id };
}

const withMotion = (doc: Document, frameId: NodeId, motion: Motion | undefined): Document => patchNodes(doc, { [frameId]: { motion } as Partial<FrameNode> });
const layer = (doc: Document, id: NodeId): LayerNode => doc.nodes[id] as LayerNode;
const motionIn = (doc: Document, frameId: NodeId): Motion | undefined => (doc.nodes[frameId] as FrameNode).motion;
const keys = (doc: Document, frameId: NodeId, id: NodeId, property: MotionProperty): [number, number | RGB][] | undefined =>
  motionIn(doc, frameId)
    ?.tracks.find((track) => track.nodeId === id && track.property === property)
    ?.keyframes.map((frame) => [frame.time, frame.value]);
const slide = (id: NodeId): Motion => setKeyframe(setKeyframe(undefined, id, 'x', 0, 20, 'LINEAR'), id, 'x', 1000, 220, 'LINEAR');

describe('recording an edit as keyframes', () => {
  const edit = (doc: Document, frameId: NodeId, time: number, change: (doc: Document) => Document, ids: NodeId[]): Document => {
    const posed = poseDocument(doc, frameId, time);
    return recordEdit(doc, posed, change(posed), { frameId, time, records: (id) => ids.includes(id) });
  };

  it('puts the change on the timeline, with a keyframe at the start, and leaves the design as it was', () => {
    const { doc, frameId, boxId } = scene();
    const out = edit(doc, frameId, 400, (d) => patchNodes(d, { [boxId]: { x: 90, opacity: 0.5, rotation: 45, fills: [solidPaint(BLUE)] } }), [boxId]);
    expect(layer(out, boxId)).toEqual(layer(doc, boxId));
    expect(keys(out, frameId, boxId, 'x')).toEqual([[0, 20], [400, 90]]);
    expect(keys(out, frameId, boxId, 'opacity')).toEqual([[0, 1], [400, 0.5]]);
    expect(keys(out, frameId, boxId, 'rotation')).toEqual([[0, 0], [400, 45]]);
    expect(keys(out, frameId, boxId, 'fill')).toEqual([[0, RED], [400, BLUE]]);
    expect(keys(out, frameId, boxId, 'y')).toBeUndefined();
  });

  it('works from where the layer is shown, not from where it was designed', () => {
    const { doc, frameId, boxId } = scene();
    const out = edit(withMotion(doc, frameId, slide(boxId)), frameId, 500, (d) => patchNodes(d, { [boxId]: { x: layer(d, boxId).x + 30 } }), [boxId]);
    expect(keys(out, frameId, boxId, 'x')).toEqual([[0, 20], [500, 150], [1000, 220]]);
    expect(layer(out, boxId).x).toBe(20);
  });

  it('gives back the very document when nothing changed, and keeps what cannot be animated in the design', () => {
    const { doc, frameId, boxId } = scene();
    const animated = withMotion(doc, frameId, setKeyframe(slide(boxId), boxId, 'fill', 0, BLUE));
    expect(edit(animated, frameId, 500, (d) => d, [boxId])).toBe(animated);
    const out = edit(animated, frameId, 500, (d) => patchNodes(d, { [boxId]: { name: 'Card', fills: [...layer(d, boxId).fills, solidPaint({ r: 0, g: 1, b: 0 })] } }), [boxId]);
    expect(layer(out, boxId)).toMatchObject({ name: 'Card', x: 20 });
    expect(layer(out, boxId).fills).toEqual([solidPaint(RED), solidPaint({ r: 0, g: 1, b: 0 })]);
    expect(motionIn(out, frameId)).toEqual(motionIn(animated, frameId));
  });

  it('takes the scale at that moment out of a moved or resized box', () => {
    const { doc, frameId, boxId } = scene();
    const animated = withMotion(doc, frameId, setKeyframe(undefined, boxId, 'scale', 0, 2));
    const moved = edit(animated, frameId, 0, (d) => patchNodes(d, { [boxId]: { x: layer(d, boxId).x + 10 } }), [boxId]);
    expect(keys(moved, frameId, boxId, 'x')).toEqual([[0, 30]]);
    expect(keys(moved, frameId, boxId, 'width')).toBeUndefined();
    const posed = layer(poseDocument(animated, frameId, 0), boxId);
    const target = { x: posed.x, y: posed.y, width: 300, height: posed.height };
    const resized = edit(animated, frameId, 0, (d) => patchNodes(d, { [boxId]: target }), [boxId]);
    expect(keys(resized, frameId, boxId, 'width')).toEqual([[0, 150]]);
    const shown = layer(poseDocument(resized, frameId, 0), boxId);
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(shown[key]).toBeCloseTo(target[key]);
  });

  it('turns the short way past half a turn', () => {
    const { doc, frameId, boxId } = scene();
    const animated = withMotion(doc, frameId, setKeyframe(undefined, boxId, 'rotation', 0, 170));
    const out = edit(animated, frameId, 500, (d) => patchNodes(d, { [boxId]: { rotation: -170 } }), [boxId]);
    expect(keys(out, frameId, boxId, 'rotation')).toEqual([[0, 170], [500, 190]]);
  });

  it('changes the design for layers that are not recorded, for new ones, and for the frame’s own place', () => {
    const { doc, frameId, boxId, otherId } = scene();
    const out = edit(
      withMotion(doc, frameId, slide(boxId)),
      frameId,
      500,
      (d) => addLayer(patchNodes(d, { [otherId]: { x: 5 }, [frameId]: { x: 70 } }), 'ELLIPSE', frameId, { name: 'New', x: 1, y: 2, width: 3, height: 4 }).doc,
      [boxId, frameId],
    );
    expect(layer(out, otherId).x).toBe(5);
    expect(layer(out, frameId).x).toBe(70);
    expect(Object.values(out.nodes).some((node) => node.name === 'New')).toBe(true);
    expect(motionIn(out, frameId)?.tracks).toHaveLength(1);
  });

  it('puts the design colour back when the first fill was only animated in', () => {
    const { doc, frameId, boxId } = scene();
    const bare = withMotion(patchNodes(doc, { [boxId]: { fills: [] } }), frameId, setKeyframe(undefined, boxId, 'fill', 0, RED));
    const out = edit(bare, frameId, 200, (d) => patchNodes(d, { [boxId]: { fills: [{ ...solidPaint(BLUE) }] } }), [boxId]);
    expect(layer(out, boxId).fills).toEqual([]);
    expect(keys(out, frameId, boxId, 'fill')).toEqual([[0, RED], [200, BLUE]]);
  });
});

describe('auto-keyframing in the editor', () => {
  let store: EditorStore;
  let ids: ReturnType<typeof scene>;
  beforeEach(() => {
    setTimeline({ open: false, time: 0, frameId: null });
    ids = scene();
    store = createEditorStore(withMotion(ids.doc, ids.frameId, slide(ids.boxId)));
    store.getState().setSelection([ids.boxId]);
    setTimeline({ open: true, time: 500 });
  });
  const x = (doc: Document): number => layer(doc, ids.boxId).x;

  it('shows the design while still, and the animation while it plays or is scrubbed', () => {
    const { doc, selection } = store.getState();
    expect(paintedDocument(doc, selection)).toBe(doc);
    setTimeline({ playing: true });
    expect(x(paintedDocument(doc, selection))).toBe(120);
    expect(x(posedStore(store).getState().doc)).toBe(20);
    setTimeline({ playing: false, scrubbing: true, time: 250 });
    expect(x(paintedDocument(doc, selection))).toBe(70);
    setTimeline({ open: false });
    expect(paintedDocument(doc, selection)).toBe(doc);
  });

  it('gives the canvas the pose at the playhead and tells it when the playhead moves', () => {
    const view = posedStore(store);
    expect(view.getState()).toBe(store.getState());
    const seen: number[] = [];
    const stop = view.subscribe((state) => seen.push(x(state.doc)));
    setTimeline({ autoKey: true });
    setTimeline({ time: 750 });
    expect(seen).toEqual([120, 170]);
    expect(view.getState()).toBe(view.getState());
    expect(x(store.getState().doc)).toBe(20);
    stop();
  });

  it('records a drag on the canvas as one undo step', () => {
    setTimeline({ autoKey: true });
    const view = posedStore(store);
    const base = view.getState().doc;
    view.getState().beginGesture();
    // As the canvas tools do it: worked out from the document they started with.
    for (const by of [10, 20, 40]) view.getState().updateGesture(() => patchNodes(base, { [ids.boxId]: { x: x(base) + by } }));
    expect(x(view.getState().doc)).toBe(160);
    view.getState().commitGesture('Move');
    expect(keys(store.getState().doc, ids.frameId, ids.boxId, 'x')).toEqual([[0, 20], [500, 160], [1000, 220]]);
    expect(x(store.getState().doc)).toBe(20);
    expect(store.getState().undoStack).toHaveLength(1);
    store.getState().undo();
    expect(keys(store.getState().doc, ids.frameId, ids.boxId, 'x')).toEqual([[0, 20], [1000, 220]]);
  });

  it('records commands such as nudging, and leaves the design to them when it is off', () => {
    const nudge = COMMANDS.find((command) => command.id === 'edit.nudgeRight')!;
    setTimeline({ autoKey: true });
    runCommand(nudge, { store, app: {} as never });
    expect(keys(store.getState().doc, ids.frameId, ids.boxId, 'x')).toEqual([[0, 20], [500, 121], [1000, 220]]);
    setTimeline({ autoKey: false });
    runCommand(nudge, { store, app: {} as never });
    expect(x(store.getState().doc)).toBe(21);
  });

  it('poses once: a command from the canvas, which already has the view, works on the same layers', () => {
    const { doc, frameId, boxId } = ids;
    store = createEditorStore(withMotion(doc, frameId, setKeyframe(undefined, boxId, 'scale', 0, 2)));
    store.getState().setSelection([boxId]);
    setTimeline({ autoKey: true });
    const view = posedStore(store);
    expect(posedStore(view)).toBe(view);
    expect(sourceStore(view)).toBe(store);
    expect(sourceStore(store)).toBe(store);
    runCommand(COMMANDS.find((command) => command.id === 'edit.nudgeRight')!, { store: view, app: {} as never });
    expect(layer(view.getState().doc, boxId)).toMatchObject({ width: 200, height: 200 });
    expect(keys(store.getState().doc, frameId, boxId, 'x')).toEqual([[0, 20], [500, 21]]);
    expect(keys(store.getState().doc, frameId, boxId, 'width')).toBeUndefined();
  });

  it('takes a result worked out from the design itself for what it is', () => {
    setTimeline({ autoKey: true });
    const next = patchNodes(store.getState().doc, { [ids.boxId]: { y: 99 } });
    store.getState().apply('Plugin', () => next);
    expect(keys(store.getState().doc, ids.frameId, ids.boxId, 'x')).toEqual([[0, 20], [1000, 220]]);
    expect(keys(store.getState().doc, ids.frameId, ids.boxId, 'y')).toEqual([[0, 30], [500, 99]]);
  });

  it('stops a playing animation when something is edited, and stops recording when the timeline closes', () => {
    setTimeline({ autoKey: true, playing: true, time: 300.4 });
    store.getState().apply('Fade', (doc) => patchNodes(doc, { [ids.boxId]: { opacity: 0 } }));
    expect(getTimeline()).toMatchObject({ playing: false, time: 300 });
    expect(keys(store.getState().doc, ids.frameId, ids.boxId, 'opacity')).toEqual([[0, 1], [300, 0]]);
    setTimeline({ open: false });
    expect(getTimeline().autoKey).toBe(false);
  });
});

describe('animation presets', () => {
  it('starts "in" presets away from the layer’s own values and ends at them; "out" presets the other way', () => {
    const { doc, frameId, boxId } = scene();
    const rise = applyMotionPreset(doc, frameId, [boxId], 'RISE_IN', 200, { duration: 400, direction: 'UP', distance: 50 });
    const risen = withMotion(doc, frameId, rise);
    expect(keys(risen, frameId, boxId, 'opacity')).toEqual([[200, 0], [600, 1]]);
    expect(keys(risen, frameId, boxId, 'y')).toEqual([[200, 80], [600, 30]]);
    const out = withMotion(doc, frameId, applyMotionPreset(doc, frameId, [boxId], 'MOVE_OUT', 0, { direction: 'LEFT', distance: 70 }));
    expect(keys(out, frameId, boxId, 'x')).toEqual([[0, 20], [400, -50]]);
  });

  it('staggers several layers and makes the timeline long enough', () => {
    const { doc, frameId, boxId, otherId } = scene();
    const motion = applyMotionPreset(doc, frameId, [boxId, otherId], 'FADE_IN', 900, { duration: 300, stagger: 100 })!;
    const done = withMotion(doc, frameId, motion);
    expect(keys(done, frameId, otherId, 'opacity')).toEqual([[1000, 0], [1300, 1]]);
    expect(motion.duration).toBe(1300);
  });

  it('replaces only the keyframes in its way, from the values the timeline has there', () => {
    const { doc, frameId, boxId } = scene();
    let motion = setKeyframe(undefined, boxId, 'opacity', 0, 0.2, 'LINEAR');
    motion = setKeyframe(motion, boxId, 'opacity', 300, 0.9, 'LINEAR');
    motion = setKeyframe(motion, boxId, 'opacity', 1000, 0.4, 'LINEAR');
    const done = withMotion(doc, frameId, applyMotionPreset(withMotion(doc, frameId, motion), frameId, [boxId], 'FADE_OUT', 300, { duration: 200 }));
    expect(keys(done, frameId, boxId, 'opacity')).toEqual([[0, 0.2], [300, 0.9], [500, 0], [1000, 0.4]]);
  });

  it('every preset makes keyframes in order, and every emphasis ends where it began', () => {
    const { doc, frameId, boxId } = scene();
    for (const preset of MOTION_PRESETS) {
      const motion = applyMotionPreset(doc, frameId, [boxId], preset.id, 0)!;
      expect(motion.tracks.length).toBeGreaterThan(0);
      for (const track of motion.tracks) {
        const times = track.keyframes.map((frame) => frame.time);
        expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
        const [first, last] = [sampleTrack(track, 0) as number, sampleTrack(track, preset.duration) as number];
        if (preset.group === 'Emphasis') expect((last - first) % 360).toBeCloseTo(0);
      }
    }
    // The frame's own place does not move in a prototype.
    expect(applyMotionPreset(doc, frameId, [frameId], 'MOVE_IN', 0)).toBeUndefined();
  });
});

describe('animation code', () => {
  /** Runs the JavaScript written for Motion with a stand-in for its `animate`. */
  type Timing = { duration: number; delay?: number; repeat?: number; times: number[]; ease: unknown[] };
  function run(code: string): { selector: string; target: Record<string, (number | string)[]>; transition: Record<string, Timing> }[] {
    const calls: { selector: string; target: never; transition: never }[] = [];
    new Function('animate', code.replace(/^import .*$/m, ''))((selector: string, target: never, transition: never) => calls.push({ selector, target, transition }));
    return calls;
  }

  it('writes Motion code whose arrays agree, with offsets, held ends, loops and delays', () => {
    const { doc, frameId, boxId } = scene();
    let motion = setKeyframe(undefined, boxId, 'x', 250, 20, 'EASE_IN');
    motion = setKeyframe(motion, boxId, 'x', 750, 220);
    motion = setKeyframe(motion, boxId, 'fill', 0, RED);
    motion = { ...motion, loop: true, trigger: 'AFTER_DELAY', delay: 300 };
    const [call] = run(motionJavaScript(withMotion(doc, frameId, motion), frameId, motion));
    expect(call!.selector).toBe('.box');
    expect(call!.target).toEqual({ x: [0, 0, 200, 200], backgroundColor: ['rgb(255, 0, 0)', 'rgb(255, 0, 0)'] });
    expect(call!.transition.x).toEqual({ duration: 1, delay: 0.3, repeat: Infinity, times: [0, 0.25, 0.75, 1], ease: ['linear', [0.42, 0, 1, 1], [0.42, 0, 0.58, 1]] });
    for (const [name, values] of Object.entries(call!.target)) {
      expect(call!.transition[name]!.times).toHaveLength(values.length);
      expect(call!.transition[name]!.ease).toHaveLength(values.length - 1);
    }
  });

  it('brings springs as functions that follow Evora’s own', () => {
    const { doc, frameId, boxId } = scene();
    const motion = setKeyframe(setKeyframe(undefined, boxId, 'opacity', 0, 0, 'BOUNCY'), boxId, 'opacity', 1000, 1);
    const ease = run(motionJavaScript(withMotion(doc, frameId, motion), frameId, motion))[0]!.transition.opacity!.ease[0] as (p: number) => number;
    for (const p of [0, 0.05, 0.1, 0.33, 0.7, 1]) expect(ease(p)).toBeCloseTo(sampleTrack(motion.tracks[0]!, p * 1000) as number, 3);
  });

  it('writes a React component with nested layers and a name for each', () => {
    const { doc, frameId, boxId, otherId } = scene();
    const inner = addLayer(patchNodes(doc, { [otherId]: { name: 'Box' } }), 'TEXT', frameId, { name: '1st "title"' });
    let motion = setKeyframe(slide(boxId), otherId, 'opacity', 0, 0);
    motion = setKeyframe(motion, inner.id, 'fill', 0, BLUE);
    const code = motionReact(withMotion(inner.doc, frameId, motion), frameId, motion);
    expect(code).toContain('import { motion } from "motion/react";');
    expect(code).toContain('export function Screen()');
    expect(code).toContain('<div className="screen">');
    expect(code).toContain('className="box"');
    expect(code).toContain('className="box-2"');
    // `initial={false}` would skip the animation.
    expect(code).toContain('initial={{ x: 0 }}');
    expect(code).toContain('className="1st-title"');
    expect(code).toContain('color: ["rgb(0, 0, 255)", "rgb(0, 0, 255)"]');
    expect(motionReact(doc, frameId, { ...motion, tracks: [] })).toBe('');
    // The CSS gives layers of the same name a class each, too.
    expect(motionCss(inner.doc, frameId, motion)).toContain('.box-2 {');
  });

  it('writes JSON with every keyframe, hex colours and the easing to the next one', () => {
    const { doc, frameId, boxId } = scene();
    const motion = setKeyframe(setKeyframe(slide(boxId), boxId, 'fill', 0, RED, 'GENTLE'), boxId, 'fill', 500, BLUE);
    const data = JSON.parse(motionJson(doc, frameId, motion));
    expect(data).toMatchObject({ name: 'Screen', duration: 1000, loop: false, trigger: 'ON_LOAD' });
    expect(data.layers[0].tracks[0]).toEqual({ property: 'x', keyframes: [{ time: 0, value: 20, easing: { type: 'linear' } }, { time: 1000, value: 220 }] });
    expect(data.layers[0].tracks[1].keyframes).toEqual([{ time: 0, value: '#ff0000', easing: { type: 'spring', mass: 1, stiffness: 100, damping: 15 } }, { time: 500, value: '#0000ff' }]);
  });
});

describe('animated SVG', () => {
  const env: ExportEnvironment = { measurer: approximateMeasurer, createCanvas: () => { throw new Error('no canvas here'); }, loadAsset: async () => null, encode: async () => new Uint8Array() };
  const svgOf = async (doc: Document, frameId: NodeId, loop = true): Promise<string> => {
    const { file } = await exportAnimatedSvg(doc, { frameId, duration: 1000, fps: 30, loop, scale: 1, name: 'Screen' }, env);
    expect(file).toMatchObject({ name: 'Screen.svg', mimeType: 'image/svg+xml', width: 400, height: 800 });
    return new TextDecoder().decode(file.bytes);
  };

  it('looks at the timeline evenly, at each keyframe, and at both sides of a wrap', () => {
    const { boxId } = scene();
    const motion = { ...slide(boxId), loop: true };
    const times = sampleTimes(motion, 2000, 10);
    expect(times[0]).toEqual({ at: 0, time: 0 });
    expect(times[times.length - 1]).toEqual({ at: 2000, time: 1000 });
    expect(times.filter((sample) => Math.abs(sample.at - 1000) < 1)).toEqual([{ at: 999.99, time: 1000 }, { at: 1000, time: 0 }]);
    expect(times.map((sample) => sample.at)).toEqual([...times.map((sample) => sample.at)].sort((a, b) => a - b));
    expect(sampleTimes({ ...motion, loop: false }, 3000, 1).at(-1)).toEqual({ at: 3000, time: 1000 });
  });

  it('writes a layer that moves straight once, with two stops', async () => {
    const { doc, frameId, boxId } = scene();
    const svg = await svgOf(withMotion(doc, frameId, slide(boxId)), frameId);
    expect(svg).toContain('@keyframes m1{0%{transform:matrix(1,0,0,1,20,30)}100%{transform:matrix(1,0,0,1,220,30)}}.m1{animation:m1 1000ms linear infinite}');
    expect(svg.match(/#ff0000/g)).toHaveLength(1);
    expect(await svgOf(withMotion(doc, frameId, slide(boxId)), frameId, false)).toContain('linear 1 both');
  });

  it('keeps a layer that fades from nothing, and moves it at the same time', async () => {
    const { doc, frameId, boxId } = scene();
    const motion = setKeyframe(setKeyframe(slide(boxId), boxId, 'opacity', 0, 0, 'LINEAR'), boxId, 'opacity', 1000, 1);
    const svg = await svgOf(withMotion(doc, frameId, motion), frameId);
    expect(svg).toContain('{0%{opacity:0}100%{opacity:1}}');
    expect(svg).toMatch(/<g class="m2"><g class="m1"[^>]*><path/);
  });

  it('shows each look of a layer that changes colour or shape in turn, and nothing else twice', async () => {
    const { doc, frameId, boxId } = scene();
    const motion = setKeyframe(setKeyframe(undefined, boxId, 'fill', 0, RED, 'LINEAR'), boxId, 'fill', 1000, BLUE);
    const svg = await svgOf(withMotion(doc, frameId, motion), frameId);
    expect(svg.match(/visibility:visible/g)!.length).toBeGreaterThan(20);
    // The other box is plain blue throughout; the animated one is blue at its end only.
    expect(svg.match(/#0000ff/g)).toHaveLength(2);
    expect(svg).toContain('step-end');
  });

  it('refuses a frame without an animation', async () => {
    const { doc, frameId } = scene();
    await expect(svgOf(doc, frameId)).rejects.toThrow('no animation');
  });

  it('follows the timeline: the merged transforms give the sampled places', () => {
    const { doc, frameId, boxId } = scene();
    const motion = setKeyframe(setKeyframe(undefined, boxId, 'x', 0, 0, 'BOUNCY'), boxId, 'x', 1000, 300);
    const animated = withMotion(doc, frameId, motion);
    const at = Array.from({ length: 101 }, (_, i) => i * 10);
    const group = (x: number) => ({ kind: 'group' as const, layerId: boxId, name: 'Box', matrix: [1, 0, 0, 1, x, 0] as [number, number, number, number, number, number], opacity: 1, blend: 'NORMAL' as const, effects: [], clip: null, mask: null, items: [] });
    const places = at.map((time) => layer(documentAt(animated, frameId, time), boxId).x);
    const { css } = mergeScenes(places.map(group), at, 1000, false);
    const stops = [...css.matchAll(/([\d.]+)%\{transform:matrix\(1,0,0,1,([-\d.]+),0\)\}/g)].map((match) => [Number(match[1]) * 10, Number(match[2])] as const);
    expect(stops.length).toBeLessThan(at.length);
    at.forEach((time, index) => {
      const next = stops.findIndex(([when]) => when >= time);
      const [b, a] = [stops[next]!, stops[Math.max(0, next - 1)]!];
      const value = b[0] === a[0] ? b[1] : a[1] + ((b[1] - a[1]) * (time - a[0])) / (b[0] - a[0]);
      expect(Math.abs(value - places[index]!)).toBeLessThan(0.05);
    });
  });
});
