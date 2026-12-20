import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocInfo, Register, StoredRegister } from '../src/collab/protocol.ts';
import { call, clock, newDoc, signUp, testServer, TestSocket, type TestServer } from './testing.ts';
import { autoVersions } from './versions.ts';

/** Version history and branch extras: paging, duplicating a version, library publishing versions, archiving branches, "main has updates". */

let server: TestServer;
beforeAll(async () => {
  server = await testServer();
});
afterAll(async () => {
  await server.stop();
});

let tickMs = Date.now();
async function edit(docId: string, token: string, values: Record<string, unknown>, clientId = 'extrasclient'): Promise<number> {
  const { socket } = await TestSocket.join(server, docId, { token }, clientId);
  const ops: Register[] = Object.entries(values).map(([k, v]) => ({ k, v, c: clock((tickMs += 1000), clientId) }));
  socket.send({ t: 'ops', id: 'e1', ops });
  const ack = await socket.next('ack');
  await socket.close();
  return ack.seq;
}

async function team(name: string) {
  const owner = await signUp(server, `${name}Owner`);
  const editor = await signUp(server, `${name}Editor`);
  const viewer = await signUp(server, `${name}Viewer`);
  const doc = await newDoc(server, owner.token, `${name} file`);
  await call(server, 'POST', `/api/documents/${doc.id}/members`, { token: owner.token, body: { email: editor.user.email, role: 'editor' } });
  await call(server, 'POST', `/api/documents/${doc.id}/members`, { token: owner.token, body: { email: viewer.user.email, role: 'viewer' } });
  await edit(doc.id, owner.token, { 'n:rect:@': true, 'n:rect:type': 'RECTANGLE', 'n:rect:x': 10 });
  return { owner, editor, viewer, doc };
}

interface Version {
  id: string;
  name: string;
  createdAt: string;
}

describe('version history extras', () => {
  it('pages the list, newest first, with "before" for older ones', async () => {
    const { owner, doc } = await team('Paging');
    const realNow = autoVersions.now;
    let at = Date.now();
    autoVersions.now = () => (at += 1000);
    try {
      for (let i = 0; i < 5; i++) await call(server, 'POST', `/api/documents/${doc.id}/versions`, { token: owner.token, body: { name: `V${i}` } });
    } finally {
      autoVersions.now = realNow;
    }
    const first = (await call<Version[]>(server, 'GET', `/api/documents/${doc.id}/versions?limit=2`, { token: owner.token })).body;
    expect(first.map((v) => v.name)).toEqual(['V4', 'V3']);
    const older = (await call<Version[]>(server, 'GET', `/api/documents/${doc.id}/versions?limit=2&before=${Date.parse(first[1]?.createdAt as string)}`, { token: owner.token })).body;
    expect(older.map((v) => v.name)).toEqual(['V2', 'V1']);
    expect((await call<Version[]>(server, 'GET', `/api/documents/${doc.id}/versions`, { token: owner.token })).body.length).toBeGreaterThanOrEqual(5);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/versions?limit=2&before=soon`, { token: owner.token })).status).toBe(400);
  });

  it('duplicates a version as a new file in the workspace, for its members only', async () => {
    const { owner, editor, doc } = await team('Dup');
    const version = (await call<Version>(server, 'POST', `/api/documents/${doc.id}/versions`, { token: owner.token, body: { name: 'Approved' } })).body;
    await edit(doc.id, owner.token, { 'n:rect:x': 999 });
    const made = await call<DocInfo>(server, 'POST', `/api/documents/${doc.id}/versions/${version.id}/duplicate`, { token: owner.token });
    expect(made.status).toBe(201);
    expect(made.body.name).toBe('Dup file (Approved)');
    expect(made.body.id).not.toBe(doc.id);
    const registers = (await call<{ registers: StoredRegister[] }>(server, 'GET', `/api/documents/${made.body.id}/registers`, { token: owner.token })).body.registers;
    expect(registers.find((r) => r.k === 'n:rect:x')?.v).toBe(10);
    expect(registers.find((r) => r.k === 'd:name')?.v).toBe('Dup file (Approved)');
    // Someone invited to the file only, not to its workspace, cannot add files there.
    expect((await call(server, 'POST', `/api/documents/${doc.id}/versions/${version.id}/duplicate`, { token: editor.token })).status).toBeGreaterThanOrEqual(403);
  });

  it('records a named version when a library is published', async () => {
    const { owner, doc } = await team('Publish');
    await edit(doc.id, owner.token, { 'd:publication': { version: 2, publishedAt: new Date().toISOString(), roots: [], nodes: {}, styles: {}, variables: {}, variableCollections: {} } });
    const list = (await call<Version[]>(server, 'GET', `/api/documents/${doc.id}/versions`, { token: owner.token })).body;
    expect(list.some((v) => v.name === 'Published library version 2')).toBe(true);
  });
});

describe('branch extras', () => {
  it('archives a branch without merging (read-only), restores it, and says when main has updates', async () => {
    const { owner, editor, viewer, doc } = await team('Archive');
    const branch = (await call<{ id: string; baseSeq: number; mainSeq: number }>(server, 'POST', `/api/documents/${doc.id}/branches`, { token: editor.token, body: { name: 'Try' } })).body;
    expect(branch.mainSeq).toBe(branch.baseSeq);
    await edit(doc.id, owner.token, { 'n:rect:x': 50 });
    const info = (await call<{ branch: { mainSeq: number; baseSeq: number } }>(server, 'GET', `/api/documents/${branch.id}/branch`, { token: editor.token })).body.branch;
    expect(info.mainSeq).toBeGreaterThan(info.baseSeq);

    expect((await call(server, 'POST', `/api/documents/${branch.id}/archive`, { token: viewer.token })).status).toBe(403);
    const archived = await call<{ status: string }>(server, 'POST', `/api/documents/${branch.id}/archive`, { token: editor.token });
    expect(archived.body.status).toBe('archived');
    // Read-only while archived.
    const { socket } = await TestSocket.join(server, branch.id, { token: editor.token }, 'archclient');
    socket.send({ t: 'ops', id: 'x', ops: [{ k: 'n:rect:x', v: 1, c: clock((tickMs += 1000), 'archclient') }] });
    expect((await socket.next('rejected')).reason).toMatch(/archived/);
    await socket.close();
    expect((await call(server, 'POST', `/api/documents/${branch.id}/archive`, { token: editor.token })).status).toBe(409);
    expect((await call(server, 'POST', `/api/documents/${branch.id}/merge`, { token: owner.token, body: {} })).status).toBe(409);

    const restored = await call<{ status: string }>(server, 'POST', `/api/documents/${branch.id}/unarchive`, { token: editor.token });
    expect(restored.body.status).toBe('open');
    expect((await call(server, 'POST', `/api/documents/${branch.id}/unarchive`, { token: editor.token })).status).toBe(409);
    expect((await call(server, 'POST', `/api/documents/${doc.id}/archive`, { token: owner.token })).status).toBe(404);
  });
});
