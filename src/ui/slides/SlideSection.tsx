import { DEFAULT_TRANSITION, setSlideTransition, slideOf, slidesOf, type NodeId, type Transition } from '../../core';
import { currentSlideId, onSlidesPage, targetSlides, toggleSkipSlides } from '../../state/slides';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Section } from '../panels/panelParts';
import { TransitionEditor } from '../panels/PrototypePanel';

const NONE: Transition = { ...DEFAULT_TRANSITION, type: 'INSTANT' };

/** What the selected slides (or the current one) do in the slide show, at the head of the Design tab of a slides page. */
export function SlideSection() {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const readOnly = useEditor((s) => s.readOnly);
  const shown = useEditor(onSlidesPage);
  const current = useEditor(currentSlideId);
  const slide = current === null ? null : slideOf(doc, current);
  // While a layer on a slide is selected, the panel is that layer's.
  if (!shown || !slide || selection.some((id) => slideOf(doc, id)?.id !== id)) return null;
  const transition = slide.slideTransition ?? NONE;
  const set = (label: string, ids: readonly NodeId[], next: Transition): void => store.getState().apply(label, (d) => setSlideTransition(d, ids, next));
  return (
    <fieldset disabled={readOnly} className="m-0 max-h-[45%] min-w-0 flex-none overflow-y-auto border-0 border-b border-solid border-line p-0">
      <Section title="Slide">
        <span className="text-[11px] text-dim">Transition to the next slide</span>
        <TransitionEditor label="Slide" value={transition} onChange={(next) => set('Slide transition', targetSlides(store.getState()), next)} />
        <button
          type="button"
          className="ev-button"
          onClick={() =>
            set(
              'Apply transition to all slides',
              slidesOf(doc, pageId).map((each) => each.id),
              transition,
            )
          }
        >
          Apply to all slides
        </button>
        <label className="-mx-1 flex h-7 cursor-pointer items-center gap-2 rounded-[6px] px-1 hover:bg-hover">
          <input type="checkbox" className="h-3.5 w-3.5 flex-none" checked={slide.slideSkipped === true} onChange={() => toggleSkipSlides(store)} />
          Skip in slide show
        </label>
      </Section>
    </fieldset>
  );
}
