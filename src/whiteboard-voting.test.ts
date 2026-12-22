import { deflateRawSync } from 'node:zlib';
import { createStore } from 'zustand/vanilla';
import { describe, expect, it, vi } from 'vitest';
import { addLayer, createDocument, getPages, parseFile, serializeFile, toFile, writeFig } from './core';
import { ApiError } from './collab/api';
import { VoteQueue, type BoardApi, type VoteQueueOptions } from './collab/board';
import type { BoardMessage } from './collab/live';
import { castVotes, tallyVotes, timerAfter, timerAt, timerLeft, TIMER_DONE_MS, type VoteAnswer, type VoteCounts } from './collab/protocol';
import { createEditorStore } from './state/editorStore';
import { clockText, createBoard, parseMinutes, type Board } from './ui/board/board';
import { readVoting } from './ui/board/localVoting';
import { initialCollabState } from './ui/collab/session';

/** The whiteboard's timer and voting, without a server: the rules both sides share, votes made offline, and a file on this device. */

const memory = () => {
  const items = new Map<string, string>();
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) };
};

describe('the timer', () => {
  it('starts, pauses, goes on, takes another minute and stops', () => {
    let timer = timerAfter(null, { action: 'start', ms: 300_000 }, 1000);
    expect(timerLeft(timer!, 61_000)).toBe(240_000);
    timer = timerAfter(timer, { action: 'pause' }, 61_000);
    expect(timerLeft(timer!, 999_000)).toBe(240_000);
    // Paused by two people at once.
    expect(timerAfter(timer, { action: 'pause' }, 62_000)).toEqual(timer);
    timer = timerAfter(timer, { action: 'add' }, 70_000);
    expect(timerLeft(timer!, 70_000)).toBe(300_000);
    timer = timerAfter(timer, { action: 'resume' }, 100_000);
    expect(timer).toEqual({ endsAt: 400_000, left: 0, total: 360_000 });
    expect(timerAfter(timer, { action: 'stop' }, 100_000)).toBeNull();
    expect(timerAfter(null, { action: 'add' }, 0)).toBeNull();
  });

  it('is still there for a while once it has run out, and can go on from then', () => {
    const timer = timerAfter(null, { action: 'start', ms: 1000 }, 0)!;
    expect(timerAt(timer, 1000 + TIMER_DONE_MS - 1)).toBe(timer);
    expect(timerAt(timer, 1000 + TIMER_DONE_MS)).toBeNull();
    expect(timerLeft(timer, 20_000)).toBe(0);
    expect(timerAfter(timer, { action: 'pause' }, 20_000)).toBe(timer);
    expect(timerAfter(timer, { action: 'add' }, 20_000)?.endsAt).toBe(80_000);
  });

  it('reads and writes times as people do', () => {
    expect([parseMinutes('5'), parseMinutes(' 2.5 '), parseMinutes('0,5'), parseMinutes('1:30')]).toEqual([300_000, 150_000, 30_000, 90_000]);
    for (const text of ['', '0', 'five', '-1', '1:75', '9999']) expect(parseMinutes(text)).toBeNull();
    expect([clockText(299_001), clockText(59_000), clockText(0), clockText(3_665_000)]).toEqual(['5:00', '0:59', '0:00', '1:01:05']);
  });
});

describe('votes', () => {
  const all = (): boolean => true;
  it('are taken back before new ones are given, and never pass the limit', () => {
    expect(castVotes({ a: 3 }, { b: 2, a: 1 }, 3, all)).toEqual({ mine: { a: 1, b: 2 }, missing: [], over: [] });
    expect(castVotes({ a: 2 }, { b: 5 }, 3, all)).toEqual({ mine: { a: 2, b: 1 }, missing: [], over: ['b'] });
    expect(castVotes({ gone: 2 }, { gone: 3, a: 1 }, 3, (id) => id !== 'gone')).toEqual({ mine: { gone: 2, a: 1 }, missing: ['gone'], over: [] });
    expect(castVotes({ gone: 2 }, { gone: 0 }, 3, () => false).mine).toEqual({});
  });
  it('are added up, most first', () => {
    expect(tallyVotes([{ a: 1, b: 2 }, { a: 1 }, { c: 3 }], (id) => id.toUpperCase()).map((entry) => `${entry.name}${entry.votes}`)).toEqual(['C3', 'A2', 'B2']);
  });
});

describe('votes on their way to the server', () => {
  function queued(send: (votes: VoteCounts) => Promise<VoteAnswer>, storage = memory()) {
    const state = { online: true, refused: [] as unknown[], kept: null as VoteCounts | null };
    const options: VoteQueueOptions = {
      key: 'votes',
      storage,
      send: (_id, votes) => send(votes),
      online: () => state.online,
      onChange: () => undefined,
      onKept: (_id, mine) => void (state.kept = mine),
      onRefused: (refusal) => void state.refused.push(refusal),
      retryMs: 1,
    };
    return { queue: new VoteQueue(options), state, storage, options };
  }
  const keep = (votes: VoteCounts): Promise<VoteAnswer> => Promise.resolve({ mine: votes, missing: [], over: [] });

  it('wait while offline, also through a reload, and go once', async () => {
    const send = vi.fn(keep);
    const { queue, state, storage, options } = queued(send);
    state.online = false;
    queue.set('v1', 'a', 1);
    queue.set('v1', 'a', 2);
    queue.set('v1', 'b', 1);
    expect(send).not.toHaveBeenCalled();
    const reloaded = new VoteQueue(options);
    expect(reloaded.waiting('v1')).toEqual({ a: 2, b: 1 });
    state.online = true;
    reloaded.open('v1');
    await vi.waitFor(() => expect(state.kept).toEqual({ a: 2, b: 1 }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(reloaded.waiting('v1')).toEqual({});
    expect(storage.items.size).toBe(0);
  });

  it('are sent again after a failure, and told of when the voting has ended meanwhile', async () => {
    let fail = true;
    const { queue, state } = queued((votes) => (fail ? ((fail = false), Promise.reject(new ApiError('no', 0))) : keep(votes)));
    queue.set('v1', 'a', 1);
    await vi.waitFor(() => expect(state.kept).toEqual({ a: 1 }));
    state.online = false;
    queue.set('v1', 'b', 2);
    queue.open('v2');
    expect(state.refused).toEqual([{ why: 'ended', votes: 2 }]);

    const late = queued(() => Promise.reject(new ApiError('This voting has ended', 410)));
    late.queue.set('v1', 'a', 1);
    await vi.waitFor(() => expect(late.state.refused).toEqual([{ why: 'ended', votes: 1 }]));
  });

  it('keep trying for a layer that has only just been drawn, but not for ever', async () => {
    let tries = 0;
    const drawn = queued((votes) => (++tries < 3 ? Promise.resolve({ mine: {}, missing: ['new'], over: [] }) : keep(votes)));
    drawn.queue.set('v1', 'new', 1);
    await vi.waitFor(() => expect(drawn.state.kept).toEqual({ new: 1 }));
    expect(drawn.state.refused).toEqual([]);
    const gone = queued(() => Promise.resolve({ mine: {}, missing: ['gone'], over: [] }));
    gone.queue.set('v1', 'gone', 2);
    await vi.waitFor(() => expect(gone.state.refused).toEqual([{ why: 'missing', votes: 2 }]));
    expect(gone.queue.waiting('v1')).toEqual({});
  });
});

/** A file with two layers, open in an editor, with its board. */
function opened(docId: string | null, api?: Partial<BoardApi>) {
  let doc = createDocument('Board');
  const pageId = getPages(doc)[0]!.id;
  const ids = ['Idea A', 'Idea B'].map((name) => {
    const made = addLayer(doc, 'FRAME', pageId, { name });
    doc = made.doc;
    return made.id;
  });
  const editor = createEditorStore(doc);
  const session = { docId, store: createStore(() => ({ ...initialCollabState(docId), role: 'editor' as const })), setCommentMode: () => undefined };
  const storage = memory();
  const board = createBoard({ session: session as never, editor, api: api as BoardApi, storage });
  return { board, editor, storage, session, a: ids[0]!, b: ids[1]! };
}

describe('a file on this device', () => {
  it('keeps a voting in the file, outside the undo steps, and its result after a save', async () => {
    const { board, editor, a, b } = opened(null);
    const close = board.open();
    await board.start('Best idea', 3);
    expect(board.store.getState()).toMatchObject({ panel: 'voting', voting: { title: 'Best idea', mine: {} } });
    board.vote(a, 1);
    board.vote(b, 1);
    board.vote(b, 1);
    board.vote(a, 1); // None left.
    expect(board.store.getState().voting?.mine).toEqual({ [a]: 1, [b]: 2 });
    board.vote(b, -1);
    board.vote(a, 1);
    await board.end();
    const { results, totals, resultId, voting } = board.store.getState();
    expect(voting).toBeNull();
    expect(totals && resultId === results[0]?.id).toBe(true);
    expect(results[0]?.layers).toEqual([{ id: a, name: 'Idea A', votes: 2 }, { id: b, name: 'Idea B', votes: 1 }]);
    expect(editor.getState().undoStack).toEqual([]);

    const text = serializeFile(toFile(editor.getState().doc, { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }));
    expect(readVoting(parseFile(JSON.parse(text)).file.document).results).toEqual(results);
    // Nothing of it goes into a .fig file.
    const env = { deflateRaw: (data: Uint8Array) => Promise.resolve(new Uint8Array(deflateRawSync(data))) };
    const { bytes } = await writeFig(editor.getState().doc, {}, env);
    await board.remove(results[0]!.id);
    expect((await writeFig(editor.getState().doc, {}, env)).bytes).toEqual(bytes);
    expect(board.store.getState()).toMatchObject({ results: [], resultId: null, totals: false });
    expect(getPages(editor.getState().doc)[0]).not.toHaveProperty('pluginData');
    close();
  });

  it('keeps its timer in this browser, not in the file', async () => {
    const { board, editor, storage } = opened(null);
    const close = board.open();
    const before = editor.getState().doc;
    await board.timer({ action: 'start', ms: 60_000 });
    expect(timerLeft(board.store.getState().timer!, board.now())).toBeGreaterThan(59_000);
    expect(editor.getState().doc).toBe(before);
    expect(storage.items.size).toBe(1);
    await board.timer({ action: 'stop' });
    expect(storage.items.size).toBe(0);
    close();
  });
});

describe('a shared file', () => {
  function live(board: Board) {
    let tell: (message: BoardMessage) => void = () => undefined;
    let status = 'online';
    let changed: (status: never) => void = () => undefined;
    board.attach({ onBoard: (callback) => ((tell = callback), () => undefined), onStatus: (callback) => ((changed = callback as never), () => undefined), status: () => status as never });
    return { tell: (message: Omit<BoardMessage, 't' | 'now'> & { now?: number }) => tell({ t: 'board', now: Date.now(), ...message }), status: (next: string) => ((status = next), changed(next as never)) };
  }
  const voting = { id: 'v1', title: 'Best idea', perPerson: 2, startedBy: 'Ada', startedAt: '2026-01-01T00:00:00.000Z', mine: {} };

  it('goes by the server’s clock, whatever this computer’s says', () => {
    const { board } = opened('doc1');
    const connection = live(board);
    expect(board.store.getState().ready).toBe(false);
    const server = Date.now() + 3_600_000;
    connection.tell({ now: server, timer: { endsAt: server + 60_000, left: 0, total: 60_000 }, voting: null, results: [] });
    expect(board.store.getState().ready).toBe(true);
    expect(Math.round(timerLeft(board.store.getState().timer!, board.now()) / 1000)).toBe(60);
    // A message that was long on its way does not turn the clock back.
    connection.tell({ now: server - 5000, results: [] });
    expect(Math.round(timerLeft(board.store.getState().timer!, board.now()) / 1000)).toBe(60);
  });

  it('shows votes made offline at once, and sends them when it is back', async () => {
    const vote = vi.fn((_doc: string, _id: string, votes: VoteCounts) => Promise.resolve({ mine: votes, missing: [], over: [] }));
    const { board, a, editor } = opened('doc1', { vote });
    const connection = live(board);
    connection.tell({ timer: null, voting, results: [] });
    connection.status('offline');
    board.vote(a, 1);
    expect(board.store.getState()).toMatchObject({ waiting: true, voting: { mine: { [a]: 1 } } });
    expect(vote).not.toHaveBeenCalled();
    connection.status('online');
    await vi.waitFor(() => expect(board.store.getState().waiting).toBe(false));
    expect(vote).toHaveBeenCalledWith('doc1', 'v1', { [a]: 1 });
    expect(board.store.getState().voting?.mine).toEqual({ [a]: 1 });
    // None of it is in the document, which everyone has.
    expect(JSON.stringify(editor.getState().doc)).not.toContain('Best idea');
  });

  it('opens the result when the voting ends, and says which votes came too late', () => {
    const { board, a } = opened('doc1', { vote: () => new Promise(() => undefined) });
    const connection = live(board);
    connection.tell({ timer: null, voting, results: [] });
    connection.status('offline');
    board.vote(a, 1);
    const { mine: _, ...about } = voting;
    connection.tell({ voting: null, results: [{ ...about, endedAt: '2026-01-01T00:10:00.000Z', voters: 0, layers: [] }] });
    expect(board.store.getState()).toMatchObject({ voting: null, resultId: 'v1', totals: true, panel: 'voting' });
    expect(board.store.getState().notice).toContain('ended before');
  });
});
