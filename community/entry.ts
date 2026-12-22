/**
 * Checks what someone sent in for the public list, and puts it on the list.
 * Everything in it was written by a stranger. It is read, never run: the file
 * and the plugin go through Evora's own parsers and are written again from
 * what those understood, and every name on the disk is made here.
 *
 * `community/submission.ts` runs this for `.github/workflows/community-list.yml`.
 */
import { createHash } from 'node:crypto';
import { base64ToBytes, parseFile, referencedAssetHashes, serializeFile } from '../src/core';
import { readZip } from '../src/core/files/zip';
import { inflateRaw } from '../src/persistence/compression';
import { nestedDeeperThan } from '../src/persistence/files';
import { compareVersions, parseBundle, serializeBundle, type PluginBundle } from '../src/plugins/manifest';
import {
  COVER_NAMES,
  FILE_NAME,
  isEvoraPluginId,
  listedId,
  MANIFEST_NAME,
  MAX_SUBMISSION_BYTES,
  PLUGIN_NAME,
  readSubmission,
  type ListedEntryPlugin,
  type ListedResource,
  type ListIndex,
  type Sender,
  type Submission,
} from '../src/ui/community/listFormat';

/** What the entries of a .zip may come to, unpacked. */
export const MAX_UNPACKED_BYTES = 60 * 1024 * 1024;
const MAX_LAYERS = 100_000;
const MAX_COVER_BYTES = 3 * 1024 * 1024;
const MAX_COVER_SIDE = 4096;

/** Something is wrong with what was sent; the message is for the person who sent it. */
export class EntryError extends Error {}

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

// ------------------------------------------------------------------ the cover

export interface Picture {
  type: 'png' | 'jpg' | 'webp';
  width: number;
  height: number;
}

const ascii = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));

/** What picture these bytes are, by the bytes alone; null for anything that is no PNG, JPEG or WebP. */
export function pictureOf(bytes: Uint8Array): Picture | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length > 33 && ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n' && ascii(bytes, 12, 4) === 'IHDR') return { type: 'png', width: view.getUint32(16), height: view.getUint32(20) };
  if (bytes.length > 30 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    const form = ascii(bytes, 12, 4);
    const three = (at: number): number => view.getUint16(at, true) | ((bytes[at + 2] as number) << 16);
    if (form === 'VP8X') return { type: 'webp', width: three(24) + 1, height: three(27) + 1 };
    if (form === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return { type: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (form === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) return { type: 'webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    return null;
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let at = 2;
    while (at + 9 < bytes.length && bytes[at] === 0xff) {
      const marker = bytes[at + 1] as number;
      if (marker === 0xff) {
        at++;
        continue;
      }
      // A frame header, of whichever kind: height, then width.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: 'jpg', height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
      if (marker === 0xda || marker === 0xd9) return null;
      at += 2 + Math.max(2, view.getUint16(at + 2));
    }
  }
  return null;
}

/** A PNG with only what draws it: no texts, no second picture, nothing after its end. */
export function plainPng(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = [bytes.subarray(0, 8)];
  for (let at = 8; ; ) {
    if (at + 12 > bytes.length) throw new EntryError('The cover is damaged.');
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) throw new EntryError('The cover is damaged.');
    const type = ascii(bytes, at + 4, 4);
    if (['IHDR', 'PLTE', 'tRNS', 'gAMA', 'sRGB', 'IDAT', 'IEND'].includes(type)) parts.push(bytes.subarray(at, end));
    if (type === 'IEND') break;
    at = end;
  }
  return new Uint8Array(Buffer.concat(parts));
}

function checkCover(name: string, bytes: Uint8Array): { type: Picture['type']; bytes: Uint8Array } {
  if (bytes.length > MAX_COVER_BYTES) throw new EntryError('The cover is larger than 3 MB.');
  const picture = pictureOf(bytes);
  if (!picture) throw new EntryError('The cover is not a PNG, JPEG or WebP picture.');
  if (name !== `cover.${picture.type}`) throw new EntryError(`The cover is named ${name}, but its content is of another kind.`);
  if (picture.width < 1 || picture.height < 1 || picture.width > MAX_COVER_SIDE || picture.height > MAX_COVER_SIDE) throw new EntryError(`The cover may be at most ${MAX_COVER_SIDE} pixels wide and high.`);
  return { type: picture.type, bytes: picture.type === 'png' ? plainPng(bytes) : bytes };
}

// ------------------------------------------------------------------ the .zip

export type Checked = {
  sha256: string;
  submission: Submission;
  /** What a person looking at it should know, one fact a line. */
  facts: string[];
} & ({ type: 'file'; text: string; cover: { type: Picture['type']; bytes: Uint8Array } | null } | { type: 'plugin'; bundle: PluginBundle });

function json(bytes: Uint8Array, what: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new EntryError(`${what} in the .zip is damaged: it is not JSON.`);
  }
  if (nestedDeeperThan(value)) throw new EntryError(`${what} in the .zip is nested too deeply.`);
  return value;
}

/** The file, written again from what Evora read: only the parts it knows, and only the images it uses, each checked against its name. */
function checkFile(raw: unknown): { text: string; facts: string[] } {
  const { file, repairs } = parseFile(raw);
  const { document } = file;
  const nodes = Object.values(document.nodes);
  if (nodes.length > MAX_LAYERS) throw new EntryError(`The file has more than ${MAX_LAYERS} layers.`);
  const given = (raw as { assetData?: unknown }).assetData;
  const data = typeof given === 'object' && given !== null ? (given as Record<string, unknown>) : {};
  const assetData: Record<string, string> = {};
  const missing: string[] = [];
  for (const hash of referencedAssetHashes(document)) {
    const encoded = Object.hasOwn(data, hash) ? data[hash] : undefined;
    const bytes = typeof encoded === 'string' ? base64ToBytes(encoded) : null;
    if (!bytes) missing.push(hash);
    else if (sha256(bytes) !== hash) throw new EntryError('An image in the file is not the one the file names.');
    else assetData[hash] = Buffer.from(bytes).toString('base64');
  }
  const pages = nodes.filter((node) => node.type === 'PAGE').length;
  const code = nodes.filter((node) => 'code' in node && node.code).length;
  const facts = [`Pages: ${pages}, layers: ${nodes.length - pages}, images and fonts: ${Object.keys(assetData).length}`];
  if (missing.length > 0) facts.push(`Images that are missing: ${missing.length}`);
  if (code > 0) facts.push(`CODE LAYERS: ${code}. They hold a stranger's HTML and JavaScript, which runs apart from Evora when someone presses Run. Read them.`);
  if (repairs.length > 0) facts.push(`Repaired while reading: ${repairs.length} thing(s)`);
  return { text: serializeFile({ ...file, ...(Object.keys(assetData).length > 0 ? { assetData } : {}) }), facts };
}

function pluginFacts({ manifest, code, ui }: PluginBundle): string[] {
  return [
    `Plugin ID: ${manifest.id}, version ${manifest.version}, ${manifest.kind}`,
    `Asks for: ${manifest.permissions.join(', ') || 'no permissions'}`,
    `INTERNET: ${manifest.networkAccess ? manifest.networkAccess.allowedDomains.join(', ') : 'none'}`,
    `Code: ${code.length} characters${ui ? `, window: ${ui.length} characters` : ''}. Read it before approving.`,
  ];
}

/** Reads a .zip that was sent in, and checks all of it. Throws with what is wrong, in words. */
export async function checkSubmission(zip: Uint8Array): Promise<Checked> {
  if (zip.length > MAX_SUBMISSION_BYTES) throw new EntryError('The .zip is larger than 25 MB.');
  try {
    const entries = new Map<string, Uint8Array>();
    // At most a manifest, a file and a cover.
    for (const entry of await readZip(zip, inflateRaw, MAX_UNPACKED_BYTES, 3)) {
      if (![MANIFEST_NAME, FILE_NAME, PLUGIN_NAME, ...COVER_NAMES].includes(entry.name)) throw new EntryError('The .zip holds a file that does not belong there. Send the one Evora saved, unchanged.');
      if (entries.has(entry.name)) throw new EntryError('The .zip holds two files with one name.');
      entries.set(entry.name, entry.bytes);
    }
    const manifest = entries.get(MANIFEST_NAME);
    if (!manifest) throw new EntryError('This .zip was not made by Evora’s Publish to Community.');
    if (manifest.length > 100_000) throw new EntryError(`${MANIFEST_NAME} is too large.`);
    const submission = readSubmission(json(manifest, MANIFEST_NAME));
    const base = { sha256: sha256(zip), submission };
    const file = entries.get(FILE_NAME);
    const plugin = entries.get(PLUGIN_NAME);
    const covers = COVER_NAMES.flatMap((name) => (entries.has(name) ? [checkCover(name, entries.get(name) as Uint8Array)] : []));
    if (submission.type === 'plugin') {
      if (!plugin || entries.size !== 2) throw new EntryError('A plugin’s .zip holds the plugin and nothing else.');
      const bundle = parseBundle(json(plugin, PLUGIN_NAME));
      if (isEvoraPluginId(bundle.manifest.id)) throw new EntryError(`The plugin ID ${bundle.manifest.id} is one of Evora’s own. Give the plugin another.`);
      return { ...base, type: 'plugin', bundle, facts: pluginFacts(bundle) };
    }
    if (!file || plugin || covers.length > 1) throw new EntryError('A file’s .zip holds the file, and at most one cover.');
    return { ...base, type: 'file', cover: covers[0] ?? null, ...checkFile(json(file, FILE_NAME)) };
  } catch (error) {
    throw error instanceof EntryError ? error : new EntryError(error instanceof Error ? error.message : 'The .zip could not be read.');
  }
}

// ------------------------------------------------------------------ the list

export interface ListChange {
  index: ListIndex;
  /** Files to write, by their path in the list. */
  write: Map<string, Uint8Array | string>;
  /** Files to take away, if they are there. */
  remove: string[];
}

/** Every file an entry may have. The number is the issue's, so that no name comes from what was sent. */
function pathsOf(issue: number): string[] {
  const id = listedId(issue);
  return [`files/${id}.evora`, ...['png', 'jpg', 'webp'].map((type) => `covers/${id}.${type}`), `plugins/${id}.evora-plugin`];
}

const without = (index: ListIndex, issue: number): ListIndex => ({ resources: index.resources.filter((entry) => entry.issue !== issue), plugins: index.plugins.filter((entry) => entry.issue !== issue) });
const newestFirst = (a: { updatedAt: string; issue: number }, b: { updatedAt: string; issue: number }): number => b.updatedAt.localeCompare(a.updatedAt) || b.issue - a.issue;

function checkIssue(issue: number): void {
  if (!Number.isSafeInteger(issue) || issue < 1) throw new EntryError('The issue has no number.');
}

/**
 * The list with an entry added, or replaced by its newer version. An entry
 * belongs to the GitHub account that sent it in first; nobody else's replaces
 * it. `taken` are the IDs of the plugins that come with Evora.
 */
export function addEntry(index: ListIndex, checked: Checked, from: { issue: number; account: { id: number; login: string }; now: string; taken: readonly string[] }): ListChange {
  checkIssue(from.issue);
  const { submission } = checked;
  const by: Sender = { id: from.account.id, login: from.account.login, name: submission.name };
  const id = listedId(from.issue);
  const before = [...index.resources, ...index.plugins].find((entry) => entry.issue === from.issue);
  if (before && before.by.id !== by.id) throw new EntryError('This entry belongs to another GitHub account.');
  const shared = { by, issue: from.issue, sha256: checked.sha256, license: submission.license, updatedAt: from.now };
  const write = new Map<string, Uint8Array | string>();
  const stale = new Set([from.issue]);
  let next: ListIndex;
  if (checked.type === 'plugin') {
    const { manifest } = checked.bundle;
    if (isEvoraPluginId(manifest.id) || from.taken.includes(manifest.id)) throw new EntryError(`The plugin ID ${manifest.id} is taken by a plugin that comes with Evora. Give the plugin another.`);
    const same = index.plugins.find((entry) => entry.id === manifest.id);
    if (same && same.by.id !== by.id) throw new EntryError(`The plugin ID ${manifest.id} is taken by someone else’s plugin on the list. Give the plugin another.`);
    if (same && same.sha256 !== checked.sha256 && compareVersions(manifest.version, same.version) <= 0) throw new EntryError(`Version ${same.version} of this plugin is on the list. Give the new one a higher version, and send it again.`);
    // Sent in again with an issue of its own: it takes the older one's place.
    if (same) stale.add(same.issue);
    const file = `plugins/${id}.evora-plugin`;
    write.set(file, serializeBundle(checked.bundle));
    const entry: ListedEntryPlugin = { id: manifest.id, name: manifest.name, description: manifest.description, version: manifest.version, kind: manifest.kind, author: by.name, file, ...shared };
    next = [...stale].reduce(without, index);
    next = { ...next, plugins: [entry, ...next.plugins].sort(newestFirst) };
  } else {
    write.set(`files/${id}.evora`, checked.text);
    const cover = checked.cover ? `covers/${id}.${checked.cover.type}` : null;
    if (checked.cover && cover) write.set(cover, checked.cover.bytes);
    const { kind, title, description, tags } = submission;
    const entry: ListedResource = { id, kind, title, description, tags, createdAt: (before && 'createdAt' in before && before.createdAt) || from.now, cover, ...shared };
    next = without(index, from.issue);
    next = { ...next, resources: [entry, ...next.resources].sort(newestFirst) };
  }
  return { index: next, write, remove: [...stale].flatMap(pathsOf).filter((path) => !write.has(path)) };
}

/** The list without what was sent in with an issue. */
export function removeEntry(index: ListIndex, issue: number): ListChange {
  checkIssue(issue);
  return { index: without(index, issue), write: new Map(), remove: pathsOf(issue) };
}
