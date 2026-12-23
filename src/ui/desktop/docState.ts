import type { DocState, EvoraDesktop } from '../../persistence/desktopContract';
import { copiesUnderWay } from '../../state/saveCopy';
import { tabKey, tabsStore, tabs } from '../../state/tabs';

/**
 * What the window tells the desktop app about itself (its title, the unsaved
 * mark, the file on disk, the Window menu's tabs): the active tab's editor
 * reports its file (src/ui/desktop/useDesktopEditor.ts), and the tabs are
 * added here, so the native title and menus follow the active tab.
 */

let last: DocState = { editor: false, fileId: null, title: null, path: null, dirty: false, shared: false };

/** The tabs as the Window menu lists them: home first. */
export function menuTabs(): NonNullable<DocState['tabs']> {
  const state = tabsStore.getState();
  return [{ title: 'Home', active: state.active === null }, ...state.tabs.map((tab) => ({ title: tab.title, active: tab.key === state.active }))];
}

/** Sends the window's state; without `state`, the last one again with the tabs as they are now. */
export function sendDocState(bridge: EvoraDesktop, state?: DocState): void {
  if (state) {
    last = state;
    // The tab's mark for a disk file with unsaved changes, kept while the tab is in the background.
    if (state.editor && state.fileId) tabs.update(tabKey(state.shared ? 'doc' : 'file', state.fileId), { diskDirty: state.dirty && state.path !== null, path: state.path });
  }
  bridge.setDocState({ ...last, ...(copiesUnderWay() ? { copying: true } : {}), tabs: menuTabs() });
}
