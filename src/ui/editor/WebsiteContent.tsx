import { useEffect, useRef, useState } from 'react';
import { addCollection, addItem, bindLayer, canRepeat, canShow, changeCollection, changeItem, createId, getDescendantIds, isLayer, repeatLayer, SITE_FIELDS, templateOf, type LayerNode, type NodeId, type SiteCollection, type SiteField, type SiteItem, type SiteSettings } from '../../core';
import { importImageFiles } from '../../state/images';
import { useEditor, useEditorContext } from './EditorContext';
import { LineField, Row } from './WebsiteFields';

/**
 * The content of a website in its dialog: collections and their items, the
 * layers repeated for them, and which layer shows which field.
 */

type Change = (label: string, next: (settings: SiteSettings) => SiteSettings) => void;

const FIELD_NAMES: Record<SiteField, string> = { title: 'Title', date: 'Date', text: 'Text', picture: 'Picture' };

const today = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export function WebsiteContent({ settings, readOnly, change }: { settings: SiteSettings; readOnly: boolean; change: Change }) {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const collections = settings.collections ?? [];
  const selected = selection.length === 1 ? (selection[0] as NodeId) : null;
  const repeatable = selected !== null && canRepeat(doc, selected);
  const lists = (settings.lists ?? []).filter((list) => isLayer(doc.nodes[list.layer]));
  const nameOf = (id: NodeId): string => (doc.nodes[id] as LayerNode | undefined)?.name ?? '';
  const templates = settings.pages.filter((page) => templateOf(settings, page));

  return (
    <section aria-label="Content" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="m-0 flex-1 text-[12px] font-semibold">Content</h3>
        {!readOnly && (
          <button type="button" className="ev-button" onClick={() => change('Add collection', (s) => addCollection(s, createId(), collections.length === 0 ? 'Blog' : `Collection ${collections.length + 1}`))}>
            New collection
          </button>
        )}
      </div>
      {collections.length === 0 && <p className="m-0 text-[11px] text-faint">A collection holds items such as blog posts. A frame can be the page of each item, and a layer can be repeated to list them.</p>}
      {collections.map((collection) => (
        <Collection key={collection.id} collection={collection} readOnly={readOnly} change={change} />
      ))}

      {collections.length > 0 && (
        <>
          <h4 className="m-0 mt-1 text-[12px] font-medium">Lists</h4>
          {lists.map((list) => (
            <div key={list.layer} className="flex flex-col gap-1.5 rounded-[8px] border border-line p-2.5">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">
                  {nameOf(list.layer)} <span className="text-faint">for each item of {collections.find((collection) => collection.id === list.collection)?.name}</span>
                </span>
                {!readOnly && (
                  <button type="button" className="ev-button" aria-label={`Stop repeating ${nameOf(list.layer)}`} onClick={() => change('Stop repeating layer', (s) => repeatLayer(s, doc, list.layer, null))}>
                    Stop repeating
                  </button>
                )}
              </div>
              <Bindings roots={[list.layer]} settings={settings} readOnly={readOnly} change={change} />
            </div>
          ))}
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2">
              {collections.map((collection) => (
                <button key={collection.id} type="button" className="ev-button" disabled={!repeatable} onClick={() => selected && change('Repeat layer for items', (s) => repeatLayer(s, doc, selected, collection.id))}>
                  Repeat {repeatable && selected ? `“${nameOf(selected)}”` : 'the selected layer'} for {collection.name || 'the collection'}
                </button>
              ))}
            </div>
          )}
          {!repeatable && lists.length === 0 && <p className="m-0 text-[11px] text-faint">To list the items on a page, select one layer in an Auto Layout frame before opening this window. Each item becomes a copy of it that opens the item’s page.</p>}
          {templates.map((page) => (
            <div key={page.path} className="flex flex-col gap-1.5 rounded-[8px] border border-line p-2.5">
              <span className="truncate">
                {page.title || page.path} <span className="text-faint">is the page of each item</span>
              </span>
              <Bindings roots={page.frames} settings={settings} readOnly={readOnly} change={change} />
            </div>
          ))}
        </>
      )}
    </section>
  );
}

/** The most layers listed to choose what they show. */
const MOST_LAYERS = 60;

/** What the texts and pictures in some layers show of an item. */
function Bindings({ roots, settings, readOnly, change }: { roots: readonly NodeId[]; settings: SiteSettings; readOnly: boolean; change: Change }) {
  const doc = useEditor((s) => s.doc);
  const bound = new Map((settings.bindings ?? []).map((binding) => [binding.layer, binding.field]));
  const layers = roots
    .filter((id) => doc.nodes[id])
    .flatMap((id) => [id, ...getDescendantIds(doc, id)])
    .map((id) => doc.nodes[id])
    .filter((node): node is LayerNode => isLayer(node) && node.visible && (node.type === 'TEXT' || bound.has(node.id) || node.fills.some((paint) => paint.type === 'IMAGE') || (node.type === 'RECTANGLE' && node.fills.length > 0)));
  return (
    <>
      {layers.slice(0, MOST_LAYERS).map((node) => (
        <label key={node.id} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-dim">{node.name}</span>
          <span className="w-36 flex-none">
            <select
              aria-label={`${node.name} shows`}
              className="ev-field"
              disabled={readOnly}
              value={bound.get(node.id) ?? ''}
              onChange={(event) => {
                const field = (event.currentTarget.value || null) as SiteField | null;
                change('Change what a layer shows', (s) => bindLayer(s, node.id, field));
              }}
            >
              <option value="">As designed</option>
              {SITE_FIELDS.filter((field) => canShow(node, field)).map((field) => (
                <option key={field} value={field}>
                  {FIELD_NAMES[field]}
                </option>
              ))}
            </select>
          </span>
        </label>
      ))}
    </>
  );
}

function Collection({ collection, readOnly, change }: { collection: SiteCollection; readOnly: boolean; change: Change }) {
  const [open, setOpen] = useState<string | null>(null);
  const edit = (label: string, next: (collection: SiteCollection) => SiteCollection): void => change(label, (s) => changeCollection(s, collection.id, next));
  return (
    <div role="group" aria-label={`Collection ${collection.name}`} className="flex flex-col gap-2 rounded-[8px] border border-line p-2.5">
      <Row label="Name">
        <LineField label="Collection name" value={collection.name} maxLength={200} disabled={readOnly} onCommit={(name) => edit('Rename collection', (c) => ({ ...c, name }))} />
        {!readOnly && (
          <button type="button" className="ev-button" onClick={() => change('Delete collection', (s) => changeCollection(s, collection.id, null))}>
            Delete collection
          </button>
        )}
      </Row>
      {collection.items.map((item) => (
        <div key={item.id} className="flex flex-col gap-2 border-t border-line pt-2">
          <button type="button" aria-expanded={open === item.id} className="flex w-full items-center gap-2 border-0 bg-transparent p-0 text-left text-[12px] text-ink" onClick={() => setOpen(open === item.id ? null : item.id)}>
            <span className="min-w-0 flex-1 truncate">{item.title || 'Untitled'}</span>
            <span className="text-faint">{item.date}</span>
          </button>
          {open === item.id && (
            <Item
              item={item}
              readOnly={readOnly}
              onChange={(patch) => edit('Edit item', (c) => changeItem(c, item.id, patch))}
              onDelete={() => edit('Delete item', (c) => ({ ...c, items: c.items.filter((other) => other.id !== item.id) }))}
            />
          )}
        </div>
      ))}
      {!readOnly && (
        <div>
          <button
            type="button"
            className="ev-button"
            onClick={() => {
              const id = createId();
              edit('Add item', (c) => addItem(c, id, `Item ${c.items.length + 1}`, today()));
              setOpen(id);
            }}
          >
            Add item
          </button>
        </div>
      )}
    </div>
  );
}

function Item({ item, readOnly, onChange, onDelete }: { item: SiteItem; readOnly: boolean; onChange: (patch: Partial<SiteItem>) => void; onDelete: () => void }) {
  const { store, storage, images } = useEditorContext();
  const asset = useEditor((s) => (item.picture ? s.doc.assets[item.picture] : undefined));
  const [text, setText] = useState(item.text);
  useEffect(() => setText(item.text), [item.text]);
  const file = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState(false);
  const choose = async (files: FileList | null): Promise<void> => {
    const chosen = files?.[0];
    if (!chosen) return;
    const { imported } = await importImageFiles(storage, images, [chosen]);
    const picture = imported[0];
    setProblem(!picture);
    if (!picture) return;
    store.getState().addAssets({ [picture.hash]: picture.info });
    onChange({ picture: picture.hash });
  };
  return (
    <>
      <Row label="Title">
        <LineField label="Item title" value={item.title} maxLength={200} disabled={readOnly} onCommit={(title) => onChange({ title })} />
      </Row>
      <Row label="Address">
        <LineField label="Item address" value={item.slug} maxLength={50} disabled={readOnly} onCommit={(slug) => onChange({ slug })} />
      </Row>
      <Row label="Date">
        <input type="date" aria-label="Item date" className="ev-field min-w-0 flex-1" value={item.date} disabled={readOnly} onChange={(event) => onChange({ date: event.currentTarget.value })} />
      </Row>
      <Row label="Picture">
        <span className={`min-w-0 flex-1 truncate ${problem ? 'text-danger' : 'text-dim'}`}>{problem ? 'That picture could not be read.' : (asset?.name ?? 'None')}</span>
        <input
          ref={file}
          type="file"
          aria-label="Item picture"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          onChange={(event) => {
            void choose(event.currentTarget.files);
            event.currentTarget.value = '';
          }}
        />
        {!readOnly && item.picture && (
          <button type="button" className="ev-button" onClick={() => onChange({ picture: '' })}>
            Remove picture
          </button>
        )}
        {!readOnly && (
          <button type="button" className="ev-button" onClick={() => file.current?.click()}>
            Choose picture…
          </button>
        )}
      </Row>
      <textarea
        aria-label="Item text"
        className="w-full resize-y rounded-[8px] border border-line bg-field p-2 text-[12px] leading-[1.5] text-ink outline-none focus:border-accent"
        rows={5}
        maxLength={20000}
        value={text}
        placeholder="Text"
        readOnly={readOnly}
        onChange={(event) => setText(event.currentTarget.value)}
        onBlur={() => {
          if (text !== item.text) onChange({ text });
        }}
      />
      {!readOnly && (
        <div className="flex justify-end">
          <button type="button" className="ev-button" onClick={onDelete}>
            Delete item
          </button>
        </div>
      )}
    </>
  );
}
