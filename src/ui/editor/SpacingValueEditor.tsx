import { useEffect, useRef, useState } from 'react';
import { parseFieldInput } from '../../core/math/expression';
import { setSpacing, type SpacingEditRequest } from '../../engine/input/spacingHandles';
import type { EditorStore } from '../../state/editorStore';

/**
 * The field that opens on the canvas when a padding or gap bar of an Auto
 * Layout frame is double-clicked: type a value and press Enter (Shift+Enter
 * sets every side of the padding, Alt+Enter the side and the one opposite).
 * Escape or leaving the field without a change closes it.
 */
export function SpacingValueEditor({ store, request, onDone }: { store: EditorStore; request: SpacingEditRequest; onDone: () => void }) {
  const [text, setText] = useState(String(request.value));
  const ref = useRef<HTMLInputElement>(null);
  // Enter and Escape close the field; the blur that follows must not commit again.
  const closed = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = (mods: { all?: boolean; opposite?: boolean }): void => {
    if (closed.current) return;
    closed.current = true;
    const parsed = parseFieldInput(text);
    const value = parsed === null ? null : parsed.kind === 'absolute' ? parsed.value : parsed.apply(request.value);
    if (value !== null && (value !== request.value || mods.all || mods.opposite)) {
      const label = request.zone.kind === 'padding' ? 'Change padding' : 'Change gap';
      store.getState().apply(label, (doc) => setSpacing(doc, request.id, request.zone, value, mods));
    }
    onDone();
  };
  const name = request.zone.kind === 'gap' ? 'Gap between items' : request.zone.kind === 'lineGap' ? 'Gap between lines' : `Padding ${request.zone.side}`;
  return (
    <input
      ref={ref}
      aria-label={name}
      className="ev-field absolute z-10 !h-6 w-14 text-center text-[11px]"
      style={{ left: request.screen.x - 28, top: request.screen.y - 12 }}
      value={text}
      onChange={(event) => setText(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') commit({ all: event.shiftKey, opposite: event.altKey });
        else if (event.key === 'Escape') {
          closed.current = true;
          onDone();
        }
      }}
      onBlur={() => commit({})}
    />
  );
}
