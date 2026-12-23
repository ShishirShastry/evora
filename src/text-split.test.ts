import { describe, expect, it } from 'vitest';
import {
  addLayer,
  applyMotionPreset,
  approximateMeasurer,
  createDocument,
  cutRun,
  documentAt,
  duplicateNodes,
  getChildIds,
  getPages,
  isLayer,
  lastRank,
  layoutText,
  makeRoomForSplit,
  motionCss,
  motionJavaScript,
  motionJson,
  motionOf,
  motionReact,
  parseFileText,
  patchNodes,
  poseDocument,
  posedText,
  readFig,
  recordEdit,
  serializeFile,
  setKeyframe,
  setTextSplit,
  sha256Hex,
  splitDelay,
  splitRanks,
  splitTracks,
  textParts,
  textPoseOf,
  toFile,
  visibleLetters,
  visibleWords,
  writeFig,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type Motion,
  type NodeId,
  type TextNode,
  type TextSplit,
} from './core';
import { writeLottieJson } from './core/formats';
import { exportAnimatedSvg } from './engine/export/animatedSvg';
import type { ExportEnvironment } from './engine/export/export';

/** Text that is animated by letter, word or line. How it looks is tested in a browser (e2e/text-split.spec.ts). */

const measurer = approximateMeasurer;

function scene(characters = 'Hello brave world', props: Partial<TextNode> = {}): { doc: Document; frameId: NodeId; textId: NodeId } {
  const start = createDocument('Split');
  const page = (getPages(start)[0] as { id: NodeId }).id;
  const frame = addLayer(start, 'FRAME', page, { name: 'Screen', x: 0, y: 0, width: 400, height: 300 });
  const text = addLayer(frame.doc, 'TEXT', frame.id, { name: 'Title', characters, x: 20, y: 30, width: 300, height: 100, textAutoResize: 'NONE', fontSize: 20, ...props } as never);
  return { doc: text.doc, frameId: frame.id, textId: text.id };
}
/** Fades in over 200 ms of a second, split. */
function split(id: NodeId, by: TextSplit['by'], order: TextSplit['order'] = 'FORWARD', delay = 100): Motion {
  return setTextSplit({ ...setKeyframe(setKeyframe(undefined, id, 'opacity', 0, 0, 'LINEAR'), id, 'opacity', 200, 1, 'LINEAR'), duration: 1000 }, id, { by, order, delay });
}
const withMotion = (doc: Document, frameId: NodeId, motion: Motion): Document => patchNodes(doc, { [frameId]: { motion } as Partial<FrameNode> });
const text = (doc: Document, id: NodeId): TextNode => doc.nodes[id] as TextNode;
const partsOf = (doc: Document, id: NodeId, by: TextSplit['by']) => textParts(layoutText(text(doc, id), measurer), by, measurer, text(doc, id).language).parts;
/** The opacity of each part at a moment. */
const opacities = (doc: Document, frameId: NodeId, id: NodeId, time: number): number[] => {
  const node = text(documentAt(doc, frameId, time), id);
  return (posedText(node, layoutText(node, measurer), measurer)?.parts ?? []).map((part) => Math.round(part.opacity * 1000) / 1000);
};

describe('the parts of a text', () => {
  it('takes for a letter what a person sees as one', () => {
    expect(visibleLetters('ae\u0301o')).toEqual(['a', 'e\u0301', 'o']);
    expect(visibleLetters('👩‍👩‍👧🇩🇪👍🏽!')).toEqual(['👩‍👩‍👧', '🇩🇪', '👍🏽', '!']);
    // Conjuncts and vowel signs stay with their consonant.
    expect(visibleLetters('नमस्ते')).toEqual(['न', 'म', 'स्ते']);
    expect(visibleLetters('क्षत्रिय')).toEqual(['क्ष', 'त्रि', 'य']);
    // Joined Arabic letters stay joined; alef, dal, reh and waw end a joined stretch.
    expect(visibleLetters('مرحبا')).toEqual(['مر', 'حبا']);
    expect(visibleLetters('ورد')).toEqual(['و', 'ر', 'د']);
  });

  it('cuts words at spaces, with their punctuation, and Chinese and Japanese by their words', () => {
    expect(visibleWords('Hi, “you two”!')).toEqual(['Hi,', ' ', '“you', ' ', 'two”!']);
    expect(visibleWords('你好，世界', 'zh').join('')).toBe('你好，世界');
    expect(visibleWords('你好，世界', 'zh')).toEqual(['你好，', '世界']);
  });

  it('has every letter once, in the lines and places of the still text', () => {
    const { doc, textId } = scene('One two three four five six seven', { width: 120 });
    const layout = layoutText(text(doc, textId), measurer);
    expect(layout.lines.length).toBeGreaterThan(2);
    for (const by of ['LETTER', 'WORD', 'LINE'] as const) {
      const { parts, pieces } = textParts(layout, by, measurer);
      expect(pieces.map((piece) => piece.run.text).join('')).toBe(layout.lines.map((line) => line.text).join(''));
      if (by === 'LINE') expect(parts.length).toBe(layout.lines.length);
      if (by === 'WORD') expect(parts.map((part) => part.text)).toEqual(['One', 'two', 'three', 'four', 'five', 'six', 'seven']);
      if (by === 'LETTER') expect(parts.length).toBe('Onetwothreefourfivesixseven'.length);
    }
  });

  it('puts a letter where kerning has it, from the left and from the right', () => {
    // A measurer in which A and V stand 5 closer.
    const kerned = { ...measurer, width: (value: string) => value.length * 10 - (value.match(/AV/g)?.length ?? 0) * 5 };
    const run = { text: 'AVA', x: 100, width: 25, style: {}, direction: 'ltr' } as never;
    expect([0, 1, 2].map((at) => cutRun(run, at, at + 1, kerned as never).x)).toEqual([100, 105, 115]);
    const back = { text: 'AVA', x: 100, width: 25, style: {}, direction: 'rtl' } as never;
    expect([0, 1, 2].map((at) => cutRun(back, at, at + 1, kerned as never).x)).toEqual([115, 110, 100]);
  });

  it('animates a list’s bullet too', () => {
    const { doc, textId } = scene('One\nTwo', { listType: 'BULLETED' });
    expect(partsOf(doc, textId, 'WORD').map((part) => part.marker)).toEqual([true, false, true, false]);
    // With its line, not before it.
    expect(partsOf(doc, textId, 'LINE').map((part) => part.pieces.length)).toEqual([2, 2]);
  });
});

describe('the order of the parts', () => {
  it('goes forward, backward, from the centre, and in a random order that is always the same', () => {
    expect(splitRanks(4, 'FORWARD')).toEqual([0, 1, 2, 3]);
    expect(splitRanks(4, 'BACKWARD')).toEqual([3, 2, 1, 0]);
    expect(splitRanks(5, 'CENTER')).toEqual([2, 1, 0, 1, 2]);
    expect(splitRanks(4, 'CENTER')).toEqual([1, 0, 0, 1]);
    const random = splitRanks(20, 'RANDOM');
    expect(random).toEqual(splitRanks(20, 'RANDOM'));
    expect([...random].sort((a, b) => a - b)).toEqual(splitRanks(20, 'FORWARD'));
    expect(random).not.toEqual(splitRanks(20, 'FORWARD'));
    for (const order of ['FORWARD', 'BACKWARD', 'CENTER', 'RANDOM'] as const) expect(splitRanks(0, order)).toEqual([]);
  });
});

describe('a text animated by part', () => {
  it('starts each part its delay later, alike for the canvas and the players', () => {
    const { doc, frameId, textId } = scene();
    const animated = withMotion(doc, frameId, split(textId, 'WORD'));
    expect(opacities(animated, frameId, textId, 0)).toEqual([0, 0, 0]);
    expect(opacities(animated, frameId, textId, 100)).toEqual([0.5, 0, 0]);
    expect(opacities(animated, frameId, textId, 250)).toEqual([1, 0.75, 0.25]);
    expect(opacities(animated, frameId, textId, 400)).toEqual([1, 1, 1]);
    const posed = text(poseDocument(animated, frameId, 250), textId);
    expect(posedText(posed, layoutText(posed, measurer), measurer)?.parts.map((part) => part.opacity)).toEqual([1, 0.75, 0.25]);
    // The layer itself is not faded as well.
    expect(posed.opacity).toBe(1);
  });

  it('finishes within the timeline, closer together where there is no room, until it is made longer', () => {
    const { doc, frameId, textId } = scene('Twelve letters');
    const motion = split(textId, 'LETTER', 'FORWARD', 200);
    const layout = layoutText(text(doc, textId), measurer);
    const last = lastRank(layout, { by: 'LETTER', order: 'FORWARD' }, measurer);
    expect(last).toBe(12);
    expect(splitDelay(motion, motion.splits![0]!, splitTracks(motion, textId), last)).toBeCloseTo(800 / 12);
    expect(opacities(withMotion(doc, frameId, motion), frameId, textId, 1000).every((opacity) => opacity === 1)).toBe(true);
    const longer = makeRoomForSplit(motion, textId, last);
    expect(longer.duration).toBe(200 + 12 * 200);
    expect(splitDelay(longer, longer.splits![0]!, splitTracks(longer, textId), last)).toBe(200);
    expect(makeRoomForSplit(longer, textId, last)).toBe(longer);
  });

  it('leaves what shows the text at rest exactly the design', () => {
    const { doc, frameId, textId } = scene();
    const animated = withMotion(doc, frameId, split(textId, 'LETTER'));
    const node = text(documentAt(animated, frameId, 1000), textId);
    expect(posedText(node, layoutText(node, measurer), measurer)?.parts.every((part) => part.still)).toBe(true);
    expect(JSON.parse(JSON.stringify(node))).toEqual(JSON.parse(JSON.stringify(text(doc, textId))));
  });

  it('never leaves the moment shown in the document that is edited', () => {
    const { doc, frameId, textId } = scene();
    const animated = withMotion(doc, frameId, split(textId, 'WORD'));
    const posed = poseDocument(animated, frameId, 100);
    expect(textPoseOf(posed.nodes[textId]!)).toBeDefined();
    const after = recordEdit(animated, posed, patchNodes(posed, { [textId]: { name: 'Renamed' } }), { frameId, time: 100, records: () => false });
    expect(after.nodes[textId]!.name).toBe('Renamed');
    expect(textPoseOf(after.nodes[textId]!)).toBeUndefined();
    expect(text(after, textId).opacity).toBe(1);
  });
});

describe('a split in the document', () => {
  it('is read back only when it is sound', () => {
    const { textId } = scene();
    const motion = split(textId, 'WORD', 'RANDOM', 70);
    const read = (splits: unknown): Motion['splits'] => motionOf({ ...motion, splits })?.splits;
    expect(read(motion.splits)).toEqual([{ nodeId: textId, by: 'WORD', order: 'RANDOM', delay: 70 }]);
    expect(read([{ nodeId: textId, by: 'SYLLABLE', order: 'FORWARD', delay: 5 }])).toBeUndefined();
    expect(read([{ nodeId: 5, by: 'WORD', order: 'FORWARD', delay: 5 }])).toBeUndefined();
    expect(read('no')).toBeUndefined();
    expect((read([{ nodeId: textId, by: 'WORD', order: 'FORWARD', delay: 1e12 }]) ?? [{ delay: 0 }])[0]!.delay).toBeLessThanOrEqual(60000);
    expect(Number.isFinite((read([{ nodeId: textId, by: 'WORD', order: 'FORWARD', delay: Number.NaN }]) ?? [{ delay: 0 }])[0]!.delay)).toBe(true);
  });

  it('goes along into a file, and with a copy of its frame follows the copied text', () => {
    const { doc, frameId, textId } = scene();
    const animated = withMotion(doc, frameId, split(textId, 'LETTER', 'CENTER', 30));
    const back = parseFileText(serializeFile(toFile(animated, { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as never)));
    expect(back.repairs).toEqual([]);
    expect((back.file.document.nodes[frameId] as FrameNode).motion).toEqual((animated.nodes[frameId] as FrameNode).motion);
    const copy = duplicateNodes(animated, [frameId]);
    const newFrame = copy.ids[0] as NodeId;
    const newText = getChildIds(copy.doc, newFrame)[0] as NodeId;
    expect(newText).not.toBe(textId);
    const motion = (copy.doc.nodes[newFrame] as FrameNode).motion!;
    expect(motion.splits).toEqual([{ nodeId: newText, by: 'LETTER', order: 'CENTER', delay: 30 }]);
    expect(motion.tracks.every((track) => track.nodeId === newText)).toBe(true);
  });

  it('comes back from a .fig file', async () => {
    const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
    const env: FigEnvironment = { inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)), deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)), sha256Hex, measurer };
    const { doc, frameId, textId } = scene();
    const motion = setKeyframe(setKeyframe(split(textId, 'LETTER', 'BACKWARD', 40), textId, 'blur', 0, 8, 'LINEAR'), textId, 'blur', 200, 0, 'LINEAR');
    const out = await writeFig(withMotion(doc, frameId, motion), {}, env);
    expect(out.notWritten.length).toBeGreaterThan(0);
    const { doc: read } = await readFig(out.bytes, 'Split', env);
    const frame = Object.values(read.nodes).find((node) => node.name === 'Screen' && isLayer(node)) as FrameNode;
    const title = Object.values(read.nodes).find((node) => node.name === 'Title')!;
    expect(frame.motion?.splits).toEqual([{ nodeId: title.id, by: 'LETTER', order: 'BACKWARD', delay: 40 }]);
    expect(frame.motion?.tracks.find((track) => track.property === 'blur')?.keyframes.map((key) => [key.time, key.value])).toEqual([[0, 8], [200, 0]]);
  });
});

describe('a split text in exports', () => {
  it('is a moving group for each part in an animated SVG', async () => {
    const env: ExportEnvironment = { measurer, createCanvas: () => { throw new Error('no canvas'); }, loadAsset: async () => null, encode: async () => new Uint8Array() };
    const { doc, frameId, textId } = scene();
    const { file } = await exportAnimatedSvg(withMotion(doc, frameId, split(textId, 'WORD')), { frameId, duration: 1000, fps: 30, loop: false, scale: 1, name: 'Screen' }, env);
    const svg = new TextDecoder().decode(file.bytes);
    expect(svg.match(/@keyframes/g)).toHaveLength(3);
    // The second word waits a tenth of the time and is there at three tenths.
    expect(svg).toContain('{0%{opacity:0}10%{opacity:0}30%{opacity:1}100%{opacity:1}}');
  });

  it('is a text layer for each part in Lottie, in its place and at its time', async () => {
    const { doc, frameId, textId } = scene();
    const motion = setKeyframe(setKeyframe(split(textId, 'WORD'), textId, 'y', 0, 50, 'LINEAR'), textId, 'y', 200, 30, 'LINEAR');
    const { json } = await writeLottieJson(withMotion(doc, frameId, motion), frameId, { loadAsset: async () => null, measurer }, { fps: 100 });
    const layers = JSON.stringify(json).includes('"ty":5') ? ((json as unknown as { layers: Record<string, any>[] }).layers.filter((layer) => layer.ty === 5) as Record<string, any>[]) : []; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(layers.map((layer) => layer.t.d.k[0].s.t).sort()).toEqual(['Hello', 'brave', 'world']);
    const parts = partsOf(doc, textId, 'WORD');
    const layout = layoutText(text(doc, textId), measurer);
    for (const [index, name] of ['Hello', 'brave', 'world'].entries()) {
      const layer = layers.find((entry) => entry.t.d.k[0].s.t === name)!;
      const opacity = layer.ks.o.k as { t: number; s: number[] }[];
      const start = opacity.filter((key) => key.s?.[0] === 0).at(-1)!;
      expect(start.t).toBeCloseTo(index * 10);
      expect(opacity.find((key) => key.s?.[0] === 100)!.t).toBeCloseTo(20 + index * 10);
      // At rest its first letter is where the design has it: the position less the anchor.
      const place = layer.ks.p.k as { t: number; s: number[] }[];
      const rest = place.filter((key) => key.s).at(-1)!.s;
      expect(rest[0]! - layer.ks.a.k[0]).toBeCloseTo(20 + parts[index]!.pieces[0]!.run.x, 1);
      expect(rest[1]! - layer.ks.a.k[1]).toBeCloseTo(30 + layout.lines[0]!.baseline, 1);
      expect(place[0]!.s[1]! - rest[1]!).toBeCloseTo(20, 1);
    }
  });

  it('is written with its parts and their delays as CSS, React, JavaScript and JSON', () => {
    const { doc, frameId, textId } = scene('Fish & <chips> */');
    const motion = split(textId, 'WORD', 'BACKWARD');
    const css = motionCss(doc, frameId, motion, null, measurer);
    expect(css).toContain('<span class="title-part" style="--wait: 3">Fish </span>');
    expect(css).toContain('&lt;chips&gt;');
    expect(css.match(/\*\//g)).toHaveLength(1);
    expect(css).toContain('calc(var(--wait) * 100ms) 1 both');
    const round = motionCss(doc, frameId, { ...motion, loop: true }, null, measurer);
    expect(round.match(/@keyframes/g)).toHaveLength(4);
    expect(round).toContain('.title-part.wait-3 {');
    const react = motionReact(withMotion(doc, frameId, motion), frameId, motion, measurer);
    expect(react).toContain('titleParts.map((line, row)');
    expect(react).toContain('["Fish ", 0.3]');
    const json = JSON.parse(motionJson(doc, frameId, motion, measurer));
    expect(json.layers[0].split.parts.map((part: { start: number }) => part.start)).toEqual([300, 200, 100, 0]);

    // The JavaScript runs: each part is animated with times moved on by its delay.
    const calls: { text: string; transition: { opacity: { times: number[] } } }[] = [];
    const element = (): Record<string, unknown> => ({ style: {}, append: () => undefined, replaceChildren: () => undefined });
    const code = motionJavaScript(doc, frameId, motion, measurer).replace(/^import .*$/gm, '');
    new Function('animate', 'document', code)((target: { textContent: string }, _: unknown, transition: never) => calls.push({ text: target.textContent, transition }), { querySelector: element, createElement: element });
    expect(calls.map((call) => call.text)).toEqual(['Fish ', '& ', '<chips> ', '*/']);
    const last = calls[3]!.transition.opacity.times;
    const first = calls[0]!.transition.opacity.times;
    expect(first.at(-1)).toBe(1);
    expect(first.some((time) => Math.abs(time - 0.3) < 1e-9)).toBe(true);
    expect(first.some((time) => Math.abs(time - 0.5) < 1e-9)).toBe(true);
    expect(last.some((time) => Math.abs(time - 0.2) < 1e-9)).toBe(true);
  });

  it('works with the presets, blur among them', () => {
    const { doc, frameId, textId } = scene();
    const motion = applyMotionPreset(withMotion(doc, frameId, split(textId, 'LETTER')), frameId, [textId], 'BLUR_IN', 0)!;
    expect(motion.splits).toHaveLength(1);
    expect(motion.tracks.some((track) => track.property === 'blur')).toBe(true);
    expect(motionCss(doc, frameId, motion, null, measurer)).toContain('filter: blur(');
  });
});
