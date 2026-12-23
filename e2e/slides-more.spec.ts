import { expect, test, type Locator, type Page } from '@playwright/test';
import { button, canvas, field, layer, menu } from './v11-helpers';

/** What a deck has besides its slides, in the real browser: slide numbers and a footer, themes, parts that appear one by one, polls. */

const list = (page: Page): Locator => page.getByRole('listbox', { name: 'Slides' });
const slides = (page: Page): Locator => list(page).getByRole('option');
const tick = (page: Page, name: string): Locator => page.getByRole('checkbox', { name, exact: true });

/** Where to keep pictures while working on this (`EVORA_SHOTS=/tmp/shots`). */
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.EVORA_SHOTS) await page.screenshot({ path: `${process.env.EVORA_SHOTS}/${name}.png` });
};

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

test('slide numbers and a footer are switched on for the deck and off for a slide', async ({ page }) => {
  const errors = await newDeck(page);
  await button(page, 'New slide').click();
  await expect(slides(page)).toHaveCount(2);
  await expect(layer(page, 'Slide number')).toHaveCount(0);
  await tick(page, 'Slide numbers').check();
  await field(page, 'Footer text').fill('Autumn review');
  await page.keyboard.press('Enter');
  await expect(layer(page, 'Slide number')).toHaveCount(2);
  await expect(layer(page, 'Footer')).toHaveCount(2);
  await shot(page, 'numbers');
  await tick(page, 'Number on this slide').uncheck();
  await expect(layer(page, 'Slide number')).toHaveCount(1);
  await expect(layer(page, 'Footer')).toHaveCount(2);
  await slides(page).nth(0).click();
  await expect(tick(page, 'Number on this slide')).toBeChecked();
  await menu(page, 'Slides', 'Slide numbers');
  await expect(tick(page, 'Slide numbers')).not.toBeChecked();
  expect(errors).toEqual([]);
});

test('a theme restyles the slides that use it, and leaves what was coloured by hand', async ({ page }) => {
  const errors = await newDeck(page);
  for (const layout of ['Title and text', 'Quote', 'Big number', 'Text and picture', 'Section heading', 'Two columns']) {
    const before = await slides(page).count();
    await button(page, 'New slide with a layout').click();
    await page.getByRole('menuitem', { name: layout, exact: true }).click();
    await expect(slides(page)).toHaveCount(before + 1);
  }
  await tick(page, 'Slide numbers').check();
  /** The colour at the corner of a slide's picture in the list. */
  const corner = (index: number): Promise<number[]> =>
    slides(page).nth(index).locator('canvas').evaluate((element) => [...((element as HTMLCanvasElement).getContext('2d')?.getImageData(8, 40, 1, 1).data ?? [])]);
  await slides(page).nth(1).click();
  await tick(page, 'Only the selected slides').check();
  await button(page, 'Night theme').click();
  await expect.poll(() => corner(1)).toEqual([13, 16, 23, 255]);
  expect(await corner(3)).toEqual([255, 255, 255, 255]);
  await tick(page, 'Only the selected slides').uncheck();
  for (const theme of ['Plain', 'Paper', 'Signal', 'Meadow', 'Harbour', 'Night']) {
    // The slides of the second slide's theme first, then all together.
    await button(page, `${theme} theme`).click();
    await expect(button(page, `${theme} theme`)).toHaveAttribute('aria-pressed', 'true');
    await slides(page).nth(0).click();
    if ((await button(page, `${theme} theme`).getAttribute('aria-pressed')) === 'false') await button(page, `${theme} theme`).click();
    await expect(button(page, `${theme} theme`)).toHaveAttribute('aria-pressed', 'true');
    if (process.env.EVORA_SHOTS) {
      await canvas(page).focus();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Shift+1');
      await page.waitForTimeout(1500);
      await shot(page, `theme-${theme}`);
    }
  }
  await expect.poll(() => corner(4)).toEqual([13, 16, 23, 255]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => corner(4)).not.toEqual([13, 16, 23, 255]);
  expect(errors).toEqual([]);
});

test('parts of a slide appear one by one, forwards and back, and the presenter sees which come next', async ({ page, context }) => {
  const errors = await newDeck(page);
  await button(page, 'New slide with a layout').click();
  await page.getByRole('menuitem', { name: 'Two columns', exact: true }).click();
  await expect(slides(page)).toHaveCount(2);
  await button(page, 'Step through this slide').click();
  const steps = page.getByRole('list', { name: 'Steps' }).getByRole('listitem');
  await expect(steps).toHaveCount(2);
  await button(page, 'Step 2 earlier').click();
  await expect(steps.nth(0)).toHaveAttribute('aria-label', 'Step 1: Right column');
  // The title too, chosen in the layers (the last slide is the first in the list), as the last step.
  await layer(page, 'Title').first().click();
  await button(page, 'Appear as the next step').click();
  await expect(steps).toHaveCount(3);
  await shot(page, 'steps');

  await menu(page, 'Slides', 'Present from the beginning');
  const current = page.getByRole('status', { name: 'Current slide' });
  const show = page.getByRole('application', { name: 'Slide show' });
  await expect(current).toHaveText('Slide 1 of 2: Slide 1');
  /** Whether something dark is drawn in a part of the slide (fractions of its box). */
  const ink = (x: number, y: number, width: number, height: number): Promise<boolean> =>
    show.evaluate((element, box) => {
      const drawing = element as HTMLCanvasElement;
      const data = drawing.getContext('2d')?.getImageData(box.x * drawing.width, box.y * drawing.height, box.width * drawing.width, box.height * drawing.height).data ?? [];
      return data.some((value, i) => i % 4 === 0 && value < 60);
    }, { x, y, width, height });
  const title = (): Promise<boolean> => ink(0.05, 0.08, 0.5, 0.15);
  const left = (): Promise<boolean> => ink(0.05, 0.27, 0.4, 0.2);
  const right = (): Promise<boolean> => ink(0.51, 0.27, 0.4, 0.2);
  await page.keyboard.press('ArrowRight');
  await expect(current).toHaveText('Slide 2 of 2: Slide 2, step 0 of 3');
  await expect.poll(async () => [await title(), await left(), await right()]).toEqual([false, false, false]);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => [await title(), await left(), await right()]).toEqual([false, false, true]);

  await page.mouse.move(400, 300);
  const opening = context.waitForEvent('page');
  await button(page, 'Presenter view').click();
  const presenter = await opening;
  presenter.on('pageerror', (error) => errors.push(error.message));
  await expect(presenter.getByRole('status', { name: 'Step' })).toHaveText('Step 1 of 3');
  await expect(presenter.getByRole('region', { name: 'Next slide' }).getByRole('img', { name: 'Slide 2' })).toBeVisible();
  await shot(presenter, 'presenter-steps');
  await button(presenter, 'Next').click();
  await expect(current).toHaveText('Slide 2 of 2: Slide 2, step 2 of 3');
  await page.bringToFront();
  await expect.poll(async () => [await title(), await left(), await right()]).toEqual([false, true, true]);
  await page.keyboard.press('ArrowRight');
  await expect.poll(title).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(current).toHaveText('End of the slide show');
  await page.keyboard.press('ArrowLeft');
  await expect(current).toHaveText('Slide 2 of 2: Slide 2, step 3 of 3');
  for (const step of [2, 1, 0]) {
    await page.keyboard.press('ArrowLeft');
    await expect(current).toHaveText(`Slide 2 of 2: Slide 2, step ${step} of 3`);
  }
  await page.keyboard.press('ArrowLeft');
  await expect(current).toHaveText('Slide 1 of 2: Slide 1');
  expect(errors).toEqual([]);
});
