import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import { basename } from 'node:path';
import { clearRecent, recentFiles } from './files.js';
import { menuSpec, type SpecItem, type SpecialItem } from './menuSpec.js';
import { say } from './words.js';

/**
 * The native menus (File, Edit, View, Window, Help, and the app menu on
 * macOS), made from electron/menuSpec.ts. A command item sends its ID to the
 * focused window, which runs it. On Windows and Linux the app's own shortcuts
 * are only shown in the menus, not taken by them, so the editor keeps
 * handling its keys (text fields keep theirs); on macOS, where a menu always
 * takes its shortcuts, only those with ⌘ are given.
 */

export interface MenuActions {
  command(window: BrowserWindow | null, id: string): void;
  special(window: BrowserWindow | null, id: SpecialItem['id']): void;
  openRecent(path: string): void;
  /** The focused window's tabs, home first. */
  tabs(): { title: string; active: boolean }[];
}

export function buildMenu(actions: MenuActions): void {
  const focused = (): BrowserWindow | null => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;

  const recentMenu = (): MenuItemConstructorOptions[] => {
    const list = recentFiles();
    const items: MenuItemConstructorOptions[] = list.map((path) => ({ label: basename(path), sublabel: path, click: () => actions.openRecent(path) }));
    if (items.length === 0) items.push({ label: say('No recent files'), enabled: false });
    items.push({ type: 'separator' }, { label: say('Clear the list'), enabled: list.length > 0, click: () => clearRecent() });
    return items;
  };

  // The window's tabs: Ctrl+1 … Ctrl+8 go to the first eight, Ctrl+9 to the last (the window handles the keys).
  const tabItems = (): MenuItemConstructorOptions[] => {
    const list = actions.tabs();
    return list.map((tab, index) => ({
      label: index === 0 ? say('Home') : tab.title,
      type: 'checkbox',
      checked: tab.active,
      accelerator: index < 8 ? `CmdOrCtrl+${index + 1}` : index === list.length - 1 ? 'CmdOrCtrl+9' : undefined,
      registerAccelerator: false,
      click: () => actions.command(focused(), `desktop.tab.${index}`),
    }));
  };

  const items = (spec: SpecItem): MenuItemConstructorOptions[] => (spec.kind === 'special' && spec.id === 'tabs' ? tabItems() : [item(spec)]);

  const item = (spec: SpecItem): MenuItemConstructorOptions => {
    const label = 'label' in spec && spec.label ? say(spec.label) : undefined;
    switch (spec.kind) {
      case 'separator':
        return { type: 'separator' };
      case 'role':
        return { role: spec.role, label };
      case 'command':
        return {
          label,
          accelerator: spec.accelerator,
          // Shown, but left to the window on Windows and Linux (macOS always takes a menu's shortcut).
          registerAccelerator: false,
          click: () => actions.command(focused(), spec.id),
        };
      case 'special':
        if (spec.id === 'recent') return { label, submenu: recentMenu() };
        return { label, accelerator: spec.accelerator, click: () => actions.special(focused(), spec.id) };
    }
  };

  const template: MenuItemConstructorOptions[] = menuSpec(process.platform).map((menu) => ({
    label: say(menu.label),
    role: menu.role,
    submenu: menu.items.flatMap(items),
  }));
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

export const PROJECT_URL = 'https://github.com/ShishirShastry/evora';

export function openProjectPage(path = ''): void {
  void shell.openExternal(`${PROJECT_URL}${path}`);
}

export function appVersion(): string {
  return app.getVersion();
}
