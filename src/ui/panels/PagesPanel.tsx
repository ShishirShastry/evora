import { useMemo, useState } from 'react';
import { useStore } from 'zustand';
import type { Peer } from '../../collab/protocol';
import { copyLinkToPage } from '../../state/fileLinks';
import { addPageDivider, isPageDivider, moveSelectionToPage, peopleByPage } from '../../state/pageTools';
import { Avatar } from '../collab/Avatar';
import { useOptionalCollab } from '../collab/CollabContext';
import type { CollabState } from '../collab/session';
import { createStore } from 'zustand/vanilla';
import { getPages, movePage, patchNodes, type NodeId } from '../../core';
import { copyPage, createPage, removePage } from '../../state/commands';
import { TextEdit } from '../components/Fields';
import { Icon } from '../components/Icon';
import { PopupMenu, type MenuItem } from '../components/Menu';
import { useEditor, useEditorContext } from '../editor/EditorContext';

/** Stands in for the collaboration store where there is none. */
const NO_COLLAB = createStore<Pick<CollabState, 'peers' | 'you'>>()(() => ({ peers: [], you: null }));

/** The list of pages in the file: switch, add, rename, duplicate, reorder (drag or menu), dividers, move layers here, and who is on each page. */
export function PagesPanel() {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const pages = useMemo(() => getPages(doc), [doc]);
  const [renaming, setRenaming] = useState<NodeId | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dragged, setDragged] = useState<NodeId | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const selection = useEditor((s) => s.selection);
  // Who is on which page, for a shared document (none for a file on this device).
  const collab = useOptionalCollab();
  const peers = useStore(collab?.store ?? NO_COLLAB, (s: Pick<CollabState, 'peers'>) => s.peers);
  const you = useStore(collab?.store ?? NO_COLLAB, (s: Pick<CollabState, 'you'>) => s.you);
  const byPage = useMemo(() => peopleByPage(peers.filter((peer: Peer) => peer.clientId !== you?.clientId)), [peers, you]);

  const openMenu = (id: NodeId, x: number, y: number): void => {
    const index = pages.findIndex((page) => page.id === id);
    const move = (to: number, label: string): void =>
      store.getState().apply(label, (d) => movePage(d, id, to));
    setMenu({
      x,
      y,
      items: [
        { label: 'Rename', onSelect: () => setRenaming(id) },
        { label: 'Duplicate', onSelect: () => copyPage(store, id) },
        { type: 'separator' },
        { label: 'Move up', disabled: index <= 0, onSelect: () => move(index - 1, 'Move page up') },
        { label: 'Move down', disabled: index >= pages.length - 1, onSelect: () => move(index + 1, 'Move page down') },
        { type: 'separator' },
        { label: 'Move selection to this page', disabled: id === pageId || selection.length === 0, onSelect: () => moveSelectionToPage(store, id) },
        { label: 'Copy link to page', onSelect: () => void copyLinkToPage(id) },
        { label: 'Add divider below', onSelect: () => addPageDivider(store, id) },
        { type: 'separator' },
        { label: 'Delete', danger: true, disabled: pages.length <= 1, onSelect: () => removePage(store, id) },
      ],
    });
  };

  return (
    <section aria-label="Pages" className="flex max-h-[38%] flex-none flex-col border-b border-line">
      {/* Figma's section head: a quiet sentence-case title, its one action at the far end. */}
      <header className="flex h-9 flex-none items-center justify-between pl-3 pr-1.5">
        <h2 className="ev-section-title">Pages</h2>
        <button type="button" className="ev-icon-button" aria-label="Add page" title="Add page" onClick={() => createPage(store)}>
          <Icon name="plus" />
        </button>
      </header>
      <ul role="listbox" aria-label="Pages" className="m-0 min-h-0 list-none overflow-y-auto p-0 pb-2 pt-px">
        {pages.map((page, index) => {
          const selected = page.id === pageId;
          const divider = isPageDivider(doc, page);
          const here = byPage.get(page.id) ?? [];
          const dragProps = {
            draggable: renaming !== page.id,
            onDragStart: (event: React.DragEvent) => {
              setDragged(page.id);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('application/x-evora-page', page.id);
            },
            onDragOver: (event: React.DragEvent) => {
              if (!dragged) return;
              event.preventDefault();
              const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
              setDropAt(event.clientY < rect.top + rect.height / 2 ? index : index + 1);
            },
            onDrop: (event: React.DragEvent) => {
              event.preventDefault();
              if (dragged && dropAt !== null) {
                const from = pages.findIndex((candidate) => candidate.id === dragged);
                // Dropped below itself, the gap it leaves moves the place up by one.
                const to = dropAt > from ? dropAt - 1 : dropAt;
                if (from !== to) store.getState().apply('Move page', (d) => movePage(d, dragged, to));
              }
              setDragged(null);
              setDropAt(null);
            },
            onDragEnd: () => {
              setDragged(null);
              setDropAt(null);
            },
          };
          const dropLine = dragged && dropAt !== null ? (dropAt === index ? 'shadow-[inset_0_2px_0_var(--ev-accent)]' : dropAt === index + 1 && index === pages.length - 1 ? 'shadow-[inset_0_-2px_0_var(--ev-accent)]' : '') : '';
          if (divider)
            return (
              <li
                key={page.id}
                role="separator"
                aria-label="Page divider"
                className={`mx-1.5 flex h-4 items-center px-1.5 ${dropLine}`}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openMenu(page.id, event.clientX, event.clientY);
                }}
                onDoubleClick={() => setRenaming(page.id)}
                {...dragProps}
              >
                {renaming === page.id ? (
                  <TextEdit label="Divider name" value={page.name} className="!px-1.5" onCancel={() => setRenaming(null)} onCommit={(name) => {
                    setRenaming(null);
                    store.getState().apply('Rename page', (d) => patchNodes(d, { [page.id]: { name } }));
                  }} />
                ) : (
                  <span aria-hidden="true" className="h-px flex-1 bg-line" />
                )}
              </li>
            );
          // Rows sit inset from the panel's edge with rounded corners; the current page is lit in the accent's tint.
          return (
            <li
              key={page.id}
              role="option"
              aria-selected={selected}
              tabIndex={0}
              className={`ev-row mx-1.5 flex h-7 cursor-default items-center gap-2 rounded-md pl-1.5 pr-2 outline-none ${
                selected ? 'bg-selected font-medium text-ink' : 'hover:bg-hover'
              } ${dropLine}`}
              {...dragProps}
              onClick={() => store.getState().setPage(page.id)}
              onDoubleClick={() => setRenaming(page.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                openMenu(page.id, event.clientX, event.clientY);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  store.getState().setPage(page.id);
                  event.preventDefault();
                } else if (event.key === 'F2') setRenaming(page.id);
              }}
            >
              <span className="flex w-3 flex-none items-center justify-center text-accent">{selected ? <Icon name="check" size={12} /> : null}</span>
              {renaming === page.id ? (
                <TextEdit
                  label="Page name"
                  value={page.name}
                  className="-ml-1.5 !px-1.5"
                  onCancel={() => setRenaming(null)}
                  onCommit={(name) => {
                    setRenaming(null);
                    store.getState().apply('Rename page', (d) => patchNodes(d, { [page.id]: { name } }));
                  }}
                />
              ) : (
                <span className="flex-1 truncate">{page.name}</span>
              )}
              {here.length > 0 && renaming !== page.id && (
                <span className="flex flex-none items-center" aria-label={`Here: ${here.map((peer) => peer.user.name).join(', ')}`} title={here.map((peer) => peer.user.name).join(', ')}>
                  {here.slice(0, 3).map((peer, at) => (
                    <span key={peer.clientId} className={at > 0 ? '-ml-1' : ''}>
                      <Avatar name={peer.user.name} color={peer.user.color} picture={peer.user.picture} size={16} />
                    </span>
                  ))}
                  {here.length > 3 && <span className="ml-0.5 text-[10px] text-dim">+{here.length - 3}</span>}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menu.items} label="Page menu" onClose={() => setMenu(null)} />}
    </section>
  );
}
