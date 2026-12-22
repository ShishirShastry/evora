import { expect, test, type Page } from '@playwright/test';
import { click, draw, layer, menu, newFile, number, select, set } from './v11-helpers';

/**
 * Motion with variables and one's own animation styles in the real browser:
 * a timing and an easing variable made in the variables window and followed
 * by a timeline, a style saved from one layer and used by another, both
 * following a change of it, and the CSS, which the browser reads with the
 * variables in it.
 */

const timelineOf = (page: Page) => page.getByRole('region', { name: 'Timeline' });
const playhead = (page: Page) => timelineOf(page).getByRole('slider', { name: 'Playhead' });
const track = (page: Page, name: string) => timelineOf(page).getByRole('listitem', { name: `Track ${name}` });
const key = (page: Page, name: string, ms: number) => track(page, name).getByRole('button', { name: `Keyframe at ${ms} ms`, exact: true });

/** A 400 × 200 frame at 100, 100 with two 50 × 50 squares in it, the first one selected and the Timeline open. */
async function squares(page: Page): Promise<void> {
  await draw(page, 'f', [100, 100], [500, 300]);
  await draw(page, 'r', [120, 120], [170, 170]);
  await draw(page, 'r', [120, 220], [170, 270]);
  await expect(layer(page, 'Rectangle 2')).toHaveAttribute('aria-level', '2');
  await menu(page, 'View', 'Timeline');
  await click(page, [145, 145]);
  await expect(layer(page, 'Rectangle 1')).toHaveAttribute('aria-selected', 'true');
}

test('a style saved from a layer moves another one, and both follow it', async ({ page }) => {
  const errors = await newFile(page);
  await squares(page);
  const timeline = timelineOf(page);
  await timeline.getByRole('button', { name: 'Presets' }).click();
  await select(timeline, 'Preset').selectOption('MOVE_OUT');
  await select(timeline, 'Preset direction').selectOption('RIGHT');
  await set(timeline, 'Preset length', '400');
  await timeline.getByRole('button', { name: 'Apply preset' }).click();
  await expect(key(page, 'Rectangle 1 X', 400)).toBeVisible();
  await timeline.getByRole('textbox', { name: 'New animation style name' }).fill('Leave');
  await timeline.getByRole('button', { name: 'Save as style' }).click();
  await expect(timeline.getByRole('listitem', { name: 'Animation style Leave on Rectangle 1' })).toBeVisible();

  // On the other square, from another moment.
  await click(page, [145, 245]);
  await playhead(page).fill('500');
  await timeline.getByRole('button', { name: 'Apply style' }).click();
  await expect(key(page, 'Rectangle 2 X', 500)).toBeVisible();
  await expect(key(page, 'Rectangle 2 X', 900)).toBeVisible();
  await set(timeline, 'Start of Leave on Rectangle 2', '100');
  await expect(key(page, 'Rectangle 2 X', 500)).toBeVisible();

  // Changed on the page's panel: both layers follow, and one undo takes it back.
  await click(page, [560, 150]);
  await set(page, 'Duration of style Leave', '250');
  await expect(key(page, 'Rectangle 1 X', 250)).toBeVisible();
  await expect(key(page, 'Rectangle 2 X', 350)).toBeVisible();
  await page.getByRole('combobox', { name: 'Easing of style Leave' }).selectOption('CUSTOM_SPRING');
  await set(page, 'Easing of style Leave spring stiffness', '400');
  await key(page, 'Rectangle 2 X', 100).click();
  await expect(select(timeline, 'Segment easing')).toHaveValue('CUSTOM_SPRING');
  await expect(timeline.getByLabel('Segment easing spring stiffness')).toHaveValue('400');

  // Changing the keyframe by hand takes the second square off the style; the first stays on it.
  await set(timeline, 'Keyframe value', '40');
  await click(page, [560, 150]);
  await set(page, 'Duration of style Leave', '600');
  await expect(key(page, 'Rectangle 1 X', 600)).toBeVisible();
  await expect(key(page, 'Rectangle 2 X', 350)).toBeVisible();
  await click(page, [145, 245]);
  await expect(timeline.getByRole('list', { name: 'Animation styles in use' })).toHaveCount(0);
  expect(await number(page, 'X position')).toBe(20);
  expect(errors).toEqual([]);
});

test('a timeline follows timing and easing variables, and its CSS reads them', async ({ page }) => {
  const errors = await newFile(page);
  await squares(page);
  await click(page, [560, 150]);
  await page.getByRole('button', { name: 'Edit variables' }).click();
  const dialog = page.getByRole('dialog', { name: 'Variables' });
  await dialog.getByRole('button', { name: 'New collection' }).click();
  await dialog.getByRole('button', { name: 'Timing', exact: true }).click();
  await dialog.getByRole('button', { name: 'Easing', exact: true }).click();
  await set(dialog, 'Timing in Mode 1', '800');
  await select(dialog, 'Easing in Mode 1').selectOption('CUSTOM');
  await set(dialog, 'Easing in Mode 1 curve as CSS', 'cubic-bezier(0.2, 0.9, 0.3, 1)');
  await dialog.getByRole('button', { name: 'Close' }).first().click();

  await click(page, [145, 145]);
  const timeline = timelineOf(page);
  await timeline.getByRole('button', { name: 'Add keyframe' }).click();
  await timeline.getByRole('button', { name: 'Auto-keyframe' }).click();
  await playhead(page).fill('1000');
  await set(page, 'X position', '220');
  await timeline.getByRole('button', { name: 'Auto-keyframe' }).click();
  await expect(key(page, 'Rectangle 1 X', 1000)).toBeVisible();
  // The keyframes come with the shorter duration.
  await select(timeline, 'Duration variable').selectOption({ label: 'Timing' });
  await expect(key(page, 'Rectangle 1 X', 800)).toBeVisible();
  await key(page, 'Rectangle 1 X', 0).click();
  await select(timeline, 'Easing variable').selectOption({ label: 'Easing' });
  await expect(select(timeline, 'Segment easing')).toHaveValue('CUSTOM');

  // The CSS on a page with its own values of the variables, which the browser uses, and without, where it has the design's.
  await layer(page, 'Frame 1').click();
  await page.getByRole('tab', { name: 'Inspect' }).click();
  await select(page, 'Animation code').selectOption('CSS');
  const code = await page.getByLabel('CSS animation of Frame 1').innerText();
  expect(code).toContain('var(--timing, 800ms)');
  expect(code).toContain('var(--easing, cubic-bezier(0.2, 0.9, 0.3, 1))');
  const viewer = await page.context().newPage();
  const read = async (root: string): Promise<[number, string]> => {
    await viewer.setContent(`<style>${root}\n${code}</style><div class="rectangle-1"></div>`);
    return viewer.evaluate(() => {
      const [animation] = document.getAnimations();
      const effect = animation!.effect as KeyframeEffect;
      animation!.pause();
      animation!.currentTime = (effect.getTiming().duration as number) / 2;
      return [effect.getTiming().duration as number, getComputedStyle(document.querySelector('.rectangle-1')!).transform];
    });
  };
  // Half-way in time: far on by the design's curve, half-way in place by the page's.
  const [duration, far] = await read('');
  expect(duration).toBe(800);
  expect(Number(/matrix\(1, 0, 0, 1, ([\d.]+), 0\)/.exec(far)?.[1])).toBeGreaterThan(180);
  expect(await read(':root { --timing: 250ms; --easing: linear; }')).toEqual([250, 'matrix(1, 0, 0, 1, 100, 0)']);
  await viewer.close();
  expect(errors).toEqual([]);
});
