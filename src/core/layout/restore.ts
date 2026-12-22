import type { Document } from '../document/schema';
import { normalizeGroups } from '../ops/groups';
import { fitVectors } from '../ops/vector';
import { fitTextLayers, type TextMeasurer } from '../text/layout';
import { fitTextRanges } from '../text/ranges';
import { applyRangeTokens } from '../text/rangeTokens';
import { syncInstances } from '../components/instances';
import { applyMotionTokens } from '../prototype/motionTokens';
import { applyTokens } from '../tokens/tokens';
import { settleConnectors } from '../board/connectors';
import { applyAutoLayout } from './autoLayout';

/** More rounds than any real nesting needs; a document that has not settled by then is left as it is. */
const MAX_ROUNDS = 8;

/**
 * Restores everything about a document that follows from its content, after
 * an edit took it from `previous` to `next`: text sized to its characters,
 * vectors boxed round their curves, groups round their children, and every
 * Auto Layout frame laid out. These depend on each other (a frame hugs a
 * group that holds a text), so they are repeated until nothing changes. The
 * editor store runs this after every change, which is why a layout follows
 * what is typed, removed or resized in the same undo step.
 */
export function restoreLayout(previous: Document, next: Document, measurer: TextMeasurer): Document {
  // Instances first: what was changed in one becomes its override, and every instance gets its component's layers.
  // Styles and variables before that: their values are written into the layers that use them, and a layer whose
  // styled or bound property the edit changed is taken off the style or variable.
  // Text styles and variables on parts of texts are written into those parts the same way.
  let synced = applyRangeTokens(previous, applyTokens(previous, syncInstances(previous, applyTokens(previous, next, true), true), false));
  let doc = normalizeGroups(fitVectors(previous, fitTextLayers(previous, fitTextRanges(previous, synced), measurer)));
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const laid = applyAutoLayout(doc, measurer);
    // A component that fitting or the layout resized is taken to its instances, which are then fitted and laid out too.
    const again = applyRangeTokens(laid, applyTokens(laid, syncInstances(synced, laid, false), false));
    if (again === doc) break;
    synced = again;
    // What the layout resized may need fitting again: a text whose width a constraint changed, a group that was stretched.
    doc = normalizeGroups(fitVectors(doc, fitTextLayers(doc, again, measurer)));
  }
  // When every layer is where it stays: the connectors of whiteboards are drawn to the layers they join.
  const joined = settleConnectors(previous, doc);
  if (joined !== doc) doc = normalizeGroups(joined);
  // Timelines last: an animation style moves a layer from where it now is.
  return applyMotionTokens(previous, doc);
}
