/**
 * What a design says to someone who cannot see it: names for pictures, which
 * texts are headings, and the order in which a screen is read. Used by
 * websites (site/html.ts) and by the players' view for screen readers.
 */
import { TYPE_LABELS } from '../document/factory';
import { isLayer, type Document, type LayerNode, type NodeId, type Reaction, type TriggerType } from '../document/schema';
import type { Rect } from '../math/geometry';
import { isInstance } from '../components/instances';
import { getChildIds, getWorldBounds } from './tree';

const AUTOMATIC = new RegExp(`^(${Object.values(TYPE_LABELS).join('|')}|Image|Union|Subtract|Intersect|Exclude)( \\d+)?$`, 'i');

/** What to call a picture for those who cannot see it: the layer's name, when someone gave it one. */
export function altText(node: LayerNode): string {
  const name = node.name.trim();
  if (node.type === 'TEXT') return node.characters.trim();
  return AUTOMATIC.test(name) || /\.(png|jpe?g|webp|gif|svg|mp4|webm|mov)$/i.test(name) ? '' : name;
}

/** The interactions of a layer: its own and, for an instance, those of the component it shows. */
export function reactionsOfLayer(doc: Document, node: LayerNode): readonly Reaction[] {
  const component = isInstance(node) && node.componentId ? doc.nodes[node.componentId] : undefined;
  return isLayer(component) ? [...node.reactions, ...component.reactions] : node.reactions;
}

export type HeadingLevel = 1 | 2 | 3;
/** A longer text is no heading, however large. */
const HEADING_MAX = 140;

/**
 * Which texts of a screen are its headings. Designs do not say, so it goes by
 * size: short texts clearly larger than most of the writing. The first of the
 * largest is the heading of the screen. Text of a button, and of anything
 * else that does something, is not one.
 */
export function headingLevels(doc: Document, rootId: NodeId): Map<NodeId, HeadingLevel> {
  const texts: { id: NodeId; size: number; length: number }[] = [];
  const visit = (id: NodeId): void => {
    const node = doc.nodes[id];
    if (!isLayer(node) || !node.visible) return;
    if (id !== rootId && reactionsOfLayer(doc, node).length > 0) return;
    if (node.type === 'TEXT' && node.characters.trim() !== '') texts.push({ id, size: node.fontSize, length: node.characters.trim().length });
    for (const child of inReadingOrder(doc, id)) visit(child);
  };
  visit(rootId);
  const written = new Map<number, number>();
  for (const { size, length } of texts) written.set(size, (written.get(size) ?? 0) + length);
  // Few words and large ones: a page of headings alone is measured against ordinary writing.
  const common = [...written].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 16;
  const body = Math.min(common, 20);
  const headings = texts.filter((text) => text.length <= HEADING_MAX && text.size >= 18 && text.size >= body * 1.25);
  const sizes = [...new Set(headings.map((text) => text.size))].sort((a, b) => b - a);
  const out = new Map<NodeId, HeadingLevel>();
  for (const { id, size } of headings) {
    const rank = sizes.indexOf(size);
    out.set(id, rank === 0 ? ([...out.values()].includes(1) ? 2 : 1) : rank === 1 ? 2 : 3);
  }
  return out;
}

/** The layers in a layer as they are read: as they are laid out in Auto Layout, else from top to bottom and left to right. */
export function inReadingOrder(doc: Document, parentId: NodeId): readonly NodeId[] {
  const ids = getChildIds(doc, parentId);
  const parent = doc.nodes[parentId];
  if (ids.length < 2 || (isLayer(parent) && parent.type === 'FRAME' && parent.layoutMode !== 'NONE')) return ids;
  const boxes = ids.map((id) => ({ id, box: getWorldBounds(doc, id) })).sort((a, b) => a.box.y - b.box.y);
  // Layers beside each other, more than half of the lower one's height or the row's shared, are a row.
  const rows: { bottom: number; top: number; items: typeof boxes }[] = [];
  for (const entry of boxes) {
    const row = rows[rows.length - 1];
    const shared = row ? Math.min(row.bottom, entry.box.y + entry.box.height) - entry.box.y : 0;
    if (row && shared > Math.min(entry.box.height, row.bottom - row.top) / 2) row.items.push(entry);
    else rows.push({ top: entry.box.y, bottom: entry.box.y + entry.box.height, items: [entry] });
  }
  return rows.flatMap((row) => row.items.sort((a, b) => a.box.x - b.box.x).map((entry) => entry.id));
}

export interface ReadItem {
  id: NodeId;
  kind: 'TEXT' | 'HEADING' | 'IMAGE' | 'BUTTON' | 'LINK';
  text: string;
  level?: HeadingLevel;
  /** Where it is on the stage. */
  box: Rect;
}

const PRESSED: readonly TriggerType[] = ['ON_CLICK', 'MOUSE_UP', 'MOUSE_DOWN'];

/** Whether an interaction is one that a press of a key can do: not a look that only lasts while the pointer is down. */
export function keyCanPress(reaction: Reaction): boolean {
  if (reaction.actions.length === 0) return false;
  return PRESSED.includes(reaction.trigger.type) || (reaction.trigger.type === 'ON_PRESS' && !reaction.actions.some((action) => action.type === 'CHANGE_TO'));
}

export interface ReadOptions {
  reactions(id: NodeId): readonly Reaction[];
  /** Layers that have not come yet (a slide's steps). */
  hidden(id: NodeId): boolean;
}

/** What is read on a stage under one of its roots, in order: texts, named pictures, and what can be pressed, by its text or name. */
export function readScreen(stage: Document, rootId: NodeId, options: ReadOptions): ReadItem[] {
  const out: ReadItem[] = [];
  const headings = headingLevels(stage, rootId);
  const shown = (id: NodeId): LayerNode | null => {
    const node = stage.nodes[id];
    return isLayer(node) && node.visible && node.opacity > 0 && !options.hidden(id) ? node : null;
  };
  const words = (id: NodeId): string => {
    const node = shown(id);
    if (!node) return '';
    if (node.type === 'TEXT') return node.characters.trim();
    const inside = inReadingOrder(stage, id).map(words).filter(Boolean).join(' ');
    return inside || ('fills' in node && node.fills.some((paint) => paint.type === 'IMAGE') ? altText(node) : '');
  };
  const visit = (id: NodeId, pressed: boolean): void => {
    const node = shown(id);
    if (!node) return;
    const presses = options.reactions(id).filter(keyCanPress);
    const box = getWorldBounds(stage, id);
    let inside = pressed;
    if (presses.length > 0) {
      const link = presses.some((reaction) => reaction.actions.some((action) => action.type === 'OPEN_LINK'));
      out.push({ id, kind: link ? 'LINK' : 'BUTTON', text: (id === rootId ? '' : words(id)) || node.name.trim(), box });
      // A whole screen that can be pressed is read as well; a button's words are its name.
      inside = pressed || id !== rootId;
    } else if (!pressed && node.type === 'TEXT') {
      const level = headings.get(id);
      if (node.characters.trim() !== '') out.push({ id, kind: level ? 'HEADING' : 'TEXT', text: node.characters.trim(), ...(level ? { level } : {}), box });
    } else if (!pressed && 'fills' in node && altText(node) !== '' && node.fills.some((paint) => paint.visible !== false && (paint.type === 'IMAGE' || (paint.type as string) === 'VIDEO'))) {
      out.push({ id, kind: 'IMAGE', text: altText(node), box });
    }
    for (const child of inReadingOrder(stage, id)) visit(child, inside);
  };
  visit(rootId, false);
  return out;
}
