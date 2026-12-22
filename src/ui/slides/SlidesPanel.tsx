import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { deleteNodes, moveSlides, patchNodes, SLIDE_LAYOUTS, slidesOf, type Document, type NodeId } from '../../core';
import { duplicateSelection } from '../../state/commands';
import type { EditorStore } from '../../state/editorStore';
import { currentSlideId, goToSlide, newSlide, shiftSlides, toggleSkipSlides, zoomToSlide } from '../../state/slides';
import { TextEdit } from '../components/Fields';
import { Icon } from '../components/Icon';
import { PopupMenu, type MenuItem } from '../components/Menu';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { SlidePicture } from './SlidePicture';

/** The document for the pictures of slides: renewed only a few times a second, so that a drag does not redraw them on every step. */
function useSettledDocument(store: EditorStore): Document {
  const [doc, setDoc] = useState(() => store.getState().doc);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.doc === previous.doc || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        setDoc(store.getState().doc);
      }, 200);
    });
    setDoc(store.getState().doc);
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [store]);
  return doc;
}

/** The deck, slide by slide: go to one, add, duplicate, reorder (drag, menu, or Alt with the arrows), rename, skip and delete. */
export function SlidesPanel() {
  const { store, app, images } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const readOnly = useEditor((s) => s.readOnly);
  const current = useEditor(currentSlideId);
  const slides = useMemo(() => slidesOf(doc, pageId), [doc, pageId]);
  const settled = useSettledDocument(store);
  const list = useRef<HTMLUListElement>(null);
  const [width, setWidth] = useState(180);
  const [renaming, setRenaming] = useState<NodeId | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; label: string } | null>(null);
  const [dragged, setDragged] = useState<readonly NodeId[] | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  // The pictures are as wide as the panel leaves them: its width less the number and the edges.
  useEffect(() => {
    const element = list.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(Math.max(80, element.clientWidth - 58)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The current slide stays in sight in the list.
  useEffect(() => {
    if (current !== null) list.current?.querySelector(`[data-slide="${current}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  // A deck opened for the first time shows its first slide, not the corner of it.
  useEffect(() => {
    const show = (): boolean => {
      const state = store.getState();
      if (state.canvasSize.width === 0) return false;
      const untouched = state.viewport.x === 0 && state.viewport.y === 0 && state.viewport.zoom === 1;
      const first = slidesOf(state.doc, state.pageId)[0];
      if (untouched && first) zoomToSlide(store, first.id);
      return true;
    };
    if (show()) return;
    const stop = store.subscribe(() => {
      // Stopped first: showing the slide changes the store.
      if (store.getState().canvasSize.width === 0) return;
      stop();
      show();
    });
    return stop;
  }, [store, pageId]);

  /** The slides something done to one slide is done to: all the selected ones when it is among them. */
  const targets = (id: NodeId): NodeId[] => (selection.includes(id) ? slides.filter((slide) => selection.includes(slide.id)).map((slide) => slide.id) : [id]);

  const choose = (id: NodeId, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void => {
    const state = store.getState();
    if (event.ctrlKey || event.metaKey) {
      const chosen = slides.filter((slide) => selection.includes(slide.id)).map((slide) => slide.id);
      state.setSelection(chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id]);
    } else if (event.shiftKey && current !== null) {
      const from = slides.findIndex((slide) => slide.id === current);
      const to = slides.findIndex((slide) => slide.id === id);
      const range = slides.slice(Math.min(from, to), Math.max(from, to) + 1).map((slide) => slide.id);
      // The slide the range starts from stays first, so that it stays the current one.
      state.setSelection([current, ...range.filter((other) => other !== current)]);
    } else goToSlide(store, id);
  };

  /** Deletes slides and goes to the one that takes their place. */
  const remove = (ids: readonly NodeId[]): void => {
    const first = slides.findIndex((slide) => ids.includes(slide.id));
    const rest = slides.filter((slide) => !ids.includes(slide.id));
    store.getState().apply(ids.length > 1 ? 'Delete slides' : 'Delete slide', (d) => deleteNodes(d, ids), { select: [] });
    const next = rest[Math.min(first, rest.length - 1)];
    if (next) goToSlide(store, next.id);
  };

  const openMenu = (id: NodeId, x: number, y: number): void => {
    if (!selection.includes(id)) goToSlide(store, id);
    const ids = targets(id);
    const first = slides.findIndex((slide) => ids.includes(slide.id));
    const last = slides.findLastIndex((slide) => ids.includes(slide.id));
    const skipped = slides.every((slide) => !ids.includes(slide.id) || slide.slideSkipped === true);
    setMenu({
      x,
      y,
      label: 'Slide menu',
      items: [
        { label: 'New slide after', disabled: readOnly, onSelect: () => newSlide(store) },
        {
          label: 'Duplicate',
          disabled: readOnly,
          onSelect: () => {
            store.getState().setSelection(ids);
            duplicateSelection(store);
          },
        },
        { label: 'Rename', disabled: readOnly, onSelect: () => setRenaming(id) },
        { label: 'Skip in slide show', checked: skipped, disabled: readOnly, onSelect: () => toggleSkipSlides(store, ids) },
        { type: 'separator' },
        { label: 'Move up', disabled: readOnly || first <= 0, onSelect: () => shiftSlides(store, ids, -1) },
        { label: 'Move down', disabled: readOnly || last >= slides.length - 1, onSelect: () => shiftSlides(store, ids, 1) },
        { type: 'separator' },
        { label: 'Present from here', onSelect: () => app.present?.(id) },
        { type: 'separator' },
        { label: ids.length > 1 ? 'Delete slides' : 'Delete slide', danger: true, disabled: readOnly, onSelect: () => remove(ids) },
      ],
    });
  };

  const onKeyDown = (event: KeyboardEvent, index: number, id: NodeId): void => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : null;
    if (step !== null && event.altKey) {
      if (!readOnly) shiftSlides(store, targets(id), step);
    } else if (step !== null) {
      const next = slides[index + step];
      if (next) {
        goToSlide(store, next.id);
        list.current?.querySelector<HTMLElement>(`[data-slide="${next.id}"]`)?.focus();
      }
    } else if (event.key === 'Enter' || event.key === ' ') goToSlide(store, id);
    else if ((event.key === 'Delete' || event.key === 'Backspace') && !readOnly) remove(targets(id));
    else if (event.key === 'F2' && !readOnly) setRenaming(id);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <section aria-label="Slides" className="flex min-h-[180px] flex-[3] flex-col border-b border-line">
      <header className="flex h-9 flex-none items-center justify-between pl-3 pr-1.5">
        <h2 className="ev-section-title">Slides</h2>
        <span className="flex items-center">
          <button type="button" className="ev-icon-button" aria-label="New slide" title="New slide" disabled={readOnly} onClick={() => newSlide(store)}>
            <Icon name="plus" />
          </button>
          <button
            type="button"
            className="ev-icon-button !w-5"
            aria-label="New slide with a layout"
            aria-haspopup="menu"
            title="New slide with a layout"
            disabled={readOnly}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setMenu({ x: rect.left, y: rect.bottom + 4, label: 'Slide layouts', items: SLIDE_LAYOUTS.map(({ id, label }) => ({ label, onSelect: () => newSlide(store, id) })) });
            }}
          >
            <Icon name="chevronDown" size={10} />
          </button>
        </span>
      </header>
      <ul ref={list} role="listbox" aria-label="Slides" aria-multiselectable="true" className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 pb-2">
        {slides.length === 0 && <li className="px-3 py-2 text-dim">No slides yet. Add one with the plus button.</li>}
        {slides.map((slide, index) => {
          const selected = selection.includes(slide.id) || slide.id === current;
          const skipped = slide.slideSkipped === true;
          const dropLine =
            dragged && dropAt !== null ? (dropAt === index ? 'shadow-[inset_0_2px_0_var(--ev-accent)]' : dropAt === index + 1 && index === slides.length - 1 ? 'shadow-[inset_0_-2px_0_var(--ev-accent)]' : '') : '';
          return (
            <li
              key={slide.id}
              data-slide={slide.id}
              role="option"
              aria-selected={selected}
              aria-label={`Slide ${index + 1}: ${slide.name}${skipped ? ', skipped' : ''}`}
              tabIndex={slide.id === current ? 0 : -1}
              className={`ev-row mx-1.5 flex cursor-default gap-1.5 rounded-md px-1.5 py-1.5 outline-none ${selected ? 'bg-selected' : 'hover:bg-hover'} ${dropLine}`}
              draggable={!readOnly && renaming !== slide.id}
              onDragStart={(event) => {
                setDragged(targets(slide.id));
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('application/x-evora-slide', slide.id);
              }}
              onDragOver={(event) => {
                if (!dragged) return;
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                setDropAt(event.clientY < rect.top + rect.height / 2 ? index : index + 1);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragged && dropAt !== null) {
                  // The gaps the dragged slides leave above the drop move the place up.
                  const to = dropAt - slides.slice(0, dropAt).filter((other) => dragged.includes(other.id)).length;
                  store.getState().apply('Move slide', (d) => moveSlides(d, dragged, to));
                }
                setDragged(null);
                setDropAt(null);
              }}
              onDragEnd={() => {
                setDragged(null);
                setDropAt(null);
              }}
              onClick={(event) => choose(slide.id, event)}
              onDoubleClick={() => !readOnly && setRenaming(slide.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                openMenu(slide.id, event.clientX, event.clientY);
              }}
              onKeyDown={(event) => event.target === event.currentTarget && onKeyDown(event, index, slide.id)}
            >
              <span aria-hidden="true" className="w-5 flex-none pt-0.5 text-right text-[11px] tabular-nums text-dim">
                {index + 1}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span
                  className={`relative block overflow-hidden rounded-[4px] ring-1 ${slide.id === current ? 'ring-accent' : 'ring-line'} ${skipped ? 'opacity-40' : ''}`}
                  // Its size at once, before its picture: the list scrolls to a new slide by it.
                  style={{ width, height: slide.width > 0 ? Math.max(1, Math.round((width * slide.height) / slide.width)) : 1 }}
                >
                  {settled.nodes[slide.id] && <SlidePicture doc={settled} id={slide.id} width={width} images={images} />}
                </span>
                {renaming === slide.id ? (
                  <TextEdit
                    label="Slide name"
                    value={slide.name}
                    onCancel={() => setRenaming(null)}
                    onCommit={(name) => {
                      setRenaming(null);
                      store.getState().apply('Rename slide', (d) => patchNodes(d, { [slide.id]: { name } }));
                    }}
                  />
                ) : (
                  <span className="flex items-center gap-1 text-[11px] text-dim">
                    <span className="min-w-0 flex-1 truncate">{slide.name}</span>
                    {skipped && <span className="flex-none">Skipped</span>}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menu.items} label={menu.label} onClose={() => setMenu(null)} />}
    </section>
  );
}
