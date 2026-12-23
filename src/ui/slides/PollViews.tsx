import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand';
import { createPolls, sameQuestion, type Polls, type PollsState } from '../../collab/polls';
import type { PollState } from '../../collab/protocol';
import {
  addPollOption,
  getChildIds,
  heldResults,
  isLayer,
  POLL_OPTION_MAX,
  POLL_OPTIONS_MAX,
  POLL_OPTIONS_MIN,
  POLL_QUESTION_MAX,
  pollsOf,
  pollsOn,
  removePollOption,
  setPoll,
  settlePolls,
  showPolls,
  trackOption,
  type Document,
  type LayerNode,
  type NodeId,
  type PollNode,
  type PollResults,
} from '../../core';
import { placeOf, type CodePlace } from '../code/CodeFrames';
import { useCollab } from '../collab/CollabContext';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Section } from '../panels/panelParts';

/**
 * Polls (core/slides/polls.ts) as people meet them: buttons over the answers
 * in the slide show, the buttons that open and close one there, in the
 * presenter view and in the editor, and a card over the canvas for those who
 * are in the file while someone presents.
 */

// ------------------------------------------------------------------ in a slide show

/** The polls of a slide show or its presenter view, over a connection of their own. */
export function useShowPolls(docId: string | null, doc: Document): Polls {
  const any = useMemo(() => pollsOf(doc).length > 0, [doc]);
  const polls = useMemo(() => createPolls({ docId }), [docId]);
  useEffect(() => (any ? polls.listen() : undefined), [any, polls]);
  return polls;
}

export const usePollsState = <T,>(polls: Polls, selector: (state: PollsState) => T): T => useStore(polls.store, selector);

/** The document with the polls' results as they are now. A poll that was changed since it was opened keeps the results it has in the file. */
export function useLivePolls(doc: Document, polls: Polls): Document {
  const states = usePollsState(polls, (s) => s.polls);
  return useMemo(() => {
    const results = new Map<NodeId, PollResults | null>();
    for (const node of pollsOf(doc)) {
      const state = states[node.id];
      if (state === null) results.set(node.id, null);
      else if (state && sameQuestion(state, node.poll)) results.set(node.id, { layer: node.id, voters: state.voters, votes: state.votes });
    }
    return showPolls(doc, results);
  }, [doc, states]);
}

/** What `next` shows another way than `doc`: for the player, whose document stays the one it began with. */
export function changedLayers(doc: Document, next: Document): Map<NodeId, LayerNode> {
  const out = new Map<NodeId, LayerNode>();
  if (doc === next) return out;
  for (const poll of pollsOf(doc)) {
    for (const id of getChildIds(doc, poll.id)) {
      const layer = next.nodes[id];
      if (layer !== doc.nodes[id] && isLayer(layer)) out.set(id, layer);
    }
  }
  return out;
}

/** Where a poll and its answers are on the stage. */
export interface PollPlace {
  place: CodePlace;
  options: { id: string; place: CodePlace }[];
}

const NOWHERE: PollPlace[] = [];

/** The polls of a slide that show on the stage. */
export function pollsOnStage(stage: Document, doc: Document, slideId: NodeId | null): PollPlace[] {
  const out = pollsOn(doc, slideId).flatMap((poll): PollPlace[] => {
    const place = placeOf(stage, poll.id, { scale: 1, x: 0, y: 0 });
    if (!place) return [];
    const options = getChildIds(doc, poll.id).flatMap((id) => {
      const option = trackOption(doc.nodes[id]);
      const at = option === null ? null : placeOf(stage, id, { scale: 1, x: 0, y: 0 });
      return option !== null && at ? [{ id: option, place: at }] : [];
    });
    return [{ place, options }];
  });
  return out.length === 0 ? NOWHERE : out;
}

export const samePollPlaces = (a: readonly PollPlace[], b: readonly PollPlace[]): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

const people = (count: number): string => (count === 1 ? '1 person answered' : `${count} people answered`);

/** Whether a poll is open, in a few words. */
export function pollStatus(status: PollsState['status'], state: PollState | null | undefined): string {
  if (status === 'local') return 'This file is only on this device. A poll needs a shared file, so that people can answer.';
  if (status === 'unsupported') return 'The server this file is on is too old for polls.';
  if (status === 'connecting') return 'Connecting…';
  if (status === 'offline') return 'No connection to the server. Answers cannot be sent now.';
  if (!state) return 'This poll is not open yet';
  return state.open ? `Poll open · ${people(state.voters)}` : `Poll closed · ${people(state.voters)}`;
}

/** What someone who may answer is told beside it. */
function hintOf(state: PollState | null | undefined): string {
  if (!state?.open) return '';
  if (state.mine.length > 0) return 'You can change your answer until the poll closes.';
  return state.poll.multiple ? 'Choose one or more answers.' : 'Choose an answer.';
}

/** The answers of the polls on a slide, as buttons over their boxes, and what state each poll is in at its foot. */
export function PollStage({ places, doc, polls, scale, onShare }: { places: readonly PollPlace[]; doc: Document; polls: Polls; scale: number; onShare?: () => void }) {
  const { status, polls: states, notice } = usePollsState(polls, (s) => s);
  return (
    <>
      {places.map(({ place, options }) => {
        const node = doc.nodes[place.id] as PollNode;
        const state = states[place.id];
        const changed = !!state?.open && !sameQuestion(state, node.poll);
        const { matrix: m } = place;
        const foot = { x: (m.c * place.height + m.e) * scale, y: (m.d * place.height + m.f) * scale };
        return (
          <div key={place.id} role="group" aria-label={`Poll: ${node.poll.question}`}>
            {state?.open &&
              !changed &&
              status === 'online' &&
              options.map(({ id, place: at }) => {
                const chosen = state.mine.includes(id);
                const option = node.poll.options.find((each) => each.id === id);
                const style: CSSProperties = {
                  width: at.width,
                  height: at.height,
                  borderRadius: at.height * 0.13,
                  borderWidth: Math.max(2, 3 / scale),
                  transform: `matrix(${at.matrix.a * scale},${at.matrix.b * scale},${at.matrix.c * scale},${at.matrix.d * scale},${at.matrix.e * scale},${at.matrix.f * scale})`,
                };
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={chosen}
                    aria-label={option?.text ?? ''}
                    className={`absolute left-0 top-0 box-border origin-top-left cursor-pointer border-solid bg-transparent p-0 ${chosen ? 'border-accent' : 'border-transparent hover:border-accent/50'}`}
                    style={style}
                    onClick={() => polls.choose(place.id, id)}
                  />
                );
              })}
            <div className="absolute left-0 top-0 flex max-w-full items-center gap-2 whitespace-nowrap rounded-full bg-black/75 px-3 py-1 text-[13px] text-white" style={{ transform: `translate(${foot.x}px,${foot.y}px) translateY(-100%)` }}>
              <span role="status" aria-label="Poll" className="truncate">
                {changed ? 'This poll was changed after you opened the slide show.' : `${pollStatus(status, state)}${status === 'online' && state?.open ? `. ${hintOf(state)}` : ''}`}
              </span>
              {changed && (
                <button type="button" className="ev-button !h-6" onClick={() => window.location.reload()}>
                  Load it again
                </button>
              )}
              {status === 'local' && onShare && (
                <button type="button" className="ev-button !h-6" onClick={onShare}>
                  Share this file…
                </button>
              )}
            </div>
          </div>
        );
      })}
      {notice && places.length > 0 && <PollNotice polls={polls} notice={notice} className="absolute left-1/2 top-4 w-[min(560px,calc(100%-24px))] -translate-x-1/2" />}
    </>
  );
}

function PollNotice({ polls, notice, className = '' }: { polls: Polls; notice: string; className?: string }) {
  return (
    <div role="alert" className={`ev-popover flex items-center gap-2 py-1.5 pl-3 pr-1.5 text-ink ${className}`}>
      <span className="min-w-0 flex-1 leading-[1.4]">{notice}</span>
      <button type="button" className="ev-icon-button flex-none" aria-label="Dismiss the message" onClick={() => polls.dismiss()}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/** Opens, closes and resets polls: only for those who may, on a server that has them. */
export function PollRunButtons({ nodes, polls }: { nodes: readonly { id: NodeId; poll: { question: string } }[]; polls: Polls }) {
  const { status, run, polls: states } = usePollsState(polls, (s) => s);
  const [busy, setBusy] = useState(false);
  if (status !== 'online' || !run) return null;
  const go = (id: NodeId, action: 'open' | 'close' | 'reset'): void => {
    setBusy(true);
    void polls.run(id, action).finally(() => setBusy(false));
  };
  return (
    <>
      {nodes.map(({ id, poll }) => {
        const state = states[id];
        return (
          <span key={id} role="group" aria-label={`Run the poll: ${poll.question}`} className="flex items-center gap-1">
            {nodes.length > 1 && <span className="max-w-[120px] truncate text-[11px] text-dim">{poll.question}</span>}
            {state?.open ? (
              <button type="button" className="ev-button !h-7 !px-2.5" disabled={busy} title="Nobody can answer any more, and the results stay" onClick={() => go(id, 'close')}>
                Close poll
              </button>
            ) : (
              <button type="button" className="ev-button ev-button-primary !h-7 !px-2.5" disabled={busy} title={state ? 'Ask again, from no answers' : 'Let everyone in the file, and everyone watching, answer'} onClick={() => go(id, 'open')}>
                Open poll
              </button>
            )}
            {state && (
              <button type="button" className="ev-button !h-7 !px-2.5" disabled={busy} title="Delete every answer to this poll" onClick={() => go(id, 'reset')}>
                Reset poll
              </button>
            )}
          </span>
        );
      })}
    </>
  );
}

/** A slide's polls in the presenter view: what state each is in, and its buttons. The slide's picture there shows the results. */
export function PresenterPolls({ doc, slideId, polls }: { doc: Document; slideId: NodeId | undefined; polls: Polls }) {
  const { status, polls: states, notice } = usePollsState(polls, (s) => s);
  const nodes = pollsOn(doc, slideId ?? null);
  if (nodes.length === 0) return null;
  return (
    <section aria-label="Polls" className="ev-panel flex flex-none flex-col gap-1 px-3 py-2">
      {nodes.map((node) => (
        <div key={node.id} className="flex flex-wrap items-center gap-2">
          <span role="status" aria-label="Poll" className="min-w-0 flex-1 text-ink">
            {pollStatus(status, states[node.id])}
          </span>
          <PollRunButtons nodes={[node]} polls={polls} />
        </div>
      ))}
      {notice && <PollNotice polls={polls} notice={notice} />}
    </section>
  );
}

// ------------------------------------------------------------------ in the editor

/** The polls of the open file, provided by the editor. */
export const PollsContext = createContext<Polls | null>(null);

/** Draws the last results on the polls of the canvas when they arrive from the server, which writes the totals only. */
function useSettledPolls(): void {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const still = useEditor((s) => s.gesture === null && !s.readOnly && s.editingTextId === null);
  useEffect(() => {
    if (!still) return;
    const next = settlePolls(doc);
    if (next !== doc && store.getState().doc === doc) store.getState().applyRemote(next);
  }, [store, doc, still]);
}

/** In a shared file: the polls that are open, to answer without opening the slide show. One that closes shows its results until it is put away. */
export function PollCards() {
  const polls = useContext(PollsContext);
  useSettledPolls();
  return polls ? <Cards polls={polls} /> : null;
}

function Cards({ polls }: { polls: Polls }) {
  const { polls: states, notice, status } = usePollsState(polls, (s) => s);
  const doc = useEditor((s) => s.doc);
  /** Openings seen open here, and those put away. */
  const seen = useRef(new Set<string>());
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const all = Object.values(states).filter((state): state is PollState => state !== null);
  for (const state of all) if (state.open) seen.current.add(state.id);
  const shown = all.filter((state) => seen.current.has(state.id) && !hidden.has(state.id) && doc.nodes[state.layerId]);
  if (shown.length === 0) return null;
  return (
    <div className="absolute right-3 top-3 z-10 flex max-h-[calc(100%-96px)] w-[280px] flex-col gap-2 overflow-y-auto">
      {shown.map((state) => (
        <section key={state.id} aria-label="Poll" className="ev-popover flex flex-col gap-2 p-3">
          <div className="flex items-start gap-2">
            <h2 className="m-0 min-w-0 flex-1 break-words text-[13px] font-semibold text-ink">{state.poll.question}</h2>
            <button type="button" className="ev-icon-button flex-none" aria-label="Hide this poll" onClick={() => setHidden((current) => new Set(current).add(state.id))}>
              <Icon name="close" size={12} />
            </button>
          </div>
          <ul aria-label="Answers" className="m-0 flex list-none flex-col gap-1 p-0">
            {state.poll.options.map((option) => {
              const votes = state.votes[option.id] ?? 0;
              const share = state.voters > 0 ? Math.min(1, votes / state.voters) : 0;
              const chosen = state.mine.includes(option.id);
              return (
                <li key={option.id}>
                  <button
                    type="button"
                    aria-pressed={chosen}
                    disabled={!state.open || status !== 'online'}
                    className={`relative flex min-h-8 w-full items-center gap-2 overflow-hidden rounded-[6px] border border-solid bg-hover px-2 py-1 text-left text-ink ${chosen ? 'border-accent' : 'border-transparent'} ${state.open ? 'cursor-pointer' : ''}`}
                    onClick={() => polls.choose(state.layerId, option.id)}
                  >
                    <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-accent/25" style={{ width: `${share * 100}%` }} />
                    <span className="relative min-w-0 flex-1 break-words">{option.text}</span>
                    <span className="relative flex-none tabular-nums text-dim">
                      {votes} ({Math.round(share * 100)}%)
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <span role="status" className="text-[11px] leading-[1.4] text-dim">
            {pollStatus(status, state)}. {hintOf(state)}
          </span>
          <div className="flex flex-wrap gap-1">
            <PollRunButtons nodes={[{ id: state.layerId, poll: state.poll }]} polls={polls} />
          </div>
        </section>
      ))}
      {notice && <PollNotice polls={polls} notice={notice} />}
    </div>
  );
}

/** A text of a poll, written into the file when the field is left. */
function PollField({ label, value, limit, onCommit }: { label: string; value: string; limit: number; onCommit: (text: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      aria-label={label}
      className="ev-field min-w-0 flex-1"
      maxLength={limit}
      value={text ?? value}
      onChange={(event) => setText(event.currentTarget.value)}
      onBlur={() => {
        if (text !== null && text.trim() !== value) onCommit(text.trim());
        setText(null);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        event.stopPropagation();
      }}
    />
  );
}

/** What a poll asks, in the Design tab, and the buttons that open and close it. */
export function PollSection({ node }: { node: PollNode }) {
  const { store } = useEditorContext();
  const polls = useContext(PollsContext);
  const session = useCollab();
  const readOnly = useEditor((s) => s.readOnly);
  const { apply } = store.getState();
  const { id, poll } = node;
  return (
    <Section title="Poll">
      <div className="flex">
        <PollField label="Question" value={poll.question} limit={POLL_QUESTION_MAX} onCommit={(question) => apply('Edit poll', (d) => setPoll(d, id, { question }))} />
      </div>
      {poll.options.map((option, index) => (
        <div key={option.id} className="flex items-center gap-1">
          <PollField label={`Answer ${index + 1}`} value={option.text} limit={POLL_OPTION_MAX} onCommit={(text) => apply('Edit poll', (d) => setPoll(d, id, { options: poll.options.map((each) => (each.id === option.id ? { ...each, text } : each)) }))} />
          <button type="button" className="ev-icon-button flex-none" aria-label={`Delete answer ${index + 1}`} title="Delete this answer" disabled={poll.options.length <= POLL_OPTIONS_MIN} onClick={() => apply('Delete answer', (d) => removePollOption(d, id, option.id))}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
      <button type="button" className="ev-button" disabled={poll.options.length >= POLL_OPTIONS_MAX} onClick={() => apply('Add answer', (d) => addPollOption(d, id))}>
        Add an answer
      </button>
      <label className="-mx-1 flex h-7 cursor-pointer items-center gap-2 rounded-[6px] px-1 hover:bg-hover">
        <input type="checkbox" className="h-3.5 w-3.5 flex-none" checked={poll.multiple === true} disabled={readOnly} onChange={(event) => apply('Edit poll', (d) => setPoll(d, id, { multiple: event.currentTarget.checked || undefined }))} />
        Several answers a person
      </label>
      {polls && <SectionState node={node} polls={polls} onShare={() => session.openShare('A poll is answered by other people, so the file has to be shared first.')} />}
    </Section>
  );
}

function SectionState({ node, polls, onShare }: { node: PollNode; polls: Polls; onShare: () => void }) {
  const { status, polls: states } = usePollsState(polls, (s) => s);
  const held = heldResults(node);
  const state = states[node.id];
  return (
    <>
      <span role="status" className="text-[11px] leading-[1.4] text-dim">
        {status === 'online' && !state && held ? `Poll closed · ${people(held.voters)}` : pollStatus(status, state)}
      </span>
      {status === 'local' && (
        <button type="button" className="ev-button" onClick={onShare}>
          Share this file…
        </button>
      )}
      <div className="flex flex-wrap gap-1">
        <PollRunButtons nodes={[node]} polls={polls} />
      </div>
    </>
  );
}
