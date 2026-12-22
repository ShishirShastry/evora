import { useEffect, type RefObject } from 'react';
import { getPageIdOf, getWorldCorners, hitTestDeepest, isLayer, selectionTargetAt } from '../../core';
import { screenToWorld, worldToScreen } from '../../engine/viewport';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { useBoard, useBoardState, useOptionalBoard } from './BoardContext';

/**
 * Votes over the canvas: this person's own on the layers they are for while a
 * voting is open, and the totals of the result being read. With "Click to
 * vote" on, a click on a layer votes for it, and with Alt takes a vote back.
 */
export function VotesLayer({ host }: { host: RefObject<HTMLDivElement | null> }) {
  return useOptionalBoard() ? <Votes host={host} /> : null;
}

function Votes({ host }: { host: RefObject<HTMLDivElement | null> }) {
  const board = useBoard();
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const viewport = useEditor((s) => s.viewport);
  const voting = useBoardState((s) => s.voting);
  const clicking = useBoardState((s) => s.clicking);
  const result = useBoardState((s) => (s.totals && !s.voting ? (s.results.find((entry) => entry.id === s.resultId) ?? s.earlier.find((entry) => entry.id === s.resultId)) : undefined));

  useEffect(() => {
    const element = host.current;
    if (!element || !clicking) return;
    let space = false;
    let took: number | null = null;
    const onDown = (event: PointerEvent): void => {
      // The canvas can still be moved: with the middle button, or Space held.
      if (!(event.target instanceof HTMLCanvasElement) || event.button !== 0 || space) return;
      event.stopPropagation();
      event.preventDefault();
      took = event.pointerId;
      const rect = element.getBoundingClientRect();
      const state = store.getState();
      const point = screenToWorld(state.viewport, { x: event.clientX - rect.left, y: event.clientY - rect.top });
      const tolerance = 2 / state.viewport.zoom;
      // What a click would select (a whole note, not its text), or the frame whose empty part is under the pointer.
      const id = selectionTargetAt(state.doc, state.pageId, point, [], { tolerance }) ?? hitTestDeepest(state.doc, state.pageId, point, tolerance);
      if (id) board.vote(id, event.altKey ? -1 : 1);
    };
    const onUp = (event: PointerEvent): void => {
      if (took !== event.pointerId) return;
      took = null;
      event.stopPropagation();
    };
    const onDouble = (event: MouseEvent): void => {
      // Two quick clicks are two votes, not a start on the text.
      if (event.target instanceof HTMLCanvasElement) event.stopPropagation();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.code === 'Space') space = event.type === 'keydown';
      if (event.type === 'keydown' && event.key === 'Escape') board.setClicking(false);
    };
    element.addEventListener('pointerdown', onDown, true);
    element.addEventListener('pointerup', onUp, true);
    element.addEventListener('dblclick', onDouble, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    element.setAttribute('data-voting', 'true');
    return () => {
      element.removeEventListener('pointerdown', onDown, true);
      element.removeEventListener('pointerup', onUp, true);
      element.removeEventListener('dblclick', onDouble, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      element.removeAttribute('data-voting');
    };
  }, [host, clicking, board, store]);

  const counts: [string, number][] = voting ? Object.entries(voting.mine) : (result?.layers.map((entry): [string, number] => [entry.id, entry.votes]) ?? []);
  const most = Math.max(0, ...counts.map(([, votes]) => votes));
  return (
    <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" role="group" aria-label="Votes">
      <style>{`[data-voting="true"] canvas { cursor: pointer !important; }`}</style>
      {counts.map(([id, votes]) => {
        const node = doc.nodes[id];
        if (!isLayer(node) || getPageIdOf(doc, id) !== pageId) return null;
        // At the corner that is furthest up and right on the screen, however the layer is turned.
        const corner = getWorldCorners(doc, id).map((point) => worldToScreen(viewport, point)).reduce((a, b) => (b.x - b.y > a.x - a.y ? b : a));
        const strong = voting !== null || votes === most;
        return (
          <span
            key={id}
            role="img"
            aria-label={votes === 1 ? `1 vote on ${node.name}` : `${votes} votes on ${node.name}`}
            className="absolute flex h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full px-1.5 text-[12px] font-bold shadow-[var(--ev-shadow-pop)]"
            style={{ left: corner.x, top: corner.y, background: strong ? 'var(--ev-accent-strong)' : 'var(--ev-elevated)', color: strong ? '#fff' : 'var(--ev-ink)' }}
          >
            {votes}
          </span>
        );
      })}
    </div>
  );
}
