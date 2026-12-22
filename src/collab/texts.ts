import { mergeTextContent, sameValue, type NodeId, type TextContent } from '../core';
import { nodeKey, textBase, textNodeOf, TEXT_PROPS, tick, type ClockState, type Register } from './protocol';
import type { RegisterMap } from './registers';

/**
 * Texts that two people change at once. A register is replaced whole, which
 * for a text would lose what one of them typed. So a change to a text says
 * which version it was made from (`Register.b`), the server keeps it only when
 * that is still the version it has, and the client whose change came second
 * merges the two texts here and sends the result.
 */

/** A text's content from its registers, or null when the layer has none. */
function contentOf(valueOf: (key: string) => unknown, nodeId: NodeId): TextContent | null {
  const characters = valueOf(nodeKey(nodeId, 'characters'));
  const styleRanges = valueOf(nodeKey(nodeId, 'styleRanges'));
  return typeof characters === 'string' ? { characters, styleRanges: Array.isArray(styleRanges) ? (styleRanges as TextContent['styleRanges']) : [] } : null;
}

/** The text as it is here, with the changes not acknowledged yet. */
export const localText = (map: RegisterMap, nodeId: NodeId): TextContent | null => contentOf((key) => map.value(key), nodeId);
/** The text as the server is known to hold it. */
export const confirmedText = (map: RegisterMap, nodeId: NodeId): TextContent | null => contentOf((key) => map.confirmed(key)?.v, nodeId);
/** The version of the text the server is known to hold. */
export const confirmedBase = (map: RegisterMap, nodeId: NodeId): string => textBase((key) => map.confirmed(key)?.c, nodeId);

export function textPending(map: RegisterMap, nodeId: NodeId): boolean {
  return TEXT_PROPS.some((prop) => map.isPending(nodeKey(nodeId, prop)));
}

/**
 * Makes the text here `local` merged into what the server is now known to
 * hold, both made from `base`. What differs from the server's is left waiting
 * to be sent. Returns the keys of the text's registers.
 */
export function rebaseText(map: RegisterMap, nodeId: NodeId, base: TextContent, local: TextContent, clock: ClockState, now: number, resent = false): string[] {
  const remote = confirmedText(map, nodeId);
  if (!remote) return [];
  const merged = mergeTextContent(base, local, remote, resent);
  const c = tick(clock, now);
  return TEXT_PROPS.map((prop) => {
    const k = nodeKey(nodeId, prop);
    if (sameValue(merged[prop], remote[prop])) {
      const held = map.get(k);
      if (held && map.isPending(k)) map.reject([held]);
    } else map.setLocal({ k, v: merged[prop], c });
    return k;
  });
}

/** A change kept on this device: one to a text is kept with the text it was made from, to be merged after a reload too. */
export interface KeptRegister extends Register {
  from?: TextContent & { base: string };
}

/** The changes waiting to be sent, as they are kept on this device. */
export function keptRegisters(map: RegisterMap): KeptRegister[] {
  return map.pendingRegisters().map((register) => {
    const nodeId = textNodeOf(register.k);
    const from = nodeId ? confirmedText(map, nodeId) : null;
    return nodeId && from ? { ...register, from: { ...from, base: confirmedBase(map, nodeId) } } : register;
  });
}

/** Takes in changes kept on this device and not acknowledged when the page was closed. Returns the keys that changed. */
export function takeKept(map: RegisterMap, kept: readonly KeptRegister[], clock: ClockState, now: number): string[] {
  const keys: string[] = [];
  const texts = new Map<NodeId, KeptRegister[]>();
  for (const { from, ...register } of kept) {
    const nodeId = textNodeOf(register.k);
    if (nodeId && from && confirmedBase(map, nodeId) !== from.base) {
      // Someone else has changed the text since (unless this very change did arrive, and only the answer was lost).
      if (map.get(register.k)?.c === register.c) continue;
      const group = texts.get(nodeId);
      if (group) group.push({ from, ...register });
      else texts.set(nodeId, [{ from, ...register }]);
    } else if (map.setLocal(register)) keys.push(register.k);
  }
  for (const [nodeId, group] of texts) {
    const from = (group[0] as KeptRegister).from as TextContent;
    const values = new Map(group.map((register) => [register.k, register.v]));
    const local = contentOf((key) => (values.has(key) ? values.get(key) : from[key.endsWith(':characters') ? 'characters' : 'styleRanges']), nodeId);
    if (local) keys.push(...rebaseText(map, nodeId, from, local, clock, now, true));
  }
  return keys;
}
