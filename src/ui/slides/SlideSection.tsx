import { useState } from 'react';
import {
  DEFAULT_TRANSITION,
  isPage,
  matchSlideFields,
  setSlideField,
  setSlideFooter,
  setSlideNumbers,
  setSlideTransition,
  setSlideTheme,
  SLIDE_FOOTER_LIMIT,
  SLIDE_THEMES,
  slideFieldOf,
  slideOf,
  slidesOf,
  type FrameNode,
  type NodeId,
  type RGB,
  type SlideField,
  type SlideThemeId,
  type Transition,
} from '../../core';
import { currentSlideId, onSlidesPage, targetSlides, toggleSkipSlides } from '../../state/slides';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Section } from '../panels/panelParts';
import { TransitionEditor } from '../panels/PrototypePanel';

const NONE: Transition = { ...DEFAULT_TRANSITION, type: 'INSTANT' };

export function Tick({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={`-mx-1 flex h-7 items-center gap-2 rounded-[6px] px-1 ${disabled ? 'text-dim' : 'cursor-pointer hover:bg-hover'}`}>
      <input type="checkbox" className="h-3.5 w-3.5 flex-none" checked={checked} disabled={disabled} onChange={(event) => onChange(event.currentTarget.checked)} />
      {label}
    </label>
  );
}

/** The deck's footer: written into the file when the field is left. */
function FooterField({ value, onCommit }: { value: string; onCommit: (text: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const leave = (): void => {
    if (text !== null && text.trim() !== value) onCommit(text.trim());
    setText(null);
  };
  return (
    <input
      aria-label="Footer text"
      className="ev-field"
      placeholder="Footer text, such as a name or a date"
      maxLength={SLIDE_FOOTER_LIMIT}
      value={text ?? value}
      onChange={(event) => setText(event.currentTarget.value)}
      onBlur={leave}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        event.stopPropagation();
      }}
    />
  );
}

const css = ({ r, g, b }: RGB): string => `rgb(${[r, g, b].map((value) => Math.round(value * 255)).join(' ')})`;

/** The themes to choose from, each as a small slide in its colours. */
function ThemeSection({ slide }: { slide: FrameNode }) {
  const { store } = useEditorContext();
  const [only, setOnly] = useState(false);
  const choose = (theme: SlideThemeId): void => {
    const state = store.getState();
    // The slides that look alike now go on looking alike.
    const ids = only ? targetSlides(state) : slidesOf(state.doc, state.pageId).filter((other) => other.slideTheme === slide.slideTheme).map((other) => other.id);
    state.apply('Change theme', (d) => setSlideTheme(d, ids, theme));
  };
  return (
    <Section title="Theme">
      <div role="group" aria-label="Themes" className="grid grid-cols-3 gap-2">
        {SLIDE_THEMES.map(({ id, label, colors, heading }) => (
          <button
            key={id}
            type="button"
            aria-label={`${label} theme`}
            aria-pressed={slide.slideTheme === id}
            className={`flex cursor-pointer flex-col gap-1 rounded-[6px] border-0 bg-transparent p-1 text-left text-[11px] hover:bg-hover ${slide.slideTheme === id ? 'text-ink' : 'text-dim'}`}
            onClick={() => choose(id)}
          >
            <span aria-hidden="true" className={`flex h-9 w-full flex-col justify-between rounded-[4px] p-1.5 ring-1 ${slide.slideTheme === id ? 'ring-2 ring-accent' : 'ring-line'}`} style={{ background: css(colors.BACKGROUND) }}>
              <span className="text-[13px] leading-none" style={{ color: css(colors.TEXT), fontFamily: `"${heading.family}", Inter`, fontWeight: heading.weight }}>
                Aa
              </span>
              <span className="flex gap-0.5">
                <span className="h-1 w-4 rounded-full" style={{ background: css(colors.ACCENT) }} />
                <span className="h-1 w-2 rounded-full" style={{ background: css(colors.SECOND) }} />
              </span>
            </span>
            {label}
          </button>
        ))}
      </div>
      <Tick label="Only the selected slides" checked={only} onChange={setOnly} />
    </Section>
  );
}

/** What the deck puts on all its slides: their numbers and a footer. */
function DeckSection({ slideId }: { slideId: NodeId }) {
  const { store } = useEditorContext();
  const page = useEditor((s) => s.doc.nodes[s.pageId]);
  const doc = useEditor((s) => s.doc);
  if (!isPage(page)) return null;
  const { apply } = store.getState();
  const own = (field: SlideField): boolean => slideFieldOf(doc, slideId, field) !== null;
  const setOwn = (field: SlideField, on: boolean): void => apply(on ? 'Show on slide' : 'Hide on slide', (d) => setSlideField(d, targetSlides(store.getState()), field, on));
  const others = slidesOf(doc, page.id).length > 1;
  return (
    <Section title="All slides">
      <Tick label="Slide numbers" checked={page.slideNumbers === true} onChange={(on) => apply('Slide numbers', (d) => setSlideNumbers(d, page.id, on))} />
      <FooterField value={page.slideFooter ?? ''} onCommit={(text) => apply('Slide footer', (d) => setSlideFooter(d, page.id, text))} />
      {page.slideNumbers && <Tick label="Number on this slide" checked={own('NUMBER')} onChange={(on) => setOwn('NUMBER', on)} />}
      {page.slideFooter && <Tick label="Footer on this slide" checked={own('FOOTER')} onChange={(on) => setOwn('FOOTER', on)} />}
      {others && (own('NUMBER') || own('FOOTER')) && (
        <button type="button" className="ev-button" title="Give the number and footer of every slide the place and look they have on this one" onClick={() => apply('Match numbers and footers', (d) => matchSlideFields(d, slideId))}>
          Use this look on every slide
        </button>
      )}
    </Section>
  );
}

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
    <fieldset disabled={readOnly} className="m-0 max-h-[55%] min-w-0 flex-none overflow-y-auto border-0 border-b border-solid border-line p-0">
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
        <Tick label="Skip in slide show" checked={slide.slideSkipped === true} onChange={() => toggleSkipSlides(store)} />
      </Section>
      <ThemeSection slide={slide} />
      <DeckSection slideId={slide.id} />
    </fieldset>
  );
}
