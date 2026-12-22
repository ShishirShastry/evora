import { createStore, type StoreApi } from 'zustand/vanilla';
import { getAccount, getGuest, type KeyValueStore } from '../../collab/account';
import { errorMessage } from '../../collab/api';
import { createBoardApi, VoteQueue, type BoardApi, type VoteRefusal } from '../../collab/board';
import type { LiveDocument } from '../../collab/live';
import { timerAfter, timerAt, votesUsed, type BoardTimer, type BoardVoting, type TimerCommand, type VotingResult } from '../../collab/protocol';
import type { EditorStore } from '../../state/editorStore';
import type { CollabSession } from '../collab/session';
import { endVoting, LOCAL_LIMIT, readVoting, removeResult, startVoting, voteIn, votingData } from './localVoting';

/**
 * The timer and voting of the open file. In a shared file they are the
 * server's (server/board.ts), which says what they are over the live
 * connection; in a file on this device the votes are in the file
 * (localVoting.ts) and the timer is in this browser's storage. Neither is
 * an undo step.
 */

export interface BoardState {
  /** Whether it is known what the timer and voting are: not before the first connection, and never from an older server. */
  ready: boolean;
  timer: BoardTimer | null;
  /** The open voting, with this person's votes as they want them (sent or not). */
  voting: BoardVoting | null;
  /** Newest first. */
  results: VotingResult[];
  /** Results from before the file was shared: they came along in the file, and cannot be deleted here. */
  earlier: VotingResult[];
  /** Whether some votes have not reached the server yet. */
  waiting: boolean;
  panel: 'timer' | 'voting' | null;
  /** Whether a click on a layer is a vote for it. */
  clicking: boolean;
  /** The result being read, and whether its totals are shown on the layers. */
  resultId: string | null;
  totals: boolean;
  notice: string | null;
  sound: boolean;
}

export interface Board {
  store: StoreApi<BoardState>;
  /** The time the timer goes by. */
  now(): number;
  /** Whether this person may run the timer and votings. */
  canRun(): boolean;
  attach(live: Pick<LiveDocument, 'onBoard' | 'onStatus' | 'status'>): () => void;
  /** Starts listening to the file and to other windows; returns how to stop. */
  open(): () => void;
  timer(command: TimerCommand): Promise<void>;
  start(title: string, perPerson: number): Promise<void>;
  end(): Promise<void>;
  remove(resultId: string): Promise<void>;
  /** One vote more (1) or less (-1) for a layer. */
  vote(layerId: string, by: 1 | -1): void;
  setPanel(panel: BoardState['panel']): void;
  setClicking(on: boolean): void;
  showResult(id: string): void;
  setSound(on: boolean): void;
}

const SOUND_KEY = 'evora:board-sound';
const timerKey = (docId: string): string => `evora:board-timer:${docId}`;

function browserStorage(): KeyValueStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function refusalText(refusal: VoteRefusal): string {
  if (refusal.why === 'error') return refusal.message;
  const { votes } = refusal;
  if (refusal.why === 'ended') return votes === 1 ? 'The voting ended before 1 of your votes arrived. It does not count.' : `The voting ended before ${votes} of your votes arrived. They do not count.`;
  if (refusal.why === 'missing') return 'A layer you voted for has been deleted, so those votes are yours again.';
  return 'You have no votes left: some were used in another window.';
}

export interface BoardOptions {
  session: Pick<CollabSession, 'docId' | 'store' | 'setCommentMode'>;
  editor: EditorStore;
  api?: BoardApi;
  storage?: KeyValueStore | null;
}

export function createBoard({ session, editor, api = createBoardApi(), storage = browserStorage() }: BoardOptions): Board {
  const { docId } = session;
  const localId = editor.getState().doc.id;
  const readItem = (key: string): string | null => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const store = createStore<BoardState>()(() => ({
    ready: docId === null,
    timer: null,
    voting: null,
    results: [],
    earlier: [],
    waiting: false,
    panel: null,
    clicking: false,
    resultId: null,
    totals: false,
    notice: null,
    sound: readItem(SOUND_KEY) !== 'off',
  }));
  const set = (partial: Partial<BoardState>): void => store.setState(partial);

  // The server's clock, by this window's steady one (which does not jump when the computer's clock is set).
  let offset = 0;
  let measured = false;
  const steady = (): number => performance.timeOrigin + performance.now();
  const now = (): number => (docId === null ? Date.now() : steady() + offset);

  let live: Parameters<Board['attach']>[0] | null = null;
  /** The voting as the server last said, without what is still on its way. */
  let held: BoardVoting | null = null;
  const queue =
    docId === null
      ? null
      : new VoteQueue({
          key: `evora:votes:${docId}:${getAccount()?.user.id ?? getGuest()?.guest.id ?? ''}`,
          storage,
          send: (votingId, votes) => api.vote(docId, votingId, votes),
          online: () => live?.status() === 'online',
          onChange: () => show(held),
          onKept: (votingId, mine) => {
            if (held?.id === votingId) held = { ...held, mine };
          },
          onRefused: (refusal) => set({ notice: refusalText(refusal), panel: 'voting' }),
        });

  /** Shows a voting with the votes still on their way counted in. */
  const show = (voting: BoardVoting | null): void => {
    const waiting = voting ? (queue?.waiting(voting.id) ?? {}) : {};
    const mine = voting ? Object.fromEntries(Object.entries({ ...voting.mine, ...waiting }).filter(([, count]) => count > 0)) : {};
    set({ voting: voting ? { ...voting, mine } : null, waiting: Object.keys(waiting).length > 0 });
  };

  /** Takes in the voting and results as they are now, and shows everyone when a voting has begun or ended. */
  const take = (voting: BoardVoting | null, results: VotingResult[] | undefined, first: boolean): void => {
    const before = store.getState();
    held = voting;
    if (results) set({ results });
    show(voting);
    if (voting && voting.id !== before.voting?.id) set({ panel: 'voting', resultId: null, totals: false, notice: null });
    else if (!voting && before.voting) {
      const result = store.getState().results.find((entry) => entry.id === before.voting?.id);
      set({ clicking: false, ...(result ? { panel: 'voting', resultId: result.id, totals: true } : {}) });
    } else if (!first && results && before.resultId && !results.some((entry) => entry.id === before.resultId) && !before.earlier.some((entry) => entry.id === before.resultId)) set({ resultId: null, totals: false });
    // Last, so that votes that came too late are told after the results are shown.
    queue?.open(voting?.id ?? null);
  };

  /** The file's voting data as it was last read: nothing else that changes in the file matters here. */
  let read: unknown;
  const local = (): void => {
    const data = votingData(editor.getState().doc);
    if (data === read) return;
    read = data;
    const { voting, results } = readVoting(editor.getState().doc);
    take(voting, results, false);
  };
  const readTimer = (): void => {
    let timer: BoardTimer | null = null;
    try {
      const value = JSON.parse(readItem(timerKey(localId)) ?? 'null') as BoardTimer | null;
      if (value && typeof value.total === 'number' && typeof value.left === 'number' && (value.endsAt === null || typeof value.endsAt === 'number')) timer = timerAt(value, Date.now());
    } catch {
      // Not a timer.
    }
    set({ timer });
  };
  /** Changes the file without an undo step. */
  const change = (next: ReturnType<typeof endVoting>): void => editor.getState().applyRemote(next);

  /** Asks the server for something; what comes of it arrives over the live connection. */
  const ask = async (panel: 'timer' | 'voting', request: (docId: string) => Promise<unknown>): Promise<void> => {
    set({ notice: null });
    try {
      await request(docId as string);
    } catch (error) {
      set({ notice: errorMessage(error), panel });
    }
  };

  const board: Board = {
    store,
    now,
    canRun() {
      if (docId === null) return !editor.getState().readOnly;
      const { role } = session.store.getState();
      return role === 'owner' || role === 'editor';
    },

    attach(connection) {
      live = connection;
      const stops = [
        connection.onBoard((message) => {
          // The message that took least time on its way tells the server's clock best.
          const seen = message.now - steady();
          offset = measured ? Math.max(offset, seen) : seen;
          measured = true;
          const first = !store.getState().ready;
          if (message.timer !== undefined) set({ timer: message.timer });
          if (first) set({ earlier: readVoting(editor.getState().doc).results });
          if (message.voting !== undefined) take(message.voting, message.results, first);
          else if (message.results) set({ results: message.results });
          set({ ready: true });
        }),
        connection.onStatus((status) => {
          // The clock is measured afresh on each connection: the computer may have slept.
          if (status !== 'online') measured = false;
          else void queue?.flush();
        }),
      ];
      return () => {
        for (const stop of stops) stop();
        if (live === connection) live = null;
      };
    },

    open() {
      const stops = [
        // Picking up another tool, or the Comment tool, puts voting by clicking away.
        editor.subscribe((state, previous) => {
          if (state.tool !== previous.tool && store.getState().clicking) set({ clicking: false });
          if (docId === null && state.doc !== previous.doc) local();
        }),
        session.store.subscribe((state) => {
          if (state.commentMode && store.getState().clicking) set({ clicking: false });
        }),
      ];
      if (docId === null) {
        readTimer();
        local();
        const onStorage = (event: StorageEvent): void => {
          if (event.key === timerKey(localId)) readTimer();
        };
        // Another window with the same file open.
        const win = typeof window === 'undefined' ? null : window;
        win?.addEventListener('storage', onStorage);
        stops.push(() => win?.removeEventListener('storage', onStorage));
      }
      return () => {
        for (const stop of stops) stop();
      };
    },

    async timer(command) {
      if (docId !== null) return ask('timer', (id) => api.timer(id, command));
      const timer = timerAfter(store.getState().timer, command, Date.now());
      set({ timer });
      try {
        if (timer) storage?.setItem(timerKey(localId), JSON.stringify(timer));
        else storage?.removeItem(timerKey(localId));
      } catch {
        // It runs in this window only.
      }
    },

    async start(title, perPerson) {
      if (docId !== null) return ask('voting', (id) => api.start(id, title, perPerson));
      const { doc, pageId } = editor.getState();
      if (readVoting(doc).size > LOCAL_LIMIT) {
        set({ notice: 'This file has no room for more results: delete one first.' });
        return;
      }
      set({ notice: null });
      change(startVoting(doc, pageId, { id: crypto.randomUUID(), title, perPerson, startedBy: getAccount()?.user.name ?? '', startedAt: new Date().toISOString(), mine: {} }));
    },

    async end() {
      const { voting } = store.getState();
      if (!voting) return;
      if (docId === null) return change(endVoting(editor.getState().doc, new Date().toISOString()));
      await queue?.flush();
      return ask('voting', (id) => api.end(id, voting.id));
    },

    async remove(resultId) {
      if (docId === null) change(removeResult(editor.getState().doc, resultId));
      else await ask('voting', (id) => api.remove(id, resultId));
    },

    vote(layerId, by) {
      const { voting } = store.getState();
      if (!voting) return;
      const count = (voting.mine[layerId] ?? 0) + by;
      if (count < 0 || (by > 0 && votesUsed(voting.mine) >= voting.perPerson)) return;
      set({ notice: null });
      if (queue) queue.set(voting.id, layerId, count);
      else change(voteIn(editor.getState().doc, { [layerId]: count }));
    },

    setPanel(panel) {
      set({ panel, notice: null });
    },
    setClicking(on) {
      if (on) {
        session.setCommentMode(false);
        if (editor.getState().tool !== 'move') editor.getState().setTool('move');
      }
      set({ clicking: on });
    },
    showResult(id) {
      set({ resultId: id, totals: true });
    },
    setSound(on) {
      set({ sound: on });
      try {
        if (on) storage?.removeItem(SOUND_KEY);
        else storage?.setItem(SOUND_KEY, 'off');
      } catch {
        // For this window only.
      }
    },
  };
  return board;
}

/** Reads a length of time as people write it: minutes ("5", "2.5"), or minutes and seconds ("1:30"). Null when it is not one. */
export function parseMinutes(text: string): number | null {
  const clock = /^(\d{1,4}):([0-5]\d)$/.exec(text.trim());
  const plain = /^\d{1,4}([.,]\d+)?$/.exec(text.trim());
  const ms = clock ? (Number(clock[1]) * 60 + Number(clock[2])) * 1000 : plain ? Number(plain[0].replace(',', '.')) * 60_000 : 0;
  return ms >= 1000 && ms <= 24 * 60 * 60_000 ? Math.round(ms) : null;
}

/** A time left as "4:05", or "1:04:05" from an hour. */
export function clockText(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  const two = (value: number): string => String(value).padStart(2, '0');
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
