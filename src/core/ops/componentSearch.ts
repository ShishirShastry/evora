import { isComponent, setOf } from '../components/instances';
import type { ComponentProp, Document, FrameNode, NodeId } from '../document/schema';
import { getAncestorIds } from '../scene/tree';
import { componentPath, isPreferred } from './componentProps';
import { listComponents } from './components';
import { defaultVariant } from './variantTools';

/**
 * Finding a component by typing: the swap picker, quick insert (Shift+I)
 * and the Components list use it. Matching is fuzzy (the letters in order,
 * "btnpri" finds "Button/Primary"), knows a few common short forms ("btn",
 * "img", "nav"), and also searches descriptions and library names. Results
 * come in groups: preferred values first, then components related to the
 * current one (its set, or the same folder), then the rest by folder.
 */

const SYNONYMS: Record<string, string> = { btn: 'button', img: 'image', nav: 'navigation', ico: 'icon', txt: 'text', chk: 'checkbox', cb: 'checkbox', dd: 'dropdown', hdr: 'header', ftr: 'footer', av: 'avatar' };

/** How well a text matches a query: higher is better, 0 for no match. */
export function fuzzyScore(text: string, query: string): number {
  const hay = text.toLowerCase();
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  let total = 0;
  for (const raw of words) {
    const word = SYNONYMS[raw] ?? raw;
    const at = hay.indexOf(word);
    if (at >= 0) {
      // A match at the start of a word counts most.
      total += at === 0 || /[\s/=,_-]/.test(hay[at - 1] ?? '') ? 100 : 60;
      continue;
    }
    if (word !== raw && hay.includes(raw)) {
      total += 60;
      continue;
    }
    // The letters in order, with gaps.
    let index = -1;
    let gaps = 0;
    for (const letter of raw) {
      const next = hay.indexOf(letter, index + 1);
      if (next < 0) return 0;
      if (index >= 0) gaps += next - index - 1;
      index = next;
    }
    total += Math.max(1, 40 - gaps);
  }
  return total;
}

export interface ComponentChoice {
  id: NodeId;
  /** Full path: library, folders, set and name. */
  path: string;
  name: string;
  group: string;
  description: string;
  /** Set when the entry stands for a whole set (its default variant is inserted). */
  setName?: string;
}

export interface ComponentSearchOptions {
  /** The component the instance shows now: its set and folder come first as "Related". */
  current?: NodeId | null;
  /** An instance swap property, whose preferred values come first. */
  prop?: ComponentProp;
  /** Instances being swapped: components they are inside are left out (a component cannot show itself). */
  exclude?: readonly NodeId[];
}

/** The components to choose from for a query, in groups (Preferred, Related, then by folder). */
export function searchComponents(doc: Document, query: string, options: ComponentSearchOptions = {}): { group: string; items: ComponentChoice[] }[] {
  const above = new Set((options.exclude ?? []).flatMap((id) => [id, ...getAncestorIds(doc, id)]));
  const wanted = query.trim();
  const currentSet = options.current ? setOf(doc, options.current) : null;
  const currentPath = options.current && isComponent(doc.nodes[options.current]) ? componentPath(doc, options.current) : '';
  const currentFolder = currentPath.includes('/') ? currentPath.slice(0, currentPath.lastIndexOf('/')) : null;
  const scored: { choice: ComponentChoice; score: number; bucket: string }[] = [];
  for (const component of listComponents(doc)) {
    if (above.has(component.id)) continue;
    const set = setOf(doc, component.id);
    // A set is one entry (its default variant) until a search looks into its variants.
    if (set && wanted === '' && defaultVariant(doc, set.id)?.id !== component.id && set.id !== currentSet?.id) continue;
    const path = componentPath(doc, component.id);
    const description = [component.description, set?.description ?? ''].filter(Boolean).join(' ');
    const score = wanted === '' ? 1 : Math.max(fuzzyScore(path, wanted), fuzzyScore(description, wanted) * 0.5);
    if (score <= 0) continue;
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const choice: ComponentChoice = { id: component.id, path, name: path.slice(path.lastIndexOf('/') + 1), group: folder, description, ...(set && wanted === '' && set.id !== currentSet?.id ? { setName: set.name } : {}) };
    let bucket = folder || 'Components';
    if (options.prop && isPreferred(doc, options.prop, component.id)) bucket = 'Preferred';
    else if ((currentSet && set?.id === currentSet.id) || (currentFolder !== null && folder === currentFolder)) bucket = 'Related';
    scored.push({ choice, score, bucket });
  }
  const order = (bucket: string): number => (bucket === 'Preferred' ? 0 : bucket === 'Related' ? 1 : 2);
  // With a query, the best matches come first, under the group of the best one; without, groups are by folder.
  if (wanted) {
    scored.sort((a, b) => order(a.bucket) - order(b.bucket) || b.score - a.score || a.choice.path.localeCompare(b.choice.path));
    for (const entry of scored) if (entry.bucket !== 'Preferred' && entry.bucket !== 'Related') entry.bucket = 'Results';
  } else scored.sort((a, b) => order(a.bucket) - order(b.bucket) || a.bucket.localeCompare(b.bucket) || a.choice.path.localeCompare(b.choice.path));
  const groups: { group: string; items: ComponentChoice[] }[] = [];
  for (const entry of scored) {
    const last = groups[groups.length - 1];
    if (last && last.group === entry.bucket) last.items.push(entry.choice);
    else groups.push({ group: entry.bucket, items: [entry.choice] });
  }
  return groups;
}

/** The component inserted for a choice: a set entry inserts its default variant (it is that already). */
export function choiceComponent(doc: Document, choice: ComponentChoice): FrameNode | null {
  const node = doc.nodes[choice.id];
  return isComponent(node) ? node : null;
}
