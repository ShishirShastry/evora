import { sameValue } from '../history/diff';
import { changedIds, idsOf } from '../document/changes';
import type { Document, NodeId } from '../document/schema';
import { setNodes, throughVersions } from '../document/mutate';
import { normalizeGroups } from '../ops/groups';
import { fitVectors } from '../ops/vector';
import { fitTextLayers, type TextMeasurer } from '../text/layout';
import { fitTextRanges } from '../text/ranges';
import { applyRangeTokens } from '../text/rangeTokens';
import { syncInstances } from '../components/instances';
import { applyMotionTokens } from '../prototype/motionTokens';
import { applyTokens } from '../tokens/tokens';
import { settleConnectors } from '../board/connectors';
import { applyAutoLayout, knownInOrder, oweLayout, restAt } from './autoLayout';
import { finishAhead } from './finishAhead';

/** More rounds than any real nesting needs; a document that has not settled by then is left as it is. */
const MAX_ROUNDS = 8;

/**
 * Restores everything about a document that follows from its content, after
 * an edit took it from `previous` to `next`: text sized to its characters,
 * vectors boxed round their curves, groups round their children, and every
 * Auto Layout frame laid out. These depend on each other (a frame hugs a
 * group that holds a text), so they are repeated until nothing changes. The
 * editor store runs this after every change, which is why a layout follows
 * what is typed, removed or resized in the same undo step. `underWay` says that
 * more steps of the same edit follow, and `restoreAtEnd` after the last.
 */
export function restoreLayout(previous: Document, next: Document, measurer: TextMeasurer, all = false, underWay = false): Document {
  if (!all && previous !== next) finishAhead(previous, measurer);
  return throughVersions(() => restore(previous, next, measurer, all, underWay));
}

/** The last of it, left for when a drag or other edit in steps (`underWay`) ends: connectors go round what was dropped between their layers. */
export function restoreAtEnd(previous: Document, doc: Document): Document {
  const joined = settleConnectors(previous, doc);
  return joined === doc ? doc : normalizeGroups(joined);
}

/** From this many nodes, what a layout of all of a document finds is remembered for the document an edit was made to. */
const LARGE = 2000;

function restore(previous: Document, next: Document, measurer: TextMeasurer, all: boolean, underWay: boolean): Document {
  // Instances first: what was changed in one becomes its override, and every instance gets its component's layers.
  // Styles and variables before that: their values are written into the layers that use them, and a layer whose
  // styled or bound property the edit changed is taken off the style or variable.
  // Text styles and variables on parts of texts are written into those parts the same way.
  let synced = applyRangeTokens(previous, applyTokens(previous, syncInstances(previous, applyTokens(previous, next, true), true), false));
  let doc = normalizeGroups(fitVectors(previous, fitTextLayers(previous, fitTextRanges(previous, synced), measurer)));
  // With nothing before it (a file just opened), or when text may measure differently (`all`), every frame is laid out.
  const everything = all || idsOf(previous.nodes).length === 0;
  // In a file just opened nothing says which frames are in order, so an edit has all of them laid out. That is once for
  // most edits, but a drag makes each of its steps from the document it began with: what the first step finds is
  // remembered for that document, and the others lay out only that and what they bear on.
  const first = !everything && previous !== next && idsOf(previous.nodes).length >= LARGE && !knownInOrder(previous, measurer);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const laid = applyAutoLayout(doc, measurer, everything && round === 0);
    if (first && round === 0) oweLayout(previous, [...changedIds(previous.nodes, doc.nodes), ...changedIds(doc.nodes, laid.nodes)], measurer);
    // A component that fitting or the layout resized is taken to its instances, which are then fitted and laid out too.
    const again = applyRangeTokens(laid, applyTokens(laid, syncInstances(synced, laid, false), false));
    if (again === doc) break;
    synced = again;
    // What the layout resized may need fitting again: a text whose width a constraint changed, a group that was stretched.
    const fitted = normalizeGroups(fitVectors(doc, fitTextLayers(doc, again, measurer)));
    // Some documents never come to rest: an instance says that a layer fills its frame where there is no room to fill, so
    // the layout takes that away and the instance puts it back. A round that ends in what it started from would only be
    // followed by more of the same.
    if (sameContent(doc, fitted)) {
      restAt(doc, laid, measurer);
      break;
    }
    doc = fitted;
  }
  // When every layer is where it stays: the connectors of whiteboards are drawn to the layers they join.
  const joined = settleConnectors(previous, doc, underWay);
  if (joined !== doc) doc = normalizeGroups(joined);
  // Timelines last: an animation style moves a layer from where it now is.
  return applyMotionTokens(previous, doc);
}

/**
 * Restores a document whose text may measure differently than it did (a font
 * has arrived): the text layers that come out at another size count as
 * changed, and every Auto Layout frame is laid out again, since text wraps
 * where its frame makes it. With `ids`, only those texts are fitted, and only
 * the frames that this changes something for are laid out.
 */
export function refitDocument(doc: Document, measurer: TextMeasurer, ids?: readonly NodeId[]): Document {
  const texts: Record<NodeId, null> = {};
  for (const id of ids ?? idsOf(doc.nodes)) if (doc.nodes[id]?.type === 'TEXT') texts[id] = null;
  const without = setNodes(doc, texts);
  const refitted: Record<NodeId, null> = {};
  for (const id of changedIds(doc.nodes, fitTextLayers(without, doc, measurer).nodes)) refitted[id] = null;
  return restoreLayout(setNodes(doc, refitted), doc, measurer, ids === undefined);
}

/** Whether two versions of a document say the same of every node. */
function sameContent(a: Document, b: Document): boolean {
  for (const key in b) if (key !== 'nodes' && a[key as keyof Document] !== b[key as keyof Document]) return false;
  for (const id of changedIds(a.nodes, b.nodes)) {
    const [x, y] = [a.nodes[id], b.nodes[id]];
    if (!x || !y || !sameValue(x, y)) return false;
  }
  return true;
}
