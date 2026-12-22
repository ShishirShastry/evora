import { mergeTextContent, type Document, type DocumentPatch, type NodeId, type TextContent } from '../core';
import type { HistoryEntry } from './editorStore';

/**
 * Keeps a person's undo and redo steps right when someone else changes the
 * document (collaboration): a step must take back only what its maker did.
 * So a property that someone else has changed since is left out of the step
 * (their value stays), and in a text changed by both, undoing takes out only
 * the characters its maker put in and puts back only what they took out.
 */

type Props = Record<string, unknown>;

/** Where a layer is, which only makes sense together: moved by someone else, a step moves it no more. */
const PLACE = ['parentId', 'order', 'x', 'y'];

export function textContentOf(doc: Document, id: NodeId): TextContent | null {
  const node = doc.nodes[id];
  return node?.type === 'TEXT' ? { characters: node.characters, styleRanges: node.styleRanges } : null;
}

const isTextKey = (key: string): boolean => key === 'characters' || key === 'styleRanges';
const changesText = (props: Props | null): props is Props => props !== null && ('characters' in props || 'styleRanges' in props);
const contentWith = (held: TextContent, props: Props): TextContent => ({
  characters: typeof props.characters === 'string' ? props.characters : held.characters,
  styleRanges: Array.isArray(props.styleRanges) ? (props.styleRanges as TextContent['styleRanges']) : held.styleRanges,
});

/**
 * One stack of steps, its last the next to be taken, after someone else's
 * change `remote` took the document from `before` to `after`. `near` is the
 * side of a step that is the document as it is now: `after` for undo steps,
 * `before` for redo steps.
 */
export function rebaseHistory(stack: readonly HistoryEntry[], remote: DocumentPatch, before: Document, after: Document, near: 'before' | 'after'): readonly HistoryEntry[] {
  if (stack.length === 0) return stack;
  const far = near === 'after' ? 'before' : 'after';
  /** For each text they changed: what it was and what it has become, at the point in the history being looked at. */
  const texts = new Map<NodeId, { was: TextContent; is: TextContent }>();
  const taken = new Map<NodeId, Set<string>>();
  for (const id in remote.nodes) {
    const change = remote.nodes[id];
    if (!change?.before || !change.after) continue;
    const keys = new Set(Object.keys(change.after).filter((key) => !isTextKey(key)));
    if (keys.has('parentId') || keys.has('order')) for (const key of PLACE) keys.add(key);
    if (keys.size > 0) taken.set(id, keys);
    const was = textContentOf(before, id);
    const is = textContentOf(after, id);
    if (changesText(change.after) && was && is) texts.set(id, { was, is });
  }
  let changed = false;
  const out: HistoryEntry[] = [];
  for (let i = stack.length - 1; i >= 0; i--) {
    const entry = stack[i] as HistoryEntry;
    let nodes: DocumentPatch['nodes'] | null = null;
    for (const id in entry.patch.nodes) {
      const change = entry.patch.nodes[id];
      if (!change?.before || !change.after) continue;
      const drop = taken.get(id);
      const text = changesText(change[near]) ? texts.get(id) : undefined;
      const dropped = drop ? Object.keys(change.after).filter((key) => drop.has(key)) : [];
      if (dropped.length === 0 && !text) continue;
      const sides: Record<'before' | 'after', Props> = { before: { ...change.before }, after: { ...change.after } };
      for (const key of dropped) {
        delete sides.before[key];
        delete sides.after[key];
      }
      if (text) {
        const nearWas = contentWith(text.was, change[near] as Props);
        const farWas = contentWith(text.was, change[far] as Props);
        const farIs = mergeTextContent(nearWas, farWas, text.is);
        Object.assign(sides[near], { characters: text.is.characters, styleRanges: text.is.styleRanges });
        Object.assign(sides[far], farIs);
        texts.set(id, { was: farWas, is: farIs });
      }
      nodes ??= { ...entry.patch.nodes };
      if (Object.keys(sides.after).length === 0) delete nodes[id];
      else nodes[id] = sides;
    }
    let tables = entry.patch.tables;
    for (const table in remote.tables) {
      const name = table as keyof NonNullable<DocumentPatch['tables']>;
      const theirs = remote.tables[name];
      const ours = tables?.[name];
      if (!theirs || !ours || !Object.keys(ours).some((id) => id in theirs)) continue;
      tables = { ...tables, [name]: Object.fromEntries(Object.entries(ours).filter(([id]) => !(id in theirs))) };
    }
    const publication = remote.publication ? undefined : entry.patch.publication;
    if (!nodes && tables === entry.patch.tables && publication === entry.patch.publication) {
      out.push(entry);
      continue;
    }
    changed = true;
    const patch: DocumentPatch = { nodes: nodes ?? entry.patch.nodes, ...(tables ? { tables } : {}), ...(publication ? { publication } : {}) };
    // A step with nothing of its maker's left in it is gone.
    const empty = Object.keys(patch.nodes).length === 0 && !publication && Object.values(tables ?? {}).every((rows) => Object.keys(rows ?? {}).length === 0);
    if (!empty) out.push({ ...entry, patch, rebased: true });
  }
  return changed ? out.reverse() : stack;
}
