import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { approximateMeasurer, codeConnectFor, CODE_TARGET_LABELS, CODE_TARGETS, isInstance, isLayer, playgroundComponent, playgroundDocument, propsOf, setOf, type CodeTarget, type Document, type NodeId } from '../../core';
import { getBrowserMeasurer } from '../../engine/text/measure';
import type { Size, Viewport } from '../../engine/viewport';
import { createEditorStore } from '../../state/editorStore';
import { Icon } from '../components/Icon';
import { useModalFocus } from '../components/useModalFocus';
import { EditorContext, useEditorContext } from '../editor/EditorContext';
import { VersionCanvas, zoomToLayer } from '../versions/VersionCanvas';
import { ShownLinks } from './ComponentExtras';
import { innerInstances, InstanceControls } from './ComponentSections';
import { setDevSettings, useDevSettings } from './devSettings';
import { CodeBlock, codeFor, EMPTY, svgOfLayer } from './inspectParts';

/**
 * The component playground: a component's variants and properties to try,
 * with the picture and the code following. It works on a copy of the
 * document held by an editor store of its own, so the controls are those of
 * the Design tab while the file, and who may change it, have no part in it.
 */
export function Playground({ id, onClose }: { id: NodeId; onClose: () => void }) {
  const context = useEditorContext();
  // The file as it was when the playground was opened.
  const [file] = useState<Document>(() => context.store.getState().doc);
  const [round, setRound] = useState(0);
  const start = useMemo(() => {
    void round;
    const measurer = getBrowserMeasurer() ?? approximateMeasurer;
    const made = playgroundDocument(file, id, measurer);
    if (!made) return null;
    const store = createEditorStore(made.doc, { pageId: made.pageId }, { measurer });
    store.getState().setSelection([made.instanceId]);
    return { ...made, store, value: { ...context, store } };
    // Made once for what was opened, and again by Reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, id, round]);
  if (!start) return null;
  const name = playgroundName(file, id);
  return createPortal(
    <EditorContext.Provider value={start.value}>
      <PlaygroundView key={round} name={name} store={start.store} pageId={start.pageId} instanceId={start.instanceId} onReset={() => setRound(round + 1)} onClose={onClose} />
    </EditorContext.Provider>,
    document.body,
  );
}

function playgroundName(doc: Document, id: NodeId): string {
  const component = playgroundComponent(doc, id);
  return component ? (setOf(doc, component.id) ?? component).name : 'Component';
}

/** Whether there is anything to try on an instance: more than one variant, or a property. */
function hasControls(doc: Document, instanceId: NodeId): boolean {
  const component = playgroundComponent(doc, instanceId);
  return component !== null && (setOf(doc, component.id) !== null || propsOf(doc, component.id).length > 0);
}

function PlaygroundView({ name, store, pageId, instanceId, onReset, onClose }: { name: string; store: ReturnType<typeof createEditorStore>; pageId: NodeId; instanceId: NodeId; onReset: () => void; onClose: () => void }) {
  const { images } = useEditorContext();
  const doc = useStore(store, (s) => s.doc);
  const { target, options } = useDevSettings();
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const box = useRef<HTMLDivElement>(null);
  useModalFocus(box, onClose);
  const instance = doc.nodes[instanceId];

  // Zoomed to the instance at first, and again when it becomes another size.
  const fitted = useRef('');
  useEffect(() => {
    if (!isLayer(instance) || size.width === 0) return;
    const key = `${instance.width}x${instance.height}:${size.width}x${size.height}`;
    if (fitted.current === key) return;
    const next = zoomToLayer(doc, instanceId, size);
    if (next) {
      fitted.current = key;
      setViewport(next);
    }
  }, [doc, instance, instanceId, size]);

  const code = useMemo(() => codeFor(doc, instanceId, target, true, options, (layerId) => svgOfLayer(doc, layerId)), [doc, instanceId, target, options]);
  const mapped = useMemo(() => codeConnectFor(doc, instanceId), [doc, instanceId]);
  const inner = useMemo(() => innerInstances(doc, instanceId), [doc, instanceId]);
  if (!isInstance(instance)) return null;
  const controls = [<InstanceControls key={instance.id} store={store} doc={doc} instance={instance} />, ...inner.map((each) => <InstanceControls key={each.id} store={store} doc={doc} instance={each} heading={each.name} />)];
  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label={`Playground: ${name}`} className="fixed inset-0 z-50 flex flex-col gap-1.5 bg-bg p-1.5 text-ink">
      <header className="ev-panel flex flex-none flex-wrap items-center gap-2.5 px-3 py-2">
        <button type="button" className="ev-button !gap-1" onClick={onClose}>
          <Icon name="chevronLeft" size={14} />
          Back
        </button>
        <h2 className="ev-section-title mr-1 min-w-0 truncate text-[12.5px]">{name}</h2>
        <span className="flex-1 text-[11px] text-faint">Try its variants and properties. The file is not changed.</span>
        <button type="button" className="ev-button" onClick={onReset}>
          Start again
        </button>
      </header>
      <div className="flex min-h-0 flex-1 gap-1.5 max-md:flex-col">
        <section aria-label="Preview" className="ev-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <VersionCanvas
            doc={doc}
            pageId={pageId}
            images={images}
            viewport={viewport}
            onViewport={(next, at) => {
              setViewport(next);
              setSize(at);
            }}
            label={`${name} as it is set`}
            className="min-h-0 flex-1 bg-bg"
          />
        </section>
        <aside aria-label="Playground settings" className="ev-panel flex w-80 flex-none flex-col overflow-y-auto max-md:h-[50%] max-md:w-auto">
          <section aria-label="Properties to try" className="flex flex-col gap-2 border-b border-line px-3 py-2.5">
            <h3 className="ev-section-title">Properties</h3>
            <ShownLinks doc={doc} instance={instance} />
            {hasControls(doc, instanceId) || inner.length > 0 ? controls : <p className={EMPTY}>This component has no variants or properties.</p>}
          </section>
          {mapped && (
            <section aria-label="Component in code" className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5">
              <h3 className="ev-section-title">Component in code</h3>
              <CodeBlock label="Component code in the playground" code={mapped.code} />
            </section>
          )}
          <section aria-label="Code" className="flex flex-col gap-1.5 px-3 py-2.5">
            <h3 className="ev-section-title">Code</h3>
            <select aria-label="Code language" className="ev-field" value={target} onChange={(event) => setDevSettings({ target: event.currentTarget.value as CodeTarget })}>
              {CODE_TARGETS.map((entry) => (
                <option key={entry} value={entry}>
                  {CODE_TARGET_LABELS[entry]}
                </option>
              ))}
            </select>
            <CodeBlock label={`${CODE_TARGET_LABELS[target]} code in the playground`} code={code} />
          </section>
        </aside>
      </div>
    </div>
  );
}
