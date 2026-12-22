import { getPages, isPage, type Document, type PageNode } from '../../core';
import { castVotes, tallyVotes, votesUsed, type BoardVoting, type VoteCounts, type VotingResult } from '../../collab/protocol';

/**
 * Voting in a file on this device: kept in the file, as data on the page the
 * first voting was started on (`pluginData`, which every version of Evora
 * that has it keeps and none shows; it is not written to .fig files).
 */

export const VOTING_DATA = 'evora:voting';
const OPEN = 'open';
const RESULT = 'result:';
/** Results are not added past this many characters: page data has a limit of its own (`PLUGIN_DATA_LIMIT`). */
export const LOCAL_LIMIT = 60_000;

const holder = (doc: Document): PageNode | undefined => getPages(doc).find((page) => page.pluginData?.[VOTING_DATA]);

/** The voting data as the file holds it (the same object until it changes). */
export const votingData = (doc: Document): Record<string, string> | undefined => holder(doc)?.pluginData?.[VOTING_DATA];

function parsed<T extends { id: string }>(text: string | undefined, part: 'mine' | 'layers'): T | null {
  try {
    const value = JSON.parse(text ?? 'null') as (T & { mine?: unknown; layers?: unknown }) | null;
    if (!value || typeof value.id !== 'string' || !value[part] || typeof value[part] !== 'object') return null;
    return value;
  } catch {
    return null;
  }
}

export function readVoting(doc: Document): { voting: BoardVoting | null; results: VotingResult[]; size: number } {
  const data = votingData(doc) ?? {};
  const results: VotingResult[] = [];
  let size = 0;
  for (const [key, text] of Object.entries(data)) {
    size += text.length;
    const result = key.startsWith(RESULT) ? parsed<VotingResult>(text, 'layers') : null;
    if (result && Array.isArray(result.layers)) results.push(result);
  }
  results.sort((a, b) => (a.endedAt < b.endedAt ? 1 : a.endedAt > b.endedAt ? -1 : 0));
  return { voting: parsed<BoardVoting>(data[OPEN], 'mine'), results, size };
}

/** The document with entries of the voting data set, or taken out where they are null. */
function withData(doc: Document, pageId: string, entries: Record<string, string | null>): Document {
  const page = holder(doc) ?? doc.nodes[pageId];
  if (!isPage(page)) return doc;
  const data = { ...page.pluginData?.[VOTING_DATA] };
  for (const [key, text] of Object.entries(entries)) {
    if (text === null) delete data[key];
    else data[key] = text;
  }
  const { [VOTING_DATA]: _, ...others } = page.pluginData ?? {};
  const pluginData = Object.keys(data).length > 0 ? { ...others, [VOTING_DATA]: data } : others;
  const { pluginData: _old, ...rest } = page;
  const next = (Object.keys(pluginData).length > 0 ? { ...rest, pluginData } : rest) as PageNode;
  return { ...doc, nodes: { ...doc.nodes, [page.id]: next } };
}

export function startVoting(doc: Document, pageId: string, voting: BoardVoting): Document {
  return withData(doc, pageId, { [OPEN]: JSON.stringify(voting) });
}

export function voteIn(doc: Document, wanted: VoteCounts): Document {
  const { voting } = readVoting(doc);
  if (!voting) return doc;
  const { mine } = castVotes(voting.mine, wanted, voting.perPerson, (id) => !!doc.nodes[id]);
  return withData(doc, '', { [OPEN]: JSON.stringify({ ...voting, mine }) });
}

export function endVoting(doc: Document, endedAt: string): Document {
  const { voting } = readVoting(doc);
  if (!voting) return doc;
  const { mine, ...about } = voting;
  const result: VotingResult = { ...about, endedAt, voters: votesUsed(mine) > 0 ? 1 : 0, layers: tallyVotes([mine], (id) => doc.nodes[id]?.name.slice(0, 200) ?? '') };
  return withData(doc, '', { [OPEN]: null, [RESULT + voting.id]: JSON.stringify(result) });
}

export function removeResult(doc: Document, id: string): Document {
  return withData(doc, '', { [RESULT + id]: null });
}
