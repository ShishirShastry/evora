import { useEffect, useState } from 'react';
import type { CharacterStyle, RangeStylePatch } from '../../core';
import {
  applyChoice,
  AXIS_LABELS,
  CAPS,
  choiceIndex,
  isFeatureOn,
  NUMBER_SPACING,
  NUMBER_STYLE,
  offeredFeatures,
  POSITION,
  type FeatureChoice,
  type FontFeatures,
  type FontVariations,
} from '../../core/text/opentype';
import { onFontDataChange } from '../../engine/text/fontData';
import { axesOfFont, featuresOfFont } from '../../engine/text/shaping';
import { MIXED, NumberField, type Mixed } from '../components/Fields';
import { Row, SelectField } from './panelParts';
import { translateMessage } from '../../i18n/translate';

interface OpenTypeDetailsProps {
  /** A value over the text in question (the selected part while editing), or mixed. */
  font: <T>(pick: (found: CharacterStyle) => T) => T | Mixed;
  /** Changes the text in question: the selected part while editing, otherwise the layers. */
  style: (label: string, patch: RangeStylePatch) => void;
}

const LABEL = 'w-[64px] flex-none truncate text-[11px] text-dim';
const CHECK = 'h-3.5 w-3.5 flex-none cursor-pointer accent-[var(--ev-accent)]';
/** Shown as checkboxes, when the font has them. */
const TOGGLES = ['liga', 'dlig', 'calt', 'case', 'frac', 'ordn', 'zero', 'salt', 'swsh', 'titl', 'hlig'];

const parse = (json: string | Mixed): Record<string, number> | null => (json === MIXED ? null : (JSON.parse(json) as Record<string, number>));

/**
 * OpenType features and variable axes (Figma's Type details): numbers,
 * position, caps, ligatures and alternates, stylistic sets and character
 * variants, and a slider for each axis of a variable font. Only what the
 * font has is offered (all common ones while its file is being read). Works
 * on the selected part of a text while editing, otherwise on the layers.
 */
export function OpenTypeDetails({ font, style }: OpenTypeDetailsProps) {
  const [, setTick] = useState(0);
  useEffect(() => onFontDataChange(() => setTick((tick) => tick + 1)), []);
  const family = font((s) => s.fontFamily);
  const weight = font((s) => s.fontWeight);
  const italic = font((s) => s.italic);
  const featuresJson = font((s) => JSON.stringify(s.fontFeatures ?? {}));
  const variationsJson = font((s) => JSON.stringify(s.fontVariations ?? {}));
  const features: FontFeatures | null = parse(featuresJson);
  const variations: FontVariations | null = parse(variationsJson);
  const known = family !== MIXED && weight !== MIXED && italic !== MIXED;
  const available = known ? featuresOfFont(family, weight, italic) : null;
  const axes = known ? axesOfFont(family, weight, italic) : [];
  const offered = new Set(offeredFeatures(available).map((info) => info.tag));
  const has = (tag: string): boolean => offered.has(tag);

  const setFeatures = (label: string, next: FontFeatures): void => style(label, { fontFeatures: next });
  const group = (label: string, choices: readonly FeatureChoice[]) => {
    const tags = choices.flatMap((choice) => choice.on);
    if (!tags.some(has)) return null;
    const usable = choices.filter((choice) => choice.on.every(has));
    return (
      <Row key={label}>
        <span className={LABEL}>{label}</span>
        <SelectField<string>
          label={label}
          value={features === null ? MIXED : String(choiceIndex(features, choices))}
          options={usable.map((choice) => [String(choices.indexOf(choice)), choice.label])}
          onChange={(value) => setFeatures(`Change ${label.toLowerCase()}`, applyChoice(features ?? {}, choices[Number(value)] as FeatureChoice))}
        />
      </Row>
    );
  };
  const toggle = (tag: string, label: string) => (
    <label key={tag} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink" title={tag}>
      <input
        type="checkbox"
        className={CHECK}
        aria-label={label}
        checked={features !== null && isFeatureOn(features, tag)}
        onChange={(event) => setFeatures(`${event.currentTarget.checked ? 'Turn on' : 'Turn off'} ${label.toLowerCase()}`, { ...features, [tag]: event.currentTarget.checked ? 1 : 0 })}
      />
      {label}
    </label>
  );
  const sets = offeredFeatures(available).filter((info) => info.group === 'STYLISTIC_SETS' || info.group === 'CHARACTER_VARIANTS');

  return (
    <div className="flex flex-col gap-1.5" data-opentype="">
      <span className="text-[11px] font-medium text-ink">OpenType features</span>
      {group('Numbers', NUMBER_STYLE)}
      {group('Spacing', NUMBER_SPACING)}
      {group('Position', POSITION)}
      {group('Caps', CAPS)}
      <div className="grid grid-cols-2 gap-1">{offeredFeatures(available).filter((info) => TOGGLES.includes(info.tag)).map((info) => toggle(info.tag, info.label))}</div>
      {sets.length > 0 && <div className="grid grid-cols-2 gap-1">{sets.map((info) => toggle(info.tag, info.tag.startsWith('ss') ? `Set ${Number(info.tag.slice(2))}` : `Variant ${Number(info.tag.slice(2))}`))}</div>}
      {available !== null && offered.size === 0 && <span className="text-[11px] text-dim">This font has no optional features.</span>}
      {axes && axes.length > 0 && (
        <>
          <span className="text-[11px] font-medium text-ink">Variable axes</span>
          {axes.map((axis) => {
            const value = variations === null ? MIXED : (variations[axis.tag] ?? (axis.tag === 'wght' && weight !== MIXED ? weight : axis.default));
            const axisName = translateMessage(AXIS_LABELS[axis.tag] ?? axis.name ?? axis.tag);
            const commit = (next: number): void => style(`Change ${(AXIS_LABELS[axis.tag] ?? axis.name).toLowerCase()}`, { fontVariations: { ...variations, [axis.tag]: Math.min(axis.max, Math.max(axis.min, next)) } });
            return (
              <Row key={axis.tag}>
                <span className={LABEL} title={axis.tag}>
                  {axisName}
                </span>
                <input
                  type="range"
                  aria-label={`${axisName} axis`}
                  className="min-w-0 flex-1"
                  min={axis.min}
                  max={axis.max}
                  step={(axis.max - axis.min) / 100 || 1}
                  value={value === MIXED ? axis.default : value}
                  onChange={(event) => commit(Number(event.currentTarget.value))}
                />
                <div className="w-[56px] flex-none">
                  <NumberField label={`${axis.tag} value`} min={axis.min} max={axis.max} value={value} onCommit={commit} />
                </div>
              </Row>
            );
          })}
          <Row>
            <button type="button" className="ev-icon-button !w-auto px-2 text-[11px]" onClick={() => style('Reset axes', { fontVariations: null })}>
              Reset axes
            </button>
          </Row>
        </>
      )}
    </div>
  );
}
