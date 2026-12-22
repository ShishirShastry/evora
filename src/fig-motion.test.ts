import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createComponent,
  createDocument,
  createInstance,
  createMotionStyle,
  decodeBinarySchema,
  compileSchema,
  getPages,
  isLayer,
  patchNode,
  readFig,
  readZip,
  redefineMotionStyle,
  sampleTrack,
  sha256Hex,
  solidPaint,
  writeFig,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type KiwiObject,
  type LayerNode,
  type LayerPatch,
  type Motion,
  type MotionProperty,
  type NodeId,
} from './core';
import { figEasingIn, figEasingOut, figMotionIn, figMotionNotes } from './core/fig/figMotion';
import { guidKey } from './core/fig/figFields';
import { createEditorStore } from './state/editorStore';
import { documentDifferences } from './fig-shape';

/**
 * Motion in `.fig` files. The names and numbers of the fields are checked
 * against Figma's own schema; how they are used was checked by opening such
 * files in Figma (see figMotion.ts). No animated file Figma made is here.
 */

const fs = (await import('node:fs' as string)) as { readFileSync(path: string): Uint8Array };
const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array; zstdDecompressSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};

async function partsOf(bytes: Uint8Array): Promise<Uint8Array[]> {
  const canvas = (await readZip(bytes, env.inflateRaw)).find((entry) => entry.name === 'canvas.fig')!.bytes;
  const view = new DataView(canvas.buffer, canvas.byteOffset, canvas.byteLength);
  const parts: Uint8Array[] = [];
  for (let at = 12; at + 4 <= canvas.length; ) {
    const size = view.getUint32(at, true);
    const part = canvas.subarray(at + 4, at + 4 + size);
    parts.push(new Uint8Array(part[0] === 0x28 && part[1] === 0xb5 ? zlib.zstdDecompressSync(part) : zlib.inflateRawSync(part)));
    at += 4 + size;
  }
  return parts;
}
const FIGMA = decodeBinarySchema((await partsOf(new Uint8Array(fs.readFileSync('fixtures/fig/slots.fig'))))[0]!);

/** A document with its tracks in one order, since a file keeps none. */
const inOrder = (doc: Document): Document => ({
  ...doc,
  nodes: Object.fromEntries(
    Object.entries(doc.nodes).map(([id, node]) => {
      if (!isLayer(node) || node.type !== 'FRAME' || !node.motion) return [id, node];
      const uses = new Map((node.motion.styles ?? []).map((use) => [use.id, `use of ${doc.styles[use.styleId]?.name} at ${use.offset}`]));
      const name = (nodeId: NodeId): string => doc.nodes[nodeId]?.name ?? '';
      const motion = {
        ...node.motion,
        styles: node.motion.styles?.map((use) => ({ ...use, id: uses.get(use.id)! })),
        tracks: node.motion.tracks
          .map((track) => ({ ...track, keyframes: track.keyframes.map((frame) => ({ ...frame, style: frame.style ? uses.get(frame.style) : undefined })) }))
          .sort((a, b) => (`${name(a.nodeId)}/${a.property}` < `${name(b.nodeId)}/${b.property}` ? -1 : 1)),
      };
      return [id, { ...node, motion: motion as Motion }];
    }),
  ),
});

async function trip(doc: Document, notWritten: RegExp[] = []): Promise<{ changes: KiwiObject[]; doc: Document }> {
  const out = await writeFig(doc, {}, env);
  expect(out.notWritten).toEqual(notWritten.map((text) => expect.stringMatching(text)));
  const read = await readFig(out.bytes, doc.name, env);
  expect(read.notConverted).toEqual([]);
  expect(documentDifferences(inOrder(doc), inOrder(read.doc))).toEqual([]);
  // Figma's own schema reads the file as Evora's does.
  const [schema, message] = await partsOf(out.bytes);
  const evora = compileSchema(decodeBinarySchema(schema!)).decode('Message', message!).nodeChanges as KiwiObject[];
  expect(compileSchema(FIGMA).decode('Message', message!).nodeChanges).toEqual(evora);
  return { changes: evora, doc: read.doc };
}

function editor() {
  const store = createEditorStore(createDocument('Motion'));
  const doc = (): Document => store.getState().doc;
  const act = (fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
  const made = (fn: (doc: Document) => { doc: Document; id: string } | null): string => {
    let id = '';
    act((before) => {
      const out = fn(before)!;
      id = out.id;
      return out.doc;
    });
    return id;
  };
  const add = (type: LayerNode['type'], parentId: NodeId, patch: LayerPatch): NodeId => made((before) => addLayer(before, type as 'FRAME', parentId, patch));
  const move = (frameId: NodeId, motion: Partial<Motion>): void => act((before) => patchNode(before, frameId, { motion: { duration: 1000, loop: false, trigger: 'ON_LOAD', delay: 0, tracks: [], ...motion } } as LayerPatch));
  return { doc, act, made, add, move, page: getPages(doc())[0]!.id };
}
const motionOf = (doc: Document, name: string): Motion => (Object.values(doc.nodes).find((node) => node.name === name && isLayer(node) && node.sourceId === null) as FrameNode).motion!;
const named = (changes: KiwiObject[], name: string): KiwiObject => changes.find((change) => change.name === name) as KiwiObject;
const keys = (property: MotionProperty, nodeId: NodeId, ...frames: [number, number][]): Motion['tracks'][number] => ({ nodeId, property, keyframes: frames.map(([time, value]) => ({ time, value, easing: 'EASE_OUT' as const })) });

function scene() {
  const e = editor();
  const frame = e.add('FRAME', e.page, { name: 'Scene', x: 10, y: 20, width: 400, height: 300 });
  const box = e.add('RECTANGLE', frame, { name: 'Box', x: 50, y: 60, width: 80, height: 40, rotation: 30, opacity: 0.8, cornerRadius: 4, fills: [solidPaint({ r: 1, g: 0, b: 0 })] });
  return { ...e, frame, box };
}

describe('timelines in .fig files', () => {
  it('keeps every property, with moves, turns and opacities as Figma counts them', async () => {
    const { doc, move, frame, box } = scene();
    move(frame, {
      duration: 1500,
      loop: true,
      tracks: [
        { nodeId: box, property: 'x', keyframes: [{ time: 0, value: 50, easing: 'EASE_IN' }, { time: 333.333, value: 170, easing: 'CUSTOM', bezier: [0.1, 0.2, 0.3, 1.4] }, { time: 1500, value: 20, easing: 'BOUNCY' }] },
        keys('y', box, [100, 60], [900, 90.5]),
        keys('rotation', box, [0, 30], [500, 120]),
        { nodeId: box, property: 'scale', keyframes: [{ time: 0, value: 1, easing: 'CUSTOM_SPRING', spring: { mass: 1.2, stiffness: 210, damping: 14 } }, { time: 800, value: 1.5, easing: 'LINEAR' }] },
        keys('opacity', box, [0, 0], [400, 0.8]),
        keys('cornerRadius', box, [0, 4], [400, 20]),
        keys('width', box, [0, 80], [400, 120]),
        keys('height', box, [0, 40], [400, 10]),
        { nodeId: box, property: 'fill', keyframes: [{ time: 0, value: { r: 1, g: 0, b: 0 }, easing: 'EASE_IN_OUT' }, { time: 700, value: { r: 0.2, g: 0.4, b: 0.6 }, easing: 'SLOW' }] },
      ],
    });
    const { changes } = await trip(doc());
    expect(named(changes, 'Scene')).toMatchObject({ timelineDuration: 1_500_000n, videoPlayback: { autoplay: true, mediaLoop: true } });
    const layer = named(changes, 'Box');
    const entries = (layer.parameterConsumptionMap as { entries: { variableField: string; variableData: KiwiObject }[] }).entries;
    const track = (data: KiwiObject): { base: unknown; frames: KiwiObject[] } => {
      const { expressionFunction, expressionArguments: [base, by] } = (data.value as { expressionValue: { expressionFunction: string; expressionArguments: KiwiObject[] } }).expressionValue as never as { expressionFunction: string; expressionArguments: [KiwiObject, KiwiObject] };
      expect(expressionFunction).toBe('KEYFRAME');
      const id = (by.value as never as { keyframeTrackParameterValue: { parameters: { type: string; value: { manual: { keyframeTrackId: { guid: KiwiObject } } } }[] } }).keyframeTrackParameterValue.parameters[0]!;
      expect(id.type).toBe('MANUAL');
      const key = guidKey(id.value.manual.keyframeTrackId.guid);
      const node = changes.find((change) => guidKey(change.guid) === key)!;
      expect(node.type).toBe('KEYFRAME_TRACK');
      expect(guidKey((node.parentIndex as KiwiObject).guid)).toBe(guidKey(named(changes, 'Internal Only Canvas').guid));
      return { base: base.value, frames: changes.filter((change) => change.type === 'KEYFRAME' && guidKey((change.parentIndex as KiwiObject).guid) === key) };
    };
    const field = (name: string) => track(entries.find((entry) => entry.variableField === name)!.variableData);
    // From where it is, in microseconds, each easing on the keyframe it leads to.
    const x = field('MOTION_TRANSLATION_X');
    expect(x.base).toEqual({ floatValue: 0 });
    expect(x.frames.map((frame) => [frame.timelinePosition, (frame.keyframeValue as { value: KiwiObject }).value.floatValue, (frame.easingData as KiwiObject).easingType])).toEqual([
      [undefined, 0, 'SPRING_PRESET_TWO'],
      [333_333n, 120, 'EASE_IN'],
      [1_500_000n, -30, 'CUSTOM_CUBIC'],
    ]);
    // A quarter turn clockwise, in radians clockwise.
    const turn = field('MOTION_ROTATION').frames.map((frame) => (frame.keyframeValue as { value: { floatValue: number } }).value.floatValue);
    expect(turn[0]).toBe(0);
    expect(turn[1]).toBeCloseTo(Math.PI / 2, 5);
    const opacity = field('OPACITY');
    expect((opacity.base as { floatValue: number }).floatValue).toBeCloseTo(80, 4);
    expect((opacity.frames[1]!.keyframeValue as { value: { floatValue: number } }).value.floatValue).toBeCloseTo(80, 4);
    expect(field('MOTION_SCALE_XY').base).toEqual({ vectorValue: { x: 1, y: 1 } });
    expect(track((layer.fillPaints as KiwiObject[])[0]!.colorVar as KiwiObject).frames).toHaveLength(2);
  });

  it('keeps a trigger, a delay and a timeline without keyframes', async () => {
    const { doc, move, frame, box, add, page } = scene();
    move(frame, { trigger: 'NONE', tracks: [keys('x', box, [0, 50], [500, 80])] });
    const empty = add('FRAME', page, { name: 'Empty', x: 600, y: 0, width: 100, height: 100 });
    move(empty, { duration: 700, trigger: 'AFTER_DELAY', delay: 250 });
    await trip(doc(), [/^Delays before animations/]);
  });

  it('keeps which of two frames inside each other moves a layer', async () => {
    const { doc, move, frame, box, add } = scene();
    const inner = add('FRAME', frame, { name: 'Inner', x: 5, y: 5, width: 100, height: 100 });
    const dot = add('ELLIPSE', inner, { name: 'Dot', x: 1, y: 2, width: 10, height: 10 });
    move(frame, { tracks: [keys('x', box, [0, 50], [500, 80]), keys('y', dot, [0, 2], [500, 8]), keys('opacity', inner, [0, 0], [500, 1])] });
    move(inner, { duration: 3000, loop: true, tracks: [keys('x', dot, [0, 1], [500, 50]), keys('scale', inner, [0, 1], [500, 2])] });
    await trip(doc(), [/^Timelines of frames inside other frames/]);
  });

  it('keeps the links of fields that are also linked to a variable', async () => {
    const { doc, act, move, frame, box } = scene();
    act((before) => ({
      ...before,
      variableCollections: { c: { id: 'c', name: 'Tokens', modes: [{ id: 'm', name: 'One' }], remote: null } },
      variables: {
        faint: { id: 'faint', name: 'Faint', description: '', collectionId: 'c', type: 'FLOAT', scopes: [], valuesByMode: { m: 0.4 }, remote: null },
        brand: { id: 'brand', name: 'Brand', description: '', collectionId: 'c', type: 'COLOR', scopes: [], valuesByMode: { m: { r: 0, g: 1, b: 0 } }, remote: null },
      },
    }));
    act((before) => patchNode(before, box, { opacity: 0.4, fills: [solidPaint({ r: 0, g: 1, b: 0 })], boundVariables: { opacity: 'faint', 'fills.0': 'brand' } } as LayerPatch));
    move(frame, { tracks: [keys('opacity', box, [0, 0], [400, 1]), { nodeId: box, property: 'fill', keyframes: [{ time: 0, value: { r: 0, g: 1, b: 0 }, easing: 'LINEAR' }, { time: 400, value: { r: 0, g: 0, b: 1 }, easing: 'LINEAR' }] }] });
    const read = await trip(doc());
    const kept = Object.values(read.doc.nodes).find((node) => node.name === 'Box') as LayerNode;
    expect(Object.keys(kept.boundVariables).sort()).toEqual(['fills.0', 'opacity']);
  });

  it('keeps easing and timing variables, their modes, and what follows them', async () => {
    const { doc, act, move, frame, box } = scene();
    act((before) => ({
      ...before,
      variableCollections: { c: { id: 'c', name: 'Motion', modes: [{ id: 'm', name: 'Full' }, { id: 'n', name: 'Quick' }], remote: null } },
      variables: {
        t: { id: 't', name: 'length', description: '', collectionId: 'c', type: 'TIMING', scopes: [], valuesByMode: { m: 800, n: 150.5 }, remote: null },
        d: { id: 'd', name: 'wait', description: '', collectionId: 'c', type: 'TIMING', scopes: [], valuesByMode: { m: 100, n: { alias: 't' } }, remote: null },
        s: { id: 's', name: 'springy', description: 'Lively', collectionId: 'c', type: 'EASING', scopes: [], valuesByMode: { m: { easing: 'CUSTOM_SPRING', spring: { mass: 1, stiffness: 300, damping: 20 } }, n: { easing: 'CUSTOM', bezier: [0.2, 0, 0, 1] } }, remote: null },
      },
    }));
    move(frame, { duration: 800, trigger: 'AFTER_DELAY', delay: 100, durationVariable: 't', delayVariable: 'd', tracks: [{ nodeId: box, property: 'x', keyframes: [{ time: 0, value: 50, easing: 'CUSTOM_SPRING', spring: { mass: 1, stiffness: 300, damping: 20 }, easingVariable: 's' }, { time: 800, value: 90, easing: 'LINEAR' }] }] });
    const { changes } = await trip(doc(), [/^Delays before animations/]);
    expect(named(changes, 'length')).toMatchObject({ variableResolvedType: 'TIMING', variableDataValues: { entries: [{ variableData: { value: { floatValue: expect.closeTo(0.8, 5) } } }, {}] } });
    expect(named(changes, 'springy')).toMatchObject({ variableResolvedType: 'EASING', variableDataValues: { entries: [{ variableData: { value: { easingValue: { easingType: 'CUSTOM_SPRING' } } } }, {}] } });
  });

  it('keeps animation styles and the layers that follow them; a keyframe changed in the file leaves its style', async () => {
    const { doc, made, act, move, frame, box, add } = scene();
    const other = add('RECTANGLE', frame, { name: 'Other', x: 200, y: 100, width: 30, height: 30 });
    move(frame, { tracks: [keys('x', box, [100, 50], [500, 90]), keys('opacity', box, [100, 0], [500, 0.8]), keys('y', other, [0, 100], [900, 130])] });
    const style = made((before) => createMotionStyle(before, frame, box, 'Slide/In'));
    act((before) => {
      const motion = (before.nodes[frame] as FrameNode).motion!;
      return patchNode(before, frame, { motion: { ...motion, styles: [...motion.styles!, { id: 'second', styleId: style, nodeId: other, offset: 200 }] } } as LayerPatch);
    });
    expect(motionOf(doc(), 'Scene').tracks.filter((track) => track.keyframes.some((key) => key.style))).toHaveLength(4);
    const { doc: read } = await trip(doc());
    // They follow it as before.
    const scenes = Object.values(read.nodes).find((node) => node.name === 'Scene') as FrameNode;
    expect(scenes.motion!.styles).toHaveLength(2);
    expect(redefineMotionStyle(read, scenes.motion!.styles![0]!.styleId, scenes.id, scenes.motion!.styles![0]!.nodeId)).not.toBe(null);
  });

  it('keeps the animation of a component in its instances, and of layers inside an instance', async () => {
    const { doc, made, move, frame, page, add } = scene();
    const card = add('FRAME', page, { name: 'Card', x: 600, y: 0, width: 100, height: 100 });
    const icon = add('RECTANGLE', card, { name: 'Icon', x: 10, y: 10, width: 20, height: 20 });
    made((before) => createComponent(before, [card]));
    move(card, { tracks: [keys('x', icon, [0, 10], [500, 60])] });
    const instance = made((before) => createInstance(before, card, { parentId: frame, at: { x: 5, y: 5 } }));
    const inside = Object.values(doc().nodes).find((node) => isLayer(node) && node.sourceId === icon)!.id;
    move(frame, { tracks: [keys('opacity', inside, [0, 0], [500, 1]), keys('x', instance, [0, 5], [500, 60])] });
    await trip(doc(), [/^Animation of layers inside instances/]);
  });
});

describe('animation made in Figma', () => {
  const float = (floatValue: number): KiwiObject => ({ value: { floatValue }, dataType: 'FLOAT', resolvedDataType: 'FLOAT' });
  const guid = (localID: number): KiwiObject => ({ sessionID: 1, localID });
  type Key = [time: number, value: KiwiObject, easing?: KiwiObject];

  /** What a file with these animated fields of a layer reads as. */
  function read(fields: Record<string, { base: KiwiObject; tracks: { preset?: number; operation?: string; keys: Key[] }[] }>, frame: KiwiObject = {}): { doc: Document; missed: string[] } {
    const { doc, frame: frameId, box } = scene();
    const changes: KiwiObject[] = [{ guid: guid(1), type: 'FRAME', ...frame }];
    let next = 10;
    const entries = Object.entries(fields).map(([variableField, { base, tracks }]) => {
      const parameters = tracks.map(({ preset, operation, keys: frames }) => {
        const owner = next++;
        if (preset !== undefined) changes.push({ guid: guid(owner), type: 'ANIMATION_PRESET_INSTANCE', timelineOffset: BigInt(preset) });
        const track = next++;
        changes.push({ guid: guid(track), type: 'KEYFRAME_TRACK', parentIndex: { guid: guid(preset === undefined ? 0 : owner), position: '!' }, ...(operation ? { keyframeOperation: operation } : {}) });
        for (const [time, value, easingData] of frames) changes.push({ guid: guid(next++), type: 'KEYFRAME', parentIndex: { guid: guid(track), position: '!' }, ...(time > 0 ? { timelinePosition: BigInt(time) } : {}), keyframeValue: { value }, ...(easingData ? { easingData } : {}) });
        const keyframeTrackId = { guid: guid(track) };
        return preset === undefined ? { type: 'MANUAL', value: { manual: { keyframeTrackId } } } : { type: 'ANIMATION_PRESET', value: { animationPreset: { animationPresetId: { guid: guid(owner) }, keyframeTrackId } } };
      });
      return { variableField, variableData: { value: { expressionValue: { expressionFunction: 'KEYFRAME', expressionArguments: [base, { value: { keyframeTrackParameterValue: { parameters } }, dataType: 'KEYFRAME_TRACK_PARAMETER_DATA' }] } }, dataType: 'EXPRESSION', resolvedDataType: 'FLOAT' } };
    });
    changes.push({ guid: guid(2), type: 'ROUNDED_RECTANGLE', parameterConsumptionMap: { entries } as never });
    const children = new Map<string, KiwiObject[]>();
    for (const change of changes) if (change.parentIndex) children.set(guidKey((change.parentIndex as KiwiObject).guid), [...(children.get(guidKey((change.parentIndex as KiwiObject).guid)) ?? []), change]);
    const missed: string[] = [];
    const notes = figMotionNotes(changes, children, (what) => missed.push(what));
    expect((changes.at(-1)!.parameterConsumptionMap as { entries: unknown[] }).entries).toEqual([]);
    return { doc: figMotionIn(doc(), notes, { idOf: (key) => ({ '1:1': frameId, '1:2': box })[key] ?? key, styles: new Map(), miss: (what) => missed.push(what) }), missed };
  }
  const at = (doc: Document, property: MotionProperty, time: number): number => sampleTrack(motionOf(doc, 'Scene').tracks.find((track) => track.property === property)!, time) as number;

  it('reads keyframes set by hand: a move, a turn, a held value, and what a file leaves out', () => {
    const { doc, missed } = read({
      MOTION_TRANSLATION_XY: { base: { value: { vectorValue: { x: 0, y: 0 } } }, tracks: [{ keys: [[0, { vectorValue: { x: 0, y: 0 } }, { easingType: 'LINEAR' }], [1_000_000, { vectorValue: { x: 207, y: -10 } }, { easingType: 'LINEAR' }]] }] },
      // In Figma's panel a turn of 90 degrees: counterclockwise.
      MOTION_ROTATION: { base: float(0), tracks: [{ keys: [[0, { floatValue: 0 }], [500_000, { floatValue: -1.5707964 }]] }] },
      OPACITY: { base: float(80), tracks: [{ keys: [[0, { floatValue: 100 }], [400_000, { floatValue: 20 }, { easingType: 'HOLD' }]] }] },
    });
    expect(missed).toEqual([]);
    expect(motionOf(doc, 'Scene')).toMatchObject({ duration: 2000, loop: false, trigger: 'ON_LOAD' });
    expect([at(doc, 'x', 500), at(doc, 'x', 1000), at(doc, 'y', 1000)]).toEqual([153.5, 257, 50]);
    expect(at(doc, 'rotation', 500)).toBeCloseTo(-60, 3);
    expect(motionOf(doc, 'Scene').tracks.find((track) => track.property === 'rotation')!.keyframes[0]).toMatchObject({ easing: 'CUSTOM', bezier: [0.5, 0, 0.5, 1] });
    expect([at(doc, 'opacity', 0), at(doc, 'opacity', 390), at(doc, 'opacity', 400)]).toEqual([1, 1, 0.2]);
  });

  it('reads presets: from where they start, on top of the layer, one after another', () => {
    const { doc, missed } = read(
      {
        OPACITY: {
          base: float(80),
          tracks: [
            { preset: 100_000, operation: 'SCALE', keys: [[0, { floatValue: 0 }], [300_000, { floatValue: 1 }]] },
            { preset: 1_500_000, operation: 'SCALE', keys: [[0, { floatValue: 1 }], [300_000, { floatValue: 0 }]] },
          ],
        },
        MOTION_TRANSLATION_X: { base: float(0), tracks: [{ preset: 0, operation: 'OFFSET', keys: [[0, { floatValue: -40 }], [300_000, { floatValue: 0 }]] }] },
        MOTION_SCALE_X: { base: float(1), tracks: [{ preset: 0, operation: 'SCALE', keys: [[0, { floatValue: 0.5 }], [300_000, { floatValue: 1 }]] }] },
        MOTION_SCALE_Y: { base: float(1), tracks: [{ preset: 0, operation: 'SCALE', keys: [[0, { floatValue: 0.5 }], [300_000, { floatValue: 1 }]] }] },
      },
      { timelineDuration: 3_000_000n, videoPlayback: { autoplay: false, mediaLoop: true } },
    );
    expect(missed).toEqual([]);
    expect(motionOf(doc, 'Scene')).toMatchObject({ duration: 3000, loop: true, trigger: 'NONE' });
    expect([0, 100, 400, 1000, 1500, 1800].map((time) => at(doc, 'opacity', time))).toEqual([0, 0, 0.8, 0.8, 0.8, 0]);
    expect([at(doc, 'x', 0), at(doc, 'x', 300)]).toEqual([10, 50]);
    expect([at(doc, 'scale', 0), at(doc, 'scale', 300)]).toEqual([0.5, 1]);
    expect(motionOf(doc, 'Scene').tracks).toHaveLength(3);
  });

  it('says what it leaves at rest', () => {
    const { missed } = read({
      MOTION_SCALE_XY: { base: { value: { vectorValue: { x: 1, y: 1 } } }, tracks: [{ keys: [[0, { vectorValue: { x: 1, y: 2 } }]] }] },
      PATH_TRIM_END: { base: float(1), tracks: [{ keys: [[0, { floatValue: 0 }]] }] },
      WIDTH: { base: float(80), tracks: [{ keys: [[0, { floatValue: 80 }], [500_000, { floatValue: 90 }]] }, { preset: 200_000, operation: 'SCALE', keys: [[0, { floatValue: 2 }], [100_000, { floatValue: 3 }]] }] },
    });
    expect(missed).toEqual([expect.stringMatching(/^Scaling by different/), expect.stringMatching(/PATH_TRIM_END/), expect.stringMatching(/^Animations on top of each other/)]);
  });

  it('writes and reads every easing the same', () => {
    for (const easing of ['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_OUT', 'EASE_IN_BACK', 'EASE_OUT_BACK', 'EASE_IN_OUT_BACK', 'GENTLE', 'QUICK', 'BOUNCY', 'SLOW'] as const) expect(figEasingIn(figEasingOut({ easing }))).toEqual({ easing });
    // Figma shows a keyframe with its older `IN_CUBIC` as its default curve.
    expect(figEasingOut({ easing: 'EASE_IN' })).toEqual({ easingType: 'EASE_IN' });
    expect(figEasingIn({ easingType: 'IN_CUBIC' })).toEqual({ easing: 'EASE_IN' });
    expect(figEasingIn(figEasingOut({ easing: 'CUSTOM', bezier: [0.1, -0.2, 0.3, 1.4] }))).toEqual({ easing: 'CUSTOM', bezier: [0.1, -0.2, 0.3, 1.4] });
  });
});
