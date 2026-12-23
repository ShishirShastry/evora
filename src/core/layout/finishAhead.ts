import type { Document, NodeMap } from '../document/schema';
import type { TextMeasurer } from '../text/layout';

/** What is being found out about documents ahead of their first edit (`settleAhead`), by their nodes. */
export const underWay = new WeakMap<NodeMap, { measurer: TextMeasurer; steps: Generator<void, void> }>();

/** Before the first edit of a document: does what is left of `settleAhead`, if that was begun. Begun again it would cost the whole. */
export function finishAhead(doc: Document, measurer: TextMeasurer): void {
  const begun = underWay.get(doc.nodes);
  if (!begun || begun.measurer !== measurer) return;
  underWay.delete(doc.nodes);
  while (!begun.steps.next().done);
}
