import { useState } from 'react';
import {
  addGridTrack,
  formatGridTrack,
  gridCellOf,
  gridColumns,
  gridRows,
  isGridLayout,
  parseGridTrack,
  patchNodes,
  removeGridTrack,
  setGridChild,
  setGridTrackCount,
  setGridTrackLimits,
  setGridTrackSize,
  type Document,
  type FrameNode,
  type GridAxis,
  type GridChildAlign,
  type GridChildChange,
  type GridTrackSize,
  type LayerNode,
  type NodeId,
} from '../../core';
import { NumberField } from '../components/Fields';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Row, Section, SelectField, shared } from './panelParts';
import { LimitField } from './AutoLayoutSection';

/**
 * The grid part of the Auto Layout section (layoutMode GRID): how many
 * columns and rows, each track's size typed as Figma and CSS write it
 * ("120", "1fr", "auto"), adding and removing a track, and the gaps. Every
 * control writes the frame; the layout follows in the same undo step.
 */
export function GridTracksFields({ frames }: { frames: FrameNode[] }) {
  const { store } = useEditorContext();
  const ids = frames.map((frame) => frame.id);
  const apply = (label: string, change: (doc: Document) => Document): void => store.getState().apply(label, change);
  const count = (axis: GridAxis) => shared(frames, (frame) => (axis === 'columns' ? gridColumns(frame as FrameNode) : gridRows(frame as FrameNode)).length);
  const single = frames.length === 1 ? (frames[0] as FrameNode) : null;
  return (
    <>
      <Row>
        <NumberField label="Number of columns" prefix="Cols" min={1} max={100} value={count('columns')} onCommit={(n) => apply('Change columns', (doc) => setGridTrackCount(doc, ids, 'columns', n))} />
        <NumberField label="Number of rows" prefix="Rows" min={1} max={100} value={count('rows')} onCommit={(n) => apply('Change rows', (doc) => setGridTrackCount(doc, ids, 'rows', n))} />
      </Row>
      <Row>
        <NumberField label="Gap between columns" prefix="↔" min={-10000} max={10000} value={shared(frames, (frame) => (frame as FrameNode).itemSpacing)} onCommit={(itemSpacing) => apply('Change column gap', (doc) => patchNodes(doc, Object.fromEntries(ids.map((id) => [id, { itemSpacing }]))))} />
        <NumberField label="Gap between rows" prefix="↕" min={-10000} max={10000} value={shared(frames, (frame) => (frame as FrameNode).counterAxisSpacing)} onCommit={(counterAxisSpacing) => apply('Change row gap', (doc) => patchNodes(doc, Object.fromEntries(ids.map((id) => [id, { counterAxisSpacing }]))))} />
      </Row>
      {single && <TrackList frame={single} axis="columns" />}
      {single && <TrackList frame={single} axis="rows" />}
    </>
  );
}

function TrackList({ frame, axis }: { frame: FrameNode; axis: GridAxis }) {
  const { store } = useEditorContext();
  const tracks = axis === 'columns' ? gridColumns(frame) : gridRows(frame);
  const name = axis === 'columns' ? 'Column' : 'Row';
  return (
    <div className="flex flex-col gap-1" role="group" aria-label={`${name}s`}>
      <div className="flex h-6 items-center justify-between">
        <span className="text-[11px] text-dim">{name}s</span>
        <button
          type="button"
          className="ev-icon-button !h-6 !w-6"
          aria-label={`Add ${name.toLowerCase()}`}
          title={`Add ${name.toLowerCase()}`}
          onClick={() => store.getState().apply(`Add ${name.toLowerCase()}`, (doc) => addGridTrack(doc, [frame.id], axis))}
        >
          <Icon name="plus" size={14} />
        </button>
      </div>
      {tracks.map((track, index) => (
        <div key={index} className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <span className="w-5 flex-none text-right text-[11px] text-faint">{index + 1}</span>
            <TrackField
              label={`${name} ${index + 1} size`}
              track={track}
              onCommit={(size) => store.getState().apply(`Change ${name.toLowerCase()} size`, (doc) => setGridTrackSize(doc, [frame.id], axis, index, size))}
            />
            <button
              type="button"
              className="ev-icon-button !h-6 !w-6 disabled:opacity-40"
              aria-label={`Remove ${name.toLowerCase()} ${index + 1}`}
              disabled={tracks.length <= 1}
              onClick={() => store.getState().apply(`Remove ${name.toLowerCase()}`, (doc) => removeGridTrack(doc, [frame.id], axis, index))}
            >
              <Icon name="minus" size={14} />
            </button>
          </div>
          {track.type !== 'FIXED' && (
            <div className="ml-[26px] mr-[30px] grid grid-cols-2 gap-1.5">
              <LimitField
                label={`${name} ${index + 1} minimum size`}
                prefix="Min"
                value={track.min ?? null}
                onCommit={(min) => store.getState().apply(`Change ${name.toLowerCase()} limit`, (doc) => setGridTrackLimits(doc, [frame.id], axis, index, { min }))}
              />
              <LimitField
                label={`${name} ${index + 1} maximum size`}
                prefix="Max"
                value={track.max ?? null}
                onCommit={(max) => store.getState().apply(`Change ${name.toLowerCase()} limit`, (doc) => setGridTrackLimits(doc, [frame.id], axis, index, { max }))}
              />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * A track size typed as text: "120" or "120px" fixed, "1fr" a share, "auto"
 * hugs, or with limits as CSS writes them ("minmax(80px, 1fr)",
 * "fit-content(240px)"). A plain size keeps the track's limits. Escape reverts.
 */
function TrackField({ label, track, onCommit }: { label: string; track: GridTrackSize; onCommit: (size: GridTrackSize) => void }) {
  const shown = formatGridTrack(track);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  const commit = (raw: string): void => {
    const parsed = parseGridTrack(raw);
    setEditing(false);
    if (!parsed) return setText(shown);
    const ranged = /^\s*(minmax|fit-content)\(/i.test(raw);
    const next: GridTrackSize = ranged ? parsed : { ...parsed, ...(track.min !== undefined ? { min: track.min } : {}), ...(track.max !== undefined ? { max: track.max } : {}) };
    if (next.type !== track.type || next.value !== track.value || next.min !== track.min || next.max !== track.max) onCommit(next);
  };
  return (
    <label className="ev-input-shell flex-1" title="A number of pixels, a share such as 1fr, auto to hug, or minmax(80px, 1fr)">
      <input
        aria-label={label}
        className="h-full w-full min-w-0 border-0 bg-transparent p-0 outline-none"
        spellCheck={false}
        value={editing ? text : shown}
        onFocus={(event) => {
          setText(shown);
          setEditing(true);
          event.currentTarget.select();
        }}
        onChange={(event) => setText(event.currentTarget.value)}
        onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit(event.currentTarget.value);
          else if (event.key === 'Escape') {
            setText(shown);
            setEditing(false);
          }
          event.stopPropagation();
        }}
      />
    </label>
  );
}

const ALIGNS_H: readonly (readonly [GridChildAlign, string])[] = [
  ['AUTO', 'Auto'],
  ['MIN', 'Left'],
  ['CENTER', 'Center'],
  ['MAX', 'Right'],
];
const ALIGNS_V: readonly (readonly [GridChildAlign, string])[] = [
  ['AUTO', 'Auto'],
  ['MIN', 'Top'],
  ['CENTER', 'Center'],
  ['MAX', 'Bottom'],
];

/** Whether every layer is placed by a grid it is directly in. */
export function allInGrid(doc: Document, layers: readonly LayerNode[]): boolean {
  return layers.length > 0 && layers.every((layer) => layer.layoutPositioning === 'AUTO' && isGridLayout(doc.nodes[layer.parentId]));
}

/**
 * "Grid cell" for layers placed by a grid: the cell (1-based, as on the
 * canvas), the spans, the alignment in the cell, and "Place in order", which
 * gives the cell back to the grid's own ordering.
 */
export function GridChildSection({ layers }: { layers: LayerNode[] }) {
  const { store } = useEditorContext();
  const doc = useEditor((state) => state.doc);
  const ids: NodeId[] = layers.map((layer) => layer.id);
  const change = (label: string, what: GridChildChange): void => store.getState().apply(label, (d) => setGridChild(d, ids, what));
  const cellValue = (key: 'column' | 'row') => shared(layers, (layer) => (gridCellOf(doc, layer.id)?.[key] ?? 0) + 1);
  const pinned = layers.some((layer) => layer.gridColumnAnchorIndex !== undefined || layer.gridRowAnchorIndex !== undefined);
  return (
    <Section title="Grid cell">
      <Row>
        <NumberField label="Grid column" prefix="Col" min={1} max={100} value={cellValue('column')} onCommit={(n) => change('Move to column', { column: n - 1 })} />
        <NumberField label="Grid row" prefix="Row" min={1} max={1000} value={cellValue('row')} onCommit={(n) => change('Move to row', { row: n - 1 })} />
      </Row>
      <Row>
        <NumberField label="Column span" prefix="Span" min={1} max={100} value={shared(layers, (layer) => layer.gridColumnSpan ?? 1)} onCommit={(columnSpan) => change('Change column span', { columnSpan })} />
        <NumberField label="Row span" prefix="Span" min={1} max={100} value={shared(layers, (layer) => layer.gridRowSpan ?? 1)} onCommit={(rowSpan) => change('Change row span', { rowSpan })} />
      </Row>
      <Row>
        <SelectField<GridChildAlign> label="Horizontal alignment in cell" value={shared(layers, (layer) => layer.gridChildHorizontalAlign ?? 'AUTO')} options={ALIGNS_H} onChange={(horizontalAlign) => change('Align in cell', { horizontalAlign })} />
        <SelectField<GridChildAlign> label="Vertical alignment in cell" value={shared(layers, (layer) => layer.gridChildVerticalAlign ?? 'AUTO')} options={ALIGNS_V} onChange={(verticalAlign) => change('Align in cell', { verticalAlign })} />
      </Row>
      {pinned && (
        <button type="button" className="ev-button !h-7 self-start !px-2.5 text-[11px]" onClick={() => change('Place in order', { column: null })}>
          Place in order
        </button>
      )}
    </Section>
  );
}

