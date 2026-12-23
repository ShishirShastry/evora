import { createLayer, solidPaint } from '../document/factory';
import { createId } from '../ids';
import { patchNodes, setNodes } from '../document/mutate';
import { POLL_OPTIONS_MAX, POLL_OPTIONS_MIN, pollOf, type Poll, type PollResults } from '../document/pollTypes';
import { isFrame, isLayer, type DesignNode, type Document, type FrameNode, type LayerNode, type LayerPatch, type NodeId, type RGB } from '../document/schema';
import { nodesThat } from '../scene/facts';
import { addLayer } from '../ops/nodes';
import { getChildIds } from '../scene/tree';
import { addSlide, SLIDE_HEIGHT, SLIDE_WIDTH, slideInk, slideOf } from './slides';
import { slideThemeOf } from './themes';

/**
 * Polls on slides. A poll is a frame with `poll` set; the question, a box, a
 * bar and two texts for every answer are ordinary layers in it (`pollPart`),
 * so it is painted, exported and synced as anything else. Those layers follow
 * from the poll, the frame's size, the slide's colours and the results:
 * `settlePolls` puts them right after every edit, and `showPolls` shows other
 * results on them, for the slide show, where they change all the time.
 */

export type PollNode = FrameNode & { poll: Poll };

export function isPoll(node: DesignNode | undefined): node is PollNode {
  return isFrame(node) && node.poll !== undefined && node.kind === 'FRAME';
}

/** The polls on slides, in no particular order. A copy elsewhere (on a design page) is only a picture of one. */
export function pollsOf(doc: Document): PollNode[] {
  return [...nodesThat(doc.nodes, 'polls', isPoll)].map((id) => doc.nodes[id] as PollNode).filter((node) => slideOf(doc, node.id) !== null);
}

/** The polls on one slide, from the top down. */
export function pollsOn(doc: Document, slideId: NodeId | null): PollNode[] {
  return slideId === null ? [] : pollsOf(doc).filter((poll) => slideOf(doc, poll.id)?.id === slideId).sort((a, b) => a.y - b.y || a.x - b.x);
}

/** The results the file holds of a poll: null when it was never closed with any, and for a copy of one that was. */
export function heldResults(node: FrameNode): PollResults | null {
  return node.pollResults?.layer === node.id ? node.pollResults : null;
}

/** How a poll is laid out, in its own pixels when it is this big. */
const FULL = { width: 1640, height: 800 };
const QUESTION = { height: 170, size: 60 };
/** Room at the foot, where the slide show says whether it is open. */
const FOOT = 64;
const GAP = 18;
const ROW_MAX = 112;
const BLUE: RGB = { r: 0.145, g: 0.388, b: 0.922 };
const PALE_BLUE: RGB = { r: 0.541, g: 0.643, b: 1 };

const TRACK = 'track:';

/** The answer a layer of a poll is the box of, for putting a button there. */
export const trackOption = (node: DesignNode | undefined): string | null => (isLayer(node) && node.pollPart?.startsWith(TRACK) ? node.pollPart.slice(TRACK.length) : null);

interface Part {
  part: string;
  type: 'RECTANGLE' | 'TEXT';
  props: LayerPatch;
}

/** Everything a poll's picture is made of, back to front. */
function partsOf(doc: Document, node: PollNode, results: PollResults | null): Part[] {
  const { poll, width, height } = node;
  const slide = slideOf(doc, node.id);
  const theme = slideThemeOf(slide?.slideTheme);
  const ink = slideInk(slide?.fills ?? []);
  const light = ink.r < 0.5;
  const themed = theme && slideInk([solidPaint(theme.colors.BACKGROUND)]).r < 0.5 === light;
  const text = themed ? theme.colors.TEXT : ink;
  const accent = themed ? theme.colors.ACCENT : light ? BLUE : PALE_BLUE;
  const s = Math.max(0.01, Math.min(width / FULL.width, height / FULL.height));
  const font = (role: 'heading' | 'body', size: number, weight: number): LayerPatch => ({ fontFamily: theme?.[role].family ?? 'Inter', fontWeight: weight, fontSize: Math.max(1, Math.round(size * s)) });
  const still: LayerPatch = { constraints: { horizontal: 'MIN', vertical: 'MIN' } };
  const parts: Part[] = [
    {
      part: 'question',
      type: 'TEXT',
      props: { ...still, name: 'Question', x: 0, y: 0, width, height: QUESTION.height * s, characters: poll.question, ...font('heading', QUESTION.size, theme?.heading.weight ?? 700), textAutoResize: 'NONE', textAlign: 'LEFT', verticalAlign: 'TOP', fills: [solidPaint(text)] },
    },
  ];
  const top = QUESTION.height * s;
  const room = Math.max(1, height - top - FOOT * s);
  const row = Math.max(1, Math.min(ROW_MAX * s, (room - GAP * s * (poll.options.length - 1)) / poll.options.length));
  const size = Math.min(36, (row / s) * 0.42);
  const pad = 28 * s;
  const tally = 260 * s;
  poll.options.forEach((option, index) => {
    const y = top + index * (row + GAP * s);
    const votes = results?.votes[option.id] ?? 0;
    const share = results && results.voters > 0 ? Math.min(1, votes / results.voters) : 0;
    const box: LayerPatch = { ...still, x: 0, y, height: row, cornerRadius: 14 * s };
    const words: LayerPatch = { ...still, y, height: row, textAutoResize: 'NONE', verticalAlign: 'MIDDLE', fills: [solidPaint(text)] };
    parts.push(
      { part: `${TRACK}${option.id}`, type: 'RECTANGLE', props: { ...box, name: `Answer ${index + 1}`, width, fills: [solidPaint(text, 0.08)] } },
      { part: `bar:${option.id}`, type: 'RECTANGLE', props: { ...box, name: `Bar ${index + 1}`, width: Math.max(1, width * share), visible: share > 0, fills: [solidPaint(accent, 0.38)] } },
      { part: `text:${option.id}`, type: 'TEXT', props: { ...words, name: `Text ${index + 1}`, x: pad, width: Math.max(1, width - pad * 2 - tally), characters: option.text, textAlign: 'LEFT', ...font('body', size, 500) } },
      { part: `count:${option.id}`, type: 'TEXT', props: { ...words, name: `Result ${index + 1}`, x: Math.max(0, width - pad - tally), width: Math.max(1, tally), characters: results ? `${votes} (${Math.round(share * 100)}%)` : '', visible: results !== null, textAlign: 'RIGHT', ...font('body', size, 700) } },
    );
  });
  return parts;
}

const same = (a: unknown, b: unknown): boolean => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.001) || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** What of `props` a layer does not have yet. */
function missing(layer: LayerNode, props: LayerPatch): LayerPatch {
  return Object.fromEntries(Object.entries(props).filter(([key, value]) => !same((layer as unknown as Record<string, unknown>)[key], value)));
}

const orderOf = (index: number): string => `a${String.fromCharCode(65 + index)}`;

function settlePoll(doc: Document, node: PollNode): Document {
  const parts = partsOf(doc, node, heldResults(node));
  const held = new Map<string, LayerNode>();
  const changes: Record<NodeId, DesignNode | null> = {};
  for (const id of getChildIds(doc, node.id)) {
    const child = doc.nodes[id];
    if (!isLayer(child)) continue;
    const { pollPart } = child;
    // Only its own layers: what is no part of it any more, or there twice (two people added it at once), goes.
    if (pollPart === undefined || held.has(pollPart) || !parts.some((part) => part.part === pollPart && part.type === child.type)) {
      if (pollPart !== undefined) for (const gone of [id, ...getChildIds(doc, id)]) changes[gone] = null;
    } else held.set(pollPart, child);
  }
  parts.forEach(({ part, type, props }, index) => {
    const layer = held.get(part);
    const all = { ...props, order: orderOf(index) } as LayerPatch;
    if (!layer) {
      const made = createLayer(type, node.id, orderOf(index), { ...all, pollPart: part });
      changes[made.id] = made;
      return;
    }
    const patch = missing(layer, all);
    if (Object.keys(patch).length === 0) return;
    // A text typed over loses the looks its old letters had.
    if (type === 'TEXT') Object.assign(patch, { styleRanges: [] });
    changes[layer.id] = { ...layer, ...patch } as LayerNode;
  });
  return Object.keys(changes).length === 0 ? doc : setNodes(doc, changes);
}

/** Makes the layers of every poll what the poll says. The same document when they are already. */
export function settlePolls(doc: Document): Document {
  let next = doc;
  for (const poll of pollsOf(doc)) next = settlePoll(next, poll);
  return next;
}

/** The document with other results on some of its polls, by layer; null shows a poll without any. Only what they change is different. */
export function showPolls(doc: Document, results: ReadonlyMap<NodeId, PollResults | null>): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const node of pollsOf(doc)) {
    const shown = results.get(node.id);
    if (shown === undefined) continue;
    const parts = new Map(partsOf(doc, node, shown).map((part) => [part.part, part.props]));
    for (const id of getChildIds(doc, node.id)) {
      const child = doc.nodes[id];
      if (!isLayer(child) || child.pollPart === undefined) continue;
      const { width, visible, characters } = parts.get(child.pollPart) ?? {};
      if (child.pollPart.startsWith('bar:')) patches[id] = missing(child, { width, visible });
      else if (child.pollPart.startsWith('count:')) patches[id] = missing(child, { characters, visible });
      if (patches[id] && Object.keys(patches[id]).length === 0) delete patches[id];
    }
  }
  return patchNodes(doc, patches);
}

// ------------------------------------------------------------------- edits

const newOption = (text: string): Poll['options'][number] => ({ id: createId(), text });

/**
 * Adds a poll to a deck: to the slide `slideId` when there is nothing on it
 * but what the deck puts on every slide, or else on a slide of its own after it.
 */
export function addPoll(doc: Document, pageId: NodeId, slideId: NodeId | null): { doc: Document; id: NodeId } | null {
  const current = slideId === null ? null : slideOf(doc, slideId);
  const empty = current !== null && getChildIds(doc, current.id).every((id) => {
    const layer = doc.nodes[id];
    return isLayer(layer) && ((layer.type === 'TEXT' && layer.slideField !== undefined) || layer.slidePart?.startsWith('Decoration: ') === true);
  });
  const added = empty ? { doc, id: current.id } : addSlide(doc, pageId, { afterId: current?.id, layout: 'BLANK' });
  const slide = added && slideOf(added.doc, added.id);
  if (!added || !slide) return null;
  const [sx, sy] = [slide.width / SLIDE_WIDTH, slide.height / SLIDE_HEIGHT];
  const poll: Poll = { question: 'What do you think?', options: [newOption('First answer'), newOption('Second answer'), newOption('Third answer')] };
  const made = addLayer(added.doc, 'FRAME', slide.id, { name: 'Poll', poll, x: 140 * sx, y: 130 * sy, width: FULL.width * sx, height: FULL.height * sy, fills: [], clipsContent: false, constraints: { horizontal: 'SCALE', vertical: 'SCALE' } });
  return { doc: settlePolls(made.doc), id: made.id };
}

/** Changes a poll's question, answers or how many may be chosen. */
export function setPoll(doc: Document, id: NodeId, change: Partial<Poll>): Document {
  const node = doc.nodes[id];
  if (!isPoll(node)) return doc;
  const next = pollOf({ ...node.poll, ...change });
  return next && !same(next, node.poll) ? settlePolls(patchNodes(doc, { [id]: { poll: next } })) : doc;
}

export function addPollOption(doc: Document, id: NodeId): Document {
  const node = doc.nodes[id];
  if (!isPoll(node) || node.poll.options.length >= POLL_OPTIONS_MAX) return doc;
  return setPoll(doc, id, { options: [...node.poll.options, newOption(`Answer ${node.poll.options.length + 1}`)] });
}

export function removePollOption(doc: Document, id: NodeId, optionId: string): Document {
  const node = doc.nodes[id];
  if (!isPoll(node) || node.poll.options.length <= POLL_OPTIONS_MIN) return doc;
  return setPoll(doc, id, { options: node.poll.options.filter((option) => option.id !== optionId) });
}
