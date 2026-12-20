// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { menuSpec } from '../electron/menuSpec';
import { createDocument } from './core';
import { createEditorStore } from './state/editorStore';
import {
  closeTab,
  cycleTab,
  HOME_HASH,
  moveTab,
  openInNewTab,
  openTab,
  parseSavedTabs,
  serializeTabs,
  tabByNumber,
  tabHash,
  tabs,
  tabsStore,
  type TabsState,
} from './state/tabs';
import { forgetClosedEditors, keepEditor, keptEditor, keptEditorCount, deletedOutside, renamedOutside } from './ui/tabs/editorCache';
import { closeTabNow, TabBar, tabCommandForKey, runTabCommand } from './ui/tabs/TabBar';
import type { DocumentStorage } from './persistence/storage';

/**
 * Files in tabs: the model (open, close, reorder, cycle, Ctrl+1…9, what is
 * kept), the keys, the editors kept for background tabs, the desktop app's
 * menus, and the tab bar rendered (choosing, closing, middle click,
 * dragging to reorder, the unsaved dot).
 */

const empty: TabsState = { tabs: [], active: null, homeHash: HOME_HASH };
const three = (): TabsState => {
  let state = openTab(empty, { kind: 'file', id: 'a', title: 'A' });
  state = openTab(state, { kind: 'file', id: 'b', title: 'B' });
  state = openTab(state, { kind: 'doc', id: 'c', title: 'C' });
  return state;
};

const storage = {} as DocumentStorage;

beforeEach(() => {
  tabsStore.setState({ tabs: [], active: null, homeHash: HOME_HASH });
  forgetClosedEditors();
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = '#/';
});
afterEach(cleanup);

describe('the tabs', () => {
  it('opens a tab once per file, after the active one, and activates it unless in the background', () => {
    const state = three();
    expect(state.tabs.map((tab) => tab.key)).toEqual(['file:a', 'file:b', 'doc:c']);
    expect(state.active).toBe('doc:c');
    const again = openTab(state, { kind: 'file', id: 'a' });
    expect(again.tabs).toHaveLength(3);
    expect(again.active).toBe('file:a');
    // From tab A, a new tab goes right after it.
    const after = openTab(again, { kind: 'file', id: 'd', title: 'D' });
    expect(after.tabs.map((tab) => tab.key)).toEqual(['file:a', 'file:d', 'file:b', 'doc:c']);
    const background = openTab(again, { kind: 'file', id: 'e' }, true);
    expect(background.active).toBe('file:a');
    expect(background.tabs.find((tab) => tab.id === 'e')?.title).toBe('Untitled');
  });

  it('closes a tab: the right neighbour takes over, else the left one, else home', () => {
    let state: TabsState = { ...three(), active: 'file:b' };
    state = closeTab(state, 'file:b');
    expect(state.active).toBe('doc:c');
    state = closeTab(state, 'doc:c');
    expect(state.active).toBe('file:a');
    state = closeTab(state, 'file:a');
    expect(state.active).toBeNull();
    expect(state.tabs).toEqual([]);
    // Closing a background tab keeps the active one.
    const kept = closeTab(three(), 'file:a');
    expect(kept.active).toBe('doc:c');
  });

  it('moves tabs, cycles through them with home, and finds them by number', () => {
    const state = three();
    expect(moveTab(state, 2, 0).tabs.map((tab) => tab.id)).toEqual(['c', 'a', 'b']);
    expect(moveTab(state, 0, 9).tabs.map((tab) => tab.id)).toEqual(['b', 'c', 'a']);
    expect(cycleTab(state, 1)).toBeNull(); // from the last tab round to home
    expect(cycleTab({ ...state, active: null }, 1)).toBe('file:a');
    expect(cycleTab({ ...state, active: null }, -1)).toBe('doc:c');
    expect(tabByNumber(state, 1)).toBeNull();
    expect(tabByNumber(state, 2)).toBe('file:a');
    expect(tabByNumber(state, 4)).toBe('doc:c');
    expect(tabByNumber(state, 5)).toBeUndefined();
    expect(tabByNumber(state, 9)).toBe('doc:c');
    expect(tabHash(state.tabs[2]!)).toBe('#/doc/c');
  });

  it('keeps the tabs as text and reads back only well-formed ones', () => {
    const state = three();
    const read = parseSavedTabs(serializeTabs(state));
    expect(read?.tabs.map((tab) => `${tab.kind}:${tab.id}:${tab.title}`)).toEqual(['file:a:A', 'file:b:B', 'doc:c:C']);
    expect(read?.active).toBe('doc:c');
    expect(parseSavedTabs('nonsense')).toBeNull();
    const odd = parseSavedTabs(JSON.stringify({ tabs: [{ kind: 'file', id: '../x' }, { kind: 'other', id: 'y' }, { kind: 'file', id: 'z' }, { kind: 'file', id: 'z' }], active: 'file:gone' }));
    expect(odd?.tabs.map((tab) => tab.id)).toEqual(['z']);
    expect(odd?.active).toBeNull();
  });

  it('writes the open tabs where a reload and the next start find them', () => {
    tabs.open({ kind: 'file', id: 'f1', title: 'One' });
    openInNewTab({ kind: 'doc', id: 'd1', title: 'Shared' });
    expect(tabsStore.getState().active).toBe('file:f1');
    const saved = parseSavedTabs(localStorage.getItem('evora.tabs'));
    expect(saved?.tabs.map((tab) => tab.id)).toEqual(['f1', 'd1']);
    expect(parseSavedTabs(sessionStorage.getItem('evora.tabs.window'))?.active).toBe('file:f1');
  });
});

describe('the tab keys', () => {
  const key = (code: string, extra: Partial<KeyboardEvent> = {}) => tabCommandForKey({ code, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...extra });
  it('maps Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+Shift+Tab and Ctrl+1…9', () => {
    expect(key('KeyT')).toBe('tabs.new');
    expect(key('KeyW')).toBe('tabs.close');
    expect(key('Tab')).toBe('tabs.next');
    expect(key('Tab', { shiftKey: true })).toBe('tabs.previous');
    expect(key('PageDown')).toBe('tabs.next');
    expect(key('Digit3')).toBe('tabs.go.3');
    expect(key('KeyT', { ctrlKey: false, metaKey: true })).toBe('tabs.new');
    expect(key('KeyT', { altKey: true })).toBeNull();
    expect(key('KeyT', { ctrlKey: false })).toBeNull();
    expect(key('Digit0')).toBeNull();
  });

  it('runs them on the tabs', () => {
    tabs.open({ kind: 'file', id: 'a', title: 'A' });
    tabs.open({ kind: 'file', id: 'b', title: 'B' });
    runTabCommand('tabs.go.2', storage);
    expect(window.location.hash).toBe('#/file/a');
    runTabCommand('tabs.go.1', storage);
    expect(window.location.hash).toBe('#/');
    tabsStore.setState({ active: 'file:a' });
    runTabCommand('tabs.next', storage);
    expect(window.location.hash).toBe('#/file/b');
    // The app makes the tab the address names active (src/ui/App.tsx).
    tabsStore.setState({ active: 'file:b' });
    runTabCommand('tabs.close', storage);
    expect(tabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['a']);
    expect(window.location.hash).toBe('#/file/a');
  });
});

describe('editors of background tabs', () => {
  it('are kept while their tab is open, and let go when it closes, is renamed or deleted elsewhere', () => {
    const store = createEditorStore(createDocument('Kept'));
    keepEditor('file:nope', { store, meta: { createdAt: '', updatedAt: '' }, seq: 0 });
    expect(keptEditor('file:nope')).toBeUndefined();
    tabs.open({ kind: 'file', id: 'k1' });
    tabs.open({ kind: 'file', id: 'k2' });
    keepEditor('file:k1', { store, meta: { createdAt: '', updatedAt: '' }, seq: 0 });
    keepEditor('file:k2', { store, meta: { createdAt: '', updatedAt: '' }, seq: 0 });
    expect(keptEditor('file:k1')?.store).toBe(store);
    expect(keptEditorCount()).toBe(2);
    closeTabNow('file:k1');
    expect(keptEditor('file:k1')).toBeUndefined();
    renamedOutside('file:k2', 'Renamed');
    expect(tabs.find('file:k2')?.title).toBe('Renamed');
    expect(keptEditor('file:k2')).toBeUndefined();
    deletedOutside('file:k2');
    expect(tabs.isOpen('file:k2')).toBe(false);
  });
});

describe('the desktop app’s tab menus', () => {
  for (const platform of ['win32', 'darwin']) {
    it(`has New tab, Close tab, Next and Previous tab and the list of tabs (${platform})`, () => {
      const menus = menuSpec(platform);
      const file = menus.find((menu) => menu.label === 'File');
      const windowMenu = menus.find((menu) => menu.label === 'Window');
      const ids = (items: typeof windowMenu) => (items?.items ?? []).map((item) => ('id' in item ? item.id : item.kind));
      expect(ids(file)).toContain('desktop.newTab');
      expect(file?.items.find((item) => 'id' in item && item.id === 'desktop.closeTab')).toMatchObject({ accelerator: 'CmdOrCtrl+W' });
      expect(file?.items.find((item) => 'id' in item && item.id === 'closeWindow')).toMatchObject({ accelerator: platform === 'darwin' ? 'Cmd+Shift+W' : 'Ctrl+Shift+W' });
      expect(ids(windowMenu)).toEqual(expect.arrayContaining(['desktop.nextTab', 'desktop.previousTab', 'tabs']));
      expect(windowMenu?.items.find((item) => 'id' in item && item.id === 'desktop.nextTab')).toMatchObject({ accelerator: 'Ctrl+Tab' });
    });
  }
});

describe('the tab bar', () => {
  it('shows home and the open files; chooses, closes and middle-click closes tabs', () => {
    tabs.open({ kind: 'file', id: 'a', title: 'Alpha' });
    tabs.open({ kind: 'file', id: 'b', title: 'Beta' });
    tabs.open({ kind: 'file', id: 'c', title: 'Gamma' });
    render(<TabBar storage={storage} />);
    const list = screen.getAllByRole('tab');
    expect(list.map((tab) => tab.getAttribute('aria-label') ?? tab.textContent)).toEqual(['Home', 'Alpha', 'Beta', 'Gamma']);
    expect(list[3]?.getAttribute('aria-selected')).toBe('true');
    // A click (a press and release without moving) chooses a tab.
    fireEvent.pointerDown(list[1]!, { button: 0, clientX: 10, pointerId: 1 });
    fireEvent.pointerUp(list[1]!, { button: 0, clientX: 10, pointerId: 1 });
    expect(window.location.hash).toBe('#/file/a');
    fireEvent.click(screen.getByRole('button', { name: 'Close Beta' }));
    expect(tabs.isOpen('file:b')).toBe(false);
    fireEvent(screen.getByRole('tab', { name: /Gamma/ }), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(tabs.isOpen('file:c')).toBe(false);
    fireEvent.click(screen.getByRole('tab', { name: 'Home' }));
    expect(window.location.hash).toBe('#/');
  });

  it('shows a dot on a tab with unsaved changes', () => {
    tabs.open({ kind: 'file', id: 'a', title: 'Alpha' });
    render(<TabBar storage={storage} />);
    expect(document.querySelector('[data-unsaved]')).toBeNull();
    act(() => tabs.update('file:a', { unsaved: true }));
    expect(screen.getByLabelText('Unsaved changes')).toBeTruthy();
    act(() => tabs.update('file:a', { unsaved: false, diskDirty: true }));
    expect(screen.getByLabelText('Unsaved changes')).toBeTruthy();
  });

  it('reorders tabs by dragging', () => {
    tabs.open({ kind: 'file', id: 'a', title: 'Alpha' });
    tabs.open({ kind: 'file', id: 'b', title: 'Beta' });
    tabs.open({ kind: 'file', id: 'c', title: 'Gamma' });
    render(<TabBar storage={storage} />);
    // jsdom has no layout: each tab is given a box 100 px wide, side by side.
    for (const element of document.querySelectorAll<HTMLElement>('[data-tab-key]')) {
      const index = Number(element.dataset.tabIndex);
      element.getBoundingClientRect = () => ({ left: index * 100, width: 100, right: index * 100 + 100, top: 0, bottom: 30, height: 30, x: index * 100, y: 0, toJSON: () => ({}) });
    }
    const alpha = screen.getByRole('tab', { name: /Alpha/ });
    fireEvent.pointerDown(alpha, { button: 0, clientX: 50, pointerId: 2 });
    fireEvent.pointerMove(alpha, { clientX: 260, pointerId: 2 });
    fireEvent.pointerUp(alpha, { button: 0, clientX: 260, pointerId: 2 });
    expect(tabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['b', 'c', 'a']);
    // A drag does not choose the tab.
    expect(tabsStore.getState().active).toBe('file:c');
  });
});
