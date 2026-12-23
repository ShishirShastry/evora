import { expect, test } from '@playwright/test';
import { arrive, button, checkErrors, inviteToWorkspace, newSharedFile, signUp } from './v13-people';

/** Several shared files chosen at once in the file browser, by their owner and by someone who may edit but not delete them. */
test('several shared files are chosen, moved and deleted together', async ({ browser }) => {
  test.setTimeout(180_000);
  const ada = await arrive(browser, 'Ada');
  const ben = await arrive(browser, 'Ben');
  await signUp(ada);
  await signUp(ben);
  for (const name of ['Alpha', 'Beta', 'Gamma']) await newSharedFile(ada, name);
  await ada.page.goto('/');
  await inviteToWorkspace(ada, [ben]);

  // Ada files two of them in a project.
  const { page } = ada;
  await button(page, 'Workspace actions').click();
  await page.getByRole('menuitem', { name: 'New project…' }).click();
  await page.getByRole('dialog', { name: 'New project' }).getByLabel('Name').fill('Launch');
  await button(page, 'Create project').click();
  await expect(page.getByText('No files in this project yet.')).toBeVisible();
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: /^Ada's workspace/ }).click();
  const list = page.getByRole('list', { name: 'Shared files' });
  await list.getByRole('listitem').filter({ hasText: 'Alpha' }).hover();
  await page.getByRole('checkbox', { name: 'Select Alpha' }).click();
  await button(page, 'Open Beta').click({ modifiers: ['ControlOrMeta'] });
  const bar = page.getByRole('toolbar', { name: 'Selected files' });
  await expect(bar).toContainText('2 selected');
  await page.screenshot({ path: test.info().outputPath('chosen.png') });
  await bar.getByRole('button', { name: 'Move to…' }).click();
  const move = page.getByRole('dialog', { name: 'Move 2 files' });
  await move.getByLabel('Project').selectOption('Launch');
  await move.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '2 files moved' })).toBeVisible();
  await expect(bar).toHaveCount(0);
  await expect(button(page, 'Open project Launch')).toContainText('2 files');

  // Ben is an editor of the workspace: he may move them, not delete them.
  await ben.page.goto('/');
  await ben.page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: /^Ada's workspace/ }).click();
  await expect(ben.page.getByRole('list', { name: 'Shared files' }).getByRole('listitem')).toHaveCount(3);
  await ben.page.keyboard.press('ControlOrMeta+a');
  const his = ben.page.getByRole('toolbar', { name: 'Selected files' });
  await expect(his).toContainText('3 selected');
  await expect(his.getByRole('button', { name: 'Move to…' })).toBeEnabled();
  await expect(his.getByRole('button', { name: 'Move to trash…' })).toBeDisabled();

  // Ada deletes all three.
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  const confirm = page.getByRole('dialog', { name: 'Delete shared files' });
  await page.screenshot({ path: test.info().outputPath('deleting.png') });
  await confirm.getByRole('button', { name: 'Delete 3 files' }).click();
  await expect(page.getByRole('status').filter({ hasText: '3 files moved to the trash' })).toBeVisible();
  await expect(page.getByText('No shared files in this workspace yet.')).toBeVisible();
  checkErrors([ada, ben], new Map());
  await ada.context.close();
  await ben.context.close();
});
