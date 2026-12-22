import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { resetLink } from './reset-link.ts';
import { Mailer, parseSender } from './mail.ts';
import { call, newDoc, personalWorkspace, signUp, testServer, type TestServer } from './testing.ts';
import { fakeSmtp, plainText } from './smtp-testing.ts';

const PASSWORD = 'correct horse battery';
const servers: { stop(): Promise<void> }[] = [];
async function start(options: Parameters<typeof testServer>[0] = {}): Promise<TestServer> {
  const server = await testServer(options);
  servers.push(server);
  return server;
}
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop();
});
const tokenIn = (text: string): string => /#\/reset-password\/([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? '';

describe('a password', () => {
  it('is changed only with the current one', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    expect((await call(server, 'PATCH', '/api/me', { token: ada.token, body: { password: 'another password' } })).status).toBe(403);
    expect((await call(server, 'PATCH', '/api/me', { token: ada.token, body: { password: 'another password', currentPassword: 'wrong' } })).status).toBe(403);
    expect((await call(server, 'PATCH', '/api/me', { token: ada.token, body: { password: 'another password', currentPassword: PASSWORD } })).status).toBe(200);
  });

  it('is set anew with a link from the command line, once, which ends every session', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    expect((await call(server, 'POST', '/api/auth/forgot-password', { body: { email: ada.user.email } })).status).toBe(409);
    expect(() => resetLink(server.dataDir, 'nobody@example.com', 'https://evora.example.com')).toThrow(/no account/);
    const older = tokenIn(resetLink(server.dataDir, ada.user.email, 'https://evora.example.com'));
    const link = resetLink(server.dataDir, ada.user.email.toUpperCase(), 'https://evora.example.com/');
    expect(link).toMatch(/^https:\/\/evora\.example\.com\/#\/reset-password\/[\w-]{43}$/);
    const token = tokenIn(link);
    const use = (given: string, password: string) => call(server, 'POST', '/api/auth/reset-password', { body: { token: given, password } });
    expect((await use(older, 'a new password')).status).toBe(400);
    // A password that is too short does not use the link up.
    expect((await use(token, 'short')).status).toBe(400);
    expect((await use(token, 'a new password')).body).toEqual({ email: ada.user.email });
    expect((await use(token, 'a third password')).status).toBe(400);
    expect((await call(server, 'GET', '/api/me', { token: ada.token })).status).toBe(401);
    expect((await call(server, 'POST', '/api/auth/login', { body: { email: ada.user.email, password: PASSWORD } })).status).toBe(401);
    expect((await call(server, 'POST', '/api/auth/login', { body: { email: ada.user.email, password: 'a new password' } })).status).toBe(200);
  });

  it('keeps no token as it is, and refuses one that has expired', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    const token = tokenIn(resetLink(server.dataDir, ada.user.email, 'http://localhost:5173'));
    const db = new DatabaseSync(join(server.dataDir, 'evora.db'));
    expect(JSON.stringify(db.prepare('SELECT * FROM password_resets').all())).not.toContain(token);
    db.exec('UPDATE password_resets SET expires_at = 1');
    db.close();
    const late = await call(server, 'POST', '/api/auth/reset-password', { body: { token, password: 'a new password' } });
    expect(late.status).toBe(400);
    expect(late.body.error).toMatch(/expired/);
  });

  it('is asked for by email, with the same answer for an address without an account', async () => {
    const relay = await fakeSmtp({ user: 'u', pass: 'p' });
    const mailer = new Mailer({ smtp: { security: 'plain', host: '127.0.0.1', port: relay.port, user: 'u', pass: 'p' }, from: parseSender('Evora <noreply@example.com>'), retryDelaysMs: [], log: () => undefined, limits: { perDay: 1000, perHour: 1000, perAddressPerDay: 1000 } });
    const server = await start({ mailer, publicUrl: 'https://evora.example.com' });
    try {
      expect((await call(server, 'GET', '/api/auth/providers')).body.resetByEmail).toBe(true);
      const ada = await signUp(server, 'Ada');
      const ask = (email: string) => call(server, 'POST', '/api/auth/forgot-password', { body: { email } });
      const known = await ask(ada.user.email);
      const unknown = await ask('nobody@example.com');
      expect(known).toEqual(unknown);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await mailer.idle();
      const mails = relay.messages.filter((message) => tokenIn(plainText(message.data)));
      expect(mails.map((mail) => mail.to)).toEqual([[ada.user.email]]);
      const answer = await call(server, 'POST', '/api/auth/reset-password', { body: { token: tokenIn(plainText(mails[0]!.data)), password: 'a new password' } });
      expect(answer.status).toBe(200);
      // The link proved the address too.
      const again = await call(server, 'POST', '/api/auth/login', { body: { email: ada.user.email, password: 'a new password' } });
      expect((await call(server, 'GET', '/api/me/email', { token: again.body.token })).body.verified).toBe(true);
      // One mailbox is not flooded, and nothing says so to whoever asks.
      for (let i = 0; i < 8; i++) expect((await ask(ada.user.email)).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await mailer.idle();
      expect(relay.messages.filter((message) => tokenIn(plainText(message.data)))).toHaveLength(5);
    } finally {
      await relay.close();
    }
  });
});

describe('deleting an account', () => {
  it('takes the password, deletes what the person alone had, and leaves what others share', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    const ben = await signUp(server, 'Ben');
    const own = await newDoc(server, ada.token, 'Mine alone');
    const trashed = await newDoc(server, ada.token, 'In the trash');
    await call(server, 'DELETE', `/api/documents/${trashed.id}`, { token: ada.token });
    // Ada also works in Ben's workspace, where she has made a file and a comment.
    const bens = await personalWorkspace(server, ben.token);
    await call(server, 'POST', `/api/workspaces/${bens}/members`, { token: ben.token, body: { email: ada.user.email, role: 'editor' } });
    const shared = (await call(server, 'POST', '/api/documents', { token: ada.token, body: { workspaceId: bens, name: 'Made for Ben' } })).body;
    await call(server, 'POST', `/api/documents/${shared.id}/threads`, { token: ada.token, body: { pageId: 'p', x: 0, y: 0, nodeId: null, body: 'Hello' } });
    // And owns a workspace others are in.
    const team = (await call(server, 'POST', '/api/workspaces', { token: ada.token, body: { name: 'Team' } })).body;
    await call(server, 'POST', `/api/workspaces/${team.id}/members`, { token: ada.token, body: { email: ben.user.email, role: 'editor' } });

    const plan = await call(server, 'GET', '/api/me/deletion', { token: ada.token });
    expect(plan.body).toMatchObject({ workspaces: [{ files: 1 }], blocked: [{ name: 'Team' }], password: true });
    expect((await call(server, 'DELETE', '/api/me', { token: ada.token, body: { password: 'wrong' } })).status).toBe(403);
    const refused = await call(server, 'DELETE', '/api/me', { token: ada.token, body: { password: PASSWORD } });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('Team');
    await call(server, 'PATCH', `/api/workspaces/${team.id}/members/${ben.user.id}`, { token: ada.token, body: { role: 'owner' } });
    expect((await call(server, 'DELETE', '/api/me', { token: ada.token, body: { password: PASSWORD } })).status).toBe(200);

    expect((await call(server, 'GET', '/api/me', { token: ada.token })).status).toBe(401);
    expect((await call(server, 'POST', '/api/auth/login', { body: { email: ada.user.email, password: PASSWORD } })).status).toBe(401);
    const db = new DatabaseSync(join(server.dataDir, 'evora.db'));
    expect(db.prepare('SELECT id FROM documents').all().map((row) => row.id)).toEqual([shared.id]);
    db.close();
    expect((await call(server, 'GET', `/api/documents/${own.id}`, { token: ben.token })).status).toBe(404);
    expect((await call(server, 'GET', `/api/documents/${shared.id}`, { token: ben.token })).body).toMatchObject({ role: 'owner', owner: { id: ben.user.id } });
    expect((await call(server, 'GET', `/api/documents/${shared.id}/threads`, { token: ben.token })).body[0].comments[0].author.name).toBe('Someone');
    expect((await call(server, 'GET', '/api/workspaces', { token: ben.token })).body.map((w: { name: string }) => w.name)).toContain('Team');
  });
});

describe('invite links', () => {
  it('end when a new one replaces them, when they expire, and when they are all ended', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    const ben = await signUp(server, 'Ben');
    const id = await personalWorkspace(server, ada.token);
    const make = (body: object) => call(server, 'POST', `/api/workspaces/${id}/invites`, { token: ada.token, body: { role: 'viewer', ...body } });
    const works = async (token: string) => (await call(server, 'GET', `/api/invites/${token}`)).status === 200;
    const first = (await make({})).body;
    expect(first.expiresAt).toBeNull();
    const second = (await make({ expiresInDays: 7 })).body;
    expect(await works(first.token)).toBe(true);
    const third = (await make({ expiresInDays: 1, replace: true })).body;
    expect([await works(first.token), await works(second.token), await works(third.token)]).toEqual([false, false, true]);
    expect((await make({ expiresInDays: 400 })).status).toBe(400);
    expect((await call(server, 'GET', `/api/workspaces/${id}/invites`, { token: ada.token })).body).toEqual([{ role: 'viewer', createdAt: expect.any(String), expiresAt: third.expiresAt }]);
    const db = new DatabaseSync(join(server.dataDir, 'evora.db'));
    db.exec('UPDATE invite_links SET expires_at = 1');
    db.close();
    expect((await call(server, 'POST', `/api/invites/${third.token}/accept`, { token: ben.token })).status).toBe(404);
    const last = (await make({})).body;
    expect((await call(server, 'DELETE', `/api/workspaces/${id}/invites`, { token: ada.token })).status).toBe(200);
    expect(await works(last.token)).toBe(false);
  });
});
