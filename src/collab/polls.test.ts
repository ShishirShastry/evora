import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPolls, sameQuestion, type Polls } from './polls';
import type { PollState } from './protocol';

/** The app's side of polls: choosing, sending one answer at a time, and the connection of a slide show. */

const POLL: PollState = { layerId: 'layer', id: 'p1', open: true, poll: { question: 'Q', options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] }, voters: 0, votes: { a: 0, b: 0 }, mine: [] };
const auth = () => ({ token: null, guestToken: 'guest' });

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  sent: Record<string, unknown>[] = [];
  closed = false;
  constructor() {
    FakeSocket.all.push(this);
  }
  send(text: string): void {
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }
  close(): void {
    this.closed = true;
  }
  say(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

function connected(fetchFn: typeof fetch, poll = POLL): { polls: Polls; socket: FakeSocket; stop: () => void } {
  FakeSocket.all = [];
  const polls = createPolls({ docId: 'doc', auth, fetch: fetchFn, socketUrl: 'ws://test', WebSocketImpl: FakeSocket as unknown as typeof WebSocket });
  const stop = polls.listen();
  const socket = FakeSocket.all[0] as FakeSocket;
  socket.onopen?.();
  socket.say({ t: 'polls', all: true, run: false, polls: [poll] });
  return { polls, socket, stop };
}
const mine = (polls: Polls): string[] | undefined => polls.store.getState().polls.layer?.mine;
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => vi.useRealTimers());

describe('polls in the app', () => {
  it('sends the last of several quick choices last, and shows it all the while', async () => {
    const waiting: { options: string[]; answer: () => void }[] = [];
    const fetchFn = vi.fn((_url: unknown, init?: RequestInit) => {
      const { options } = JSON.parse(String(init?.body)) as { options: string[] };
      return new Promise<Response>((resolve) => waiting.push({ options, answer: () => resolve(new Response(JSON.stringify({ mine: options }), { status: 200 })) }));
    });
    const { polls, socket, stop } = connected(fetchFn as unknown as typeof fetch);
    expect(socket.sent).toEqual([expect.objectContaining({ t: 'hello', only: 'polls', docId: 'doc', guestToken: 'guest' })]);
    polls.choose('layer', 'a');
    polls.choose('layer', 'b');
    polls.choose('layer', 'nothing');
    expect(mine(polls)).toEqual(['b']);
    // Totals that arrive meanwhile do not bring the old answer back.
    socket.say({ t: 'polls', polls: [{ ...POLL, voters: 1, votes: { a: 1, b: 0 }, mine: ['a'] }] });
    expect(mine(polls)).toEqual(['b']);
    expect(waiting).toHaveLength(1);
    waiting[0]?.answer();
    await settle();
    expect(waiting.map((each) => each.options)).toEqual([['a'], ['b']]);
    waiting[1]?.answer();
    await settle();
    expect(mine(polls)).toEqual(['b']);
    // The chosen one again takes it back.
    polls.choose('layer', 'b');
    expect(mine(polls)).toEqual([]);
    stop();
    expect(socket.closed).toBe(true);
  });

  it('goes back to what was kept when an answer is refused, and says why', async () => {
    const refuse = (async () => new Response(JSON.stringify({ error: 'This poll has closed' }), { status: 410 })) as unknown as typeof fetch;
    const { polls, stop } = connected(refuse, { ...POLL, mine: ['a'] });
    polls.choose('layer', 'b');
    await settle();
    await settle();
    expect(mine(polls)).toEqual(['a']);
    expect(polls.store.getState().notice).toBe('This poll has closed');
    polls.dismiss();
    expect(polls.store.getState().notice).toBeNull();
    stop();
  });

  it('takes several answers when the poll does, and forgets a poll that was reset', () => {
    const never = (() => new Promise(() => undefined)) as unknown as typeof fetch;
    const { polls, socket, stop } = connected(never, { ...POLL, poll: { ...POLL.poll, multiple: true } });
    polls.choose('layer', 'a');
    polls.choose('layer', 'b');
    expect(mine(polls)).toEqual(['a', 'b']);
    socket.say({ t: 'polls', polls: [], gone: ['layer'] });
    expect(polls.store.getState().polls).toEqual({ layer: null });
    polls.choose('layer', 'a');
    expect(polls.store.getState().polls).toEqual({ layer: null });
    stop();
  });

  it('connects again when the connection is lost, but not where it is no longer let in or the server has no polls', () => {
    vi.useFakeTimers();
    const { polls, socket, stop } = connected(fetch);
    socket.onclose?.({ code: 1006 });
    expect(polls.store.getState().status).toBe('offline');
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);
    // Reset while it was away.
    FakeSocket.all[1]?.say({ t: 'polls', all: true, run: true, polls: [] });
    expect(polls.store.getState()).toMatchObject({ status: 'online', run: true, polls: { layer: null } });
    FakeSocket.all[1]?.onclose?.({ code: 4403 });
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(2);
    stop();

    const old = createPolls({ docId: 'doc', auth, socketUrl: 'ws://test', WebSocketImpl: FakeSocket as unknown as typeof WebSocket });
    old.listen();
    const last = FakeSocket.all[2] as FakeSocket;
    last.say({ t: 'welcome' });
    expect(last.closed).toBe(true);
    expect(old.store.getState().status).toBe('unsupported');
  });

  it('has no audience for a file on this device', () => {
    const polls = createPolls({ docId: null });
    polls.listen()();
    expect(polls.store.getState().status).toBe('local');
  });

  it('knows a poll that was changed since it was opened', () => {
    expect(sameQuestion(POLL, structuredClone(POLL.poll))).toBe(true);
    expect(sameQuestion(POLL, { ...POLL.poll, multiple: true })).toBe(false);
    expect(sameQuestion(POLL, { ...POLL.poll, options: [...POLL.poll.options].reverse() })).toBe(false);
  });
});
