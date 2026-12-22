import { expect, test, type Locator, type Page } from '@playwright/test';
import { arrive, button, canvas, checkErrors, comeBack, draw, layer, newSharedFile, notification, openAsGuest, openMenu, signUp, stage, status, type Person } from './v13-people';

/**
 * Sharing controls (1.3) in the browser, against the real collaboration
 * server: Ada shares a file by its link, as its prototype only, with a
 * password, and until a time; Ben, who has an account but no access, asks for
 * it and is refused, then let in; and Ada keeps viewers from copying and
 * exporting. Each visitor has a browser of their own.
 *
 * The tests run in order and share Ada, Ben and the file.
 */

const people = {} as Record<'ada' | 'ben', Person>;
const expected = new Map<Person, RegExp[]>();
/** The browser logs each request the server refuses. */
const REFUSED = /status of 403/;
let fileUrl = '';

const radio = (share: Locator, name: RegExp): Locator => share.getByRole('radio', { name });

async function openShare(page: Page): Promise<Locator> {
  await button(page, 'Share').click();
  const share = page.getByRole('dialog', { name: 'Share “Poster”' });
  await expect(share.getByRole('region', { name: 'Link settings' })).toBeVisible();
  return share;
}

/** Waits for the server to have taken a change of the sharing settings that `action` makes. */
async function saved(page: Page, action: () => Promise<unknown>): Promise<void> {
  const answer = page.waitForResponse((response) => response.request().method() === 'PATCH' && /\/api\/documents\/[^/]+(\/sharing)?$/.test(response.url()));
  await action();
  expect((await answer).status()).toBe(200);
}

test.describe.serial('sharing controls', () => {
  test.beforeAll(async ({ browser }) => {
    people.ada = await arrive(browser, 'Ada');
    people.ben = await arrive(browser, 'Ben');
  });

  test.afterEach(() => checkErrors(Object.values(people), expected));

  test.afterAll(async () => {
    for (const person of Object.values(people)) await person.context?.close();
  });

  test('a prototype-only link opens the presentation and never the file', async ({ browser }) => {
    const { ada } = people;
    await signUp(ada);
    fileUrl = await newSharedFile(ada, 'Poster');
    await draw(ada.page, 'f', [100, 120], [300, 320]);
    await expect(layer(ada.page, 'Frame 1')).toBeVisible();
    await expect(status(ada.page)).toHaveText('Synced');
    const share = await openShare(ada.page);
    await saved(ada.page, () => radio(share, /Anyone with the link can view/).click());
    await saved(ada.page, () => share.getByRole('combobox', { name: 'What the link opens' }).selectOption('prototype'));

    const gil = await arrive(browser, 'Gil');
    try {
      await openAsGuest(gil, fileUrl);
      await expect(gil.page).toHaveURL(/#\/doc\/[0-9A-Za-z_-]+\/present/);
      await expect(stage(gil.page)).toBeVisible();
      await expect(gil.page.getByRole('status', { name: 'Current screen' })).toHaveText('Frame 1');
      await expect(button(gil.page, 'Back to the editor')).toHaveCount(0);
      // Going to the file's own address comes back to the presentation.
      await gil.page.goto('about:blank');
      await gil.page.goto(fileUrl);
      await expect(stage(gil.page)).toBeVisible();
      await expect(canvas(gil.page)).toHaveCount(0);
      // The server refuses the rest of the file too.
      const versions = await gil.page.evaluate(async (id) => {
        const { guestToken } = JSON.parse(localStorage.getItem('evora:guest') ?? '{}') as { guestToken?: string };
        const response = await fetch(`/api/documents/${id}/versions`, { headers: { 'X-Evora-Guest': guestToken ?? '' } });
        return { status: response.status, body: (await response.json()) as { error?: string } };
      }, fileUrl.split('/').pop() as string);
      expect(versions).toEqual({ status: 403, body: { error: 'This link opens the prototype only' } });
      checkErrors([gil], new Map([[gil, [REFUSED]]]));
    } finally {
      await gil.context.close();
    }

    await saved(ada.page, () => share.getByRole('combobox', { name: 'What the link opens' }).selectOption('file'));
    await share.getByRole('button', { name: 'Close' }).click();
  });

  test('a link password is asked for, checked, and asked again when it changes', async ({ browser }) => {
    const { ada } = people;
    const share = await openShare(ada.page);
    const password = share.getByLabel('Link password');
    await password.fill('open sesame');
    await saved(ada.page, () => share.getByRole('button', { name: 'Set', exact: true }).click());
    await expect(share.getByText('Password set. Anyone with the link gives it once.')).toBeVisible();

    const hana = await arrive(browser, 'Hana');
    try {
      await openAsGuest(hana, fileUrl);
      const gate = hana.page.getByRole('form', { name: 'Link password' });
      await gate.getByLabel('Password').fill('wrong one');
      await gate.getByRole('button', { name: 'Continue' }).click();
      await expect(hana.page.getByText('That password is not right')).toBeVisible();
      await expect(canvas(hana.page)).toHaveCount(0);
      await gate.getByLabel('Password').fill('open sesame');
      await gate.getByRole('button', { name: 'Continue' }).click();
      await expect(layer(hana.page, 'Frame 1')).toBeVisible();
      await expect(status(hana.page)).toHaveText('Synced');
      // It is given once.
      await hana.page.reload();
      await expect(status(hana.page)).toHaveText('Synced');

      // A new password locks out who gave the old one.
      await password.fill('another one');
      await saved(ada.page, () => share.getByRole('button', { name: 'Change', exact: true }).click());
      await hana.page.reload();
      await expect(gate).toBeVisible();
      await expect(canvas(hana.page)).toHaveCount(0);

      await saved(ada.page, () => share.getByRole('button', { name: 'Remove', exact: true }).click());
      await button(hana.page, 'Try again').click();
      await expect(status(hana.page)).toHaveText('Synced');
      checkErrors([hana], new Map([[hana, [REFUSED]]]));
    } finally {
      await hana.context.close();
    }
    await share.getByRole('button', { name: 'Close' }).click();
  });

  test('a link stops opening the file when it expires, also for someone who has it open', async ({ browser }) => {
    const { ada } = people;
    const share = await openShare(ada.page);
    const ivo = await arrive(browser, 'Ivo');
    try {
      await openAsGuest(ivo, fileUrl);
      await expect(status(ivo.page)).toHaveText('Synced');

      // The field takes whole minutes: the next one that is at least 10 seconds away.
      const soon = new Date(Math.ceil((Date.now() + 10_000) / 60_000) * 60_000);
      const pad = (n: number): string => String(n).padStart(2, '0');
      const local = await ada.page.evaluate((at) => {
        const date = new Date(at);
        return [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()];
      }, soon.getTime());
      const [year, month, day, hour, minute] = local as [number, number, number, number, number];
      await saved(ada.page, () => share.getByLabel('Link expires at').fill(`${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`));
      test.setTimeout(150_000);
      await expect(status(ivo.page)).not.toHaveText('Synced', { timeout: 80_000 });
      expect(Date.now()).toBeGreaterThanOrEqual(soon.getTime());

      await ivo.page.reload();
      await expect(ivo.page.getByText('This link has expired.')).toBeVisible();
      await expect(canvas(ivo.page)).toHaveCount(0);

      // Ada takes the expiry away: the link works again.
      await saved(ada.page, () => share.getByRole('button', { name: 'Never' }).click());
      await button(ivo.page, 'Try again').click();
      await expect(status(ivo.page)).toHaveText('Synced');
      checkErrors([ivo], new Map([[ivo, [REFUSED]]]));
    } finally {
      await ivo.context.close();
    }
    await saved(ada.page, () => radio(share, /^No one/).click());
    await share.getByRole('button', { name: 'Close' }).click();
  });

  test('someone without access asks for it, is refused, asks again and is let in', async () => {
    const { ada, ben } = people;
    await signUp(ben);
    expected.set(ben, [REFUSED]);
    const ask = async (note: string): Promise<void> => {
      const form = ben.page.getByRole('form', { name: 'Request access' });
      await form.getByLabel('Message to the owner').fill(note);
      await form.getByRole('button', { name: 'Request access' }).click();
      await expect(ben.page.getByText('Request sent.')).toBeVisible();
    };
    await ben.page.goto(fileUrl);
    await expect(ben.page.getByRole('alert')).toContainText('This file cannot be opened with your account.');
    await ask('For the poster');

    // Ada is notified; the notification opens the file, where the Share dialog has the request.
    const asked = await notification(ada, /Ben asked for access to a file/);
    await expect(asked).toContainText('For the poster');
    await asked.click();
    await expect(status(ada.page)).toHaveText('Synced');
    let share = await openShare(ada.page);
    const requests = share.getByRole('region', { name: 'Requests for access' });
    await expect(requests).toContainText('“For the poster”');
    await requests.getByRole('button', { name: 'Deny' }).click();
    await expect(requests).toHaveCount(0);
    await share.getByRole('button', { name: 'Close' }).click();

    await expect(await notification(ben, /Ada declined your request for access/)).toBeVisible();
    await ben.page.goto(fileUrl);
    await ask('Please');

    share = await openShare(ada.page);
    await expect(requests).toContainText('“Please”');
    await expect(requests.getByRole('combobox', { name: 'Role for Ben' })).toHaveValue('viewer');
    await requests.getByRole('button', { name: 'Grant' }).click();
    await expect(requests).toHaveCount(0);
    // He is listed among the people with access at once.
    await expect(share.getByRole('list', { name: 'People with access' })).toContainText('Ben');
    await share.getByRole('button', { name: 'Close' }).click();

    await (await notification(ben, /Ada gave you access to a file/)).click();
    await expect(layer(ben.page, 'Frame 1')).toBeVisible();
    await expect(ben.page.getByText('View only', { exact: true })).toBeVisible();
  });

  test('viewers are kept from copying, exporting and Dev Mode when the owner says so', async () => {
    const { ada, ben } = people;
    // Ben, a viewer, may export and inspect until Ada turns it off.
    await layer(ben.page, 'Frame 1').click();
    await expect(ben.page.getByRole('tab', { name: 'Inspect' })).toBeVisible();
    // Counts the copies that put something on the clipboard.
    await ben.page.evaluate(() => {
      const counter = window as unknown as { copies: number };
      counter.copies = 0;
      window.addEventListener('copy', (event) => {
        if (event.clipboardData?.types.length) counter.copies += 1;
      });
    });
    const copies = (): Promise<number> => ben.page.evaluate(() => (window as unknown as { copies: number }).copies);
    const copy = async (): Promise<void> => {
      await layer(ben.page, 'Frame 1').click();
      await canvas(ben.page).focus();
      await ben.page.keyboard.press('Control+c');
    };
    await copy();
    await expect.poll(copies).toBe(1);

    const share = await openShare(ada.page);
    const restrict = share.getByRole('checkbox', { name: /Viewers can’t copy, export or use Dev Mode/ });
    // The box follows the server's answer, so it is clicked rather than checked at once.
    await saved(ada.page, () => restrict.click());
    await expect(restrict).toBeChecked();
    await share.getByRole('button', { name: 'Close' }).click();

    await comeBack(ben.page);
    await expect(ben.page.getByRole('tab', { name: 'Inspect' })).toHaveCount(0);
    const items = async (group: string, names: (string | RegExp)[]): Promise<void> => {
      const menu = await openMenu(ben.page, group);
      for (const name of names) await expect(menu.getByRole('menuitem', { name }), `${group} ▸ ${String(name)}`).toBeDisabled();
      for (let i = 0; i < 2; i++) await ben.page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    };
    await items('File', [/^Export…/, /^Export animation…/, /^Export to Photoshop/, /^Save a copy to disk…/, /^Save a copy as \.sketch…/]);
    await items('Edit', [/^Copy( ?Ctrl\+C)?$/, /^Copy as PNG/, /^Copy as SVG/, /^Copy as CSS/]);

    // Ctrl+C puts nothing on the clipboard, and Ctrl+Shift+E opens no Export dialog.
    await copy();
    await ben.page.keyboard.press('Control+Shift+E');
    await ben.page.waitForTimeout(300);
    expect(await copies()).toBe(1);
    await expect(ben.page.getByRole('dialog', { name: /Export/ })).toHaveCount(0);

    // Nor does the server let him duplicate the file.
    expected.set(ben, [REFUSED]);
    const answer = await ben.page.evaluate(async (id) => {
      const { token } = JSON.parse(localStorage.getItem('evora:account') ?? '{}') as { token?: string };
      const response = await fetch(`/api/documents/${id}/duplicate`, { method: 'POST', headers: { Authorization: `Bearer ${token ?? ''}`, 'Content-Type': 'application/json' }, body: '{}' });
      return { status: response.status, body: (await response.json()) as { error?: string } };
    }, fileUrl.split('/').pop() as string);
    expect(answer).toEqual({ status: 403, body: { error: 'Viewers of this file may not copy or export it' } });

    // Ada, the owner, is not restricted.
    await comeBack(ada.page);
    await expect(ada.page.getByRole('tab', { name: 'Inspect' })).toBeVisible();
  });
});
