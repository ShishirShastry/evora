/**
 * The public list: what people offer to everyone, free, on GitHub. It is the
 * branch `community-list` of Evora's own repository, in the same form as
 * `public/community/`. This file says what is sent in and what the list
 * holds, and is shared by the app and by the program that checks entries
 * (`community/entry.ts`), so it imports only types and the plugin format.
 *
 * Everything here was written by someone unknown: it is checked when it is
 * sent in, and again each time it is read.
 */
import type { ResourceKind } from '../../collab/community';
import type { IncludedIndex, IncludedPlugin, IncludedResource } from './included';

export const REPOSITORY = 'ShishirShastry/evora';
export const REPOSITORY_URL = `https://github.com/${REPOSITORY}`;
/** The only address the app reads the list from (the Content-Security-Policy allows no other: src/persistence/desktopContract.ts, server/static.ts). */
export const LIST_URL = `https://raw.githubusercontent.com/${REPOSITORY}/community-list/`;

export const LIST_KINDS: readonly ResourceKind[] = ['file', 'template', 'ui-kit', 'components', 'icons'];

/** What a file, or a plugin, may be given away under; the first is offered first. */
export const FILE_LICENSES = ['CC BY 4.0', 'CC0 1.0', 'MIT'] as const;
export const PLUGIN_LICENSES = ['MIT', 'Apache 2.0', 'GPL 3.0'] as const;

export const SUBMISSION_FORMAT = 'evora-community-entry';
/** GitHub takes a .zip of at most 25 MB in an issue. */
export const MAX_SUBMISSION_BYTES = 25 * 1024 * 1024;
/** The names a .zip that is sent in may hold, and no others. */
export const MANIFEST_NAME = 'manifest.json';
export const FILE_NAME = 'file.evora';
export const PLUGIN_NAME = 'plugin.evora-plugin';
export const COVER_NAMES = ['cover.png', 'cover.jpg', 'cover.webp'] as const;

/** `manifest.json` of a .zip that is sent in. */
export interface Submission {
  format: typeof SUBMISSION_FORMAT;
  formatVersion: 1;
  type: 'file' | 'plugin';
  /** For a file. A plugin says these things itself. */
  kind: ResourceKind;
  title: string;
  description: string;
  tags: string[];
  /** The name shown beside it. */
  name: string;
  license: string;
  /** That it will be public, and that the sender made it or may share it. */
  agreed: true;
}

export class SubmissionError extends Error {}

/** Text on one line, without characters that hide, reverse or break it. */
export function plainLine(value: unknown, max: number): string {
  return typeof value === 'string' ? cutAt(tidy(value).replace(/\s+/gu, ' ').trim(), max) : '';
}

/** Text that may have paragraphs, cleaned the same way. */
export function plainText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const lines = value.replace(/\r\n?/g, '\n').split('\n').map((line) => tidy(line).replace(/\s+$/u, ''));
  return cutAt(lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), max);
}

// Control and formatting characters (which include those that turn the direction of text round), except the joiners emoji and some scripts need.
const tidy = (text: string): string => text.replace(/[\p{Cc}\p{Co}\p{Cs}\u2028\u2029]/gu, ' ').replace(/(?![\u200c\u200d])\p{Cf}/gu, '');
const cutAt = (text: string, max: number): string => (text.length <= max ? text : Array.from(text.slice(0, max)).join('').replace(/[\ud800-\udbff]$/, ''));

export function plainTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags = value.map((tag) => plainLine(tag, 30).toLowerCase().replace(/[^\p{L}\p{M}\p{N} -]/gu, '').trim()).filter(Boolean);
  return [...new Set(tags)].slice(0, 10);
}

const object = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** Checks what a .zip says about itself, or says in words what is wrong with it. */
export function readSubmission(raw: unknown): Submission {
  const from = object(raw);
  if (!from || from.format !== SUBMISSION_FORMAT) throw new SubmissionError('This .zip was not made by Evora’s Publish to Community.');
  if (from.formatVersion !== 1) throw new SubmissionError('This .zip was made by a newer version of Evora than this check knows.');
  const type = from.type;
  if (type !== 'file' && type !== 'plugin') throw new SubmissionError('The entry must be a file or a plugin.');
  const kind = type === 'plugin' ? 'file' : from.kind;
  if (!LIST_KINDS.includes(kind as ResourceKind)) throw new SubmissionError('The entry has no type that is known.');
  const title = plainLine(from.title, 100);
  if (!title) throw new SubmissionError('The entry needs a title.');
  const name = plainLine(from.name, 60);
  if (!name) throw new SubmissionError('The entry needs a name to show.');
  // Whatever is by Evora comes with Evora.
  if (/(?<!\p{L})evora(?!\p{L})/iu.test(name.normalize('NFKC'))) throw new SubmissionError('The name to show cannot be Evora’s.');
  const licenses: readonly string[] = type === 'plugin' ? PLUGIN_LICENSES : FILE_LICENSES;
  if (typeof from.license !== 'string' || !licenses.includes(from.license)) throw new SubmissionError(`The license must be one of ${licenses.join(', ')}.`);
  if (from.agreed !== true) throw new SubmissionError('The entry does not say that it may be public.');
  return { format: SUBMISSION_FORMAT, formatVersion: 1, type, kind: kind as ResourceKind, title, description: plainText(from.description, 2000), tags: plainTags(from.tags), name, license: from.license, agreed: true };
}

// ------------------------------------------------------------------ the list itself

/** Who sent an entry in: their GitHub account, and the name they chose. */
export interface Sender {
  id: number;
  login: string;
  name: string;
}

interface FromSender {
  by: Sender;
  /** The issue it was sent in with. */
  issue: number;
  /** The SHA-256 of the .zip that was approved. */
  sha256: string;
}

export interface ListedResource extends IncludedResource, FromSender {
  /** Its cover, in `covers/`, or none. */
  cover: string | null;
}
export interface ListedEntryPlugin extends IncludedPlugin, FromSender {
  license: string;
}

/** `index.json` of the list, the newest first. */
export interface ListIndex extends IncludedIndex {
  resources: ListedResource[];
  plugins: ListedEntryPlugin[];
}

const PREFIX = 'list-';
export const isListed = (resourceId: string): boolean => resourceId.startsWith(PREFIX);
export const listedId = (issue: number): string => `${PREFIX}${issue}`;

const MAX_ENTRIES = 5000;
const PLUGIN_ID = /^[a-z0-9]+([.-][a-z0-9]+)+$/;
const PLUGIN_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

/** Whether a plugin ID is Evora's own, which no entry may have. */
export const isEvoraPluginId = (id: string): boolean => /^(org\.|com\.|io\.)?evora([.-]|$)/.test(id);

function time(value: unknown): string | null {
  const at = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

function common(raw: unknown): (FromSender & { createdAt: string; updatedAt: string; description: string; license: string }) | null {
  const from = object(raw);
  const by = object(from?.by);
  if (!from || !by) return null;
  const { issue, sha256 } = from;
  const updatedAt = time(from.updatedAt);
  const name = plainLine(by.name, 60);
  if (typeof issue !== 'number' || !Number.isSafeInteger(issue) || issue < 1 || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null;
  if (typeof by.id !== 'number' || !Number.isSafeInteger(by.id) || by.id < 1 || typeof by.login !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(by.login) || !name || !updatedAt) return null;
  return { by: { id: by.id, login: by.login, name }, issue, sha256, createdAt: time(from.createdAt) ?? updatedAt, updatedAt, description: plainText(from.description, 2000), license: plainLine(from.license, 30) };
}

function resourceOf(raw: unknown): ListedResource | null {
  const shared = common(raw);
  const from = object(raw);
  if (!shared || !from) return null;
  const id = listedId(shared.issue);
  const title = plainLine(from.title, 100);
  if (from.id !== id || !title || !LIST_KINDS.includes(from.kind as ResourceKind)) return null;
  const cover = ['png', 'jpg', 'webp'].map((type) => `covers/${id}.${type}`).find((path) => path === from.cover) ?? null;
  return { id, kind: from.kind as ResourceKind, title, tags: plainTags(from.tags), cover, ...shared };
}

function pluginOf(raw: unknown): ListedEntryPlugin | null {
  const shared = common(raw);
  const from = object(raw);
  if (!shared || !from) return null;
  const file = `plugins/${listedId(shared.issue)}.evora-plugin`;
  const { id, version, kind } = from;
  const name = plainLine(from.name, 60);
  if (typeof id !== 'string' || id.length > 100 || !PLUGIN_ID.test(id) || isEvoraPluginId(id) || typeof version !== 'string' || !PLUGIN_VERSION.test(version) || !name || (kind !== 'plugin' && kind !== 'widget') || from.file !== file) return null;
  const { createdAt: _createdAt, ...rest } = shared;
  return { id, name, version, kind, author: shared.by.name, file, ...rest };
}

/** Reads the list. An entry that is not as it should be is left out; so is a second one with the same ID. */
export function readListIndex(raw: unknown): ListIndex {
  const from = object(raw);
  const all = <T extends { id: string }>(value: unknown, read: (raw: unknown) => T | null): T[] => {
    const seen = new Set<string>();
    return (Array.isArray(value) ? value : []).slice(0, MAX_ENTRIES).flatMap((item) => {
      const entry = read(item);
      if (!entry || seen.has(entry.id)) return [];
      seen.add(entry.id);
      return [entry];
    });
  };
  return { resources: all(from?.resources, resourceOf), plugins: all(from?.plugins, pluginOf) };
}

// ------------------------------------------------------------------ on GitHub

/** The form that sends an entry in, filled in with its title. The .zip itself is dropped there by hand. */
export function submissionUrl(title: string): string {
  return `${REPOSITORY_URL}/issues/new?${new URLSearchParams({ template: 'community-entry.yml', title: `Community: ${plainLine(title, 100)}` })}`;
}

/** The form that reports an entry. */
export function reportUrl(entry: { title: string; issue: number }): string {
  const body = `Entry: ${REPOSITORY_URL}/issues/${entry.issue}\n\nWhat is wrong with it:\n`;
  return `${REPOSITORY_URL}/issues/new?${new URLSearchParams({ title: `Report: ${plainLine(entry.title, 100)}`, body })}`;
}
