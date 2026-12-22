import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { arrive, button, canvas, checkErrors, comeBack, draw, inviteToWorkspace, layer, newSharedFile, openAsGuest, signUp, status, type Person } from './v13-people';

/**
 * Working on one file at the same moment (2.0): two people typing in one text,
 * a profile picture, a comment that ends in a mention, access taken away and given back, and the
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

/** A picture file three times as wide as it is high: red, then a face on green, then blue. */
const wideFile = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 300;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    ['#e03131', '#2f9e44', '#1971c2'].forEach((color, i) => {
      context.fillStyle = color;
      context.fillRect(i * 300, 0, 300, 300);
    });
    context.fillStyle = '#ffd8a8';
    context.beginPath();
    context.arc(450, 150, 80, 0, Math.PI * 2);
    context.fill();
    return canvas.toDataURL('image/png').split(',')[1] as string;
  });

test('a profile picture shows at once to the others in the file, and goes again', async () => {
  // Ada changes it on the file browser, in a second tab.
  const home = await ada.context.newPage();
  await home.goto('/');
  const openDialog = async (): Promise<ReturnType<Page['getByRole']>> => {
    await button(home, 'Account: Ada').click();
    await home.getByRole('menuitem', { name: 'Profile picture…' }).click();
    return home.getByRole('dialog', { name: 'Profile picture' });
  };
  let dialog = await openDialog();
  const chooser = home.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose a picture…' }).click();
  await (await chooser).setFiles({ name: 'ada.png', mimeType: 'image/png', buffer: Buffer.from(await wideFile(home), 'base64') });
  const place = dialog.getByRole('group', { name: /^Place the picture/ });
  await expect(place.locator('img')).toBeVisible();
  await dialog.getByRole('slider', { name: 'Zoom' }).fill('1.4');
  // Dragged far to the right, the left end of the picture is what shows; dragged back, its middle.
  const box = (await place.boundingBox()) as { x: number; y: number };
  const edge = async (): Promise<number> => ((await place.locator('img').boundingBox()) as { x: number }).x - box.x;
  const pull = async (from: number, to: number): Promise<void> => {
    await home.mouse.move(box.x + from, box.y + 120);
    await home.mouse.down();
    await home.mouse.move(box.x + to, box.y + 120, { steps: 4 });
    await home.mouse.up();
  };
  await pull(10, 900);
  expect(await edge()).toBeCloseTo(0, 0);
  await pull(230, 38);
  await pull(230, 38);
  expect(await edge()).toBeCloseTo(-384, 0);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);

  const shown = (page: Page) => page.locator('img[src*="/api/pictures/"]');
  await expect(button(home, 'Account: Ada').locator('img')).toBeVisible();
  await expect(shown(ben.page).first()).toBeVisible();
  // What Ben gets is small, made anew, and its middle is Ada's face.
  const got = await shown(ben.page).first().evaluate(async (el) => {
    const image = el as HTMLImageElement;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.drawImage(image, 0, 0);
    return { size: [canvas.width, canvas.height], middle: [...context.getImageData(128, 128, 1, 1).data] };
  });
  expect(got.size).toEqual([256, 256]);
  expect(got.middle[0]).toBeGreaterThan(240);
  expect(got.middle[2]).toBeLessThan(190);

  dialog = await openDialog();
  await dialog.getByRole('button', { name: 'Remove picture' }).click();
  await expect(shown(ben.page)).toHaveCount(0);
  await home.close();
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

test('Share names the people of the workspace and the guests who are here', async ({ browser }) => {
  const { page } = ada;
  await button(page, 'Share').click();
  const share = page.getByRole('dialog', { name: /^Share/ });
  await expect(share.getByRole('list', { name: 'Access through the workspace' })).toContainText('Ben');
  await share.getByRole('radio', { name: /Anyone with the link can view/ }).click();
  const gil = await arrive(browser, 'Gil');
  await openAsGuest(gil, file);
  await expect(status(gil.page)).toHaveText('Synced');
  await expect(share.getByRole('list', { name: 'Guests in the file now' })).toContainText('Gil');
  // An invitation can be taken back.
  await share.getByRole('textbox', { name: 'Email address to invite' }).fill('wrong-address@example.test');
  await share.getByRole('button', { name: 'Invite', exact: true }).click();
  await share.getByRole('button', { name: 'Cancel the invitation to wrong-address@example.test' }).click();
  await expect(share.getByText('wrong-address@example.test')).toHaveCount(0);
  await gil.context.close();
  await expect(share.getByRole('list', { name: 'Guests in the file now' })).toHaveCount(0);
  await share.getByRole('button', { name: 'Close' }).click();
});

test('notifications are there in the editor too', async () => {
  const { page } = ben;
  await comeBack(page);
  await button(page, 'Notifications').click();
  const list = page.getByRole('dialog', { name: 'Notifications' });
  await list.getByRole('button', { name: /Ada mentioned you/ }).click();
  await expect(page.getByText('Please look').first()).toBeVisible();
  await page.keyboard.press('Escape');
});

test('a new invite link ends the one before', async () => {
  const { page } = ada;
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: /^Ada's workspace/ }).click();
  await button(page, 'Members').click();
  const members = page.getByRole('dialog', { name: /^Members of/ });
  const link = members.getByRole('textbox', { name: 'Invite link' });
  await members.getByRole('button', { name: 'New invite link' }).click();
  const first = await link.inputValue();
  await members.getByRole('combobox', { name: 'How long the invite link works' }).selectOption('7 days');
  await members.getByRole('button', { name: 'New invite link' }).click();
  await expect(link).not.toHaveValue(first);
  await expect(members.getByText(/An invite link works until/)).toBeVisible();
  const second = await link.inputValue();
  const works = (url: string): Promise<number> => page.evaluate(async (token) => (await fetch(`/api/invites/${token}`)).status, url.split('/').at(-1));
  expect([await works(first), await works(second)]).toEqual([404, 200]);
  await members.getByRole('button', { name: 'End it now' }).click();
  await expect(members.getByText(/An invite link works/)).toHaveCount(0);
  expect(await works(second)).toBe(404);
  expected.set(ada, [/404/]);
});

test('changing the password, a link for a forgotten one, signing out everywhere, and deleting the account', async ({ browser }) => {
  test.setTimeout(120_000);
  const eve = await arrive(browser, 'Eve');
  const { page } = eve;
  await signUp(eve);
  const menu = async (item: string): Promise<void> => {
    await button(page, 'Account: Eve').click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  const signIn = async (password: string): Promise<void> => {
    await button(page, 'Sign in').first().click();
    const dialog = page.getByRole('dialog', { name: 'Sign in' });
    await dialog.getByLabel('Email').fill(eve.email);
    await dialog.getByLabel('Password').fill(password);
    await dialog.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(button(page, 'Account: Eve')).toBeVisible({ timeout: 20_000 });
  };

  await menu('Change password…');
  const change = page.getByRole('dialog', { name: 'Change password' });
  await change.getByLabel('Current password').fill('not it at all');
  await change.getByLabel('New password', { exact: true }).fill('the second password');
  await change.getByLabel('New password again').fill('the second password');
  await change.getByRole('button', { name: 'Change password' }).click();
  await expect(change.getByRole('alert')).toContainText('Enter your current password');
  await change.getByLabel('Current password').fill('a long enough password');
  await change.getByRole('button', { name: 'Change password' }).click();
  await expect(change.getByRole('status')).toContainText('Your password is changed');
  await change.getByRole('button', { name: 'Done' }).click();

  await menu('Sign out everywhere…');
  await page.getByRole('dialog', { name: 'Sign out everywhere' }).getByRole('button', { name: 'Sign out everywhere' }).click();
  await button(page, 'Sign in').first().click();
  await page.getByRole('button', { name: 'Forgot your password?' }).click();
  await expect(page.getByRole('dialog', { name: 'Forgot your password?' })).toContainText('does not send email');
  await page.getByRole('dialog', { name: 'Forgot your password?' }).getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('Escape');

  // The server's owner makes a link on the command line, with the server running.
  const folder = `${process.env.EVORA_E2E_PORT ? `test-results/${process.env.EVORA_E2E_PORT}` : 'test-results'}/evora-server`;
  const out = execFileSync(process.execPath, ['server/reset-link.ts', '--data', folder, '--email', eve.email, '--url', new URL(page.url()).origin], { encoding: 'utf8' });
  await page.goto(out.split('\n')[0] as string);
  await page.getByLabel('New password', { exact: true }).fill('the third password');
  await page.getByLabel('New password again').fill('the third password');
  await button(page, 'Set the password').click();
  await expect(page.getByRole('status')).toContainText(eve.email);
  await button(page, 'Go to your files').click();
  await signIn('the third password');

  await menu('Delete account…');
  const remove = page.getByRole('dialog', { name: 'Delete account' });
  await expect(remove.getByRole('list', { name: 'Workspaces that are deleted' })).toContainText("Eve's workspace");
  await remove.getByLabel('Your password').fill('the third password');
  await remove.getByRole('checkbox').check();
  await remove.getByRole('button', { name: 'Delete my account' }).click();
  await expect(button(page, 'Sign in').first()).toBeVisible();
  await eve.context.close();
});
