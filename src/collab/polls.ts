import { createStore, type StoreApi } from 'zustand/vanilla';
import { translateMessage } from '../i18n/translate';
import { currentAuth, type Auth } from './account';
import { ApiError, errorMessage } from './api';
import { defaultSocketUrl, type LiveDocument, type PollsMessage } from './live';
import { API_BASE, newClientId, SOCKET_CLOSE, type PollState, type ServerMessage } from './protocol';

/**
 * The polls of a shared file, for the app (server/polls.ts): what they are
 * now, and the requests that answer, open, close and reset them. The editor
 * hears of them over its live connection (`attach`); a slide show, which has
 * none, listens over one of its own that brings nothing but polls (`listen`).
 */

export type PollsStatus =
  /** A file on this device: nobody else is there to answer. */
  | 'local'
  | 'connecting'
  | 'online'
  | 'offline'
  /** The server is older than polls. */
  | 'unsupported';

export interface PollsState {
  status: PollsStatus;
  /** Whether this person may open and close polls. */
  run: boolean;
  /** By layer: a poll that is open or was; null once it was reset. */
  polls: Readonly<Record<string, PollState | null>>;
  /** Why the last thing asked for did not happen. */
  notice: string | null;
}

export type PollAction = 'open' | 'close' | 'reset';

export interface Polls {
  store: StoreApi<PollsState>;
  attach(live: Pick<LiveDocument, 'onPolls' | 'onStatus' | 'status'>): () => void;
  /** Opens a connection that hears about polls only; returns how to close it. */
  listen(): () => void;
  /** Chooses an answer, or takes it back when it is chosen. */
  choose(layerId: string, optionId: string): void;
  run(layerId: string, action: PollAction): Promise<void>;
  dismiss(): void;
}

export interface PollsOptions {
  /** Null for a file on this device. */
  docId: string | null;
  auth?: () => Auth;
  fetch?: typeof fetch;
  base?: string;
  socketUrl?: string;
  WebSocketImpl?: typeof WebSocket;
}

const enc = (value: string): string => encodeURIComponent(value);
/** How long the longest wait before connecting again is. */
const RETRY_MAX_MS = 10_000;

export function createPolls({ docId, auth = currentAuth, fetch: fetchFn, base = API_BASE, socketUrl, WebSocketImpl }: PollsOptions): Polls {
  const store = createStore<PollsState>()(() => ({ status: docId === null ? 'local' : 'connecting', run: false, polls: {}, notice: null }));
  const set = (partial: Partial<PollsState>): void => store.setState(partial);
  /** Answers on their way, by layer: what this person wants, whatever the server says meanwhile. */
  const wanted = new Map<string, { poll: string; mine: string[] }>();

  const withWanted = (poll: PollState): PollState => {
    const want = wanted.get(poll.layerId);
    return want && poll.open && want.poll === poll.id ? { ...poll, mine: want.mine } : poll;
  };
  const take = (message: PollsMessage): void => {
    const polls: Record<string, PollState | null> = message.all ? {} : { ...store.getState().polls };
    // One that was reset while this window was not connected is not in the list any more.
    if (message.all) for (const id in store.getState().polls) polls[id] = null;
    for (const id of message.gone ?? []) polls[id] = null;
    for (const poll of message.polls) polls[poll.layerId] = withWanted(poll);
    set({ polls, status: 'online', ...(message.run === undefined ? {} : { run: message.run }) });
  };

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    const { token, guestToken } = auth();
    if (token) headers.Authorization = `Bearer ${token}`;
    else if (guestToken) headers['X-Evora-Guest'] = guestToken;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    let data: unknown;
    try {
      response = await (fetchFn ?? globalThis.fetch)(`${base}/documents/${enc(docId as string)}/polls/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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

  const setMine = (layerId: string, pollId: string, mine: string[]): void => {
    const held = store.getState().polls[layerId];
    if (held?.id === pollId) set({ polls: { ...store.getState().polls, [layerId]: { ...held, mine } } });
  };
  /** Sends what is wanted for a poll, one request at a time, so that the last choice is the one that stays. */
  async function send(layerId: string, before: string[]): Promise<void> {
    let kept = before;
    for (;;) {
      const want = wanted.get(layerId);
      if (!want) return;
      try {
        kept = (await request<{ mine: string[] }>('PUT', `${enc(layerId)}/answer`, { poll: want.poll, options: want.mine })).mine;
        if (wanted.get(layerId) !== want) continue;
        wanted.delete(layerId);
        setMine(layerId, want.poll, kept);
      } catch (error) {
        wanted.delete(layerId);
        setMine(layerId, want.poll, kept);
        set({ notice: errorMessage(error) });
      }
      return;
    }
  }

  return {
    store,

    attach(live) {
      const stops = [
        live.onPolls(take),
        live.onStatus((status) => {
          if (status === 'online') {
            // The polls come right behind the welcome. If they do not, this server has none.
            setTimeout(() => live.status() === 'online' && store.getState().status !== 'online' && set({ status: 'unsupported' }), 3000);
          } else set({ status: status === 'connecting' ? 'connecting' : 'offline' });
        }),
      ];
      return () => stops.forEach((stop) => stop());
    },

    listen() {
      if (docId === null) return () => undefined;
      let socket: WebSocket | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let attempt = 0;
      let closed = false;
      const again = (): void => {
        if (closed || timer) return;
        // Not all of a full room at the same moment, once the server is back.
        const delay = Math.min(RETRY_MAX_MS, 500 * 2 ** attempt++) * (0.5 + Math.random() / 2);
        timer = setTimeout(() => {
          timer = null;
          connect();
        }, delay);
      };
      const connect = (): void => {
        if (closed) return;
        let next: WebSocket;
        try {
          next = new (WebSocketImpl ?? WebSocket)(socketUrl ?? defaultSocketUrl());
        } catch {
          set({ status: 'offline' });
          again();
          return;
        }
        socket = next;
        next.onopen = () => {
          const { token, guestToken } = auth();
          next.send(JSON.stringify({ t: 'hello', only: 'polls', docId, since: 0, clientId: newClientId(), ...(token ? { token } : guestToken ? { guestToken } : {}) }));
        };
        next.onmessage = (event: MessageEvent) => {
          if (socket !== next) return;
          let message: ServerMessage;
          try {
            message = JSON.parse(String(event.data)) as ServerMessage;
          } catch {
            return;
          }
          if (message.t === 'polls') {
            attempt = 0;
            take(message);
          } else if (message.t === 'welcome') {
            // It took this for somebody opening the file.
            closed = true;
            next.close();
            set({ status: 'unsupported' });
          }
        };
        next.onclose = (event: CloseEvent) => {
          if (socket !== next || closed) return;
          socket = null;
          set({ status: 'offline' });
          // No longer let in: trying again would not help.
          if (event.code !== SOCKET_CLOSE.unauthorized && event.code !== SOCKET_CLOSE.forbidden && event.code !== SOCKET_CLOSE.notFound) again();
        };
      };
      const onOnline = (): void => {
        if (!timer) return;
        clearTimeout(timer);
        timer = null;
        connect();
      };
      globalThis.addEventListener?.('online', onOnline);
      connect();
      return () => {
        closed = true;
        if (timer) clearTimeout(timer);
        globalThis.removeEventListener?.('online', onOnline);
        socket?.close();
      };
    },

    choose(layerId, optionId) {
      const held = store.getState().polls[layerId];
      if (!held?.open || !held.poll.options.some((option) => option.id === optionId)) return;
      const has = held.mine.includes(optionId);
      const mine = has ? held.mine.filter((id) => id !== optionId) : held.poll.multiple ? [...held.mine, optionId] : [optionId];
      const sending = wanted.has(layerId);
      wanted.set(layerId, { poll: held.id, mine });
      set({ notice: null });
      setMine(layerId, held.id, mine);
      if (!sending) void send(layerId, held.mine);
    },

    async run(layerId, action) {
      set({ notice: null });
      try {
        await request('POST', `${enc(layerId)}/${action}`);
      } catch (error) {
        set({ notice: errorMessage(error) });
      }
    },

    dismiss: () => set({ notice: null }),
  };
}

/** Whether a poll asks now what it did when it was opened: somebody may have edited the slide since. */
export function sameQuestion(state: PollState, poll: PollState['poll']): boolean {
  const text = ({ question, options, multiple }: PollState['poll']): string => JSON.stringify([question, options.map((option) => [option.id, option.text]), multiple === true]);
  return text(state.poll) === text(poll);
}
