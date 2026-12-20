import { describe, expect, it } from 'vitest';
import {
  addLayer,
  addPresetFrame,
  approximateMeasurer,
  aspectLockPatches,
  createDocument,
  CURRENT_SCHEMA_VERSION,
  FRAME_PRESET_GROUPS,
  FRAME_PRESETS,
  framePreset,
  getLayer,
  getPages,
  isAspectLocked,
  lockedHeightFor,
  lockedWidthFor,
  lockedSize,
  parseFile,
  patchNode,
  patchNodes,
  presetForSize,
  resizeToPreset,
  restoreLayout,
  serializeFile,
  swapOrientation,
  toFile,
  type Document,
  type FrameNode,
  type LayerNode,
  type LayerPatch,
  type NodeId,
} from './core';
import { InteractionController, type PointerInput } from './engine/input/controller';
import {
  dragSpacing,
  setSpacing,
  spacingHandleAt,
  spacingPatch,
  spacingTarget,
  spacingZoneAt,
  spacingZones,
  spacingLabel,
  spacingToScreen,
  type SpacingEditRequest,
} from './engine/input/spacingHandles';
import { drawSpacingHandles } from './engine/render/spacingOverlay';
import { createEditorStore, type EditorStore } from './state/editorStore';

const EMPTY = createDocument('Empty');
const lay = (doc: Document): Document => restoreLayout(EMPTY, doc, approximateMeasurer);

function page(): { doc: Document; pageId: NodeId } {
  const doc = createDocument('Handles');
  return { doc, pageId: (getPages(doc)[0] as { id: NodeId }).id };
}

/** A 400 × 200 row at (100, 100) with padding 10/20/30/40 (L/R/T/B), gap 8 and three boxes. */
function row(props: LayerPatch = {}): { doc: Document; pageId: NodeId; frameId: NodeId; kids: NodeId[] } {
  const { doc, pageId } = page();
  const made = addLayer(doc, 'FRAME', pageId, {
    x: 100,
    y: 100,
    width: 400,
    height: 200,
    layoutMode: 'HORIZONTAL',
    paddingLeft: 10,
    paddingRight: 20,
    paddingTop: 30,
    paddingBottom: 40,
    itemSpacing: 8,
    ...props,
  });
  let next = made.doc;
  const kids: NodeId[] = [];
  for (const width of [50, 60, 70]) {
    const child = addLayer(next, 'RECTANGLE', made.id, { width, height: 40 });
    next = child.doc;
    kids.push(child.id);
  }
  return { doc: lay(next), pageId, frameId: made.id, kids };
}

const frameOf = (doc: Document, id: NodeId): FrameNode => getLayer(doc, id) as FrameNode;
const VIEW = { x: 0, y: 0, zoom: 1 };

describe('padding and gap zones', () => {
  it('lists the four padding areas and a gap between each pair of children', () => {
    const { doc, frameId } = row();
    const zones = spacingZones(doc, frameOf(doc, frameId));
    expect(zones.map((z) => z.key)).toEqual(['top', 'right', 'bottom', 'left', 'gap0', 'gap1']);
    expect(zones.find((z) => z.key === 'top')?.rect).toEqual({ x: 0, y: 0, width: 400, height: 30 });
    expect(zones.find((z) => z.key === 'left')?.rect).toEqual({ x: 0, y: 0, width: 10, height: 200 });
    // The first gap: from the right of the 50-wide box at x 10 to the next box.
    expect(zones.find((z) => z.key === 'gap0')?.rect).toEqual({ x: 60, y: 30, width: 8, height: 130 });
    expect(zones.find((z) => z.key === 'gap1')?.value).toBe(8);
  });

  it('runs the gaps down a column', () => {
    const { doc, frameId } = row({ layoutMode: 'VERTICAL', height: 300 });
    const gap = spacingZones(doc, frameOf(doc, frameId)).find((z) => z.key === 'gap0');
    expect(gap?.horizontal).toBe(true);
    expect(gap?.rect.height).toBe(8);
  });

  it('shows Auto gaps (space between) at their measured size, labelled Auto', () => {
    const { doc, frameId } = row({ primaryAxisAlignItems: 'SPACE_BETWEEN' });
    const gaps = spacingZones(doc, frameOf(doc, frameId)).filter((z) => z.zone.kind === 'gap');
    // 370 inside the padding, less 180 of boxes: two gaps of 95.
    expect(gaps.map((z) => z.value)).toEqual([95, 95]);
    expect(gaps.map((z) => spacingLabel(z))).toEqual(['Auto', 'Auto']);
    expect(gaps[0]?.zone).toEqual({ kind: 'gap', index: 0, auto: true, measured: 95 });
  });

  it('dragging an Auto gap makes it a fixed gap and packs the items', () => {
    const { doc, frameId } = row({ primaryAxisAlignItems: 'SPACE_BETWEEN' });
    const gap = spacingZones(doc, frameOf(doc, frameId)).find((z) => z.key === 'gap0')!;
    expect(dragSpacing(doc, frameId, gap.zone, { x: 200, y: 195 }, { x: 190, y: 195 }, {})).toEqual({ itemSpacing: 85, primaryAxisAlignItems: 'MIN' });
    expect(setSpacing(doc, frameId, gap.zone, 12).nodes[frameId]).toMatchObject({ itemSpacing: 12, primaryAxisAlignItems: 'MIN' });
  });

  it('a row that wraps has gaps within each line and a gap between the lines', () => {
    // 160 wide inside the padding: 50 and 60 fit on the first line, 70 goes to the second.
    const { doc, frameId } = row({ layoutWrap: 'WRAP', width: 150, height: 300, counterAxisSpacing: 12 });
    const zones = spacingZones(doc, frameOf(doc, frameId));
    const gaps = zones.filter((z) => z.zone.kind === 'gap');
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.rect).toEqual({ x: 60, y: 30, width: 8, height: 40 });
    const line = zones.find((z) => z.zone.kind === 'lineGap')!;
    expect(line.key).toBe('line0');
    expect(line.rect).toEqual({ x: 10, y: 70, width: 120, height: 12 });
    expect(line.horizontal).toBe(true);
    expect(line.value).toBe(12);
    // Dragging the line bar down widens the gap between the lines.
    expect(dragSpacing(doc, frameId, line.zone, { x: 170, y: 176 }, { x: 170, y: 186 }, {})).toEqual({ counterAxisSpacing: 22 });
    // Auto line spacing becomes fixed when dragged.
    const spread = row({ layoutWrap: 'WRAP', width: 150, height: 300, counterAxisAlignContent: 'SPACE_BETWEEN' });
    const auto = spacingZones(spread.doc, frameOf(spread.doc, spread.frameId)).find((z) => z.zone.kind === 'lineGap')!;
    expect(spacingLabel(auto)).toBe('Auto');
    expect(dragSpacing(spread.doc, spread.frameId, auto.zone, { x: 0, y: 0 }, { x: 0, y: -10 }, {})).toEqual({ counterAxisSpacing: Math.round(auto.value - 10), counterAxisAlignContent: 'AUTO' });
  });

  it('shows handles on a rotated frame, in its own space', () => {
    const { doc, frameId } = row();
    const turned = lay(patchNode(doc, frameId, { rotation: 90 }));
    const target = spacingTarget(turned, [frameId], VIEW);
    expect(target?.id).toBe(frameId);
    // The top bar, at (200, 15) in the frame, is on the page wherever the turned frame puts it.
    const top = target!.zones.find((z) => z.key === 'top')!;
    const at = spacingToScreen(turned, frameId, VIEW, top.handle);
    expect(spacingHandleAt(turned, [frameId], VIEW, at)?.zone.key).toBe('top');
    // Dragging inwards (along the frame's own y, which is now across the page) still grows the top padding.
    const inward = spacingToScreen(turned, frameId, VIEW, { x: top.handle.x, y: top.handle.y + 10 });
    expect(dragSpacing(turned, frameId, top.zone, at, inward, {})).toEqual({ paddingTop: 40 });
  });

  it('keeps a bar for a padding of 0 a little way in from the edge', () => {
    const { doc, frameId } = row({ paddingTop: 0 });
    expect(spacingZones(doc, frameOf(doc, frameId), 2).find((z) => z.key === 'top')?.handle.y).toBe(4);
  });

  it('shows handles only for one selected, unlocked Auto Layout frame big enough on screen', () => {
    const { doc, frameId, kids } = row();
    expect(spacingTarget(doc, [frameId], VIEW)?.id).toBe(frameId);
    expect(spacingTarget(doc, [frameId, kids[0] as NodeId], VIEW)).toBeNull();
    expect(spacingTarget(doc, [kids[0] as NodeId], VIEW)).toBeNull();
    expect(spacingTarget(patchNode(doc, frameId, { locked: true }), [frameId], VIEW)).toBeNull();
    expect(spacingTarget(doc, [frameId], { x: 0, y: 0, zoom: 0.1 })).toBeNull();
    expect(spacingTarget(patchNode(doc, frameId, { layoutMode: 'NONE' }), [frameId], VIEW)).toBeNull();
  });

  it('finds the bar and the area under the pointer', () => {
    const { doc, frameId } = row();
    // The top bar sits in the middle of the top padding: (100 + 200, 100 + 15).
    expect(spacingHandleAt(doc, [frameId], VIEW, { x: 300, y: 115 })?.zone.key).toBe('top');
    expect(spacingHandleAt(doc, [frameId], VIEW, { x: 150, y: 115 })).toBeNull();
    expect(spacingZoneAt(doc, [frameId], VIEW, { x: 150, y: 115 })?.zone.key).toBe('top');
    // The first gap, between x 160 and 168 on the page.
    expect(spacingHandleAt(doc, [frameId], VIEW, { x: 164, y: 195 })?.zone.key).toBe('gap0');
  });
});

describe('changing padding and gap', () => {
  it('drags a padding inward, never below 0', () => {
    const { doc, frameId } = row();
    const top = { kind: 'padding', side: 'top' } as const;
    expect(dragSpacing(doc, frameId, top, { x: 300, y: 115 }, { x: 300, y: 127 }, {})).toEqual({ paddingTop: 42 });
    expect(dragSpacing(doc, frameId, top, { x: 300, y: 115 }, { x: 300, y: 20 }, {})).toEqual({ paddingTop: 0 });
    const right = { kind: 'padding', side: 'right' } as const;
    expect(dragSpacing(doc, frameId, right, { x: 490, y: 200 }, { x: 480, y: 200 }, {})).toEqual({ paddingRight: 30 });
  });

  it('Shift sets every side; Alt the side and the one opposite', () => {
    const { doc, frameId } = row();
    const left = { kind: 'padding', side: 'left' } as const;
    expect(dragSpacing(doc, frameId, left, { x: 105, y: 200 }, { x: 110, y: 200 }, { all: true })).toEqual({ paddingTop: 15, paddingRight: 15, paddingBottom: 15, paddingLeft: 15 });
    expect(dragSpacing(doc, frameId, left, { x: 105, y: 200 }, { x: 110, y: 200 }, { opposite: true })).toEqual({ paddingLeft: 15, paddingRight: 15 });
  });

  it('drags the gap along the layout, stopping at 0', () => {
    const { doc, frameId } = row();
    const gap = { kind: 'gap', index: 0 } as const;
    expect(dragSpacing(doc, frameId, gap, { x: 164, y: 195 }, { x: 176, y: 195 }, {})).toEqual({ itemSpacing: 20 });
    expect(dragSpacing(doc, frameId, gap, { x: 164, y: 195 }, { x: 100, y: 195 }, {})).toEqual({ itemSpacing: 0 });
  });

  it('types a value in, which may make a gap negative', () => {
    const { doc, frameId } = row();
    const typed = setSpacing(doc, frameId, { kind: 'gap', index: 1 }, -4);
    expect(frameOf(typed, frameId).itemSpacing).toBe(-4);
    const padded = setSpacing(doc, frameId, { kind: 'padding', side: 'bottom' }, 12, { opposite: true });
    expect([frameOf(padded, frameId).paddingTop, frameOf(padded, frameId).paddingBottom]).toEqual([12, 12]);
    expect(spacingPatch(frameOf(doc, frameId), { kind: 'padding', side: 'top' }, -3)).toEqual({ paddingTop: 0 });
  });
});

describe('padding and gap handles in the editor', () => {
  const ptr = (x: number, y: number, mods: Partial<PointerInput> = {}): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1, ...mods });

  function editor(): { store: EditorStore; controller: InteractionController; frameId: NodeId; kids: NodeId[]; requests: SpacingEditRequest[] } {
    const built = row();
    const store = createEditorStore(built.doc);
    store.getState().setCanvasSize({ width: 800, height: 600 });
    store.getState().setSelection([built.frameId]);
    const requests: SpacingEditRequest[] = [];
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined, editSpacing: (r) => requests.push(r) });
    return { store, controller, frameId: built.frameId, kids: built.kids, requests };
  }

  it('shows the handles while the pointer is over the selected frame, and shades the area under it', () => {
    const { controller, frameId } = editor();
    controller.pointerMove(ptr(150, 115));
    expect(controller.spacing).toEqual({ id: frameId, hot: 'top', active: false });
    controller.pointerMove(ptr(700, 500));
    expect(controller.spacing).toBeNull();
  });

  it('drags a padding bar as one undo step, and the children move with it', () => {
    const { store, controller, frameId, kids } = editor();
    controller.pointerMove(ptr(300, 115));
    controller.pointerDown(ptr(300, 115));
    controller.pointerMove(ptr(300, 120));
    controller.pointerMove(ptr(300, 125));
    controller.pointerUp(ptr(300, 125));
    const doc = store.getState().doc;
    expect(frameOf(doc, frameId).paddingTop).toBe(40);
    expect((getLayer(doc, kids[0] as NodeId) as LayerNode).y).toBe(40);
    expect(store.getState().undoStack.at(-1)?.label).toBe('Change padding');
    store.getState().undo();
    expect(frameOf(store.getState().doc, frameId).paddingTop).toBe(30);
  });

  it('drags a gap bar with Shift held without touching the padding', () => {
    const { store, controller, frameId } = editor();
    controller.pointerDown(ptr(164, 195));
    controller.pointerMove(ptr(170, 195, { shiftKey: true }));
    controller.pointerUp(ptr(170, 195, { shiftKey: true }));
    expect(frameOf(store.getState().doc, frameId)).toMatchObject({ itemSpacing: 14, paddingTop: 30 });
    expect(store.getState().undoStack.at(-1)?.label).toBe('Change gap');
  });

  it('double-clicking a bar asks for a field to type the value in', () => {
    const { controller, frameId, requests, store } = editor();
    controller.pointerDown(ptr(300, 115));
    controller.pointerUp(ptr(300, 115));
    controller.pointerDown(ptr(300, 115, { detail: 2 }));
    controller.pointerUp(ptr(300, 115, { detail: 2 }));
    expect(requests).toEqual([{ id: frameId, zone: { kind: 'padding', side: 'top' }, value: 30, screen: { x: 300, y: 115 } }]);
    // Nothing changed, so nothing was added to undo.
    expect(store.getState().undoStack).toHaveLength(0);
    expect(store.getState().selection).toEqual([frameId]);
  });

  it('draws the bars, the shaded area and its value', () => {
    const { store, frameId } = editor();
    const calls: string[] = [];
    const ctx = new Proxy(
      {},
      {
        get: (_t, key) => (key === 'measureText' ? () => ({ width: 10 }) : (...args: unknown[]) => calls.push(`${String(key)}:${args.join(',')}`)),
        set: () => true,
      },
    ) as unknown as CanvasRenderingContext2D;
    const s = store.getState();
    drawSpacingHandles(ctx, s.doc, s.selection, s.viewport, { id: frameId, hot: 'top', active: false });
    // The shaded area is drawn as the frame's own rectangle, so it would turn with the frame.
    expect(calls.filter((c) => c.startsWith('moveTo') || c.startsWith('lineTo')).slice(0, 4)).toEqual(['moveTo:100,100', 'lineTo:500,100', 'lineTo:500,130', 'lineTo:100,130']);
    expect(calls).toContain('fill:');
    expect(calls.filter((c) => c.startsWith('fillText'))).toEqual(['fillText:30,314,115']);
    // Two strokes per bar (a white edge, then pink): six bars.
    expect(calls.filter((c) => c === 'stroke:')).toHaveLength(12);
  });
});

describe('aspect-ratio lock', () => {
  it('keeps the ratio when one side is given', () => {
    const { doc, pageId } = page();
    const made = addLayer(doc, 'RECTANGLE', pageId, { width: 200, height: 100, constrainProportions: true });
    const node = getLayer(made.doc, made.id) as LayerNode;
    expect(isAspectLocked(node)).toBe(true);
    expect(lockedSize(node, { width: 300 })).toEqual({ width: 300, height: 150 });
    expect(lockedSize(node, { height: 50 })).toEqual({ width: 100, height: 50 });
    expect(lockedSize(node, { width: 10, height: 10 })).toEqual({ width: 10, height: 10 });
    expect(lockedSize({ ...node, constrainProportions: undefined }, { width: 300 })).toEqual({ width: 300 });
  });

  it('turns on and off for several layers at once', () => {
    const { doc, pageId } = page();
    const a = addLayer(doc, 'RECTANGLE', pageId, { width: 20, height: 10 });
    const b = addLayer(a.doc, 'ELLIPSE', pageId, { width: 20, height: 10, constrainProportions: true });
    const on = patchNodes(b.doc, aspectLockPatches(b.doc, [a.id, b.id]));
    expect([getLayer(on, a.id)?.constrainProportions, getLayer(on, b.id)?.constrainProportions]).toEqual([true, true]);
    const off = patchNodes(on, aspectLockPatches(on, [a.id, b.id]));
    expect(getLayer(off, a.id)?.constrainProportions).toBeUndefined();
  });

  it('is saved, read back, and left out of files that do not use it, at the same schema version', () => {
    const { doc, pageId } = page();
    const made = addLayer(doc, 'RECTANGLE', pageId, { width: 20, height: 10, constrainProportions: true });
    const plain = addLayer(made.doc, 'RECTANGLE', pageId, { width: 20, height: 10 });
    const text = serializeFile(toFile(plain.doc, { name: 'x' } as never));
    const back = parseFile(JSON.parse(text)).file.document;
    expect(getLayer(back, made.id)?.constrainProportions).toBe(true);
    expect(getLayer(back, plain.id)).not.toHaveProperty('constrainProportions');
    expect(JSON.parse(text).schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    // A damaged value is dropped.
    const raw = JSON.parse(text);
    raw.document.nodes[plain.id].constrainProportions = 'yes';
    expect(getLayer(parseFile(raw).file.document, plain.id)).not.toHaveProperty('constrainProportions');
  });

  it('makes a layer that fills an Auto Layout width keep its proportions', () => {
    const { doc, frameId, kids } = row();
    const id = kids[1] as NodeId;
    const locked = patchNode(doc, id, { layoutSizingHorizontal: 'FILL', constrainProportions: true, width: 60, height: 30 });
    const laid = lay(locked);
    const child = getLayer(laid, id) as LayerNode;
    // The row is 400 wide: 370 inside the padding, less 50, 70 and two gaps of 8 leaves 234 for the filling box.
    expect(child.width).toBe(234);
    expect(child.height).toBe(117);
    expect(frameOf(laid, frameId).width).toBe(400);
    expect(lockedHeightFor({ ...child, layoutSizingVertical: 'FILL' } as LayerNode, 500)).toBeNull();
  });

  it('makes a layer that fills an Auto Layout height keep its proportions: the width follows', () => {
    const { doc, frameId, kids } = row();
    const id = kids[1] as NodeId;
    const locked = patchNode(doc, id, { layoutSizingVertical: 'FILL', constrainProportions: true, width: 60, height: 30 });
    const laid = lay(locked);
    const child = getLayer(laid, id) as LayerNode;
    // The row is 200 tall: 130 between the top padding of 30 and the bottom of 40. The 2:1 box becomes 260 wide.
    expect(child.height).toBe(130);
    expect(child.width).toBe(260);
    // The next box moves along to make room for it: 10 + 50 + 8 + 260 + 8.
    expect((getLayer(laid, kids[2] as NodeId) as LayerNode).x).toBe(336);
    expect(frameOf(laid, frameId).height).toBe(200);
    // Laying it out again changes nothing.
    expect(getLayer(lay(laid), id)).toEqual(child);
    // Unlocked, or with a width that is not fixed, the width stays.
    expect(lockedWidthFor({ ...child, constrainProportions: undefined } as LayerNode, 300)).toBeNull();
    expect(lockedWidthFor({ ...child, layoutSizingHorizontal: 'FILL' } as LayerNode, 300)).toBeNull();
    expect(lockedWidthFor(child, 65)).toBe(130);
  });

  it('resize handles keep the ratio of a locked layer without Shift', () => {
    const { doc, pageId } = page();
    const made = addLayer(doc, 'RECTANGLE', pageId, { x: 100, y: 100, width: 200, height: 100, constrainProportions: true });
    const store = createEditorStore(made.doc);
    store.getState().setCanvasSize({ width: 800, height: 600 });
    store.getState().setSelection([made.id]);
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    const p = (x: number, y: number): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1 });
    // The right edge's middle, dragged 100 to the right.
    controller.pointerDown(p(300, 150));
    controller.pointerMove(p(350, 150));
    controller.pointerMove(p(400, 150));
    controller.pointerUp(p(400, 150));
    const node = getLayer(store.getState().doc, made.id) as LayerNode;
    expect([node.width, node.height]).toEqual([300, 150]);
  });
});

describe('frame presets', () => {
  it('has Figma’s groups, each with sizes', () => {
    expect(FRAME_PRESET_GROUPS.map((g) => g.name)).toEqual(['Phone', 'Tablet', 'Desktop', 'Presentation', 'Watch', 'Paper', 'Social media']);
    expect(framePreset('iPhone 16')).toEqual({ name: 'iPhone 16', width: 393, height: 852 });
    expect(framePreset('Slide 16:9')).toMatchObject({ width: 1920, height: 1080 });
    expect(framePreset('A4')).toMatchObject({ width: 595, height: 842 });
    expect(new Set(FRAME_PRESETS.map((p) => p.name)).size).toBe(FRAME_PRESETS.length);
    for (const preset of FRAME_PRESETS) expect(preset.width > 0 && preset.height > 0).toBe(true);
  });

  it('recognises a size in either orientation', () => {
    expect(presetForSize(393, 852)?.preset.name).toBe('iPhone 16');
    expect(presetForSize(852, 393)).toMatchObject({ landscape: true });
    expect(presetForSize(123, 456)).toBeNull();
  });

  it('adds a frame centred in the view, or beside the selected top-level layer', () => {
    const { doc, pageId } = page();
    const preset = framePreset('iPhone SE')!;
    const centred = addPresetFrame(doc, pageId, preset, { center: { x: 500, y: 400 } });
    expect(getLayer(centred.doc, centred.id)).toMatchObject({ type: 'FRAME', name: 'iPhone SE', x: 340, y: 116, width: 320, height: 568 });
    const beside = addPresetFrame(centred.doc, pageId, preset, { beside: centred.id });
    expect(getLayer(beside.doc, beside.id)).toMatchObject({ x: 340 + 320 + 100, y: 116 });
    // A third goes past the second rather than on top of it.
    const third = addPresetFrame(beside.doc, pageId, preset, { beside: centred.id });
    expect(getLayer(third.doc, third.id)).toMatchObject({ x: 760 + 320 + 100 });
  });

  it('resizes frames to a preset keeping their orientation, and swaps orientation', () => {
    const { doc, pageId } = page();
    const tall = addLayer(doc, 'FRAME', pageId, { x: 5, y: 6, width: 100, height: 200, layoutSizingHorizontal: 'FIXED' });
    const wide = addLayer(tall.doc, 'FRAME', pageId, { width: 300, height: 100 });
    const rect = addLayer(wide.doc, 'RECTANGLE', pageId, { width: 300, height: 100 });
    const resized = resizeToPreset(rect.doc, [tall.id, wide.id, rect.id], framePreset('iPhone 16')!);
    expect(getLayer(resized, tall.id)).toMatchObject({ x: 5, y: 6, width: 393, height: 852 });
    expect(getLayer(resized, wide.id)).toMatchObject({ width: 852, height: 393 });
    expect(getLayer(resized, rect.id)).toMatchObject({ width: 300, height: 100 });
    const turned = swapOrientation(resized, [tall.id]);
    expect(getLayer(turned, tall.id)).toMatchObject({ x: 5, y: 6, width: 852, height: 393 });
  });
});
