import { useEffect, useRef, useState } from 'react';
import type { FrameLabel } from '../../engine/render/overlay';
import { renameNode } from '../../state/commands';
import type { EditorStore } from '../../state/editorStore';

/**
 * The field that opens over the name of a frame or section on the canvas when
 * it is double-clicked. Enter or leaving the field renames it, Escape does not.
 */
export function LabelEditor({ store, label, onDone }: { store: EditorStore; label: FrameLabel; onDone: () => void }) {
  const before = store.getState().doc.nodes[label.id]?.name ?? '';
  const [text, setText] = useState(before);
  const ref = useRef<HTMLInputElement>(null);
  // Enter and Escape close the field; the blur that follows must not commit again.
  const closed = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  // The canvas moving under the field would leave it over something else.
  useEffect(() => {
    const viewport = store.getState().viewport;
    return store.subscribe((state) => {
      if (state.viewport !== viewport) ref.current?.blur();
    });
  }, [store]);
  const close = (commit: boolean): void => {
    if (closed.current) return;
    closed.current = true;
    if (commit && text.trim() !== before) renameNode(store, label.id, text);
    onDone();
  };
  return (
    <input
      ref={ref}
      aria-label="Name on the canvas"
      className="ev-field absolute z-10 !h-6 text-[11px]"
      style={{ left: label.origin.x, top: label.origin.y - 26, width: Math.max(120, label.width + 24) }}
      value={text}
      onChange={(event) => setText(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') close(true);
        else if (event.key === 'Escape') close(false);
      }}
      onBlur={() => close(true)}
    />
  );
}
