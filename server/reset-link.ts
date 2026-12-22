/**
 * Makes a one-time link with which someone who forgot their password sets a
 * new one, for a server that does not send email:
 *
 *   node server/reset-link.ts --email ada@example.com --url https://evora.example.com [--data .evora-server]
 *
 * (`npm run reset-link -- <the same flags>`; --data may also come from
 * EVORA_DATA and --url from EVORA_PUBLIC_URL.) The server may go on running.
 *
 * Whoever runs this can write to the server's data folder, so is its owner.
 * The link works once, for 24 hours, and replaces any earlier one: give it to
 * the person over a channel you trust, after making sure it is them who asked.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { OWNER_RESET_TTL_MS, newResetToken } from './accounts.ts';
import { Store, normalizeEmail } from './store.ts';

export function resetLink(dataDir: string, email: string, url: string): string {
  if (!existsSync(join(dataDir, 'evora.db'))) throw new Error(`There is no Evora server's data in ${dataDir}`);
  let origin: URL;
  try {
    origin = new URL(url);
  } catch {
    throw new Error('--url must be the address people open Evora at, such as https://evora.example.com');
  }
  const store = new Store(dataDir);
  try {
    const user = store.userByEmail(normalizeEmail(email));
    if (!user) throw new Error(`There is no account with the address ${email}`);
    return `${origin.origin}/#/reset-password/${newResetToken(store, user, OWNER_RESET_TTL_MS, false)}`;
  } finally {
    store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { data: { type: 'string' }, email: { type: 'string' }, url: { type: 'string' } } });
    const url = values.url ?? process.env.EVORA_PUBLIC_URL;
    if (!values.email || !url) throw new Error('Give --email, and --url (or EVORA_PUBLIC_URL): the address people open Evora at');
    console.log(resetLink(values.data ?? process.env.EVORA_DATA ?? '.evora-server', values.email, url));
    console.log('It works once, for 24 hours. Give it only to the person whose account it is.');
  } catch (error) {
    console.error(`Evora: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
