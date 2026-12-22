import { expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';

/**
 * Several people on the real collaboration server, each in a browser of their
 * own, for the 1.3 branch review and sharing tests (v13-branch-review.spec.ts,
 * v13-sharing.spec.ts).
 */

const PASSWORD = 'a long enough password';
/**
 * An address nobody has used: test files that run in one process share this module and the server, and each has its
 * own Ada; and the server may have seen earlier runs.
 */
const newAddress = (name: string): string => `${name.toLowerCase()}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@example.test`;

export interface Person {
  name: string;
  email: string;
  context: BrowserContext;
  page: Page;
  /** What the application logged as an error in this person's browser. */
  errors: string[];
}

export const canvas = (page: Page): Locator => page.getByRole('application', { name: 'Design canvas' });
export const stage = (page: Page): Locator => page.getByRole('application', { name: 'Prototype' });
export const layer = (page: Page, name: string): Locator => page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name, exact: true });
export const field = (page: Page, label: string): Locator => page.getByRole('textbox', { name: label, exact: true });
export const button = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true });
/** The connection's state in the file's header. */
export const status = (page: Page): Locator => page.getByRole('navigation', { name: 'Pages and layers' }).getByRole('status');
const workspaceEntry = (page: Page, name: string): Locator => page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: new RegExp(`^${name}`) });

export async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('canvas not visible');
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 8 });
  await page.mouse.up();
}

/** Draws with the tool of a shortcut key, on the canvas. */
export async function draw(page: Page, key: string, from: [number, number], to: [number, number]): Promise<void> {
  await canvas(page).focus();
  await page.keyboard.press(key);
  await drag(page, from, to);
}

/** Opens Main menu ▸ `group`, and returns the open submenu. */
export async function openMenu(page: Page, group: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menuitem', { name: group, exact: true }).click();
  return page.getByRole('menu', { name: group, exact: true });
}

export async function arrive(browser: Browser, name: string): Promise<Person> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return { name, email: newAddress(name), context, page, errors };
}

export async function signUp(person: Person): Promise<void> {
  const { page } = person;
  await page.goto('/');
  await button(page, 'Sign in').click();
  await page.getByRole('dialog', { name: 'Sign in' }).getByRole('tab', { name: 'Create account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create an account' });
  await dialog.getByLabel('Name').fill(person.name);
  await dialog.getByLabel('Email').fill(person.email);
  await dialog.getByLabel('Password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
  // Hashing the password is slow on purpose: a busy computer gets longer than the usual wait.
  await expect(dialog).toHaveCount(0, { timeout: 20_000 });
  await expect(button(page, `Account: ${person.name}`)).toBeVisible();
}

/** Opens a link without an account, as a guest who gives their name. */
export async function openAsGuest(person: Person, url: string): Promise<void> {
  await person.page.goto(url);
  await person.page.getByRole('textbox', { name: 'Your name' }).fill(person.name);
  await person.page.getByRole('button', { name: 'Continue as a guest' }).click();
}

/** Invites people to `owner`'s workspace as editors. */
export async function inviteToWorkspace(owner: Person, others: Person[]): Promise<void> {
  const { page } = owner;
  await workspaceEntry(page, `${owner.name}'s workspace`).click();
  await button(page, 'Members').click();
  const members = page.getByRole('dialog', { name: `Members of ${owner.name}'s workspace` });
  for (const other of others) {
    await members.getByRole('textbox', { name: 'Email address to invite' }).fill(other.email);
    await members.getByRole('button', { name: 'Invite', exact: true }).click();
    await expect(members.getByRole('list', { name: 'People with access' })).toContainText(other.name);
  }
  await members.getByRole('button', { name: 'Close' }).click();
}

/** A new shared file named `name` in the person's own workspace, open. Returns its address, `/#/doc/<id>`. */
export async function newSharedFile(person: Person, name: string): Promise<string> {
  const { page } = person;
  await page.goto('/');
  await workspaceEntry(page, `${person.name}'s workspace`).click();
  await button(page, 'New shared file').click();
  await expect(status(page)).toHaveText('Synced');
  await page.getByRole('button', { name: /^File name:/ }).click();
  await field(page, 'File name').fill(name);
  await field(page, 'File name').press('Enter');
  await expect(page.getByRole('button', { name: new RegExp(`^File name: ${name}`) })).toBeVisible();
  await expect(status(page)).toHaveText('Synced');
  return `/${new URL(page.url()).hash}`;
}

/** Opens the file browser's notifications and returns the newest one whose title matches. */
export async function notification(person: Person, title: string | RegExp): Promise<Locator> {
  await person.page.goto('/');
  await button(person.page, 'Notifications').click();
  const item = person.page.getByRole('dialog', { name: 'Notifications' }).getByRole('button', { name: title }).first();
  await expect(item).toBeVisible();
  return item;
}

/** The window gets focus again, as when someone comes back to it: the app then reads again what others may have changed. */
export async function comeBack(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

/** Fails when the application logged an error in someone's browser that the test did not expect, and starts afresh. */
export function checkErrors(people: Iterable<Person>, expected: Map<Person, RegExp[]>): void {
  for (const person of people) {
    const allowed = expected.get(person) ?? [];
    const errors = person.errors.splice(0);
    expect(errors.filter((error) => !allowed.some((pattern) => pattern.test(error))), `errors in ${person.name}'s browser`).toEqual([]);
  }
  expected.clear();
}
