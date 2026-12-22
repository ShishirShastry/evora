import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, restore } from './backup.ts';
import { MAX_PICTURE_BYTES, pictureOf } from './pictures.ts';
import { call, newDoc, personalWorkspace, signUp, testServer, TestSocket, type TestServer } from './testing.ts';

const PASSWORD = 'correct horse battery';
const servers: TestServer[] = [];
async function start(options: Parameters<typeof testServer>[0] = {}): Promise<TestServer> {
  const server = await testServer(options);
  servers.push(server);
  return server;
}
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop();
});

/** The beginning of a PNG of this size, which is all the server reads. */
function png(width = 256, height = 256, length = 100): Buffer {
  const bytes = Buffer.alloc(length);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
const put = (server: TestServer, token: string, bytes: Buffer, type = 'image/png'): Promise<Response> =>
  fetch(`${server.url}/api/me/picture`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body: new Uint8Array(bytes) });
const pictures = (server: TestServer): string[] => {
  try {
    return readdirSync(join(server.dataDir, 'pictures'));
  } catch {
    return [];
  }
};

describe('a profile picture', () => {
  it('is known by its bytes, with its size', () => {
    expect(pictureOf(png(256, 200))).toEqual({ extension: 'png', width: 256, height: 200 });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc4, 0, 3, 0, 0xff, 0xc2, 0, 11, 8, 0, 100, 0, 120, 1, 1, 0x11, 0]);
    expect(pictureOf(jpeg)).toEqual({ extension: 'jpg', width: 120, height: 100 });
    const webp = Buffer.alloc(40);
    webp.write('RIFF', 0, 'latin1');
    webp.write('WEBPVP8X', 8, 'latin1');
    webp.writeUIntLE(255, 24, 3);
    webp.writeUIntLE(127, 27, 3);
    expect(pictureOf(webp)).toEqual({ extension: 'webp', width: 256, height: 128 });
    expect(pictureOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(pictureOf(jpeg.subarray(0, 12))).toBeNull();
    expect(pictureOf(Buffer.alloc(0))).toBeNull();
  });

  it('is kept, shown with the person to others, served safely, replaced and removed', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    const ben = await signUp(server, 'Ben');
    expect(ada.user).not.toHaveProperty('picture');
    // Said to be a page, it is still served as the picture it is.
    const first = (await (await put(server, ada.token, png(), 'text/html')).json()) as { picture: string };
    expect(first.picture).toMatch(/^[\w-]{24}\.png$/);
    const served = await fetch(`${server.url}/api/pictures/${first.picture}`);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect(served.headers.get('content-security-policy')).toContain('sandbox');
    expect(served.headers.get('cache-control')).toContain('immutable');

    expect((await call(server, 'GET', '/api/me', { token: ada.token })).body.user.picture).toBe(first.picture);
    const adas = await personalWorkspace(server, ada.token);
    await call(server, 'POST', `/api/workspaces/${adas}/members`, { token: ada.token, body: { email: ben.user.email, role: 'viewer' } });
    const { members } = (await call(server, 'GET', `/api/workspaces/${adas}/members`, { token: ben.token })).body;
    expect(members.map((member: { user: { picture?: string } }) => member.user.picture)).toEqual([first.picture, undefined]);

    const second = (await (await put(server, ada.token, png(64, 64))).json()) as { picture: string };
    expect(second.picture).not.toBe(first.picture);
    expect((await fetch(`${server.url}/api/pictures/${first.picture}`)).status).toBe(404);
    expect(pictures(server)).toEqual([second.picture]);
    expect((await call(server, 'DELETE', '/api/me/picture', { token: ada.token })).body).not.toHaveProperty('picture');
    expect(pictures(server)).toEqual([]);
  });

  it('refuses what is not a small picture, and anyone without an account', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    expect((await put(server, ada.token, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml')).status).toBe(400);
    expect((await put(server, ada.token, Buffer.from('<script>alert(1)</script>'))).status).toBe(400);
    expect((await put(server, ada.token, png(30000, 30000))).status).toBe(400);
    expect((await put(server, ada.token, png(256, 256, MAX_PICTURE_BYTES + 1))).status).toBe(413);
    expect((await put(server, 'nobody', png())).status).toBe(401);
    expect(pictures(server)).toEqual([]);
    // Nothing but a picture's own key is answered: not an account's ID, and no path out of the folder.
    for (const key of [ada.user.id, `${ada.user.id}.png`, '..%2Fevora.db', `${'A'.repeat(24)}.png`]) expect((await fetch(`${server.url}/api/pictures/${key}`)).status).toBe(404);
  });

  it('changes at once for the people in a file', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    const doc = await newDoc(server, ada.token);
    await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: ada.token, body: { linkAccess: 'view' } });
    const ben = await signUp(server, 'Ben');
    const { socket: adas } = await TestSocket.join(server, doc.id, { token: ada.token }, 'ada-client-1');
    const { socket: bens } = await TestSocket.join(server, doc.id, { token: ben.token }, 'ben-client-1');
    const { picture } = (await (await put(server, ada.token, png())).json()) as { picture: string };
    const told = await bens.next('presence', (message) => message.peer.user.picture !== undefined);
    expect(told).toMatchObject({ peer: { user: { id: ada.user.id, picture } } });
    await adas.close();
    await bens.close();
  });

  it('is in a backup, and goes with the account', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    const { picture } = (await (await put(server, ada.token, png())).json()) as { picture: string };
    const folder = mkdtempSync(join(tmpdir(), 'evora-pictures-'));
    try {
      await backup({ dataDir: server.dataDir, out: join(folder, 'backup') });
      restore({ from: join(folder, 'backup'), dataDir: join(folder, 'restored') });
      expect(readdirSync(join(folder, 'restored', 'pictures'))).toEqual([picture]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    expect((await call(server, 'DELETE', '/api/me', { token: ada.token, body: { password: PASSWORD } })).status).toBe(200);
    expect(pictures(server)).toEqual([]);
  });

  it('can be had by an account from before there were pictures', async () => {
    const server = await start();
    const ada = await signUp(server, 'Ada');
    await servers.pop()?.close();
    const db = new DatabaseSync(join(server.dataDir, 'evora.db'));
    db.exec('ALTER TABLE users DROP COLUMN picture');
    db.close();
    const again = await start({ dataDir: server.dataDir });
    expect((await call(again, 'GET', '/api/me', { token: ada.token })).body.user).not.toHaveProperty('picture');
    expect((await put(again, ada.token, png())).status).toBe(200);
  });
});
