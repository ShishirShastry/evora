import { expect, test, type Locator, type Page } from '@playwright/test';
import { arrive, button, newSharedFile, signUp, status, type Person } from './v13-people';
import { canvas, draw, layer, layers, menu, newFile } from './v11-helpers';

/**
 * Screen reader support, tested through the roles and names the browser
 * computes for assistive technology. No screen reader is run here.
 */

const mirror = (page: Page): Locator => page.getByRole('tree', { name: 'Canvas', exact: true });
const said = (page: Page): Locator => page.locator('[data-live-region]');
const turnOn = (page: Page): Promise<void> => page.keyboard.press('Control+Alt+z');

test('off, nothing of it is in the page; on, the canvas is a tree that the keyboard walks', async ({ page }) => {
  const errors = await newFile(page);
  await draw(page, 'f', [200, 150], [500, 400]);
  await draw(page, 'r', [230, 180], [300, 250]);
  await draw(page, 'r', [330, 180], [400, 250]);
  await draw(page, 'o', [550, 150], [650, 250]);
  await expect(mirror(page)).toHaveCount(0);
  await expect(said(page)).toHaveCount(0);

  await canvas(page).focus();
  await turnOn(page);
  await expect(mirror(page)).toBeVisible();
  // It has the focus, on the layer that was selected.
  const focused = mirror(page).locator(':focus');
  await expect(focused).toHaveAccessibleName('Ellipse 1, ellipse');
  await expect(focused).toHaveAttribute('aria-posinset', '1');
  await expect(focused).toHaveAttribute('aria-setsize', '2');
  await expect(page.getByRole('application', { name: 'Design canvas' })).toHaveCount(0);

  await page.keyboard.press('Tab');
  await expect(focused).toHaveAccessibleName('Frame 1, frame');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  // Into the frame, one layer at a time.
  await page.keyboard.press('Enter');
  await expect(focused).toHaveAccessibleName('Rectangle 2, rectangle');
  await page.keyboard.press('Tab');
  await expect(focused).toHaveAccessibleName('Rectangle 1, rectangle');
  await expect(focused).toHaveAttribute('aria-level', '3');
  // What the browser tells assistive technology of it.
  const session = await page.context().newCDPSession(page);
  const { nodes } = (await session.send('Accessibility.getFullAXTree')) as { nodes: { role?: { value: string }; name?: { value: string }; properties?: { name: string; value: { value: unknown } }[] }[] };
  const item = nodes.find((node) => node.role?.value === 'treeitem' && node.name?.value === 'Rectangle 1, rectangle');
  const values = Object.fromEntries((item?.properties ?? []).map((property) => [property.name, property.value.value]));
  expect(values).toMatchObject({ focused: true, selected: true, level: 3 });

  // The ring is on the layer.
  const ring = (await focused.boundingBox())!;
  const under = (await page.locator('canvas').first().boundingBox())!;
  expect(Math.abs(ring.x - under.x - 226)).toBeLessThanOrEqual(3);
  expect(Math.abs(ring.y - under.y - 176)).toBeLessThanOrEqual(3);
  await page.screenshot({ path: 'test-results/reader-ring.png' });

  // Moving, resizing words, undo: said once for a run of presses.
  for (let press = 0; press < 5; press++) await page.keyboard.press('ArrowRight');
  await expect(said(page)).toHaveText(/^Moved Rectangle 1 to x \d+, y \d+\s*$/);
  await page.keyboard.press('Control+z');
  await expect(said(page)).toContainText('Undid: Move');
  await page.keyboard.press('Control+Shift+z');
  await expect(said(page)).toContainText('Redid: Move');
  await page.keyboard.press('r');
  await expect(said(page)).toContainText('Rectangle tool');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  await expect(said(page)).toContainText('Deleted Rectangle 1');
  await expect(focused).toHaveAccessibleName('Frame 1, frame');

  // Tab goes on from there. Then into it, out to the page, and out of the canvas.
  await page.keyboard.press('Tab');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Enter');
  await expect(focused).toHaveAccessibleName('Frame 1, frame');
  await page.keyboard.press('Shift+Enter');
  await expect(focused).toHaveAccessibleName('Page 1, page, 2 layers');
  await page.keyboard.press('Tab');
  await expect(focused).toHaveCount(0);

  // F6 comes back; a click on the canvas gives the focus to the layer clicked.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+F6');
  await page.mouse.click(under.x + 600, under.y + 200);
  await expect(focused).toHaveAccessibleName('Ellipse 1, ellipse');

  // Text is read, and Enter edits it.
  await page.keyboard.press('t');
  await page.mouse.click(under.x + 560, under.y + 350);
  await page.keyboard.type('Good morning');
  await page.keyboard.press('Escape');
  await expect(focused).toHaveAccessibleName('Good morning, text');
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.keyboard.press('Escape');
  await expect(focused).toHaveAccessibleName('Good morning!, text');

  // The setting is in the menu and is remembered.
  await page.reload();
  await expect(mirror(page)).toBeVisible();
  await menu(page, 'View', /^Screen reader support/);
  await expect(mirror(page)).toHaveCount(0);
  await expect(canvas(page)).toBeVisible();
  await expect(layers(page).getByRole('treeitem')).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('with the setting on, Tab in a panel goes through the panel, and F6 goes round the regions', async ({ page }) => {
  await newFile(page);
  await draw(page, 'r', [200, 200], [300, 300]);
  await draw(page, 'r', [400, 200], [500, 300]);
  await turnOn(page);
  await expect(mirror(page).locator(':focus')).toHaveCount(1);
  await page.keyboard.press('F6');
  await expect(page.getByRole('toolbar', { name: 'Tools' }).locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('toolbar', { name: 'Tools' }).locator(':focus')).toHaveCount(1);
  await expect(layer(page, 'Rectangle 2')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('F6');
  await expect(page.locator('[data-region="properties"] :focus')).toHaveCount(1);
  await page.keyboard.press('F6');
  await expect(page.getByRole('navigation', { name: 'Pages and layers' }).locator(':focus')).toHaveCount(1);
  await page.keyboard.press('F6');
  await expect(mirror(page).locator(':focus')).toHaveAccessibleName('Rectangle 2, rectangle');
});

test('in a shared file: who comes and goes is said, and comments are written, reached and left by keyboard', async ({ browser }) => {
  const people: Person[] = [];
  try {
    const ada = await arrive(browser, 'Ada');
    people.push(ada);
    await signUp(ada);
    const address = await newSharedFile(ada, 'Read aloud');
    const { page } = ada;
    await draw(page, 'r', [200, 200], [300, 300]);
    await expect(status(page)).toHaveText('Synced');
    await turnOn(page);
    const focused = mirror(page).locator(':focus');
    await expect(focused).toHaveAccessibleName('Rectangle 1, rectangle');

    // Another window of the same account is not another person; Ben is.
    const ben = await arrive(browser, 'Ben');
    people.push(ben);
    await signUp(ben);
    await button(page, 'Share').click();
    const share = page.getByRole('dialog', { name: /^Share/ });
    await share.getByRole('textbox', { name: /Email/ }).first().fill(ben.email);
    await share.getByRole('button', { name: 'Invite', exact: true }).click();
    await expect(share).toContainText('Ben');
    // The button that had the focus was disabled by its press: Escape works all the same.
    await page.keyboard.press('Escape');
    await expect(share).toHaveCount(0);
    await ben.page.goto(address);
    await expect(status(ben.page)).toHaveText('Synced');
    await expect(said(page)).toContainText('Ben joined', { timeout: 15_000 });

    // A comment on the layer the keyboard is on.
    await page.locator('canvas').nth(1).focus();
    await expect(focused).toHaveAccessibleName('Rectangle 1, rectangle');
    await page.keyboard.press('c');
    await expect(said(page)).toContainText('Comment tool');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'New comment' }).getByRole('textbox', { name: 'Comment' })).toBeFocused();
    await page.keyboard.type('Make this rounder');
    await page.keyboard.press('Control+Enter');
    const thread = page.getByRole('dialog', { name: 'Comment thread' });
    await expect(thread).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(thread).toHaveCount(0);
    await expect(focused).toHaveAccessibleName('Rectangle 1, rectangle, 1 comment');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Out of view, its pin is reached with Tab: the canvas goes to it. Enter opens it, Escape goes back to the pin.
    const pin = page.getByRole('button', { name: 'Comment by Ada: Make this rounder' });
    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, 3000);
    await expect.poll(async () => ((await pin.boundingBox())?.y ?? 0) < 0).toBe(true);
    await page.keyboard.press('Tab');
    await expect(pin).toBeFocused();
    await expect(pin).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(thread.getByRole('textbox', { name: 'Reply' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(thread).toHaveCount(0);
    await expect(pin).toBeFocused();

    await ben.context.close();
    await expect(said(page)).toContainText('Ben left', { timeout: 15_000 });
  } finally {
    for (const person of people) await person.context.close().catch(() => undefined);
  }
});

const stageReader = (page: Page): Locator => page.locator('[data-stage-reader]');

test('a prototype is read and pressed by keyboard, and an overlay takes and returns the focus', async ({ page }) => {
  const errors = await newFile(page);
  const name = async (value: string): Promise<void> => {
    await page.keyboard.press('Control+r');
    const input = page.getByRole('textbox', { name: 'Layer name' });
    await input.fill(value);
    await input.press('Enter');
  };
  await draw(page, 'f', [80, 100], [330, 400]);
  await name('Home');
  await draw(page, 'f', [380, 100], [580, 250]);
  await name('Offer');
  await draw(page, 'r', [400, 180], [460, 210]);
  await name('Close it');
  await page.getByRole('tab', { name: 'Prototype' }).click();
  await button(page, 'Add interaction').click();
  await page.getByRole('combobox', { name: 'Interaction 1 action 1 type', exact: true }).selectOption({ label: 'Close overlay' });
  await draw(page, 'r', [100, 300], [180, 330]);
  await name('Show offer');
  await button(page, 'Add interaction').click();
  await page.getByRole('combobox', { name: 'Interaction 1 action 1 type', exact: true }).selectOption({ label: 'Open overlay' });
  await page.getByRole('combobox', { name: 'Interaction 1 action 1 destination', exact: true }).selectOption({ label: 'Offer' });
  await page.getByRole('combobox', { name: 'Interaction 1 action 1 transition', exact: true }).selectOption({ label: 'Instant' });
  await canvas(page).focus();
  await page.keyboard.press('t');
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + 110, box.y + 130);
  await page.keyboard.type('Welcome in');
  await page.keyboard.press('Escape');
  await layer(page, 'Home').click();
  await button(page, 'Present prototype').click();

  const stage = page.getByRole('application', { name: 'Prototype' });
  await expect(stage).toBeVisible();
  await expect(stageReader(page)).toHaveCount(0);
  await stage.focus();
  await turnOn(page);
  await expect(stageReader(page)).toBeFocused();
  await expect(stage).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Home' })).toContainText('Welcome in');
  await page.keyboard.press('Tab');
  const show = button(page, 'Show offer');
  await expect(show).toBeFocused();
  await page.screenshot({ path: 'test-results/reader-prototype.png' });
  await page.keyboard.press('Enter');
  const offer = page.getByRole('dialog', { name: 'Offer' });
  await expect(offer).toBeVisible();
  await expect(button(page, 'Close it')).toBeFocused();
  await expect(show).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(offer).toHaveCount(0);
  await expect(show).toBeFocused();
  await turnOn(page);
  await expect(stageReader(page)).toHaveCount(0);
  await expect(stage).toBeVisible();
  expect(errors).toEqual([]);
});

test('a slide show is read slide by slide, and its keys go on working', async ({ page }) => {
  await page.goto('/');
  await button(page, 'New file of another kind').click();
  await page.getByRole('menuitem', { name: 'Slides', exact: true }).click();
  await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(1);
  await button(page, 'New slide with a layout').click();
  await page.getByRole('menuitem').first().click();
  await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(2);
  await page.getByRole('listbox', { name: 'Slides' }).getByRole('option').first().click();
  await page.getByRole('button', { name: /^Present/ }).first().click();
  await expect(page.getByRole('application', { name: 'Slide show' })).toBeVisible();
  await turnOn(page);
  await expect(stageReader(page)).toBeVisible();
  await expect(stageReader(page).getByRole('heading').first()).toBeAttached();
  const now = page.getByRole('status', { name: 'Current slide' });
  await expect(now).toContainText('Slide 1 of 2');
  await page.keyboard.press('ArrowRight');
  await expect(now).toContainText('Slide 2 of 2');
  await expect(stageReader(page)).toHaveAccessibleName(/.+/);
});
