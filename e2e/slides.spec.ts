import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { button, canvas, layer, menu, select } from './v11-helpers';

/**
 * Slides, in the real browser: a deck is made in a new slides file, shown as
 * a slide show, steered from the presenter view in a second window, and
 * exported as a PDF.
 */

const list = (page: Page): Locator => page.getByRole('listbox', { name: 'Slides' });
const slides = (page: Page): Locator => list(page).getByRole('option');
const notes = (page: Page): Locator => page.getByRole('textbox', { name: 'Speaker notes' });
const show = (page: Page): Locator => page.getByRole('application', { name: 'Slide show' });
const current = (page: Page): Locator => page.getByRole('status', { name: 'Current slide' });

async function newDeck(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await button(page, 'New file of another kind').click();
  await page.getByRole('menuitem', { name: 'Slides', exact: true }).click();
  await expect(canvas(page)).toBeVisible();
  await expect(slides(page)).toHaveCount(1);
  return errors;
}

/** The names of the slides, first to last. */
const names = (page: Page): Promise<string[]> => slides(page).evaluateAll((items) => items.map((item) => (item.getAttribute('aria-label') ?? '').replace(/^Slide \d+: /, '')));

async function addSlide(page: Page, layout: string): Promise<void> {
  const before = await slides(page).count();
  await button(page, 'New slide with a layout').click();
  await page.getByRole('menuitem', { name: layout, exact: true }).click();
  await expect(slides(page)).toHaveCount(before + 1);
}

/** How many different colours a canvas shows on a grid of points: more than one when something is drawn on it. */
const colours = (picture: Locator): Promise<number> =>
  picture.evaluate((element) => {
    const drawing = element as HTMLCanvasElement;
    const data = drawing.getContext('2d')?.getImageData(0, 0, drawing.width, drawing.height).data ?? [];
    const seen = new Set<string>();
    for (let i = 0; i < data.length; i += 4) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    return seen.size;
  });

test('a deck is made: slides added, reordered, renamed, skipped and deleted', async ({ page }) => {
  const errors = await newDeck(page);
  // It opens on its first slide, drawn in the list too.
  await expect(layer(page, 'Title')).toBeVisible();
  await expect.poll(() => colours(slides(page).first().locator('canvas'))).toBeGreaterThan(1);

  await button(page, 'New slide').click();
  await addSlide(page, 'Quote');
  await addSlide(page, 'Big number');
  expect(await names(page)).toEqual(['Slide 1', 'Slide 2', 'Slide 3', 'Slide 4']);
  await expect(slides(page).nth(3)).toHaveAttribute('aria-selected', 'true');

  // With the keyboard: Alt and the arrows move a slide, the arrows go through them.
  await slides(page).nth(3).click();
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => names(page)).toEqual(['Slide 1', 'Slide 2', 'Slide 4', 'Slide 3']);
  await page.keyboard.press('ArrowUp');
  await expect(slides(page).nth(1)).toHaveAttribute('aria-selected', 'true');

  // By dragging: the first slide to the end.
  const last = await slides(page).nth(3).boundingBox();
  if (!last) throw new Error('no last slide');
  await slides(page).nth(0).dragTo(slides(page).nth(3), { targetPosition: { x: last.width / 2, y: last.height - 4 } });
  await expect.poll(() => names(page)).toEqual(['Slide 2', 'Slide 4', 'Slide 3', 'Slide 1']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => names(page)).toEqual(['Slide 1', 'Slide 2', 'Slide 4', 'Slide 3']);

  await slides(page).nth(1).dblclick();
  await page.getByRole('textbox', { name: 'Slide name' }).fill('Agenda');
  await page.keyboard.press('Enter');
  await slides(page).nth(2).click({ button: 'right' });
  await page.getByRole('menuitemcheckbox', { name: 'Skip in slide show' }).or(page.getByRole('menuitem', { name: 'Skip in slide show' })).click();
  await expect.poll(() => names(page)).toEqual(['Slide 1', 'Agenda', 'Slide 4, skipped', 'Slide 3']);

  await slides(page).nth(3).click();
  await page.keyboard.press('Delete');
  await expect.poll(() => names(page)).toEqual(['Slide 1', 'Agenda', 'Slide 4, skipped']);
  await expect(slides(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  expect(errors).toEqual([]);
});

test('notes are kept, one undo step a visit, and a transition can go to every slide', async ({ page }) => {
  const errors = await newDeck(page);
  await button(page, 'New slide').click();
  await expect(slides(page)).toHaveCount(2);
  await notes(page).click();
  await page.keyboard.type('Say hello to everyone');
  // Going to another slide keeps what was typed, on the slide it was typed for.
  await slides(page).nth(0).click();
  await expect(notes(page)).toHaveValue('');
  await slides(page).nth(1).click();
  await expect(notes(page)).toHaveValue('Say hello to everyone');
  await page.keyboard.press('Control+z');
  await expect(notes(page)).toHaveValue('');
  await page.keyboard.press('Control+Shift+z');
  await expect(notes(page)).toHaveValue('Say hello to everyone');

  const transition = page.getByRole('region', { name: 'Slide', exact: true }).getByRole('combobox').first();
  await transition.selectOption('DISSOLVE');
  await button(page, 'Apply to all slides').click();
  await slides(page).nth(0).click();
  await expect(transition).toHaveValue('DISSOLVE');

  // All of it is in the file.
  await page.keyboard.press('Control+s');
  await expect(page.getByRole('status')).toHaveText('Saved');
  await page.reload();
  await expect(slides(page)).toHaveCount(2);
  await slides(page).nth(1).click();
  await expect(notes(page)).toHaveValue('Say hello to everyone');
  expect(errors).toEqual([]);
});

test('the slide show goes through the slides, over skipped ones, to its end and back', async ({ page }) => {
  const errors = await newDeck(page);
  await button(page, 'New slide').click();
  await addSlide(page, 'Quote');
  await addSlide(page, 'Big number');
  await slides(page).nth(1).click();
  await menu(page, 'Slides', 'Skip in slide show');
  await expect.poll(() => names(page)).toEqual(['Slide 1', 'Slide 2, skipped', 'Slide 3', 'Slide 4']);

  await menu(page, 'Slides', 'Present from the beginning');
  await expect(show(page)).toBeVisible();
  await expect(current(page)).toHaveText('Slide 1 of 3: Slide 1');
  // The slide fills the window: 1280 wide at 16:9.
  await expect.poll(async () => Math.round((await show(page).boundingBox())?.width ?? 0)).toBe(1280);
  await expect.poll(() => colours(show(page))).toBeGreaterThan(1);
  // The slide's white, not a canvas that lost its picture.
  const corner = await show(page).evaluate((element) => [...((element as HTMLCanvasElement).getContext('2d')?.getImageData(5, 5, 1, 1).data ?? [])]);
  expect(corner).toEqual([255, 255, 255, 255]);

  await page.keyboard.press('ArrowRight');
  await expect(current(page)).toHaveText('Slide 2 of 3: Slide 3');
  await show(page).click({ position: { x: 640, y: 200 } });
  await expect(current(page)).toHaveText('Slide 3 of 3: Slide 4');
  await page.keyboard.press('Space');
  await expect(current(page)).toHaveText('End of the slide show');
  await page.keyboard.press('ArrowLeft');
  await expect(current(page)).toHaveText('Slide 3 of 3: Slide 4');
  await page.keyboard.press('1');
  await page.keyboard.press('Enter');
  await expect(current(page)).toHaveText('Slide 1 of 3: Slide 1');
  await page.keyboard.press('b');
  await expect(page.locator('[data-blank]')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-blank]')).toHaveCount(0);
  await expect(current(page)).toHaveText('Slide 1 of 3: Slide 1');

  // Two quick presses go two slides on.
  await page.evaluate(() => {
    for (let i = 0; i < 2; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
  });
  await expect(current(page)).toHaveText('Slide 3 of 3: Slide 4');

  await page.keyboard.press('Escape');
  await expect(canvas(page)).toBeVisible();
  // Present starts at the slide being worked on.
  await slides(page).nth(2).click();
  await button(page, 'Present prototype').click();
  await expect(current(page)).toHaveText('Slide 2 of 3: Slide 3');
  expect(errors).toEqual([]);
});

test('the presenter view follows the show and steers it', async ({ page, context }) => {
  const errors = await newDeck(page);
  await notes(page).click();
  await page.keyboard.type('Welcome, and thank the hosts');
  await button(page, 'New slide').click();
  await expect(slides(page)).toHaveCount(2);
  await slides(page).nth(0).click();
  await button(page, 'Present prototype').click();
  await expect(show(page)).toBeVisible();
  await page.mouse.move(400, 300);
  const opening = context.waitForEvent('page');
  await button(page, 'Presenter view').click();
  const presenter = await opening;
  presenter.on('pageerror', (error) => errors.push(error.message));

  const number = presenter.getByRole('status', { name: 'Slide number' });
  await expect(number).toHaveText('Slide 1 of 2');
  await expect(presenter.getByRole('region', { name: 'Speaker notes' })).toContainText('Welcome, and thank the hosts');
  await expect(presenter.getByRole('region', { name: 'Next slide' }).getByRole('img', { name: 'Slide 2' })).toBeVisible();
  await expect(presenter.getByRole('timer')).toHaveText(/^0:\d\d$/);

  await button(presenter, 'Next').click();
  await expect(current(page)).toHaveText('Slide 2 of 2: Slide 2');
  await expect(number).toHaveText('Slide 2 of 2');
  await expect(presenter.getByRole('region', { name: 'Speaker notes' })).toContainText('No notes for this slide.');
  await presenter.keyboard.press('ArrowLeft');
  await expect(current(page)).toHaveText('Slide 1 of 2: Slide 1');
  // And the other way: what is pressed in the show is seen here.
  await page.bringToFront();
  await page.keyboard.press('End');
  await expect(number).toHaveText('Slide 2 of 2');
  await button(presenter, 'Go to slide 1: Slide 1').click();
  await expect(current(page)).toHaveText('Slide 1 of 2: Slide 1');

  await page.bringToFront();
  await page.keyboard.press('Escape');
  await expect(presenter.getByRole('alert')).toContainText('The slide show is closed.');
  expect(errors).toEqual([]);
});

test('a code layer on a slide runs in the slide show, without going on to the next slide', async ({ page }) => {
  const errors = await newDeck(page);
  await slides(page).first().click();
  await menu(page, 'File', 'Add code layer…');
  const dialog = page.getByRole('dialog', { name: 'Add code layer' });
  await dialog.getByRole('tab', { name: 'HTML' }).click();
  await dialog.getByRole('textbox', { name: 'HTML' }).fill('<p>Live on the slide</p>');
  // The sample's script is for the sample's button.
  await dialog.getByRole('tab', { name: 'JavaScript' }).click();
  await dialog.getByRole('textbox', { name: 'JavaScript' }).fill('');
  await button(dialog, 'Add to canvas').click();
  await expect(dialog).toHaveCount(0, { timeout: 15_000 });
  await expect(slides(page)).toHaveCount(1);
  await button(page, 'New slide').click();
  await expect(slides(page)).toHaveCount(2);
  await menu(page, 'Slides', 'Present from the beginning');
  await expect(show(page)).toBeVisible();
  await page.getByRole('button', { name: /^Run / }).click();
  await expect(page.frameLocator('iframe').getByText('Live on the slide')).toBeVisible();
  await expect(current(page)).toHaveText('Slide 1 of 2: Slide 1');
  expect(errors).toEqual([]);
});

test('a deck is exported as a PDF with a page for each slide shown', async ({ page }) => {
  const errors = await newDeck(page);
  await button(page, 'New slide').click();
  await addSlide(page, 'Text and picture');
  await menu(page, 'Slides', 'Skip in slide show');
  const downloading = page.waitForEvent('download');
  await menu(page, 'Slides', 'Export slides as PDF');
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Untitled slides.pdf');
  const text = readFileSync(await download.path(), 'latin1');
  expect(text.startsWith('%PDF-')).toBe(true);
  expect(text.match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
  expect(text).toMatch(/\/MediaBox\s*\[\s*0\s+0\s+960\s+540\s*\]/);
  expect(errors).toEqual([]);
});

test('a design file has no slides, and presents as a prototype', async ({ page }) => {
  await page.goto('/');
  await button(page, 'New design file').click();
  await expect(canvas(page)).toBeVisible();
  await expect(list(page)).toHaveCount(0);
  await expect(notes(page)).toHaveCount(0);
  await button(page, 'Main menu').click();
  await expect(page.getByRole('menuitem', { name: 'Slides', exact: true })).toHaveCount(0);
  await expect(select(page, 'Slide')).toHaveCount(0);
});
