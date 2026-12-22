import type { BrowserContext } from '@playwright/test';
import { LIST_URL } from '../src/ui/community/listFormat';

/** Answers for the Community's public list, with nothing on it: a test never reads what is on GitHub that day. */
export async function emptyPublicList(context: BrowserContext): Promise<void> {
  await context.route(`${LIST_URL}**`, (route) => route.fulfill({ json: { resources: [], plugins: [] }, headers: { 'Access-Control-Allow-Origin': '*' } }));
}
