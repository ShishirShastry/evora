import { useState } from 'react';
import { DEFAULT_MITER_ANGLE, patchNodes, strokeCapOf, type ArrowType, type LayerNode, type LayerPatch, type NodeId, type StrokeCap } from '../../core';
import { MIXED, NumberField } from '../components/Fields';
import { useEditorContext } from '../editor/EditorContext';
import { Row, SelectField, shared } from './panelParts';

/** The parts of the Stroke section that say how a stroke is drawn: solid, dashed or dotted, where corners are cut off, and each of its two ends. */

const CAPS: readonly (readonly [StrokeCap, string])[] = [
  ['NONE', 'Flat ends'],
  ['ROUND', 'Round ends'],
  ['SQUARE', 'Square ends'],
];

type Style = 'SOLID' | 'DASHED' | 'DOTTED' | 'CUSTOM';

const STYLES: readonly (readonly [Style, string])[] = [
  ['SOLID', 'Solid'],
  ['DASHED', 'Dashed'],
  ['DOTTED', 'Dotted'],
  ['CUSTOM', 'Custom'],
];

/** What a stroke's dashes make it. */
export function strokeStyleOf(layer: LayerNode): Style {
  const [dash, gap, ...more] = layer.dashPattern;
  if (dash === undefined) return 'SOLID';
  if (more.length > 0) return 'CUSTOM';
  if (dash > 0) return 'DASHED';
  // Dashes of no length show only where their ends have a size.
  return gap !== undefined && strokeCapOf(layer) !== 'NONE' ? 'DOTTED' : 'CUSTOM';
}

/** What to change to give a layer's stroke one of the styles, sized by its weight. */
export function strokeStylePatch(layer: LayerNode, style: Style): LayerPatch {
  const unit = Math.max(1, Math.round(layer.strokeWeight * 10) / 10);
  const wasDotted = strokeStyleOf(layer) === 'DOTTED';
  if (style === 'SOLID') return { dashPattern: [], dashCap: undefined };
  if (style === 'DASHED') return { dashPattern: [Math.max(4, unit * 3), Math.max(4, unit * 3)], ...(wasDotted ? { dashCap: undefined } : {}) };
  if (style === 'DOTTED') return { dashPattern: [0, Math.max(2, unit * 2)], dashCap: 'ROUND' };
  if (strokeStyleOf(layer) === 'CUSTOM') return {};
  // A long dash and a short one, to start from.
  return { dashPattern: [Math.max(8, unit * 6), Math.max(4, unit * 2), Math.max(4, unit * 2), Math.max(4, unit * 2)], ...(wasDotted ? { dashCap: undefined } : {}) };
}

/** Reads a typed dash pattern: lengths between spaces or commas, or null when it is not one. Nothing, or only zeros, is a solid stroke. */
export function parseDashPattern(text: string): number[] | null {
  const parts = text.split(/[\s,]+/).filter((part) => part !== '');
  const lengths = parts.map(Number);
  if (lengths.length > 40 || lengths.some((length) => !Number.isFinite(length) || length < 0)) return null;
  return lengths.some((length) => length > 0) ? lengths.map((length) => Math.min(10000, length)) : [];
}

const shownPattern = (pattern: readonly number[]): string => pattern.map((length) => Math.round(length * 100) / 100).join(' ');

function DashPatternField({ value, onCommit }: { value: string | null; onCommit: (pattern: number[]) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (): void => {
    if (draft === null) return;
    const pattern = parseDashPattern(draft);
    setDraft(null);
    if (pattern && shownPattern(pattern) !== value) onCommit(pattern);
  };
  return (
    <input
      aria-label="Dash pattern"
      title="Lengths of dash, gap, dash, gap and so on"
      className="ev-field w-full min-w-0 flex-1"
      placeholder={value === null ? 'Mixed' : 'Dash gap dash gap'}
      spellCheck={false}
      value={draft ?? value ?? ''}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
        else if (event.key === 'Escape' && draft !== null) {
          event.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
}

/** Solid, dashed, dotted or a pattern of the user's own, with the lengths that go with it. */
export function DashFields({ layers }: { layers: readonly LayerNode[] }) {
  const { store } = useEditorContext();
  const setEach = (label: string, make: (layer: LayerNode) => LayerPatch): void => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const layer of layers) {
      const patch = make(layer);
      if (Object.keys(patch).length > 0) patches[layer.id] = patch;
    }
    if (Object.keys(patches).length > 0) store.getState().apply(label, (doc) => patchNodes(doc, patches));
  };
  const setDash = (dash: number | undefined, gap: number | undefined): void =>
    setEach('Change stroke dashes', (layer) => {
      const length = dash ?? layer.dashPattern[0] ?? 0;
      const space = gap ?? layer.dashPattern[1] ?? length;
      // Dots stay dots when the space between them changes.
      if (length === 0 && dash === undefined && space > 0 && strokeStyleOf(layer) === 'DOTTED') return { dashPattern: [0, space] };
      return { dashPattern: length > 0 ? [length, space > 0 ? space : length] : [] };
    });
  const style = shared(layers, strokeStyleOf);
  const pattern = shared(layers, (l) => shownPattern(l.dashPattern));
  return (
    <>
      <Row>
        <SelectField<Style> label="Stroke style" value={style} options={STYLES} onChange={(next) => setEach('Change stroke style', (layer) => strokeStylePatch(layer, next))} />
        {style !== 'SOLID' && (
          <SelectField<StrokeCap> label="Dash ends" value={shared(layers, strokeCapOf)} options={CAPS} onChange={(dashCap) => setEach('Change dash ends', (layer) => (layer.dashPattern.length > 0 ? { dashCap } : {}))} />
        )}
      </Row>
      {style === 'CUSTOM' ? (
        <DashPatternField value={pattern === MIXED ? null : pattern} onCommit={(dashPattern) => setEach('Change stroke dashes', () => ({ dashPattern }))} />
      ) : (
        <Row>
          {style !== 'DOTTED' && <NumberField label="Dash length" prefix="Dash" min={0} value={shared(layers, (l) => l.dashPattern[0] ?? 0)} onCommit={(dash) => setDash(dash, undefined)} />}
          <NumberField label="Dash gap" prefix="Gap" min={0} value={shared(layers, (l) => l.dashPattern[1] ?? l.dashPattern[0] ?? 0)} onCommit={(gap) => setDash(undefined, gap)} />
        </Row>
      )}
    </>
  );
}

/** The angle below which a sharp corner is cut off. Only for strokes with sharp corners. */
export function MiterAngleField({ layers }: { layers: readonly LayerNode[] }) {
  const { store } = useEditorContext();
  if (layers.length === 0 || layers.some((layer) => layer.strokeJoin !== 'MITER' || layer.type === 'LINE' || layer.type === 'TEXT' || layer.type === 'ELLIPSE')) return null;
  return (
    <Row>
      <NumberField
        label="Miter angle"
        prefix="Miter angle"
        suffix="°"
        min={1}
        max={180}
        value={shared(layers, (l) => l.strokeMiterAngle ?? DEFAULT_MITER_ANGLE)}
        onCommit={(strokeMiterAngle) => store.getState().apply('Change miter angle', (doc) => patchNodes(doc, Object.fromEntries(layers.map((l) => [l.id, { strokeMiterAngle }]))))}
      />
    </Row>
  );
}

type End = ArrowType | 'CAP_NONE' | 'CAP_ROUND' | 'CAP_SQUARE';

const ENDS: readonly (readonly [End, string])[] = [
  ['NONE', 'No arrow'],
  ['LINE', 'Line arrow'],
  ['TRIANGLE', 'Triangle'],
  ['TRIANGLE_REVERSED', 'Reversed triangle'],
  ['CIRCLE', 'Circle'],
  ['DIAMOND', 'Diamond'],
  ['CAP_NONE', 'Flat end'],
  ['CAP_ROUND', 'Round end'],
  ['CAP_SQUARE', 'Square end'],
];

function endOf(layer: LayerNode, at: 'start' | 'end'): End {
  if (layer.type !== 'LINE' && layer.type !== 'VECTOR') return 'NONE';
  const arrow = at === 'start' ? layer.startArrow : layer.endArrow;
  const cap = at === 'start' ? layer.startCap : layer.endCap;
  return arrow === 'NONE' && cap !== undefined ? `CAP_${cap}` : arrow;
}

/** What is at each end of lines and open paths: an arrowhead, or an end of its own. */
export function EndFields({ layers }: { layers: readonly LayerNode[] }) {
  const { store } = useEditorContext();
  const change = (at: 'start' | 'end', end: End): void => {
    const cap = end.startsWith('CAP_') ? (end.slice(4) as StrokeCap) : undefined;
    const arrow: ArrowType = cap === undefined ? (end as ArrowType) : 'NONE';
    const patch: LayerPatch = at === 'start' ? { startArrow: arrow, startCap: cap } : { endArrow: arrow, endCap: cap };
    store.getState().apply(cap === undefined ? 'Change arrowhead' : 'Change stroke end', (doc) => patchNodes(doc, Object.fromEntries(layers.map((l) => [l.id, patch]))));
  };
  return (
    <Row>
      <SelectField<End> label="Start arrow" value={shared(layers, (l) => endOf(l, 'start'))} options={ENDS} onChange={(end) => change('start', end)} />
      <SelectField<End> label="End arrow" value={shared(layers, (l) => endOf(l, 'end'))} options={ENDS} onChange={(end) => change('end', end)} />
    </Row>
  );
}
