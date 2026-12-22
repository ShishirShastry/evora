import { deflateRawSync } from 'node:zlib';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addEntry, checkSubmission, pictureOf, plainPng, removeEntry, sha256, type Checked } from '../community/entry';
import { approve, attachmentOf, check, checksIn, download, quoted, readEvent, takeOff, writeChange, type IssueEvent } from '../community/submission';
import { addLayer, createDocument, getPages, imagePaint, parseFile, serializeFile, toFile } from './core';
import { crc32, writeZip, type ZipEntry } from './core/files/zip';
import { serializeBundle } from './plugins/manifest';
import { example } from './plugins/testing';
import { listedId, readListIndex, readSubmission, SUBMISSION_FORMAT, type ListIndex } from './ui/community/listFormat';

/**
 * What people send in for the public list (community/entry.ts,
 * community/submission.ts): what a stranger could try is refused or made
 * harmless, and only what a maintainer looked at goes on the list.
 */

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const now = '2026-12-22T10:00:00.000Z';
const EMPTY: ListIndex = { resources: [], plugins: [] };
const ada = { id: 11, login: 'ada' };
const eve = { id: 66, login: 'eve' };

function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array([...bytes(type), ...data]);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}
const SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function png(width = 64, height = 40, extra: Uint8Array[] = []): Uint8Array {
  const head = new Uint8Array(13);
  new DataView(head.buffer).setUint32(0, width);
  new DataView(head.buffer).setUint32(4, height);
  head.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([SIGNATURE, chunk('IHDR', head), ...extra, chunk('IDAT', new Uint8Array(20)), chunk('IEND', new Uint8Array())]));
}

const manifest = (fields: Record<string, unknown> = {}): ZipEntry => ({
  name: 'manifest.json',
  bytes: bytes(JSON.stringify({ format: SUBMISSION_FORMAT, formatVersion: 1, type: 'file', kind: 'template', title: 'Trip planner', description: 'Screens', tags: ['Mobile'], name: 'Ada', license: 'CC BY 4.0', agreed: true, ...fields })),
});
const design = (): string => serializeFile(toFile(createDocument('Trip planner'), { createdAt: now, updatedAt: now }));
const file = (text = design()): ZipEntry => ({ name: 'file.evora', bytes: bytes(text) });
const fileZip = (fields: Record<string, unknown> = {}, more: ZipEntry[] = [{ name: 'cover.png', bytes: png() }]): Uint8Array => writeZip([manifest(fields), file(), ...more]);

function plugin(id = 'com.example.tidy', version = '1.0.0') {
  const bundle = example('rename-layers');
  return { ...bundle, manifest: { ...bundle.manifest, id, version } };
}
const pluginZip = (id?: string, version?: string, fields: Record<string, unknown> = {}): Uint8Array =>
  writeZip([manifest({ type: 'plugin', license: 'MIT', ...fields }), { name: 'plugin.evora-plugin', bytes: bytes(serializeBundle(plugin(id, version))) }]);

const add = (index: ListIndex, checked: Checked, issue: number, account = ada, taken: string[] = []) => addEntry(index, checked, { issue, account, now, taken });

describe('reading a .zip that was sent in', () => {
  it('takes a file with its cover, written again from what was read', async () => {
    const text = JSON.stringify({ ...(JSON.parse(design()) as object), stowaway: '<script>alert(1)</script>', assetData: { nobody: 'AAAA' } });
    const checked = await checkSubmission(writeZip([manifest(), file(text), { name: 'cover.png', bytes: png() }]));
    if (checked.type !== 'file') throw new Error('a file');
    expect(checked.text).not.toContain('stowaway');
    expect(checked.text).not.toContain('assetData');
    expect(parseFile(JSON.parse(checked.text)).repairs).toEqual([]);
    expect(checked.submission).toMatchObject({ title: 'Trip planner', tags: ['mobile'], name: 'Ada' });
    expect(checked.cover?.type).toBe('png');
  });

  it('takes a plugin, and says what it asks for', async () => {
    const checked = await checkSubmission(pluginZip());
    expect(checked.type).toBe('plugin');
    expect(checked.facts.join('\n')).toContain('com.example.tidy');
    expect(checked.facts.join('\n')).toContain('INTERNET: none');
  });

  it.each(['../../.github/workflows/x.yml', '/etc/passwd', 'files/../index.json', 'a\\b', '.git/config', 'FILE.evora', 'cover.svg', '__proto__'])('refuses an archive with an entry called %s', async (name) => {
    await expect(checkSubmission(writeZip([manifest(), { name, bytes: bytes('x') }]))).rejects.toThrow('does not belong');
  });

  it('refuses two entries with one name, more than three, and a .zip that is none', async () => {
    await expect(checkSubmission(writeZip([manifest(), file(), file()]))).rejects.toThrow('two files');
    await expect(checkSubmission(writeZip([manifest(), file(), file(), file()]))).rejects.toThrow('entries');
    await expect(checkSubmission(bytes('<html>Sign in</html>'))).rejects.toThrow('not a ZIP');
    await expect(checkSubmission(writeZip([file()]))).rejects.toThrow('not made by Evora');
    await expect(checkSubmission(writeZip([manifest()]))).rejects.toThrow('holds the file');
  });

  it('stops a zip bomb instead of unpacking it', async () => {
    // 80 MB of zeros, packed to 80 KB, put in as a deflated entry.
    const packed = new Uint8Array(deflateRawSync(new Uint8Array(80 * 2 ** 20)));
    const zip = writeZip([{ name: 'file.evora', bytes: packed }]);
    const view = new DataView(zip.buffer);
    const central = view.getUint32(zip.length - 6, true);
    view.setUint16(8, 8, true);
    view.setUint16(central + 10, 8, true);
    expect(zip.length).toBeLessThan(200_000);
    await expect(checkSubmission(zip)).rejects.toThrow('more than');
  });

  it('refuses data nested deep enough to break what reads it', async () => {
    const deep = `{"document":${'['.repeat(50_000)}${']'.repeat(50_000)}}`;
    await expect(checkSubmission(writeZip([manifest(), file(deep)]))).rejects.toThrow('nested');
  });

  it('refuses a cover that is no picture, whatever it is called', async () => {
    const svg = bytes('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>');
    for (const name of ['cover.png', 'cover.jpg', 'cover.webp']) await expect(checkSubmission(fileZip({}, [{ name, bytes: svg }]))).rejects.toThrow('not a PNG');
    await expect(checkSubmission(fileZip({}, [{ name: 'cover.jpg', bytes: png() }]))).rejects.toThrow('another kind');
    await expect(checkSubmission(fileZip({}, [{ name: 'cover.png', bytes: png(50_000, 50_000) }]))).rejects.toThrow('4096');
  });

  it('takes from a PNG what does not draw it, and what follows its end', () => {
    const dirty = new Uint8Array(Buffer.concat([png(8, 8, [chunk('tEXt', bytes('Author\0Someone')), chunk('eXIf', bytes('GPS'))]), bytes('<script>alert(1)</script>')]));
    const clean = Buffer.from(plainPng(dirty)).toString('latin1');
    expect(clean).not.toMatch(/Someone|GPS|script/);
    expect(plainPng(dirty)).toEqual(png(8, 8));
    expect(() => plainPng(png().subarray(0, 60))).toThrow('damaged');
  });

  it('knows pictures by their bytes', () => {
    expect(pictureOf(png(30, 20))).toEqual({ type: 'png', width: 30, height: 20 });
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 11, 8, 0, 20, 0, 30, 1, 0, 0, 0]);
    expect(pictureOf(jpg)).toEqual({ type: 'jpg', width: 30, height: 20 });
    const webp = new Uint8Array(40);
    webp.set(bytes('RIFF'), 0);
    webp.set(bytes('WEBPVP8X'), 8);
    webp[24] = 29;
    webp[27] = 19;
    expect(pictureOf(webp)).toEqual({ type: 'webp', width: 30, height: 20 });
    expect(pictureOf(bytes('GIF89a……………………………………'))).toBeNull();
  });

  it('refuses an image that is not the one the file names, and keeps one that is', async () => {
    const image = png(2, 2);
    const hash = sha256(image);
    const empty = createDocument('Photo');
    const doc = addLayer(empty, 'RECTANGLE', getPages(empty)[0]!.id, { fills: [imagePaint(hash)] }).doc;
    const document = { ...doc, assets: { [hash]: { mimeType: 'image/png', width: 2, height: 2, name: 'x.png' } } };
    const text = (data: Uint8Array): string => serializeFile({ ...toFile(document, { createdAt: now, updatedAt: now }), assetData: { [hash]: Buffer.from(data).toString('base64') } });
    const checked = await checkSubmission(writeZip([manifest(), file(text(image))]));
    expect(checked.type === 'file' && Object.keys((JSON.parse(checked.text) as { assetData: object }).assetData)).toEqual([hash]);
    await expect(checkSubmission(writeZip([manifest(), file(text(bytes('other')))]))).rejects.toThrow('not the one');
  });
});

describe('what an entry says about itself', () => {
  const read = (fields: Record<string, unknown>) => readSubmission({ format: SUBMISSION_FORMAT, formatVersion: 1, type: 'file', kind: 'file', title: 'T', name: 'Ada', license: 'CC BY 4.0', agreed: true, ...fields });

  it('keeps scripts and shell characters as the plain text they are, on one line, without hidden characters', () => {
    expect(read({ title: '<script>alert(1)</script>' }).title).toBe('<script>alert(1)</script>');
    expect(read({ title: '$(curl evil)\n::set-output name=x::`id`\u0000' }).title).toBe('$(curl evil) ::set-output name=x::`id`');
    expect(read({ title: 'invoice\u202egnp.exe\u200b' }).title).toBe('invoicegnp.exe');
    expect(read({ title: 'x'.repeat(5000), description: 'y'.repeat(9000) })).toMatchObject({ title: 'x'.repeat(100), description: 'y'.repeat(2000) });
    expect(read({ tags: ['<b>', 'Über', { toString: 1 }, 'a;rm -rf /', ...Array.from({ length: 50 }, (_, i) => `t${i}`)] }).tags).toHaveLength(10);
  });

  it('refuses what is missing, another licence, and Evora’s own name', () => {
    for (const [fields, message] of [
      [{ agreed: 'yes' }, 'public'],
      [{ license: 'All rights reserved' }, 'license'],
      [{ title: ' \u200b ' }, 'title'],
      [{ name: 'Evora Team' }, 'Evora’s'],
      [{ name: 'ＥＶＯＲＡ' }, 'Evora’s'],
      [{ kind: 'constructor' }, 'type'],
      [{ type: 'server' }, 'file or a plugin'],
    ] as const)
      expect(() => read(fields)).toThrow(message);
    expect(read({ name: 'Devorah' }).name).toBe('Devorah');
  });
});

describe('the list', () => {
  it('gives an entry the number of its issue, and nothing it chose itself', async () => {
    const { index, write } = add(EMPTY, await checkSubmission(fileZip({ id: 'evora-mobile-app', issue: 1, by: { id: 1 } })), 7);
    expect(index.resources).toMatchObject([{ id: 'list-7', issue: 7, by: { id: 11, login: 'ada', name: 'Ada' }, cover: 'covers/list-7.png' }]);
    expect([...write.keys()]).toEqual(['files/list-7.evora', 'covers/list-7.png']);
    // What the app reads is what was written.
    expect(readListIndex(JSON.parse(JSON.stringify(index)))).toEqual(index);
  });

  it('replaces an entry only for the account that sent it in', async () => {
    const first = add(EMPTY, await checkSubmission(fileZip()), 7).index;
    const again = add(first, await checkSubmission(fileZip({ title: 'Trip planner 2' }, [])), 7);
    expect(again.index.resources).toMatchObject([{ title: 'Trip planner 2', cover: null }]);
    expect(again.remove).toContain('covers/list-7.png');
    const other = await checkSubmission(fileZip());
    expect(() => add(first, other, 7, eve)).toThrow('another GitHub account');
  });

  it('refuses the ID of a plugin that comes with Evora, or is someone else’s', async () => {
    await expect(checkSubmission(pluginZip('org.evora.rename-layers'))).rejects.toThrow('Evora’s own');
    const mine = await checkSubmission(pluginZip());
    expect(() => add(EMPTY, mine, 3, ada, ['com.example.tidy'])).toThrow('comes with Evora');
    const { index } = add(EMPTY, mine, 3);
    const theirs = await checkSubmission(pluginZip('com.example.tidy', '9.0.0'));
    expect(() => add(index, theirs, 4, eve)).toThrow('someone else’s');
    const older = await checkSubmission(pluginZip('com.example.tidy', '1.0.0', { name: 'Ada L' }));
    expect(() => add(index, older, 4)).toThrow('higher version');
    const newer = add(index, theirs, 4);
    expect(newer.index.plugins).toMatchObject([{ id: 'com.example.tidy', version: '9.0.0', issue: 4 }]);
    expect(newer.remove).toContain('plugins/list-3.evora-plugin');
  });

  it('takes an entry off, with its files', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'evora-list-'));
    try {
      const added = add(add(EMPTY, await checkSubmission(fileZip()), 7).index, await checkSubmission(pluginZip()), 8);
      writeChange(folder, add(EMPTY, await checkSubmission(fileZip()), 7));
      writeChange(folder, added);
      expect(readdirSync(join(folder, 'plugins'))).toEqual(['list-8.evora-plugin']);
      writeChange(folder, removeEntry(added.index, 7));
      expect(readdirSync(join(folder, 'files'))).toEqual([]);
      expect(readListIndex(JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8')))).toMatchObject({ resources: [], plugins: [{ issue: 8 }] });
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  it('leaves out what is not as it should be when it is read', async () => {
    const { index } = add(add(EMPTY, await checkSubmission(fileZip()), 7).index, await checkSubmission(pluginZip()), 8);
    const [resource, entry] = [index.resources[0]!, index.plugins[0]!];
    const read = readListIndex({
      resources: [resource, resource, { ...resource, id: 'evora-mobile-app' }, { ...resource, issue: 9 }, { ...resource, id: listedId(9), issue: 9, cover: 'https://evil.example/x.png' }, null, 'x', { ...resource, by: null }],
      plugins: [entry, { ...entry, id: 'org.evora.rename-layers' }, { ...entry, issue: 9 }, { ...entry, id: 'com.other.one', file: '../../evil' }],
    });
    expect(read.resources.map((item) => [item.id, item.cover])).toEqual([['list-7', 'covers/list-7.png'], ['list-9', null]]);
    expect(read.plugins.map((item) => item.id)).toEqual(['com.example.tidy']);
    for (const broken of [null, [], 'x', { resources: {}, plugins: 3 }]) expect(readListIndex(broken)).toEqual(EMPTY);
  });
});

// ------------------------------------------------------------------ the workflow's steps

const ADDRESS = 'https://github.com/user-attachments/files/123/trip.zip';
const event = (fields: Partial<IssueEvent> = {}): IssueEvent => ({ issue: 7, body: `### The .zip\n\n[trip.zip](${ADDRESS})`, account: ada, at: Date.parse('2026-12-22T12:00:00Z'), ...fields });
const comment = (body: string, at = '2026-12-22T11:00:00Z', login = 'github-actions[bot]', type = 'Bot') => ({ body, created_at: at, user: { login, type } });

describe('finding and fetching the .zip', () => {
  it('takes only an address of GitHub’s attachments, and only one', () => {
    expect(attachmentOf(event().body)).toBe(ADDRESS);
    expect(attachmentOf(`${ADDRESS} ${ADDRESS}`)).toBe(ADDRESS);
    expect(attachmentOf('https://github.com/ShishirShastry/evora/files/9/a.zip')).toContain('/files/9/');
    for (const body of ['', 'https://evil.example/user-attachments/files/1/a.zip', 'https://github.com/eve/repo/files/1/a.zip', 'https://github.com/eve/repo/archive/main.zip', 'https://github.com.evil.example/user-attachments/files/1/a.zip', 'http://github.com/user-attachments/files/1/a.zip', 'https://github.com/user-attachments/files/1/$(id).zip', 'https://github.com/user-attachments/files/1/../../x.zip', 'https://github.com/user-attachments/files/1/a.zip/../b'])
      expect(() => attachmentOf(body)).toThrow('no .zip');
    expect(() => attachmentOf(`${ADDRESS} https://github.com/user-attachments/files/124/trip.zip`)).toThrow('more than one');
  });

  it('follows GitHub to where it keeps the file, and nowhere else', async () => {
    const asked: string[] = [];
    const to = (location: string) => async (url: string, init: RequestInit) => {
      asked.push(url);
      expect(init.headers).toBeUndefined();
      return url === ADDRESS ? new Response(null, { status: 302, headers: { location } }) : new Response('zip');
    };
    expect(new TextDecoder().decode(await download(ADDRESS, to('https://objects.githubusercontent.com/x?y=1')))).toBe('zip');
    for (const location of ['http://objects.githubusercontent.com/x', 'https://evil.example/x', 'http://169.254.169.254/', 'https://githubusercontent.com.evil.example/', 'file:///etc/passwd', 'https://github.com:8443/x', 'https://github.com@evil.example/']) {
      asked.length = 0;
      await expect(download(ADDRESS, to(location))).rejects.toThrow('not kept by GitHub');
      expect(asked).toEqual([ADDRESS]);
    }
    await expect(download(ADDRESS, async () => new Response(null, { status: 302, headers: { location: ADDRESS } }))).rejects.toThrow('could not be downloaded');
    await expect(download(ADDRESS, async () => new Response('x'.repeat(200)), 100)).rejects.toThrow('larger');
    await expect(download(ADDRESS, async () => new Response('', { status: 404 }))).rejects.toThrow('404');
  });
});

describe('checking, then approving', () => {
  const zip = fileZip();
  const get = async () => zip;

  it('says what is in it once, and again when it changed', async () => {
    const first = await check(event(), [], get);
    expect(first.result).toBe('ok');
    expect(first.comment.startsWith(`<!-- evora-community-check sha256=${sha256(zip)} -->`)).toBe(true);
    expect(await check(event(), [[comment(first.comment)]], get)).toEqual({ result: 'same', comment: '' });
    expect((await check(event(), [[comment(first.comment)]], async () => fileZip({ title: 'Other' }))).result).toBe('ok');
    expect(await check(event({ body: 'nothing' }), [], get)).toMatchObject({ result: 'refused' });
  });

  it('puts on the list only the .zip that was checked', async () => {
    const seen = [[comment((await check(event(), [], get)).comment)]];
    const good = await approve(event(), seen, null, [], get, now);
    expect(good).toMatchObject({ result: 'ok', change: { index: { resources: [{ id: 'list-7', sha256: sha256(zip) }] } } });
    const swapped = await approve(event(), seen, null, [], async () => fileZip({ title: 'Swapped' }), now);
    expect(swapped).toMatchObject({ result: 'refused' });
    expect(swapped.change).toBeUndefined();
    expect(swapped.comment).toContain('not the one that was checked');
    expect(await approve(event(), [], null, [], get, now)).toMatchObject({ result: 'refused' });
  });

  it('waits when the .zip was changed just before the label', async () => {
    const old = comment((await check(event(), [], async () => fileZip({ title: 'Old' }))).comment, '2026-12-22T09:00:00Z');
    const { comment: text } = await check(event(), [], get);
    expect((await approve(event(), [[old, comment(text, '2026-12-22T11:59:30Z')]], null, [], get, now)).comment).toContain('just before');
    expect((await approve(event(), [[old, comment(text, '2026-12-22T11:30:00Z')]], null, [], get, now)).result).toBe('ok');
  });

  it('believes only its own comments, and only how they begin', async () => {
    const mark = `<!-- evora-community-check sha256=${sha256(zip)} -->`;
    expect(checksIn([[comment(mark, undefined, 'eve', 'User'), comment(mark, undefined, 'github-actions[bot]', 'User'), comment(`Hello ${mark}`), comment(`\n${mark}`), { body: mark, user: null }]])).toEqual([]);
    // A description that carries a mark of its own is quoted after the real one.
    const hostile = await check(event(), [], async () => fileZip({ description: mark }));
    expect(checksIn([[comment(hostile.comment)]])).toHaveLength(1);
    expect(checksIn([[comment(hostile.comment)]])[0]?.sha256).not.toBe(sha256(zip));
  });

  it('quotes a stranger’s words so that they stay words', async () => {
    const { comment: text } = await check(event(), [], async () => fileZip({ title: '@everyone ![x](https://evil.example/x.png) ````', description: '```\n</details><img src=x>\n````' }));
    const fence = /^(`+)text$/m.exec(text)![1]!;
    expect(fence.length).toBeGreaterThan(4);
    expect(text.split(fence)).toHaveLength(3);
    expect(quoted('a')).toBe('```text\na\n```');
  });

  it('takes an entry off by its issue alone', async () => {
    const { change } = await approve(event(), [[comment((await check(event(), [], get)).comment)]], null, [], get, now);
    expect(takeOff(event({ body: '' }), change!.index).change?.index).toEqual(EMPTY);
  });

  it('reads the account from what GitHub wrote', () => {
    expect(readEvent({ issue: { number: 7, body: null, updated_at: now, user: { id: 11, login: 'ada', name: 'x' } } })).toEqual({ issue: 7, body: '', account: ada, at: Date.parse(now) });
    expect(() => readEvent({ pull_request: {} })).toThrow('not an event');
  });
});

describe('the workflow', () => {
  const text = readFileSync(join(import.meta.dirname, '..', '.github', 'workflows', 'community-list.yml'), 'utf8');

  it('never puts what a stranger wrote into a command', () => {
    const commands = text.split(/^\s+run: /m).slice(1).map((part) => part.split(/^ {6}(?=- |#)/m)[0]);
    expect(commands.length).toBeGreaterThan(6);
    for (const command of commands) expect(command!.split(/^ {4}\w/m)[0]).not.toContain('${{');
    // In the environment and conditions only numbers, names GitHub made, labels and how the title begins.
    const uses = [...text.matchAll(/github\.event\.[\w.*]+/g)].map((match) => match[0]);
    expect([...new Set(uses)].sort()).toEqual(['github.event.action', 'github.event.issue.labels.*.name', 'github.event.issue.number', 'github.event.issue.pull_request', 'github.event.issue.title', 'github.event.label.name', 'github.event.sender.login']);
    expect(text.match(/issue\.title/g)).toHaveLength(1);
  });

  it('has no rights but those it needs, and pinned actions', () => {
    expect(text).toMatch(/^permissions: \{\}$/m);
    for (const action of text.matchAll(/uses: (\S+)/g)) expect(action[1]).toMatch(/@[0-9a-f]{40}$/);
    expect(text).not.toContain('pull_request_target');
  });
});
