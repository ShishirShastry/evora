import { CONNECTOR_LABELS, CONNECTORS } from '../board/connectors';
import { mirrorsAhead } from '../components/instances';
import { idsOf } from '../document/changes';
import type { Document, NodeId } from '../document/schema';
import { groupsAhead, LETTERED } from '../ops/groups';
import { FOLLOWING_TIMELINES } from '../prototype/motionTokens';
import { factsAhead, nodesThatAhead, type NodeTest } from '../scene/facts';
import { getChildIds } from '../scene/tree';
import type { TextMeasurer } from '../text/layout';
import { rangeTokensAhead } from '../text/rangeTokens';
import { tokensAhead } from '../tokens/tokens';
import { layoutAhead } from './autoLayout';
import { underWay } from './finishAhead';

/** How many nodes a piece of a document has at least. One very large frame is a piece of its own. */
const PIECE = 300;

/** A document's layers in pieces, each all that is in some of its outermost layers. */
function* piecesOf(doc: Document): Generator<void, NodeId[][]> {
  const pieces: NodeId[][] = [];
  let piece: NodeId[] = [];
  let looked = 0;
  for (const root of idsOf(doc.nodes)) {
    const node = doc.nodes[root];
    if (++looked % 2000 === 0) yield;
    if (!node || node.type === 'PAGE') continue;
    const around = doc.nodes[node.parentId];
    if (around && around.type !== 'PAGE') continue;
    const stack: NodeId[] = [root];
    while (stack.length > 0) {
      const id = stack.pop() as NodeId;
      piece.push(id);
      for (const childId of getChildIds(doc, id)) stack.push(childId);
    }
    if (piece.length < PIECE) continue;
    pieces.push(piece);
    piece = [];
    yield;
  }
  if (piece.length > 0) pieces.push(piece);
  return pieces;
}

/**
 * Does ahead what the first edit of a document just opened would do first
 * (`restoreLayout`): each pass that has to hold after every edit looks at the
 * whole document once, which takes seconds in a very large one. Nothing in the
 * document is changed. What a pass would change is remembered (`owed` in
 * document/changes.ts), and the first edit looks there and at what it touched,
 * so that it gives the same document as without this.
 *
 * It pauses every few milliseconds, except in a single very large frame. The
 * document may be edited meanwhile: what is found holds for the document it
 * was begun with, and helps every version made from that. An edit made before
 * it is done finishes it first (`finishAhead`), so that no time spent on it is lost.
 */
export function settleAhead(doc: Document, measurer: TextMeasurer, tests: readonly NodeTest[] = []): Generator<void, void> {
  const steps = passesAhead(doc, measurer, tests);
  underWay.set(doc.nodes, { measurer, steps });
  return steps;
}

function* passesAhead(doc: Document, measurer: TextMeasurer, tests: readonly NodeTest[]): Generator<void, void> {
  yield* factsAhead(doc.nodes);
  yield* nodesThatAhead(doc.nodes, [CONNECTORS, CONNECTOR_LABELS, FOLLOWING_TIMELINES, LETTERED, ...tests]);
  yield* tokensAhead(doc);
  yield* rangeTokensAhead(doc);
  yield* mirrorsAhead(doc);
  const pieces = yield* piecesOf(doc);
  yield* groupsAhead(doc, pieces);
  yield* layoutAhead(doc, measurer, pieces);
  underWay.delete(doc.nodes);
}
