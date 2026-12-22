import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createComponent,
  createDocument,
  createInstance,
  getChildIds,
  getLayer,
  getPages,
  hitTestDeepest,
  isCleanArrangement,
  itemSpacingOf,
  keptLineCount,
  layoutText,
  paintOrderChildIds,
  patchNode,
  placeAlong,
  removeAllAutoLayout,
  repairDocument,
  restoreLayout,
  setCanvasStacking,
  setItemSpacing,
  setMaxLines,
  setStrokesIncludedInLayout,
  setTextTruncation,
  strokeInsets,
  suggestAutoLayout,
  truncateEnd,
  truncateMiddle,
  canHug,
  flowInsertionLine,
  ELLIPSIS,
  type Document,
  type FrameNode,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type TextNode,
} from './core';
import { createEditorStore } from './state/editorStore';

/** Auto Layout improvements: Evenly/Around, strokes in layout, canvas stacking, truncation, suggest and remove-all. */

const EMPTY = createDocument('Empty');
const lay = (doc: Document): Document => restoreLayout(EMPTY, doc, approximateMeasurer);

function frame(props: LayerPatch = {}, children: LayerPatch[] = []): { doc: Document; frameId: NodeId; ids: NodeId[]; pageId: NodeId } {
  const doc = createDocument('AL');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const made = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 400, height: 200, layoutMode: 'HORIZONTAL', ...props });
  let next = made.doc;
  const ids: NodeId[] = [];
  for (const child of children) {
    const c = addLayer(next, 'RECTANGLE', made.id, child);
    next = c.doc;
    ids.push(c.id);
  }
  return { doc: lay(next), frameId: made.id, ids, pageId };
}
const node = (doc: Document, id: NodeId): LayerNode => getLayer(doc, id) as LayerNode;
const THREE: LayerPatch[] = [
  { width: 50, height: 20 },
  { width: 60, height: 40 },
  { width: 70, height: 30 },
];

describe('Evenly and Around spacing', () => {
  it('places items with equal space before, between and after (Evenly)', () => {
    // 100 to spare among 3 items: 25 each side and between.
    expect(placeAlong([50, 50, 50], 250, 0, 'SPACE_EVENLY')).toEqual([25, 100, 175]);
  });
  it('gives each item the same space on both sides (Around)', () => {
    // 90 spare / 3 = 30 between, 15 at the edges.
    expect(placeAlong([50, 50, 50], 240, 0, 'SPACE_AROUND')).toEqual([15, 95, 175]);
  });
  it('never makes gaps negative: overflowing items sit flush from the start', () => {
    expect(placeAlong([100, 100], 150, 0, 'SPACE_EVENLY')).toEqual([0, 100]);
    expect(placeAlong([100, 100], 150, 0, 'SPACE_AROUND')).toEqual([0, 100]);
  });
  it('lays a frame out with Evenly, and counts as Auto spacing that cannot hug along', () => {
    const { doc, frameId, ids } = frame({ primaryAxisAlignItems: 'SPACE_EVENLY' }, THREE);
    // 400 - 180 = 220 spare, / 4 = 55.
    expect(ids.map((id) => node(doc, id).x)).toEqual([55, 160, 275]);
    const f = getLayer(doc, frameId) as FrameNode;
    expect(itemSpacingOf(f)).toBe('AUTO');
    expect(canHug(f, 'x')).toBe(false);
    // A fixed gap takes it out of automatic spacing; Auto keeps the chosen kind.
    expect((getLayer(setItemSpacing(doc, [frameId], 'AUTO'), frameId) as FrameNode).primaryAxisAlignItems).toBe('SPACE_EVENLY');
    expect((getLayer(setItemSpacing(doc, [frameId], 8), frameId) as FrameNode).primaryAxisAlignItems).toBe('MIN');
  });
  it('spreads the lines of a wrapping row evenly too (beyond Figma, which has only Between)', () => {
    const { doc, ids } = frame({ layoutWrap: 'WRAP', width: 120, height: 200, counterAxisAlignContent: 'SPACE_EVENLY' }, [
      { width: 100, height: 40 },
      { width: 100, height: 40 },
    ]);
    // 200 - 80 = 120 spare across 2 lines: 40 above, between and below.
    expect(ids.map((id) => node(doc, id).y)).toEqual([40, 120]);
  });
  it('survives validation', () => {
    const { doc, frameId } = frame({ primaryAxisAlignItems: 'SPACE_AROUND', counterAxisAlignContent: 'SPACE_EVENLY' });
    const repaired = repairDocument(JSON.parse(JSON.stringify(doc))).doc;
    expect(getLayer(repaired, frameId)).toMatchObject({ primaryAxisAlignItems: 'SPACE_AROUND', counterAxisAlignContent: 'SPACE_EVENLY' });
  });
});

describe('strokes included in layout', () => {
  const stroke = { strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true, blendMode: 'NORMAL' }], strokeWeight: 4 } as unknown as LayerPatch;

  it('insets by an inside stroke, half a centred one, nothing for an outside one', () => {
    const base = { ...(stroke as object), layoutMode: 'HORIZONTAL', strokesIncludedInLayout: true } as unknown as FrameNode;
    expect(strokeInsets({ ...base, strokeAlign: 'INSIDE' })).toEqual({ top: 4, right: 4, bottom: 4, left: 4 });
    expect(strokeInsets({ ...base, strokeAlign: 'CENTER' })).toEqual({ top: 2, right: 2, bottom: 2, left: 2 });
    expect(strokeInsets({ ...base, strokeAlign: 'OUTSIDE' }).left).toBe(0);
    expect(strokeInsets({ ...base, strokeAlign: 'INSIDE', strokeSides: { top: 0, right: 0, bottom: 3, left: 0 } }).bottom).toBe(3);
    expect(strokeInsets({ ...base, strokesIncludedInLayout: false, strokeAlign: 'INSIDE' }).left).toBe(0);
  });

  it('moves children in and grows a hugging frame, keeping the stored padding', () => {
    const built = frame({ ...stroke, strokeAlign: 'INSIDE', paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' }, [{ width: 50, height: 20 }]);
    expect(node(built.doc, built.frameId).width).toBe(70);
    const on = lay(setStrokesIncludedInLayout(built.doc, [built.frameId], true));
    const f = getLayer(on, built.frameId) as FrameNode;
    expect([f.width, f.height, f.paddingLeft, f.strokesIncludedInLayout]).toEqual([78, 48, 10, true]);
    expect([node(on, built.ids[0] as NodeId).x, node(on, built.ids[0] as NodeId).y]).toEqual([14, 14]);
    // Laying out again changes nothing, and gives back the very same document.
    expect(lay(on)).toBe(on);
  });

  it('is kept by validation only when on', () => {
    const { doc, frameId } = frame({ strokesIncludedInLayout: true, itemReverseZIndex: true });
    const repaired = repairDocument(JSON.parse(JSON.stringify(doc))).doc;
    expect(getLayer(repaired, frameId)).toMatchObject({ strokesIncludedInLayout: true, itemReverseZIndex: true });
    const plain = frame();
    expect('strokesIncludedInLayout' in (getLayer(repairDocument(JSON.parse(JSON.stringify(plain.doc))).doc, plain.frameId) as object)).toBe(false);
  });
});

describe('canvas stacking', () => {
  it('paints and hit-tests the first item on top, with absolute children above all', () => {
    const built = frame({ itemSpacing: -20 }, [{ width: 50, height: 50 }, { width: 50, height: 50 }, { width: 10, height: 10, layoutPositioning: 'ABSOLUTE', x: 300, y: 0 }]);
    const [a, b, abs] = built.ids as [NodeId, NodeId, NodeId];
    expect(paintOrderChildIds(built.doc, built.frameId)).toEqual([a, b, abs]);
    // The overlap is at x 30..50: the second is on top by default.
    expect(hitTestDeepest(built.doc, built.pageId, { x: 40, y: 10 })).toBe(b);
    const flipped = setCanvasStacking(built.doc, [built.frameId], true);
    expect(paintOrderChildIds(flipped, built.frameId)).toEqual([b, a, abs]);
    expect(hitTestDeepest(flipped, built.pageId, { x: 40, y: 10 })).toBe(a);
    // The layers panel's order (the stacking order) does not change.
    expect(getChildIds(flipped, built.frameId)).toEqual([a, b, abs]);
  });
});

describe('text truncation and max lines', () => {
  const measure = (parts: readonly { text: string }[]): number => parts.reduce((sum, part) => sum + part.text.length * 8, 0);

  it('counts the lines kept', () => {
    expect(keptLineCount([19, 19, 19], 2, null)).toBe(2);
    expect(keptLineCount([19, 19, 19], null, 40)).toBe(2);
    expect(keptLineCount([19, 19, 19], null, 5)).toBe(1);
    expect(keptLineCount([19], 5, null)).toBe(1);
  });

  it('cuts at the end or in the middle with an ellipsis', () => {
    const end = truncateEnd([{ text: 'Hello world', style: 'a' }], 48, measure);
    expect(end.map((part) => part.text).join('')).toBe(`Hello${ELLIPSIS}`);
    const middle = truncateMiddle([{ text: 'very-long-name', style: 'a' }], [{ text: 'file.png', style: 'a' }], 80, measure);
    const text = middle.map((part) => part.text).join('');
    expect(text).toContain(ELLIPSIS);
    expect(text.startsWith('very')).toBe(true);
    expect(text.endsWith('png')).toBe(true);
    expect(measure(middle)).toBeLessThanOrEqual(80);
  });

  const textNode = (patch: Partial<TextNode>): TextNode => {
    const doc = createDocument('T');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const made = addLayer(doc, 'TEXT', pageId, { characters: 'one two three four five six seven', textAutoResize: 'HEIGHT', width: 100, ...patch } as LayerPatch);
    return getLayer(made.doc, made.id) as TextNode;
  };

  it('keeps max lines and ends the last with an ellipsis', () => {
    const full = layoutText(textNode({}), approximateMeasurer);
    expect(full.lines.length).toBeGreaterThan(2);
    const cut = layoutText(textNode({ maxLines: 2, textTruncation: 'ENDING' }), approximateMeasurer);
    expect(cut.lines.length).toBe(2);
    expect(cut.lines[1]?.text.endsWith(ELLIPSIS)).toBe(true);
    expect(cut.height).toBe(full.lines[0]!.height * 2);
    // Max lines alone cuts without an ellipsis.
    const plain = layoutText(textNode({ maxLines: 1 }), approximateMeasurer);
    expect(plain.lines.length).toBe(1);
    expect(plain.lines[0]?.text.includes(ELLIPSIS)).toBe(false);
  });

  it('truncates a fixed box to the lines that fit its height', () => {
    const cut = layoutText(textNode({ textAutoResize: 'NONE', height: 40, textTruncation: 'ENDING' }), approximateMeasurer);
    expect(cut.lines.length).toBe(2);
    expect(cut.lines[1]?.text.endsWith(ELLIPSIS)).toBe(true);
  });

  it('truncates a file name in the middle', () => {
    const cut = layoutText(textNode({ characters: 'quarterly-report-final-v2.pdf', maxLines: 1, textTruncation: 'MIDDLE' }), approximateMeasurer);
    expect(cut.lines.length).toBe(1);
    expect(cut.lines[0]?.text).toMatch(new RegExp(`^quar.*${ELLIPSIS}.*\\.pdf$`));
    expect(cut.lines[0]!.width).toBeLessThanOrEqual(100);
  });

  it('makes a hugging text only as tall as what it shows, and validates', () => {
    const doc = createDocument('T');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const made = addLayer(doc, 'TEXT', pageId, { characters: 'one two three four five six seven', textAutoResize: 'HEIGHT', width: 100 } as LayerPatch);
    const tall = lay(made.doc);
    const short = lay(setMaxLines(setTextTruncation(tall, [made.id], 'ENDING'), [made.id], 2));
    expect(node(short, made.id).height).toBeLessThan(node(tall, made.id).height);
    expect(getLayer(short, made.id)).toMatchObject({ maxLines: 2, textTruncation: 'ENDING', maxHeight: null });
    const repaired = repairDocument(JSON.parse(JSON.stringify(short))).doc;
    expect(getLayer(repaired, made.id)).toMatchObject({ maxLines: 2, textTruncation: 'ENDING' });
    const bad = JSON.parse(JSON.stringify(short));
    bad.nodes[made.id].maxLines = -3;
    bad.nodes[made.id].textTruncation = 'SIDEWAYS';
    const fixed = getLayer(repairDocument(bad).doc, made.id) as TextNode;
    expect(fixed.maxLines).toBeUndefined();
    expect(fixed.textTruncation).toBeUndefined();
  });
});

describe('remove all and suggest Auto Layout', () => {
  it('removes Auto Layout from a frame and every frame inside it, moving nothing', () => {
    const outer = frame({ layoutSizingHorizontal: 'HUG', paddingLeft: 10 });
    const inner = addLayer(outer.doc, 'FRAME', outer.frameId, { width: 100, height: 50, layoutMode: 'VERTICAL', itemSpacing: 5 });
    const leaf = addLayer(inner.doc, 'RECTANGLE', inner.id, { width: 20, height: 20 });
    const laid = lay(leaf.doc);
    const before = [outer.frameId, inner.id, leaf.id].map((id) => ({ ...node(laid, id) }));
    const removed = lay(removeAllAutoLayout(laid, [outer.frameId]));
    expect((getLayer(removed, outer.frameId) as FrameNode).layoutMode).toBe('NONE');
    expect((getLayer(removed, inner.id) as FrameNode).layoutMode).toBe('NONE');
    [outer.frameId, inner.id, leaf.id].forEach((id, k) => {
      expect([node(removed, id).x, node(removed, id).y, node(removed, id).width, node(removed, id).height]).toEqual([before[k]!.x, before[k]!.y, before[k]!.width, before[k]!.height]);
    });
    expect(node(removed, outer.frameId).layoutSizingHorizontal).toBe('FIXED');
  });

  it('recognises clean rows and columns only', () => {
    expect(isCleanArrangement([{ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 0, width: 10, height: 10 }, { x: 40, y: 0, width: 10, height: 10 }])).toBe(true);
    expect(isCleanArrangement([{ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 0, width: 10, height: 10 }, { x: 60, y: 0, width: 10, height: 10 }])).toBe(false);
    expect(isCleanArrangement([{ x: 0, y: 0, width: 30, height: 10 }, { x: 20, y: 0, width: 10, height: 10 }])).toBe(false);
    expect(isCleanArrangement([{ x: 0, y: 0, width: 10, height: 10 }, { x: 0, y: 15, width: 20, height: 10 }])).toBe(true);
  });

  it('suggests Auto Layout innermost first, within a pixel of where things were', () => {
    const doc = createDocument('S');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const card = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 120 });
    const row = addLayer(card.doc, 'FRAME', card.id, { x: 10, y: 10, width: 180, height: 40 });
    let next = row.doc;
    const leaves: NodeId[] = [];
    for (const x of [0, 60, 120]) {
      const made = addLayer(next, 'RECTANGLE', row.id, { x, y: 0, width: 50, height: 40 });
      next = made.doc;
      leaves.push(made.id);
    }
    const title = addLayer(next, 'RECTANGLE', card.id, { x: 10, y: 60, width: 180, height: 50 });
    // A messy frame next to it is left alone.
    const messy = addLayer(title.doc, 'FRAME', pageId, { x: 300, y: 0, width: 100, height: 100 });
    const m1 = addLayer(messy.doc, 'RECTANGLE', messy.id, { x: 0, y: 0, width: 60, height: 60 });
    const m2 = addLayer(m1.doc, 'RECTANGLE', messy.id, { x: 30, y: 30, width: 60, height: 60 });
    const start = lay(m2.doc);
    const world = (d: Document, id: NodeId): number[] => {
      let x = 0;
      let y = 0;
      let cur: LayerNode | undefined = node(d, id);
      while (cur) {
        x += cur.x;
        y += cur.y;
        cur = getLayer(d, cur.parentId) as LayerNode | undefined;
      }
      return [x, y, node(d, id).width, node(d, id).height];
    };
    const out = suggestAutoLayout(start, [card.id, messy.id]);
    expect(out.converted).toEqual([row.id, card.id]);
    const after = lay(out.doc);
    expect((getLayer(after, row.id) as FrameNode).layoutMode).toBe('HORIZONTAL');
    expect((getLayer(after, card.id) as FrameNode).layoutMode).toBe('VERTICAL');
    expect((getLayer(after, messy.id) as FrameNode).layoutMode).toBe('NONE');
    for (const id of [...leaves, title.id, row.id]) {
      world(after, id).forEach((value, k) => expect(Math.abs(value - (world(start, id)[k] as number))).toBeLessThanOrEqual(1));
    }
  });
});

describe('instance overrides of layout spacing', () => {
  it('lets an instance have its own gap and padding while direction stays the component’s', () => {
    const store = createEditorStore(createDocument('I'));
    const pageId = store.getState().pageId;
    let componentId = '';
    let instanceId = '';
    store.getState().apply('Build', (doc) => {
      const f = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 60, layoutMode: 'HORIZONTAL', itemSpacing: 10, paddingLeft: 5 });
      const r = addLayer(f.doc, 'RECTANGLE', f.id, { width: 20, height: 20 });
      const c = createComponent(r.doc, [f.id]) as { doc: Document; id: NodeId };
      componentId = c.id;
      return c.doc;
    });
    store.getState().apply('Place', (doc) => {
      const out = createInstance(doc, componentId, { parentId: pageId, at: { x: 300, y: 0 } }) as { doc: Document; id: NodeId };
      instanceId = out.id;
      return out.doc;
    });
    store.getState().apply('Override', (doc) => patchNode(doc, instanceId, { itemSpacing: 30, paddingLeft: 12, layoutMode: 'VERTICAL' }));
    const instance = getLayer(store.getState().doc, instanceId) as FrameNode;
    expect(instance.itemSpacing).toBe(30);
    expect(instance.paddingLeft).toBe(12);
    expect(instance.layoutMode).toBe('HORIZONTAL');
    // A later change to the component's gap does not undo the override.
    store.getState().apply('Component', (doc) => patchNode(doc, componentId, { itemSpacing: 4, paddingTop: 7 }));
    const again = getLayer(store.getState().doc, instanceId) as FrameNode;
    expect(again.itemSpacing).toBe(30);
    expect(again.paddingTop).toBe(7);
  });
});

describe('the commands', () => {
  it('runs Suggest and Remove all Auto Layout from the command list, each one undo step', async () => {
    const { commandForKey, runCommand } = await import('./state/commands');
    const store = createEditorStore(createDocument('C'));
    const pageId = store.getState().pageId;
    let frameId = '';
    store.getState().apply('Build', (doc) => {
      const f = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 60 });
      const a = addLayer(f.doc, 'RECTANGLE', f.id, { x: 10, y: 10, width: 40, height: 40 });
      const b = addLayer(a.doc, 'RECTANGLE', f.id, { x: 60, y: 10, width: 40, height: 40 });
      frameId = f.id;
      return b.doc;
    });
    store.getState().setSelection([frameId]);
    const command = commandForKey({ code: 'KeyA', ctrlKey: true, metaKey: false, shiftKey: true, altKey: true } as unknown as KeyboardEvent);
    expect(command?.id).toBe('object.suggestAutoLayout');
    runCommand(command!, { store } as never);
    expect((getLayer(store.getState().doc, frameId) as FrameNode).layoutMode).toBe('HORIZONTAL');
    const { getCommand } = await import('./state/commands');
    runCommand(getCommand("object.removeAllAutoLayout")!, { store } as never);
    expect((getLayer(store.getState().doc, frameId) as FrameNode).layoutMode).toBe('NONE');
  });
});

describe('the insertion line while reordering', () => {
  it('sits in the middle of the gap before the dragged child, across its line', () => {
    const { doc, ids } = frame({ x: 100, y: 50, itemSpacing: 10, paddingLeft: 8, paddingTop: 4 }, THREE);
    // Children at x 8, 68, 138 (widths 50, 60, 70, gap 10).
    expect(flowInsertionLine(doc, [ids[1] as NodeId])).toMatchObject({ from: { x: 163, y: 54 }, to: { x: 163, y: 94 } });
    // The first sits at the padding.
    expect(flowInsertionLine(doc, [ids[0] as NodeId])?.from.x).toBe(108);
    const plain = frame({ layoutMode: 'NONE' }, THREE);
    expect(flowInsertionLine(plain.doc, [plain.ids[0] as NodeId])).toBeNull();
  });
});

describe('CSS for the new settings', () => {
  it('writes truncation, line clamps, Evenly and spread lines', async () => {
    const { cssFor } = await import('./core');
    const doc = createDocument('T');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const one = addLayer(doc, 'TEXT', pageId, { characters: 'abc', maxLines: 1, textTruncation: 'ENDING' } as LayerPatch);
    const two = addLayer(one.doc, 'TEXT', pageId, { characters: 'abc', maxLines: 3 } as LayerPatch);
    const row = addLayer(two.doc, 'FRAME', pageId, { layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', primaryAxisAlignItems: 'SPACE_EVENLY', counterAxisAlignContent: 'SPACE_AROUND' });
    expect(cssFor(row.doc, one.id)).toContain('text-overflow: ellipsis');
    expect(cssFor(row.doc, two.id)).toContain('-webkit-line-clamp: 3');
    const css = cssFor(row.doc, row.id);
    expect(css).toContain('justify-content: space-evenly');
    expect(css).toContain('align-content: space-around');
  });
});

describe('A hugging frame inside an instance', () => {
  // A label in a component without a layout: a row of one text, 8 px of padding on each side.
  const labelled = (props: LayerPatch) => {
    let doc = createDocument('Labels');
    const pageId = getPages(doc)[0]!.id;
    const field = addLayer(doc, 'FRAME', pageId, { width: 300, height: 40 });
    const label = addLayer(field.doc, 'FRAME', field.id, { x: 100, y: 5, layoutMode: 'HORIZONTAL', layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', paddingLeft: 8, paddingRight: 8, ...props });
    const text = addLayer(label.doc, 'TEXT', label.id, { characters: 'Goal' } as LayerPatch);
    const made = createComponent(lay(text.doc), [field.id])!;
    const used = createInstance(made.doc, made.id, { parentId: pageId, at: { x: 0, y: 100 } })!;
    doc = lay(used.doc);
    const say = (from: Document, characters: string) => restoreLayout(from, patchNode(from, used.id, { overrides: { [text.id]: { characters } } } as LayerPatch), approximateMeasurer);
    const shown = (from: Document) => node(from, getChildIds(from, used.id)[0] as NodeId);
    return { doc, say, shown };
  };
  const sides = (layer: LayerNode) => ({ left: layer.x, right: layer.x + layer.width, centre: layer.x + layer.width / 2 });

  it.each([
    ['left', 'MIN', 0],
    ['right', 'MAX', 0],
    ['centre', 'CENTER', 0],
    // Upside down, as a label is made to grow to the left: the side it keeps is that of its box as it lies.
    ['left', 'MIN', 180],
    ['right', 'MAX', 180],
  ] as const)('keeps its %s where its constraint is %s and it is turned %d degrees', (side, horizontal, rotation) => {
    const { doc, say, shown } = labelled({ rotation, constraints: { horizontal, vertical: 'MIN' } });
    const before = shown(doc);
    const longer = say(doc, 'Goal description');
    expect(shown(longer).width).toBeGreaterThan(before.width + 20);
    expect(sides(shown(longer))[side]).toBeCloseTo(sides(before)[side], 1);
    // It stays there however often the document is laid out, and comes back when the text does.
    expect(shown(lay(longer))).toMatchObject({ x: shown(longer).x, width: shown(longer).width });
    expect(shown(say(longer, 'Goal'))).toMatchObject({ x: before.x, width: before.width });
  });
});
