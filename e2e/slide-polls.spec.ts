import { expect, test, type Locator, type Page } from '@playwright/test';
import { arrive, button, canvas, checkErrors, field, layer, openAsGuest, openMenu, signUp, status, type Person } from './v13-people';

/**
 * Polls on slides with an audience: the owner presents, one guest watches the
 * slide show from its link, another has the file open, and a third has a link
 * that opens the prototype only. And alone, in a file on this device.
 */

const shot = async (page: Page, name: string): Promise<void> => {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
};
const show = (page: Page): Locator => page.getByRole('application', { name: 'Slide show' });
const state = (page: Page): Locator => page.getByRole('status', { name: 'Poll', exact: true });
const onSlide = (page: Page, answer: string): Locator => page.getByRole('group', { name: 'Poll: Ship it on Friday?', exact: true }).getByRole('button', { name: answer, exact: true });

async function writePoll(page: Page): Promise<void> {
  await (await openMenu(page, 'Slides')).getByRole('menuitem', { name: 'Add a poll' }).click();
  await field(page, 'Question').fill('Ship it on Friday?');
  await field(page, 'Answer 1').fill('Yes');
  await field(page, 'Answer 2').fill('No');
  await button(page, 'Delete answer 3').click();
  await expect(field(page, 'Answer 3')).toHaveCount(0);
  await expect(field(page, 'Answer 2')).toHaveValue('No');
}

test('an audience answers a poll while the owner presents', async ({ browser }) => {
  test.setTimeout(150_000);
  const [ada, ben, cy, dot] = [await arrive(browser, 'Ada'), await arrive(browser, 'Ben'), await arrive(browser, 'Cy'), await arrive(browser, 'Dot')] as [Person, Person, Person, Person];
  await signUp(ada);
  await ada.page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: /^Ada's workspace/ }).click();
  await button(ada.page, 'Shared file of another kind').click();
  await ada.page.getByRole('menuitem', { name: 'Slides' }).click();
  await expect(status(ada.page)).toHaveText('Synced');
  await writePoll(ada.page);
  await expect(ada.page.getByText('This poll is not open yet')).toBeVisible();
  await expect(status(ada.page)).toHaveText('Synced');
  await shot(ada.page, 'editor');
  await button(ada.page, 'Share').click();
  const share = ada.page.getByRole('dialog', { name: /^Share/ });
  const anyone = share.getByRole('radio', { name: /Anyone with the link can view/ });
  await anyone.click();
  await expect(anyone).toHaveAttribute('aria-checked', 'true');
  await share.getByRole('button', { name: 'Close' }).click();
  const file = `/${new URL(ada.page.url()).hash.split('?')[0]}`;

  // Everybody goes to the poll's slide in their own window, but Cy, who has the file open.
  await ada.page.goto(`${file}/present`);
  await openAsGuest(ben, `${file}/present`);
  await openAsGuest(cy, file);
  await expect(status(cy.page)).toHaveText('Synced');
  for (const { page } of [ada, ben]) {
    await expect(show(page)).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(state(page)).toHaveText('This poll is not open yet');
  }
  await expect(button(ben.page, 'Open poll')).toHaveCount(0);
  await expect(onSlide(ben.page, 'Yes')).toHaveCount(0);
  await expect(cy.page.getByRole('region', { name: 'Poll', exact: true }).getByRole('heading')).toHaveCount(0);

  // The presenter view opens it.
  const opening = ada.context.waitForEvent('page');
  await button(ada.page, 'Presenter view').click();
  const presenter = await opening;
  await button(presenter, 'Open poll').click();
  await expect(state(ben.page)).toContainText('Poll open · 0 people answered. Choose an answer.');
  await onSlide(ben.page, 'Yes').click();
  await expect(onSlide(ben.page, 'Yes')).toHaveAttribute('aria-pressed', 'true');
  // Answering is not a click that goes on to the next slide.
  await expect(ben.page.getByRole('status', { name: 'Current slide' })).toContainText('Slide 2 of 2');
  const card = cy.page.getByRole('region', { name: 'Poll', exact: true });
  await expect(card).toContainText('Ship it on Friday?');
  await card.getByRole('button', { name: /^No/ }).click();
  for (const page of [ada.page, ben.page, presenter]) await expect(state(page)).toContainText('Poll open · 2 people answered');
  await expect(card.getByRole('button', { name: /^Yes/ })).toContainText('1 (50%)');
  // Whose answer is whose stays with them.
  await expect(onSlide(ada.page, 'Yes')).toHaveAttribute('aria-pressed', 'false');
  await shot(ada.page, 'show-open');
  await shot(ben.page, 'audience');
  await shot(cy.page, 'file-open');

  // Changed: still one answer. Kept over a reload.
  await onSlide(ben.page, 'No').click();
  await expect(card.getByRole('button', { name: /^No/ })).toContainText('2 (100%)');
  await ben.page.reload();
  await expect(show(ben.page)).toBeVisible();
  await ben.page.keyboard.press('ArrowRight');
  await expect(onSlide(ben.page, 'No')).toHaveAttribute('aria-pressed', 'true');

  // A link that opens the prototype only is enough to answer.
  await ada.page.evaluate(async (id) => {
    const account = Object.values(localStorage).map((value) => /"token":"([^"]+)"/.exec(value)?.[1]).find(Boolean);
    const answer = await fetch(`/api/documents/${id}/sharing`, { method: 'PATCH', headers: { Authorization: `Bearer ${account}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ linkScope: 'prototype' }) });
    if (!answer.ok) throw new Error(`sharing ${answer.status}`);
  }, file.split('/').pop() as string);
  await openAsGuest(dot, file);
  await expect(show(dot.page)).toBeVisible();
  await dot.page.keyboard.press('ArrowRight');
  await onSlide(dot.page, 'Yes').click();
  await expect(state(presenter)).toContainText('Poll open · 3 people answered');
  await expect(state(dot.page)).toContainText('You can change your answer until the poll closes.');
  await shot(presenter, 'presenter');

  // Closed: no more answers, and the results stay on the slide, for the file too.
  await button(presenter, 'Close poll').click();
  for (const page of [ada.page, ben.page, dot.page, presenter]) await expect(state(page)).toHaveText('Poll closed · 3 people answered');
  await expect(onSlide(ben.page, 'Yes')).toHaveCount(0);
  await presenter.close();
  await ada.page.goto(file);
  await expect(status(ada.page)).toHaveText('Synced');
  await layer(ada.page, 'Poll').click();
  await expect(ada.page.getByText('Poll closed · 3 people answered')).toBeVisible();
  await expect(layer(ada.page, 'Bar 2')).toBeVisible();
  await expect.poll(() => canvas(ada.page).evaluate((element) => (element as HTMLCanvasElement).width)).toBeGreaterThan(0);
  await shot(ada.page, 'editor-closed');

  // Opened again it starts from nothing, and it can be reset.
  await button(ada.page, 'Open poll').first().click();
  await expect(state(ben.page)).toContainText('Poll open · 0 people answered');
  await onSlide(ben.page, 'Yes').click();
  await expect(state(ben.page)).toContainText('Poll open · 1 person answered');
  await button(ada.page, 'Reset poll').first().click();
  await expect(state(ben.page)).toContainText('Poll open · 0 people answered');
  await expect(onSlide(ben.page, 'Yes')).toHaveAttribute('aria-pressed', 'false');
  checkErrors([ada, ben, cy, dot], new Map([[cy, [/403/, /Forbidden/]]]));
  for (const person of [ada, ben, cy, dot]) await person.context.close();
});

test('a poll in a file on this device says that it needs a shared file', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await button(page, 'New file of another kind').click();
  await page.getByRole('menuitem', { name: 'Slides', exact: true }).click();
  await writePoll(page);
  await expect(page.getByText(/A poll needs a shared file/)).toBeVisible();
  await expect(button(page, 'Open poll')).toHaveCount(0);
  await canvas(page).focus();
  await page.keyboard.press('Control+z');
  await expect(field(page, 'Answer 3')).toBeVisible();
  await page.keyboard.press('Control+Shift+z');
  await expect(field(page, 'Answer 3')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await (await openMenu(page, 'Slides')).getByRole('menuitem', { name: 'Present from the beginning' }).click();
  await expect(show(page)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(state(page)).toContainText('A poll needs a shared file');
  await shot(page, 'device');
  await button(page, 'Share this file…').click();
  await expect(page.getByRole('dialog').first()).toBeVisible();
  expect(errors).toEqual([]);
});
