import { mirrorId } from '../components/instances';
import { isLayer, type DesignNode, type FrameNode, type LayerNode, type NodeId } from '../document/schema';
import { guidKey, num, obj } from './figFields';
import type { KiwiObject } from './kiwi';

/**
 * Slots with content of their own, from `.fig` files (seen in `slots.fig`,
 * made by Figma). An instance names, as the value of its SLOT property, a
 * frame on Figma's hidden page (`isSlotContent`) that holds the content.
 * Here the content is in the instance itself, in its mirror of the
 * component's slot frame (components/slots.ts), which `placeSlotFrame` makes
 * before the instance is first laid out, so that the content has a parent.
 */

/** The slot frames of a component, by the ID of their property: the first bound to each. */
export function slotFramesIn(nodes: Readonly<Record<NodeId, DesignNode>>, symbol: string, children: ReadonlyMap<string, readonly KiwiObject[]>, idOf: (key: string) => NodeId): Map<string, FrameNode> {
  const out = new Map<string, FrameNode>();
  const seen = new Set<string>([symbol]);
  const walk = (key: string): void => {
    for (const change of children.get(key) ?? []) {
      const childKey = guidKey(change.guid);
      if (seen.has(childKey)) continue;
      seen.add(childKey);
      const node = nodes[idOf(childKey)];
      if (isLayer(node) && node.type === 'FRAME' && node.kind === 'FRAME' && node.propRefs.slot && !out.has(node.propRefs.slot)) out.set(node.propRefs.slot, node);
      walk(childKey);
    }
  };
  walk(symbol);
  return out;
}

/**
 * Makes an instance's mirror of a slot frame, and of the frames it is in,
 * where they are not there yet: as the component has them, the slot as big
 * as its content's frame. Gives the slot's frame in the instance, or null
 * when the slot is not in the component.
 */
export function placeSlotFrame(nodes: Record<NodeId, DesignNode>, instanceId: NodeId, componentId: NodeId, frame: FrameNode, content: KiwiObject): LayerNode | null {
  const chain: LayerNode[] = [];
  for (let node: DesignNode | undefined = frame; node && node.id !== componentId; node = nodes[node.parentId]) {
    if (!isLayer(node) || chain.length > 200) return null;
    chain.unshift(node);
  }
  let parentId = instanceId;
  for (const source of chain) {
    const id = mirrorId(instanceId, source.id);
    // What it is exported as and what developers are told about it are not the component's.
    if (!nodes[id]) nodes[id] = { ...source, id, parentId, sourceId: source.id, exportSettings: [], devStatus: 'NONE', annotations: [], devResources: [], codeConnect: null } as LayerNode;
    parentId = id;
  }
  const slot = nodes[parentId];
  if (!isLayer(slot)) return null;
  const size = obj(content.size);
  const sized = { ...slot, width: Math.max(0.01, num(size.x, slot.width)), height: Math.max(0.01, num(size.y, slot.height)) } as LayerNode;
  nodes[parentId] = sized;
  return sized;
}
