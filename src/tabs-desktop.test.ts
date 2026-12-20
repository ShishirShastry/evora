import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocState, EvoraDesktop } from './persistence/desktopContract';

/**
 * The desktop app and tabs: the window's state sent to the main process
 * carries the tabs (home first, the active one marked) and marks a tab whose
 * disk file is behind; the native Window menu lists the tabs with Ctrl+1…9
 * and a tick on the active one, and choosing one sends `desktop.tab.<n>`.
 */

const built: { template: unknown[] } = { template: [] };

vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0' },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
  shell: { openExternal: () => undefined },
  dialog: {},
  Menu: {
    buildFromTemplate: (template: unknown[]) => {
      built.template = template;
      return template;
    },
    setApplicationMenu: () => undefined,
  },
}));
vi.mock('../electron/files.js', () => ({ recentFiles: () => [], clearRecent: () => undefined }));

const { buildMenu } = await import('../electron/menu');
const { sendDocState, menuTabs } = await import('./ui/desktop/docState');
const { tabs, tabsStore, HOME_HASH } = await import('./state/tabs');

beforeEach(() => {
  tabsStore.setState({ tabs: [], active: null, homeHash: HOME_HASH });
});

describe('the window’s state', () => {
  it('carries the tabs and marks a tab whose disk file is behind', () => {
    tabs.open({ kind: 'file', id: 'a', title: 'Alpha' });
    tabs.open({ kind: 'file', id: 'b', title: 'Beta' });
    const sent: DocState[] = [];
    const bridge = { setDocState: (state: DocState) => sent.push(state) } as unknown as EvoraDesktop;
    sendDocState(bridge, { editor: true, fileId: 'b', title: 'Beta', path: '/tmp/beta.evora', dirty: true, shared: false });
    expect(sent[0]?.tabs).toEqual([
      { title: 'Home', active: false },
      { title: 'Alpha', active: false },
      { title: 'Beta', active: true },
    ]);
    expect(tabs.find('file:b')).toMatchObject({ diskDirty: true, path: '/tmp/beta.evora' });
    // Without a state: the last one again, with the tabs as they are now.
    tabsStore.setState({ active: null });
    sendDocState(bridge);
    expect(sent[1]).toMatchObject({ fileId: 'b', title: 'Beta' });
    expect(sent[1]?.tabs?.[0]).toEqual({ title: 'Home', active: true });
    expect(menuTabs()).toHaveLength(3);
  });
});

describe('the Window menu', () => {
  it('lists the tabs, ticks the active one and chooses them by number', () => {
    const commands: string[] = [];
    const list = [{ title: 'Home', active: false }, ...Array.from({ length: 10 }, (_, index) => ({ title: `File ${index + 1}`, active: index === 2 }))];
    buildMenu({ command: (_window, id) => commands.push(id), special: () => undefined, openRecent: () => undefined, tabs: () => list });
    type Item = { label?: string; type?: string; checked?: boolean; accelerator?: string; click?: () => void; submenu?: Item[] };
    const windowMenu = (built.template as Item[]).find((menu) => menu.label === 'Window');
    const tabItems = (windowMenu?.submenu ?? []).filter((item) => item.type === 'checkbox');
    expect(tabItems.map((item) => item.label)).toEqual(['Home', ...list.slice(1).map((tab) => tab.title)]);
    expect(tabItems.filter((item) => item.checked).map((item) => item.label)).toEqual(['File 3']);
    expect(tabItems[0]?.accelerator).toBe('CmdOrCtrl+1');
    expect(tabItems[7]?.accelerator).toBe('CmdOrCtrl+8');
    expect(tabItems[8]?.accelerator).toBeUndefined();
    expect(tabItems[10]?.accelerator).toBe('CmdOrCtrl+9');
    tabItems[3]?.click?.();
    expect(commands).toEqual(['desktop.tab.3']);
    const labels = (windowMenu?.submenu ?? []).map((item) => item.label);
    expect(labels).toEqual(expect.arrayContaining(['Next tab', 'Previous tab']));
  });
});
