import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BoardVoting, Register } from '../src/collab/protocol.ts';
import { call, clock, newDoc, signUp, testServer, TestSocket, type TestServer } from './testing.ts';

/**
 * The whiteboard's timer and voting (server/board.ts): one clock for everyone,
 * who may run them and who may vote, the limit, votes that are nobody else's
 * business until the end, and what is left after it.
 */

let server: TestServer;
beforeAll(async () => {
  server = await testServer();
}, 30_000);
afterAll(async () => {
  await server?.stop();
});

const layer = (id: string, name: string, type = 'FRAME'): Register[] => [
  { k: `n:${id}:@`, v: true, c: clock(1000, 'seed') },
  { k: `n:${id}:type`, v: type, c: clock(1000, 'seed', 1) },
  { k: `n:${id}:name`, v: name, c: clock(1000, 'seed', 2) },
];

async function guest(name: string): Promise<string> {
  return (await call(server, 'POST', '/api/guests', { body: { name } })).body.guestToken as string;
}

/** A file anyone with the link may view and comment on, its owner, and what they ask of the board. */
async function file() {
  const owner = await signUp(server, 'Olga');
  const doc = await newDoc(server, owner.token, 'Board', [...layer('page1', 'Page 1', 'PAGE'), ...layer('a', 'Idea A'), ...layer('b', 'Idea B'), ...layer('c', 'Idea C')]);
  await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess: 'view' } });
  const base = `/api/documents/${doc.id}/board`;
  const start = async (perPerson = 3, title = 'Best idea'): Promise<string> => {
    const answer = await call(server, 'POST', `${base}/votings`, { token: owner.token, body: { title, perPerson } });
    expect(answer.status).toBe(201);
    return answer.body.id as string;
  };
  const vote = (voting: string, who: { token?: string; guest?: string }, votes: unknown) => call(server, 'PUT', `${base}/votings/${voting}/votes`, { ...who, body: { votes } });
  const end = (voting: string, who: { token?: string; guest?: string } = { token: owner.token }) => call(server, 'POST', `${base}/votings/${voting}/end`, who);
  return { owner, doc, base, start, vote, end };
}

describe('the timer', () => {
  it('gives everyone the same end by the server’s clock, also someone who joins late', async () => {
    const { owner, doc, base } = await file();
    const { socket, welcome } = await TestSocket.join(server, doc.id, { token: owner.token }, 'ownerone');
    expect(await socket.next('board')).toMatchObject({ timer: null, voting: null, results: [] });
    expect((await call(server, 'POST', `${base}/timer`, { token: owner.token, body: { action: 'start', ms: 300_000 } })).status).toBe(200);
    const started = await socket.next('board');
    expect(Object.keys(started)).not.toContain('voting');
    const endsAt = started.timer?.endsAt as number;
    expect(Math.abs(endsAt - started.now - 300_000)).toBeLessThan(200);

    const late = await TestSocket.join(server, doc.id, { guestToken: await guest('Late') }, 'lateone');
    const seen = await late.socket.next('board');
    expect(seen.timer?.endsAt).toBe(endsAt);
    expect(seen.now).toBeGreaterThanOrEqual(started.now);

    await call(server, 'POST', `${base}/timer`, { token: owner.token, body: { action: 'pause' } });
    const paused = (await late.socket.next('board')).timer;
    expect(paused?.endsAt).toBeNull();
    await call(server, 'POST', `${base}/timer`, { token: owner.token, body: { action: 'add' } });
    expect((await late.socket.next('board')).timer?.left).toBe((paused?.left ?? 0) + 60_000);
    await call(server, 'POST', `${base}/timer`, { token: owner.token, body: { action: 'stop' } });
    expect((await late.socket.next('board')).timer).toBeNull();
    // The document has not changed for any of it.
    const after = await TestSocket.join(server, doc.id, { token: owner.token }, 'ownertwo');
    expect(after.welcome.seq).toBe(welcome.seq);
    expect(after.welcome.seq).toBeGreaterThan(0);
    after.socket.close();
    socket.close();
    late.socket.close();
  });

  it('is run by editors only, with a sensible length', async () => {
    const { owner, base } = await file();
    const start = { action: 'start', ms: 60_000 };
    expect((await call(server, 'POST', `${base}/timer`, { guest: await guest('Gus'), body: start })).status).toBe(403);
    expect((await call(server, 'POST', `${base}/timer`, { body: start })).status).toBe(401);
    for (const body of [{ action: 'start' }, { action: 'start', ms: 0 }, { action: 'start', ms: 1e12 }, { action: 'start', ms: '5' }, { action: 'dance' }]) expect((await call(server, 'POST', `${base}/timer`, { token: owner.token, body })).status).toBe(400);
  });
});

describe('voting', () => {
  it('shows each person only their own votes until it ends, then the totals to all', async () => {
    const { owner, doc, start, vote, end } = await file();
    const gus = await guest('Gus');
    const one = await TestSocket.join(server, doc.id, { token: owner.token }, 'ownerone');
    const two = await TestSocket.join(server, doc.id, { guestToken: gus }, 'gusone');
    await one.socket.next('board');
    await two.socket.next('board');
    const voting = await start();
    expect((await one.socket.next('board')).voting).toMatchObject({ title: 'Best idea', perPerson: 3, startedBy: 'Olga', mine: {} });
    await two.socket.next('board');

    expect((await vote(voting, { guest: gus }, { a: 2, b: 1 })).body).toEqual({ mine: { a: 2, b: 1 }, missing: [], over: [] });
    expect((await two.socket.next('board')).voting?.mine).toEqual({ a: 2, b: 1 });
    // The owner is told nothing: neither whose votes, nor that there are any.
    await one.socket.settle();
    expect(one.socket.held('board')).toEqual([]);
    const again = await TestSocket.join(server, doc.id, { token: owner.token }, 'ownertwo');
    expect((await again.socket.next('board')).voting?.mine).toEqual({});

    await vote(voting, { token: owner.token }, { a: 1 });
    expect((await one.socket.next('board')).voting?.mine).toEqual({ a: 1 });
    expect((await end(voting)).status).toBe(200);
    for (const { socket } of [one, two]) {
      const last = await socket.next('board', (message) => message.results !== undefined);
      expect(last.voting).toBeNull();
      expect(last.results?.[0]).toMatchObject({ title: 'Best idea', voters: 2, layers: [{ id: 'a', name: 'Idea A', votes: 3 }, { id: 'b', name: 'Idea B', votes: 1 }] });
      expect(JSON.stringify(last)).not.toContain('Gus');
    }
    // Late votes, and ending it twice.
    expect((await vote(voting, { guest: gus }, { c: 1 })).status).toBe(410);
    expect((await end(voting)).status).toBe(200);
    for (const { socket } of [one, two, again]) socket.close();
  });

  it('never keeps more votes than a person has, however they are sent', async () => {
    const { owner, start, vote, end, base, doc } = await file();
    const voting = await start(3);
    const who = { token: owner.token };
    const answers = await Promise.all([vote(voting, who, { a: 3 }), vote(voting, who, { b: 3 }), vote(voting, who, { c: 3 })]);
    const kept = answers.map((answer) => Object.values(answer.body.mine as Record<string, number>).reduce((sum, votes) => sum + votes, 0));
    expect(Math.max(...kept)).toBe(3);
    // Taken back in one place and put in another, in one go; sent again, it changes nothing.
    for (let i = 0; i < 2; i++) expect((await vote(voting, who, { a: 1, b: 2, c: 0 })).body.mine).toEqual({ a: 1, b: 2 });
    expect((await vote(voting, who, { c: 1 })).body).toMatchObject({ mine: { a: 1, b: 2 }, over: ['c'] });
    for (const votes of [null, [], { a: -1 }, { a: 1.5 }, { a: '1' }, { 'a:b': 1 }, { a: 1000 }]) expect((await vote(voting, who, votes)).status).toBe(400);
    // Whoever the body says it is for, the votes are the sender's.
    expect((await call(server, 'PUT', `${base}/votings/${voting}/votes`, { guest: await guest('Mallory'), body: { votes: { c: 1 }, person: owner.user.id, personId: owner.user.id } })).body.mine).toEqual({ c: 1 });
    await end(voting);
    const { socket } = await TestSocket.join(server, doc.id, who, 'ownerone');
    expect((await socket.next('board')).results?.[0]?.layers.map((entry) => [entry.id, entry.votes])).toEqual([['b', 2], ['a', 1], ['c', 1]]);
    socket.close();
  });

  it('counts two people voting at once', async () => {
    const { start, vote, end, owner, doc } = await file();
    const voting = await start(1);
    const people = await Promise.all(Array.from({ length: 8 }, (_, i) => guest(`Guest ${i}`)));
    await Promise.all(people.map((token) => vote(voting, { guest: token }, { a: 1 })));
    await end(voting);
    const { socket } = await TestSocket.join(server, doc.id, { token: owner.token }, 'ownerone');
    expect((await socket.next('board')).results?.[0]).toMatchObject({ voters: 8, layers: [{ id: 'a', votes: 8 }] });
    socket.close();
  });

  it('keeps votes on a layer that is deleted, which can be taken back but not added to', async () => {
    const { owner, doc, start, vote, end } = await file();
    const voting = await start(3);
    const who = { token: owner.token };
    await vote(voting, who, { a: 2 });
    const { socket } = await TestSocket.join(server, doc.id, who, 'ownerone');
    socket.send({ t: 'ops', id: 'gone', ops: [{ k: 'n:a:@', v: false, c: clock(Date.now(), 'ownerone') }] });
    await socket.next('ack');
    expect((await vote(voting, who, { a: 3 })).body).toEqual({ mine: { a: 2 }, missing: ['a'], over: [] });
    expect((await vote(voting, who, { a: 1, b: 2 })).body.mine).toEqual({ a: 1, b: 2 });
    // A page, or something that never was, is no layer.
    expect((await vote(voting, who, { b: 0, page1: 1, nothing: 1 })).body).toEqual({ mine: { a: 1 }, missing: ['page1', 'nothing'], over: [] });
    await end(voting);
    const last = await socket.next('board', (message) => (message.results?.length ?? 0) > 0);
    expect(last.results?.[0]?.layers).toEqual([{ id: 'a', name: 'Idea A', votes: 1 }]);
    socket.close();
  });

  it('is started and ended by editors, one at a time, and results can be deleted by them', async () => {
    const { owner, doc, base, start, vote, end } = await file();
    const gus = await guest('Gus');
    expect((await call(server, 'POST', `${base}/votings`, { guest: gus, body: { title: 'Mine', perPerson: 3 } })).status).toBe(403);
    for (const body of [{ title: '', perPerson: 3 }, { title: 'x', perPerson: 0 }, { title: 'x', perPerson: 51 }, { title: 'x' }]) expect((await call(server, 'POST', `${base}/votings`, { token: owner.token, body })).status).toBe(400);
    const voting = await start();
    expect((await call(server, 'POST', `${base}/votings`, { token: owner.token, body: { title: 'Two', perPerson: 3 } })).status).toBe(409);
    expect((await end(voting, { guest: gus })).status).toBe(403);
    // Another file's voting cannot be reached through this one, and someone without access cannot vote at all.
    const other = await file();
    expect((await other.vote(voting, { token: other.owner.token }, { a: 1 })).status).toBe(404);
    await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess: 'none' } });
    expect((await vote(voting, { guest: gus }, { a: 1 })).status).toBeGreaterThanOrEqual(403);
    expect((await vote(voting, {}, { a: 1 })).status).toBeGreaterThanOrEqual(401);
    await end(voting);
    expect((await call(server, 'DELETE', `${base}/votings/${voting}`, { token: owner.token })).status).toBe(200);
    const { socket } = await TestSocket.join(server, doc.id, { token: owner.token }, 'ownerone');
    const first: { voting?: BoardVoting | null; results?: unknown[] } = await socket.next('board');
    expect(first).toMatchObject({ voting: null, results: [] });
    socket.close();
  });

  it('is not for those who may open only the prototype', async () => {
    const { owner, doc, base, start } = await file();
    const voting = await start();
    expect((await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { linkScope: 'prototype' } })).status).toBe(200);
    const gus = await guest('Gus');
    expect((await call(server, 'PUT', `${base}/votings/${voting}/votes`, { guest: gus, body: { votes: { a: 1 } } })).status).toBe(403);
    const { socket } = await TestSocket.join(server, doc.id, { guestToken: gus }, 'gusone');
    await socket.settle();
    expect(socket.held('board')).toEqual([]);
    socket.close();
  });
});
