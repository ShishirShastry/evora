import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { getAncestorIds, getChildIds, getWorldBounds, isLayer, selectSibling, type NodeId } from '../../core';
import { worldToScreen } from '../../engine/viewport';
import { commandForKey, runCommand } from '../../state/commands';
import { revealSelection } from '../../state/reader';
import { useCollab, useCollabState } from '../collab/CollabContext';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { focusFor, mirrorItems } from './describe';
import { LiveRegion, useEditorSpeech } from './LiveRegion';
import { say } from './say';

/** How long after an edit the mirror follows it. A change of selection or page is followed at once. */
const FOLLOW_MS = 200;

const HELP =
  'Tab and Shift+Tab go to the next and previous layer. Enter goes into a layer or edits its text, Shift+Enter goes to what it is in. The arrow keys move the layer. Escape deselects, after which Tab leaves the canvas. F6 goes to the panels and tools.';

/** What F6 goes round, in order. */
const REGIONS = ['[data-canvas-mirror]', '[role="toolbar"][aria-label]', '[data-region="properties"]', '[data-region="layers"]'];

function firstControl(region: Element): HTMLElement | null {
  const inside = region.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]');
  return [...inside].find((element) => element.tabIndex >= 0 && !element.hasAttribute('disabled') && element.getClientRects().length > 0) ?? null;
}

/**
 * The canvas for a screen reader: a tree of the layers near the one the
 * keyboard is on (describe.ts), laid over the canvas and not drawn, but for
 * the focused layer's ring. The focus of the page and the selection go
 * together, as with a mouse. It is only in the page while screen reader
 * support is on (src/state/reader.ts).
 */
export function CanvasMirror({ canvas }: { canvas: RefObject<HTMLElement | null> }) {
  const context = useEditorContext();
  const { store } = context;
  const session = useCollab();
  const threads = useCollabState((s) => s.threads);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const tree = useRef<HTMLDivElement>(null);
  const last = useRef<{ id: NodeId; parents: readonly NodeId[] } | null>(null);
  /** The layer the keyboard was on is gone, deleted say: Tab goes on from what it was in rather than out of the canvas. */
  const lost = useRef(false);
  const [, follow] = useState(0);
  useEditorSpeech();

  // Edits are followed with a pause, so that dragging a layer costs nothing here.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = store.subscribe((state, previous) => {
      if (state.doc === previous.doc || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        follow((count) => count + 1);
      }, FOLLOW_MS);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [store]);

  const { doc } = store.getState();
  const comments = useMemo(() => {
    const counts = new Map<NodeId, number>();
    for (const thread of Object.values(threads)) if (thread.nodeId && !thread.resolved) counts.set(thread.nodeId, (counts.get(thread.nodeId) ?? 0) + 1);
    return counts;
  }, [threads]);
  const focusId = focusFor(doc, pageId, selection, last.current);
  const items = useMemo(() => mirrorItems(doc, pageId, focusId, selection, comments), [doc, pageId, focusId, selection, comments]);
  // Asked before React takes out the element that has the focus, which would lose it.
  const hadFocus = tree.current?.contains(document.activeElement) ?? false;

  const focusItem = useCallback(() => tree.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true }), []);

  useLayoutEffect(() => {
    if (selection.length > 0 || focusId === pageId) lost.current = false;
    else if (last.current && last.current.id !== focusId) lost.current = true;
    last.current = { id: focusId, parents: focusId === pageId ? [] : getAncestorIds(doc, focusId) };
    if (hadFocus && !tree.current?.querySelector('[tabindex="0"]')?.contains(document.activeElement)) focusItem();
  });

  // The focused layer's element lies over the layer, so that its ring, and a reader's own, are drawn there.
  useLayoutEffect(() => {
    const place = (): void => {
      const element = tree.current?.querySelector<HTMLElement>('[tabindex="0"]');
      if (!element) return;
      const state = store.getState();
      const size = state.canvasSize;
      let box = { left: 0, top: 0, right: size.width, bottom: size.height };
      if (isLayer(state.doc.nodes[focusId])) {
        const bounds = getWorldBounds(state.doc, focusId);
        const from = worldToScreen(state.viewport, bounds);
        const to = worldToScreen(state.viewport, { x: bounds.x + bounds.width, y: bounds.y + bounds.height });
        box = { left: from.x - 4, top: from.y - 4, right: to.x + 4, bottom: to.y + 4 };
      }
      // Kept to the canvas, as a layer can be thousands of times its size.
      const clamp = (value: number, most: number): number => Math.round(Math.min(most, Math.max(0, value)));
      const left = clamp(box.left, size.width - 8);
      const top = clamp(box.top, size.height - 8);
      Object.assign(element.style, { left: `${left}px`, top: `${top}px`, width: `${Math.max(8, clamp(box.right, size.width) - left)}px`, height: `${Math.max(8, clamp(box.bottom, size.height) - top)}px` });
    };
    place();
    return store.subscribe((state, previous) => {
      if (state.viewport !== previous.viewport || state.canvasSize !== previous.canvasSize || state.doc !== previous.doc) place();
    });
  }, [store, focusId, items]);

  // What gives the canvas the focus (a click, the end of text editing) gives it to the mirror.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    if (document.activeElement === element) focusItem();
    element.addEventListener('focus', focusItem);
    return () => element.removeEventListener('focus', focusItem);
  }, [canvas, focusItem]);

  // F6 goes from the canvas to the tools, the properties and the layers, and round again.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'F6' || event.ctrlKey || event.altKey || event.metaKey || document.querySelector('[aria-modal="true"], [role="menu"]')) return;
      event.preventDefault();
      const regions = REGIONS.map((selector) => document.querySelector(selector)).filter((region): region is Element => region !== null);
      const at = regions.findIndex((region) => region.contains(document.activeElement));
      const step = event.shiftKey ? -1 : 1;
      const from = at < 0 && step < 0 ? 0 : at;
      for (let turn = 1; turn <= regions.length; turn++) {
        const region = regions[(from + step * turn + regions.length * 2) % regions.length] as Element;
        const target = region === tree.current ? region.querySelector<HTMLElement>('[tabindex="0"]') : firstControl(region);
        if (!target) continue;
        target.focus();
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const choose = (id: NodeId | undefined): void => {
    if (id === undefined) return;
    store.getState().setSelection(isLayer(store.getState().doc.nodes[id]) ? [id] : []);
    revealSelection(store);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const state = store.getState();
    const done = (): void => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (state.vectorEdit || state.paintEdit) return;
    if (event.key === 'Escape') lost.current = false;
    if (event.key === 'Tab' && lost.current && state.selection.length === 0) {
      choose(focusId);
      return done();
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      // With the Comment tool, a comment on the layer.
      if (session.docId !== null && session.store.getState().commentMode) {
        const node = state.doc.nodes[focusId];
        const at = isLayer(node) ? getWorldBounds(state.doc, focusId) : null;
        session.setDraft(at ? { pageId, x: 0, y: 0, nodeId: focusId } : { pageId, x: Math.round(state.viewport.x + state.canvasSize.width / 2 / state.viewport.zoom), y: Math.round(state.viewport.y + state.canvasSize.height / 2 / state.viewport.zoom), nodeId: null });
        return done();
      }
      if (focusId !== pageId && !state.selection.includes(focusId)) {
        choose(focusId);
        return done();
      }
      // Into a container, to its top-most layer: one at a time, where the canvas's own Enter selects them all.
      const inside = getChildIds(state.doc, focusId).filter((id) => {
        const child = state.doc.nodes[id];
        return isLayer(child) && child.visible && !child.locked;
      });
      if (inside.length > 0) {
        choose(inside[inside.length - 1]);
        return done();
      }
      const command = commandForKey(event.nativeEvent);
      if (!command || !runCommand(command, { store, app: context.app })) say('Nothing inside', 'step');
      return done();
    }
    if (event.key === 'Enter' && state.selection.length > 0 && getAncestorIds(state.doc, focusId)[0] === pageId) {
      // From the top of the page to the page itself.
      last.current = { id: pageId, parents: [] };
      choose(undefined);
      state.setSelection([]);
      return done();
    }
    if (event.key === 'Tab' && state.selection.length > 1) {
      // Several selected: on from the one with the focus.
      choose(selectSibling(state.doc, [focusId], event.shiftKey ? -1 : 1)[0]);
      return done();
    }
    if (state.selection.length === 0 && (event.key === 'ArrowDown' || event.key === 'ArrowRight' || event.key === 'ArrowUp')) {
      // Nothing selected, so nothing to move: the arrow keys pick up where the focus is.
      if (focusId === pageId) choose([...getChildIds(state.doc, pageId)].reverse().find((id) => { const node = state.doc.nodes[id]; return isLayer(node) && node.visible && !node.locked; }));
      else choose(selectSibling(state.doc, [focusId], event.key === 'ArrowUp' ? -1 : 1)[0]);
      return done();
    }
  };

  return (
    <>
      <div ref={tree} role="tree" aria-label="Canvas" aria-description={HELP} aria-multiselectable="true" data-canvas-mirror className="pointer-events-none absolute inset-0 z-[4] overflow-hidden" onKeyDown={onKeyDown}>
        {items.map((item) => (
          <div
            key={item.id}
            role="treeitem"
            aria-label={item.label}
            aria-level={item.level}
            aria-posinset={item.position}
            aria-setsize={item.count}
            aria-selected={item.selected}
            aria-expanded={item.expanded}
            tabIndex={item.id === focusId ? 0 : -1}
            data-mirror-id={item.id}
            className={item.id === focusId ? 'ev-mirror-focus' : 'sr-only'}
            // A screen reader's own "press" on an item it has moved to.
            onClick={() => choose(item.id)}
          />
        ))}
      </div>
      <LiveRegion />
    </>
  );
}
