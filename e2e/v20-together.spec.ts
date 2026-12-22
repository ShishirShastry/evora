import { expect, test, type Page } from '@playwright/test';
import { arrive, button, canvas, checkErrors, draw, inviteToWorkspace, layer, newSharedFile, signUp, status, type Person } from './v13-people';

/**
 * Working on one file at the same moment (2.0): two people typing in one text,
 * a comment that ends in a mention, access taken away and given back, and the
 * account's own settings, with the real server and a browser for each person.
 */

test.describe.configure({ mode: 'serial' });

let ada: Person;
let ben: Person;
let file = '';
const expected = new Map<Person, RegExp[]>();

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  ada = await arrive(browser, 'Ada');
  ben = await arrive(browser, 'Ben');
  await signUp(ada);
  await signUp(ben);
  await inviteToWorkspace(ada, [ben]);
  file = await newSharedFile(ada, 'Together');
  await ben.page.goto(file);
  await expect(status(ben.page)).toHaveText('Synced');
});

test.afterEach(() => checkErrors([ada, ben], expected));
test.afterAll(async () => {
  await ada?.context.close();
  await ben?.context.close();
});

/** The text of the one text layer, as this person's open editor or layers panel shows it. */
const typed = (page: Page): Promise<string> => page.locator('[contenteditable]:not([contenteditable="false"])').first().evaluate((el) => (el.textContent ?? '').replace(/[\u200b\n]+$/g, ''));

async function open(page: Page, name: string | RegExp): Promise<void> {
  await page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name }).first().click();
  await canvas(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[contenteditable]:not([contenteditable="false"])').first()).toBeFocused();
}

test('two people typing in one text keep every letter', async () => {
  test.setTimeout(120_000);
  await draw(ada.page, 't', [200, 200], [700, 300]);
  await ada.page.keyboard.type('base');
  await ada.page.keyboard.press('Escape');
  await expect(layer(ben.page, 'base')).toBeVisible();
  for (let round = 0; round < 5; round++) {
    await open(ada.page, /base/);
    await open(ben.page, /base/);
    await ada.page.keyboard.press('ControlOrMeta+a');
    await ada.page.keyboard.type('base');
    await expect.poll(() => typed(ben.page)).toBe('base');
    await ada.page.keyboard.press('Home');
    await ben.page.keyboard.press('ControlOrMeta+End');
    await ben.page.keyboard.press('End');
    await Promise.all([ada.page.keyboard.type('Annual results and ', { delay: 20 + round * 25 }), ben.page.keyboard.type(' report for the board', { delay: 60 - round * 10 })]);
    await expect.poll(() => typed(ada.page)).toBe('Annual results and base report for the board');
    await expect.poll(() => typed(ben.page)).toBe('Annual results and base report for the board');
    // Undoing takes out only one's own letters.
    if (round === 4) {
      for (let i = 0; i < 40 && (await typed(ben.page)).includes('report'); i++) await ben.page.keyboard.press('ControlOrMeta+z');
      await expect.poll(() => typed(ada.page)).toMatch(/^Annual results and base/);
    }
    await ada.page.keyboard.press('Escape');
    await ben.page.keyboard.press('Escape');
    await expect(status(ada.page)).toHaveText('Synced');
    await expect(status(ben.page)).toHaveText('Synced');
  }
});

test('a comment that ends in a mention is sent with Enter', async () => {
  const { page } = ada;
  await button(page, 'Comment').click();
  const box = await canvas(page).boundingBox();
  await page.mouse.click((box?.x ?? 0) + 300, (box?.y ?? 0) + 500);
  const words = page.getByRole('textbox', { name: /comment/i }).first();
  await words.pressSequentially('Please look @be');
  await page.keyboard.press('Enter');
  await expect(words).toHaveValue('Please look @Ben ');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Please look')).toBeVisible();
  await expect(page.getByRole('textbox', { name: /New comment/i })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
});

/** Ada changes what Ben may do in her workspace. */
async function setBen(role: 'editor' | 'viewer' | 'none' | 'invite'): Promise<void> {
  await ada.page.evaluate(
    async ({ role, email }) => {
      const account = Object.values(localStorage).map((value) => { try { return JSON.parse(value) as { token?: string; user?: unknown }; } catch { return {}; } }).find((held) => held?.token && held.user);
      const headers = { Authorization: `Bearer ${account?.token}`, 'Content-Type': 'application/json' };
      const get = async (path: string): Promise<any> => (await fetch(`/api${path}`, { headers })).json();
      const workspace = (await get('/workspaces')).find((held: { role: string }) => held.role === 'owner');
      const members = (await get(`/workspaces/${workspace.id}/members`)).members as { user: { id: string; email?: string; name: string } }[];
      const ben = members.find((member) => member.user.name === 'Ben');
      const send = (method: string, path: string, body?: unknown): Promise<Response> => fetch(`/api/workspaces/${workspace.id}/members${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      const answer = role === 'invite' ? await send('POST', '', { email, role: 'editor' }) : role === 'none' ? await send('DELETE', `/${ben?.user.id}`) : await send('PATCH', `/${ben?.user.id}`, { role });
      if (!answer.ok) throw new Error(`${answer.status} ${await answer.text()}`);
    },
    { role, email: ben.email },
  );
}

test('losing access covers the file, and getting it back opens it again without a reload', async () => {
  const { page } = ben;
  await page.evaluate(() => ((window as unknown as { same: boolean }).same = true));
  await setBen('none');
  const cover = page.getByRole('alertdialog', { name: 'You no longer have access to this file' });
  await expect(cover).toBeVisible();
  await setBen('invite');
  await expect(cover).toHaveCount(0, { timeout: 20_000 });
  await expect(status(page)).toHaveText('Synced');
  expect(await page.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
  await draw(page, 'r', [100, 500], [160, 560]);
  await expect(layer(ada.page, 'Rectangle 1')).toBeVisible();
  // Refused once each time, when asked for the link's state and its members.
  expected.set(ben, [/403|401|404/]);
});

test('a viewer’s Design fields are plainly for reading', async () => {
  const { page } = ben;
  await setBen('viewer');
  await layer(page, 'Rectangle 1').click();
  await expect(page.getByRole('textbox', { name: 'X position', exact: true })).toBeDisabled();
  await expect(page.getByText('You can only view this file, so these values cannot be changed.')).toBeVisible();
  await setBen('editor');
  await expect(page.getByRole('textbox', { name: 'X position', exact: true })).toBeEnabled();
});

test('undoing leaves what someone else changed since', async () => {
  for (const person of [ada, ben]) await layer(person.page, 'Rectangle 1').click();
  const x = (page: Page) => page.getByRole('textbox', { name: 'X position', exact: true });
  await x(ada.page).fill('300');
  await x(ada.page).press('Enter');
  await expect(x(ben.page)).toHaveValue('300');
  await x(ben.page).fill('55');
  await x(ben.page).press('Enter');
  await expect(x(ada.page)).toHaveValue('55');
  await canvas(ada.page).focus();
  await ada.page.keyboard.press('ControlOrMeta+z');
  await ada.page.waitForTimeout(500);
  await expect(x(ben.page)).toHaveValue('55');
});
