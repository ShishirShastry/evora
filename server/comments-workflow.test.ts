import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Thread } from '../src/collab/protocol.ts';
import { call, newDoc, signUp, testServer, type TestServer } from './testing.ts';

let server: TestServer;

beforeAll(async () => {
  server = await testServer();
});

afterAll(async () => {
  await server.stop();
});

async function team(name: string) {
  const owner = await signUp(server, `${name}Owner`);
  const viewer = await signUp(server, `${name}Viewer`);
  const outsider = await signUp(server, `${name}Outsider`);
  const doc = await newDoc(server, owner.token, `${name} file`);
  await call(server, 'POST', `/api/documents/${doc.id}/members`, { token: owner.token, body: { email: viewer.user.email, role: 'viewer' } });
  const thread = (await call<Thread>(server, 'POST', `/api/documents/${doc.id}/threads`, { token: owner.token, body: { pageId: 'p', x: 1, y: 2, body: 'Look' } })).body;
  return { owner, viewer, outsider, doc, thread };
}

describe('comment reactions', () => {
  it('adds a reaction, counts people, and takes it away on a second press', async () => {
    const { owner, viewer, outsider, thread } = await team('React');
    const commentId = thread.comments[0]?.id as string;
    const first = await call<Thread>(server, 'POST', `/api/comments/${commentId}/reactions`, { token: viewer.token, body: { emoji: 'tada' } });
    expect(first.status).toBe(200);
    await call(server, 'POST', `/api/comments/${commentId}/reactions`, { token: owner.token, body: { emoji: 'tada' } });
    let listed = (await call<Thread[]>(server, 'GET', `/api/documents/${thread.docId}/threads`, { token: owner.token })).body;
    expect(listed[0]?.comments[0]?.reactions).toEqual([{ emoji: 'tada', people: [expect.objectContaining({ id: viewer.user.id }), expect.objectContaining({ id: owner.user.id })] }]);
    await call(server, 'POST', `/api/comments/${commentId}/reactions`, { token: viewer.token, body: { emoji: 'tada' } });
    listed = (await call<Thread[]>(server, 'GET', `/api/documents/${thread.docId}/threads`, { token: owner.token })).body;
    expect(listed[0]?.comments[0]?.reactions?.[0]?.people.map((p) => p.id)).toEqual([owner.user.id]);
    // Only the fixed set, and only for people who can open the file.
    expect((await call(server, 'POST', `/api/comments/${commentId}/reactions`, { token: owner.token, body: { emoji: '<script>' } })).status).toBe(400);
    expect((await call(server, 'POST', `/api/comments/${commentId}/reactions`, { token: owner.token, body: { emoji: '__proto__' } })).status).toBe(400);
    expect((await call(server, 'POST', `/api/comments/${commentId}/reactions`, { token: outsider.token, body: { emoji: 'tada' } })).status).toBeGreaterThanOrEqual(403);
  });
});

describe('read and unread', () => {
  it('keeps when each person last read a thread, and forgets it on "mark as unread"', async () => {
    const { owner, viewer, outsider, doc, thread } = await team('Read');
    expect((await call(server, 'GET', `/api/documents/${doc.id}/reads`, { token: viewer.token })).body).toEqual({});
    expect((await call(server, 'POST', `/api/threads/${thread.id}/read`, { token: viewer.token })).status).toBe(200);
    const reads = (await call<Record<string, string>>(server, 'GET', `/api/documents/${doc.id}/reads`, { token: viewer.token })).body;
    expect(Object.keys(reads)).toEqual([thread.id]);
    // Per person: the owner has read nothing.
    expect((await call(server, 'GET', `/api/documents/${doc.id}/reads`, { token: owner.token })).body).toEqual({});
    await call(server, 'DELETE', `/api/threads/${thread.id}/read`, { token: viewer.token });
    expect((await call(server, 'GET', `/api/documents/${doc.id}/reads`, { token: viewer.token })).body).toEqual({});
    expect((await call(server, 'POST', `/api/threads/${thread.id}/read`, { token: outsider.token })).status).toBeGreaterThanOrEqual(403);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/reads`)).status).toBeGreaterThanOrEqual(401);
  });
});

describe('dragging a pin', () => {
  it('moves it and attaches it to another layer, by its author or an editor only', async () => {
    const { owner, viewer, thread } = await team('Drag');
    const moved = await call<Thread>(server, 'PATCH', `/api/threads/${thread.id}`, { token: owner.token, body: { x: 5, y: 6, nodeId: 'card' } });
    expect(moved.body).toMatchObject({ x: 5, y: 6, nodeId: 'card' });
    const detached = await call<Thread>(server, 'PATCH', `/api/threads/${thread.id}`, { token: owner.token, body: { x: 50, y: 60, nodeId: null } });
    expect(detached.body).toMatchObject({ x: 50, y: 60, nodeId: null });
    expect((await call(server, 'PATCH', `/api/threads/${thread.id}`, { token: owner.token, body: { nodeId: 'x' } })).status).toBe(400);
    expect((await call(server, 'PATCH', `/api/threads/${thread.id}`, { token: viewer.token, body: { x: 1, y: 1, nodeId: null } })).status).toBe(403);
  });
});
