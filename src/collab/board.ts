import { translateMessage } from '../i18n/translate';
import { currentAuth, type Auth, type KeyValueStore } from './account';
import { ApiError } from './api';
import { API_BASE, votesUsed, type TimerCommand, type VoteAnswer, type VoteCounts } from './protocol';

/**
 * The whiteboard's timer and voting on a shared file, for the app: a typed
 * client for the server's routes (`server/board.ts`), and a queue of votes
 * that waits on this device while the server cannot be reached. What the
 * board looks like arrives over the live connection (`LiveDocument.onBoard`).
 */

export interface BoardApi {
  timer(docId: string, command: TimerCommand): Promise<unknown>;
  start(docId: string, title: string, perPerson: number): Promise<unknown>;
  vote(docId: string, votingId: string, votes: VoteCounts): Promise<VoteAnswer>;
  end(docId: string, votingId: string): Promise<unknown>;
  remove(docId: string, votingId: string): Promise<unknown>;
}

const enc = (value: string): string => encodeURIComponent(value);

export function createBoardApi(options: { fetch?: typeof fetch; base?: string; auth?: () => Auth } = {}): BoardApi {
  async function json<T>(method: string, docId: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    const { token, guestToken } = (options.auth ?? currentAuth)();
    if (token) headers.Authorization = `Bearer ${token}`;
    else if (guestToken) headers['X-Evora-Guest'] = guestToken;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    let data: unknown;
    try {
      response = await (options.fetch ?? globalThis.fetch)(`${options.base ?? API_BASE}/documents/${enc(docId)}/board/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      data = await response.json().catch(() => null);
    } catch {
      throw new ApiError('The collaboration server could not be reached. Check that it is running and that you are online.', 0);
    }
    if (!response.ok) {
      const error = (data as { error?: unknown } | null)?.error;
      throw new ApiError(typeof error === 'string' && error ? translateMessage(error) : `The collaboration server answered with an error (${response.status}).`, response.status);
    }
    return data as T;
  }
  return {
    timer: (docId, command) => json('POST', docId, 'timer', command),
    start: (docId, title, perPerson) => json('POST', docId, 'votings', { title, perPerson }),
    vote: (docId, votingId, votes) => json('PUT', docId, `votings/${enc(votingId)}/votes`, { votes }),
    end: (docId, votingId) => json('POST', docId, `votings/${enc(votingId)}/end`),
    remove: (docId, votingId) => json('DELETE', docId, `votings/${enc(votingId)}`),
  };
}

/** Why votes were not kept: the voting had ended, the layer is gone, none were left, or what the server said. */
export type VoteRefusal = { why: 'ended' | 'missing' | 'over'; votes: number } | { why: 'error'; message: string };

export interface VoteQueueOptions {
  send(votingId: string, votes: VoteCounts): Promise<VoteAnswer>;
  /** Whether the server can be reached now; votes wait while it cannot. */
  online(): boolean;
  /** Something waits, or no longer does. */
  onChange(): void;
  /** What the server holds now. */
  onKept(votingId: string, mine: VoteCounts): void;
  onRefused(refusal: VoteRefusal): void;
  storage?: KeyValueStore | null;
  /** Where the votes waiting are kept: one key per file and person. */
  key: string;
  /** Milliseconds before trying again. */
  retryMs?: number;
}

/** How often votes on a layer the server does not have are sent again: it may only just have been drawn. */
const MISSING_TRIES = 5;

/**
 * Votes on their way to the server, as the number wanted on each layer (so
 * sending them twice does no harm). They survive a lost connection and a
 * reload, and are sent once the server can be reached.
 */
export class VoteQueue {
  private readonly options: VoteQueueOptions;
  private votingId: string | null = null;
  private wanted: VoteCounts = {};
  private sending = false;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(options: VoteQueueOptions) {
    this.options = options;
    try {
      const held = JSON.parse(options.storage?.getItem(options.key) ?? 'null') as { votingId?: unknown; votes?: unknown } | null;
      if (held && typeof held.votingId === 'string' && held.votes && typeof held.votes === 'object') {
        this.votingId = held.votingId;
        this.wanted = Object.fromEntries(Object.entries(held.votes).filter(([, count]) => Number.isInteger(count) && count >= 0)) as VoteCounts;
      }
    } catch {
      // Nothing readable was kept.
    }
  }

  /** The counts not yet confirmed for this voting. */
  waiting(votingId: string): VoteCounts {
    return this.votingId === votingId ? this.wanted : {};
  }

  set(votingId: string, layerId: string, count: number): void {
    if (this.votingId !== votingId) this.wanted = {};
    this.votingId = votingId;
    this.wanted = { ...this.wanted, [layerId]: count };
    this.tries = 0;
    this.changed();
    void this.flush();
  }

  /** The voting open now, as the server says: votes waiting for another one came too late. */
  open(votingId: string | null): void {
    if (this.votingId !== null && this.votingId !== votingId) this.drop({ why: 'ended', votes: votesUsed(this.wanted) });
    else void this.flush();
  }

  async flush(): Promise<void> {
    const votingId = this.votingId;
    if (this.closed || this.sending || votingId === null || Object.keys(this.wanted).length === 0 || !this.options.online()) return;
    const sent = this.wanted;
    this.sending = true;
    try {
      const answer = await this.options.send(votingId, sent);
      if (this.closed || this.votingId !== votingId) return;
      const settled = (id: string): boolean => this.wanted[id] === sent[id];
      const again = answer.missing.length > 0 && ++this.tries < MISSING_TRIES;
      const rest = Object.fromEntries(Object.entries(this.wanted).filter(([id]) => !settled(id) || (again && answer.missing.includes(id))));
      const lost = (ids: string[]): number => ids.filter(settled).reduce((sum, id) => sum + (sent[id] ?? 0) - (answer.mine[id] ?? 0), 0);
      const [missing, over] = [again ? 0 : lost(answer.missing), lost(answer.over)];
      this.wanted = rest;
      this.options.onKept(votingId, answer.mine);
      this.changed();
      if (missing > 0) this.options.onRefused({ why: 'missing', votes: missing });
      if (over > 0) this.options.onRefused({ why: 'over', votes: over });
    } catch (error) {
      if (this.closed || this.votingId !== votingId) return;
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 404 || status === 410) this.drop({ why: 'ended', votes: votesUsed(this.wanted) });
      // Not reached, busy, or broken for now: kept, and sent again.
      else if (status !== 0 && status !== 429 && status < 500) this.drop({ why: 'error', message: (error as Error).message });
    } finally {
      this.sending = false;
      if (!this.closed && Object.keys(this.wanted).length > 0) this.later();
    }
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) clearTimeout(this.timer);
  }

  private later(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.options.retryMs ?? 700);
  }

  private drop(refusal: VoteRefusal): void {
    const had = Object.values(this.wanted).some((count) => count > 0);
    this.wanted = {};
    this.votingId = null;
    this.changed();
    if (had) this.options.onRefused(refusal);
  }

  private changed(): void {
    const { storage, key } = this.options;
    try {
      if (this.votingId !== null && Object.keys(this.wanted).length > 0) storage?.setItem(key, JSON.stringify({ votingId: this.votingId, votes: this.wanted }));
      else storage?.removeItem(key);
    } catch {
      // Storage is full or off: the votes wait in memory.
    }
    this.options.onChange();
  }
}
