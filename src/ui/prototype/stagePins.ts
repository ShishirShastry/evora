import { getAncestorIds, getChildIds, getPageIdOf, getWorldBounds, hitTestDeepest, isLayer, STAGE_ID, type Document, type NodeId, type Point, type Rect } from '../../core';
import type { Thread } from '../../collab/protocol';
import { areaOf, layerUnder } from '../collab/geometry';
import type { DraftPin } from '../collab/session';

/**
 * Comments on the stage of a prototype. The stage is made of the file's own
 * layers (core/prototype/stage.ts), so a comment on a layer is found on it
 * wherever scrolling, an overlay or a transition has put that layer, and one
 * made there is kept on the layer, in the same place as on the canvas.
 */

export interface StagePlace extends Point {
  /** The area it is about, on the stage. */
  area: Rect | null;
}

const holds = (box: Rect, point: Point): boolean => point.x >= box.x - 0.5 && point.y >= box.y - 0.5 && point.x <= box.x + box.width + 0.5 && point.y <= box.y + box.height + 0.5;

/** What two rectangles have in common, or null. */
function common(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

const between = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));

/**
 * Where a comment is on the stage; null when it is not to be seen: on another
 * screen, on a hidden layer, scrolled out of view or under an overlay. Of an
 * area partly out of view the part in view is given, with the pin on it.
 */
export function stagePlace(design: Document, stage: Document, screen: { width: number; height: number }, thread: Pick<Thread, 'pageId' | 'nodeId' | 'x' | 'y' | 'width' | 'height'>): StagePlace | null {
  const roots = getChildIds(stage, STAGE_ID).filter((id) => isLayer(design.nodes[id]));
  let from: Point | null = null;
  let within: NodeId[] = [];
  const { nodeId } = thread;
  if (nodeId && isLayer(design.nodes[nodeId]) && getPageIdOf(design, nodeId) === thread.pageId) {
    if (!isLayer(stage.nodes[nodeId])) return null;
    within = [nodeId, ...getAncestorIds(stage, nodeId)].filter((id) => isLayer(stage.nodes[id]));
    if (getPageIdOf(stage, nodeId) !== STAGE_ID || within.some((id) => !stage.nodes[id] || (stage.nodes[id] as { visible?: boolean }).visible === false)) return null;
    from = getWorldBounds(stage, nodeId);
  } else {
    // On the page itself, or on a layer that is gone: over whichever screen was under it on the canvas.
    const root = roots.find((id) => getPageIdOf(design, id) === thread.pageId && holds(getWorldBounds(design, id), thread));
    if (!root) return null;
    const there = getWorldBounds(design, root);
    const here = getWorldBounds(stage, root);
    from = { x: here.x - there.x, y: here.y - there.y };
    within = [root];
  }
  const at = { x: from.x + thread.x, y: from.y + thread.y };
  const size = areaOf(thread);

  // Cut to the screen, and to everything it is in that cuts off what sticks out.
  let clip: Rect | null = { x: 0, y: 0, ...screen };
  for (const id of within.slice(nodeId && within[0] === nodeId ? 1 : 0)) {
    const node = stage.nodes[id] as { clipsContent?: boolean };
    if (node.clipsContent && clip) clip = common(clip, getWorldBounds(stage, id));
  }
  if (!clip) return null;
  const area = size && common({ ...at, ...size }, clip);
  if (size ? !area : !holds(clip, at)) return null;
  const pin = area ? { x: between(at.x, clip.x, clip.x + clip.width), y: between(at.y, clip.y, clip.y + clip.height) } : at;
  const above = roots.slice(roots.indexOf(within.at(-1) as NodeId) + 1);
  if (above.some((id) => holds(getWorldBounds(stage, id), pin))) return null;
  return { ...pin, area };
}

/** The nearest layer of the file, from one on the stage outwards: a variant shown for the moment may have layers of its own. */
function inDesign(design: Document, stage: Document, id: NodeId | null): NodeId | null {
  if (id === null) return null;
  return [id, ...getAncestorIds(stage, id)].find((each) => isLayer(design.nodes[each]) && getPageIdOf(design, each) !== null) ?? null;
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** What a click, or an area drawn, on the stage pins a new comment to: the layer there, or the screen `screenId`. */
export function stagePin(design: Document, stage: Document, screenId: NodeId, where: Point | Rect): DraftPin | null {
  const rect = 'width' in where ? where : null;
  const hit = rect ? layerUnder(stage, STAGE_ID, rect) : hitTestDeepest(stage, STAGE_ID, where);
  const nodeId = inDesign(design, stage, hit) ?? (isLayer(design.nodes[screenId]) ? screenId : null);
  const pageId = nodeId && getPageIdOf(design, nodeId);
  if (!nodeId || !pageId) return null;
  const box = getWorldBounds(stage, nodeId);
  return { pageId, nodeId, x: round(where.x - box.x), y: round(where.y - box.y), ...(rect ? { width: Math.max(0.01, round(rect.width)), height: Math.max(0.01, round(rect.height)) } : {}) };
}
