import { useState } from 'react';
import {
  bindRangeVariable,
  listStyles,
  RANGE_BINDABLES,
  rangeTextStyleBetween,
  rangeVariableBetween,
  rangeVariablesFor,
  setRangeTextStyle,
  type TextNode,
} from '../../core';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Row } from './panelParts';

/**
 * While part of a text is selected for editing: the text style of that part
 * and the variables its type settings and colour are bound to, as Figma's
 * Text panel offers them. Each change is one undo step on just that part.
 */
export function TextRangeTokens({ layer, start, end }: { layer: TextNode; start: number; end: number }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const [adding, setAdding] = useState('');
  const styles = listStyles(doc, 'TEXT');
  const styleValue = rangeTextStyleBetween(layer, start, end);
  const bindables = RANGE_BINDABLES.filter((entry) => rangeVariablesFor(doc, entry.key).length > 0 || rangeVariableBetween(layer, start, end, entry.key) !== null);
  const bound = bindables.filter((entry) => rangeVariableBetween(layer, start, end, entry.key) !== null);
  const free = bindables.filter((entry) => !bound.includes(entry));
  const shown = [...bound, ...free.filter((entry) => entry.key === adding)];
  if (styles.length === 0 && bindables.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="text-range-tokens">
      {(styles.length > 0 || styleValue !== null) && (
        <Row>
          <span className="w-20 flex-none truncate text-dim">Style</span>
          <select
            aria-label="Text style of the selected text"
            className="ev-field min-w-0 flex-1"
            value={styleValue ?? ''}
            onChange={(event) => {
              const chosen = event.currentTarget.value;
              if (chosen === 'mixed') return;
              store.getState().apply(chosen ? 'Apply text style to selected text' : 'Detach text style', (d) => setRangeTextStyle(d, layer.id, start, end, chosen || null));
            }}
          >
            {styleValue === 'mixed' && <option value="mixed">Mixed</option>}
            <option value="">None</option>
            {styles.map((style) => (
              <option key={style.id} value={style.id}>
                {style.name}
              </option>
            ))}
          </select>
        </Row>
      )}
      {shown.map((entry) => {
        const value = rangeVariableBetween(layer, start, end, entry.key) ?? '';
        return (
          <Row key={entry.key}>
            <span className="w-20 flex-none truncate text-dim" title={entry.label}>
              {entry.label}
            </span>
            <select
              aria-label={`${entry.label} variable of the selected text`}
              className="ev-field min-w-0 flex-1"
              value={value}
              onChange={(event) => {
                const chosen = event.currentTarget.value;
                if (chosen === 'mixed') return;
                store.getState().apply(chosen ? 'Bind variable to selected text' : 'Unbind variable from selected text', (d) => bindRangeVariable(d, layer.id, start, end, entry.key, chosen || null));
                setAdding('');
              }}
            >
              {value === 'mixed' && <option value="mixed">Mixed</option>}
              <option value="">None</option>
              {rangeVariablesFor(doc, entry.key).map((variable) => (
                <option key={variable.id} value={variable.id}>
                  {variable.name}
                </option>
              ))}
            </select>
          </Row>
        );
      })}
      {free.length > 0 && (
        <select aria-label="Bind a property of the selected text to a variable" className="ev-field !text-dim" value="" onChange={(event) => setAdding(event.currentTarget.value)}>
          <option value="">Bind a property of the selection…</option>
          {free.map((entry) => (
            <option key={entry.key} value={entry.key}>
              {entry.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
