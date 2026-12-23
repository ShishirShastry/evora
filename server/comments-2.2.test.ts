/** Comments in 2.2: on an area, more reactions, what to be told of a file, and what a prototype-only link gives of them. */
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMMENT_AREA_MAX, type Notification, type Thread } from '../src/collab/protocol.ts';
import { EMOJI_GROUPS } from '../src/collab/emoji.ts';
import { Store } from './store.ts';
import { call, clock, newDoc, signUp, tempDir, testServer, TestSocket, type RequestOptions, type TestServer } from './testing.ts';

let server: TestServer;
beforeAll(async () => {
  server = await testServer();
});
afterAll(async () => {
  await server.stop();
});

async function team(name: string) {
  const [owner, editor, viewer, outsider] = await Promise.all(['Owner', 'Editor', 'Viewer', 'Outsider'].map((role) => signUp(server, `${name}${role}`)));
  const doc = await newDoc(server, owner!.token, `${name} file`);
  for (const [who, role] of [[editor!, 'editor'], [viewer!, 'viewer']] as const) await call(server, 'POST', `/api/documents/${doc.id}/members`, { token: owner!.token, body: { email: who.user.email, role } });
  return { owner: owner!, editor: editor!, viewer: viewer!, outsider: outsider!, doc };
}
const start = (docId: string, who: RequestOptions, body: Record<string, unknown> = {}) => call<Thread>(server, 'POST', `/api/documents/${docId}/threads`, { ...who, body: { pageId: 'p', x: 1, y: 2, body: 'Here', ...body } });
const notes = async (token: string): Promise<string[]> => (await call<Notification[]>(server, 'GET', '/api/notifications', { token })).body.filter((note) => note.threadId).map((note) => `${note.kind}: ${note.text}`);

describe('a comment on an area', () => {
  it('keeps its size, and is moved and resized only by its author or an editor', async () => {
    const { owner, editor, viewer, outsider, doc } = await team('Area');
    const made = await start(doc.id, { token: owner.token }, { width: 120, height: 40.5 });
    expect(made).toMatchObject({ status: 201, body: { x: 1, y: 2, width: 120, height: 40.5 } });
    const path = `/api/threads/${made.body.id}`;
    expect((await call(server, 'PATCH', path, { token: viewer.token, body: { width: 5, height: 5 } })).status).toBe(403);
    expect((await call(server, 'PATCH', path, { token: outsider.token, body: { width: 5, height: 5 } })).status).toBe(403);
    // Moved by an app that knows no areas, it keeps its size; answered or resolved too.
    expect((await call(server, 'PATCH', path, { token: editor.token, body: { x: 9, y: 9 } })).body).toMatchObject({ x: 9, width: 120, height: 40.5 });
    expect((await call(server, 'PATCH', path, { token: editor.token, body: { width: 10, height: 20 } })).body).toMatchObject({ x: 9, width: 10, height: 20 });
    expect((await call(server, 'PATCH', path, { token: viewer.token, body: { resolved: true } })).body).toMatchObject({ width: 10, resolved: true });
    const pin = await call(server, 'PATCH', path, { token: editor.token, body: { width: null, height: null } });
    expect(pin.body).not.toHaveProperty('width');
    expect((await start(doc.id, { token: owner.token })).body).not.toHaveProperty('width');
  });

  it('refuses sizes that are none', async () => {
    const { owner, doc } = await team('Bad');
    for (const size of [{ width: 10 }, { height: 10 }, { width: 0, height: 10 }, { width: -4, height: 10 }, { width: '10', height: 10 }, { width: null, height: 10 }, { width: COMMENT_AREA_MAX + 1, height: 10 }])
      expect((await start(doc.id, { token: owner.token }, size)).status, JSON.stringify(size)).toBe(400);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/threads`, { token: owner.token })).body).toEqual([]);
  });

  it('is added to a database made before there were areas', () => {
    const dir = tempDir();
    new Store(dir).close();
    const file = join(dir, 'evora.db');
    const db = new DatabaseSync(file);
    db.exec(`ALTER TABLE threads DROP COLUMN width; ALTER TABLE threads DROP COLUMN height; DROP TABLE notify_levels;`);
    db.close();
    const store = new Store(dir);
    expect(store.all<{ name: string }>(`PRAGMA table_info(threads)`).map((column) => column.name)).toEqual(expect.arrayContaining(['width', 'height']));
    store.close();
  });
});

describe('reactions', () => {
  it('may be any emoji of the list, and nothing else, up to a number for one comment', async () => {
    const { owner, outsider, doc } = await team('Emoji');
    const comment = (await start(doc.id, { token: owner.token })).body.comments[0]!.id;
    const react = (emoji: unknown, token = owner.token) => call<Thread>(server, 'POST', `/api/comments/${comment}/reactions`, { token, body: { emoji } });
    const parrot = '\u{1F99C}';
    expect((await react(parrot)).body.comments[0]!.reactions).toMatchObject([{ emoji: parrot, people: [{ id: owner.user.id }] }]);
    expect((await react('tada')).status).toBe(200);
    for (const bad of ['\u{1F389}', 'a', '<b>', `${parrot}${parrot}`, 'constructor', 5]) expect((await react(bad)).status, String(bad)).toBe(400);
    expect((await react(parrot, outsider.token)).status).toBe(403);
    const codes = EMOJI_GROUPS.flatMap((group) => group.entries.map((entry) => entry.code)).filter((code) => code !== parrot && code !== 'tada');
    for (const code of codes.slice(0, 48)) expect((await react(code)).status).toBe(200);
    expect((await react(codes[48])).status).toBe(409);
    // One that is there can still be taken away.
    expect((await react(parrot)).status).toBe(200);
    expect((await react(codes[48])).status).toBe(200);
  });
});

describe('what someone is told of a file', () => {
  it('is mentions and answers until they choose everything or nothing', async () => {
    const { owner, editor, viewer, outsider, doc } = await team('Level');
    const path = `/api/documents/${doc.id}/notify`;
    expect((await call(server, 'GET', path, { token: editor.token })).body).toEqual({ level: 'mentions', chosen: false });
    expect((await call(server, 'PUT', path, { token: editor.token, body: { level: 'all' } })).body).toEqual({ level: 'all', chosen: true });
    await call(server, 'PUT', path, { token: owner.token, body: { level: 'none' } });
    // Each has their own.
    expect((await call(server, 'GET', path, { token: viewer.token })).body.level).toBe('mentions');
    expect((await call(server, 'PUT', path, { token: editor.token, body: { level: 'loud' } })).status).toBe(400);
    expect((await call(server, 'PUT', path, { token: outsider.token, body: { level: 'all' } })).status).toBe(403);

    const thread = (await start(doc.id, { token: owner.token }, { body: 'First' })).body;
    await call(server, 'POST', `/api/threads/${thread.id}/comments`, { token: viewer.token, body: { body: `Second @[O](${owner.user.id})` } });
    await call(server, 'POST', `/api/threads/${thread.id}/comments`, { token: owner.token, body: { body: 'Third' } });
    await call(server, 'PATCH', `/api/comments/${thread.comments[0]!.id}`, { token: owner.token, body: { body: 'First, edited' } });
    expect(await notes(editor.token)).toEqual(['comment: Third', 'comment: Second @O', 'comment: First']);
    expect(await notes(owner.token)).toEqual([]);
    expect(await notes(viewer.token)).toEqual(['reply: Third']);

    // Whoever can no longer open the file is told nothing more of it.
    await call(server, 'DELETE', `/api/documents/${doc.id}/members/${editor.user.id}`, { token: owner.token });
    await start(doc.id, { token: owner.token }, { body: 'Without the editor' });
    expect(await notes(editor.token)).not.toContain('comment: Without the editor');
  });

  it('is not everything for someone whose link opens only the prototype by now', async () => {
    const { owner, outsider, doc } = await team('Narrowed');
    await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess: 'view' } });
    const path = `/api/documents/${doc.id}/notify`;
    expect((await call(server, 'PUT', path, { token: outsider.token, body: { level: 'all' } })).status).toBe(200);
    await start(doc.id, { token: owner.token }, { body: 'For all' });
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { linkScope: 'prototype' } });
    await start(doc.id, { token: owner.token }, { body: 'Between us' });
    expect(await notes(outsider.token)).toEqual(['comment: For all']);
    expect((await call(server, 'GET', path, { token: outsider.token })).status).toBe(403);
  });
});

describe('comments with a prototype-only link', () => {
  const layer = (id: string, values: Record<string, unknown>) => Object.entries({ ...values, '@': true }).map(([prop, v]) => ({ k: `n:${id}:${prop}`, v, c: clock(1000, 'seed') }));
  const PROTOTYPE = [
    ...layer('open', { type: 'PAGE', parentId: null, order: 'a0', flows: [{ id: 'f', name: 'Main', startId: 'home' }] }),
    ...layer('home', { type: 'FRAME', parentId: 'open', order: 'a0' }),
    ...layer('closed', { type: 'PAGE', parentId: null, order: 'a1' }),
    ...layer('plan', { type: 'FRAME', parentId: 'closed', order: 'a0' }),
  ];

  it('are those the person takes part in, on what the prototype reaches, without IDs of the rest or addresses', async () => {
    const owner = await signUp(server, 'olga@studio.example');
    const doc = await newDoc(server, owner.token, 'Proto', PROTOTYPE);
    await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess: 'view' } });
    await call(server, 'PATCH', `/api/documents/${doc.id}/sharing`, { token: owner.token, body: { linkScope: 'prototype' } });
    const guest = (await call(server, 'POST', '/api/guests', { body: { name: 'Visitor' } })).body.guestToken as string;
    const theirs = (await start(doc.id, { token: owner.token }, { pageId: 'open', nodeId: 'home', body: 'Between us' })).body;
    const mine = (await start(doc.id, { guest }, { pageId: 'open', nodeId: 'home', body: 'Nice', width: 30, height: 20 })).body;
    const list = async (query = ''): Promise<Thread[]> => (await call<Thread[]>(server, 'GET', `/api/documents/${doc.id}/threads${query}`, { guest })).body;
    expect((await list()).map((thread) => thread.id)).toEqual([mine.id]);

    // Nothing can be done with a thread they have no part in, even by its ID.
    const comment = theirs.comments[0]!.id;
    for (const [method, path, body] of [
      ['POST', `/api/threads/${theirs.id}/comments`, { body: 'Let me in' }],
      ['PATCH', `/api/threads/${theirs.id}`, { resolved: true }],
      ['DELETE', `/api/threads/${theirs.id}`, undefined],
      ['POST', `/api/threads/${theirs.id}/read`, undefined],
      ['POST', `/api/comments/${comment}/reactions`, { emoji: 'tada' }],
      ['PATCH', `/api/comments/${comment}`, { body: 'Mine now' }],
    ] as const)
      expect((await call(server, method, path, { guest, body })).status, `${method} ${path}`).toBe(404);
    expect((await list()).map((thread) => thread.id)).toEqual([mine.id]);

    // An answer comes, live too, without the address its author has as a name.
    const watching = await TestSocket.join(server, doc.id, { guestToken: guest }, 'watching');
    await call(server, 'POST', `/api/threads/${mine.id}/comments`, { token: owner.token, body: { body: `Thanks, says @[olga@studio.example](${owner.user.id})` } });
    const told = await watching.socket.next('comment');
    for (const answer of [told.event, await list()]) {
      expect(JSON.stringify(answer)).toContain('Thanks');
      expect(JSON.stringify(answer)).not.toContain('studio.example');
    }
    expect((await call(server, 'GET', `/api/documents/${doc.id}/members`, { guest })).status).toBe(403);
    expect((await call(server, 'PATCH', `/api/threads/${mine.id}`, { guest, body: { resolved: true } })).body).toMatchObject({ resolved: true, nodeId: 'home', width: 30 });

    // Moved to a layer out of reach, it is gone for them, and the layer's ID is not told.
    server.store.run(`UPDATE threads SET page_id = 'closed' WHERE id = ?`, mine.id);
    await call(server, 'PATCH', `/api/threads/${mine.id}`, { token: owner.token, body: { x: 5, y: 5, nodeId: 'plan' } });
    expect((await watching.socket.next('comment', (message) => message.event.kind === 'deleted')).event).toEqual({ kind: 'deleted', threadId: mine.id });
    expect(await list()).toEqual([]);
    const answered = (await call(server, 'POST', `/api/threads/${mine.id}/comments`, { guest, body: { body: 'Still there?' } })).body;
    expect(answered).toMatchObject({ pageId: '', nodeId: null });
    // Shown from that frame, the prototype reaches it.
    expect(await list('?start=plan')).toMatchObject([{ id: mine.id, pageId: 'closed', nodeId: 'plan' }]);
    watching.socket.ws.close();
  });
});
