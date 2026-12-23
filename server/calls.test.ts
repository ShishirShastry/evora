import { createHmac } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CALL_CANDIDATE_MAX, CALL_DESCRIPTION_MAX, CALL_MAX } from '../src/collab/protocol.ts';
import { SIGNALS_PER_WINDOW, TURN_LIFETIME_S, cleanSignal, parseCallServers, serversFor } from './calls.ts';
import { readConfig } from './config.ts';
import { ANSWERS_PER_SECOND, startStun, stunAnswer } from './stun.ts';
import { TestSocket, call, newDoc, signUp, tempDir, testServer, type TestServer } from './testing.ts';

const SDP = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nc=IN IP4 0.0.0.0\r\n';
const offer = { kind: 'offer', n: 1, sdp: SDP };
const candidate = { kind: 'candidate', candidate: 'candidate:1 1 udp 1 10.0.0.7 5000 typ host', mid: '0', line: 0 };
const session = (name: string): string => `${name}-session`;

let server: TestServer;
let owner: { token: string };
let docId: string;

beforeEach(async () => {
  server = await testServer({ calls: { awayMs: 300 } });
  owner = await signUp(server, 'Olga');
  docId = (await newDoc(server, owner.token)).id;
  await call(server, 'PATCH', `/api/documents/${docId}`, { token: owner.token, body: { linkAccess: 'view' } });
});
afterEach(() => server.stop());

async function guest(name: string): Promise<{ guestToken: string }> {
  return { guestToken: (await call(server, 'POST', '/api/guests', { body: { name } })).body.guestToken as string };
}
const open = async (who: { token?: string; guestToken?: string }, clientId: string, doc = docId): Promise<TestSocket> => (await TestSocket.join(server, doc, who, clientId)).socket;
async function enter(socket: TestSocket, clientId: string, extra: Record<string, unknown> = {}): Promise<void> {
  socket.send({ t: 'call', do: 'join', session: session(clientId), muted: false, ...extra });
  await socket.next('call-joined');
}
const members = async (socket: TestSocket, ids: string[]) => (await socket.next('call', (m) => m.members.map((x) => x.clientId).join() === ids.join())).members;
const signal = (socket: TestSocket, to: string, what: unknown = offer, toSession = session(to)): void => socket.send({ t: 'call', do: 'signal', to, session: toSession, signal: what });
/** The server refused the last message, saying so, and `others` heard nothing. */
async function refused(socket: TestSocket, words: string, others: TestSocket[] = []): Promise<void> {
  expect((await socket.next('error')).message).toContain(words);
  for (const other of others) {
    await other.settle();
    expect(other.held('call-signal')).toEqual([]);
  }
}

describe('a call in a shared file', () => {
  it('has whoever opens the file, guests with a view link too, and passes signals on to the one meant', async () => {
    const a = await open({ token: owner.token }, 'aaa');
    const b = await open(await guest('Gus'), 'bbb');
    const c = await open(await guest('Cleo'), 'ccc');
    expect((await a.next('call')).members).toEqual([]);
    await enter(a, 'aaa');
    expect(await members(b, ['aaa'])).toMatchObject([{ user: { name: 'Olga' }, muted: false }]);
    await enter(b, 'bbb', { muted: true });
    await enter(c, 'ccc');
    expect((await members(a, ['aaa', 'bbb', 'ccc']))[1]).toMatchObject({ user: { name: 'Gus', guest: true }, muted: true });
    signal(a, 'bbb', { ...offer, extra: 'left out' });
    signal(a, 'bbb', candidate);
    expect(await b.next('call-signal')).toEqual({ t: 'call-signal', from: 'aaa', session: session('aaa'), signal: offer });
    expect((await b.next('call-signal')).signal).toEqual(candidate);
    await c.settle();
    expect(c.held('call-signal')).toEqual([]);
    b.send({ t: 'call', do: 'mute', muted: false });
    expect((await a.next('call', (m) => m.members[1]?.muted === false)).members).toHaveLength(3);
    b.send({ t: 'call', do: 'leave' });
    await members(a, ['aaa', 'ccc']);
    signal(a, 'bbb');
    await refused(a, 'not in the call', [b]);
  });

  it('refuses those with the prototype only, and tells them nothing of it', async () => {
    const a = await open({ token: owner.token }, 'aaa');
    await enter(a, 'aaa');
    await call(server, 'PATCH', `/api/documents/${docId}/sharing`, { token: owner.token, body: { linkScope: 'prototype' } });
    const b = await open(await guest('Gus'), 'bbb');
    b.send({ t: 'call', do: 'join', session: session('bbb'), muted: false });
    await refused(b, 'prototype only');
    signal(b, 'aaa');
    await refused(b, 'prototype only', [a]);
    a.send({ t: 'call', do: 'mute', muted: true });
    await a.next('call', (m) => m.members[0]?.muted === true);
    await b.settle();
    expect(b.held('call')).toEqual([]);
  });

  it('refuses someone without access, before hello, and only listening', async () => {
    const other = await signUp(server, 'Nobody');
    await call(server, 'PATCH', `/api/documents/${docId}`, { token: owner.token, body: { linkAccess: 'none' } });
    const a = await TestSocket.open(server);
    a.send({ t: 'hello', docId, since: 0, clientId: 'nnn', token: other.token });
    expect(await a.next('error')).toMatchObject({ code: 'forbidden' });
    expect((await a.closed).code).toBe(4403);
    const b = await TestSocket.open(server);
    b.send({ t: 'call', do: 'join', session: session('b'), muted: false });
    expect((await b.closed).code).toBe(4400);
    const c = await TestSocket.open(server);
    c.send({ t: 'hello', docId, since: 0, clientId: 'ccc', token: owner.token, only: 'polls' });
    await c.next('polls');
    c.send({ t: 'call', do: 'join', session: session('ccc'), muted: false });
    await refused(c, 'only listens');
  });

  it('passes nothing on from outside the call, to another file, to oneself, or to an earlier session', async () => {
    const a = await open({ token: owner.token }, 'aaa');
    const b = await open(await guest('Gus'), 'bbb');
    await enter(a, 'aaa');
    signal(b, 'aaa');
    await refused(b, 'You are not in the call', [a]);
    b.send({ t: 'call', do: 'mute', muted: true });
    await refused(b, 'You are not in the call');
    await enter(b, 'bbb');
    signal(b, 'aaa', offer, session('older'));
    await refused(b, 'not in the call', [a]);
    signal(b, 'bbb');
    await refused(b, 'not in the call');

    const second = (await newDoc(server, owner.token, 'Another')).id;
    const c = await open({ token: owner.token }, 'ccc', second);
    await enter(c, 'ccc');
    signal(c, 'aaa');
    await refused(c, 'not in the call', [a, b]);
  });

  it('refuses what is not about one sound connection, or too large', async () => {
    const a = await open({ token: owner.token }, 'aaa');
    const b = await open(await guest('Gus'), 'bbb');
    await enter(a, 'aaa');
    await enter(b, 'bbb');
    for (const wrong of [
      null,
      'offer',
      { kind: 'message', text: 'hello' },
      { ...offer, sdp: `${SDP}m=video 9 UDP/TLS/RTP/SAVPF 96\r\n` },
      { ...offer, sdp: SDP.replace('m=audio', 'm=application') },
      { ...offer, sdp: SDP + 'a'.repeat(CALL_DESCRIPTION_MAX) },
      { ...offer, n: -1 },
      { ...candidate, candidate: `candidate:${'1'.repeat(CALL_CANDIDATE_MAX)}` },
      { ...candidate, candidate: 'hello there' },
      { ...candidate, candidate: 'candidate:1\r\nm=video' },
      { ...candidate, mid: 7 },
      { ...candidate, line: 3 },
    ]) {
      signal(a, 'bbb', wrong);
      await refused(a, 'cannot be passed on', [b]);
      expect(cleanSignal(wrong)).toBeNull();
    }
    for (const wrong of [{ session: 'x' }, { session: 'has spaces in it' }, { muted: 'no' }]) {
      a.send({ t: 'call', do: 'join', session: session('aaa'), muted: false, ...wrong });
      await refused(a, 'join needs a session');
    }
    a.send({ t: 'call', do: 'dance' });
    await refused(a, 'Unknown request');
  });

  it('refuses too many messages in a while', async () => {
    const a = await open({ token: owner.token }, 'aaa');
    const b = await open(await guest('Gus'), 'bbb');
    await enter(a, 'aaa');
    await enter(b, 'bbb');
    for (let i = 0; i < SIGNALS_PER_WINDOW + 20; i++) signal(a, 'bbb', candidate);
    expect((await a.next('error')).message).toContain('Too many messages');
    await b.settle();
    expect(b.held('call-signal')).toHaveLength(SIGNALS_PER_WINDOW);
  });

  it(`has room for ${CALL_MAX}`, async () => {
    const sockets: TestSocket[] = [];
    for (let i = 0; i < CALL_MAX; i++) {
      sockets.push(await open(await guest(`Guest ${i}`), `c${i}`));
      await enter(sockets[i] as TestSocket, `c${i}-x`);
    }
    const late = await open({ token: owner.token }, 'late');
    late.send({ t: 'call', do: 'join', session: session('late'), muted: false });
    expect(await late.next('call-ended')).toMatchObject({ reason: 'full', message: expect.stringContaining('8 people') });
    // Once somebody leaves there is room again.
    (sockets[0] as TestSocket).send({ t: 'call', do: 'leave' });
    await enter(late, 'late');
  });

  it('has a person once: another window takes over, and the first does not take it back', async () => {
    const a = await open({ token: owner.token }, 'aaa');
    const b = await open({ token: owner.token }, 'bbb');
    await enter(a, 'aaa');
    await enter(b, 'bbb');
    expect(await a.next('call-ended')).toMatchObject({ reason: 'elsewhere', session: session('aaa') });
    a.send({ t: 'call', do: 'join', session: session('aaa'), muted: false, again: true });
    expect(await a.next('call-ended')).toMatchObject({ reason: 'elsewhere' });
    a.send({ t: 'call', do: 'leave' });
    await refused(a, 'not in the call');
    await members(a, ['bbb']);
  });

  it('keeps a place for a moment when the live connection is lost, for the same person only', async () => {
    const gus = await guest('Gus');
    const a = await open({ token: owner.token }, 'aaa');
    let b = await open(gus, 'bbb');
    await enter(a, 'aaa');
    await enter(b, 'bbb');
    await b.close();
    expect((await a.next('call', (m) => m.members[1]?.away === true)).members[1]).toMatchObject({ clientId: 'bbb', session: session('bbb') });
    // Someone else with that client ID does not get what is meant for Gus.
    const thief = await open(await guest('Thief'), 'bbb');
    thief.send({ t: 'call', do: 'join', session: session('bbb'), muted: false, again: true });
    expect(await thief.next('call-ended')).toMatchObject({ reason: 'refused' });
    signal(thief, 'aaa');
    await refused(thief, 'You are not in the call', [a]);
    signal(a, 'bbb');
    await a.settle();
    await thief.settle();
    expect(thief.held('call-signal')).toEqual([]);
    await thief.close();
    b = await open(gus, 'bbb');
    await enter(b, 'bbb', { again: true });
    await a.next('call', (m) => m.members.length === 2 && !m.members[1]?.away);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await call(server, 'GET', '/api/health')).status).toBe(200);
    signal(a, 'bbb');
    await b.next('call-signal');
    // Gone for longer: out.
    await b.close();
    await members(a, ['aaa']);
  });

  it('has no ghost of somebody who reloaded', async () => {
    const gus = await guest('Gus');
    const a = await open({ token: owner.token }, 'aaa');
    const b = await open(gus, 'bbb');
    await enter(a, 'aaa');
    await enter(b, 'bbb');
    await b.close();
    const again = await open(gus, 'ddd');
    await enter(again, 'ddd');
    await members(a, ['aaa', 'ddd']);
  });

  it('ends for whoever loses access or signs out, at once', async () => {
    const a = await open({ token: owner.token }, 'aaa');
    const b = await open(await guest('Gus'), 'bbb');
    await enter(a, 'aaa');
    await enter(b, 'bbb');
    await call(server, 'PATCH', `/api/documents/${docId}/sharing`, { token: owner.token, body: { linkScope: 'prototype' } });
    expect((await a.next('call', (m) => m.members.length === 1)).members).toMatchObject([{ clientId: 'aaa' }]);
    await call(server, 'POST', '/api/auth/logout', { token: owner.token });
    expect((await a.closed).code).toBe(4401);
  });

  it('can be switched off by an owner of the file, and by nobody else', async () => {
    const editor = await signUp(server, 'Edith');
    await call(server, 'POST', `/api/documents/${docId}/members`, { token: owner.token, body: { email: editor.user.email, role: 'editor' } });
    const set = (who: Parameters<typeof call>[3], on: unknown) => call(server, 'PUT', `/api/documents/${docId}/calls`, { ...who, body: { on } });
    expect((await set({ token: editor.token }, false)).status).toBe(403);
    expect((await set({ guest: (await guest('Gus')).guestToken }, false)).status).toBe(401);
    expect((await set({}, false)).status).toBe(401);
    expect((await set({ token: owner.token }, 'no')).status).toBe(400);
    const a = await open({ token: editor.token }, 'aaa');
    await enter(a, 'aaa');
    expect(await set({ token: owner.token }, false)).toMatchObject({ status: 200, body: { on: false } });
    expect(await a.next('call-ended')).toMatchObject({ reason: 'off' });
    expect(await a.next('call', (m) => !m.on)).toMatchObject({ members: [] });
    a.send({ t: 'call', do: 'join', session: session('aaa'), muted: false });
    expect(await a.next('call-ended')).toMatchObject({ reason: 'off' });
    expect((await (await open({ token: editor.token }, 'zzz')).next('call')).on).toBe(false);
    await set({ token: owner.token }, true);
    await enter(a, 'aaa');
  });
});

describe('who may use the microphone', () => {
  it('is the app itself, and neither an embed of it, a website, nor anything else', async () => {
    const dist = tempDir();
    writeFileSync(join(dist, 'index.html'), '<!doctype html>');
    const served = await testServer({ serveDir: dist });
    try {
      const policy = async (path: string): Promise<string | null> => (await fetch(`${served.url}${path}`)).headers.get('permissions-policy');
      expect(await policy('/')).toBe('camera=(), microphone=(self), speaker-selection=(self)');
      for (const path of ['/embed/abc?mode=file', '/site/name/', '/api/me']) expect(await policy(path), path).toBe('camera=(), microphone=()');
    } finally {
      await served.stop();
      rmSync(dist, { recursive: true, force: true });
    }
  });
});

describe('servers that help people connect', () => {
  it('are none unless set', async () => {
    const a = await open({ token: owner.token }, 'aaa');
    a.send({ t: 'call', do: 'join', session: session('aaa'), muted: false });
    expect(await a.next('call-joined')).toMatchObject({ servers: [], stunPort: null });
    expect(readConfig([], {}).calls).toEqual({ servers: [], turnSecret: null, stunPort: null });
  });

  it('are read from the environment, and wrong ones refused', () => {
    const { calls } = readConfig([], { EVORA_CALL_SERVERS: 'stun:turn.example.com:3478, turns:turn.example.com:5349?transport=tcp', EVORA_TURN_SECRET: 's3cret', EVORA_STUN_PORT: '3478' });
    expect(calls).toEqual({ servers: ['stun:turn.example.com:3478', 'turns:turn.example.com:5349?transport=tcp'], turnSecret: 's3cret', stunPort: 3478 });
    for (const text of ['turn.example.com', 'https://turn.example.com', 'stun:host:99999', 'stun:user@host', 'stun:host?transport=tcp']) expect(() => parseCallServers(text, '')).toThrow('is not one');
    expect(() => readConfig([], { EVORA_CALL_SERVERS: 'turn:turn.example.com' })).toThrow('EVORA_TURN_SECRET');
    expect(() => readConfig([], { EVORA_TURN_SECRET: 'x' })).toThrow('without a turn: address');
    expect(() => readConfig([], { EVORA_STUN_PORT: '0' })).toThrow('EVORA_STUN_PORT');
  });

  it('get a name and password that end, as coturn’s use-auth-secret takes them, and never the secret', () => {
    const now = 1_800_000_000_000;
    const given = serversFor({ servers: ['stun:a.example', 'turn:a.example'], turnSecret: 's3cret', stunPort: null }, now);
    expect(given[0]).toEqual({ urls: ['stun:a.example'] });
    expect(given[1]?.username).toMatch(new RegExp(`^${now / 1000 + TURN_LIFETIME_S}:[0-9a-f]{12}$`));
    expect(given[1]?.credential).toBe(createHmac('sha1', 's3cret').update(given[1]?.username as string).digest('base64'));
    expect(JSON.stringify(given)).not.toContain('s3cret');
  });
});

describe('the STUN answerer', () => {
  const request = Buffer.from('000100002112a442000102030405060708090a0b', 'hex');

  it('tells an address as RFC 5769 has it', () => {
    const id = Buffer.from('b7e7a701bc34d686fa87dfae', 'hex');
    const asked = Buffer.concat([Buffer.from('000100002112a442', 'hex'), id]);
    expect(stunAnswer(asked, '192.0.2.1', 32853)?.subarray(20).toString('hex')).toBe('002000080001a147e112a643');
    expect(stunAnswer(asked, '::ffff:192.0.2.1', 32853)?.length).toBe(32);
    expect(stunAnswer(asked, '2001:db8:1234:5678:11:2233:4455:6677', 32853)?.subarray(20).toString('hex')).toBe('002000140002a1470113a9faa5d3f179bc25f4b5bed2b9d9');
  });

  it('answers questions only, and an address only so often', async () => {
    for (const wrong of [Buffer.alloc(0), Buffer.alloc(20), Buffer.concat([request, Buffer.alloc(4)]), Buffer.from('010100002112a442000102030405060708090a0b', 'hex')]) expect(stunAnswer(wrong, '10.0.0.1', 1)).toBeNull();
    const stun = await startStun(0);
    const socket = createSocket('udp4');
    let answers = 0;
    socket.on('message', () => answers++);
    for (let i = 0; i < ANSWERS_PER_SECOND * 6; i++) socket.send(request, stun.port, '127.0.0.1');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(answers).toBeGreaterThanOrEqual(1);
    expect(answers).toBeLessThanOrEqual(ANSWERS_PER_SECOND * 2);
    socket.close();
    await stun.close();
  });

  it('runs with the server when its port is set', async () => {
    const free = await startStun(0);
    const port = free.port;
    await free.close();
    const other = await testServer({ calls: { stunPort: port } });
    try {
      const socket = createSocket('udp4');
      const answer = new Promise<Buffer>((resolve) => socket.once('message', resolve));
      socket.send(request, port, '127.0.0.1');
      expect((await answer).readUInt16BE(0)).toBe(0x0101);
      socket.close();
      const person = await signUp(other, 'Ana');
      const { socket: live } = await TestSocket.join(other, (await newDoc(other, person.token)).id, { token: person.token }, 'aaa');
      live.send({ t: 'call', do: 'join', session: session('aaa'), muted: false });
      expect((await live.next('call-joined')).stunPort).toBe(port);
      await live.close();
    } finally {
      await other.stop();
    }
  });
});
