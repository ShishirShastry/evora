/**
 * The steps of `.github/workflows/community-list.yml` that deal with what was
 * sent in. It is given files and no token, changes nothing online, and is
 * built into one file first (`community/vite.config.ts`):
 *
 *   submission.mjs check   <event.json> <comments.json> <out>
 *   submission.mjs approve <event.json> <comments.json> <out> <list> <public/community/index.json>
 *   submission.mjs remove  <event.json> <comments.json> <out> <list>
 *
 * The event is the one GitHub wrote; its texts are read as data. `<out>` gets
 * `comment.md`, for the issue (empty when there is nothing to say), and
 * `result` (`ok`, `refused` or `same`). `<list>` is the branch
 * `community-list` checked out, changed in place.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MAX_SUBMISSION_BYTES, readListIndex, REPOSITORY } from '../src/ui/community/listFormat';
import { addEntry, checkSubmission, EntryError, removeEntry, sha256, type Checked, type ListChange } from './entry';

// ------------------------------------------------------------------ the event

export interface IssueEvent {
  issue: number;
  body: string;
  account: { id: number; login: string };
  /** When what this event tells of happened. */
  at: number;
}

export function readEvent(raw: unknown): IssueEvent {
  const issue = (raw as { issue?: { number?: unknown; body?: unknown; updated_at?: unknown; user?: { id?: unknown; login?: unknown } } } | null)?.issue;
  const { id, login } = issue?.user ?? {};
  if (typeof issue?.number !== 'number' || typeof id !== 'number' || typeof login !== 'string') throw new Error('This is not an event of an issue.');
  return { issue: issue.number, body: typeof issue.body === 'string' ? issue.body : '', account: { id, login }, at: Date.parse(String(issue.updated_at)) };
}

/** The one .zip dropped on the issue: an address of GitHub's own attachments, and nothing else. */
export function attachmentOf(body: string, repository = REPOSITORY): string {
  const [owner = '', name = ''] = repository.split('/').map((part) => part.replace(/[^A-Za-z0-9_-]/g, '\\$&'));
  const pattern = new RegExp(`https://github\\.com/(?:user-attachments|${owner}/${name})/files/\\d{1,20}/[A-Za-z0-9._-]{1,200}\\.zip(?![A-Za-z0-9._/-])`, 'g');
  const found = [...new Set(body.match(pattern) ?? [])];
  if (found.length === 0) throw new EntryError('There is no .zip on this issue. Edit it, and drop the .zip that Evora saved where the form says so.');
  if (found.length > 1) throw new EntryError('There is more than one .zip on this issue. Edit it, and leave only the newest.');
  return found[0] as string;
}

// ------------------------------------------------------------------ the download

/** Where GitHub sends a request for an attachment. */
const allowedHost = (url: URL): boolean => url.protocol === 'https:' && url.port === '' && url.username === '' && (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com') || /^github-production-[a-z0-9-]+\.s3\.amazonaws\.com$/.test(url.hostname));

export async function download(address: string, get: (url: string, init: RequestInit) => Promise<Response> = fetch, limit = MAX_SUBMISSION_BYTES): Promise<Uint8Array> {
  let url = new URL(address);
  for (let hop = 0; hop < 4; hop++) {
    if (!allowedHost(url)) throw new EntryError('The .zip is not kept by GitHub.');
    const response = await get(url.toString(), { redirect: 'manual', signal: AbortSignal.timeout(60_000) });
    const next = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && next) {
      await response.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    if (!response.ok || !response.body) throw new EntryError(`GitHub answered ${response.status} for the .zip. Edit the issue and drop it there again.`);
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel();
        throw new EntryError('The .zip is larger than 25 MB.');
      }
      chunks.push(value);
    }
    return new Uint8Array(Buffer.concat(chunks));
  }
  throw new EntryError('The .zip could not be downloaded.');
}

// ------------------------------------------------------------------ the comments

const MARK = '<!-- evora-community-check sha256=';

interface Check {
  sha256: string;
  at: number;
}

/** What the checks said before, the newest last. Only comments of the workflow itself count, and only how they begin: the rest of one quotes what was sent in. */
export function checksIn(comments: unknown): Check[] {
  // `gh api --paginate --slurp` gives a list of pages.
  const all = (Array.isArray(comments) ? comments : []).flat() as { body?: unknown; created_at?: unknown; user?: { login?: unknown; type?: unknown } | null }[];
  return all
    .filter((comment) => comment?.user?.login === 'github-actions[bot]' && comment.user.type === 'Bot' && typeof comment.body === 'string')
    .flatMap((comment) => {
      const match = /^<!-- evora-community-check sha256=([0-9a-f]{64}|none) -->/.exec(comment.body as string);
      return match ? [{ sha256: match[1] as string, at: Date.parse(String(comment.created_at)) }] : [];
    })
    .sort((a, b) => a.at - b.at);
}

/** Text from a stranger, shown as it is: in a block of code, which nobody is named, linked or pictured from. */
export function quoted(whole: string): string {
  const text = whole.length > 6000 ? `${whole.slice(0, 6000)}…` : whole;
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((run) => run[0].length + 1)));
  return `${fence}text\n${text}\n${fence}`;
}

const NEXT = 'A person looks at it next. If it is approved, it shows in Evora’s Community within a few minutes. If you edit this issue and drop another .zip, that one is checked again.';

export function checkedComment(checked: Checked): string {
  const { submission: entry } = checked;
  const lines = [`Title: ${entry.title}`, `Shown as by: ${entry.name}`, `Licence: ${entry.license}`, ...(checked.type === 'file' ? [`Type: ${entry.kind}`, `Tags: ${entry.tags.join(', ') || 'none'}`, `Cover: ${checked.cover ? checked.cover.type : 'none'}`] : []), ...checked.facts, '', checked.type === 'plugin' ? checked.bundle.manifest.description : entry.description];
  return `${MARK}${checked.sha256} -->\nThe .zip was read, and nothing is wrong with its form.\n\n${quoted(lines.join('\n').trim())}\n\n${NEXT}\n\nSHA-256 of the .zip: \`${checked.sha256}\`\n`;
}

const refusedComment = (error: EntryError): string => `${MARK}none -->\nThis cannot be listed as it is:\n\n${quoted(error.message)}\n\nEdit the issue to put it right; it is then checked again.\n`;

// ------------------------------------------------------------------ the steps

export interface Outcome {
  result: 'ok' | 'refused' | 'same';
  comment: string;
  change?: ListChange;
}

type Get = (url: string) => Promise<Uint8Array>;

/** When the issue is opened or edited: says what is in the .zip, once for each .zip. */
export async function check(event: IssueEvent, comments: unknown, get: Get = download): Promise<Outcome> {
  const last = checksIn(comments).at(-1);
  try {
    const zip = await get(attachmentOf(event.body));
    if (last?.sha256 === sha256(zip)) return { result: 'same', comment: '' };
    return { result: 'ok', comment: checkedComment(await checkSubmission(zip)) };
  } catch (error) {
    if (!(error instanceof EntryError)) throw error;
    return { result: 'refused', comment: refusedComment(error) };
  }
}

/** A .zip changed this shortly before the label came may not be the one that was looked at. */
const SETTLED_MS = 5 * 60_000;

/** When a maintainer approves: the same .zip as was checked and looked at goes on the list. */
export async function approve(event: IssueEvent, comments: unknown, list: unknown, taken: readonly string[], get: Get = download, now = new Date().toISOString()): Promise<Outcome> {
  try {
    const checks = checksIn(comments);
    const last = checks.at(-1);
    if (!last || last.sha256 === 'none') throw new EntryError('The check has not passed for this issue, so there is nothing to approve. Wait for its comment, look at the .zip, and add the label again.');
    if (checks.length > 1 && !(event.at - last.at >= SETTLED_MS)) throw new EntryError('The .zip was changed just before the label was added. Look at it as it is now, and add the label again in five minutes.');
    const zip = await get(attachmentOf(event.body));
    if (sha256(zip) !== last.sha256) throw new EntryError('The .zip is not the one that was checked. Wait for the new check, look at the .zip again, and add the label again.');
    const checked = await checkSubmission(zip);
    const change = addEntry(readListIndex(list), checked, { issue: event.issue, account: event.account, now, taken });
    return { result: 'ok', change, comment: 'Approved: it is on the public list, and shows in Evora’s Community within a few minutes. Thank you!\n\nTo change it, edit this issue and put the new .zip in place of the old one; it is checked and looked at again. To take it off, say so here.\n' };
  } catch (error) {
    if (!(error instanceof EntryError)) throw error;
    return { result: 'refused', comment: `This was not put on the list:\n\n${quoted(error.message)}\n` };
  }
}

export function takeOff(event: IssueEvent, list: unknown): Outcome {
  return { result: 'ok', change: removeEntry(readListIndex(list), event.issue), comment: 'It is off the public list. Copies people already made stay theirs.\n' };
}

/** Writes a change into the list's folder. The paths are those `entry.ts` made. */
export function writeChange(folder: string, change: ListChange): void {
  for (const path of change.remove) rmSync(join(folder, path), { force: true });
  for (const [path, content] of [...change.write, ['index.json', `${JSON.stringify(change.index, null, 2)}\n`] as const]) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}

export async function main([step, eventFile = '', commentsFile = '', out = '', folder = '', includedFile = '']: string[]): Promise<void> {
  const read = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
  const event = readEvent(read(eventFile));
  const list = folder && existsSync(join(folder, 'index.json')) ? read(join(folder, 'index.json')) : null;
  let outcome: Outcome;
  if (step === 'check') outcome = await check(event, read(commentsFile));
  else if (step === 'approve') outcome = await approve(event, read(commentsFile), list, (read(includedFile) as { plugins: { id: string }[] }).plugins.map((plugin) => plugin.id));
  else if (step === 'remove') outcome = takeOff(event, list);
  else throw new Error('The step is check, approve or remove.');
  if (outcome.change) writeChange(folder, outcome.change);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'comment.md'), outcome.comment);
  writeFileSync(join(out, 'result'), outcome.result);
  console.log(`Issue ${event.issue}: ${outcome.result}`);
}
