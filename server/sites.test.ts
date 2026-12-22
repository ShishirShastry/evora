import { deflateRawSync } from 'node:zlib';
import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeZip } from '../src/core/files/zip.ts';
import { readConfig } from './config.ts';
import { call, newDoc, signUp, testServer, type TestServer } from './testing.ts';

let server: TestServer;

beforeAll(async () => {
  server = await testServer({ maxMessageBytes: 200_000 });
});

afterAll(async () => {
  await server.stop();
});

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

function zip(files: Record<string, string | Uint8Array>): Uint8Array {
  return writeZip(Object.entries(files).map(([name, body]) => ({ name, bytes: typeof body === 'string' ? encode(body) : body })));
}

const HOME = '<!doctype html><title>Home</title><p>Hello</p>';
const publish = (token: string | undefined, docId: string, name: string, body: Uint8Array = zip({ 'index.html': HOME }), to: { url: string } = server) =>
  call(to, 'PUT', `/api/documents/${docId}/site?name=${encodeURIComponent(name)}&title=My%20site`, { token, body });
const visit = (path: string, init?: RequestInit): Promise<Response> => fetch(`${server.url}${path}`, { redirect: 'manual', ...init });

/** A request whose path is sent exactly as written (fetch tidies `..` away). */
function rawStatus(path: string): Promise<number> {
  const { hostname, port } = new URL(server.url);
  return new Promise((resolve, reject) => {
    request({ hostname, port, path }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    })
      .on('error', reject)
      .end();
  });
}

describe('publishing a website', () => {
  it('publishes, updates, moves and takes down a site', async () => {
    const { token, user } = await signUp(server, 'Site owner');
    const doc = await newDoc(server, token, 'Portfolio');
    expect((await call(server, 'GET', `/api/documents/${doc.id}/site`, { token })).body).toEqual({ enabled: true, site: null });

    const made = await publish(token, doc.id, 'portfolio', zip({ 'index.html': HOME, 'about.html': '<p>About</p>', 'css/site.css': 'p{color:red}' }));
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ name: 'portfolio', title: 'My site', files: 3, publishedBy: { id: user.id, name: 'Site owner' } });

    const home = await visit('/site/portfolio/');
    expect(home.status).toBe(200);
    expect(home.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await home.text()).toBe(HOME);
    expect((await visit('/site/portfolio/css/site.css')).headers.get('content-type')).toBe('text/css; charset=utf-8');
    const bare = await visit('/site/portfolio');
    expect([bare.status, bare.headers.get('location')]).toEqual([308, '/site/portfolio/']);

    // An unchanged file is not sent again; a new publication is.
    const etag = home.headers.get('etag') as string;
    expect((await visit('/site/portfolio/', { headers: { 'If-None-Match': etag } })).status).toBe(304);
    expect((await publish(token, doc.id, 'portfolio', zip({ 'index.html': '<p>New</p>' }))).status).toBe(200);
    expect(await (await visit('/site/portfolio/', { headers: { 'If-None-Match': etag } })).text()).toBe('<p>New</p>');
    expect((await visit('/site/portfolio/about.html')).status).toBe(404);

    // Under another name the old address stops working, and is free again.
    expect((await publish(token, doc.id, 'new-portfolio')).status).toBe(200);
    expect((await visit('/site/portfolio/')).status).toBe(404);
    expect((await visit('/site/new-portfolio/')).status).toBe(200);

    expect((await call(server, 'DELETE', `/api/documents/${doc.id}/site`, { token })).status).toBe(200);
    expect((await visit('/site/new-portfolio/')).status).toBe(404);
  });

  it('lets only editors with an account publish or take down', async () => {
    const owner = await signUp(server, 'Olga');
    const viewer = await signUp(server, 'Vera');
    const outsider = await signUp(server, 'Otto');
    const doc = await newDoc(server, owner.token);
    await call(server, 'POST', `/api/documents/${doc.id}/members`, { token: owner.token, body: { email: viewer.user.email, role: 'viewer' } });
    expect((await publish(owner.token, doc.id, 'olgas-site')).status).toBe(200);
    expect((await publish(viewer.token, doc.id, 'veras-site')).status).toBe(403);
    expect((await publish(outsider.token, doc.id, 'ottos-site')).status).toBe(403);
    expect((await publish(undefined, doc.id, 'nobodys-site')).status).not.toBe(200);
    expect((await call(server, 'DELETE', `/api/documents/${doc.id}/site`, { token: viewer.token })).status).toBe(403);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/site`, { token: viewer.token })).body.site.name).toBe('olgas-site');

    // A guest may edit by a link, but what is public has an account's name to it.
    await call(server, 'PATCH', `/api/documents/${doc.id}`, { token: owner.token, body: { linkAccess: 'edit' } });
    const guest = (await call(server, 'POST', '/api/guests', { body: { name: 'Gus' } })).body.guestToken as string;
    expect((await call(server, 'PUT', `/api/documents/${doc.id}/site?name=guest-site`, { guest, body: zip({ 'index.html': HOME }) })).status).toBe(401);
    expect((await call(server, 'DELETE', `/api/documents/${doc.id}/site`, { guest })).status).toBe(401);
  });

  it('keeps an address for the file that has it', async () => {
    const one = await signUp(server, 'One');
    const two = await signUp(server, 'Two');
    const first = await newDoc(server, one.token);
    const second = await newDoc(server, two.token);
    expect((await publish(one.token, first.id, 'taken')).status).toBe(200);
    expect((await publish(two.token, second.id, 'taken')).status).toBe(409);
    expect((await publish(two.token, second.id, 'TAKEN')).status).toBe(409);
    for (const name of ['', 'ab', '-abc', 'abc-', 'a b c', '../abc', 'x'.repeat(49), 'é-site']) {
      expect((await publish(two.token, second.id, name)).status, name).toBe(400);
    }
  });

  it('refuses what is not a website', async () => {
    const { token } = await signUp(server, 'Refused');
    const doc = await newDoc(server, token);
    const tries: Record<string, Uint8Array> = {
      'not a ZIP': encode('hello'),
      'no home page': zip({ 'about.html': HOME }),
      'a path out': zip({ 'index.html': HOME, '../evil.html': HOME }),
      'an absolute path': zip({ 'index.html': HOME, '/evil.html': HOME }),
      'a backslash': zip({ 'index.html': HOME, 'a\\b.html': HOME }),
      'a hidden file': zip({ 'index.html': HOME, '.env.html': HOME }),
      'another kind of file': zip({ 'index.html': HOME, 'run.exe': HOME }),
      'a script file': zip({ 'index.html': HOME, 'sw.js': '1' }),
      'a name of Object': zip({ 'index.html': HOME, 'a.constructor': '1' }),
      'too many files': zip({ 'index.html': HOME, ...Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`${i}.css`, ''])) }),
    };
    for (const [what, body] of Object.entries(tries)) expect((await publish(token, doc.id, 'refused', body)).status, what).toBe(what === 'too many files' ? 413 : 400);
    expect((await publish(token, doc.id, 'refused', new Uint8Array(300_000))).status).toBe(413);

    // An archive that unpacks to far more than it is: stopped at the limit.
    const packed = deflateRawSync(Buffer.alloc(20_000_000));
    const bomb = zip({ 'index.html': new Uint8Array(packed) });
    const view = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength);
    const central = view.getUint32(bomb.length - 22 + 16, true);
    view.setUint16(central + 10, 8, true);
    expect((await publish(token, doc.id, 'refused', bomb)).status).toBe(400);
    expect((await call(server, 'GET', `/api/documents/${doc.id}/site`, { token })).body.site).toBeNull();
  });

  it('is gone while its file is in the trash and after', async () => {
    const { token } = await signUp(server, 'Trash');
    const doc = await newDoc(server, token);
    await publish(token, doc.id, 'trashed-site');
    await call(server, 'DELETE', `/api/documents/${doc.id}`, { token });
    expect((await visit('/site/trashed-site/')).status).toBe(404);
    expect((await publish(token, doc.id, 'trashed-site')).status).not.toBe(200);
  });
});

describe('what a published page may do', () => {
  it('has an origin of its own and cannot send anything', async () => {
    const { token } = await signUp(server, 'Csp');
    const doc = await newDoc(server, token);
    await publish(token, doc.id, 'csp-site');
    for (const path of ['/site/csp-site/', '/site/csp-site/none.html', '/site/csp-site', '/site/none-at-all/']) {
      const headers = (await visit(path)).headers;
      const policy = headers.get('content-security-policy') ?? '';
      expect(policy, path).toContain('sandbox allow-scripts');
      expect(policy, path).not.toContain('allow-same-origin');
      expect(policy).toContain("connect-src 'none'");
      expect(policy).toContain("form-action 'none'");
      expect(headers.get('x-content-type-options')).toBe('nosniff');
      expect(headers.get('set-cookie')).toBeNull();
    }
  });

  it('serves only its own files, by GET', async () => {
    const { token } = await signUp(server, 'Paths');
    const doc = await newDoc(server, token);
    await publish(token, doc.id, 'path-site');
    for (const path of ['/site/', '/site/path-site/../../evora.db', '/site/path-site/%2e%2e/evora.db', '/site/path-site/%', '/site/path-site//index.html', '/site/%00/']) expect(await rawStatus(path), path).toBe(404);
    expect((await visit('/site/path-site/', { method: 'POST' })).status).toBe(405);
    const head = await visit('/site/path-site/', { method: 'HEAD' });
    expect([head.status, head.headers.get('content-length'), await head.text()]).toEqual([200, String(HOME.length), '']);
  });

  it('serves parts of a video', async () => {
    const { token } = await signUp(server, 'Video');
    const doc = await newDoc(server, token);
    await publish(token, doc.id, 'video-site', zip({ 'index.html': HOME, 'files/a.mp4': '0123456789' }));
    const part = async (range: string): Promise<[number, string | null, string]> => {
      const res = await visit('/site/video-site/files/a.mp4', { headers: { Range: range } });
      return [res.status, res.headers.get('content-range'), await res.text()];
    };
    expect(await part('bytes=2-4')).toEqual([206, 'bytes 2-4/10', '234']);
    expect(await part('bytes=7-')).toEqual([206, 'bytes 7-9/10', '789']);
    expect(await part('bytes=-2')).toEqual([206, 'bytes 8-9/10', '89']);
    expect(await part('bytes=5-99')).toEqual([206, 'bytes 5-9/10', '56789']);
    expect((await part('bytes=10-'))[0]).toBe(416);
    expect(await part('bytes=0-1,3-4')).toEqual([200, null, '0123456789']);
  });
});

it('can be turned off', async () => {
  expect(readConfig([], {}).sites).toBe(true);
  expect(readConfig([], { EVORA_SITES: 'off' }).sites).toBe(false);
  expect(() => readConfig([], { EVORA_SITES: 'maybe' })).toThrow('EVORA_SITES');
  const off = await testServer({ sites: { enabled: false } });
  try {
    const { token } = await signUp(off, 'Off');
    const doc = await newDoc(off, token);
    expect((await call(off, 'GET', `/api/documents/${doc.id}/site`, { token })).body).toEqual({ enabled: false, site: null });
    expect((await publish(token, doc.id, 'off-site', undefined, off)).status).toBe(403);
  } finally {
    await off.stop();
  }
});
