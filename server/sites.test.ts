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

describe('a domain of its own', () => {
  const records = new Map<string, string[][]>();
  let served: TestServer;
  let offline = false;
  beforeAll(async () => {
    served = await testServer({
      publicUrl: 'https://evora.studio.com',
      sites: {
        lookupTxt: async (name) => {
          if (offline) throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' });
          const found = records.get(name);
          if (!found) throw Object.assign(new Error('none'), { code: 'ENOTFOUND' });
          return found;
        },
      },
    });
  });
  afterAll(async () => {
    await served.stop();
  });

  /** A request that names a host, which fetch does not let one do. */
  const at = (host: string, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; body: string; headers: Record<string, unknown> }> => {
    const { hostname, port } = new URL(served.url);
    return new Promise((resolve, reject) => {
      const req = request({ hostname, port, path, method, headers: { Host: host, ...headers } }, (res) => {
        let body = '';
        res.setEncoding('utf8').on('data', (part: string) => (body += part));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
      });
      req.on('upgrade', (res, socket) => {
        socket.destroy();
        resolve({ status: res.statusCode ?? 0, body: '', headers: res.headers });
      });
      req.on('error', reject).end();
    });
  };
  const site = async (name: string) => {
    const { token } = await signUp(served, name);
    const doc = await newDoc(served, token, name);
    expect((await publish(token, doc.id, name, zip({ 'index.html': HOME, 'api/me.html': '<p>x</p>' }), served)).status).toBe(200);
    const path = `/api/documents/${doc.id}/site/domain`;
    return { token, doc, ask: (domain: unknown) => call(served, 'PUT', path, { token, body: { domain } }), check: () => call(served, 'POST', `${path}/check`, { token }), drop: () => call(served, 'DELETE', path, { token }) };
  };

  it('is used once its DNS says so, and shows the website and nothing else', async () => {
    const one = await site('first-site');
    expect((await call(served, 'GET', `/api/documents/${one.doc.id}/site`, { token: one.token })).body).toMatchObject({ enabled: true, domains: true, domain: null });
    const asked = await one.ask('https://WWW.First-Site.com/');
    expect(asked.body).toMatchObject({ domain: 'www.first-site.com', verified: false, record: { name: '_evora.www.first-site.com' } });
    // Asking alone changes nothing.
    expect((await at('www.first-site.com', '/api/health')).status).toBe(200);
    expect((await one.check()).status).toBe(409);
    offline = true;
    expect((await one.check()).status).toBe(502);
    offline = false;
    records.set('_evora.www.first-site.com', [['v=spf1'], ['evora-site=wrong']]);
    expect((await one.check()).status).toBe(409);
    expect((await call(served, 'GET', '/api/site-domains/check?domain=www.first-site.com')).status).toBe(404);
    const value = asked.body.record.value as string;
    records.set('_evora.www.first-site.com', [[value.slice(0, 20), value.slice(20)]]);
    expect((await one.check()).body).toMatchObject({ verified: true });
    expect((await call(served, 'GET', '/api/site-domains/check?domain=www.first-site.com')).status).toBe(200);

    for (const host of ['www.first-site.com', 'WWW.first-site.COM:8443', 'www.first-site.com.']) {
      const home = await at(host, '/', { 'X-Forwarded-Proto': 'https' });
      expect([home.status, home.body]).toEqual([200, HOME]);
      expect(home.headers['content-security-policy']).toContain('sandbox');
      expect(home.headers['set-cookie']).toBeUndefined();
      expect(home.headers['strict-transport-security']).toBeUndefined();
      for (const path of ['/api/health', '/api/version', '/api/me', '/api/auth/providers', '/api', '/site/first-site/', '/index.htm', '/embed/x', '/../evora.db', '/%2e%2e/evora.db', '/ws']) expect((await at(host, path)).status, path).toBe(404);
      expect((await at(host, '/api/auth/login', {}, 'POST')).status).toBe(405);
      expect((await at(host, '/ws', { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' })).status).toBe(404);
    }
    // Another name, and the app's own, are answered as before.
    expect((await at('evora.studio.com', '/api/health')).status).toBe(200);
    expect((await at('first-site.com', '/api/health')).status).toBe(200);

    // Published again it stays; taken down there is nothing there, and still not the app.
    expect((await publish(one.token, one.doc.id, 'first-site', undefined, served)).status).toBe(200);
    expect((await at('www.first-site.com', '/')).status).toBe(200);
    await call(served, 'DELETE', `/api/documents/${one.doc.id}/site`, { token: one.token });
    expect((await at('www.first-site.com', '/')).status).toBe(404);
    expect((await at('www.first-site.com', '/api/health')).status).toBe(404);
    expect((await one.drop()).status).toBe(200);
    expect((await at('www.first-site.com', '/api/health')).status).toBe(200);
  });

  it('belongs to one website, and goes to another only with its owner', async () => {
    const [one, two] = [await site('second-site'), await site('third-site')];
    const domain = 'shop.studio-two.com';
    const [first, second] = [await one.ask(domain), await two.ask(domain)];
    expect(first.body.record.value).not.toBe(second.body.record.value);
    records.set(`_evora.${domain}`, [[first.body.record.value], [second.body.record.value]]);
    expect((await one.check()).status).toBe(200);
    expect((await two.check()).status).toBe(409);
    expect((await at(domain, '/')).status).toBe(200);
    records.set(`_evora.${domain}`, [[second.body.record.value]]);
    expect((await two.check()).status).toBe(200);
    expect((await call(served, 'GET', `/api/documents/${one.doc.id}/site`, { token: one.token })).body.domain).toMatchObject({ domain, verified: false });
    // Changing the domain asks for proof again.
    expect((await two.ask('other.studio-two.com')).body).toMatchObject({ verified: false });
    expect((await at(domain, '/api/health')).status).toBe(200);
  });

  it('refuses names that are no domain, the address of the app, and people who may not', async () => {
    const one = await site('fourth-site');
    for (const wrong of ['', 'localhost', '127.0.0.1', '[::1]', 'a b.com', 'x.com/path', 'user@x.com', 'x.com:80', '*.x.com', 'printer.local', 7, null, `${'a'.repeat(64)}.com`]) expect((await one.ask(wrong)).status, String(wrong)).toBe(400);
    expect((await one.ask('evora.studio.com')).status).toBe(400);
    expect((await one.ask('münchen-studio.de')).body.domain).toBe('xn--mnchen-studio-wob.de');
    const other = await signUp(served, 'Stranger');
    const path = `/api/documents/${one.doc.id}/site/domain`;
    for (const [method, to] of [['PUT', path], ['POST', `${path}/check`], ['DELETE', path]] as const) {
      expect((await call(served, method, to, { token: other.token, body: method === 'PUT' ? { domain: 'x.studio.com' } : undefined })).status).toBeGreaterThanOrEqual(403);
      expect((await call(served, method, to, { body: method === 'PUT' ? { domain: 'x.studio.com' } : undefined })).status).toBeGreaterThanOrEqual(401);
    }
    // Without the address of the server set, there are none.
    const { token } = await signUp(server, 'No domains');
    const doc = await newDoc(server, token, 'No domains');
    expect((await call(server, 'PUT', `/api/documents/${doc.id}/site/domain`, { token, body: { domain: 'x.studio.com' } })).status).toBe(403);
  });
});
