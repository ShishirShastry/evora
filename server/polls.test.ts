import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Register, ServerMessage } from '../src/collab/protocol.ts';
import { call, clock, newDoc, signUp, testServer, TestSocket, type TestServer } from './testing.ts';

/**
 * Polls on slides (server/polls.ts): who may run one and who may answer, one
 * answer a person, totals for all and names for nobody, what a prototype-only
 * link may do, and what is left when a poll closes.
 */

let server: TestServer;
beforeAll(async () => {
  server = await testServer();
}, 30_000);
afterAll(async () => {
  await server?.stop();
});

type Who = { token?: string; guest?: string };
const ASKED = { question: 'Tea or coffee?', options: [{ id: 'tea', text: 'Tea' }, { id: 'coffee', text: 'Coffee' }] };

const layer = (id: string, props: Record<string, unknown>): Register[] => Object.entries({ '@': true, ...props }).map(([key, v], i) => ({ k: `n:${id}:${key}`, v, c: clock(1000, 'seed', i) }));

async function guest(name: string): Promise<string> {
  return (await call(server, 'POST', '/api/guests', { body: { name } })).body.guestToken as string;
}

async function file() {
  const owner = await signUp(server, 'Olga');
  const doc = await newDoc(server, owner.token, 'Deck', [
    ...layer('page1', { type: 'PAGE', name: 'Page 1' }),
    ...layer('one', { type: 'FRAME', name: 'Poll', poll: ASKED }),
    ...layer('many', { type: 'FRAME', name: 'Poll', poll: { ...ASKED, multiple: true } }),
    ...layer('plain', { type: 'FRAME', name: 'No poll' }),
    ...layer('broken', { type: 'FRAME', name: 'Broken', poll: { question: 'x', options: [{ id: '__proto__' }, { id: 'a:b' }] } }),
  ]);
  await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess: 'view' } });
  const base = `/api/documents/${doc.id}/polls`;
  const run = (action: 'open' | 'close' | 'reset', layerId = 'one', who: Who = { token: owner.token }) => call(server, 'POST', `${base}/${layerId}/${action}`, { ...who });
  const answer = (who: Who, poll: string, options: unknown, layerId = 'one') => call(server, 'PUT', `${base}/${layerId}/answer`, { ...who, body: { poll, options } });
  return { owner, doc, base, run, answer };
}

/** A slide show's connection: it hears about polls only. */
async function watch(docId: string, who: { token?: string; guestToken?: string }): Promise<{ socket: TestSocket; first: Extract<ServerMessage, { t: 'polls' }> }> {
  const socket = await TestSocket.open(server);
  socket.send({ t: 'hello', only: 'polls', docId, since: 0, clientId: `show${Math.random().toString(36).slice(2)}`, ...who });
  return { socket, first: await socket.next('polls') };
}

describe('a poll', () => {
  it('is answered by everyone, each with one answer they can change, and closes with totals only', async () => {
    const { owner, doc, run, answer } = await file();
    const editor = await TestSocket.join(server, doc.id, { token: owner.token }, 'ownerone');
    expect(await editor.socket.next('polls')).toEqual({ t: 'polls', all: true, run: true, polls: [] });
    const gus = await guest('Gus');
    const show = await watch(doc.id, { guestToken: gus });
    expect(show.first).toEqual({ t: 'polls', all: true, run: false, polls: [] });
    // One that only listens is nobody the others see, and gets nothing of the document.
    await editor.socket.settle();
    expect(editor.socket.held('presence')).toEqual([]);
    expect(show.socket.held('welcome')).toEqual([]);

    expect((await run('open')).status).toBe(200);
    const open = (await show.socket.next('polls')).polls[0];
    expect(open).toMatchObject({ layerId: 'one', open: true, poll: ASKED, voters: 0, votes: { tea: 0, coffee: 0 }, mine: [] });
    await editor.socket.next('polls');
    const id = open?.id as string;
    expect((await answer({ guest: gus }, id, ['tea'])).body).toEqual({ mine: ['tea'] });
    expect((await show.socket.next('polls')).polls[0]).toMatchObject({ voters: 1, votes: { tea: 1, coffee: 0 }, mine: ['tea'] });
    const told = await editor.socket.next('polls');
    expect(told.polls[0]).toMatchObject({ voters: 1, votes: { tea: 1, coffee: 0 }, mine: [] });
    expect(JSON.stringify(told)).not.toMatch(/Gus|person/);
    // Changed, sent twice, and another person's beside it.
    for (let i = 0; i < 2; i++) await answer({ guest: gus }, id, ['coffee']);
    await answer({ token: owner.token }, id, ['tea']);
    expect((await show.socket.next('polls', (message) => message.polls[0]?.voters === 2)).polls[0]).toMatchObject({ votes: { tea: 1, coffee: 1 }, mine: ['coffee'] });
    // Taken back.
    expect((await answer({ token: owner.token }, id, [])).body).toEqual({ mine: [] });

    expect((await run('close')).status).toBe(200);
    expect((await run('close')).status).toBe(200);
    expect((await show.socket.next('polls', (message) => message.polls[0]?.open === false)).polls[0]).toMatchObject({ voters: 1, votes: { tea: 0, coffee: 1 }, mine: [] });
    // The totals are in the document, for pictures of the slide.
    const written = await editor.socket.next('ops');
    expect(written.ops).toMatchObject([{ k: 'n:one:pollResults', v: { layer: 'one', voters: 1, votes: { tea: 0, coffee: 1 } } }]);
    expect((await answer({ guest: gus }, id, ['tea'])).status).toBe(410);
    expect(server.store.all(`SELECT * FROM slide_poll_answers WHERE poll_id = ?`, id)).toEqual([]);
    await editor.socket.close();
    await show.socket.close();
  });

  it('takes one answer, or several when it is set to', async () => {
    const { doc, run, answer } = await file();
    const gus = { guest: await guest('Gus') };
    await run('open');
    await run('open', 'many');
    const { socket, first } = await watch(doc.id, { guestToken: gus.guest });
    const [one, many] = ['one', 'many'].map((layerId) => first.polls.find((poll) => poll.layerId === layerId)?.id as string) as [string, string];
    expect((await answer(gus, one, ['tea', 'coffee'])).status).toBe(400);
    expect((await answer(gus, many, ['coffee', 'tea'], 'many')).body).toEqual({ mine: ['tea', 'coffee'] });
    for (const options of [null, 'tea', ['milk'], ['tea', 'tea'], [1], Array(7).fill('tea')]) expect((await answer(gus, many, options, 'many')).status).toBe(400);
    // The body cannot say whose answer it is, and an answer for another poll does not count here.
    expect((await answer(gus, many, ['tea'])).status).toBe(410);
    expect((await socket.next('polls')).polls).toMatchObject([{ layerId: 'many', voters: 1, votes: { tea: 1, coffee: 1 } }]);
    await socket.close();
  });

  it('counts many people answering at once', async () => {
    const { doc, run, answer } = await file();
    await run('open');
    const people = await Promise.all(Array.from({ length: 12 }, (_, i) => guest(`G${i}`)));
    const { socket, first } = await watch(doc.id, { guestToken: people[0] as string });
    const id = first.polls[0]?.id as string;
    await Promise.all(people.map((each, i) => answer({ guest: each }, id, [i % 3 === 0 ? 'tea' : 'coffee'])));
    expect((await socket.next('polls', (message) => message.polls[0]?.voters === 12)).polls[0]).toMatchObject({ votes: { tea: 4, coffee: 8 }, mine: ['tea'] });
    await run('close');
    expect((await socket.next('polls', (message) => message.polls[0]?.open === false)).polls[0]).toMatchObject({ voters: 12 });
    await socket.close();
  });

  it('is run by editors only, and only when it is one', async () => {
    const { owner, run, answer } = await file();
    const gus = { guest: await guest('Gus') };
    for (const action of ['open', 'close', 'reset'] as const) {
      expect((await run(action, 'one', gus)).status).toBe(403);
      expect((await run(action, 'one', {})).status).toBe(401);
    }
    for (const id of ['plain', 'broken', 'nothing', 'page1']) expect((await run('open', id)).status).toBe(404);
    expect((await run('close')).status).toBe(404);
    expect((await answer(gus, 'none', ['tea'])).status).toBe(404);
    expect((await run('open')).status).toBe(200);
    expect((await run('open')).status).toBe(409);
    // Somebody from outside, once the link is off.
    const other = await file();
    await call(server, 'PATCH', `/api/documents/${other.doc.id}`, { token: other.owner.token, body: { linkAccess: 'none' } });
    expect((await other.answer(gus, 'x', ['tea'])).status).toBe(403);
    expect((await other.answer({ token: owner.token }, 'x', ['tea'])).status).toBe(403);
  });

  it('starts from nothing when it is reset or opened again, and forgets its totals', async () => {
    const { owner, doc, run, answer } = await file();
    const gus = await guest('Gus');
    await run('open');
    const { socket, first } = await watch(doc.id, { guestToken: gus });
    const id = first.polls[0]?.id as string;
    await answer({ guest: gus }, id, ['tea']);
    await socket.next('polls', (message) => message.polls[0]?.voters === 1);
    await run('reset');
    expect((await socket.next('polls', (message) => message.polls[0]?.voters === 0)).polls[0]).toMatchObject({ id, open: true, mine: [] });
    await answer({ guest: gus }, id, ['tea']);
    await run('close');
    await socket.next('polls', (message) => message.polls[0]?.open === false);
    // A closed one that is reset is as if it had never been opened, in the document too.
    await run('reset');
    expect(await socket.next('polls')).toEqual({ t: 'polls', polls: [], gone: ['one'] });
    const { registers } = (await call(server, 'GET', `/api/documents/${doc.id}/registers`, { token: owner.token })).body as { registers: Register[] };
    expect(registers.find((register) => register.k === 'n:one:pollResults')?.v).toBeNull();
    await run('open');
    const again = (await socket.next('polls')).polls[0];
    expect(again).toMatchObject({ open: true, voters: 0 });
    expect(again?.id).not.toBe(id);
    expect((await answer({ guest: gus }, id, ['tea'])).status).toBe(410);
    await socket.close();
  });

  it('is answered with a link that opens the prototype only, and nothing more than that', async () => {
    const { owner, doc, base, run, answer } = await file();
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { linkScope: 'prototype' } });
    const gus = await guest('Gus');
    const { socket, first } = await watch(doc.id, { guestToken: gus });
    expect(first.run).toBe(false);
    await run('open');
    const id = (await socket.next('polls')).polls[0]?.id as string;
    expect((await answer({ guest: gus }, id, ['tea'])).status).toBe(200);
    expect((await socket.next('polls')).polls[0]).toMatchObject({ voters: 1, mine: ['tea'] });
    for (const action of ['open', 'close', 'reset']) expect((await call(server, 'POST', `${base}/one/${action}`, { guest: gus })).status).toBe(403);
    // It may send nothing, and is cut off with the link.
    socket.send({ t: 'ops', id: 'x', ops: [] });
    expect((await socket.next('error')).code).toBe('bad-request');
    await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess: 'none' } });
    expect((await socket.closed).code).toBe(4403);
  });

  it('makes room for new polls by letting go of closed ones and of those whose layer is gone', async () => {
    const { owner, doc, run } = await file();
    await run('open');
    await run('open', 'many');
    // As if there were a hundred.
    const insert = `INSERT INTO slide_polls (doc_id, layer_id, id, poll, opened_at) VALUES (?, ?, ?, ?, '2020')`;
    for (let i = 0; i < 98; i++) server.store.run(insert, doc.id, `gone${i}`, `${doc.id}${i}`, JSON.stringify(ASKED));
    await run('close');
    expect((await run('open')).status).toBe(200);
    const editor = await TestSocket.join(server, doc.id, { token: owner.token }, 'ownertwo');
    expect((await editor.socket.next('polls')).polls.length).toBeLessThanOrEqual(100);
    expect(server.store.one(`SELECT 1 FROM slide_polls WHERE doc_id = ? AND layer_id = 'many'`, doc.id)).toBeDefined();
    await editor.socket.close();
  });
});
