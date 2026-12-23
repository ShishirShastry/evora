import { describe, expect, it } from 'vitest';
import {
  addSlide,
  addStep,
  approximateMeasurer,
  createDocument,
  deckForExport,
  duplicateNodes,
  getChildIds,
  getPages,
  hitTestDeepest,
  moveStep,
  Player,
  patchNodes,
  removeStep,
  repairDocument,
  setStepEffect,
  slideAtStep,
  slidesOf,
  slideSteps,
  STAGE_ID,
  STEP_FADE_MS,
  StepProgress,
  stepThrough,
  type Document,
  type LayerNode,
  type NodeId,
} from './core';

/** A slide with two columns, after a title slide. */
function setup(): { doc: Document; slideId: NodeId; title: NodeId; left: NodeId; right: NodeId } {
  let doc = createDocument('Deck', 'SLIDES');
  const pageId = getPages(doc)[0]?.id as NodeId;
  doc = addSlide(doc, pageId, { layout: 'TWO_COLUMNS' })?.doc as Document;
  const slideId = slidesOf(doc, pageId)[1]?.id as NodeId;
  const [title, left, right] = getChildIds(doc, slideId) as [NodeId, NodeId, NodeId];
  return { doc, slideId, title, left, right };
}
const steps = (doc: Document, slideId: NodeId): string[][] => slideSteps(doc, slideId).map((step) => step.map((layer) => layer.name));

describe('parts that appear one by one', () => {
  it('are chosen, ordered, joined and taken out', () => {
    const { doc, slideId, title, left, right } = setup();
    let next = addStep(addStep(doc, [right]), [left]);
    expect(steps(next, slideId)).toEqual([['Right column'], ['Left column']]);
    next = moveStep(next, slideId, 1, 0);
    expect(steps(next, slideId)).toEqual([['Left column'], ['Right column']]);
    // Again as the last step, with another layer.
    expect(steps(addStep(next, [title, left]), slideId)).toEqual([['Right column'], ['Title', 'Left column']]);
    next = removeStep(setStepEffect(next, [left], 'APPEAR'), [left]);
    expect(steps(next, slideId)).toEqual([['Right column']]);
    expect(next.nodes[left]).toMatchObject({ slideStep: undefined, slideStepEffect: undefined });
    expect((next.nodes[right] as LayerNode).slideStep).toBe(1);
    // The slide itself is no part of it.
    expect(addStep(doc, [slideId])).toBe(doc);
  });

  it('can be every layer in reading order, and are copied with the slide', () => {
    const { doc, slideId } = setup();
    const next = stepThrough(doc, slideId);
    expect(steps(next, slideId)).toEqual([['Left column'], ['Right column']]);
    const copy = duplicateNodes(next, [slideId]);
    expect(steps(copy.doc, copy.ids[0] as NodeId)).toEqual([['Left column'], ['Right column']]);
  });

  it('are all there in an export, and read back only as whole numbers', () => {
    const { doc, slideId, left } = setup();
    const next = stepThrough(doc, slideId);
    const pageId = getPages(doc)[0]?.id as NodeId;
    expect(deckForExport(next, pageId).nodes[left]).toMatchObject({ visible: true, opacity: 1 });
    expect(slideAtStep(next, slideId, 0).nodes[left]).toMatchObject({ visible: false });
    expect(slideAtStep(next, slideId, 2)).toBe(next);
    const raw = JSON.parse(JSON.stringify(next)) as { nodes: Record<string, Record<string, unknown>> };
    expect(repairDocument(raw).doc.nodes[left]).toMatchObject({ slideStep: 1 });
    (raw.nodes[left] as Record<string, unknown>).slideStep = -3.5;
    expect(repairDocument(raw).doc.nodes[left]).not.toHaveProperty('slideStep');
  });
});

describe('the slide show', () => {
  it('shows a part from its step on, fading in, and does not let it be clicked before', () => {
    const { doc: plain, slideId, left, right } = setup();
    const link = { id: 'r', trigger: { type: 'ON_CLICK', delay: 0, key: '' }, actions: [] } as unknown as LayerNode['reactions'][number];
    const doc = setStepEffect(stepThrough(patchNodes(plain, { [left]: { reactions: [link] } }), slideId), [right], 'APPEAR');
    const player = new Player({ doc, startId: slideId, measurer: approximateMeasurer });
    const progress = new StepProgress(doc);
    progress.set(slideId, 0);
    const layer = (id: NodeId): LayerNode => player.stage().nodes[id] as LayerNode;
    const at = (now: number): void => {
      player.advance(now);
      player.setVeil(progress.veil(now));
    };
    at(0);
    expect([layer(left).visible, layer(right).visible]).toEqual([false, false]);
    expect(player.hotspots()).toEqual([]);
    const spot = { x: layer(left).x + 5, y: layer(left).y + 5 };
    expect(hitTestDeepest(player.stage(), STAGE_ID, spot)).toBe(slideId);
    progress.set(slideId, 1, 1000);
    at(1000 + STEP_FADE_MS / 2);
    expect(layer(left)).toMatchObject({ visible: true, opacity: 0.5 });
    at(1000 + STEP_FADE_MS);
    expect(layer(left)).toMatchObject({ visible: true, opacity: 1 });
    expect(layer(right).visible).toBe(false);
    expect(player.hotspots()).toHaveLength(1);
    // Set to appear at once.
    progress.set(slideId, 2, 2000);
    at(2001);
    expect(layer(right)).toMatchObject({ visible: true, opacity: 1 });
    // Nothing changes: nothing is painted again.
    expect(progress.veil(5000)).toBe(progress.veil(6000));
    progress.set(slideId, 1);
    at(3000);
    expect([layer(left).visible, layer(right).visible]).toEqual([true, false]);
  });
});
