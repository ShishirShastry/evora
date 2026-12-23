import { useEffect, useMemo, useRef, useState } from 'react';
import {
  approximateMeasurer,
  DEV_STATUSES,
  FOCUS_WIDTHS,
  focusModeChoices,
  focusPreviewDocument,
  getPageIdOf,
  handoffChanges,
  inheritedHandoff,
  isLayer,
  setDevStatus,
  CODE_TARGET_LABELS,
  type DevStatus,
  type NodeId,
} from '../../core';
import { useModalFocus } from '../components/useModalFocus';
import { getBrowserMeasurer } from '../../engine/text/measure';
import type { Size, Viewport } from '../../engine/viewport';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { CURRENT, HANDOFF, versionsActions } from '../versions/state';
import { VersionCanvas, zoomToLayer } from '../versions/VersionCanvas';
import { useDevSettings } from './devSettings';
import { codeFor, CodeBlock, STATUS_LABELS } from './inspectParts';
import { Markdown } from './Markdown';
import { CommitInput } from './TokenSections';
import { dateLocale } from '../../i18n/translate';

/**
 * Focus view (Developer Mode): one frame, or one layer marked for
 * development, on its own: its status and note, its notes, what changed
 * since it was marked ready, and its code. The frame can be tried at other
 * widths and in other variable modes (light and dark, say) without changing
 * the file: what is shown is a copy laid out again (`focusPreviewDocument`).
 * "Compare changes" opens the version comparison for this frame alone.
 */
export function FocusView({ id, onClose }: { id: NodeId; onClose: () => void }) {
  const { store, images } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const settings = useDevSettings();
  const [width, setWidth] = useState<number | null>(null);
  const [modes, setModes] = useState<Record<string, string>>({});
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const layer = doc.nodes[id];
  const pageId = getPageIdOf(doc, id);
  const preview = useMemo(() => focusPreviewDocument(doc, id, { width, modes }, getBrowserMeasurer() ?? approximateMeasurer), [doc, id, width, modes]);
  const choices = useMemo(() => focusModeChoices(doc, id), [doc, id]);
  const changes = useMemo(() => handoffChanges(doc, id), [doc, id]);
  const inherited = useMemo(() => inheritedHandoff(doc, id), [doc, id]);
  const code = useMemo(() => (isLayer(preview.nodes[id]) ? codeFor(preview, id, settings.target, true, settings.options) : ''), [preview, id, settings.target, settings.options]);

  // Zoomed to the frame when there is a size, and again when it is tried at another width.
  const fitted = useRef<string>('');
  useEffect(() => {
    const key = `${width ?? 'own'}:${size.width}x${size.height}`;
    if (size.width === 0 || fitted.current === key) return;
    const next = zoomToLayer(preview, id, size);
    if (next) {
      fitted.current = key;
      setViewport(next);
    }
  }, [preview, id, size, width]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const box = useRef<HTMLDivElement>(null);
  useModalFocus(box);

  if (!isLayer(layer) || !pageId) return null;
  const handoff = layer.devHandoff;
  const setStatus = (status: DevStatus, note?: string): void => store.getState().apply('Change development status', (d) => setDevStatus(d, [id], status, { note: note ?? (status === layer.devStatus ? handoff?.note : '') }));
  const notes = [...inherited.annotations, ...layer.annotations];
  const shownWidth = width ?? layer.width;
  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label={`Focus view: ${layer.name}`} className="fixed inset-0 z-50 flex flex-col gap-1.5 bg-bg p-1.5">
      <header className="ev-panel flex flex-none flex-wrap items-center gap-2.5 px-3 py-2">
        <button type="button" className="ev-button !gap-1" onClick={onClose}>
          <Icon name="chevronLeft" size={14} />
          Back
        </button>
        <h2 className="ev-section-title mr-1 min-w-0 truncate text-[12.5px]">{layer.name}</h2>
        <select aria-label="Development status" className="ev-field h-7 w-48 px-2" value={layer.devStatus} onChange={(event) => setStatus(event.currentTarget.value as DevStatus)}>
          {DEV_STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </select>
        <span className="flex-1" />
        <button type="button" className="ev-button" onClick={() => versionsActions.openCompare(handoff?.snapshot ? HANDOFF : null, CURRENT, id)}>
          Compare changes
        </button>
        <button
          type="button"
          className="ev-button"
          onClick={() => {
            store.getState().setPage(pageId);
            store.getState().setSelection([id]);
            onClose();
          }}
        >
          Inspect on page
        </button>
      </header>
      <div className="flex min-h-0 flex-1 gap-1.5 max-md:flex-col">
        <section aria-label="Preview" className="ev-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-3 py-1.5">
            <span className="text-dim">Width</span>
            <div role="group" aria-label="Try at a width" className="flex flex-wrap gap-1">
              <button type="button" aria-pressed={width === null} className={`ev-button !h-6 !px-2 text-[11px] ${width === null ? '' : 'opacity-70'}`} onClick={() => setWidth(null)}>
                Its own ({Math.round(layer.width)})
              </button>
              {FOCUS_WIDTHS.map((entry) => (
                <button key={entry.label} type="button" aria-pressed={width === entry.width} className={`ev-button !h-6 !px-2 text-[11px] ${width === entry.width ? '' : 'opacity-70'}`} onClick={() => setWidth(entry.width)}>
                  {entry.label} {entry.width}
                </button>
              ))}
            </div>
            <input
              aria-label="Preview width"
              type="number"
              min={1}
              className="ev-field h-6 w-20"
              key={shownWidth}
              defaultValue={Math.round(shownWidth)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter') setWidth(Number(event.currentTarget.value) || null);
              }}
              onBlur={(event) => {
                const value = Number(event.currentTarget.value);
                if (value > 0 && value !== Math.round(shownWidth)) setWidth(value);
              }}
            />
            {choices.map((choice) => (
              <label key={choice.collectionId} className="flex items-center gap-1.5">
                <span className="text-dim">{choice.name}</span>
                <select aria-label={`Mode of ${choice.name}`} className="ev-field h-6 px-2" value={modes[choice.collectionId] ?? choice.current ?? ''} onChange={(event) => setModes({ ...modes, [choice.collectionId]: event.currentTarget.value })}>
                  {choice.modes.map((mode) => (
                    <option key={mode.id} value={mode.id}>
                      {mode.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {(width !== null || Object.keys(modes).length > 0) && <span className="text-[11px] text-faint">A preview: the file is not changed.</span>}
          </div>
          <VersionCanvas
            doc={preview}
            pageId={pageId}
            images={images}
            viewport={viewport}
            onViewport={(next, at) => {
              setViewport(next);
              setSize(at);
            }}
            label={`${layer.name} at ${Math.round(shownWidth)} wide`}
            className="min-h-0 flex-1 bg-bg"
          />
        </section>
        <aside aria-label="Details" className="ev-panel flex w-80 flex-none flex-col overflow-y-auto max-md:h-[40%] max-md:w-auto">
          <section aria-label="Status" className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5">
            <h3 className="ev-section-title">Status</h3>
            {layer.devStatus === 'NONE' ? (
              <p className="m-0 text-faint">Not marked for development.</p>
            ) : (
              <>
                <CommitInput label="Status note" value={handoff?.note ?? ''} className="w-full" placeholder="A note with the status" onCommit={(text) => setStatus(layer.devStatus, text)} />
                {handoff?.markedAt && (
                  <p className="m-0 text-faint">
                    Marked {new Date(handoff.markedAt).toLocaleString(dateLocale())}
                    {handoff.markedBy ? ` by ${handoff.markedBy}` : ''}.
                  </p>
                )}
              </>
            )}
          </section>
          <section aria-label="Notes" className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5">
            <h3 className="ev-section-title">Notes</h3>
            {notes.length === 0 && <p className="m-0 text-faint">No annotations.</p>}
            <ol className="m-0 flex list-none flex-col gap-1 p-0">
              {notes.map((annotation, index) => (
                <li key={annotation.id} className="flex gap-2">
                  <span className="flex-none tabular-nums text-dim">{index + 1}.</span>
                  <Markdown text={annotation.text} className="min-w-0 flex-1 break-words" />
                </li>
              ))}
            </ol>
          </section>
          <section aria-label="Changes since marked ready" className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5">
            <h3 className="ev-section-title">Changes since marked ready</h3>
            {!changes ? (
              <p className="m-0 text-faint">Not marked ready, so there is nothing to compare with. Use “Compare changes” for versions.</p>
            ) : changes.changes.length === 0 ? (
              <p className="m-0 text-faint">Nothing has changed since it was marked ready.</p>
            ) : (
              <ul aria-label="Changed layers" className="m-0 flex list-none flex-col gap-1 p-0">
                {changes.changes.map((change) => (
                  <li key={change.id} className="flex flex-col">
                    <span>
                      <span className="mr-1.5 text-[10.5px] font-semibold uppercase text-dim">{change.kind}</span>
                      {change.name}
                    </span>
                    {change.props.map((prop) => (
                      <span key={prop.prop} className="break-words text-[11px] text-dim">
                        {prop.prop}: {prop.before} → {prop.after}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-label="Code" className="flex flex-col gap-1.5 px-3 py-2.5">
            <h3 className="ev-section-title">Code ({CODE_TARGET_LABELS[settings.target]})</h3>
            <CodeBlock label={`${CODE_TARGET_LABELS[settings.target]} code in the focus view`} code={code} />
            {width !== null && <p className="m-0 text-[11px] text-faint">Written for the preview at {Math.round(shownWidth)} wide.</p>}
          </section>
        </aside>
      </div>
    </div>
  );
}

/** Mounted once by the editor: the focus view of the layer the store says is open in it. */
export function FocusMount() {
  const { store } = useEditorContext();
  const focusId = useEditor((s) => s.focusId);
  if (focusId === null) return null;
  return <FocusView id={focusId} onClose={() => store.getState().setFocus(null)} />;
}
