import { expect, test, type Locator, type Page } from '@playwright/test';
import { button, canvas, field, menu } from './v11-helpers';

/** Decks saved as PowerPoint files and PowerPoint files opened as decks, in the real browser. */

const slides = (page: Page): Locator => page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
const names = (page: Page): Promise<string[]> => slides(page).evaluateAll((items) => items.map((item) => (item.getAttribute('aria-label') ?? '').replace(/^Slide \d+: /, '')));

/** Where to keep pictures and files while working on this (`EVORA_SHOTS=/tmp/shots`). */
const shot = async (page: Page, name: string): Promise<void> => {
  if (!process.env.EVORA_SHOTS) return;
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${process.env.EVORA_SHOTS}/${name}.png` });
};

async function openFile(page: Page, path: string): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Import file…' }).click()]);
  await chooser.setFiles(path);
}

test('a deck is saved as a PowerPoint file, which opens again as the same deck', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await button(page, 'New file of another kind').click();
  await page.getByRole('menuitem', { name: 'Slides', exact: true }).click();
  await expect(canvas(page)).toBeVisible();
  for (const layout of ['Title and text', 'Two columns', 'Quote', 'Big number', 'Text and picture', 'Section heading']) {
    const before = await slides(page).count();
    await button(page, 'New slide with a layout').click();
    await page.getByRole('menuitem', { name: layout, exact: true }).click();
    await expect(slides(page)).toHaveCount(before + 1);
  }
  await button(page, 'Harbour theme').click();
  await page.getByRole('checkbox', { name: 'Slide numbers', exact: true }).check();
  await field(page, 'Footer text').fill('Autumn review');
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Speaker notes' }).fill('Thank everybody');
  await slides(page).nth(3).click();
  await menu(page, 'Slides', 'Skip in slide show');
  const before = await names(page);
  await slides(page).nth(1).click();
  await shot(page, 'pptx-before');
  const [download] = await Promise.all([page.waitForEvent('download'), menu(page, 'Slides', 'Save as PowerPoint')]);
  expect(download.suggestedFilename()).toMatch(/\.pptx$/);
  const path = test.info().outputPath('deck.pptx');
  await download.saveAs(path);
  if (process.env.EVORA_SHOTS) await download.saveAs(`${process.env.EVORA_SHOTS}/deck.pptx`);

  await page.goto('/');
  await openFile(page, path);
  await expect(canvas(page)).toBeVisible();
  await expect(slides(page)).toHaveCount(before.length);
  await expect(slides(page).nth(3)).toHaveAttribute('aria-label', /skipped/i);
  await expect(page.getByRole('checkbox', { name: 'Slide numbers', exact: true })).toBeChecked();
  await expect(field(page, 'Footer text')).toHaveValue('Autumn review');
  await slides(page).nth(before.length - 1).click();
  await expect(page.getByRole('textbox', { name: 'Speaker notes' })).toHaveValue('Thank everybody');
  await slides(page).nth(1).click();
  await shot(page, 'pptx-after');
  expect(errors).toEqual([]);
});

test('a PowerPoint file made elsewhere opens as a deck, and what was left out is said', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const made of ['python-pptx', 'libreoffice']) {
    await page.goto('/');
    await openFile(page, `fixtures/pptx/${made}.pptx`);
    const notice = page.getByRole('dialog', { name: 'PowerPoint file opened' });
    await expect(notice).toContainText('Charts');
    await shot(page, `pptx-${made}-notice`);
    await notice.getByRole('button', { name: 'Open the file' }).click();
    await expect(notice).toHaveCount(0);
    await expect(canvas(page)).toBeVisible();
    expect((await names(page)).slice(0, 4)).toEqual(['Plan for autumn', 'Points', 'Shapes', 'Table and chart']);
    await canvas(page).focus();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+1');
    await shot(page, `pptx-${made}`);
  }
  expect(errors).toEqual([]);
});
