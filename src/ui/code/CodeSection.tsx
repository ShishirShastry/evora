import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { codeOf, codePropsOf, componentProps, instanceOf, isLayer, readComponent, type CodeProp, type CodePropValue, type Document, type NodeId } from '../../core';
import { codeRuns, openCodeLayer, savePropPicture, startCode, stopCode, wasChosen, withCodeProp } from '../../state/codeLayers';
import type { HistoryMark } from '../../state/editorStore';
import { importImageFiles } from '../../state/images';
import { useCopyRestricted } from '../collab/useSharing';
import { ColorField } from '../components/ColorField';
import { hexToRgb, NumberField, rgbToHex } from '../components/Fields';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { applyLive, Row, Section } from '../panels/panelParts';
import { CommitInput } from '../panels/TokenSections';
import { captureCode } from './capture';

/** The Design tab's section for a code layer: its code, and running it on the canvas; for a React component, also its props. */
export function CodeSection({ id }: { id: NodeId }) {
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const restricted = useCopyRestricted();
  const running = useStore(codeRuns, (state) => state.running.has(id));
  const code = codeOf(doc.nodes[id]);
  const error = code?.react ? readComponent(code.js).error : null;
  return (
    <>
      <Section title="Code">
        <div className="flex gap-2">
          {!restricted && (
            <button type="button" className="ev-button flex-1" onClick={() => openCodeLayer(id)}>
              {readOnly ? 'View code…' : 'Edit code…'}
            </button>
          )}
          <button type="button" className="ev-button flex-1" onClick={() => (running ? stopCode(id) : startCode(doc, id))}>
            {running ? 'Stop' : 'Run'}
          </button>
        </div>
        {error && (
          <p role="alert" className="m-0 text-[11px] text-danger">
            {`Line ${error.line}: ${error.message}`}
          </p>
        )}
      </Section>
      {componentProps(code).length > 0 && <PropsSection key={id} id={id} />}
    </>
  );
}

/** What the component is given: a field for each of its props. */
function PropsSection({ id }: { id: NodeId }) {
  const { store, storage, images } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const node = doc.nodes[id];
  const code = codeOf(node);
  const values = codePropsOf(node, code);
  const before = useRef<HistoryMark | null>(null);
  const [asked, setAsked] = useState(0);
  const owner = instanceOf(doc, id);
  const own = isLayer(node) && node.sourceId !== null ? (owner?.overrides[node.sourceId]?.codeProps as Record<string, unknown> | undefined) : undefined;

  // The picture follows a little later, by running the component once unseen: only when someone here chose to run this code.
  useEffect(() => {
    if (asked === 0) return;
    const timer = setTimeout(() => {
      const now = store.getState().doc.nodes[id];
      const code = codeOf(now);
      const mark = before.current;
      before.current = null;
      if (!isLayer(now) || !code || !mark || !wasChosen(code)) return;
      const props = codePropsOf(now, code);
      void (async () => {
        const bytes = await captureCode(code, now, { props });
        if (!bytes) return;
        const { imported } = await importImageFiles(storage, images, [new File([bytes as unknown as BlobPart], 'Code.png', { type: 'image/png' })]);
        if (imported[0]) savePropPicture(store, id, { code, props }, { hash: imported[0].hash, info: imported[0].info }, mark);
      })();
    }, 300);
    return () => clearTimeout(timer);
  }, [asked, id, store, storage, images]);

  const set = (name: string, value: CodePropValue | undefined, phase: 'live' | 'commit' = 'commit'): void => {
    if (!store.getState().gesture) before.current = store.getState().historyMark();
    applyLive(store, 'Change prop', phase, (d: Document) => withCodeProp(d, id, name, value));
    if (phase === 'commit') setAsked((count) => count + 1);
  };

  return (
    <Section title="Props">
      <fieldset disabled={readOnly} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        {componentProps(code).map((prop) => {
          const bound = isLayer(node) ? doc.variables[node.boundVariables[`codeProps.${prop.name}`] ?? ''] : undefined;
          const isSet = own ? Object.hasOwn(own, prop.name) : !owner && prop.name in values;
          return (
            <Row key={prop.name}>
              <span className="w-20 flex-none truncate text-dim" title={bound ? `${prop.name}: ${bound.name}` : prop.name}>
                {prop.name}
              </span>
              <PropField label={`Prop ${prop.name}`} prop={prop} value={values[prop.name]} onChange={(value, phase) => set(prop.name, value, phase)} />
              {isSet && !bound && (
                <button type="button" className="ev-icon-button !h-6 !w-6 flex-none" aria-label={`Reset prop ${prop.name}`} title={owner ? 'Reset to the main component' : 'Reset to the default'} onClick={() => set(prop.name, undefined)}>
                  ↺
                </button>
              )}
            </Row>
          );
        })}
      </fieldset>
    </Section>
  );
}

function PropField({ label, prop, value, onChange }: { label: string; prop: CodeProp; value: CodePropValue | undefined; onChange: (value: CodePropValue, phase?: 'live' | 'commit') => void }) {
  const shown = value ?? prop.fallback;
  if (prop.kind === 'boolean') return <input type="checkbox" className="h-3.5 w-3.5 flex-none accent-[var(--ev-accent)]" aria-label={label} checked={shown === true} onChange={(event) => onChange(event.currentTarget.checked)} />;
  if (prop.kind === 'number') {
    return (
      <div className="min-w-0 flex-1">
        <NumberField label={label} value={typeof shown === 'number' ? shown : 0} onCommit={(next) => onChange(next)} />
      </div>
    );
  }
  if (prop.kind === 'color') {
    return (
      <div className="min-w-0 flex-1">
        <ColorField label={label} value={hexToRgb(typeof shown === 'string' ? shown.slice(0, 7) : '') ?? { r: 0, g: 0, b: 0 }} onChange={(color, phase) => onChange(`#${rgbToHex(color).replace('#', '').toLowerCase()}`, phase)} />
      </div>
    );
  }
  if (prop.kind === 'choice') {
    return (
      <select aria-label={label} className="ev-field min-w-0 flex-1" value={typeof shown === 'string' ? shown : ''} onChange={(event) => onChange(event.currentTarget.value)}>
        {shown === undefined && <option value="" disabled hidden />}
        {(prop.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  return <CommitInput label={label} value={typeof shown === 'string' ? shown : ''} onCommit={(next) => onChange(next)} />;
}
