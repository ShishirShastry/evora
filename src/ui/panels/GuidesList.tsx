import { isPage, patchNodes, type Guide } from '../../core';
import { NumberField } from '../components/Fields';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Row } from './panelParts';

/**
 * Typed and locked guides (neither is in Figma): each of the page's ruler
 * guides with its position to type, a lock, a colour of its own, and
 * buttons to add a guide at a typed position.
 */
export function GuidesList() {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const page = doc.nodes[pageId];
  if (!isPage(page)) return null;
  const write = (label: string, guides: Guide[]): void => store.getState().apply(label, (d) => patchNodes(d, { [pageId]: { guides } }));
  const change = (index: number, patch: Partial<Guide>): void =>
    write(
      'Change guide',
      page.guides.map((guide, i) => {
        if (i !== index) return guide;
        const next = { ...guide, ...patch };
        if (!next.locked) delete next.locked;
        if (!next.color) delete next.color;
        return next;
      }),
    );
  const add = (axis: Guide['axis']): void => write('Add guide', [...page.guides, { axis, position: 0 }]);
  return (
    <div className="flex flex-col gap-1" aria-label="Ruler guides">
      {page.guides.map((guide, index) => (
        <Row key={index}>
          <NumberField
            label={`Guide ${index + 1} ${guide.axis === 'X' ? 'X' : 'Y'} position`}
            prefix={guide.axis}
            value={guide.position}
            onCommit={(position) => change(index, { position })}
          />
          <input
            type="color"
            aria-label={`Guide ${index + 1} colour`}
            className="h-6 w-6 flex-none cursor-pointer border-0 bg-transparent p-0"
            value={guide.color ?? '#ff4f7b'}
            onChange={(event) => change(index, { color: event.currentTarget.value })}
          />
          <button
            type="button"
            className="ev-icon-button text-[11px]"
            aria-label={`Lock guide ${index + 1}`}
            aria-pressed={guide.locked === true}
            title={guide.locked ? 'Unlock guide' : 'Lock guide'}
            onClick={() => change(index, { locked: !guide.locked })}
          >
            {guide.locked ? '🔒︎' : '🔓︎'}
          </button>
          <button
            type="button"
            className="ev-icon-button text-[11px]"
            aria-label={`Remove guide ${index + 1}`}
            disabled={guide.locked === true}
            onClick={() => write('Remove guide', page.guides.filter((_, i) => i !== index))}
          >
            ×
          </button>
        </Row>
      ))}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <button type="button" className="ev-button flex-1 !h-7 text-[11px]" onClick={() => add('X')}>
          Add vertical guide
        </button>
        <button type="button" className="ev-button flex-1 !h-7 text-[11px]" onClick={() => add('Y')}>
          Add horizontal guide
        </button>
      </div>
    </div>
  );
}
