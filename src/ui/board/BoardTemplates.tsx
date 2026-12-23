import { useMemo, useState } from 'react';
import {
  addTemplate,
  approximateMeasurer,
  applyToPoint,
  boardFillOf,
  BOARD_TEMPLATES,
  createDocument,
  getChildIds,
  getDescendantIds,
  getPages,
  getWorldBounds,
  getWorldMatrix,
  isConnector,
  isLayer,
  isNote,
  isText,
  restoreLayout,
  unionRects,
  type BoardTemplate,
  type Paint,
} from '../../core';
import { putTemplate } from '../../state/boardTemplates';
import { useReadOnly } from '../collab/EditorChrome';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';

/** Whiteboards to start from: the button in the toolbar with its dialog, and the offer on an empty board. */

const TEMPLATE_NAMES: Readonly<Record<BoardTemplate, { label: string; about: string }>> = {
  RETROSPECTIVE: { label: 'Retrospective', about: 'Look back together, and agree on what to try' },
  BRAINSTORM: { label: 'Brainstorm', about: 'Collect many ideas, then pick a few' },
  FLOWCHART: { label: 'Flowchart', about: 'Steps, decisions and where they lead' },
  MIND_MAP: { label: 'Mind map', about: 'One topic, and everything that hangs on it' },
  KANBAN: { label: 'Kanban', about: 'Work on its way from idea to done' },
  WEEKLY_PLAN: { label: 'Weekly plan', about: 'Goals, and a column for each day' },
};

interface Mark {
  key: string;
  d: string;
  fill?: string;
  /** A connector: drawn as a line. */
  line?: boolean;
  text?: { x: number; y: number; size: number; characters: string };
}

const css = (paint: Paint | undefined): string => {
  if (paint?.type !== 'SOLID') return 'none';
  const { r, g, b } = paint.color;
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
};

/** A template in outline: what is on it as boxes and lines, and its headings. */
function sketch(template: BoardTemplate): { viewBox: string; marks: Mark[] } {
  const empty = createDocument('Template', 'WHITEBOARD');
  const pageId = getPages(empty)[0]?.id ?? '';
  const doc = restoreLayout(empty, addTemplate(empty, pageId, template, { x: 0, y: 0 }).doc, approximateMeasurer);
  const marks: Mark[] = [];
  for (const id of getDescendantIds(doc, pageId)) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    const box = getWorldBounds(doc, id);
    const d = `M${box.x} ${box.y}h${box.width}v${box.height}h${-box.width}z`;
    if (isConnector(node)) {
      const at = (p: { x: number; y: number }): string => {
        const { x, y } = applyToPoint(getWorldMatrix(doc, id), p);
        return `${x} ${y}`;
      };
      marks.push({ key: id, d: `M${node.network.vertices.map(at).join('L')}`, line: true });
    } else if (isNote(node)) {
      const fill = boardFillOf(doc, id);
      marks.push({ key: id, d, fill: fill ? css({ type: 'SOLID', color: fill, opacity: 1, visible: true }) : '#ffffff' });
    } else if (node.type === 'FRAME' && node.kind === 'SECTION') marks.push({ key: id, d, fill: css(node.fills[0]) });
    else if (isText(node) && node.fontSize >= 20 && node.fontWeight >= 600) marks.push({ key: id, d: '', text: { x: box.x, y: box.y + node.fontSize, size: node.fontSize, characters: node.characters } });
  }
  const around = unionRects(getChildIds(doc, pageId).map((id) => getWorldBounds(doc, id))) ?? { x: 0, y: 0, width: 1, height: 1 };
  return { viewBox: `${around.x - 30} ${around.y - 30} ${around.width + 60} ${around.height + 60}`, marks };
}

function Preview({ template }: { template: BoardTemplate }) {
  const { viewBox, marks } = useMemo(() => sketch(template), [template]);
  return (
    <svg viewBox={viewBox} aria-hidden="true" className="h-[120px] w-full rounded-md bg-[#f5f5f7]">
      {marks.map(({ key, d, fill, line, text }) =>
        text ? (
          <text key={key} x={text.x} y={text.y} fontSize={text.size} fontWeight={600} fill="#1e1e23" fontFamily="Inter, sans-serif">
            {text.characters}
          </text>
        ) : (
          <path key={key} d={d} fill={line ? 'none' : fill} stroke={line ? '#1e1e23' : 'rgb(0 0 0 / 0.25)'} strokeWidth={line ? 4 : 2} />
        ),
      )}
    </svg>
  );
}

function TemplatesDialog({ onClose }: { onClose: () => void }) {
  const { store } = useEditorContext();
  return (
    <Dialog title="Whiteboard templates" onClose={onClose} width={720}>
      <div className="grid grid-cols-3 gap-3">
        {BOARD_TEMPLATES.map((template) => (
          <button
            key={template}
            type="button"
            aria-label={TEMPLATE_NAMES[template].label}
            className="flex cursor-pointer flex-col gap-2 rounded-[10px] border border-line bg-transparent p-2 text-left hover:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            onClick={() => {
              onClose();
              putTemplate(store, template);
            }}
          >
            <Preview template={template} />
            <span className="text-[12px] font-semibold">{TEMPLATE_NAMES[template].label}</span>
            <span className="text-[11px] leading-snug text-dim">{TEMPLATE_NAMES[template].about}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

/** The toolbar's Templates button. */
export function TemplatesButton() {
  const readOnly = useReadOnly();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ev-icon-button !h-8 !w-8 !rounded-[9px]" aria-label="Templates" aria-haspopup="dialog" title={readOnly ? 'Templates: you can view and comment on this file' : 'Templates'} disabled={readOnly} onClick={() => setOpen(true)}>
        <Icon name="templates" />
      </button>
      {open && <TemplatesDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** On a board with nothing on it: the templates by name, until something is there or it is put away. */
export function TemplateOffer() {
  const { store } = useEditorContext();
  const readOnly = useReadOnly();
  const pageId = useEditor((s) => s.pageId);
  const empty = useEditor((s) => getChildIds(s.doc, s.pageId).length === 0);
  const [closed, setClosed] = useState<string | null>(null);
  if (!empty || readOnly || closed === pageId) return null;
  return (
    <div role="group" aria-label="Start from a template" className="ev-dock pointer-events-auto flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1 !py-1 !pl-3 !pr-1 text-[12px]">
      <span className="pr-1 text-dim">Start with</span>
      {BOARD_TEMPLATES.map((template) => (
        <button key={template} type="button" className="ev-button !h-7 !px-2.5" onClick={() => putTemplate(store, template)}>
          {TEMPLATE_NAMES[template].label}
        </button>
      ))}
      <button type="button" className="ev-icon-button !h-7 !w-7" aria-label="Start empty" title="Start empty" onClick={() => setClosed(pageId)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
