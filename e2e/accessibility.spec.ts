import { expect, test, type Page } from '@playwright/test';
import { lowContrast, unnamedControls } from './accessibility-check';
import { button, canvas, draw, newFile } from './v11-helpers';

/** An automatic check of the main screens, panels, menus and dialogs: names, contrast, and the keyboard in dialogs and menus. */

async function check(page: Page, where: string, problems: string[]): Promise<void> {
  // Once each, where it was first met.
  const found = (line: string): void => void (problems.some((known) => known.endsWith(line)) || problems.push(`${where} | ${line}`));
  for (const line of await unnamedControls(page)) found(`no name | ${line}`);
  for (const line of await lowContrast(page)) found(`contrast | ${line}`);
}

for (const theme of ['dark', 'light'] as const) {
  test(`every control has a name and small text can be read (${theme})`, async ({ page }) => {
    test.setTimeout(150_000);
    const problems: string[] = [];
    await page.addInitScript((value) => localStorage.setItem('evora:preferences', JSON.stringify({ theme: value })), theme);
    await page.goto('/');
    await expect(button(page, 'New design file')).toBeVisible({ timeout: 30_000 });
    await check(page, 'files', problems);
    await newFile(page);
    await check(page, 'empty file', problems);
    await draw(page, 'f', [150, 100], [450, 350]);
    await check(page, 'frame', problems);
    await page.keyboard.press('Shift+a');
    await check(page, 'auto layout', problems);
    await draw(page, 'r', [480, 100], [560, 180]);
    await check(page, 'rectangle', problems);
    await page.keyboard.press('t');
    const box = (await canvas(page).boundingBox())!;
    await page.mouse.click(box.x + 500, box.y + 300);
    await page.keyboard.type('Hello');
    await page.keyboard.press('Escape');
    await check(page, 'text', problems);
    await page.keyboard.press('Control+a');
    await check(page, 'several', problems);
    for (const tab of ['Prototype', 'Inspect', 'Comments', 'Design']) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      await check(page, `${tab} tab`, problems);
    }
    for (const name of ['File', 'Edit', 'View', 'Object', 'Arrange', 'Plugins', 'Help']) {
      await button(page, 'Main menu').click();
      await page.getByRole('menuitem', { name, exact: true }).click();
      await check(page, `${name} menu`, problems);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    }
    const dialogs: [string, string | RegExp][] = [
      ['View', /^Language/],
      ['Edit', /^Nudge amount/],
      ['Help', /^Keyboard shortcuts/],
      ['Help', /^Actions/],
      ['File', /^Export…|^Export file/],
      ['File', /^Libraries/],
      ['File', /^Export animation/],
      ['File', /website/i],
      ['Plugins', /^Manage plugins/],
    ];
    for (const [group, name] of dialogs) {
      await button(page, 'Main menu').click();
      await page.getByRole('menuitem', { name: group, exact: true }).click();
      const item = page.getByRole('menu', { name: group, exact: true }).getByRole('menuitem', { name }).first();
      if ((await item.count()) === 0 || (await item.getAttribute('aria-disabled')) === 'true') {
        problems.push(`no such item: ${group} ${String(name)}`);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        continue;
      }
      await item.click();
      const dialog = page.getByRole('dialog').first();
      await expect(dialog).toBeVisible();
      await check(page, `dialog ${String(name)}`, problems);
      // Tab stays in it.
      for (let press = 0; press < 40; press++) {
        await page.keyboard.press('Tab');
        if (!(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null))) {
          problems.push(`dialog ${String(name)} | Tab leaves it after ${press + 1}`);
          break;
        }
      }
      await page.keyboard.press('Escape');
      if ((await page.getByRole('dialog').count()) > 0) {
        await page.waitForTimeout(300);
        if ((await page.getByRole('dialog').count()) > 0) {
          problems.push(`dialog ${String(name)} | Escape does not close it`);
          await page.getByRole('dialog').first().getByRole('button', { name: /Close|Back|Cancel/ }).first().click();
        }
      }
    }
    expect(problems).toEqual([]);
  });
}

test('dialogs keep and give back the focus, menus follow the arrow keys, letters and Tab', async ({ page }) => {
  await newFile(page);
  const opener = button(page, 'Main menu');
  await opener.focus();
  await page.keyboard.press('Enter');
  const top = page.getByRole('menu', { name: 'Main menu' });
  const at = top.locator(':focus');
  await expect(at).toHaveText('File');
  await page.keyboard.press('End');
  await expect(at).toHaveText('Help');
  await page.keyboard.press('ArrowDown');
  await expect(at).toHaveText('File');
  await page.keyboard.press('ArrowUp');
  await expect(at).toHaveText('Help');
  await page.keyboard.press('e');
  await expect(at).toHaveText('Edit');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menu', { name: 'Edit' }).locator(':focus')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('menu', { name: 'Edit' })).toHaveCount(0);
  // Tab puts the menu away, and the focus goes back to its button.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(opener).toBeFocused();

  // A dialog: Tab goes round in both directions; Escape closes it and gives the focus back.
  await page.keyboard.press('Enter');
  await page.keyboard.press('e');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('n');
  await expect(page.getByRole('menu', { name: 'Edit' }).locator(':focus')).toHaveText(/^Nudge amount/);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: /Nudge/ });
  await expect(dialog.locator(':focus')).toHaveCount(1);
  const close = dialog.getByRole('button', { name: 'Close' });
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await expect(close).not.toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});
