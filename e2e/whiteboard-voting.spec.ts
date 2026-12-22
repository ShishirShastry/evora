import { expect, test, type Locator, type Page } from '@playwright/test';
import { arrive, checkErrors, openAsGuest, signUp, status, type Person } from './v13-people';
import { button, canvas, canvasBox, click, layer } from './v11-helpers';

/**
 * The whiteboard's timer and voting, used by two people at once: the owner,
 * and a guest who may only view and comment, whose computer's clock is an
 * hour wrong. And alone, in a file on this device.
 */

const tools = (page: Page): Locator => page.getByRole('toolbar', { name: 'Tools', exact: true });
const panel = (page: Page, name: 'Timer' | 'Voting'): Locator => page.getByRole('region', { name, exact: true });
const pill = (page: Page): Locator => page.getByRole('group', { name: 'Running timer' });
const badge = (page: Page, name: string): Locator => page.getByRole('group', { name: 'Votes', exact: true }).getByRole('img', { name, exact: true });
const seconds = async (page: Page): Promise<number> => {
  const [minutes, rest] = (await pill(page).getByRole('timer').innerText()).split(':').map(Number) as [number, number];
  return minutes * 60 + rest;
};

async function write(page: Page, at: [number, number], text: string): Promise<void> {
  await canvas(page).focus();
  await page.keyboard.press('s');
  await click(page, at);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await expect(layer(page, text)).toBeVisible();
}

test('two people run a timer and vote', async ({ browser }) => {
  test.setTimeout(120_000);
  const [ada, ben] = [await arrive(browser, 'Ada'), await arrive(browser, 'Ben')] as [Person, Person];
  const expected = new Map<Person, RegExp[]>();
  await ben.page.addInitScript(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + 3_600_000;
  });
  await signUp(ada);
  await ada.page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: /^Ada's workspace/ }).click();
  await button(ada.page, 'Shared file of another kind').click();
  await ada.page.getByRole('menuitem', { name: 'Whiteboard' }).click();
  await expect(status(ada.page)).toHaveText('Synced');
  await write(ada.page, [260, 220], 'Bigger buttons');
  await write(ada.page, [560, 220], 'Dark theme');
  await button(ada.page, 'Share').click();
  const share = ada.page.getByRole('dialog', { name: /^Share/ });
  await share.getByRole('radio', { name: /Anyone with the link can view/ }).click();
  await expect(share.getByRole('radio', { name: /Anyone with the link can view/ })).toHaveAttribute('aria-checked', 'true');
  await share.getByRole('button', { name: 'Close' }).click();

  // The timer is already running when Ben arrives.
  await tools(ada.page).getByRole('button', { name: 'Timer' }).click();
  await panel(ada.page, 'Timer').getByRole('textbox', { name: 'Minutes' }).fill('1:30');
  await panel(ada.page, 'Timer').getByRole('button', { name: 'Start timer' }).click();
  await expect(pill(ada.page)).toBeVisible();
  await openAsGuest(ben, `/${new URL(ada.page.url()).hash}`);
  await expect(pill(ben.page).getByRole('timer')).toBeVisible();
  const [hers, his] = await Promise.all([seconds(ada.page), seconds(ben.page)]);
  expect(Math.abs(hers - his)).toBeLessThanOrEqual(1);
  // He sees it, and may mute it, but not run it.
  await expect(pill(ben.page).getByRole('button')).toHaveCount(1);
  await pill(ben.page).getByRole('button', { name: 'Mute the sound at the end' }).click();
  await pill(ada.page).getByRole('button', { name: 'Pause the timer' }).click();
  await expect(pill(ben.page)).toContainText('Paused');
  const paused = await seconds(ben.page);
  await pill(ada.page).getByRole('button', { name: 'Add a minute' }).click();
  await expect.poll(() => seconds(ben.page)).toBe(paused + 60);
  // Another, short one, until it has run out.
  await pill(ada.page).getByRole('button', { name: 'Stop the timer' }).click();
  await expect(pill(ben.page)).toHaveCount(0);
  await tools(ada.page).getByRole('button', { name: 'Timer' }).click();
  await panel(ada.page, 'Timer').getByRole('textbox', { name: 'Minutes' }).fill('0:02');
  await panel(ada.page, 'Timer').getByRole('button', { name: 'Start timer' }).click();
  for (const { page } of [ada, ben]) await expect(pill(page).getByRole('status')).toHaveText('Time’s up');
  await pill(ben.page).getByRole('button', { name: 'Close the timer' }).click();
  await expect(pill(ada.page)).toBeVisible();
  await pill(ada.page).getByRole('button', { name: 'Close the timer' }).click();

  // Ada starts a voting: it opens for Ben too.
  await tools(ada.page).getByRole('button', { name: 'Voting' }).click();
  await panel(ada.page, 'Voting').getByRole('textbox', { name: 'Title of the voting' }).fill('What do we do first?');
  await panel(ada.page, 'Voting').getByRole('spinbutton', { name: 'Votes per person' }).fill('2');
  await panel(ada.page, 'Voting').getByRole('button', { name: 'Start voting' }).click();
  await expect(panel(ben.page, 'Voting')).toContainText('What do we do first?');
  await expect(panel(ben.page, 'Voting')).toContainText('2 of 2 votes left');
  await expect(panel(ben.page, 'Voting').getByRole('button', { name: 'End voting' })).toHaveCount(0);

  // Both vote by clicking, at the same time.
  const clickOn = async (person: Person, name: string, options: { alt?: boolean } = {}): Promise<void> => {
    // The layer's place on this person's canvas, whose view is their own.
    await layer(person.page, name).click();
    await person.page.keyboard.press('Shift+2');
    const box = await canvasBox(person.page);
    await click(person.page, [box.width / 2, box.height / 2], options.alt ? { modifiers: ['Alt'] } : {});
  };
  await Promise.all([ada, ben].map(({ page }) => panel(page, 'Voting').getByRole('button', { name: 'Click to vote' }).click()));
  await Promise.all([clickOn(ada, 'Dark theme'), clickOn(ben, 'Dark theme')]);
  for (const { page } of [ada, ben]) {
    await expect(badge(page, '1 vote on Dark theme')).toBeVisible();
    await expect(panel(page, 'Voting')).toContainText('1 of 2 votes left');
  }
  // One more, too many, and one taken back again.
  await clickOn(ada, 'Bigger buttons');
  await expect(panel(ada.page, 'Voting')).toContainText('0 of 2 votes left');
  await clickOn(ada, 'Dark theme');
  await expect(badge(ada.page, '1 vote on Dark theme')).toBeVisible();
  await clickOn(ada, 'Bigger buttons', { alt: true });
  await expect(panel(ada.page, 'Voting')).toContainText('1 of 2 votes left');
  await expect(badge(ada.page, '1 vote on Bigger buttons')).toHaveCount(0);
  await clickOn(ada, 'Bigger buttons');

  // Ben loses his connection, votes on, and is back: Ada has seen none of his votes.
  expected.set(ben, [/ERR_INTERNET_DISCONNECTED/]);
  await ben.context.setOffline(true);
  await expect(status(ben.page)).toHaveText(/Offline/);
  await panel(ben.page, 'Voting').getByRole('button', { name: 'Another vote for Dark theme' }).click();
  await expect(panel(ben.page, 'Voting')).toContainText('You are offline');
  await ben.context.setOffline(false);
  await expect(status(ben.page)).toHaveText('Synced', { timeout: 20_000 });
  await expect(panel(ben.page, 'Voting')).toContainText('0 of 2 votes left');
  await expect(badge(ada.page, '1 vote on Dark theme')).toBeVisible();
  // Kept by the server: still his after a reload.
  await ben.page.reload();
  await expect(badge(ben.page, '2 votes on Dark theme')).toBeVisible();

  // The end: totals for both, on the layers and in the list.
  await panel(ada.page, 'Voting').getByRole('button', { name: 'End voting' }).click();
  for (const { page } of [ada, ben]) {
    await expect(badge(page, '3 votes on Dark theme')).toHaveCount(1);
    const rows = panel(page, 'Voting').getByRole('list', { name: 'Votes by layer' }).getByRole('listitem');
    await expect(rows).toHaveText([/1Dark theme3/, /2Bigger buttons1/]);
    await expect(panel(page, 'Voting')).toContainText('2 people voted.');
  }
  await panel(ben.page, 'Voting').getByRole('button', { name: /Bigger buttons/ }).click();
  await expect(layer(ben.page, 'Bigger buttons')).toHaveAttribute('aria-selected', 'true');

  // A layer that goes keeps its votes in the list; the result is there after a reload.
  await layer(ada.page, 'Bigger buttons').click();
  await canvas(ada.page).focus();
  await ada.page.keyboard.press('Delete');
  await expect(panel(ben.page, 'Voting').getByRole('button', { name: /Bigger buttons \(deleted\)/ })).toBeDisabled();
  await expect(panel(ben.page, 'Voting').getByRole('button', { name: 'Delete result' })).toHaveCount(0);
  await canvas(ada.page).focus();
  await ada.page.keyboard.press('Control+z');
  await expect(layer(ada.page, 'Bigger buttons')).toBeVisible();
  await expect(status(ada.page)).toHaveText('Synced');
  await ada.page.reload();
  await tools(ada.page).getByRole('button', { name: 'Voting' }).click();
  await panel(ada.page, 'Voting').getByRole('button', { name: /What do we do first/ }).click();
  await ada.page.keyboard.press('Shift+1');
  await expect(badge(ada.page, '3 votes on Dark theme')).toBeVisible();
  await expect(badge(ada.page, '1 vote on Bigger buttons')).toBeVisible();
  await ada.page.screenshot({ path: test.info().outputPath('voting-done.png') });
  checkErrors([ada, ben], expected);
  await ada.context.close();
  await ben.context.close();
});

test('a timer and a voting in a file on this device', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await button(page, 'New file of another kind').click();
  await page.getByRole('menuitem', { name: 'Whiteboard' }).click();
  await write(page, [260, 220], 'Tea');
  await tools(page).getByRole('button', { name: 'Timer' }).click();
  await panel(page, 'Timer').getByRole('button', { name: '10 minutes' }).click();
  await panel(page, 'Timer').getByRole('button', { name: 'Start timer' }).click();
  await expect.poll(() => seconds(page)).toBeLessThan(600);

  await tools(page).getByRole('button', { name: 'Voting' }).click();
  await panel(page, 'Voting').getByRole('textbox', { name: 'Title of the voting' }).fill('Drinks');
  await panel(page, 'Voting').getByRole('button', { name: 'Start voting' }).click();
  await layer(page, 'Tea').click();
  await panel(page, 'Voting').getByRole('button', { name: 'Vote for Tea' }).click();
  await panel(page, 'Voting').getByRole('button', { name: 'Another vote for Tea' }).click();
  await expect(badge(page, '2 votes on Tea')).toBeVisible();
  // Not an undo step: undoing takes back what is written on the note, not the votes.
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect(layer(page, 'Tea')).toHaveCount(0);
  await expect(panel(page, 'Voting')).toContainText('1 of 3 votes left');
  await page.keyboard.press('Control+Shift+z');
  await expect(layer(page, 'Tea')).toBeVisible();
  await panel(page, 'Voting').getByRole('button', { name: 'End voting' }).click();
  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(pill(page)).toBeVisible();
  await tools(page).getByRole('button', { name: 'Voting' }).click();
  await panel(page, 'Voting').getByRole('button', { name: /Drinks/ }).click();
  await expect(badge(page, '2 votes on Tea')).toBeVisible();
  expect(errors).toEqual([]);
});
