import { expect, test, type Locator, type Page } from '@playwright/test';
import { arrive, button, canvas, checkErrors, comeBack, draw, inviteToWorkspace, layer, newSharedFile, notification, openMenu, signUp, status, type Person } from './v13-people';

/**
 * Branch review (1.3) in the browser, against the real collaboration server:
 * Ada owns the file, Ben (an editor) makes a branch and asks Cleo to review
 * it; Cleo asks for changes, Ben makes them and asks again, Cleo approves,
 * and Ben merges. While the review is not approved only Ada, the owner, can
 * merge, by saying so.
 *
 * The tests run in order and share the people and the file.
 */

const people = {} as Record<'ada' | 'ben' | 'cleo', Person>;
const expected = new Map<Person, RegExp[]>();
let mainUrl = '';

const banner = (page: Page): Locator => page.getByRole('region', { name: 'Branch' });
const chip = (page: Page): Locator => banner(page).locator('[data-review-status]');
const reviewPanel = (page: Page): Locator => page.getByRole('region', { name: 'Review', exact: true });

async function createBranch(page: Page, name: string): Promise<string> {
  await (await openMenu(page, 'Version history')).getByRole('menuitem', { name: 'Create branch…' }).click();
  const create = page.getByRole('dialog', { name: 'Create branch' });
  await create.getByLabel('Branch name').fill(name);
  await create.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(banner(page)).toContainText('Branch of Landing');
  await expect(status(page)).toHaveText('Synced');
  return `/${new URL(page.url()).hash}`;
}

/** Opens the review view from the branch's banner. */
async function openReview(page: Page): Promise<Locator> {
  await banner(page).getByRole('button', { name: 'Review', exact: true }).click();
  await expect(reviewPanel(page)).toBeVisible();
  return reviewPanel(page);
}

test.describe.serial('branch review', () => {
  test.beforeAll(async ({ browser }) => {
    people.ada = await arrive(browser, 'Ada');
    people.ben = await arrive(browser, 'Ben');
    people.cleo = await arrive(browser, 'Cleo');
  });

  test.afterEach(() => checkErrors(Object.values(people), expected));

  test.afterAll(async () => {
    for (const person of Object.values(people)) await person.context?.close();
  });

  test('a review is requested with a note, and the reviewer is notified', async () => {
    const { ada, ben, cleo } = people;
    await signUp(ada);
    await signUp(ben);
    await signUp(cleo);
    await inviteToWorkspace(ada, [ben, cleo]);
    mainUrl = await newSharedFile(ada, 'Landing');
    await draw(ada.page, 'r', [100, 120], [260, 220]);
    await expect(layer(ada.page, 'Rectangle 1')).toBeVisible();
    await expect(status(ada.page)).toHaveText('Synced');

    await ben.page.goto(mainUrl);
    await expect(layer(ben.page, 'Rectangle 1')).toBeVisible();
    await createBranch(ben.page, 'Hero');
    await draw(ben.page, 'o', [320, 120], [420, 220]);
    await expect(layer(ben.page, 'Ellipse 1')).toBeVisible();
    await expect(status(ben.page)).toHaveText('Synced');

    await expect(chip(ben.page)).toHaveText('Draft');
    await banner(ben.page).getByRole('button', { name: 'Request review' }).click();
    const request = ben.page.getByRole('dialog', { name: 'Request review' });
    await expect(request.getByRole('button', { name: 'Request review' })).toBeDisabled();
    await expect(request.getByRole('checkbox', { name: /Ben/ })).toHaveCount(0);
    await request.getByRole('checkbox', { name: /Cleo/ }).check();
    await request.getByLabel('Note (optional)').fill('Is the ellipse right?');
    await request.getByRole('button', { name: 'Request review' }).click();
    await expect(request).toHaveCount(0);
    await expect(chip(ben.page)).toHaveText('In review');

    const asked = await notification(cleo, /Ben asked you to review a branch/);
    await expect(asked).toContainText('Is the ellipse right?');
    await asked.click();
    await expect(banner(cleo.page)).toContainText('Branch of Landing');
    await expect(chip(cleo.page)).toHaveText('In review');
    const panel = await openReview(cleo.page);
    await expect(panel).toContainText('Ben asked for a review');
    await expect(panel).toContainText('Is the ellipse right?');
    await expect(panel.getByRole('list', { name: 'Reviewers' })).toContainText('Cleo');
    await expect(panel.getByRole('list', { name: 'Reviewers' })).toContainText('Waiting');
    // The review lists what the branch changed, and only that.
    const review = cleo.page.getByRole('dialog', { name: 'Review “Hero”' });
    await expect(review).toContainText('Ellipse 1');
  });

  test('while it is in review an editor cannot merge the branch', async () => {
    const { ben } = people;
    await banner(ben.page).getByRole('button', { name: 'Merge into main' }).click();
    const merge = ben.page.getByRole('dialog', { name: 'Merge “Hero” into main' });
    await expect(merge.getByRole('note', { name: 'Review' })).toContainText('waiting for its review');
    await expect(merge.getByRole('checkbox', { name: /Merge without approval/ })).toHaveCount(0);
    await expect(merge.getByRole('button', { name: 'Merge branch' })).toBeDisabled();
    await merge.getByRole('button', { name: 'Cancel' }).click();
  });

  test('changes are requested with a comment, and the author is told', async () => {
    const { ben, cleo } = people;
    const panel = reviewPanel(cleo.page);
    await panel.getByRole('button', { name: 'Request changes' }).click();
    await expect(panel.getByRole('alert')).toHaveText('Say what should change.');
    await panel.getByLabel('Your comment').fill('Add a star');
    await panel.getByRole('button', { name: 'Request changes' }).click();
    await expect(panel.locator('[data-review-status]')).toHaveText('Changes requested');

    // Ben has the branch open: coming back to it shows the decision, without a reload.
    await comeBack(ben.page);
    await expect(chip(ben.page)).toHaveText('Changes requested');
    await expect(await openReview(ben.page)).toContainText('Add a star');
    const told = await notification(ben, /Cleo requested changes to your branch/);
    await expect(told).toContainText('Add a star');
    await told.click();

    await banner(ben.page).getByRole('button', { name: 'Merge into main' }).click();
    const merge = ben.page.getByRole('dialog', { name: 'Merge “Hero” into main' });
    await expect(merge.getByRole('note', { name: 'Review' })).toContainText('Changes were requested');
    await expect(merge.getByRole('button', { name: 'Merge branch' })).toBeDisabled();
    await merge.getByRole('button', { name: 'Cancel' }).click();
  });

  test('asked again after the changes, the reviewer approves, and the branch is merged', async () => {
    const { ada, ben, cleo } = people;
    await button(ben.page, 'Star').click();
    await canvas(ben.page).focus();
    const before = await canvas(ben.page).boundingBox();
    if (!before) throw new Error('canvas not visible');
    await ben.page.mouse.move(before.x + 320, before.y + 300);
    await ben.page.mouse.down();
    await ben.page.mouse.move(before.x + 420, before.y + 400, { steps: 6 });
    await ben.page.mouse.up();
    await expect(layer(ben.page, 'Star 1')).toBeVisible();
    await expect(status(ben.page)).toHaveText('Synced');
    await (await openReview(ben.page)).getByRole('button', { name: 'Ask again…' }).click();
    const request = ben.page.getByRole('dialog', { name: 'Request review' });
    // The same people are proposed.
    await expect(request.getByRole('checkbox', { name: /Cleo/ })).toBeChecked();
    await request.getByLabel('Note (optional)').fill('Star added');
    await request.getByRole('button', { name: 'Request review' }).click();
    await expect(chip(ben.page)).toHaveText('In review');

    await (await notification(cleo, /Ben asked you to review a branch/)).click();
    await expect(chip(cleo.page)).toHaveText('In review');
    const panel = await openReview(cleo.page);
    await expect(cleo.page.getByRole('dialog', { name: 'Review “Hero”' })).toContainText('Star 1');
    await panel.getByLabel('Your comment').fill('Good to go');
    await panel.getByRole('button', { name: 'Approve' }).click();
    await expect(panel.locator('[data-review-status]')).toHaveText('Approved');

    await comeBack(ben.page);
    await expect(chip(ben.page)).toHaveText('Approved');
    await banner(ben.page).getByRole('button', { name: 'Merge into main' }).click();
    const merge = ben.page.getByRole('dialog', { name: 'Merge “Hero” into main' });
    await expect(merge.getByRole('button', { name: 'Merge branch' })).toBeEnabled();
    await expect(merge.getByRole('note', { name: 'Review' })).toHaveCount(0);
    await merge.getByRole('button', { name: 'Merge branch' }).click();
    await expect(merge.getByRole('status')).toContainText('Merged into “Landing”');

    // Ada, with main open, has both layers.
    await expect(layer(ada.page, 'Ellipse 1')).toBeVisible();
    await expect(layer(ada.page, 'Star 1')).toBeVisible();
    await (await notification(ben, /Cleo approved your branch/)).click();
    await expect(banner(ben.page)).toContainText('merged, view only');
  });

  test('the owner of main can merge a branch in review without approval, by choosing to', async () => {
    const { ada, ben } = people;
    await ben.page.goto(mainUrl);
    await expect(layer(ben.page, 'Star 1')).toBeVisible();
    const url = await createBranch(ben.page, 'Footer');
    await draw(ben.page, 'r', [100, 320], [200, 400]);
    await expect(layer(ben.page, 'Rectangle 2')).toBeVisible();
    await expect(status(ben.page)).toHaveText('Synced');
    await banner(ben.page).getByRole('button', { name: 'Request review' }).click();
    const request = ben.page.getByRole('dialog', { name: 'Request review' });
    await request.getByRole('checkbox', { name: /Cleo/ }).check();
    await request.getByRole('button', { name: 'Request review' }).click();
    await expect(chip(ben.page)).toHaveText('In review');

    await ada.page.goto(url);
    await expect(chip(ada.page)).toHaveText('In review');
    await banner(ada.page).getByRole('button', { name: 'Merge into main' }).click();
    const merge = ada.page.getByRole('dialog', { name: 'Merge “Footer” into main' });
    await expect(merge.getByRole('button', { name: 'Merge branch' })).toBeDisabled();
    await merge.getByRole('checkbox', { name: /Merge without approval/ }).check();
    await merge.getByRole('button', { name: 'Merge branch' }).click();
    await expect(merge.getByRole('status')).toContainText('Merged into “Landing”');
    await merge.getByRole('button', { name: 'Open main file' }).click();
    await expect(layer(ada.page, 'Rectangle 2')).toBeVisible();
  });
});
