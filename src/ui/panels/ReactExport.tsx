import { useState } from 'react';
import { isLayer, type NodeId, type ReactStyling } from '../../core';
import { useEditorContext } from '../editor/EditorContext';
import { exportEnvironment, saveReact } from '../editor/exporting';
import { useDevSettings } from './devSettings';
import { Row } from './panelParts';

/** Saves a layer as a React component: one `.tsx` file, or a ZIP archive when it needs more than that. */
export function ReactExport({ id }: { id: NodeId }) {
  const { store, storage, images } = useEditorContext();
  const { target, options } = useDevSettings();
  const [chosen, setChosen] = useState<ReactStyling | null>(null);
  const [state, setState] = useState<{ busy: boolean; done: string; notes: string[] }>({ busy: false, done: '', notes: [] });
  // The way it is styled follows the language in the Inspect tab until one is chosen here.
  const styling = chosen ?? (target === 'REACT' || target === 'TAILWIND' ? 'TAILWIND' : 'CSS');
  const save = async (): Promise<void> => {
    const { doc } = store.getState();
    if (state.busy || !isLayer(doc.nodes[id])) return;
    setState({ busy: true, done: '', notes: [] });
    try {
      const { message, notes } = await saveReact(doc, id, styling, options, exportEnvironment(storage, images));
      setState({ busy: false, done: message, notes });
    } catch (error) {
      setState({ busy: false, done: error instanceof Error ? error.message : 'The React code could not be made.', notes: [] });
    }
  };
  return (
    <div role="group" aria-label="React code" className="flex flex-col gap-1.5">
      <Row>
        <select aria-label="React styling" className="ev-field min-w-0 flex-1" value={styling} onChange={(event) => setChosen(event.currentTarget.value as ReactStyling)}>
          <option value="CSS">CSS file</option>
          <option value="TAILWIND">Tailwind</option>
        </select>
        <button type="button" className="ev-button !h-7 min-w-0 flex-1 !px-2" title="A .tsx file with typed props, with its components, styles and pictures" disabled={state.busy} onClick={() => void save()}>
          <span className="min-w-0 truncate">{state.busy ? 'Saving…' : 'Save as React'}</span>
        </button>
      </Row>
      {state.done && (
        <div role="status" aria-label="React code result" className="flex flex-col gap-1 text-[11px] text-dim">
          <span>{state.done}</span>
          {state.notes.length > 0 && (
            <ul className="m-0 pl-4">
              {state.notes.map((entry) => (
                <li key={entry}>{entry}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
