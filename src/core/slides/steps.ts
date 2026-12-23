import { patchNodes } from '../document/mutate';
import { isLayer, type Document, type LayerNode, type LayerPatch, type NodeId, type StepEffect } from '../document/schema';
import { getChildIds, getDescendantIds } from '../scene/tree';
import { slideOf } from './slides';

/**
 * Parts of a slide that appear one by one in the slide show. A layer with a
 * `slideStep` is not there when the slide comes up; it appears at that step,
 * together with the others of the same number, and stays. The numbers only
 * say an order: 2, 5 and 9 are three steps. Everything that shows a slide
 * outside a show (the canvas, thumbnails, PDF) shows all of it.
 */

/** The layers of a slide that wait for their step, by step, first to last. */
export function slideSteps(doc: Document, slideId: NodeId): LayerNode[][] {
  const steps = new Map<number, LayerNode[]>();
  for (const id of getDescendantIds(doc, slideId)) {
    const layer = doc.nodes[id];
    if (!isLayer(layer) || layer.slideStep === undefined || layer.sourceId !== null) continue;
    const held = steps.get(layer.slideStep);
    if (held) held.push(layer);
    else steps.set(layer.slideStep, [layer]);
  }
  return [...steps].sort(([a], [b]) => a - b).map(([, layers]) => layers);
}

/** Writes an order of steps, numbered from 1; layers left out appear with the slide. */
function writeSteps(doc: Document, slideId: NodeId, steps: readonly (readonly NodeId[])[]): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const layer of slideSteps(doc, slideId).flat()) patches[layer.id] = { slideStep: undefined };
  steps.filter((ids) => ids.length > 0).forEach((ids, i) => {
    for (const id of ids) patches[id] = { slideStep: i + 1 };
  });
  for (const id of Object.keys(patches)) {
    const now = (doc.nodes[id] as LayerNode).slideStep;
    if (now === patches[id]?.slideStep) delete patches[id];
    else if (patches[id]?.slideStep === undefined) patches[id] = { slideStep: undefined, slideStepEffect: undefined };
  }
  return patchNodes(doc, patches);
}

const idsOfSteps = (doc: Document, slideId: NodeId): NodeId[][] => slideSteps(doc, slideId).map((layers) => layers.map((layer) => layer.id));

/** The layers among these that can appear on their own: in a slide, and not a part of an instance. */
export function steppable(doc: Document, ids: readonly NodeId[]): NodeId[] {
  return ids.filter((id) => {
    const layer = doc.nodes[id];
    const slide = slideOf(doc, id);
    return isLayer(layer) && layer.sourceId === null && slide !== null && slide.id !== id;
  });
}

/** Makes layers appear together as the last step of their slide. */
export function addStep(doc: Document, ids: readonly NodeId[], effect: StepEffect = 'FADE'): Document {
  const layers = steppable(doc, ids);
  const slide = slideOf(doc, layers[0]);
  if (!slide) return doc;
  const mine = layers.filter((id) => slideOf(doc, id)?.id === slide.id);
  const rest = idsOfSteps(doc, slide.id).map((step) => step.filter((id) => !mine.includes(id)));
  return setStepEffect(writeSteps(doc, slide.id, [...rest, mine]), mine, effect);
}

/** Makes every layer lying directly on a slide a step of its own, in the order people read: down the slide, then across. The title and what the deck puts on every slide are there from the start. */
export function stepThrough(doc: Document, slideId: NodeId, effect: StepEffect = 'FADE'): Document {
  const layers = getChildIds(doc, slideId)
    .map((id) => doc.nodes[id] as LayerNode)
    .filter((layer) => layer.visible && layer.slidePart !== 'Title' && !layer.slidePart?.startsWith('Decoration: ') && !(layer.type === 'TEXT' && layer.slideField));
  // Tops that differ by less than a line of text count as one row.
  const row = 40;
  const ids = [...layers].sort((a, b) => (Math.abs(a.y - b.y) < row ? a.x - b.x : a.y - b.y)).map((layer) => layer.id);
  return setStepEffect(writeSteps(doc, slideId, ids.map((id) => [id])), ids, effect);
}

/** Layers appear with the slide again. */
export function removeStep(doc: Document, ids: readonly NodeId[]): Document {
  const slide = slideOf(doc, ids[0]);
  return slide ? writeSteps(doc, slide.id, idsOfSteps(doc, slide.id).map((step) => step.filter((id) => !ids.includes(id)))) : doc;
}

/** Moves a step (0 is the first) to another place in the order. */
export function moveStep(doc: Document, slideId: NodeId, from: number, to: number): Document {
  const steps = idsOfSteps(doc, slideId);
  const [step] = steps.splice(from, 1);
  if (!step) return doc;
  steps.splice(Math.max(0, Math.min(to, steps.length)), 0, step);
  return writeSteps(doc, slideId, steps);
}

/** How layers appear at their step: at once, or fading in. */
export function setStepEffect(doc: Document, ids: readonly NodeId[], effect: StepEffect): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) {
    const layer = doc.nodes[id];
    if (isLayer(layer) && layer.slideStep !== undefined) patches[id] = { slideStepEffect: effect === 'FADE' ? undefined : effect };
  }
  return patchNodes(doc, patches);
}

/** The document with a slide as it is once `shown` of its steps have come: the layers still waiting are hidden, and nothing moves. */
export function slideAtStep(doc: Document, slideId: NodeId, shown: number): Document {
  const waiting = slideSteps(doc, slideId).slice(shown).flat();
  return waiting.length === 0 ? doc : patchNodes(doc, Object.fromEntries(waiting.map((layer) => [layer.id, { visible: false }])));
}

/** How long a layer that fades in takes, in milliseconds. */
export const STEP_FADE_MS = 350;

/** How far the slides of a show are: which layers still wait, and which are on their way in. */
export class StepProgress {
  private readonly steps = new Map<NodeId, LayerNode[][]>();
  private readonly shown = new Map<NodeId, number>();
  private fading: { slideId: NodeId; start: number } | null = null;
  private current: ReadonlyMap<NodeId, number> = new Map();
  private stale = true;

  constructor(private readonly doc: Document) {}

  private of(slideId: NodeId): LayerNode[][] {
    let steps = this.steps.get(slideId);
    if (!steps) this.steps.set(slideId, (steps = slideSteps(this.doc, slideId)));
    return steps;
  }

  /** How many steps a slide has. */
  total(slideId: NodeId): number {
    return this.of(slideId).length;
  }

  /** How many of them have come. */
  at(slideId: NodeId): number {
    return this.shown.get(slideId) ?? 0;
  }

  /** Shows the slide with this many of its steps. With `now` (ms) the last of them comes in as it was set to; without, it is just there. */
  set(slideId: NodeId, shown: number, now?: number): void {
    this.shown.set(slideId, Math.max(0, Math.min(shown, this.total(slideId))));
    this.fading = now === undefined ? null : { slideId, start: now };
    this.stale = true;
  }

  /** What is not fully there: 0 for a layer that waits, less than 1 for one fading in. The same map as before when nothing changed. */
  veil(now: number): ReadonlyMap<NodeId, number> {
    if (!this.stale && !this.fading) return this.current;
    const veil = new Map<NodeId, number>();
    for (const [slideId, shown] of this.shown) for (const layer of this.of(slideId).slice(shown).flat()) veil.set(layer.id, 0);
    if (this.fading) {
      const part = (now - this.fading.start) / STEP_FADE_MS;
      if (part >= 1) this.fading = null;
      else for (const layer of this.of(this.fading.slideId)[this.at(this.fading.slideId) - 1] ?? []) if (layer.slideStepEffect !== 'APPEAR') veil.set(layer.id, Math.max(0.001, part));
    }
    this.stale = false;
    this.current = veil;
    return veil;
  }
}
