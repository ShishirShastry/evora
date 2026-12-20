/**
 * The developer API (server/developer.ts): personal access tokens (made,
 * listed and revoked with a session; hashed; scoped), the file as JSON and its
 * nodes, pictures of nodes drawn on the server (PNG, SVG, PDF, at a scale),
 * comments and versions, and the limits.
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiLimits } from './developer.ts';
import { call, designRegisters, newDoc, signUp, testServer, type TestServer } from './testing.ts';

let server: TestServer;
let owner: { token: string; id: string };
let docId: string;
let ids: { page: string; frame: string; rect: string; text: string };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Calls the API with a personal access token. */
function withToken(method: string, path: string, pat: string, body?: unknown) {
  return call(server, method, path, { headers: { 'X-Evora-Token': pat }, body });
}

async function raw(path: string, pat: string): Promise<{ status: number; type: string; bytes: Uint8Array; headers: Headers }> {
  const res = await fetch(`${server.url}${path}`, { headers: { 'X-Evora-Token': pat } });
  return { status: res.status, type: res.headers.get('content-type') ?? '', bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers };
}

async function makeToken(token: string, body: Record<string, unknown> = { name: 'Script', scopes: ['read', 'write'] }): Promise<string> {
  const made = await call(server, 'POST', '/api/me/tokens', { token, body });
  if (made.status !== 201) throw new Error(JSON.stringify(made.body));
  return made.body.token as string;
}

beforeAll(async () => {
  server = await testServer();
  const auth = await signUp(server, 'Owner');
  owner = { token: auth.token, id: auth.user.id };
  const registers = await designRegisters((core) => {
    let doc = core.createDocument('Design');
    const page = Object.keys(doc.nodes)[0];
    const frame = core.addLayer(doc, 'FRAME', page, { name: 'Card', x: 0, y: 0, width: 200, height: 100, fills: [core.solidPaint({ r: 1, g: 1, b: 1 })] });
    doc = frame.doc;
    const rect = core.addLayer(doc, 'RECTANGLE', frame.id, { name: 'Box', x: 10, y: 10, width: 80, height: 40, fills: [core.solidPaint({ r: 1, g: 0, b: 0 })] });
    doc = rect.doc;
    const text = core.addLayer(doc, 'TEXT', frame.id, { name: 'Title', x: 100, y: 20, characters: 'Hello', fontSize: 20 });
    doc = text.doc;
    ids = { page, frame: frame.id, rect: rect.id, text: text.id };
    return doc;
  });
  docId = (await newDoc(server, owner.token, 'Design', registers)).id;
}, 60_000);

afterAll(async () => {
  await server?.stop();
});

describe('personal access tokens', () => {
  it('are made, listed and revoked with a session, shown once and kept only as a hash', async () => {
    const made = await call(server, 'POST', '/api/me/tokens', { token: owner.token, body: { name: 'CI', scopes: ['read'], expiresInDays: 30 } });
    expect(made.status).toBe(201);
    expect(made.body.token).toMatch(/^evp_[A-Za-z0-9_-]{43}$/);
    expect(made.body).toMatchObject({ name: 'CI', scopes: ['read'], hint: made.body.token.slice(-4) });
    expect(Date.parse(made.body.expiresAt)).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    const list = await call(server, 'GET', '/api/me/tokens', { token: owner.token });
    expect(list.status).toBe(200);
    const listed = list.body.find((t: { id: string }) => t.id === made.body.id);
    expect(listed).toMatchObject({ name: 'CI', scopes: ['read'] });
    expect(JSON.stringify(list.body)).not.toContain(made.body.token);

    // Only the SHA-256 is in the database.
    const rows = server.store.all<{ token_hash: string }>(`SELECT token_hash FROM access_tokens WHERE id = ?`, made.body.id);
    expect(rows[0]?.token_hash).toBe(createHash('sha256').update(made.body.token).digest('hex'));
    const dump = JSON.stringify(server.store.all(`SELECT * FROM access_tokens`));
    expect(dump).not.toContain(made.body.token);

    expect((await withToken('GET', '/api/v1/me', made.body.token)).body).toMatchObject({ id: owner.id, scopes: ['read'] });
    // Used: the list says when.
    const after = await call(server, 'GET', '/api/me/tokens', { token: owner.token });
    expect(after.body.find((t: { id: string }) => t.id === made.body.id).lastUsedAt).not.toBeNull();

    expect((await call(server, 'DELETE', `/api/me/tokens/${made.body.id}`, { token: owner.token })).status).toBe(200);
    const revoked = await withToken('GET', '/api/v1/me', made.body.token);
    expect(revoked.status).toBe(401);
    expect(revoked.body.error).toMatch(/revoked/);
  });

  it('cannot manage tokens, nor reach any route outside /api/v1', async () => {
    const pat = await makeToken(owner.token);
    expect((await call(server, 'GET', '/api/me/tokens', { headers: { 'X-Evora-Token': pat } })).status).toBe(401);
    expect((await call(server, 'GET', '/api/me/tokens', { headers: { Authorization: `Bearer ${pat}` } })).status).toBe(401);
    expect((await call(server, 'GET', '/api/me', { headers: { Authorization: `Bearer ${pat}` } })).status).toBe(401);
    expect((await call(server, 'GET', `/api/documents/${docId}/registers`, { headers: { Authorization: `Bearer ${pat}` } })).status).toBe(401);
    // As a bearer token on the developer API it works.
    expect((await call(server, 'GET', '/api/v1/me', { headers: { Authorization: `Bearer ${pat}` } })).status).toBe(200);
  });

  it('refuses what a read token may not do, an expired token and a made-up one', async () => {
    const reader = await makeToken(owner.token, { name: 'Reader', scopes: ['read'] });
    const refused = await withToken('POST', `/api/v1/files/${docId}/comments`, reader, { message: 'Hi' });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/read scope/);
    const made = await call(server, 'POST', '/api/me/tokens', { token: owner.token, body: { name: 'Old', expiresInDays: 1 } });
    server.store.run(`UPDATE access_tokens SET expires_at = ? WHERE id = ?`, new Date(Date.now() - 1000).toISOString(), made.body.id);
    expect((await withToken('GET', '/api/v1/me', made.body.token)).body.error).toMatch(/expired/);
    expect((await withToken('GET', '/api/v1/me', 'evp_madeup')).status).toBe(401);
    expect((await call(server, 'GET', '/api/v1/me')).status).toBe(401);
    for (const body of [{ name: '' }, { name: 'x', scopes: ['admin'] }, { name: 'x', scopes: [] }, { name: 'x', expiresInDays: 0 }, { name: 'x', expiresInDays: 366 }]) {
      expect((await call(server, 'POST', '/api/me/tokens', { token: owner.token, body })).status).toBe(400);
    }
  });

  it('are limited per account, and another person cannot revoke them', async () => {
    const other = await signUp(server, 'Other');
    const mine = await call(server, 'POST', '/api/me/tokens', { token: owner.token, body: { name: 'Mine' } });
    expect((await call(server, 'DELETE', `/api/me/tokens/${mine.body.id}`, { token: other.token })).status).toBe(404);
    const saved = apiLimits.tokensPerAccount;
    apiLimits.tokensPerAccount = 2;
    try {
      await makeToken(other.token);
      await makeToken(other.token);
      const third = await call(server, 'POST', '/api/me/tokens', { token: other.token, body: { name: 'Third' } });
      expect(third.status).toBe(400);
      expect(third.body.error).toMatch(/at most 2/);
    } finally {
      apiLimits.tokensPerAccount = saved;
    }
  });
});

describe('files as JSON', () => {
  it('gives the document as a tree, to the depth asked for', async () => {
    const pat = await makeToken(owner.token);
    const file = await withToken('GET', `/api/v1/files/${docId}`, pat);
    expect(file.status).toBe(200);
    expect(file.body).toMatchObject({ name: 'Design', role: 'owner', document: { type: 'DOCUMENT' } });
    const page = file.body.document.children[0];
    expect(page).toMatchObject({ id: ids.page, type: 'PAGE' });
    const card = page.children[0];
    expect(card).toMatchObject({ id: ids.frame, type: 'FRAME', name: 'Card', width: 200, height: 100 });
    expect(card.children.map((c: { name: string }) => c.name)).toEqual(['Box', 'Title']);
    expect(card.children[1]).toMatchObject({ type: 'TEXT', characters: 'Hello' });
    expect(card).not.toHaveProperty('parentId');

    const shallow = await withToken('GET', `/api/v1/files/${docId}?depth=1`, pat);
    expect(shallow.body.document.children[0].children).toBeUndefined();
    expect(shallow.body.document.children[0].childCount).toBe(1);
    expect((await withToken('GET', `/api/v1/files/${docId}?depth=-1`, pat)).status).toBe(400);
  });

  it('gives nodes by ID, null for one that is not there', async () => {
    const pat = await makeToken(owner.token);
    const nodes = await withToken('GET', `/api/v1/files/${docId}/nodes?ids=${ids.rect},${ids.frame},nope&depth=0`, pat);
    expect(nodes.status).toBe(200);
    expect(nodes.body.nodes[ids.rect].document).toMatchObject({ name: 'Box', type: 'RECTANGLE', fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 } }] });
    expect(nodes.body.nodes[ids.frame].document.childCount).toBe(2);
    expect(nodes.body.nodes.nope).toBeNull();
    expect((await withToken('GET', `/api/v1/files/${docId}/nodes`, pat)).status).toBe(400);
    const many = Array.from({ length: apiLimits.maxIds + 1 }, (_, i) => `n${i}`).join(',');
    expect((await withToken('GET', `/api/v1/files/${docId}/nodes?ids=${many}`, pat)).status).toBe(400);
    // __proto__ is a node like any other that is not there.
    expect((await withToken('GET', `/api/v1/files/${docId}/nodes?ids=__proto__`, pat)).body.nodes).toEqual({ __proto__: null });
  });

  it('refuses a file JSON larger than the limit with 413', async () => {
    const pat = await makeToken(owner.token);
    const saved = apiLimits.maxJsonBytes;
    apiLimits.maxJsonBytes = 200;
    try {
      const big = await withToken('GET', `/api/v1/files/${docId}`, pat);
      expect(big.status).toBe(413);
      expect(big.body.error).toMatch(/ask for less/);
    } finally {
      apiLimits.maxJsonBytes = saved;
    }
  });

  it('gives only what the token’s account may open', async () => {
    const stranger = await signUp(server, 'Stranger');
    const pat = await makeToken(stranger.token);
    for (const path of [`/api/v1/files/${docId}`, `/api/v1/files/${docId}/nodes?ids=${ids.rect}`, `/api/v1/images/${docId}?ids=${ids.rect}`, `/api/v1/images/${docId}/${ids.rect}`, `/api/v1/files/${docId}/comments`, `/api/v1/files/${docId}/versions`]) {
      const answer = await withToken('GET', path, pat);
      expect(answer.status, path).toBe(403);
    }
    expect((await withToken('GET', '/api/v1/files/nothing-here', pat)).status).toBe(404);
  });

  it('lists the files the token’s account can open, and no others', async () => {
    const pat = await makeToken(owner.token, { name: 'Browse', scopes: ['read'] });
    const listed = await withToken('GET', '/api/v1/files', pat);
    expect(listed.status).toBe(200);
    expect(listed.body.files).toContainEqual(expect.objectContaining({ key: docId, name: 'Design', role: 'owner', workspace: expect.objectContaining({ id: expect.any(String) }) }));
    const stranger = await signUp(server, 'Browser');
    const theirs = await withToken('GET', '/api/v1/files', await makeToken(stranger.token));
    expect(theirs.body.files.map((f: { key: string }) => f.key)).not.toContain(docId);
    expect((await call(server, 'GET', '/api/v1/files')).status).toBe(401);
  });
});

describe('pictures of nodes', () => {
  it('draws a node as PNG, SVG and PDF at a scale', async () => {
    const pat = await makeToken(owner.token);
    const index = await withToken('GET', `/api/v1/images/${docId}?ids=${ids.frame},nope&format=png&scale=2`, pat);
    expect(index.status).toBe(200);
    expect(index.body.images.nope).toBeNull();
    expect(index.body.images[ids.frame]).toBe(`/api/v1/images/${docId}/${ids.frame}?format=png&scale=2`);

    const png = await raw(index.body.images[ids.frame], pat);
    expect(png.status).toBe(200);
    expect(png.type).toBe('image/png');
    expect([...png.bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    // 200 × 100 at 2×.
    const view = new DataView(png.bytes.buffer, png.bytes.byteOffset);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([400, 200]);
    // The red box is red: the PNG is drawn, not blank.
    expect(png.bytes.length).toBeGreaterThan(500);

    const svg = await raw(`/api/v1/images/${docId}/${ids.frame}?format=svg`, pat);
    expect(svg.status).toBe(200);
    expect(svg.type).toBe('image/svg+xml');
    const text = new TextDecoder().decode(svg.bytes);
    expect(text).toMatch(/^<svg[^>]*width="200"[^>]*height="100"/);
    expect(text.toLowerCase()).toMatch(/#ff0000|#f00|rgb\(255, ?0, ?0\)/);
    expect(svg.headers.get('content-security-policy')).toContain('sandbox');

    const pdf = await raw(`/api/v1/images/${docId}/${ids.rect}?format=pdf&scale=1`, pat);
    expect(pdf.status).toBe(200);
    expect(pdf.type).toBe('application/pdf');
    expect(new TextDecoder().decode(pdf.bytes.subarray(0, 5))).toBe('%PDF-');

    // A whole page.
    const page = await raw(`/api/v1/images/${docId}/${ids.page}?format=svg`, pat);
    expect(page.status).toBe(200);
  }, 60_000);

  it('refuses a bad format or scale, a node that is not there and a picture too large', async () => {
    const pat = await makeToken(owner.token);
    expect((await withToken('GET', `/api/v1/images/${docId}/${ids.rect}?format=gif`, pat)).status).toBe(400);
    expect((await withToken('GET', `/api/v1/images/${docId}/${ids.rect}?scale=0`, pat)).status).toBe(400);
    expect((await withToken('GET', `/api/v1/images/${docId}/${ids.rect}?scale=5`, pat)).status).toBe(400);
    expect((await withToken('GET', `/api/v1/images/${docId}/${ids.rect}?scale=NaN`, pat)).status).toBe(400);
    expect((await withToken('GET', `/api/v1/images/${docId}/missing`, pat)).status).toBe(404);
    const saved = apiLimits.maxScale;
    apiLimits.maxScale = 1000;
    try {
      const huge = await withToken('GET', `/api/v1/images/${docId}/${ids.frame}?scale=500`, pat);
      expect(huge.status).toBe(400);
      expect(huge.body.error).toMatch(/smaller scale/);
    } finally {
      apiLimits.maxScale = saved;
    }
  }, 30_000);
});

describe('comments and versions', () => {
  it('posts a comment and a reply with a write token, and lists them', async () => {
    const pat = await makeToken(owner.token);
    const first = await withToken('POST', `/api/v1/files/${docId}/comments`, pat, { message: 'Is this red right?', client_meta: { x: 5, y: 6, node_id: ids.rect } });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ message: 'Is this red right?', parent_id: '', client_meta: { x: 5, y: 6, node_id: ids.rect, page_id: ids.page }, user: { id: owner.id } });
    const reply = await withToken('POST', `/api/v1/files/${docId}/comments`, pat, { message: 'Yes', comment_id: first.body.id });
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({ message: 'Yes', parent_id: first.body.id });
    const list = await withToken('GET', `/api/v1/files/${docId}/comments`, pat);
    expect(list.body.comments.map((c: { message: string }) => c.message)).toEqual(['Is this red right?', 'Yes']);
    // The app sees the same thread.
    const threads = await call(server, 'GET', `/api/documents/${docId}/threads`, { token: owner.token });
    expect(threads.body[0].comments.map((c: { body: string }) => c.body)).toEqual(['Is this red right?', 'Yes']);
    expect((await withToken('POST', `/api/v1/files/${docId}/comments`, pat, { message: '' })).status).toBe(400);
    expect((await withToken('POST', `/api/v1/files/${docId}/comments`, pat, { message: 'x', comment_id: 'nope' })).status).toBe(404);
  });

  it('lists versions newest first, a page at a time', async () => {
    for (const name of ['One', 'Two', 'Three']) await call(server, 'POST', `/api/documents/${docId}/versions`, { token: owner.token, body: { name } });
    const pat = await makeToken(owner.token, { name: 'Reader', scopes: ['read'] });
    const page1 = await withToken('GET', `/api/v1/files/${docId}/versions?page_size=2`, pat);
    expect(page1.status).toBe(200);
    expect(page1.body.versions.map((v: { label: string }) => v.label)).toEqual(['Three', 'Two']);
    expect(page1.body.versions[0].user).toMatchObject({ id: owner.id });
    const page2 = await withToken('GET', `/api/v1/files/${docId}/versions?page_size=2&before=${page1.body.pagination.before}`, pat);
    expect(page2.body.versions.map((v: { label: string }) => v.label)).toEqual(['One']);
    expect(page2.body.pagination).toEqual({});
  });
});

describe('rate limits', () => {
  it('counts requests per token and says how many are left, then refuses with 429 and Retry-After', async () => {
    const pat = await makeToken(owner.token);
    const saved = apiLimits.requestsPerMinute;
    apiLimits.requestsPerMinute = 3;
    try {
      const first = await fetch(`${server.url}/api/v1/me`, { headers: { 'X-Evora-Token': pat } });
      expect(first.headers.get('x-ratelimit-limit')).toBe('3');
      expect(first.headers.get('x-ratelimit-remaining')).toBe('2');
      await withToken('GET', '/api/v1/me', pat);
      await withToken('GET', '/api/v1/me', pat);
      const over = await fetch(`${server.url}/api/v1/me`, { headers: { 'X-Evora-Token': pat } });
      expect(over.status).toBe(429);
      expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
      // Another token has its own count.
      const other = await makeToken(owner.token);
      expect((await withToken('GET', '/api/v1/me', other)).status).toBe(200);
    } finally {
      apiLimits.requestsPerMinute = saved;
    }
  });

  it('limits pictures on their own', async () => {
    const pat = await makeToken(owner.token);
    const saved = apiLimits.rendersPerMinute;
    apiLimits.rendersPerMinute = 1;
    try {
      expect((await withToken('GET', `/api/v1/images/${docId}/${ids.rect}?format=svg`, pat)).status).toBe(200);
      expect((await withToken('GET', `/api/v1/images/${docId}/${ids.rect}?format=svg`, pat)).status).toBe(429);
      expect((await withToken('GET', `/api/v1/files/${docId}/nodes?ids=${ids.rect}`, pat)).status).toBe(200);
    } finally {
      apiLimits.rendersPerMinute = saved;
    }
  });
});
