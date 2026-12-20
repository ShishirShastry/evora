import { describe, expect, it } from 'vitest';
import {
  addLayer,
  addReaction,
  approximateMeasurer,
  createDocument,
  deleteKeyframe,
  devicePreset,
  deviceArtwork,
  documentAt,
  DEVICE_PRESETS,
  getPages,
  motionCss,
  motionOf,
  motionTime,
  moveKeyframe,
  newAction,
  newTrigger,
  parseFile,
  patchNodes,
  Player,
  presentationScale,
  prototypeSettingsOf,
  repairDocument,
  sampleTrack,
  screenSize,
  setDuration,
  setKeyframe,
  setSegmentEasing,
  settingsFromDevice,
  solidPaint,
  STAGE_ID,
  toFile,
  CURRENT_SCHEMA_VERSION,
  type Document,
  type FrameNode,
  type LayerNode,
  type Motion,
  type NodeId,
  type PrototypeSettings,
} from './core';

/** Version 1.1 prototyping: device frames and the motion timeline. */

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };

function scene(): { doc: Document; pageId: NodeId; frameId: NodeId; boxId: NodeId } {
  let doc = createDocument('Motion');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const frame = addLayer(doc, 'FRAME', pageId, { name: 'Screen', x: 0, y: 0, width: 400, height: 800, fills: [solidPaint({ r: 1, g: 1, b: 1 })] });
  doc = frame.doc;
  const box = addLayer(doc, 'RECTANGLE', frame.id, { name: 'Box', x: 0, y: 0, width: 100, height: 100, fills: [solidPaint(RED)] });
  return { doc: box.doc, pageId, frameId: frame.id, boxId: box.id };
}

function withMotion(doc: Document, frameId: NodeId, motion: Motion): Document {
  return patchNodes(doc, { [frameId]: { motion } as Partial<FrameNode> });
}

const slide = (boxId: NodeId, more: Partial<Motion> = {}): Motion => {
  let motion = setKeyframe(undefined, boxId, 'x', 0, 0, 'LINEAR');
  motion = setKeyframe(motion, boxId, 'x', 1000, 200, 'LINEAR');
  return { ...motion, ...more };
};

describe('motion timeline', () => {
  it('samples tracks by segment easing, holding before the first and after the last keyframe', () => {
    const track = { nodeId: 'a', property: 'x' as const, keyframes: [{ time: 100, value: 0, easing: 'LINEAR' as const }, { time: 300, value: 100, easing: 'LINEAR' as const }] };
    expect(sampleTrack(track, 0)).toBe(0);
    expect(sampleTrack(track, 200)).toBeCloseTo(50);
    expect(sampleTrack(track, 1000)).toBe(100);
    const eased = { ...track, keyframes: [{ ...track.keyframes[0]!, easing: 'EASE_IN' as const }, track.keyframes[1]!] };
    expect(sampleTrack(eased, 200) as number).toBeLessThan(50);
    const spring = { ...track, keyframes: [{ ...track.keyframes[0]!, easing: 'BOUNCY' as const }, track.keyframes[1]!] };
    // A bouncy spring overshoots somewhere on its way.
    const samples = Array.from({ length: 40 }, (_, i) => sampleTrack(spring, 100 + i * 5) as number);
    expect(Math.max(...samples)).toBeGreaterThan(100);
    const colour = { nodeId: 'a', property: 'fill' as const, keyframes: [{ time: 0, value: RED, easing: 'LINEAR' as const }, { time: 100, value: BLUE, easing: 'LINEAR' as const }] };
    expect(sampleTrack(colour, 50)).toEqual({ r: 0.5, g: 0, b: 0.5 });
  });

  it('loops or holds at the end', () => {
    expect(motionTime({ duration: 1000, loop: true }, 2500)).toBe(500);
    expect(motionTime({ duration: 1000, loop: false }, 2500)).toBe(1000);
  });

  it('adds, moves, eases and deletes keyframes; a shorter duration pulls keyframes back', () => {
    let motion = setKeyframe(undefined, 'box', 'opacity', 0, 0);
    motion = setKeyframe(motion, 'box', 'opacity', 500, 1);
    motion = setKeyframe(motion, 'box', 'opacity', 500, 0.5);
    expect(motion.tracks[0]?.keyframes.map((k) => [k.time, k.value])).toEqual([[0, 0], [500, 0.5]]);
    motion = moveKeyframe(motion, 'box', 'opacity', 500, 800);
    expect(motion.tracks[0]?.keyframes.map((k) => k.time)).toEqual([0, 800]);
    motion = setSegmentEasing(motion, 'box', 'opacity', 0, 'GENTLE');
    expect(motion.tracks[0]?.keyframes[0]?.easing).toBe('GENTLE');
    motion = setDuration(motion, 600);
    expect(motion.tracks[0]?.keyframes.map((k) => k.time)).toEqual([0, 600]);
    motion = deleteKeyframe(motion, 'box', 'opacity', 0);
    motion = deleteKeyframe(motion, 'box', 'opacity', 600);
    expect(motion.tracks).toEqual([]);
  });

  it('shows a frame part of the way in the editor preview: position, scale about the centre, opacity, colour, radius, rotation', () => {
    const { doc, frameId, boxId } = scene();
    let motion = slide(boxId);
    for (const [property, from, to] of [['scale', 1, 2], ['opacity', 1, 0], ['cornerRadius', 0, 20], ['rotation', 0, 90]] as const) {
      motion = setKeyframe(motion, boxId, property, 0, from, 'LINEAR');
      motion = setKeyframe(motion, boxId, property, 1000, to, 'LINEAR');
    }
    motion = setKeyframe(motion, boxId, 'fill', 0, RED, 'LINEAR');
    motion = setKeyframe(motion, boxId, 'fill', 1000, BLUE, 'LINEAR');
    const half = documentAt(withMotion(doc, frameId, motion), frameId, 500).nodes[boxId] as LayerNode & { cornerRadius: number };
    expect(half.width).toBeCloseTo(150);
    expect(half.x).toBeCloseTo(100 - 25);
    expect(half.opacity).toBeCloseTo(0.5);
    expect(half.cornerRadius).toBeCloseTo(10);
    expect(half.rotation).toBeCloseTo(45);
    expect((half.fills[0] as { color: unknown }).color).toEqual({ r: 0.5, g: 0, b: 0.5 });
  });

  it('plays in a prototype on load, after a delay, and on click with "Play animation"', () => {
    const { doc, frameId, boxId } = scene();
    const at = (player: Player): number => (player.stage().nodes[boxId] as LayerNode).x;

    const onLoad = new Player({ doc: withMotion(doc, frameId, slide(boxId)), startId: frameId, measurer: approximateMeasurer });
    onLoad.advance(500);
    expect(at(onLoad)).toBeCloseTo(100);
    expect(onLoad.busy).toBe(true);
    onLoad.advance(1500);
    expect(at(onLoad)).toBeCloseTo(200);
    expect(onLoad.busy).toBe(false);

    const delayed = new Player({ doc: withMotion(doc, frameId, slide(boxId, { trigger: 'AFTER_DELAY', delay: 1000 })), startId: frameId, measurer: approximateMeasurer });
    delayed.advance(500);
    expect(at(delayed)).toBeCloseTo(0);
    delayed.advance(1500);
    expect(at(delayed)).toBeCloseTo(100);

    const looping = new Player({ doc: withMotion(doc, frameId, slide(boxId, { loop: true })), startId: frameId, measurer: approximateMeasurer });
    looping.advance(2250);
    expect(at(looping)).toBeCloseTo(50);
    expect(looping.busy).toBe(true);

    // "None": waits for an interaction; a click on the box plays its frame's animation.
    let clicked = withMotion(doc, frameId, slide(boxId, { trigger: 'NONE' }));
    clicked = (addReaction(clicked, boxId, newTrigger('ON_CLICK'), [newAction('PLAY_ANIMATION')]) as { doc: Document }).doc;
    const player = new Player({ doc: clicked, startId: frameId, measurer: approximateMeasurer });
    player.advance(500);
    expect(at(player)).toBe(0);
    player.pointerDown({ x: 10, y: 10 });
    player.pointerUp({ x: 10, y: 10 });
    player.advance(1000);
    expect(at(player)).toBeCloseTo(100);
    expect(player.stage().nodes[STAGE_ID]).toBeDefined();
  });

  it('writes CSS @keyframes for Dev Mode', () => {
    const { doc, frameId, boxId } = scene();
    let motion = slide(boxId, { loop: true });
    motion = setKeyframe(motion, boxId, 'opacity', 500, 0.5, 'EASE_OUT');
    const css = motionCss(withMotion(doc, frameId, motion), frameId, motion);
    expect(css).toContain('@keyframes screen-box');
    expect(css).toContain('0% {');
    expect(css).toContain('100% {');
    expect(css).toContain('transform: translate(200px, 0px);');
    expect(css).toContain('opacity: 0.5;');
    expect(css).toContain('animation: screen-box 1000ms infinite;');
    expect(css).toContain('animation-timing-function: linear;');
  });

  it('is kept through a save and open, and bad data is repaired; the schema version is unchanged', () => {
    const { doc, frameId, boxId } = scene();
    const motion = slide(boxId, { loop: true, trigger: 'AFTER_DELAY', delay: 300 });
    const saved = JSON.parse(JSON.stringify(toFile(withMotion(doc, frameId, motion), { createdAt: '', updatedAt: '' } as never)));
    expect(saved.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const parsed = parseFile(saved);
    const frame = (parsed as { file: { document: Document } }).file.document.nodes[frameId] as FrameNode;
    expect(frame.motion).toEqual(motion);
    expect(motionOf({ duration: -5, tracks: [{ nodeId: 'a', property: 'nope', keyframes: [] }, { nodeId: 'a', property: 'x', keyframes: [{ time: 5, value: 'x' }, { time: 9, value: 2, easing: 'WOBBLE' }] }] })).toEqual({
      duration: 1,
      loop: false,
      trigger: 'ON_LOAD',
      delay: 0,
      tracks: [{ nodeId: 'a', property: 'x', keyframes: [{ time: 9, value: 2, easing: 'EASE_IN_OUT' }] }],
    });
    expect(motionOf(null)).toBeUndefined();
    // A document without motion has no motion field after repair.
    const repaired = repairDocument(doc).doc;
    expect('motion' in (repaired.nodes[frameId] as object)).toBe(false);
  });
});

describe('prototype devices', () => {
  const settings = (patch: Partial<PrototypeSettings>): PrototypeSettings => ({ device: 'IPHONE_16', orientation: 'PORTRAIT', model: 'black', background: null, scaling: 'FIT', ...patch });

  it('has phones, tablets, laptops, a desktop and watches, each with model colours', () => {
    for (const family of ['PHONE', 'TABLET', 'LAPTOP', 'DESKTOP', 'WATCH']) expect(DEVICE_PRESETS.some((preset) => preset.family === family)).toBe(true);
    for (const id of ['IPHONE_16', 'IPHONE_17', 'IPHONE_17_PRO_MAX', 'PIXEL_9', 'IPAD_PRO_13', 'MACBOOK_PRO_14', 'DESKTOP', 'WATCH_46']) expect(devicePreset(id)).toBeDefined();
    for (const preset of DEVICE_PRESETS) expect(preset.colors.length).toBeGreaterThan(0);
  });

  it('turns the screen for landscape, keeps a custom size, and fills the room when responsive', () => {
    expect(screenSize(settings({}))).toEqual({ width: 393, height: 852 });
    expect(screenSize(settings({ orientation: 'LANDSCAPE' }))).toEqual({ width: 852, height: 393 });
    expect(screenSize(settings({ device: 'MACBOOK_PRO_14', orientation: 'LANDSCAPE' }))).toEqual({ width: 1512, height: 982 });
    expect(screenSize(settings({ device: 'CUSTOM', width: 300, height: 500 }))).toEqual({ width: 300, height: 500 });
    expect(screenSize(settings({ scaling: 'RESPONSIVE' }), { width: 1000.4, height: 700 })).toEqual({ width: 1000, height: 700 });
    expect(screenSize(settings({ device: 'NONE' }))).toBeNull();
  });

  it('draws a vector bezel round the screen, in the model colour, with no logo', () => {
    const art = deviceArtwork(settings({ model: 'pink' }), { width: 393, height: 852 });
    expect(art).not.toBeNull();
    expect(art!.svg.startsWith('<svg')).toBe(true);
    expect(art!.svg).toContain('#e7c3c6');
    expect(art!.overlay).toContain('data-camera="island"');
    expect(art!.screen.width).toBe(393);
    expect(art!.width).toBeGreaterThan(393);
    expect(art!.svg.toLowerCase()).not.toMatch(/apple|google|<image|<text/);
    for (const preset of DEVICE_PRESETS) {
      for (const orientation of ['PORTRAIT', 'LANDSCAPE'] as const) {
        const s = settings({ device: preset.id, orientation, model: '' });
        const drawn = deviceArtwork(s, screenSize(s)!);
        expect(drawn!.screen.x).toBeGreaterThan(0);
        expect(drawn!.screen.y + drawn!.screen.height).toBeLessThanOrEqual(drawn!.height);
      }
    }
    expect(deviceArtwork(settings({ scaling: 'RESPONSIVE' }), { width: 10, height: 10 })).toBeNull();
  });

  it('scales to fit, fill or actual size', () => {
    expect(presentationScale('FIT', { width: 200, height: 400 }, { width: 400, height: 400 })).toBe(1);
    expect(presentationScale('FILL', { width: 200, height: 400 }, { width: 400, height: 400 })).toBe(2);
    expect(presentationScale('ACTUAL', { width: 200, height: 400 }, { width: 50, height: 50 })).toBe(1);
  });

  it('reads settings from untrusted data, from the older device word, and keeps them through a save', () => {
    expect(prototypeSettingsOf({ device: 'CUSTOM', width: -4, scaling: 'ZOOM', background: { r: 2, g: 0, b: 0 } })).toEqual({ device: 'CUSTOM', orientation: 'PORTRAIT', model: '', background: { r: 1, g: 0, b: 0 }, scaling: 'FIT', width: 1, height: 844 });
    expect(prototypeSettingsOf('x')).toBeUndefined();
    expect(settingsFromDevice('TABLET').device).toBe('IPAD_AIR_11');
    const { doc, pageId } = scene();
    const prototypeSettings = settings({ device: 'PIXEL_9', model: 'green', orientation: 'LANDSCAPE', background: { r: 0.1, g: 0.2, b: 0.3 }, scaling: 'FILL' });
    const changed = patchNodes(doc, { [pageId]: { prototypeSettings } });
    const parsed = parseFile(JSON.parse(JSON.stringify(toFile(changed, { createdAt: '', updatedAt: '' } as never))));
    expect((parsed as { file: { document: Document } }).file.document.nodes[pageId]).toMatchObject({ prototypeSettings });
  });
});
