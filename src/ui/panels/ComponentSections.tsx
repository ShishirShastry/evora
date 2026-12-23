import { useMemo, useRef, useState } from 'react';
import { ComponentListThumbnail, ComponentPicker } from '../components/ComponentPicker';
import { COMPONENT_DRAG_TYPE } from '../../state/componentActions';
import { DescriptionEditor, InstanceOverrides, LinksEditor, PropExtras, SetTools, ShownLinks } from './ComponentExtras';
import {
  addComponentProp,
  addVariant,
  addVariantProperty,
  bindProp,
  canBind,
  canMakeSlot,
  getAncestorIds,
  getChildIds,
  getPageIdOf,
  instanceOf,
  instancePropValue,
  isBooleanVariant,
  booleanVariantValue,
  isPreferred,
  moveComponentProp,
  isComponent,
  isInstance,
  isLayer,
  libraryOf,
  listComponents,
  patchNodes,
  propertyOwner,
  propsOf,
  removeComponentProp,
  removeVariantProperty,
  renameComponentProp,
  renameVariantProperty,
  setInstanceProp,
  setInstanceVariant,
  setOf,
  setVariantValue,
  slotOf as slotOfLayer,
  canRestoreComponent,
  canWrapInSlot,
  changedIds,
  countInstances,
  deletedMainOf,
  swapInstances,
  variantOptions,
  type ComponentProp,
  type DesignNode,
  type ComponentPropType,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
} from '../../core';
import { getCommand, insertInstance, type Command } from '../../state/commands';
import type { EditorStore } from '../../state/editorStore';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext, useRunCommand } from '../editor/EditorContext';
import { withoutMarkdown } from './Markdown';
import { Row, Section } from './panelParts';
import { Adorned } from './TokenSections';
import { MakeSlotButton, SlotControl, SlotLayerSection } from './SlotControls';
import { DeletedComponentsList } from './DeletedComponents';
import { visibleRows } from './LayersPanel';

/** Display only: a short caption over a group of fields. */
const CAPTION = 'text-[11px] font-medium text-dim';
/** Display only: a checkbox with its words beside it, as one target. */
const CHECK_ROW = 'flex min-h-6 cursor-pointer select-none items-center gap-2';
const CHECKBOX = 'h-3.5 w-3.5 flex-none cursor-pointer accent-[var(--ev-accent)]';
/** Display only: a raised key, as wide as its words or wider; keys that do not fit beside each other go onto the next line. */
const KEY = 'ev-button !h-7 flex-auto !px-3';
/** Display only: a line of keys, which wraps rather than squeezing their words. */
const KEYS = 'flex flex-wrap gap-2';

/** Display only: a magnifying glass for the search field. */
function SearchMark() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10.5 10.5 13.5 13.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** A button that runs one of the application's commands, named and switched off as the command says. */
function CommandButton({ id }: { id: string }) {
  const run = useRunCommand();
  const state = useEditor((s) => s);
  const command = getCommand(id) as Command;
  return (
    <button
      type="button"
      className={KEY}
      title={command.shortcut ? `${command.label} (${command.shortcut})` : command.label}
      disabled={command.enabled ? !command.enabled(state) : false}
      onClick={() => run(command)}
    >
      {command.label}
    </button>
  );
}

/** A line of text that changes the document when it is left or Enter is pressed, and not while it is typed. */
function TextCommit({ label, value, onCommit, placeholder }: { label: string; value: string; onCommit: (value: string) => void; placeholder?: string }) {
  return (
    <input
      aria-label={label}
      className="ev-field min-w-0 flex-1 placeholder:text-faint"
      spellCheck={false}
      placeholder={placeholder}
      defaultValue={value}
      // A new value from the document replaces what is shown.
      key={value}
      onBlur={(event) => {
        if (event.currentTarget.value !== value) onCommit(event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        event.stopPropagation();
      }}
    />
  );
}

const TYPE_NAMES: Record<ComponentPropType, string> = { BOOLEAN: 'Boolean', TEXT: 'Text', INSTANCE_SWAP: 'Instance swap', SLOT: 'Slot' };

/** The properties defined on a component or a component set: each can be renamed or removed, and new ones added. */
function PropertiesEditor({ store, owner }: { store: EditorStore; owner: FrameNode }) {
  const apply = (label: string, change: (doc: Document) => Document): void => store.getState().apply(label, change);
  return (
    <div role="group" aria-label="Component properties" className="flex flex-col gap-2 pt-1">
      <span className={CAPTION}>Properties</span>
      {owner.componentProps.length === 0 && <p className="m-0 text-[11px] text-faint">No properties</p>}
      {owner.componentProps.map((prop, index) => (
        <div key={prop.id} className="flex flex-col gap-1">
        <Row>
          <TextCommit label={`Name of property ${prop.name}`} value={prop.name} onCommit={(name) => apply('Rename property', (doc) => renameComponentProp(doc, owner.id, prop.id, name))} />
          <span className="w-20 flex-none truncate text-[11px] text-dim">{TYPE_NAMES[prop.type]}</span>
          <button
            type="button"
            className="ev-icon-button !h-6 !w-6"
            aria-label={`Move property ${prop.name} up`}
            title="Move up"
            disabled={index === 0}
            onClick={() => apply('Reorder properties', (doc) => moveComponentProp(doc, owner.id, prop.id, index - 1))}
          >
            ↑
          </button>
          <button
            type="button"
            className="ev-icon-button !h-6 !w-6"
            aria-label={`Remove property ${prop.name}`}
            title="Remove"
            onClick={() => apply('Remove property', (doc) => removeComponentProp(doc, owner.id, prop.id))}
          >
            <Icon name="minus" size={13} />
          </button>
        </Row>
        <PropExtras store={store} owner={owner} prop={prop} />
        </div>
      ))}
      <div className="flex flex-wrap gap-1.5">
        {(['BOOLEAN', 'TEXT', 'INSTANCE_SWAP', 'SLOT'] as const).map((type) => (
          <button
            key={type}
            type="button"
            className="ev-button !h-7 flex-auto !px-2 !text-[11px]"
            aria-label={`Add ${TYPE_NAMES[type].toLowerCase()} property`}
            onClick={() => apply('Add property', (doc) => addComponentProp(doc, owner.id, type)?.doc ?? doc)}
          >
            + {TYPE_NAMES[type]}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * What an instance can set of its component: which variant it shows, when
 * its component is one of a set, and a control for each of the component's
 * properties.
 */
export function InstanceControls({ store, doc, instance, heading }: { store: EditorStore; doc: Document; instance: FrameNode; heading?: string }) {
  const [dropped, setDropped] = useState(0);
  const [picking, setPicking] = useState<ComponentProp | null>(null);
  const componentId = instance.componentId;
  if (componentId === null) return null;
  const component = doc.nodes[componentId];
  const set = setOf(doc, componentId);
  const properties = propsOf(doc, componentId);
  const options = set ? variantOptions(doc, set.id) : [];
  if (options.length === 0 && properties.length === 0) return null;
  const apply = (label: string, change: (d: Document) => Document): void => store.getState().apply(label, change);
  const named = (name: string): string => (heading ? `${heading}: ${name}` : name);
  return (
    <div role="group" aria-label={heading ? `Properties of ${heading}` : 'Instance properties'} className={`flex flex-col gap-2 ${heading ? 'pt-1' : ''}`}>
      {heading && <span className={`${CAPTION} truncate`}>{heading}</span>}
      {isComponent(component) &&
        options.map((option) =>
          isBooleanVariant(option.values) ? (
            // A true/false variant property is a toggle, as in Figma.
            <label key={option.name} className={CHECK_ROW}>
              <input
                type="checkbox"
                className={CHECKBOX}
                aria-label={named(`Variant ${option.name}`)}
                checked={booleanVariantValue(option.values, true) === component.variantProps[option.name]}
                onChange={(event) => {
                  const value = booleanVariantValue(option.values, event.currentTarget.checked);
                  const report = { dropped: 0 };
                  apply('Change variant', (d) => setInstanceVariant(d, [instance.id], option.name, value, report));
                  setDropped(report.dropped);
                }}
              />
              {option.name}
            </label>
          ) : (
          <Row key={option.name}>
            <span className="w-20 flex-none truncate text-dim" title={option.name}>
              {option.name}
            </span>
            <select
              aria-label={named(`Variant ${option.name}`)}
              className="ev-field min-w-0 flex-1"
              value={component.variantProps[option.name] ?? ''}
              onChange={(event) => {
                const value = event.currentTarget.value;
                const report = { dropped: 0 };
                apply('Change variant', (d) => setInstanceVariant(d, [instance.id], option.name, value, report));
                setDropped(report.dropped);
              }}
            >
              {option.values.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </Row>
          ),
        )}
      {dropped > 0 && (
        // Figma drops these silently; Evora says so.
        <p role="status" className="m-0 text-[11px] text-dim">
          {dropped === 1 ? '1 override was' : `${dropped} overrides were`} dropped: that variant has its own value there.
        </p>
      )}
      {properties.map((prop: ComponentProp) => {
        const value = instancePropValue(doc, instance.id, prop.id);
        const set = (next: boolean | string): void => apply('Change property', (d) => setInstanceProp(d, [instance.id], prop.id, next));
        // A nested instance's slots are offered on the outer instance too (slots.ts).
        if (prop.type === 'SLOT') return <SlotControl key={prop.id} store={store} doc={doc} instance={instance} prop={prop} label={heading ?? instance.name} />;
        if (prop.type === 'BOOLEAN') {
          return (
            <label key={prop.id} className={CHECK_ROW} title={prop.description}>
              <input
                type="checkbox"
                className={CHECKBOX}
                aria-label={named(`Property ${prop.name}`)}
                checked={value === true}
                onChange={(event) => set(event.currentTarget.checked)}
              />
              {prop.name}
            </label>
          );
        }
        return (
          <Row key={prop.id}>
            <span className="w-20 flex-none truncate text-dim" title={prop.description ? `${prop.name}: ${prop.description}` : prop.name}>
              {prop.name}
            </span>
            {prop.type === 'TEXT' ? (
              <TextCommit label={named(`Property ${prop.name}`)} value={typeof value === 'string' ? value : ''} onCommit={set} />
            ) : (
              <>
              {/* An instance swap, Figma's way: the component's mark inside the left end of the field. */}
              <Adorned mark={<span className="flex text-accent"><Icon name="instance" size={11} /></span>}>
              <SwapValue label={named(`Property ${prop.name}`)} doc={doc} instanceId={instance.id} prop={prop} value={typeof value === 'string' ? value : ''} onChange={set} />
              </Adorned>
              <button type="button" className="ev-icon-button !h-6 !w-6" aria-label={named(`Search for ${prop.name}`)} title="Search components" onClick={() => setPicking(prop)}>
                <SearchMark />
              </button>
              </>
            )}
          </Row>
        );
      })}
      {picking && <ComponentPicker mode="swap" prop={picking} onPick={(id) => apply('Change property', (d) => setInstanceProp(d, [instance.id], picking.id, id))} onClose={() => setPicking(null)} />}
    </div>
  );
}

/**
 * The value of an instance swap property. In a file with a great many
 * components its choices are only made once the field is reached for, as
 * with the component an instance shows (`ShownComponent`).
 */
function SwapValue({ label, doc, instanceId, prop, value, onChange }: { label: string; doc: Document; instanceId: NodeId; prop: ComponentProp; value: string; onChange: (next: string) => void }) {
  const [reached, setReached] = useState(false);
  const all = listComponents(doc);
  const reach = (): void => setReached(true);
  const choices = useMemo(() => {
    const above = new Set(getAncestorIds(doc, instanceId));
    const offered = (reached || all.length <= SHORT_LIST ? all : [doc.nodes[value]].filter(isComponent)).filter((entry) => !above.has(entry.id));
    // Preferred values first.
    const preferred = offered.map((entry) => ({ entry, star: isPreferred(doc, prop, entry.id) }));
    return [...preferred.filter((each) => each.star), ...preferred.filter((each) => !each.star)];
  }, [doc, instanceId, prop, value, reached, all]);
  return (
    <select aria-label={label} className="ev-field min-w-0 flex-1 !pl-7" value={value} onPointerEnter={reach} onFocus={reach} onBlur={() => setReached(false)} onChange={(event) => onChange(event.currentTarget.value)}>
      {value === '' && <option value="">None</option>}
      {choices.map(({ entry, star }) => (
        <option key={entry.id} value={entry.id}>
          {star ? '★ ' : ''}
          {setOf(doc, entry.id) ? `${setOf(doc, entry.id)?.name} / ${entry.name}` : entry.name}
        </option>
      ))}
    </select>
  );
}

/**
 * The instances inside an instance whose properties are offered on the outer
 * one: those directly inside, unless the component's author turned that off
 * for one (`exposeProps: false`); one turned on explicitly also offers the
 * instances inside it, a level deeper (Figma's "expose nested instances").
 */
export function innerInstances(doc: Document, instanceId: NodeId): FrameNode[] {
  const out: FrameNode[] = [];
  const walk = (parentId: NodeId): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!isLayer(node)) continue;
      if (isInstance(node)) {
        if (node.exposeProps !== false) out.push(node);
        if (node.exposeProps === true) walk(id);
      } else walk(id);
    }
  };
  walk(instanceId);
  return out;
}

const BINDINGS: readonly (readonly [ComponentPropType, 'visible' | 'characters' | 'componentId' | 'slot', string])[] = [
  ['BOOLEAN', 'visible', 'Visibility property'],
  ['TEXT', 'characters', 'Text property'],
  ['INSTANCE_SWAP', 'componentId', 'Instance swap property'],
  ['SLOT', 'slot', 'Slot property'],
];

/**
 * What the selected layer is, as far as components go, and what can be done
 * about it: a component set (its variant properties and variants), a
 * component (its description, its properties, which variant it is), an
 * instance (which component and variant it shows, its properties, reset,
 * detach), a layer of a component (the properties it is bound to), or a
 * layer inside an instance.
 */
export function ComponentSection({ layers }: { layers: LayerNode[] }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const only = layers.length === 1 ? layers[0] : undefined;
  const instances = layers.filter((layer): layer is FrameNode => isInstance(layer));
  const apply = (label: string, change: (d: Document) => Document): void => store.getState().apply(label, change);

  if (only && only.type === 'FRAME' && only.kind === 'COMPONENT_SET') {
    const options = variantOptions(doc, only.id);
    return (
      <Section title="Component set">
        <DescriptionEditor store={store} owner={only as FrameNode} />
        <span className={CAPTION}>Variant properties</span>
        {options.map((option) => (
          <Row key={option.name}>
            <TextCommit label={`Name of variant property ${option.name}`} value={option.name} onCommit={(name) => apply('Rename variant property', (d) => renameVariantProperty(d, only.id, option.name, name))} />
            <span className="min-w-0 flex-1 truncate text-[11px] text-dim" title={option.values.join(', ')}>
              {option.values.join(', ')}
            </span>
            <button
              type="button"
              className="ev-icon-button !h-6 !w-6"
              aria-label={`Remove variant property ${option.name}`}
              title="Remove"
              disabled={options.length <= 1}
              onClick={() => apply('Remove variant property', (d) => removeVariantProperty(d, only.id, option.name))}
            >
              <Icon name="minus" size={13} />
            </button>
          </Row>
        ))}
        <div className={KEYS}>
          <button type="button" className={KEY} onClick={() => apply('Add variant property', (d) => addVariantProperty(d, only.id))}>
            Add variant property
          </button>
          <button
            type="button"
            className={KEY}
            onClick={() => {
              let made: NodeId | null = null;
              apply('Add variant', (d) => {
                const out = addVariant(d, only.id);
                made = out?.id ?? null;
                return out?.doc ?? d;
              });
              if (made) store.getState().setSelection([made]);
            }}
          >
            Add variant
          </button>
        </div>
        <SetTools store={store} doc={doc} set={only as FrameNode} />
        <LinksEditor store={store} owner={only as FrameNode} />
        <PropertiesEditor store={store} owner={only as FrameNode} />
      </Section>
    );
  }

  if (only && isComponent(only)) {
    const count = countInstances(doc, only.id);
    const set = setOf(doc, only.id);
    return (
      <Section title="Component">
        <DescriptionEditor store={store} owner={only} />
        <Row>
          <span aria-hidden="true" className="flex flex-none text-accent">
            <Icon name="instance" size={12} />
          </span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-dim" role="status" aria-label="Instances of this component">
            {count === 1 ? '1 instance' : `${count} instances`}
          </span>
          <CommandButton id="object.createInstance" />
        </Row>
        <div className={KEYS}>
          <CommandButton id="object.selectInstances" />
        </div>
        {!set && <LinksEditor store={store} owner={only} />}
        {set ? (
          // A variant: its value for each of the set's properties. The properties themselves are the set's.
          variantOptions(doc, set.id).map((option) => (
            <Row key={option.name}>
              <span className="w-20 flex-none truncate text-dim" title={option.name}>
                {option.name}
              </span>
              <TextCommit label={`Value of ${option.name}`} value={only.variantProps[option.name] ?? ''} onCommit={(value) => apply('Change variant', (d) => setVariantValue(d, only.id, option.name, value))} />
            </Row>
          ))
        ) : (
          <>
            <div className={KEYS}>
              <CommandButton id="object.createComponentSet" />
            </div>
            <PropertiesEditor store={store} owner={only} />
          </>
        )}
      </Section>
    );
  }

  if (instances.length > 0 && instances.length === layers.length) {
    const componentId = instances.every((instance) => instance.componentId === instances[0]?.componentId) ? (instances[0]?.componentId ?? '') : '';
    const single = instances.length === 1 ? (instances[0] as FrameNode) : null;
    return (
      <Section title="Instance">
        <Row>
          <span className="w-20 flex-none text-dim">Component</span>
          {/* Figma's instance swap: the component's mark inside the left end of the field. */}
          <Adorned mark={<span className="flex text-accent"><Icon name="component" size={12} /></span>}>
          <ShownComponent
            doc={doc}
            instances={instances}
            componentId={componentId}
            onChange={(next) =>
              apply('Swap instance', (d) =>
                swapInstances(
                  d,
                  instances.map((instance) => instance.id),
                  next,
                ),
              )
            }
          />
          </Adorned>
        </Row>
        <div className={KEYS}>
          <CommandButton id="object.swapInstance" />
          <CommandButton id="object.selectInstances" />
        </div>
        {single && <ShownLinks doc={doc} instance={single} />}
        {single && <InstanceControls store={store} doc={doc} instance={single} />}
        {single &&
          // What the instances inside this one can set is offered here too, under their names.
          innerInstances(doc, single.id).map((inner) => <InstanceControls key={inner.id} store={store} doc={doc} instance={inner} heading={inner.name} />)}
        <div className={KEYS}>
          <CommandButton id="object.goToMain" />
          <CommandButton id="object.resetInstance" />
        </div>
        {single && <InstanceOverrides store={store} doc={doc} instance={single} />}
        <div className={KEYS}>
          <CommandButton id="object.pushToMain" />
          <CommandButton id="object.detachInstance" />
        </div>
      </Section>
    );
  }

  // A frame that was an instance of a main component that was deleted: Figma's "Restore component" (restore.ts).
  if (only && canRestoreComponent(doc, only.id)) {
    return (
      <Section title="Instance">
        <p role="note" aria-label="Main component deleted" className="m-0 rounded-[var(--ev-radius)] bg-field px-2.5 py-2 text-[11px] leading-[1.45] text-dim shadow-[var(--ev-sunk)]">
          The main component “{deletedMainOf(doc, only.id)?.name}” was deleted. Restore it to make this frame and its other former instances instances again.
        </p>
        <div className={KEYS}>
          <CommandButton id="object.restoreComponent" />
        </div>
      </Section>
    );
  }

  // A slot of an instance, or a layer in one: the instance's own (slots.ts).
  if (only && slotOfLayer(doc, only.id)) return <SlotLayerSection store={store} doc={doc} layerId={only.id} />;
  const owner = only ? instanceOf(doc, only.id) : null;
  if (only && owner) {
    const component = owner.componentId ? doc.nodes[owner.componentId] : undefined;
    return (
      <Section title="In an instance">
        <p role="note" aria-label="Part of an instance" className="m-0 rounded-[var(--ev-radius)] bg-field px-2.5 py-2 text-[11px] leading-[1.45] text-dim shadow-[var(--ev-sunk)]">
          This layer belongs to an instance of “{component?.name ?? 'a component'}”. What it shows can be changed here and is kept for this instance; where it is and how big
          are the component’s.
        </p>
        <InstanceOverrides store={store} doc={doc} instance={owner} layerId={only.id} />
      </Section>
    );
  }

  // A layer of a component: the component's properties that it can be bound to.
  const definedOn = only ? propertyOwner(doc, only.id) : null;
  const inside = only ? [only.id, ...getAncestorIds(doc, only.id)].map((id) => doc.nodes[id]).find((node) => isComponent(node)) : undefined;
  if (only && definedOn && inside && only.id !== definedOn.id && only.id !== inside.id) {
    const properties = propsOf(doc, inside.id);
    const offered = BINDINGS.filter(([type]) => canBind(only, type) && properties.some((prop) => prop.type === type));
    const onlyId = only.id;
    const nested = isInstance(only);
    const slotButton = <MakeSlotButton store={store} doc={doc} frameId={onlyId} />;
    const wrap = canWrapInSlot(doc, [onlyId]);
    if (offered.length === 0 && !nested && !wrap && !canMakeSlot(doc, onlyId) && only.propRefs.slot === undefined) return null;
    return (
      <Section title="Component properties">
        {slotButton}
        {wrap && !canMakeSlot(doc, onlyId) && (
          <div className={KEYS}>
            <CommandButton id="object.wrapInSlot" />
          </div>
        )}
        {nested && (
          <label className={CHECK_ROW} title="Whether instances of the outer component offer this instance’s properties; turned on, the instances inside it are offered too.">
            <input
              type="checkbox"
              className={CHECKBOX}
              aria-label="Show its properties on instances"
              checked={(only as FrameNode).exposeProps !== false}
              onChange={(event) => {
                const on = event.currentTarget.checked;
                apply('Expose nested instance', (d) => patchNodes(d, { [onlyId]: { exposeProps: on } }));
              }}
            />
            Show its properties on instances
          </label>
        )}
        {offered.map(([type, key, label]) => (
          <Row key={type}>
            <span className="w-20 flex-none text-dim">{TYPE_NAMES[type]}</span>
            <select
              aria-label={label}
              className="ev-field min-w-0 flex-1"
              value={only.propRefs[key] ?? ''}
              onChange={(event) => {
                const next = event.currentTarget.value;
                apply('Bind property', (d) => bindProp(d, only.id, type, next === '' ? null : next));
              }}
            >
              <option value="">None</option>
              {properties
                .filter((prop) => prop.type === type)
                .map((prop) => (
                  <option key={prop.id} value={prop.id}>
                    {prop.name}
                  </option>
                ))}
            </select>
          </Row>
        ))}
      </Section>
    );
  }
  return null;
}

/** Up to this many components, lists of them are simply made in full; longer ones hold what is in view or asked for. */
const SHORT_LIST = 300;

/**
 * The field that says which component instances show, and swaps it. In a file
 * with a great many components its choices are only made once the field is
 * reached for: ten thousand of them for every layer selected would be slow.
 */
function ShownComponent({ doc, instances, componentId, onChange }: { doc: Document; instances: readonly FrameNode[]; componentId: NodeId | ''; onChange: (next: NodeId) => void }) {
  const [reached, setReached] = useState(false);
  const all = listComponents(doc);
  const reach = (): void => setReached(true);
  // A component cannot be shown inside itself, so the ones these instances are in are left out.
  const above = new Set(instances.flatMap((instance) => getAncestorIds(doc, instance.id)));
  const choices = (reached || all.length <= SHORT_LIST ? all : [doc.nodes[componentId]].filter(isComponent)).filter((component) => !above.has(component.id));
  return (
    <select
      aria-label="Component shown"
      className="ev-field min-w-0 flex-1 !pl-7"
      value={componentId}
      onPointerEnter={reach}
      onFocus={reach}
      onBlur={() => setReached(false)}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      {componentId === '' && <option value="">Mixed</option>}
      {choices.map((component) => (
        <option key={component.id} value={component.id}>
          {setOf(doc, component.id) ? `${setOf(doc, component.id)?.name} / ${component.name}` : component.name}
        </option>
      ))}
    </select>
  );
}

interface ListedComponent {
  component: FrameNode;
  /** The name it is listed and searched by: a variant's is its set's name and its own. */
  full: string;
  /** The name of the library it comes from. */
  library: string | null;
}

/** The components a search finds, by the group they are listed under. */
function groupedComponents(doc: Document, query: string): Map<string, ListedComponent[]> {
  const wanted = query.trim().toLowerCase();
  const groups = new Map<string, ListedComponent[]>();
  for (const component of listComponents(doc)) {
    const set = setOf(doc, component.id);
    const library = libraryOf(doc, component.id)?.name ?? null;
    if (wanted !== '' && !`${library ?? ''}\n${set?.name ?? ''}\n${component.name}\n${component.description}`.toLowerCase().includes(wanted)) continue;
    const name = set ? `${set.name}/${component.name}` : component.name;
    // A component from a library is listed under the library's name.
    const full = library !== null ? `${library}/${name}` : name;
    const slash = full.lastIndexOf('/');
    const group = slash > 0 ? full.slice(0, slash).trim() : '';
    const members = groups.get(group);
    if (members) members.push({ component, full, library });
    else groups.set(group, [{ component, full, library }]);
  }
  return groups;
}

/** `groupedComponents`, made again only when a change has to do with a component, a set or a page. */
function useGroupedComponents(doc: Document, query: string): Map<string, ListedComponent[]> {
  const last = useRef<{ doc: Document; query: string; groups: Map<string, ListedComponent[]> } | null>(null);
  return useMemo(() => {
    const before = last.current;
    const matters = (node: DesignNode | undefined): boolean => node?.type === 'PAGE' || (node?.type === 'FRAME' && (node.kind === 'COMPONENT' || node.kind === 'COMPONENT_SET'));
    // (A component can also be moved to another page with what it is in.)
    const moved = (before: DesignNode | undefined, after: DesignNode | undefined): boolean => before !== undefined && after !== undefined && before.parentId !== after.parentId;
    const groups =
      before && before.query === query && !changedIds(before.doc.nodes, doc.nodes).some((id) => matters(before.doc.nodes[id]) || matters(doc.nodes[id]) || moved(before.doc.nodes[id], doc.nodes[id]))
        ? before.groups
        : groupedComponents(doc, query);
    last.current = { doc, query, groups };
    return groups;
  }, [doc, query]);
}

/** Heights in the list, in pixels: of a row (`h-7`) and of a group's heading. */
const ROW_HEIGHT = 28;
const HEADING_HEIGHT = 28;

/** How far outside the view, in pixels, a group is still made. */
const NEAR = 300;

/** Empty room in a list, in place of rows that are not in view. */
const Room = ({ height }: { height: number }) => <li role="presentation" className="list-none" style={{ height }} />;

/**
 * The components of the file, to find one and place an instance of it. A
 * name with slashes in it ("Buttons/Primary") is filed under what comes
 * before the last slash; a variant is filed under its set.
 */
export function ComponentsPanel() {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const [query, setQuery] = useState('');
  const groups = useGroupedComponents(doc, query);
  const listRef = useRef<HTMLUListElement>(null);
  const [view, setView] = useState({ top: 0, height: 1200 });
  const count = listComponents(doc).length;
  // With no component left, only the deleted ones are listed (to restore them).
  if (count === 0) return <DeletedComponentsOnly />;
  const measure = (): void => {
    const list = listRef.current;
    if (list) setView({ top: list.scrollTop, height: list.clientHeight });
  };
  // In a long list only the rows in view, and a few either side, are made; the rest is empty room of the same height.
  const long = count > SHORT_LIST;
  const total = [...groups].reduce((sum, [group, members]) => sum + (group === '' ? 0 : HEADING_HEIGHT) + members.length * ROW_HEIGHT, 0);
  // A list that got shorter (a search, a deletion) is not scrolled past its end.
  const scrolled = Math.max(0, Math.min(view.top, total - view.height));
  let below = 0;
  const parts = [...groups.entries()].map(([group, members]) => {
    const heading = group === '' ? 0 : HEADING_HEIGHT;
    const top = below + heading;
    below = top + members.length * ROW_HEIGHT;
    const { start, end } = long ? visibleRows(members.length, scrolled - top, view.height, ROW_HEIGHT) : { start: 0, end: members.length };
    const near = !long || (below > scrolled - NEAR && top - heading < scrolled + view.height + NEAR);
    return { group, members, start, end, near };
  });
  const goTo = (id: NodeId): void => {
    // A component from a library is in the library's file.
    if (libraryOf(doc, id)) return;
    const pageId = getPageIdOf(doc, id);
    if (pageId) store.getState().setPage(pageId);
    store.getState().setSelection([id]);
  };
  return (
    <section aria-label="Components" className="flex max-h-[34%] flex-none flex-col border-b border-line">
      {/* Figma's section head: a quiet sentence-case title. */}
      <header className="flex h-9 flex-none items-center justify-between pl-3 pr-1.5">
        <h2 className="ev-section-title">Components</h2>
      </header>
      <div className="px-2 pb-2">
        <Adorned
          mark={
            <span className="flex text-faint">
              <SearchMark />
            </span>
          }
        >
          <input
            aria-label="Search components"
            className="ev-field w-full !pl-7 placeholder:text-faint"
            placeholder="Search"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => event.stopPropagation()}
          />
        </Adorned>
      </div>
      {/* Rows like Figma's assets: inset from the panel's edge, rounded, each with the component's mark. */}
      <ul ref={listRef} aria-label="Components" className="m-0 min-h-0 list-none overflow-y-auto p-0 pb-2" onScroll={long ? measure : undefined}>
        {groups.size === 0 && <li className="mx-1.5 px-2 py-1.5 text-[11px] text-faint">No component matches</li>}
        {parts.map(({ group, members, start, end, near }) => !near ? <Room key={group} height={members.length * ROW_HEIGHT + (group === '' ? 0 : HEADING_HEIGHT)} /> : (
          <li key={group} className="list-none">
            {group !== '' && <div className="truncate px-3.5 pb-1 pt-2 text-[11px] font-medium text-dim" style={long ? { height: HEADING_HEIGHT } : undefined}>{group}</div>}
            <ul aria-label={group === '' ? 'Ungrouped components' : group} className="m-0 list-none p-0">
              {start > 0 && <Room height={start * ROW_HEIGHT} />}
              {members.slice(start, end).map(({ component, full, library }) => (
                <li
                  key={component.id}
                  draggable
                  // Dragged onto the canvas, it places an instance there (with Alt, it swaps the instance it is dropped on).
                  onDragStart={(event) => {
                    event.dataTransfer.setData(COMPONENT_DRAG_TYPE, component.id);
                    event.dataTransfer.effectAllowed = 'copy';
                  }}
                  className="ev-row mx-1.5 flex h-7 items-center gap-1 rounded-md pl-2 pr-0.5 hover:bg-hover"
                  title={[withoutMarkdown(component.description), library !== null ? `From the library “${library}”. It is edited in that file.` : ''].filter(Boolean).join('\n') || undefined}
                >
                  <button
                    type="button"
                    className="flex h-full min-w-0 flex-1 cursor-default items-center gap-2 rounded-[4px] border-0 bg-transparent p-0 text-left"
                    aria-label={`Go to component ${full}`}
                    onClick={() => goTo(component.id)}
                  >
                    <ComponentListThumbnail doc={doc} id={component.id} />
                    <span className="min-w-0 truncate">{group === '' ? component.name : full.slice(full.lastIndexOf('/') + 1).trim()}</span>
                  </button>
                  <button
                    type="button"
                    className="ev-icon-button !h-6 !w-6"
                    aria-label={`Insert an instance of ${full}`}
                    title="Insert an instance in the middle of the view"
                    onClick={() => insertInstance(store, component.id)}
                  >
                    <Icon name="plus" size={13} />
                  </button>
                </li>
              ))}
              {end < members.length && <Room height={(members.length - end) * ROW_HEIGHT} />}
            </ul>
          </li>
        ))}
      </ul>
      <DeletedComponentsList />
    </section>
  );
}

function DeletedComponentsOnly() {
  const doc = useEditor((s) => s.doc);
  if (!doc || !getChildIds(doc, null).some((id) => { const node = doc.nodes[id]; return node?.type === 'PAGE' && !!node.deletedComponents?.length; })) return null;
  return (
    <section aria-label="Components" className="flex max-h-[34%] flex-none flex-col border-b border-line">
      <DeletedComponentsList />
    </section>
  );
}
