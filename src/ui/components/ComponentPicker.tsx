import { useEffect, useMemo, useRef, useState } from 'react';
import { getDescendantIds, searchComponents, swapInstances, isInstance, type ComponentChoice, type ComponentProp, type Document, type NodeId } from '../../core';
import { svgOf } from '../../engine/export/export';
import { COMPONENT_DRAG_TYPE } from '../../state/componentActions';
import { insertInstance } from '../../state/commands';
import { exportEnvironment } from '../editor/exporting';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { Dialog } from './Dialog';
import { withoutMarkdown } from '../panels/Markdown';
import { Icon } from './Icon';

/** Pictures of components, by the document they were drawn from and the component: made once, when first shown. */
const pictures = new WeakMap<Document, Map<NodeId, Promise<string | null>>>();

/** A small picture of a component, drawn from its SVG export. Nothing is shown until it is ready, or if it cannot be drawn. */
export function ComponentThumbnail({ doc, id, size = 36 }: { doc: Document; id: NodeId; size?: number }) {
  const { storage, images } = useEditorContext();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    let byDoc = pictures.get(doc);
    if (!byDoc) {
      byDoc = new Map();
      pictures.set(doc, byDoc);
    }
    let pending = byDoc.get(id);
    if (!pending) {
      pending = svgOf(doc, id, exportEnvironment(storage, images))
        .then((svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)
        .catch(() => null);
      byDoc.set(id, pending);
    }
    void pending.then((url) => current && setSrc(url));
    return () => {
      current = false;
    };
  }, [doc, id, storage, images]);
  return (
    <span aria-hidden="true" className="flex flex-none items-center justify-center overflow-hidden rounded-[6px] bg-field shadow-[var(--ev-sunk)]" style={{ width: size, height: size }}>
      {src ? <img alt="" src={src} className="max-h-full max-w-full object-contain" draggable={false} /> : <span className="flex text-accent"><Icon name="component" size={12} /></span>}
    </span>
  );
}

/** Pictures for the Components list, by component: redrawn only when the component or something in it changed. */
const listPictures = new Map<NodeId, { parts: unknown[]; url: Promise<string | null> }>();

/** The nodes a component's picture is drawn from: it and everything in it. */
export function pictureParts(doc: Document, id: NodeId): unknown[] {
  return [doc.nodes[id], ...getDescendantIds(doc, id).map((childId) => doc.nodes[childId])];
}

/** Whether a component's picture must be drawn again: something in it is not what it was drawn from. */
export function pictureStale(parts: readonly unknown[], now: readonly unknown[]): boolean {
  return parts.length !== now.length || parts.some((part, index) => part !== now[index]);
}

/**
 * A component's picture in the Components list (Figma's asset thumbnails):
 * drawn from its SVG export a moment after it last changed, and kept while
 * nothing in it changes, however much the rest of the file does.
 */
export function ComponentListThumbnail({ doc, id, size = 20, backdrop = 'bg-field' }: { doc: Document; id: NodeId; size?: number; backdrop?: string }) {
  const { storage, images } = useEditorContext();
  const [src, setSrc] = useState<string | null>(null);
  const parts = pictureParts(doc, id);
  const cached = listPictures.get(id);
  const stale = !cached || pictureStale(cached.parts, parts);
  useEffect(() => {
    let current = true;
    const show = (entry: { url: Promise<string | null> }): void => void entry.url.then((url) => current && setSrc(url));
    const kept = listPictures.get(id);
    if (kept && !stale) {
      show(kept);
      return () => {
        current = false;
      };
    }
    if (kept) show(kept);
    const timer = setTimeout(() => {
      const entry = { parts, url: svgOf(doc, id, exportEnvironment(storage, images)).then((svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`).catch(() => null) };
      listPictures.set(id, entry);
      show(entry);
    }, kept ? 400 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // Drawn again only when the component itself changed (`stale`), not on every change to the file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, stale, storage, images]);
  return (
    <span aria-hidden="true" data-thumbnail={src ? 'ready' : 'pending'} className={`flex flex-none items-center justify-center overflow-hidden rounded-[4px] ${backdrop}`} style={{ width: size, height: size }}>
      {src ? <img alt="" src={src} className="max-h-full max-w-full object-contain" draggable={false} /> : <span className="flex text-accent"><Icon name="component" size={12} /></span>}
    </span>
  );
}

/** How many components the picker lists at first, and how many more each time its end comes near. */
const ROWS_AT_ONCE = 60;

export interface ComponentPickerProps {
  mode: 'insert' | 'swap';
  onClose: () => void;
  /** For choosing a value of an instance swap property: its preferred values come first, and the choice is handed back. */
  prop?: ComponentProp;
  onPick?: (componentId: NodeId) => void;
}

/**
 * The component picker: search (fuzzy, with short forms such as "btn"),
 * groups (Preferred, Related, then folders), pictures of each component, a
 * grid or a list, and the keyboard (arrows, Enter, Escape). It inserts an
 * instance (Shift+I), swaps the selected instances, or picks a property's
 * value. A row can also be dragged onto the canvas.
 */
export function ComponentPicker({ mode, onClose, prop, onPick }: ComponentPickerProps) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const [query, setQuery] = useState('');
  const [grid, setGrid] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const instances = mode === 'swap' ? selection.filter((id) => isInstance(doc.nodes[id])) : [];
  const current = instances.length > 0 ? ((doc.nodes[instances[0] as NodeId] as { componentId: NodeId | null }).componentId ?? null) : null;
  const groups = useMemo(() => searchComponents(doc, query, { current, prop, exclude: instances }), [doc, query, current, prop, instances.join(',')]);
  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  // A long list is made as far as it is scrolled: each row has a picture that has to be drawn.
  const [made, setMade] = useState(ROWS_AT_ONCE);
  const until = Math.max(made, active + ROWS_AT_ONCE);
  let index = -1;

  const choose = (choice: ComponentChoice): void => {
    if (onPick) onPick(choice.id);
    else if (mode === 'swap') store.getState().apply('Swap instance', (d) => swapInstances(d, instances, choice.id));
    else insertInstance(store, choice.id);
    onClose();
  };

  return (
    <Dialog title={onPick ? 'Choose a component' : mode === 'swap' ? 'Swap instance' : 'Insert component'} onClose={onClose} width={520}>
      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <input
            aria-label="Search components to pick"
            className="ev-field min-w-0 flex-1 placeholder:text-faint"
            placeholder="Search, e.g. btn primary"
            autoFocus
            data-autofocus
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setActive(0);
              setMade(ROWS_AT_ONCE);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((n) => Math.min(flat.length - 1, n + 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((n) => Math.max(0, n - 1));
              } else if (event.key === 'Enter' && flat[active]) {
                event.preventDefault();
                choose(flat[active] as ComponentChoice);
              } else if (event.key === 'Escape') onClose();
            }}
          />
          <button type="button" className="ev-button !h-7 !px-3" aria-pressed={grid} onClick={() => setGrid((on) => !on)}>
            {grid ? 'List' : 'Grid'}
          </button>
        </div>
        <div
          ref={listRef}
          role="listbox"
          aria-label="Components to pick"
          className="max-h-[50vh] overflow-y-auto"
          onScroll={(event) => {
            const list = event.currentTarget;
            if (until < flat.length && list.scrollTop + list.clientHeight * 3 > list.scrollHeight) setMade(until + ROWS_AT_ONCE);
          }}
        >
          {flat.length === 0 && <p className="m-0 px-2 py-3 text-center text-faint">No component matches</p>}
          {groups.map((group) => index + 1 >= until ? null : (
            <div key={group.group} role="group" aria-label={group.group}>
              <div className="px-1 pb-1 pt-2 text-[11px] font-medium text-dim">{group.group}</div>
              <div className={grid ? 'grid grid-cols-4 gap-2' : 'flex flex-col'}>
                {group.items.map((item) => {
                  const at = ++index;
                  if (at >= until) return null;
                  const on = at === active;
                  return (
                    <div
                      key={item.id}
                      role="option"
                      aria-selected={on}
                      aria-label={item.setName ? `${item.path} (${item.setName})` : item.path}
                      title={[item.path, withoutMarkdown(item.description)].filter(Boolean).join('\n')}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData(COMPONENT_DRAG_TYPE, item.id);
                        event.dataTransfer.effectAllowed = 'copy';
                      }}
                      onMouseEnter={() => setActive(at)}
                      onClick={() => choose(item)}
                      className={`flex cursor-default items-center gap-2 rounded-md px-1.5 py-1 ${grid ? 'flex-col text-center' : ''} ${on ? 'bg-selected' : 'hover:bg-hover'}`}
                    >
                      <ComponentThumbnail doc={doc} id={item.id} size={grid ? 72 : 32} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{item.setName ?? item.name}</span>
                        {!grid && item.description && <span className="block truncate text-[11px] text-faint">{withoutMarkdown(item.description)}</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
