import { setMaxLines, setTextTruncation, type TextNode, type TextTruncation } from '../../core';
import { MIXED, NumberField } from '../components/Fields';
import { useEditorContext } from '../editor/EditorContext';
import { Row, shared } from './panelParts';

/**
 * Text truncation and max lines, in the Text section: how text that does not
 * fit is cut short (at its end, as Figma, or in its middle, for file names),
 * and the most lines it shows (0 for no limit).
 */
export function TextFitRow({ layers }: { layers: TextNode[] }) {
  const { store } = useEditorContext();
  const ids = layers.map((layer) => layer.id);
  const truncation = shared(layers, (l) => (l as TextNode).textTruncation ?? 'DISABLED');
  const lines = shared(layers, (l) => (l as TextNode).maxLines ?? 0);
  return (
    <Row>
      <select
        aria-label="Truncate text"
        className="ev-field flex-1"
        value={truncation}
        onChange={(event) => {
          const value = event.currentTarget.value as TextTruncation;
          store.getState().apply('Change truncation', (doc) => setTextTruncation(doc, ids, value));
        }}
      >
        {truncation === MIXED && <option value={MIXED}>Mixed</option>}
        <option value="DISABLED">No truncation</option>
        <option value="ENDING">Truncate end…</option>
        <option value="MIDDLE">Truncate middle…</option>
      </select>
      <div className="w-[96px] flex-none" title="Most lines shown (0 for no limit)">
        <NumberField
          label="Max lines"
          prefix="Lines"
          min={0}
          max={10000}
          value={lines}
          onCommit={(value) => store.getState().apply('Change max lines', (doc) => setMaxLines(doc, ids, value >= 1 ? value : null))}
        />
      </div>
    </Row>
  );
}
