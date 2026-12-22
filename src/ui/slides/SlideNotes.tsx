import { useEffect, useRef, useState } from 'react';
import { setSlideNotes, SLIDE_NOTES_LIMIT, slideOf, type NodeId } from '../../core';
import type { HistoryMark } from '../../state/editorStore';
import { currentSlideId, onSlidesPage } from '../../state/slides';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';

/** How long typing pauses before the notes are written into the file. */
const PAUSE_MS = 600;

/** The current slide's speaker notes, under the canvas of a slides page. */
export function SlideNotesMount() {
  const shown = useEditor(onSlidesPage);
  const slideId = useEditor(currentSlideId);
  const [open, setOpen] = useState(true);
  if (!shown || slideId === null) return null;
  return (
    <section aria-label="Speaker notes" className="ev-panel flex flex-none flex-col">
      <button type="button" className="flex h-7 items-center gap-1 border-0 bg-transparent px-3 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={10} />
        <span className="ev-section-title">Speaker notes</span>
      </button>
      {open && <NotesField key={slideId} slideId={slideId} />}
    </section>
  );
}

function NotesField({ slideId }: { slideId: NodeId }) {
  const { store } = useEditorContext();
  const saved = useEditor((s) => slideOf(s.doc, slideId)?.slideNotes ?? '');
  const readOnly = useEditor((s) => s.readOnly);
  /** What is being typed; null while the field shows the file's own text. */
  const [text, setText] = useState<string | null>(null);
  const latest = useRef<string | null>(null);
  const mark = useRef<HistoryMark | null>(null);

  const write = (): void => {
    const next = latest.current;
    if (next === null) return;
    const state = store.getState();
    // Everything typed in one visit to the field is one undo step.
    mark.current ??= state.historyMark();
    state.apply('Edit speaker notes', (doc) => setSlideNotes(doc, slideId, next));
    store.getState().squashHistory(mark.current, 'Edit speaker notes');
  };
  const leave = (): void => {
    write();
    latest.current = null;
    mark.current = null;
    setText(null);
  };
  const actions = useRef({ write, leave });
  actions.current = { write, leave };

  useEffect(() => {
    if (text === null) return;
    const timer = setTimeout(() => actions.current.write(), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  // Another slide is chosen, or the file is closed, while typing: what was typed is kept.
  useEffect(() => () => actions.current.write(), []);

  return (
    <textarea
      aria-label="Speaker notes"
      className="ev-field mx-2 mb-2 !h-[84px] !w-auto resize-none !py-1.5 leading-[1.5]"
      placeholder="Notes for this slide, shown to you in the presenter view"
      maxLength={SLIDE_NOTES_LIMIT}
      readOnly={readOnly}
      value={text ?? saved}
      onChange={(event) => {
        latest.current = event.currentTarget.value;
        setText(event.currentTarget.value);
      }}
      onBlur={leave}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.currentTarget.blur();
        // The editor's shortcuts do not act while typing here.
        event.stopPropagation();
      }}
    />
  );
}
