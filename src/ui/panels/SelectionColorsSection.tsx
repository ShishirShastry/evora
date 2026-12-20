import { useMemo, useState } from 'react';
import { listStyles, listVariables, type LayerNode, type Paint, type RGB } from '../../core';
import {
  applyStyleToColor,
  collectSelectionColors,
  recolor,
  showsSelectionColors,
  swapStyle,
  swapVariable,
  type SelectionColor,
} from '../../core/ops/selectionColors';
import { ColorField } from '../components/ColorField';
import { NumberField } from '../components/Fields';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { applyLive, Section } from './panelParts';

/** How many colours are listed before "Show all". */
export const SELECTION_COLORS_LIMIT = 8;

const rgba = (color: RGB, opacity: number): string => `rgba(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)}, ${opacity})`;
const CHECKER = 'repeating-conic-gradient(#d4d4d8 0 25%, #ffffff 0 50%) 0 0 / 6px 6px';
const SELECT = 'ev-field !h-6 !w-6 flex-none cursor-pointer !px-0 text-transparent';

/** A row's React key: a raw colour keeps its row while it is being changed (its colour, and so its entry's key, changes as the picker is dragged). */
const rowKey = (entry: SelectionColor): string => (entry.kind === 'raw' ? `raw|${entry.refs[0]?.nodeId}|${entry.refs[0]?.path}` : entry.key);

/**
 * Figma's "Selection colors": every colour in the selected layers and in
 * everything inside them, with how often each is used. A raw colour can be
 * changed everywhere at once (one undo step) or given a style or a variable;
 * a style or a variable can be swapped for another or detached; and each
 * colour can select the layers that use it.
 */
export function SelectionColorsSection({ layers }: { layers: LayerNode[] }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const [all, setAll] = useState(false);
  const ids = useMemo(() => layers.map((layer) => layer.id), [layers]);
  const show = showsSelectionColors(doc, ids);
  const entries = useMemo(() => (show ? collectSelectionColors(doc, ids) : []), [doc, ids, show]);
  if (!show || entries.length === 0) return null;
  const shown = all ? entries : entries.slice(0, SELECTION_COLORS_LIMIT);
  const paintStyles = listStyles(doc, 'PAINT');
  const effectStyles = listStyles(doc, 'EFFECT');
  const colorVariables = listVariables(doc).filter((variable) => variable.type === 'COLOR');

  const selectUsers = (entry: SelectionColor): void => store.getState().setSelection(entry.nodeIds);

  return (
    <Section title="Selection colours">
      <ul aria-label="Selection colours" className="m-0 flex list-none flex-col gap-1.5 p-0">
        {shown.map((entry) => {
          const label = entry.kind === 'raw' ? `#${entry.hex}` : (entry.name as string);
          const count = (
            <span className="w-6 flex-none text-right text-[11px] tabular-nums text-dim" title={`Used ${entry.count} ${entry.count === 1 ? 'time' : 'times'}${entry.inGradient ? ', in gradients too' : ''}`} aria-label={`Used ${entry.count} ${entry.count === 1 ? 'time' : 'times'}`}>
              {entry.count}×
            </span>
          );
          const selectButton = (
            <button type="button" className="ev-icon-button flex-none" aria-label={`Select layers using ${label}`} title="Select layers using this colour" onClick={() => selectUsers(entry)}>
              <Icon name="move" size={13} />
            </button>
          );
          if (entry.kind === 'raw') {
            const bindable = entry.refs.some((ref) => !ref.path.startsWith('styleRanges') && ref.path !== 'textDecorationColor');
            const styleable = entry.refs.some((ref) => /^(fills|strokes)\.\d+$/.test(ref.path));
            return (
              <li key={rowKey(entry)} aria-label={label} className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <ColorField
                    label={`Selection colour ${label}`}
                    value={entry.color}
                    onChange={(color, phase) => {
                      const refs = entry.refs;
                      applyLive(store, 'Change selection colour', phase, (d) => recolor(d, refs, color));
                    }}
                  />
                </div>
                <div className="w-[52px] flex-none">
                  <NumberField
                    label={`Selection colour ${label} opacity`}
                    suffix="%"
                    min={0}
                    max={100}
                    value={Math.round(entry.opacity * 100)}
                    onCommit={(value) => store.getState().apply('Change selection colour opacity', (d) => recolor(d, entry.refs, entry.color, value / 100))}
                  />
                </div>
                {count}
                {(bindable && colorVariables.length > 0) || (styleable && paintStyles.length > 0) ? (
                  <span className="relative flex flex-none text-dim">
                  <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <Icon name="more" size={13} />
                  </span>
                  <select
                    aria-label={`Apply a style or variable to ${label}`}
                    title="Apply a style or variable"
                    className={SELECT}
                    style={{ background: 'none' }}
                    value=""
                    onChange={(event) => {
                      const chosen = event.currentTarget.value;
                      if (chosen.startsWith('style:')) store.getState().apply('Apply style to selection colour', (d) => applyStyleToColor(d, entry.refs, chosen.slice(6)));
                      else if (chosen.startsWith('variable:')) store.getState().apply('Apply variable to selection colour', (d) => swapVariable(d, entry.refs, chosen.slice(9)));
                    }}
                  >
                    <option value="">Apply a style or variable</option>
                    {styleable && paintStyles.length > 0 && (
                      <optgroup label="Colour styles">
                        {paintStyles.map((style) => (
                          <option key={style.id} value={`style:${style.id}`}>
                            {style.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {bindable && colorVariables.length > 0 && (
                      <optgroup label="Variables">
                        {colorVariables.map((variable) => (
                          <option key={variable.id} value={`variable:${variable.id}`}>
                            {variable.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  </span>
                ) : (
                  <span className="w-6 flex-none" />
                )}
                {selectButton}
              </li>
            );
          }
          const isStyle = entry.kind === 'style';
          const style = isStyle ? doc.styles[entry.styleId as string] : undefined;
          const choices = isStyle ? (style?.type === 'EFFECT' ? effectStyles : paintStyles) : colorVariables;
          const swatch =
            style?.type === 'PAINT' && style.paints.some((paint) => paint.visible && 'stops' in paint)
              ? `linear-gradient(90deg, ${gradientOf(style.paints)}), ${CHECKER}`
              : `linear-gradient(${rgba(entry.color, entry.opacity)}, ${rgba(entry.color, entry.opacity)}), ${CHECKER}`;
          return (
            <li key={rowKey(entry)} aria-label={label} className="flex items-center gap-1.5">
              <div className="ev-input-shell min-w-0 flex-1 !pl-[5px]">
                <span aria-hidden="true" className={`h-[18px] w-[18px] flex-none shadow-[var(--ev-sunk)] ${isStyle ? 'rounded-[5px]' : 'rounded-full'}`} style={{ background: swatch }} />
                <select
                  aria-label={`Swap ${isStyle ? 'style' : 'variable'} ${label}`}
                  title={isStyle ? 'Swap for another style' : 'Swap for another variable'}
                  className="h-full min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent px-2 text-ink outline-none"
                  value={isStyle ? entry.styleId : entry.variableId}
                  onChange={(event) => {
                    const chosen = event.currentTarget.value;
                    const detach = chosen === '';
                    const word = isStyle ? 'style' : 'variable';
                    store.getState().apply(detach ? `Detach selection colour ${word}` : `Swap selection colour ${word}`, (d) =>
                      isStyle ? swapStyle(d, entry.refs, detach ? null : chosen) : swapVariable(d, entry.refs, detach ? null : chosen),
                    );
                  }}
                >
                  {choices.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.name}
                    </option>
                  ))}
                  <option value="">{isStyle ? 'Detach style' : 'Detach variable'}</option>
                </select>
              </div>
              {count}
              <span className="w-6 flex-none" />
              {selectButton}
            </li>
          );
        })}
      </ul>
      {entries.length > SELECTION_COLORS_LIMIT && (
        <button type="button" className="ev-button !h-7 self-start !px-2.5 text-[11px]" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${entries.length} colours`}
        </button>
      )}
    </Section>
  );
}

/** Display only: the stops of a style's first visible gradient, as CSS gradient stops. */
function gradientOf(paints: readonly Paint[]): string {
  const paint = paints.find((each) => each.visible && 'stops' in each);
  if (!paint || !('stops' in paint)) return 'transparent, transparent';
  return paint.stops.map((stop) => `${rgba(stop.color, stop.opacity * paint.opacity)} ${Math.round(stop.position * 100)}%`).join(', ');
}
