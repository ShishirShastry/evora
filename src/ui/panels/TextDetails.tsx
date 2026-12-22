import { useEffect, useId, useRef, useState } from 'react';
import {
  languageFromTyped,
  languageName,
  nestParagraphs,
  normalizeHyperlink,
  TEXT_LANGUAGES,
  toggleParagraphList,
  type CharacterStyle,
  type LayerPatch,
  type LeadingTrim,
  type RangeStylePatch,
  type TextDecorationStyle,
  type TextDirection,
  type TextNode,
  type TextWrapStyle,
} from '../../core';
import { currentLanguage, dateLocale } from '../../i18n/translate';
import { editParagraphs } from '../../state/commands';
import { ColorField } from '../components/ColorField';
import { MIXED, NumberField, type Mixed } from '../components/Fields';
import { useEditorContext } from '../editor/EditorContext';
import { EDIT_LINK_EVENT } from '../editor/TextEditor';
import { Row, SelectField, shared } from './panelParts';
import { OpenTypeDetails } from './OpenTypeDetails';

interface TextDetailsProps {
  layers: TextNode[];
  /** A value over the text in question (the selected part while editing), or mixed. */
  font: <T>(pick: (found: CharacterStyle) => T) => T | Mixed;
  /** Changes the text in question: the selected part while editing, otherwise the layers. */
  style: (label: string, patch: RangeStylePatch) => void;
  /** Changes the layers as a whole. */
  set: (label: string, patch: LayerPatch) => void;
}

const DETAIL_LABEL = 'w-[64px] flex-none truncate text-[11px] text-dim';
const CHECK = 'h-3.5 w-3.5 flex-none cursor-pointer accent-[var(--ev-accent)]';

/**
 * The finer type settings under the Text section: line height and letter
 * spacing as a % of the size, paragraph indent and list spacing, list items
 * and nesting for the paragraphs being edited, wrapping, vertical trim,
 * direction, language, hanging punctuation, how decorations look, and a link.
 */
export function TextDetails({ layers, font, style, set }: TextDetailsProps) {
  const { store } = useEditorContext();
  const ids = layers.map((layer) => layer.id);
  const [open, setOpen] = useState(false);
  const decoration = font((s) => s.textDecoration);
  const link = font((s) => s.hyperlink);
  const [linkText, setLinkText] = useState('');
  const linkRef = useRef<HTMLInputElement>(null);
  const shownLink = link === MIXED ? '' : (link ?? '');
  useEffect(() => setLinkText(shownLink), [shownLink]);
  // Shift+Ctrl+U in the text puts the keyboard here.
  useEffect(() => {
    const focus = (): void => {
      linkRef.current?.focus();
      linkRef.current?.select();
    };
    window.addEventListener(EDIT_LINK_EVENT, focus);
    return () => window.removeEventListener(EDIT_LINK_EVENT, focus);
  }, []);
  const percentOf = (key: 'lineHeightPercent' | 'letterSpacingPercent'): number | Mixed => {
    const value = shared(layers, (l) => (l as TextNode)[key]);
    return value === MIXED || value === undefined ? MIXED : value;
  };
  const commitLink = (): void => {
    const next = normalizeHyperlink(linkText);
    if ((next ?? '') === shownLink) return;
    if (next === null && linkText.trim() !== '') {
      setLinkText(shownLink);
      return;
    }
    style(next ? 'Add link' : 'Remove link', next ? { hyperlink: next, textDecoration: 'UNDERLINE' } : { hyperlink: null, ...(shownLink ? { textDecoration: 'NONE' as const } : {}) });
  };

  return (
    <div className="flex flex-col gap-1.5" data-text-tools="">
      <Row>
        <span className={DETAIL_LABEL}>Link</span>
        <input
          ref={linkRef}
          aria-label="Link"
          className="ev-field min-w-0 flex-1"
          placeholder={link === MIXED ? 'Mixed' : 'https://, mailto:, #layer'}
          value={linkText}
          onChange={(event) => setLinkText(event.currentTarget.value)}
          onBlur={commitLink}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitLink();
            }
            event.stopPropagation();
          }}
        />
        {shownLink && !shownLink.startsWith('#') && (
          <a className="ev-icon-button !w-10 text-[11px]" href={shownLink} target="_blank" rel="noreferrer noopener" title="Open link" aria-label="Open link">
            Open
          </a>
        )}
      </Row>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <button type="button" className="ev-icon-button !w-auto px-2 text-[11px]" title="Bulleted list for these paragraphs (Ctrl+Shift+8)" onClick={() => editParagraphs(store, 'Change list', ids, (doc, id, a, b) => toggleParagraphList(doc, id, a, b, 'BULLETED'))}>
          • List
        </button>
        <button type="button" className="ev-icon-button !w-auto px-2 text-[11px]" title="Numbered list for these paragraphs (Ctrl+Shift+7)" onClick={() => editParagraphs(store, 'Change list', ids, (doc, id, a, b) => toggleParagraphList(doc, id, a, b, 'NUMBERED'))}>
          1. List
        </button>
        <button type="button" className="ev-icon-button !w-auto px-2 text-[11px]" aria-label="Outdent" title="Outdent (Shift+Tab)" onClick={() => editParagraphs(store, 'Outdent', ids, (doc, id, a, b) => nestParagraphs(doc, id, a, b, -1))}>
          ⇤
        </button>
        <button type="button" className="ev-icon-button !w-auto px-2 text-[11px]" aria-label="Indent" title="Indent (Tab)" onClick={() => editParagraphs(store, 'Indent', ids, (doc, id, a, b) => nestParagraphs(doc, id, a, b, 1))}>
          ⇥
        </button>
        <button type="button" className="ev-icon-button ml-auto !w-auto px-2 text-[11px]" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Less' : 'Type details'}
        </button>
      </div>
      {decoration !== 'NONE' && (
        <Row>
          <SelectField<TextDecorationStyle>
            label="Decoration style"
            value={font((s) => s.textDecorationStyle)}
            options={[
              ['SOLID', 'Solid'],
              ['DOTTED', 'Dotted'],
              ['DASHED', 'Dashed'],
              ['WAVY', 'Wavy'],
              ['DOUBLE', 'Double'],
            ]}
            onChange={(value) => style('Change decoration style', { textDecorationStyle: value })}
          />
          <div className="w-[64px] flex-none" title="Thickness (blank: automatic)">
            <NumberField label="Decoration thickness" prefix="T" min={0.1} max={200} value={font((s) => s.textDecorationThickness ?? MIXED) as number | Mixed} onCommit={(value) => style('Change decoration thickness', { textDecorationThickness: value })} />
          </div>
          <div className="w-[64px] flex-none" title="Underline offset (blank: automatic)">
            <NumberField label="Underline offset" prefix="O" min={-200} max={200} value={font((s) => s.textDecorationOffset ?? MIXED) as number | Mixed} onCommit={(value) => style('Change underline offset', { textDecorationOffset: value })} />
          </div>
        </Row>
      )}
      {decoration !== 'NONE' && (
        <Row>
          <ColorField
            label="Decoration colour"
            value={(() => {
              const c = font((s) => s.textDecorationColor);
              return c === MIXED || c === null ? { r: 0, g: 0, b: 0 } : c;
            })()}
            onChange={(color, phase) => phase === 'commit' && style('Change decoration colour', { textDecorationColor: color })}
          />
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink">
            <input type="checkbox" className={CHECK} checked={font((s) => s.textDecorationSkipInk) !== false} onChange={(event) => style('Change skip ink', { textDecorationSkipInk: event.currentTarget.checked })} />
            Skip ink
          </label>
          <button type="button" className="ev-icon-button !w-auto px-2 text-[11px]" title="Reset decoration details" onClick={() => style('Reset decoration', { textDecorationStyle: null, textDecorationThickness: null, textDecorationOffset: null, textDecorationColor: null, textDecorationSkipInk: null })}>
            Reset
          </button>
        </Row>
      )}
      {open && (
        <>
          <Row>
            <div className="flex-1" title="Line height as a % of the font size">
              <NumberField label="Line height percent" prefix="Line" suffix="%" min={1} max={1000} value={percentOf('lineHeightPercent')} onCommit={(value) => style('Change line height', { lineHeightPercent: value })} />
            </div>
            <div className="flex-1" title="Letter spacing as a % of the font size">
              <NumberField label="Letter spacing percent" prefix="Space" suffix="%" min={-100} max={500} value={percentOf('letterSpacingPercent')} onCommit={(value) => style('Change letter spacing', { letterSpacingPercent: value })} />
            </div>
          </Row>
          <Row>
            <div className="flex-1" title="First-line indent of each paragraph (negative hangs it)">
              <NumberField label="Paragraph indent" prefix="Indent" min={-10000} max={10000} value={shared(layers, (l) => (l as TextNode).paragraphIndent ?? 0)} onCommit={(value) => set('Change paragraph indent', { paragraphIndent: value })} />
            </div>
            <div className="flex-1" title="Space between list items">
              <NumberField label="List spacing" prefix="List" min={0} max={10000} value={shared(layers, (l) => (l as TextNode).listSpacing ?? (l as TextNode).paragraphSpacing)} onCommit={(value) => set('Change list spacing', { listSpacing: value })} />
            </div>
          </Row>
          <Row>
            <SelectField<TextWrapStyle>
              label="Wrap style"
              value={shared(layers, (l) => (l as TextNode).textWrap ?? 'AUTO')}
              options={[
                ['AUTO', 'Wrap: auto'],
                ['BALANCE', 'Wrap: balance'],
                ['PRETTY', 'Wrap: pretty'],
              ]}
              onChange={(value) => set('Change wrap style', { textWrap: value })}
            />
            <SelectField<LeadingTrim>
              label="Vertical trim"
              value={shared(layers, (l) => (l as TextNode).leadingTrim ?? 'NONE')}
              options={[
                ['NONE', 'Trim: none'],
                ['CAP_HEIGHT', 'Trim: cap height'],
              ]}
              onChange={(value) => set('Change vertical trim', { leadingTrim: value })}
            />
          </Row>
          <Row>
            <SelectField<TextDirection>
              label="Text direction"
              value={shared(layers, (l) => (l as TextNode).direction ?? 'AUTO')}
              options={[
                ['AUTO', 'Direction: auto'],
                ['LTR', 'Left to right'],
                ['RTL', 'Right to left'],
              ]}
              onChange={(value) => set('Change text direction', { direction: value })}
            />
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink" title="Quotes and bullets at the start of a line hang outside the text">
              <input type="checkbox" className={CHECK} checked={shared(layers, (l) => (l as TextNode).hangingPunctuation === true) === true} onChange={(event) => set('Change hanging punctuation', { hangingPunctuation: event.currentTarget.checked })} />
              Hang punctuation
            </label>
          </Row>
          <LanguageField value={shared(layers, (l) => (l as TextNode).language ?? '')} onChange={(value) => set('Change text language', { language: value })} />
          <OpenTypeDetails font={font} style={style} />
        </>
      )}
    </div>
  );
}

/** The language of the text, picked from a list or typed by name or tag; blank says none. */
function LanguageField({ value, onChange }: { value: string | Mixed; onChange: (value: string) => void }) {
  const list = useId();
  const shown = value === MIXED ? '' : languageName(value, currentLanguage());
  const [typed, setTyped] = useState(shown);
  useEffect(() => setTyped(shown), [shown]);
  const commit = (): void => {
    if (typed.trim() === shown) return;
    const next = typed.trim() === '' ? '' : languageFromTyped(typed, currentLanguage());
    if (next === null || next === value) setTyped(shown);
    else onChange(next);
  };
  return (
    <Row>
      <span className={DETAIL_LABEL}>Language</span>
      <input
        aria-label="Text language"
        className="ev-field min-w-0 flex-1"
        title="The language of the text, by name or by code (pt-BR). Fonts, capitals, spell check and exports use it."
        placeholder={value === MIXED ? 'Mixed' : 'Not set'}
        list={list}
        value={typed}
        onChange={(event) => setTyped(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
          event.stopPropagation();
        }}
      />
      <datalist id={list}>
        {TEXT_LANGUAGES.map(([tag]) => languageName(tag, currentLanguage())).sort((a, b) => a.localeCompare(b, dateLocale())).map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </Row>
  );
}
