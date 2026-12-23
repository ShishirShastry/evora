/**
 * Sharing controls (server/sharing.ts): prototype-only links, link passwords
 * and expiry, embeds, requests for access, transferring ownership, and files
 * whose viewers may not copy, export or use Dev Mode.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanOrigins, frameAncestors, UNLOCK_FAILURES_PER_PERSON } from './sharing.ts';
import { call, clock, newDoc, personalWorkspace, signUp, tempDir, testServer, TestSocket, type TestServer } from './testing.ts';

let server: TestServer;

beforeAll(async () => {
  const dist = join(tempDir(), 'dist');
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Evora</title>');
  server = await testServer({ serveDir: dist });
});

afterAll(async () => {
  await server.stop();
});

const PAGE = [
  { k: 'n:page1:@', v: true, c: clock(1000, 'seed') },
  { k: 'n:page1:type', v: 'PAGE', c: clock(1000, 'seed', 1) },
];

async function guest(name = 'Guest'): Promise<string> {
  return (await call(server, 'POST', '/api/guests', { body: { name } })).body.guestToken as string;
}

async function sharedFile(name: string, linkAccess: 'view' | 'edit' = 'view') {
  const owner = await signUp(server, 'Owner');
  const doc = await newDoc(server, owner.token, name, PAGE);
  await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess } });
  return { owner, doc };
}

describe('prototype-only links', () => {
  it('lets someone with the link read what the prototype needs, and nothing else', async () => {
    const { owner, doc } = await sharedFile('Proto');
    const set = await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { linkScope: 'prototype' } });
    expect(set.status).toBe(200);
    expect(set.body.settings.linkScope).toBe('prototype');
    const g = await guest();
    const outsider = await signUp(server, 'Outsider');
    for (const who of [{ guest: g }, { token: outsider.token }]) {
      expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, who)).status).toBe(200);
      expect((await call(server, 'GET', `/api/documents/${doc.id}`, who)).status).toBe(200);
      expect((await call(server, 'GET', `/api/documents/${doc.id}/sharing`, who)).body).toMatchObject({ scope: 'prototype', canManage: false, settings: null });
      expect((await call(server, 'POST', `/api/documents/${doc.id}/threads`, { ...who, body: { pageId: 'page1', x: 1, y: 1, body: 'Nice flow' } })).status).toBe(201);
      for (const path of [`/api/documents/${doc.id}/versions`, `/api/v1/files/${doc.id}`, `/api/v1/images/${doc.id}?ids=page1`, `/api/documents/${doc.id}/library`]) {
        const refused = await call(server, 'GET', path, who);
        expect([401, 403], path).toContain(refused.status);
      }
    }
    const copy = await call(server, 'POST', `/api/documents/${doc.id}/duplicate`, { token: outsider.token, body: {} });
    expect(copy.status).toBe(403);
    expect(copy.body.error).toBe('This link opens the prototype only');
    // Signed in, the developer API says why.
    expect((await call(server, 'GET', `/api/v1/files/${doc.id}`, { token: outsider.token })).body.error).toBe('This link opens the prototype only');
    // A member of the file opens the whole file, whatever the link says.
    const member = await signUp(server, 'Member');
    await call(server, 'POST', `/api/documents/${doc.id}/members`, { token: owner.token, body: { email: member.user.email, role: 'viewer' } });
    expect((await call(server, 'GET', `/api/documents/${doc.id}/sharing`, { token: member.token })).body.scope).toBe('file');
    expect((await call(server, 'GET', `/api/documents/${doc.id}/versions`, { token: member.token })).status).toBe(200);
    // A link that lets anyone edit opens the file.
    await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess: 'edit' } });
    expect((await call(server, 'GET', `/api/documents/${doc.id}/versions`, { guest: g })).status).toBe(200);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/link`)).body.scope).toBe('file');
  }, 30_000);
});

describe('what a prototype-only link downloads', () => {
  const layer = (id: string, values: Record<string, unknown>, at = 1000) => Object.entries({ ...values, '@': true }).map(([prop, v]) => ({ k: `n:${id}:${prop}`, v, c: clock(at, 'editor') }));

  it('is what the prototype can reach, also while watching: a page comes when a connection leads to it, comments of others never do', async () => {
    const { owner, doc } = await sharedFile('Reach');
    const editor = await TestSocket.join(server, doc.id, { token: owner.token }, 'editor');
    let batch = 0;
    const change = async (ops: unknown[]): Promise<void> => {
      const id = `b${++batch}`;
      editor.socket.send({ t: 'ops', id, ops });
      await editor.socket.next('ack', (message) => message.id === id);
    };
    await change([
      ...layer('open', { type: 'PAGE', name: 'Open', parentId: null, order: 'a0', flows: [{ id: 'f', name: 'Main', startId: 'home' }] }),
      ...layer('home', { type: 'FRAME', name: 'Home', parentId: 'open', order: 'a0' }),
      ...layer('closed', { type: 'PAGE', name: 'Closed page', parentId: null, order: 'a1' }),
      ...layer('plan', { type: 'FRAME', name: 'Secret plan', parentId: 'closed', order: 'a0' }),
    ]);
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { linkScope: 'prototype' } });
    const g = await guest();
    const read = async (query = ''): Promise<string> => JSON.stringify((await call(server, 'GET', `/api/documents/${doc.id}/registers${query}`, { guest: g })).body);
    expect(await read()).toContain('Home');
    expect(await read()).not.toMatch(/Secret|Closed|plan/);
    expect(await read('?start=home')).not.toMatch(/Secret|Closed|plan/);
    expect(await read('?start=plan')).toContain('Secret plan');

    // Comments: only the threads the guest wrote in.
    const thread = (who: { token?: string; guest?: string }, body: string) => call(server, 'POST', `/api/documents/${doc.id}/threads`, { ...who, body: { pageId: 'open', x: 1, y: 1, body } });
    await thread({ token: owner.token }, 'Between us');
    const mine = await thread({ guest: g }, 'Nice flow');
    expect((await call(server, 'GET', `/api/documents/${doc.id}/threads`, { guest: g })).body.map((entry: { id: string }) => entry.id)).toEqual([mine.body.id]);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/threads`, { token: owner.token })).body).toHaveLength(2);

    const watching = await TestSocket.join(server, doc.id, { guestToken: g }, 'watching');
    expect(JSON.stringify(watching.welcome)).not.toMatch(/Secret|Closed|plan/);
    await change([{ k: 'n:plan:name', v: 'Secret plan 2', c: clock(2000, 'editor') }]);
    editor.socket.send({ t: 'presence', presence: { pageId: 'closed', cursor: { x: 1, y: 1 }, selection: ['plan'], viewport: null } });
    await thread({ token: owner.token }, 'Still between us');
    await call(server, 'POST', `/api/threads/${mine.body.id}/comments`, { token: owner.token, body: { body: 'Thanks' } });
    await change([{ k: 'n:home:name', v: 'Start', c: clock(2001, 'editor') }]);
    expect((await watching.socket.next('ops')).ops).toMatchObject([{ k: 'n:home:name', v: 'Start' }]);
    await watching.socket.settle();
    expect(watching.socket.held('presence')).toEqual([]);
    expect(watching.socket.held('comment')).toMatchObject([{ event: { thread: { id: mine.body.id } } }]);

    await change([{ k: 'n:home:reactions', v: [{ id: 'r', actions: [{ type: 'NAVIGATE', destinationId: 'plan' }] }], c: clock(2002, 'editor') }]);
    const came = (await watching.socket.next('ops')).ops.map((op) => op.k);
    expect(came).toEqual(expect.arrayContaining(['n:home:reactions', 'n:plan:name', 'n:closed:@']));

    // The link opens the file again: the connection is made again, and has everything.
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { linkScope: 'file' } });
    expect((await watching.socket.closed).code).toBe(1012);
    editor.socket.ws.close();
  }, 30_000);
});

describe('speaker notes', () => {
  const notes = (v: string, at: number) => ({ k: 'n:slide1:slideNotes', v, c: clock(at, 'editor') });
  const keys = (registers: readonly { k: string }[]): string[] => registers.map((register) => register.k);

  it('stay with those who can open the file: a prototype-only link does not get them', async () => {
    const { owner, doc } = await sharedFile('Deck');
    const editor = await TestSocket.join(server, doc.id, { token: owner.token }, 'editor');
    editor.socket.send({ t: 'ops', id: 1, ops: [{ k: 'n:slide1:@', v: true, c: clock(2000, 'editor') }, notes('First secret', 2001)] });
    await editor.socket.next('ack');

    // Someone who can view the file reads them.
    const g = await guest();
    expect(keys((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { guest: g })).body.registers)).toContain('n:slide1:slideNotes');

    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { linkScope: 'prototype' } });
    const read = await call(server, 'GET', `/api/documents/${doc.id}/registers`, { guest: g });
    expect(keys(read.body.registers)).toContain('n:slide1:@');
    expect(JSON.stringify(read.body)).not.toContain('First secret');
    expect(JSON.stringify((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { token: owner.token })).body)).toContain('First secret');

    // Nor over a live connection: neither what is there, nor what is written while connected.
    const audience = await TestSocket.join(server, doc.id, { guestToken: g }, 'audience');
    expect(keys(audience.welcome.registers)).not.toContain('n:slide1:slideNotes');
    editor.socket.send({ t: 'ops', id: 2, ops: [notes('Second secret', 3000), { k: 'n:slide1:name', v: 'Welcome', c: clock(3001, 'editor') }] });
    const heard = await audience.socket.next('ops');
    expect(keys(heard.ops)).toEqual(['n:slide1:name']);
    audience.socket.ws.close();
    editor.socket.ws.close();
  }, 30_000);
});

describe('link passwords', () => {
  it('keeps a hash, lets in whoever gives the password, limits wrong attempts, and locks out again with a new password', async () => {
    const { owner, doc } = await sharedFile('Locked');
    expect((await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { password: 'abc' } })).status).toBe(400);
    const set = await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { password: 'open sesame' } });
    expect(set.body.settings.hasPassword).toBe(true);
    expect(JSON.stringify(set.body)).not.toContain('open sesame');
    const row = server.store.one<{ password_hash: string }>(`SELECT password_hash FROM share_settings WHERE doc_id = ?`, doc.id);
    expect(row?.password_hash).toBeTruthy();
    expect(row?.password_hash).not.toContain('open sesame');

    const g = await guest();
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { guest: g })).status).toBe(403);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/link`, { guest: g })).body).toEqual({ available: true, passwordRequired: true, unlocked: false, expired: false, scope: 'file' });
    expect((await call(server, 'POST', `/api/documents/${doc.id}/unlock`, { body: { password: 'open sesame' } })).status).toBe(401);
    expect((await call(server, 'POST', `/api/documents/${doc.id}/unlock`, { guest: g, body: { password: 'wrong' } })).status).toBe(403);
    expect((await call(server, 'POST', `/api/documents/${doc.id}/unlock`, { guest: g, body: { password: 'open sesame' } })).body).toEqual({ ok: true });
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { guest: g })).status).toBe(200);
    // The owner never needs it.
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { token: owner.token })).status).toBe(200);

    // Wrong attempts are limited per person: even the right password waits.
    const other = await guest('Guesser');
    for (let i = 0; i < UNLOCK_FAILURES_PER_PERSON; i++) expect((await call(server, 'POST', `/api/documents/${doc.id}/unlock`, { guest: other, body: { password: `no${i}` } })).status).toBe(403);
    expect((await call(server, 'POST', `/api/documents/${doc.id}/unlock`, { guest: other, body: { password: 'open sesame' } })).status).toBe(429);

    // A new password: the guest let in before gives it again.
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { password: 'new secret' } });
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { guest: g })).status).toBe(403);
    // No password: the link works for anyone again.
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { password: null } });
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { guest: g })).status).toBe(200);
    expect((await call(server, 'POST', `/api/documents/${doc.id}/unlock`, { guest: g, body: { password: 'x' } })).status).toBe(400);
  }, 60_000);

  it('closes the live connection of someone let in by the link when a password is set', async () => {
    const { owner, doc } = await sharedFile('Live lock');
    const g = await guest();
    const { socket } = await TestSocket.join(server, doc.id, { guestToken: g }, 'guest-client');
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { password: 'lock it now' } });
    const closed = await socket.closed;
    expect(closed.code).toBeGreaterThanOrEqual(4000);
  }, 30_000);
});

describe('link expiry', () => {
  it('stops the link at its time, and refuses a time in the past', async () => {
    const { owner, doc } = await sharedFile('Soon gone');
    expect((await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { expiresAt: '2001-01-01T00:00:00Z' } })).status).toBe(400);
    expect((await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { expiresAt: 'soon' } })).status).toBe(400);
    const at = new Date(Date.now() + 600).toISOString();
    expect((await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { expiresAt: at } })).body.settings.expiresAt).toBe(at);
    const g = await guest();
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { guest: g })).status).toBe(200);
    const { socket } = await TestSocket.join(server, doc.id, { guestToken: g }, 'expiring');
    const closed = await socket.closed;
    expect(closed.code).toBeGreaterThanOrEqual(4000);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { guest: g })).status).toBe(403);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/link`, { guest: g })).body.expired).toBe(true);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { token: owner.token })).status).toBe(200);
    // No expiry: open again.
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { expiresAt: null } });
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { guest: g })).status).toBe(200);
  }, 30_000);
});

describe('embeds', () => {
  it('lets only the allowed sites frame /embed/<id>, and nothing else of the app', async () => {
    const { owner, doc } = await sharedFile('Embedded');
    expect((await call(server, 'GET', `/api/embed/${doc.id}`)).body).toEqual({ embed: false });
    const off = await fetch(`${server.url}/embed/${doc.id}?mode=prototype`);
    expect(off.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(off.headers.get('x-frame-options')).toBe('DENY');

    expect((await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { embedOrigins: ['javascript:alert(1)'] } })).status).toBe(400);
    const set = await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { embed: 'listed', embedOrigins: ['https://Blog.example.com/', 'http://localhost:3000'] } });
    expect(set.body.settings.embedOrigins).toEqual(['https://blog.example.com', 'http://localhost:3000']);
    expect((await call(server, 'GET', `/api/embed/${doc.id}`)).body).toEqual({ embed: true });
    const listed = await fetch(`${server.url}/embed/${doc.id}?mode=file`);
    expect(listed.status).toBe(200);
    expect(listed.headers.get('content-security-policy')).toContain("frame-ancestors 'self' https://blog.example.com http://localhost:3000");
    expect(listed.headers.get('x-frame-options')).toBeNull();
    // The rest of the app is never framed.
    expect((await fetch(`${server.url}/`)).headers.get('content-security-policy')).toContain("frame-ancestors 'none'");

    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { embed: 'any' } });
    expect(frameAncestors(server.store, `/embed/${doc.id}`)).toBe('*');
    // With the link off, nobody frames it.
    await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess: 'none' } });
    expect(frameAncestors(server.store, `/embed/${doc.id}`)).toBe("'none'");
    expect(frameAncestors(server.store, '/embed/../etc')).toBe("'none'");
  }, 30_000);

  it('reads origin lists strictly', () => {
    expect(cleanOrigins(['https://a.example', 'https://a.example/'])).toEqual(['https://a.example']);
    expect(typeof cleanOrigins(['https://a.example/path'])).toBe('string');
    expect(typeof cleanOrigins(['https://a.example; script-src *'])).toBe('string');
    expect(typeof cleanOrigins('https://a.example')).toBe('string');
  });
});

describe('requests for access', () => {
  it('tells the owner, who grants or denies, and tells the person asking', async () => {
    const owner = await signUp(server, 'Owner');
    const doc = await newDoc(server, owner.token, 'Private', PAGE);
    const asker = await signUp(server, 'Asker');
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { token: asker.token })).status).toBe(403);
    expect((await call(server, 'POST', `/api/documents/${doc.id}/access-requests`, { guest: await guest(), body: {} })).status).toBe(401);
    expect((await call(server, 'POST', `/api/documents/nope/access-requests`, { token: asker.token, body: {} })).status).toBe(404);
    const asked = await call(server, 'POST', `/api/documents/${doc.id}/access-requests`, { token: asker.token, body: { role: 'editor', message: 'For the review' } });
    expect(asked.status).toBe(201);
    expect(asked.body).toMatchObject({ role: 'editor', status: 'pending' });
    // Asking again keeps one request.
    await call(server, 'POST', `/api/documents/${doc.id}/access-requests`, { token: asker.token, body: { role: 'editor', message: 'Again' } });
    const notes = (await call(server, 'GET', '/api/notifications', { token: owner.token })).body;
    expect(notes.filter((n: { kind: string }) => n.kind === 'access-request')).toHaveLength(2);
    expect(notes[0]).toMatchObject({ kind: 'access-request', docId: doc.id, from: { id: asker.user.id } });
    const list = await call(server, 'GET', `/api/documents/${doc.id}/access-requests`, { token: owner.token });
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id: asked.body.id, role: 'editor', message: 'Again', user: { id: asker.user.id, email: asker.user.email } });
    // The person asking cannot answer their own request.
    expect((await call(server, 'POST', `/api/access-requests/${asked.body.id}/grant`, { token: asker.token, body: {} })).status).toBe(403);
    // Granted as a viewer, not the editor asked for.
    const granted = await call(server, 'POST', `/api/access-requests/${asked.body.id}/grant`, { token: owner.token, body: { role: 'viewer' } });
    expect(granted.body).toMatchObject({ status: 'granted', role: 'viewer' });
    expect((await call(server, 'GET', `/api/documents/${doc.id}`, { token: asker.token })).body.role).toBe('viewer');
    expect((await call(server, 'POST', `/api/access-requests/${asked.body.id}/deny`, { token: owner.token })).status).toBe(409);
    const told = (await call(server, 'GET', '/api/notifications', { token: asker.token })).body;
    expect(told[0]).toMatchObject({ kind: 'access-granted', docId: doc.id });
    // Already a viewer: asking to view again is refused; asking to edit, then denied.
    expect((await call(server, 'POST', `/api/documents/${doc.id}/access-requests`, { token: asker.token, body: { role: 'viewer' } })).status).toBe(409);
    const again = await call(server, 'POST', `/api/documents/${doc.id}/access-requests`, { token: asker.token, body: { role: 'editor' } });
    expect((await call(server, 'POST', `/api/access-requests/${again.body.id}/deny`, { token: owner.token })).body.status).toBe('denied');
    expect((await call(server, 'GET', '/api/notifications', { token: asker.token })).body[0].kind).toBe('access-denied');
    expect((await call(server, 'GET', `/api/documents/${doc.id}`, { token: asker.token })).body.role).toBe('viewer');
    expect((await call(server, 'GET', `/api/documents/${doc.id}/access-requests`, { token: asker.token })).status).toBe(403);
  }, 30_000);
});

describe('transferring ownership', () => {
  it('makes a member the owner and the former owner an editor; only an owner may', async () => {
    const owner = await signUp(server, 'Owner');
    const doc = await newDoc(server, owner.token, 'Handover', PAGE);
    const next = await signUp(server, 'Next');
    const stranger = await signUp(server, 'Stranger');
    const workspace = await personalWorkspace(server, owner.token);
    await call(server, 'POST', `/api/workspaces/${workspace}/members`, { token: owner.token, body: { email: next.user.email, role: 'editor' } });
    expect((await call(server, 'POST', `/api/documents/${doc.id}/transfer`, { token: next.token, body: { userId: next.user.id } })).status).toBe(403);
    expect((await call(server, 'POST', `/api/documents/${doc.id}/transfer`, { token: owner.token, body: { userId: stranger.user.id } })).status).toBe(400);
    expect((await call(server, 'POST', `/api/documents/${doc.id}/transfer`, { token: owner.token, body: {} })).status).toBe(400);
    const moved = await call(server, 'POST', `/api/documents/${doc.id}/transfer`, { token: owner.token, body: { userId: next.user.id } });
    expect(moved.status).toBe(200);
    expect(moved.body.owner.id).toBe(next.user.id);
    const members = (await call(server, 'GET', `/api/documents/${doc.id}/members`, { token: next.token })).body.members;
    expect(members.map((m: { user: { id: string }; role: string }) => [m.user.id, m.role]).sort()).toEqual([[owner.user.id, 'editor'], [next.user.id, 'owner']].sort());
    expect((await call(server, 'GET', '/api/notifications', { token: next.token })).body[0]).toMatchObject({ kind: 'ownership', docId: doc.id });
    expect((await call(server, 'POST', `/api/documents/${doc.id}/transfer`, { token: next.token, body: { userId: next.user.id } })).status).toBe(409);
  }, 30_000);
});

describe('viewers who may not copy, export or use Dev Mode', () => {
  it('refuses the developer API, exports and copies to viewers, not to editors', async () => {
    const owner = await signUp(server, 'Owner');
    const doc = await newDoc(server, owner.token, 'No copies', PAGE);
    const viewer = await signUp(server, 'Viewer');
    const editor = await signUp(server, 'Editor');
    await call(server, 'POST', `/api/documents/${doc.id}/members`, { token: owner.token, body: { email: viewer.user.email, role: 'viewer' } });
    await call(server, 'POST', `/api/documents/${doc.id}/members`, { token: owner.token, body: { email: editor.user.email, role: 'editor' } });
    expect((await call(server, 'GET', `/api/v1/files/${doc.id}`, { token: viewer.token })).status).not.toBe(403);
    expect((await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: viewer.token, body: { restrictViewers: false } })).status).toBe(403);
    expect((await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { restrictViewers: 'yes' } })).status).toBe(400);
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { restrictViewers: true } });
    expect((await call(server, 'GET', `/api/documents/${doc.id}/sharing`, { token: viewer.token })).body).toMatchObject({ copyRestricted: true, scope: 'file' });
    expect((await call(server, 'GET', `/api/documents/${doc.id}/sharing`, { token: editor.token })).body).toMatchObject({ copyRestricted: false, canManage: true });
    const pat = (await call(server, 'POST', '/api/me/tokens', { token: viewer.token, body: { name: 'Script', scopes: ['read'] } })).body.token as string;
    for (const path of [`/api/v1/files/${doc.id}`, `/api/v1/files/${doc.id}/nodes?ids=page1`, `/api/v1/images/${doc.id}?ids=page1`]) {
      expect((await call(server, 'GET', path, { token: viewer.token })).status, path).toBe(403);
      expect((await call(server, 'GET', path, { headers: { 'X-Evora-Token': pat } })).status, path).toBe(403);
    }
    expect((await call(server, 'POST', `/api/documents/${doc.id}/duplicate`, { token: viewer.token, body: {} })).status).toBe(403);
    // Viewing goes on.
    expect((await call(server, 'GET', `/api/documents/${doc.id}/registers`, { token: viewer.token })).status).toBe(200);
    expect((await call(server, 'GET', `/api/v1/files/${doc.id}`, { token: editor.token })).status).not.toBe(403);
  }, 30_000);
});
