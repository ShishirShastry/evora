/**
 * Webhooks (server/webhooks.ts): registered per file and per workspace for
 * FILE_UPDATE, FILE_VERSION_UPDATE, FILE_COMMENT and LIBRARY_PUBLISH; signed
 * payloads; retries with backoff; the delivery log; who may manage them; and
 * endpoints on this machine refused unless the server allows them.
 */
import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkEndpoint, isInternalAddress, signature, webhookSettings } from './webhooks.ts';
import { call, clock, newDoc, personalWorkspace, signUp, testServer, TestSocket, type TestServer } from './testing.ts';

interface Received {
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  json: any;
}

/** A server that receives webhooks; `answer` decides each status. */
class Receiver {
  readonly got: Received[] = [];
  answer: (count: number, path: string) => number = () => 200;
  private server: Server;
  url = '';
  private waiters: { want: (r: Received) => boolean; resolve: (r: Received) => void }[] = [];
  constructor() {
    this.server = createServer((req, res) => {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => (body += chunk));
      req.on('end', () => {
        let json: unknown = null;
        try {
          json = JSON.parse(body);
        } catch {
          // Not JSON.
        }
        const received: Received = { path: req.url ?? '/', headers: req.headers, body, json };
        this.got.push(received);
        const status = this.answer(this.got.filter((r) => r.path === received.path).length, received.path);
        if (status >= 300 && status < 400) res.writeHead(status, { Location: 'http://example.com/' });
        else res.writeHead(status, { 'Content-Type': 'text/plain' });
        res.end(status === 200 ? 'thanks' : 'nope');
        for (const waiter of [...this.waiters]) {
          if (waiter.want(received)) {
            this.waiters.splice(this.waiters.indexOf(waiter), 1);
            waiter.resolve(received);
          }
        }
      });
    });
  }
  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', () => resolve()));
    const address = this.server.address();
    this.url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  }
  /** The next (or an earlier, not yet taken) delivery that matches. */
  wait(want: (r: Received) => boolean, timeoutMs = 5000): Promise<Received> {
    const found = this.got.find(want);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No matching webhook arrived; got ${JSON.stringify(this.got.map((r) => [r.path, r.json?.event_type]))}`)), timeoutMs);
      this.waiters.push({ want, resolve: (r) => (clearTimeout(timer), resolve(r)) });
    });
  }
  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

let server: TestServer;
let receiver: Receiver;
let owner: { token: string; id: string };
let workspace: string;
let docId: string;
const saved = { ...webhookSettings, backoffMs: [...webhookSettings.backoffMs] };

const event = (type: string, path?: string) => (r: Received) => r.json?.event_type === type && (path === undefined || r.path === path);

async function hook(body: Record<string, unknown>, token = owner.token) {
  return call(server, 'POST', '/api/v1/webhooks', { token, body });
}

beforeAll(async () => {
  server = await testServer({ webhooks: { allowPrivateAddresses: true } });
  receiver = new Receiver();
  await receiver.start();
  const auth = await signUp(server, 'Owner');
  owner = { token: auth.token, id: auth.user.id };
  workspace = await personalWorkspace(server, owner.token);
  docId = (await newDoc(server, owner.token, 'Hooked', [
    { k: 'n:page1:@', v: true, c: clock(1000, 'seed') },
    { k: 'n:page1:type', v: 'PAGE', c: clock(1000, 'seed', 1) },
  ])).id;
}, 30_000);

beforeEach(() => {
  Object.assign(webhookSettings, { ...saved, backoffMs: [...saved.backoffMs] });
  receiver.answer = () => 200;
});

afterAll(async () => {
  Object.assign(webhookSettings, saved);
  await server?.stop();
  await receiver?.stop();
});

describe('webhooks on a file', () => {
  it('sends a ping, then each comment, signed with the secret and carrying the passcode', async () => {
    const made = await hook({ event_type: 'FILE_COMMENT', file_key: docId, endpoint: `${receiver.url}/comments`, passcode: 'open sesame', description: 'Comments to chat' });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ event_type: 'FILE_COMMENT', context: 'file', context_id: docId, status: 'ACTIVE', description: 'Comments to chat', created_by: { id: owner.id } });
    const secret = made.body.secret as string;
    expect(secret.length).toBeGreaterThan(30);

    const ping = await receiver.wait(event('PING', '/comments'));
    expect(ping.json).toMatchObject({ webhook_id: made.body.id, passcode: 'open sesame', file_key: docId });

    const thread = await call(server, 'POST', `/api/documents/${docId}/threads`, { token: owner.token, body: { pageId: 'page1', x: 1, y: 2, body: 'Ship it?' } });
    const got = await receiver.wait(event('FILE_COMMENT', '/comments'));
    expect(got.json).toMatchObject({
      event_type: 'FILE_COMMENT',
      webhook_id: made.body.id,
      passcode: 'open sesame',
      file_key: docId,
      file_name: 'Hooked',
      comment_id: thread.body.comments[0].id,
      parent_id: '',
      comment: [{ text: 'Ship it?' }],
      triggered_by: { id: owner.id, handle: 'Owner' },
    });
    expect(got.headers['x-evora-event']).toBe('FILE_COMMENT');
    expect(got.headers['x-evora-webhook']).toBe(made.body.id);
    expect(got.headers['user-agent']).toMatch(/^Evora-Webhooks/);
    // The signature: HMAC-SHA256 of "<t>.<body>" with the secret.
    const header = String(got.headers['x-evora-signature']);
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header) ?? [];
    expect(Math.abs(Number(t) - Date.now() / 1000)).toBeLessThan(60);
    expect(v1).toBe(createHmac('sha256', secret).update(`${t}.${got.body}`).digest('hex'));
    expect(signature(secret, Number(t), got.body)).toBe(header);

    // A reply names the first comment as its parent.
    await call(server, 'POST', `/api/threads/${thread.body.id}/comments`, { token: owner.token, body: { body: 'Yes' } });
    const reply = await receiver.wait((r) => r.json?.event_type === 'FILE_COMMENT' && r.json.comment[0].text === 'Yes');
    expect(reply.json.parent_id).toBe(thread.body.comments[0].id);

    // The log has each delivery.
    const log = await call(server, 'GET', `/api/v1/webhooks/${made.body.id}/requests`, { token: owner.token });
    expect(log.status).toBe(200);
    await expect.poll(async () => (await call(server, 'GET', `/api/v1/webhooks/${made.body.id}/requests`, { token: owner.token })).body.requests.filter((d: { status: string }) => d.status === 'delivered').length).toBe(3);
    const delivered = (await call(server, 'GET', `/api/v1/webhooks/${made.body.id}/requests`, { token: owner.token })).body.requests[0];
    expect(delivered).toMatchObject({ status: 'delivered', attempts: 1, event_type: 'FILE_COMMENT', payload: { comment: [{ text: 'Yes' }] } });
    expect(delivered.log[0]).toMatchObject({ status: 200, error: null, response: 'thanks' });
    // The secret is not shown again.
    const again = await call(server, 'GET', `/api/v1/webhooks/${made.body.id}`, { token: owner.token });
    expect(again.body.secret).toBeUndefined();
    expect(JSON.stringify(again.body)).not.toContain(secret);
  });

  it('sends FILE_VERSION_UPDATE when a named version is saved', async () => {
    await hook({ event_type: 'FILE_VERSION_UPDATE', file_key: docId, endpoint: `${receiver.url}/versions` });
    const version = await call(server, 'POST', `/api/documents/${docId}/versions`, { token: owner.token, body: { name: 'Handoff', description: 'For dev' } });
    const got = await receiver.wait(event('FILE_VERSION_UPDATE', '/versions'));
    expect(got.json).toMatchObject({ version_id: version.body.id, label: 'Handoff', description: 'For dev', triggered_by: { id: owner.id }, file_key: docId });
  });

  it('sends one FILE_UPDATE for a burst of changes, once the file is quiet', async () => {
    webhookSettings.fileUpdateQuietMs = 150;
    await hook({ event_type: 'FILE_UPDATE', file_key: docId, endpoint: `${receiver.url}/updates` });
    await receiver.wait(event('PING', '/updates'));
    for (const name of ['Hooked 1', 'Hooked 2', 'Hooked 3']) await call(server, 'PATCH', `/api/documents/${docId}`, { token: owner.token, body: { name } });
    const got = await receiver.wait(event('FILE_UPDATE', '/updates'));
    expect(got.json).toMatchObject({ file_key: docId, file_name: 'Hooked 3' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(receiver.got.filter(event('FILE_UPDATE', '/updates'))).toHaveLength(1);
  });

  it('sends LIBRARY_PUBLISH when the file is published as a library', async () => {
    await hook({ event_type: 'LIBRARY_PUBLISH', file_key: docId, endpoint: `${receiver.url}/library` });
    const { socket } = await TestSocket.join(server, docId, { token: owner.token }, 'publisher');
    const publication = { version: 1, publishedAt: '2026-12-20T00:00:00.000Z', description: 'Buttons', roots: [], nodes: {}, styles: {}, variables: {}, variableCollections: {}, assets: {} };
    socket.send({ t: 'ops', id: 'p1', ops: [{ k: 'd:publication', v: publication, c: clock(Date.now(), 'publisher') }] });
    await socket.next('ack');
    const got = await receiver.wait(event('LIBRARY_PUBLISH', '/library'));
    expect(got.json).toMatchObject({ file_key: docId, library_version: 1, description: 'Buttons' });
    await socket.close();
  });

  it('sends the events of a webhook one after the other, in the order they happened, and holds up no other webhook', async () => {
    // The endpoint takes 100 ms to answer, and notes when each event arrives and is answered.
    const seen: string[] = [];
    const slow = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const json = JSON.parse(body) as { event_type: string; comment?: { text: string }[] };
        const name = json.comment?.[0]?.text ?? json.event_type;
        seen.push(`${name} arrives`);
        setTimeout(() => {
          seen.push(`${name} answered`);
          res.writeHead(200).end();
        }, 100);
      });
    });
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = slow.address();
      const made = await hook({ event_type: 'FILE_COMMENT', file_key: docId, endpoint: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/` });
      const quick = await hook({ event_type: 'FILE_COMMENT', file_key: docId, endpoint: `${receiver.url}/quick` });
      for (const body of ['One', 'Two', 'Three']) await call(server, 'POST', `/api/documents/${docId}/threads`, { token: owner.token, body: { pageId: 'page1', x: 1, y: 2, body } });
      await receiver.wait((r) => r.path === '/quick' && r.json?.comment?.[0]?.text === 'Three');
      expect(seen).not.toContain('Three answered');
      await expect.poll(() => seen, { timeout: 5000 }).toEqual(['PING', 'One', 'Two', 'Three'].flatMap((name) => [`${name} arrives`, `${name} answered`]));
      for (const each of [made, quick]) await call(server, 'DELETE', `/api/v1/webhooks/${each.body.id}`, { token: owner.token });
    } finally {
      await new Promise((resolve) => slow.close(resolve));
    }
  });

  it('pauses, changes and removes a webhook', async () => {
    const made = await hook({ event_type: 'FILE_COMMENT', file_key: docId, endpoint: `${receiver.url}/paused` });
    const paused = await call(server, 'PUT', `/api/v1/webhooks/${made.body.id}`, { token: owner.token, body: { status: 'PAUSED', endpoint: `${receiver.url}/moved`, description: 'Moved' } });
    expect(paused.body).toMatchObject({ status: 'PAUSED', endpoint: `${receiver.url}/moved`, description: 'Moved' });
    await call(server, 'POST', `/api/documents/${docId}/threads`, { token: owner.token, body: { pageId: 'page1', x: 1, y: 2, body: 'While paused' } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(receiver.got.some((r) => r.path === '/moved' && r.json?.event_type === 'FILE_COMMENT')).toBe(false);
    const list = await call(server, 'GET', `/api/v1/webhooks?file_key=${docId}`, { token: owner.token });
    expect(list.body.webhooks.map((w: { id: string }) => w.id)).toContain(made.body.id);
    expect((await call(server, 'DELETE', `/api/v1/webhooks/${made.body.id}`, { token: owner.token })).status).toBe(200);
    expect((await call(server, 'GET', `/api/v1/webhooks/${made.body.id}`, { token: owner.token })).status).toBe(404);
  });
});

describe('webhooks on a workspace (a team)', () => {
  it('hear every file of the workspace', async () => {
    const made = await hook({ event_type: 'FILE_COMMENT', team_id: workspace, endpoint: `${receiver.url}/team` });
    expect(made.body).toMatchObject({ context: 'team', context_id: workspace });
    const other = (await newDoc(server, owner.token, 'Another', [{ k: 'n:p:@', v: true, c: clock(1000, 'seed') }])).id;
    await call(server, 'POST', `/api/documents/${other}/threads`, { token: owner.token, body: { pageId: 'p', x: 0, y: 0, body: 'On another file' } });
    const got = await receiver.wait((r) => r.path === '/team' && r.json?.event_type === 'FILE_COMMENT');
    expect(got.json).toMatchObject({ file_key: other, file_name: 'Another', comment: [{ text: 'On another file' }] });
    const listed = await call(server, 'GET', `/api/v1/webhooks?team_id=${workspace}`, { token: owner.token });
    expect(listed.body.webhooks.map((w: { id: string }) => w.id)).toEqual([made.body.id]);
  });
});

describe('retries', () => {
  it('tries again with backoff until the endpoint answers, keeping each attempt in the log', async () => {
    webhookSettings.backoffMs = [50, 50, 50];
    receiver.answer = (count, path) => (path === '/flaky' && count <= 2 ? 500 : 200);
    const made = await hook({ event_type: 'FILE_COMMENT', file_key: docId, endpoint: `${receiver.url}/flaky` });
    await expect
      .poll(async () => (await call(server, 'GET', `/api/v1/webhooks/${made.body.id}/requests`, { token: owner.token })).body.requests[0]?.status, { timeout: 5000 })
      .toBe('delivered');
    const ping = (await call(server, 'GET', `/api/v1/webhooks/${made.body.id}/requests`, { token: owner.token })).body.requests[0];
    expect(ping).toMatchObject({ event_type: 'PING', attempts: 3, status: 'delivered' });
    expect(ping.log.map((a: { status: number }) => a.status)).toEqual([500, 500, 200]);
    expect(ping.log[0].error).toBe('Answered 500');
  });

  it('gives up after the last wait, and does not follow redirects', async () => {
    webhookSettings.backoffMs = [30, 30];
    receiver.answer = (_count, path) => (path === '/down' ? 503 : path === '/redirect' ? 302 : 200);
    const down = await hook({ event_type: 'FILE_COMMENT', file_key: docId, endpoint: `${receiver.url}/down` });
    const moved = await hook({ event_type: 'FILE_COMMENT', file_key: docId, endpoint: `${receiver.url}/redirect` });
    const statusOf = async (id: string) => (await call(server, 'GET', `/api/v1/webhooks/${id}/requests`, { token: owner.token })).body.requests[0];
    await expect.poll(async () => (await statusOf(down.body.id))?.status, { timeout: 5000 }).toBe('failed');
    expect((await statusOf(down.body.id)).attempts).toBe(3);
    await expect.poll(async () => (await statusOf(moved.body.id))?.status, { timeout: 5000 }).toBe('failed');
    expect((await statusOf(moved.body.id)).log[0].error).toMatch(/redirects are not followed/);
    expect(receiver.got.filter((r) => r.path === '/redirect')).toHaveLength(3);
    await call(server, 'DELETE', `/api/v1/webhooks/${down.body.id}`, { token: owner.token });
    await call(server, 'DELETE', `/api/v1/webhooks/${moved.body.id}`, { token: owner.token });
  });
});

describe('who may manage webhooks', () => {
  it('refuses viewers, outsiders, read-only tokens, guests and nobody', async () => {
    const viewer = await signUp(server, 'Viewer');
    await call(server, 'POST', `/api/workspaces/${workspace}/members`, { token: owner.token, body: { email: viewer.user.email, role: 'viewer' } });
    const outsider = await signUp(server, 'Outsider');
    const body = { event_type: 'FILE_COMMENT', file_key: docId, endpoint: `${receiver.url}/x` };
    expect((await hook(body, viewer.token)).status).toBe(403);
    expect((await hook(body, outsider.token)).status).toBe(403);
    expect((await hook({ ...body, file_key: undefined, team_id: workspace }, viewer.token)).status).toBe(403);
    expect((await hook({ ...body, file_key: undefined, team_id: workspace }, outsider.token)).status).toBe(404);
    expect((await call(server, 'POST', '/api/v1/webhooks', { body })).status).toBe(401);
    const reader = await call(server, 'POST', '/api/me/tokens', { token: owner.token, body: { name: 'Reader', scopes: ['read'] } });
    expect((await call(server, 'POST', '/api/v1/webhooks', { headers: { 'X-Evora-Token': reader.body.token }, body })).status).toBe(403);
    const writer = await call(server, 'POST', '/api/me/tokens', { token: owner.token, body: { name: 'Writer', scopes: ['read', 'write'] } });
    const made = await call(server, 'POST', '/api/v1/webhooks', { headers: { 'X-Evora-Token': writer.body.token }, body });
    expect(made.status).toBe(201);
    // Someone who may not manage it is told it does not exist.
    for (const token of [viewer.token, outsider.token]) {
      expect((await call(server, 'GET', `/api/v1/webhooks/${made.body.id}`, { token })).status).toBe(404);
      expect((await call(server, 'PUT', `/api/v1/webhooks/${made.body.id}`, { token, body: { endpoint: 'https://evil.example.com/' } })).status).toBe(404);
      expect((await call(server, 'DELETE', `/api/v1/webhooks/${made.body.id}`, { token })).status).toBe(404);
      expect((await call(server, 'GET', `/api/v1/webhooks/${made.body.id}/requests`, { token })).status).toBe(404);
    }
    for (const bad of [{ ...body, event_type: 'EVERYTHING' }, { ...body, endpoint: 'ftp://example.com/' }, { ...body, endpoint: 'https://user:pw@example.com/' }, { ...body, team_id: workspace }, { event_type: 'FILE_COMMENT', endpoint: `${receiver.url}/x` }]) {
      expect((await hook(bad)).status).toBe(400);
    }
  });

  it('limits webhooks per file', async () => {
    const doc = (await newDoc(server, owner.token, 'Limited')).id;
    webhookSettings.perTarget = 2;
    await hook({ event_type: 'FILE_COMMENT', file_key: doc, endpoint: `${receiver.url}/l` });
    await hook({ event_type: 'FILE_UPDATE', file_key: doc, endpoint: `${receiver.url}/l` });
    const third = await hook({ event_type: 'FILE_UPDATE', file_key: doc, endpoint: `${receiver.url}/l` });
    expect(third.status).toBe(400);
    expect(third.body.error).toMatch(/at most 2/);
  });
});

describe('endpoints inside the network', () => {
  it('knows which addresses are internal', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '224.0.0.1']) expect(isInternalAddress(address), address).toBe(true);
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) expect(isInternalAddress(address), address).toBe(false);
    expect(() => checkEndpoint('javascript:alert(1)')).toThrow();
    expect(checkEndpoint('https://example.com/hook#x').href).toBe('https://example.com/hook');
  });

  it('refuses them by default, when a webhook is made and again when it is delivered', async () => {
    const strict = await testServer();
    try {
      const auth = await signUp(strict, 'Strict');
      const doc = (await newDoc(strict, auth.token, 'File')).id;
      for (const endpoint of [`${receiver.url}/inside`, 'http://localhost:9/', 'http://[::1]:9/', 'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.1/']) {
        const refused = await call(strict, 'POST', '/api/v1/webhooks', { token: auth.token, body: { event_type: 'FILE_COMMENT', file_key: doc, endpoint } });
        expect(refused.status, endpoint).toBe(400);
        expect(refused.body.error).toMatch(/this machine or a local network/);
      }
      // A webhook whose host later resolves inside (DNS rebinding) is refused when it is delivered: written here as such a row.
      const before = receiver.got.length;
      strict.store.run(
        `INSERT INTO webhooks (id, event_type, doc_id, workspace_id, endpoint, passcode, secret, status, description, created_by, created_at) VALUES ('rebound', 'FILE_COMMENT', ?, NULL, ?, '', 's', 'ACTIVE', '', ?, ?)`,
        doc,
        `${receiver.url}/rebound`,
        auth.user.id,
        new Date().toISOString(),
      );
      webhookSettings.backoffMs = [];
      await call(strict, 'POST', `/api/documents/${doc}/threads`, { token: auth.token, body: { pageId: 'p', x: 0, y: 0, body: 'Hello' } });
      const delivery = async () => strict.store.one<{ status: string; log: string }>(`SELECT status, log FROM webhook_deliveries WHERE webhook_id = 'rebound'`);
      await expect.poll(async () => (await delivery())?.status, { timeout: 5000 }).toBe('failed');
      expect(JSON.parse((await delivery())?.log as string)[0].error).toMatch(/internal address/);
      expect(receiver.got.slice(before).some((r) => r.path === '/rebound')).toBe(false);
    } finally {
      await strict.stop();
    }
  });
});
