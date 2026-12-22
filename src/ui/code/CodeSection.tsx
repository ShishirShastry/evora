import { useStore } from 'zustand';
import type { NodeId } from '../../core';
import { codeRuns, openCodeLayer, startCode, stopCode } from '../../state/codeLayers';
import { useCopyRestricted } from '../collab/useSharing';
import { useEditor } from '../editor/EditorContext';
import { Section } from '../panels/panelParts';

/** The Design tab's section for a code layer: its code, and running it on the canvas. */
export function CodeSection({ id }: { id: NodeId }) {
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const restricted = useCopyRestricted();
  const running = useStore(codeRuns, (state) => state.running.has(id));
  return (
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
    </Section>
  );
}
