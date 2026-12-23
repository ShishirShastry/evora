import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useStore } from 'zustand';
import { createFile } from '../../persistence/files';
import { desktopBridge } from '../../persistence/desktop';
import type { DocumentStorage } from '../../persistence/storage';
import { cycleTab, tabByNumber, tabs, tabsStore, type Tab } from '../../state/tabs';
import { Dialog } from '../components/Dialog';
import { Icon, Logo } from '../components/Icon';
import { currentDesktopEditor } from '../desktop/useDesktopEditor';
import { setLeaveLargeFile } from '../../state/room';
import { forgetClosedEditors, forgetEditor, leaveLargeFile } from './editorCache';

/**
 * The tab bar above the editor (as in Figma): the home tab first, then a tab
 * for every open file, with its name, a dot while it has unsaved changes and
 * a close button (a middle click closes it too). Tabs are dragged to change
 * their order; when they do not fit, the row scrolls (also with the wheel).
 * Ctrl+T makes a new file, Ctrl+W closes the tab, Ctrl+Tab and Ctrl+Shift+Tab
 * go to the next and previous tab, Ctrl+1 … Ctrl+8 to a tab by its place
 * (Ctrl+1 is home) and Ctrl+9 to the last. A browser keeps some of these keys
 * for its own tabs; the desktop app has them all, also in its menus.
 */

function go(hash: string): void {
  if (window.location.hash !== hash) window.location.hash = hash;
}

/** Goes to a tab (null: home). */
export function activateTab(key: string | null): void {
  go(tabs.hashOf(key));
}

/** Closes a tab without asking; goes to the tab that takes its place when it was the active one. */
export function closeTabNow(key: string): void {
  const before = tabsStore.getState().active;
  const after = tabs.close(key);
  forgetEditor(key);
  forgetClosedEditors();
  if (before === key) activateTab(after.active);
}

/** Ctrl+T: a new file, in a tab of its own. */
export async function newFileTab(storage: DocumentStorage): Promise<void> {
  const file = await createFile(storage);
  tabs.open({ kind: 'file', id: file.id, title: file.name });
  go(`#/file/${file.id}`);
}

/** Asks before a tab whose disk file has unsaved changes is closed (desktop app); set by the tab bar host. */
let askToClose: ((tab: Tab) => void) | null = null;

/** Closes a tab; the active one, in the desktop app, asks first when its disk file has unsaved changes. */
export function requestCloseTab(key: string): void {
  const tab = tabs.find(key);
  if (!tab) return;
  if (tab.diskDirty && tab.path && tabsStore.getState().active === key && currentDesktopEditor() && askToClose) {
    askToClose(tab);
    return;
  }
  closeTabNow(key);
}

/** Runs a tab command (the keys above, and the desktop app's menus). False when it is not one. */
export function runTabCommand(id: string, storage: DocumentStorage): boolean {
  const state = tabsStore.getState();
  if (id === 'tabs.new') {
    void newFileTab(storage);
    return true;
  }
  if (id === 'tabs.close') {
    if (state.active !== null) requestCloseTab(state.active);
    else if (desktopBridge()) window.close();
    return true;
  }
  if (id === 'tabs.next' || id === 'tabs.previous') {
    activateTab(cycleTab(state, id === 'tabs.next' ? 1 : -1));
    return true;
  }
  const number = /^tabs\.go\.(\d)$/.exec(id);
  if (number) {
    const key = tabByNumber(state, Number(number[1]));
    if (key !== undefined) activateTab(key);
    return true;
  }
  return false;
}

/** The tab command for a key press, or null. */
export function tabCommandForKey(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'code'>): string | null {
  const ctrl = event.ctrlKey || event.metaKey;
  if (!ctrl || event.altKey) return null;
  if (event.code === 'Tab') return event.shiftKey ? 'tabs.previous' : 'tabs.next';
  if (event.ctrlKey && event.code === 'PageDown' && !event.shiftKey) return 'tabs.next';
  if (event.ctrlKey && event.code === 'PageUp' && !event.shiftKey) return 'tabs.previous';
  if (event.shiftKey) return null;
  if (event.code === 'KeyT') return 'tabs.new';
  if (event.code === 'KeyW') return 'tabs.close';
  const digit = /^Digit([1-9])$/.exec(event.code);
  return digit ? `tabs.go.${digit[1]}` : null;
}

/** The keys, the question before closing, and the bar itself when there are tabs to show. */
export function TabsHost({ storage, showBar }: { storage: DocumentStorage; showBar: boolean }) {
  const [asking, setAsking] = useState<Tab | null>(null);

  useEffect(() => {
    askToClose = setAsking;
    setLeaveLargeFile(() => leaveLargeFile(() => activateTab(null)));
    const onKeyDown = (event: KeyboardEvent): void => {
      const id = tabCommandForKey(event);
      if (id === null) return;
      // Not while a dialog or the prototype player has the window.
      if (document.querySelector('[role="dialog"]') || !document.querySelector('[data-tabs-host]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat || id === 'tabs.next' || id === 'tabs.previous') runTabCommand(id, storage);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (askToClose === setAsking) askToClose = null;
      setLeaveLargeFile(null);
    };
  }, [storage]);

  const finish = (action: 'save' | 'discard'): void => {
    const tab = asking;
    setAsking(null);
    const editor = currentDesktopEditor();
    if (!tab || !editor) return;
    void editor.prepareClose(action).then((ok) => {
      if (ok) closeTabNow(tab.key);
    });
  };

  return (
    <>
      {showBar && <TabBar storage={storage} />}
      {asking && (
        <Dialog
          title="Unsaved changes"
          onClose={() => setAsking(null)}
          width={440}
          footer={
            <>
              <button type="button" className="ev-button" onClick={() => setAsking(null)}>
                Cancel
              </button>
              <button type="button" className="ev-button" onClick={() => finish('discard')}>
                Don’t save
              </button>
              <button type="button" data-autofocus className="ev-button ev-button-primary" onClick={() => finish('save')}>
                Save
              </button>
            </>
          }
        >
          <p className="m-0 leading-relaxed text-ink">Save the changes to “{asking.title}” before closing its tab?</p>
          <p className="m-0 mt-2 leading-relaxed text-dim">If you do not save, the changes stay in Evora’s own files on this computer, but the file on disk keeps its last saved version.</p>
        </Dialog>
      )}
    </>
  );
}

const DRAG_START = 4;

export function TabBar({ storage }: { storage: DocumentStorage }) {
  const open = useStore(tabsStore, (state) => state.tabs);
  const active = useStore(tabsStore, (state) => state.active);
  const row = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ key: string; startX: number; moved: boolean; pointerId: number } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  // The active tab is scrolled into view.
  useEffect(() => {
    const element = row.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    element?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active, open.length]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>, key: string): void => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    drag.current = { key, startX: event.clientX, moved: false, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.moved && Math.abs(event.clientX - current.startX) < DRAG_START) return;
    if (!current.moved) {
      current.moved = true;
      setDragging(current.key);
    }
    // The dragged tab takes the place of the tab under the pointer once it is past that tab's middle.
    const elements = [...(row.current?.querySelectorAll<HTMLElement>('[data-tab-key]') ?? [])];
    const from = elements.findIndex((element) => element.dataset.tabKey === current.key);
    let to = from;
    elements.forEach((element, index) => {
      const box = element.getBoundingClientRect();
      const middle = box.left + box.width / 2;
      if (index < from && event.clientX < middle) to = Math.min(to, index);
      if (index > from && event.clientX > middle) to = Math.max(to, index);
    });
    if (from >= 0 && to !== from) tabs.move(from, to);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>, key: string): void => {
    const current = drag.current;
    drag.current = null;
    setDragging(null);
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.moved) activateTab(key);
  };

  return (
    <div data-tabs-bar className="flex h-9 flex-none items-end gap-1 border-b border-line bg-bg px-1.5 pt-1.5">
      <div role="tablist" aria-label="Open files" className="flex min-w-0 flex-1 items-end gap-1">
        <button
          type="button"
          role="tab"
          aria-selected={active === null}
          aria-label="Home"
          title="Home (Ctrl+1)"
          // White in the dark theme and dark in the light one: a way home, not a part of the header below it.
          className="flex h-[30px] w-11 flex-none items-center justify-center rounded-t-md border-0 bg-ink transition-opacity hover:opacity-85"
          onClick={() => activateTab(null)}
        >
          <Logo size={16} />
        </button>
        <div
          ref={row}
          className="ev-tabs-row flex min-w-0 flex-1 items-end gap-1 overflow-x-auto overflow-y-hidden"
          style={{ scrollbarWidth: 'none' }}
          onWheel={(event) => {
            if (row.current && Math.abs(event.deltaY) > Math.abs(event.deltaX)) row.current.scrollLeft += event.deltaY;
          }}
        >
          {open.map((tab, index) => {
            const selected = tab.key === active;
            const unsaved = tab.unsaved || tab.diskDirty;
            return (
              <div
                key={tab.key}
                role="tab"
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                data-tab-key={tab.key}
                data-tab-index={index}
                title={tab.path ?? tab.title}
                className={`group relative flex h-[30px] min-w-[96px] max-w-[200px] flex-[0_1_200px] cursor-default select-none items-center gap-1.5 rounded-t-md pl-3 pr-1 ${
                  selected ? 'bg-panel text-ink' : 'text-dim hover:bg-hover'
                } ${dragging === tab.key ? 'opacity-80' : ''}`}
                onPointerDown={(event) => onPointerDown(event, tab.key)}
                onPointerMove={onPointerMove}
                onPointerUp={(event) => onPointerUp(event, tab.key)}
                onPointerCancel={() => {
                  drag.current = null;
                  setDragging(null);
                }}
                onMouseDown={(event) => {
                  // A middle click must not start the browser's scrolling.
                  if (event.button === 1) event.preventDefault();
                }}
                onAuxClick={(event) => {
                  if (event.button !== 1) return;
                  event.preventDefault();
                  requestCloseTab(tab.key);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    activateTab(tab.key);
                  } else if (event.key === 'Delete') requestCloseTab(tab.key);
                }}
              >
                {unsaved && <span aria-label="Unsaved changes" data-unsaved className="h-1.5 w-1.5 flex-none rounded-full bg-current" />}
                <span className="min-w-0 flex-1 truncate">{tab.title}</span>
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  title="Close tab (Ctrl+W)"
                  className={`flex h-5 w-5 flex-none items-center justify-center rounded border-0 bg-transparent p-0 text-dim hover:bg-hover hover:text-ink ${selected ? '' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    requestCloseTab(tab.key);
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
            );
          })}
        </div>
        <button type="button" aria-label="New file" title="New file (Ctrl+T)" className="mb-0.5 flex h-[26px] w-[26px] flex-none items-center justify-center rounded-md border-0 bg-transparent text-dim hover:bg-hover hover:text-ink" onClick={() => void newFileTab(storage)}>
          <Icon name="plus" size={14} />
        </button>
      </div>
    </div>
  );
}
