import { useState } from 'react';
import {
  arrangeVariants,
  defaultVariant,
  listOverrides,
  patchNodes,
  pushOverridesToMain,
  canPushToMain,
  resetOverrides,
  resetPropValue,
  resolveVariantConflicts,
  safeUrl,
  setDefaultVariant,
  setOf,
  setPropDefault,
  setPropDescription,
  setPropPreferred,
  setSlotSettings,
  variantConflicts,
  variantsOf,
  listComponents,
  type ComponentProp,
  type DocLink,
  type Document,
  type FrameNode,
  type NodeId,
} from '../../core';
import type { EditorStore } from '../../state/editorStore';
import { hasMarkdown, Markdown } from './Markdown';
import { Row } from './panelParts';

/**
 * The parts of the component sections that go beyond the basics: the list
 * of an instance's overrides with a reset (and push) per row, documentation
 * links, a component property's default, description and preferred values,
 * and a set's conflicts, default variant and matrix layout.
 */

const CAPTION = 'text-[11px] font-medium text-dim';
const KEY = 'ev-button !h-7 flex-auto !px-3';
const SMALL = 'ev-button !h-6 flex-none !px-2 !text-[11px]';

/** The words for an overridden property, as the Design panel names it. */
const KEY_NAMES: Record<string, string> = {
  fills: 'Fill',
  strokes: 'Stroke',
  strokeWeight: 'Stroke weight',
  effects: 'Effects',
  opacity: 'Opacity',
  visible: 'Visibility',
  characters: 'Text',
  name: 'Name',
  cornerRadius: 'Corner radius',
  cornerRadii: 'Corner radii',
  componentId: 'Instance',
  fontSize: 'Font size',
  fontFamily: 'Font',
  fontWeight: 'Font weight',
  itemSpacing: 'Gap',
  paddingLeft: 'Padding left',
  paddingRight: 'Padding right',
  paddingTop: 'Padding top',
  paddingBottom: 'Padding bottom',
  textAutoResize: 'Text resizing',
  layoutGrids: 'Layout grids',
  overrides: 'Changes inside',
  propValues: 'Properties inside',
};
const keyName = (key: string): string => KEY_NAMES[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

/** A short picture of a value: a colour swatch for a solid paint, else words. */
function ValueShown({ value }: { value: unknown }) {
  if (Array.isArray(value) && value.length > 0 && (value[0] as { type?: string }).type === 'SOLID') {
    const { r, g, b } = (value[0] as { color: { r: number; g: number; b: number } }).color;
    return <span aria-hidden="true" className="inline-block h-3 w-3 flex-none rounded-[3px] shadow-[var(--ev-sunk)]" style={{ background: `rgb(${r * 255}, ${g * 255}, ${b * 255})` }} />;
  }
  const text = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : Array.isArray(value) ? `${value.length} item${value.length === 1 ? '' : 's'}` : value == null ? '—' : '…';
  return <span className="max-w-[5rem] truncate">{text}</span>;
}

/**
 * The overrides of an instance (or, with `layerId`, of one layer in it): one
 * row per property with the component's value and the instance's, reset per
 * row, reset all, and push to the main component. Figma has the per-property
 * reset in a menu but shows no list.
 */
export function InstanceOverrides({ store, doc, instance, layerId }: { store: EditorStore; doc: Document; instance: FrameNode; layerId?: NodeId }) {
  const { entries, props } = listOverrides(doc, instance.id);
  const shown = layerId ? entries.filter((entry) => entry.layerId === layerId) : entries;
  const shownProps = layerId ? [] : props;
  if (shown.length === 0 && shownProps.length === 0) return null;
  const apply = (label: string, change: (d: Document) => Document): void => store.getState().apply(label, change);
  const pushable = !layerId && canPushToMain(doc, instance.id);
  return (
    <div role="group" aria-label="Overrides" className="flex flex-col gap-1 pt-1">
      <span className={CAPTION}>{layerId ? 'Changed here' : 'Overrides'}</span>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        {shown.map((entry) => (
          <li key={`${entry.sourceId}:${entry.key}`} className="flex min-h-6 items-center gap-1.5 text-[11px]">
            <span aria-hidden="true" className="h-1.5 w-1.5 flex-none rounded-full bg-accent" />
            <span className="min-w-0 flex-1 truncate" title={`${entry.layerName}: ${keyName(entry.key)}`}>
              {layerId ? keyName(entry.key) : `${entry.layerName} · ${keyName(entry.key)}`}
            </span>
            <span className="flex items-center gap-1 text-dim" title="The component’s value, then this instance’s">
              <ValueShown value={entry.mainValue} />→<ValueShown value={entry.value} />
            </span>
            <button type="button" className={SMALL} aria-label={`Reset ${keyName(entry.key)} of ${entry.layerName}`} onClick={() => apply('Reset override', (d) => resetOverrides(d, entry.layerId, [entry.key]))}>
              Reset
            </button>
            {!layerId && pushable && entry.sourceId !== instance.componentId && (
              <button type="button" className={SMALL} aria-label={`Push ${entry.layerName} to main component`} title="Push this layer’s changes to the main component" onClick={() => apply('Push changes to main component', (d) => pushOverridesToMain(d, instance.id, [entry.sourceId]))}>
                Push
              </button>
            )}
          </li>
        ))}
        {shownProps.map((prop) => (
          <li key={prop.propId} className="flex min-h-6 items-center gap-1.5 text-[11px]">
            <span aria-hidden="true" className="h-1.5 w-1.5 flex-none rounded-full bg-accent" />
            <span className="min-w-0 flex-1 truncate">Property · {prop.name}</span>
            <ValueShown value={prop.value} />
            <button type="button" className={SMALL} aria-label={`Reset property ${prop.name}`} onClick={() => apply('Reset property', (d) => resetPropValue(d, [instance.id], prop.propId))}>
              Reset
            </button>
          </li>
        ))}
      </ul>
      {layerId && (
        <div className="flex">
          <button type="button" className={KEY} onClick={() => apply('Reset override', (d) => resetOverrides(d, layerId))}>
            Reset all changes to this layer
          </button>
        </div>
      )}
    </div>
  );
}

/** The description of a component or a set: typed as Markdown, and shown as it will read where it uses any. */
export function DescriptionEditor({ store, owner }: { store: EditorStore; owner: FrameNode }) {
  return (
    <>
      <textarea
        aria-label="Component description"
        // The field's own height and padding are those of a one-line field, so a box of text sets its own over them.
        className="ev-field !h-16 resize-y !py-1.5 placeholder:text-faint"
        placeholder="Description (Markdown)"
        spellCheck={false}
        defaultValue={owner.description}
        key={`${owner.id}:${owner.description}`}
        onBlur={(event) => {
          const description = event.currentTarget.value;
          if (description !== owner.description) store.getState().apply('Change component description', (d) => patchNodes(d, { [owner.id]: { description } }));
        }}
        onKeyDown={(event) => event.stopPropagation()}
      />
      {hasMarkdown(owner.description) && (
        <div role="note" aria-label="The description as it reads" className="rounded-[var(--ev-radius)] bg-field px-2.5 py-2 text-[11px] text-dim shadow-[var(--ev-sunk)]">
          <Markdown text={owner.description} className="flex flex-col gap-1 break-words leading-[1.45]" />
        </div>
      )}
    </>
  );
}

/** The documentation links of a component or set, and whether it is published: edited on the component. */
export function LinksEditor({ store, owner }: { store: EditorStore; owner: FrameNode }) {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const links = owner.docLinks ?? [];
  const apply = (label: string, change: (d: Document) => Document): void => store.getState().apply(label, change);
  const save = (next: DocLink[]): void => apply('Change documentation links', (d) => patchNodes(d, { [owner.id]: { docLinks: next } }));
  return (
    <div role="group" aria-label="Documentation links" className="flex flex-col gap-1.5 pt-1">
      <span className={CAPTION}>Documentation</span>
      {links.map((link, index) => (
        <Row key={`${index}:${link.url}`}>
          <span className="min-w-0 flex-1 truncate text-[11px]" title={link.url}>
            {link.title || link.url}
          </span>
          <button type="button" className={SMALL} aria-label={`Remove link ${link.title || link.url}`} onClick={() => save(links.filter((_, i) => i !== index))}>
            Remove
          </button>
        </Row>
      ))}
      <Row>
        <input aria-label="Link title" className="ev-field w-20 flex-none placeholder:text-faint" placeholder="Title" value={title} onChange={(e) => setTitle(e.currentTarget.value)} onKeyDown={(e) => e.stopPropagation()} />
        <input aria-label="Link address" className="ev-field min-w-0 flex-1 placeholder:text-faint" placeholder="https://" value={url} onChange={(e) => setUrl(e.currentTarget.value)} onKeyDown={(e) => e.stopPropagation()} />
        <button
          type="button"
          className={SMALL}
          aria-label="Add link"
          disabled={safeUrl(url.trim()) === null}
          onClick={() => {
            save([...links, { title: title.trim(), url: url.trim() }]);
            setTitle('');
            setUrl('');
          }}
        >
          Add
        </button>
      </Row>
      <label className="flex min-h-6 cursor-pointer select-none items-center gap-2 text-[11px]">
        <input
          type="checkbox"
          className="h-3.5 w-3.5 accent-[var(--ev-accent)]"
          aria-label="Hide when publishing"
          checked={owner.hiddenFromPublishing === true}
          onChange={(event) => {
            const on = event.currentTarget.checked;
            apply('Hide when publishing', (d) => patchNodes(d, { [owner.id]: { hiddenFromPublishing: on } }));
          }}
        />
        Hide when publishing
      </label>
    </div>
  );
}

/** What an instance's component says about itself: its description and documentation links (Figma shows one link; any number here). */
export function ShownLinks({ doc, instance }: { doc: Document; instance: FrameNode }) {
  if (!instance.componentId) return null;
  const component = doc.nodes[instance.componentId] as FrameNode | undefined;
  if (!component) return null;
  const set = setOf(doc, component.id);
  const description = [set?.description, component.description].filter(Boolean).join('\n');
  const links = [...(set?.docLinks ?? []), ...(component.docLinks ?? [])].filter((link) => safeUrl(link.url) !== null);
  if (!description && links.length === 0) return null;
  return (
    <div role="note" aria-label="About this component" className="flex flex-col gap-1 text-[11px] text-dim">
      {description && <Markdown text={description} className="flex flex-col gap-1 break-words leading-[1.45]" />}
      {links.map((link, index) => (
        <a key={index} href={safeUrl(link.url) as string} target="_blank" rel="noreferrer noopener" className="truncate text-accent">
          {link.title || link.url}
        </a>
      ))}
    </div>
  );
}

/** A property's default value, description and (for an instance swap) preferred values. */
export function PropExtras({ store, owner, prop }: { store: EditorStore; owner: FrameNode; prop: ComponentProp }) {
  const apply = (label: string, change: (d: Document) => Document): void => store.getState().apply(label, change);
  const doc = store.getState().doc;
  return (
    <div className="flex flex-col gap-1 pl-2">
      {/* A slot's default is the content of its frame in the main component. */}
      {prop.type !== 'SLOT' && (
      <Row>
        <span className="w-14 flex-none text-[11px] text-dim">Default</span>
        {prop.type === 'BOOLEAN' ? (
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-[var(--ev-accent)]"
            aria-label={`Default of ${prop.name}`}
            checked={prop.defaultValue !== false}
            onChange={(event) => {
              const on = event.currentTarget.checked;
              apply('Change property default', (d) => setPropDefault(d, owner.id, prop.id, on));
            }}
          />
        ) : prop.type === 'TEXT' ? (
          <input
            aria-label={`Default of ${prop.name}`}
            className="ev-field min-w-0 flex-1"
            defaultValue={typeof prop.defaultValue === 'string' ? prop.defaultValue : ''}
            key={String(prop.defaultValue)}
            onBlur={(event) => {
              const value = event.currentTarget.value;
              if (value !== prop.defaultValue) apply('Change property default', (d) => setPropDefault(d, owner.id, prop.id, value));
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              event.stopPropagation();
            }}
          />
        ) : (
          <select aria-label={`Default of ${prop.name}`} className="ev-field min-w-0 flex-1" value={typeof prop.defaultValue === 'string' ? prop.defaultValue : ''} onChange={(event) => {
            const value = event.currentTarget.value;
            if (value) apply('Change property default', (d) => setPropDefault(d, owner.id, prop.id, value));
          }}>
            <option value="">As bound</option>
            {listComponents(doc).map((component) => (
              <option key={component.id} value={component.id}>
                {component.name}
              </option>
            ))}
          </select>
        )}
      </Row>
      )}
      <input
        aria-label={`Description of ${prop.name}`}
        className="ev-field placeholder:text-faint"
        placeholder="Description"
        defaultValue={prop.description ?? ''}
        key={`d:${prop.description ?? ''}`}
        onBlur={(event) => {
          const value = event.currentTarget.value;
          if (value !== (prop.description ?? '')) apply('Change property description', (d) => setPropDescription(d, owner.id, prop.id, value));
        }}
        onKeyDown={(event) => event.stopPropagation()}
      />
      {(prop.type === 'INSTANCE_SWAP' || prop.type === 'SLOT') && (
        <input
          aria-label={`Preferred values of ${prop.name}`}
          className="ev-field placeholder:text-faint"
          placeholder="Preferred: names or patterns, e.g. Icons/*"
          title="Comma-separated component names or patterns with *. New components that match qualify by themselves."
          defaultValue={(prop.preferred ?? []).map((entry) => (doc.nodes[entry] as FrameNode | undefined)?.name ?? entry).join(', ')}
          key={`p:${(prop.preferred ?? []).join(',')}`}
          onBlur={(event) => {
            const list = event.currentTarget.value.split(',').map((entry) => entry.trim()).filter(Boolean);
            // A plain name is kept as the ID of the component of that name, where there is one.
            const resolved = list.map((entry) => (entry.includes('*') ? entry : (listComponents(doc).find((component) => component.name === entry)?.id ?? entry)));
            apply('Change preferred values', (d) => setPropPreferred(d, owner.id, prop.id, resolved));
          }}
          onKeyDown={(event) => event.stopPropagation()}
        />
      )}
      {prop.type === 'SLOT' && <SlotSettingsFields store={store} owner={owner} prop={prop} />}
    </div>
  );
}

/** A slot's settings (Figma's): the fewest and most layers it should hold, and "Only allow preferred instances". */
function SlotSettingsFields({ store, owner, prop }: { store: EditorStore; owner: FrameNode; prop: ComponentProp }) {
  const apply = (change: (d: Document) => Document): void => store.getState().apply('Change slot settings', change);
  const limit = (key: 'minChildren' | 'maxChildren', label: string) => (
    <input
      aria-label={`${label} layers in ${prop.name}`}
      className="ev-field min-w-0 flex-1 placeholder:text-faint"
      inputMode="numeric"
      placeholder={label}
      defaultValue={prop[key] === undefined ? '' : String(prop[key])}
      key={`${key}:${prop[key] ?? ''}`}
      onBlur={(event) => {
        const text = event.currentTarget.value.trim();
        const value = text === '' ? null : Number(text);
        if (value !== null && !Number.isFinite(value)) return;
        apply((d) => setSlotSettings(d, owner.id, prop.id, { [key]: value }));
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        event.stopPropagation();
      }}
    />
  );
  return (
    <>
      <Row>
        <span className="w-14 flex-none text-[11px] text-dim">Layers</span>
        {limit('minChildren', 'Min')}
        {limit('maxChildren', 'Max')}
      </Row>
      <label className="flex items-center gap-2 text-[11px] text-dim">
        <input
          type="checkbox"
          className="h-3.5 w-3.5 accent-[var(--ev-accent)]"
          aria-label={`Only allow preferred instances in ${prop.name}`}
          checked={prop.allowPreferredValuesOnly === true}
          onChange={(event) => {
            const on = event.currentTarget.checked;
            apply((d) => setSlotSettings(d, owner.id, prop.id, { allowPreferredValuesOnly: on }));
          }}
        />
        Only allow preferred instances
      </label>
    </>
  );
}

/** A set's clashes (with a fix), its default variant, and its layout as a matrix. */
export function SetTools({ store, doc, set }: { store: EditorStore; doc: Document; set: FrameNode }) {
  const apply = (label: string, change: (d: Document) => Document): void => store.getState().apply(label, change);
  const conflicts = variantConflicts(doc, set.id);
  const chosen = defaultVariant(doc, set.id);
  return (
    <div className="flex flex-col gap-2 pt-1">
      {conflicts.length > 0 && (
        <div role="alert" className="flex flex-col gap-1.5 rounded-[var(--ev-radius)] bg-field px-2.5 py-2 text-[11px] leading-[1.45] text-dim shadow-[var(--ev-sunk)]">
          {conflicts.map((conflict, index) => (
            <span key={index}>{conflict.kind === 'duplicate' ? `${conflict.ids.length} variants have the same values: ${conflict.label}.` : `A variant has no value for ${conflict.label}.`}</span>
          ))}
          <button type="button" className={KEY} onClick={() => apply('Fix variant conflicts', (d) => resolveVariantConflicts(d, set.id))}>
            Fix conflicts
          </button>
        </div>
      )}
      <Row>
        <span className="w-20 flex-none text-dim">Default</span>
        <select aria-label="Default variant" className="ev-field min-w-0 flex-1" value={chosen?.id ?? ''} onChange={(event) => {
          const id = event.currentTarget.value;
          apply('Set default variant', (d) => setDefaultVariant(d, set.id, id));
        }}>
          {variantsOf(doc, set.id).map((variant) => (
            <option key={variant.id} value={variant.id}>
              {variant.name}
            </option>
          ))}
        </select>
      </Row>
      <div className="flex">
        <button type="button" className={KEY} onClick={() => apply('Arrange variants', (d) => arrangeVariants(d, set.id))}>
          Arrange as matrix
        </button>
      </div>
    </div>
  );
}
