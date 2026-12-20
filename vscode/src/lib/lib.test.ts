import { describe, expect, it } from 'vitest';
import { addLayer, bindVariable, createCollection, createDocument, createVariable, getChildIds, getPages, serializeFile, solidPaint, toFile, type Document } from '../../../src/core';
import { baseUrl, EvoraApiError, EvoraClient, explainStatus, isAccessToken, normalizeServerUrl, type ApiFile, type ApiNode } from './client';
import { childRows, documentFromApi, documentFromFileText, findLayers } from './document';
import { codeFor, inspectData, isCodeTarget, languageIdOf, targetForLanguageId } from './inspect';
import { fileUrl, layerUrl } from './links';
import { compactName, hoverMarkdown, TokenIndex, tokenWordAt } from './tokens';
import { escapeHtml, inspectHtml, readViewMessage } from './view';

/** A small design: a page with a card frame (Auto Layout) holding a title and a box, and a colour variable bound to the box. */
function design(): { doc: Document; page: string; card: string; title: string; box: string; brand: string } {
  let doc = createDocument('Design');
  const page = getPages(doc)[0]!.id;
  const collection = createCollection(doc, 'Colors');
  doc = collection.doc;
  const brand = createVariable(doc, collection.id, 'COLOR', 'brand/primary', { r: 0.05, g: 0.6, b: 1 })!;
  doc = brand.doc;
  const card = addLayer(doc, 'FRAME', page, { name: 'Card', x: 0, y: 0, width: 320, height: 160, layoutMode: 'VERTICAL', itemSpacing: 8, paddingTop: 16, paddingBottom: 16, paddingLeft: 16, paddingRight: 16 });
  const title = addLayer(card.doc, 'TEXT', card.id, { name: 'Title', characters: 'Hello', fontSize: 20 });
  const box = addLayer(title.doc, 'RECTANGLE', card.id, { name: 'Box', width: 80, height: 40, fills: [solidPaint({ r: 1, g: 0, b: 0 })] });
  const bound = bindVariable(box.doc, [box.id], 'fills.0', brand.id);
  return { doc: bound, page, card: card.id, title: title.id, box: box.id, brand: brand.id };
}

/** The document as the developer API sends it: a tree without parents or order keys (server/developer.ts). */
function asApi(doc: Document): ApiFile {
  const tree = (id: string): ApiNode => {
    const { parentId: _p, order: _o, ...fields } = doc.nodes[id] as unknown as Record<string, unknown> & { id: string; type: string; name: string };
    void _p;
    void _o;
    return { ...fields, children: getChildIds(doc, id).map(tree) } as ApiNode;
  };
  return {
    name: doc.name,
    lastModified: '2026-12-01T00:00:00.000Z',
    version: '7',
    document: { id: 'doc1', name: doc.name, type: 'DOCUMENT', children: getChildIds(doc, null).map(tree) },
    styles: doc.styles as never,
    variables: doc.variables as never,
    variableCollections: doc.variableCollections as never,
    assets: doc.assets as never,
    publication: null,
  };
}

describe('connections', () => {
  it('make server addresses and the desktop app’s address', () => {
    expect(normalizeServerUrl('evora.example.com/')).toBe('https://evora.example.com');
    expect(normalizeServerUrl(' http://localhost:8787/team/ ')).toBe('http://localhost:8787/team');
    expect(() => normalizeServerUrl('')).toThrow(EvoraApiError);
    expect(() => normalizeServerUrl('ftp://x.example.com')).toThrow(/https/);
    expect(baseUrl({ kind: 'desktop', serverUrl: '', desktopPort: 9000 })).toBe('http://127.0.0.1:9000');
    expect(baseUrl({ kind: 'desktop', serverUrl: '', desktopPort: -1 })).toBe('http://127.0.0.1:8787');
    expect(isAccessToken('evp_' + 'a'.repeat(43))).toBe(true);
    expect(isAccessToken('secret')).toBe(false);
  });

  it('send the token on developer routes and explain failures', async () => {
    const seen: { url: string; headers?: Record<string, string> }[] = [];
    const answers: Record<string, { status: number; body: unknown }> = {
      '/api/v1/me': { status: 200, body: { id: 'u1', name: 'Ada', email: 'a@x', scopes: ['read'] } },
      '/api/v1/files': { status: 200, body: { files: [{ key: 'doc1', name: 'Design', workspace: { id: 'w', name: 'Team' }, role: 'owner', lastModified: '', version: '1' }] } },
      '/api/v1/files/doc%202': { status: 403, body: { error: 'You do not have access to this document' } },
      '/api/health': { status: 200, body: { ok: true } },
    };
    const fetchFn = async (url: string, init?: { headers?: Record<string, string> }) => {
      seen.push({ url, headers: init?.headers });
      const answer = answers[url.replace('https://evora.example.com', '')] ?? { status: 404, body: {} };
      return { ok: answer.status < 400, status: answer.status, json: async () => answer.body, text: async () => JSON.stringify(answer.body) };
    };
    const client = new EvoraClient('https://evora.example.com', 'evp_token', fetchFn);
    expect((await client.me()).name).toBe('Ada');
    expect((await client.files())[0]!.key).toBe('doc1');
    expect(seen[0]!.headers?.['X-Evora-Token']).toBe('evp_token');
    await expect(client.file('doc 2')).rejects.toMatchObject({ status: 403, message: 'You do not have access to this document' });
    expect(await client.health()).toBe(true);
    expect(seen.at(-1)!.headers?.['X-Evora-Token']).toBeUndefined();
    await expect(new EvoraClient('https://evora.example.com', null, fetchFn).files()).rejects.toThrow(/Sign in/);
    const down = new EvoraClient('http://127.0.0.1:8787', 'evp_t', async () => Promise.reject(new Error('ECONNREFUSED')));
    await expect(down.me()).rejects.toMatchObject({ status: 0, message: expect.stringMatching(/cannot be reached.*ECONNREFUSED/) });
    expect(explainStatus(401, '', 'x')).toMatch(/Access tokens/);
    expect(explainStatus(500, '{"error":"boom"}', 'https://e')).toBe('The Evora server at https://e answered 500: boom.');
  });

  it('link to a file and to layers in Evora', () => {
    expect(fileUrl('https://e.example.com', 'abc')).toBe('https://e.example.com/#/doc/abc');
    expect(layerUrl('https://e.example.com', 'abc', ['1:2', 'x'])).toBe('https://e.example.com/#/doc/abc/node/1%3A2,x');
    expect(layerUrl('https://e.example.com', 'abc', [])).toBe('https://e.example.com/#/doc/abc');
  });
});

describe('documents', () => {
  it('are rebuilt from the developer API’s tree, with layer order, and from a .evora file', () => {
    const d = design();
    const doc = documentFromApi('doc1', asApi(d.doc));
    expect(doc.id).toBe('doc1');
    expect(getChildIds(doc, d.card)).toEqual(getChildIds(d.doc, d.card));
    expect(doc.nodes[d.box]).toMatchObject({ name: 'Box', parentId: d.card });
    expect(Object.keys(doc.variables)).toEqual([d.brand]);
    const fromFile = documentFromFileText(serializeFile(toFile(d.doc, { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' })));
    expect(getChildIds(fromFile, d.card)).toHaveLength(2);
    expect(() => documentFromFileText('not json')).toThrow();
  });

  it('give the Files view its rows, top layer first, and find layers by name', () => {
    const d = design();
    expect(childRows(d.doc, null)).toEqual([{ id: d.page, name: expect.any(String), type: 'PAGE', hasChildren: true }]);
    expect(childRows(d.doc, d.page)).toEqual([{ id: d.card, name: 'Card', type: 'FRAME', hasChildren: true }]);
    expect(childRows(d.doc, d.card).map((row) => row.name)).toEqual(['Box', 'Title']);
    expect(findLayers(d.doc, 'bo')).toEqual([{ id: d.box, name: 'Box', type: 'RECTANGLE', path: expect.stringMatching(/› Card$/) }]);
    expect(findLayers(d.doc, '').length).toBe(3);
  });
});

describe('inspect and code', () => {
  it('gives Inspect’s sections and the tokens a layer uses', () => {
    const d = design();
    const data = inspectData(d.doc, d.box)!;
    expect(data).toMatchObject({ name: 'Box', type: 'RECTANGLE', size: { width: 80, height: 40 } });
    expect(data.sections.length).toBeGreaterThan(0);
    expect(data.tokens).toContain('brand/primary');
    expect(inspectData(d.doc, d.page)).toBeNull();
  });

  it('writes Evora’s code in each language, for a layer or a whole frame', () => {
    const d = design();
    expect(codeFor(d.doc, d.box, 'CSS', false)).toContain('width: 80px');
    expect(codeFor(d.doc, d.box, 'CSS', false)).toContain('var(--brand-primary');
    expect(codeFor(d.doc, d.card, 'CSS', true)).toContain('<div');
    expect(codeFor(d.doc, d.card, 'SWIFT', true)).toContain('VStack');
    expect(codeFor(d.doc, d.card, 'REACT_CSS', false)).toMatch(/Hello/);
    expect(codeFor(d.doc, d.card, 'COMPOSE', false)).toMatch(/Modifier|Column/);
    expect(isCodeTarget('FLUTTER')).toBe(true);
    expect(isCodeTarget('auto')).toBe(false);
    expect(languageIdOf('CSS', true)).toBe('html');
    expect(languageIdOf('REACT', false)).toBe('typescriptreact');
    expect(targetForLanguageId('scss')).toBe('CSS');
    expect(targetForLanguageId('swift')).toBe('SWIFT');
    expect(targetForLanguageId('python')).toBeNull();
  });
});

describe('design tokens on hover', () => {
  it('are found by every spelling code uses, with their values per mode', () => {
    const d = design();
    const index = new TokenIndex();
    index.add(d.doc, 'Design.evora');
    for (const word of ['--brand-primary', 'var(--brand-primary)', '$brand-primary', 'brand.primary', 'brand/primary', 'brandPrimary', 'BRAND_PRIMARY']) {
      expect(index.find(word).map((t) => t.name), word).toEqual(['brand/primary']);
    }
    expect(index.find('primary')).toEqual([]);
    expect(compactName('--a-b')).toBe('ab');
    const [token] = index.find('brandPrimary');
    expect(token).toMatchObject({ kind: 'variable', type: 'COLOR', css: '--brand-primary', file: 'Design.evora' });
    expect(token!.values[0]!.value).toMatch(/^#0d99ff$/i);
    const markdown = hoverMarkdown([token!]);
    expect(markdown).toContain('**brand/primary**');
    expect(markdown).toContain('`var(--brand-primary)`');
  });

  it('take the word under the cursor, with a CSS property’s dashes', () => {
    const line = '  color: var(--brand-primary); gap: $space.md;';
    expect(tokenWordAt(line, line.indexOf('brand') + 2)).toEqual({ word: '--brand-primary', start: line.indexOf('--brand'), end: line.indexOf(')') });
    expect(tokenWordAt(line, line.indexOf('$space') + 3)?.word).toBe('$space.md');
    expect(tokenWordAt(line, 0)).toBeNull();
  });
});

describe('the Inspect page', () => {
  it('escapes what it shows and allows only its own script', () => {
    const d = design();
    const doc = { ...d.doc, nodes: { ...d.doc.nodes, [d.box]: { ...d.doc.nodes[d.box]!, name: '<img src=x onerror=alert(1)>' } } } as Document;
    const data = inspectData(doc, d.box)!;
    const html = inspectHtml({ data, code: '</pre><script>alert(1)</script>', target: 'CSS', whole: false, fileLabel: 'Design', canOpen: true, canInsert: true, nonce: 'abc123', cspSource: 'vscode-resource:' });
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain("script-src 'nonce-abc123'");
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain('<option value="CSS" selected>');
    expect(html).toContain('Insert at cursor');
    expect(escapeHtml(`"'<>&`)).toBe('&quot;&#39;&lt;&gt;&amp;');
  });

  it('reads only the messages it sends', () => {
    expect(readViewMessage({ type: 'target', target: 'SWIFT' })).toEqual({ type: 'target', target: 'SWIFT' });
    expect(readViewMessage({ type: 'target', target: 'COBOL' })).toBeNull();
    expect(readViewMessage({ type: 'whole', whole: 'yes' })).toBeNull();
    expect(readViewMessage({ type: 'copyValue', value: 'x'.repeat(20_000) })).toEqual({ type: 'copyValue', value: 'x'.repeat(10_000) });
    expect(readViewMessage({ type: 'insert' })).toEqual({ type: 'insert' });
    expect(readViewMessage('insert')).toBeNull();
  });
});
