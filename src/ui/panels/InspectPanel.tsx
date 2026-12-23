import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addAnnotation,
  addAnnotationCategory,
  addDevResource,
  annotationCategoryList,
  annotationCategoryOf,
  annotationsOn,
  canFocus,
  codeConnectFor,
  cssColor,
  DEV_STATUSES,
  describeMeasurement,
  devStatusList,
  exportTargetsOf,
  inspectLayer,
  isFrame,
  isLayer,
  measurementById,
  measurementGeometry,
  measurementsOf,
  measurementsOn,
  newExportSetting,
  outermostInstance,
  playgroundComponent,
  removeAnnotation,
  removeAnnotationCategory,
  removeDevResource,
  removeMeasurement,
  safeUrl,
  setCodeConnect,
  setDevStatus,
  updateAnnotation,
  updateAnnotationCategory,
  updateMeasurement,
  ANNOTATION_PROPERTIES,
  ANNOTATION_PROPERTY_LABELS,
  annotationPropertyValue,
  boxModel,
  CODE_TARGET_LABELS,
  CODE_TARGETS,
  devStatusCounts,
  diffLines,
  handoffChanges,
  inheritedHandoff,
  inspectSelection,
  type AnnotationCategory,
  type AnnotationProperty,
  type CodeOptions,
  type CodeTarget,
  type DevStatusSort,
  type Annotation,
  type DevStatus,
  type Document,
  type ExportTarget,
  type LayerNode,
  type NodeId,
} from '../../core';
import { distanceToFrame } from '../../core/dev/inspect';
import { hasScreenCode } from '../../core/dev/screen';
import { CURRENT, HANDOFF, versionsActions } from '../versions/state';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { exportEnvironment, runExport } from '../editor/exporting';
import { Row, Section } from './panelParts';
import { CommitInput } from './TokenSections';
import { setDevSettings, useDevSettings, type CodeScope } from './devSettings';
import { IconsSection, SourceFilesSection } from './DevAssets';
import { DevSearch } from './DevSearch';
import { InstanceChangesSection } from './InstanceChanges';
import { Markdown } from './Markdown';
import { MotionCodeSection } from './MotionCodeSection';
import { choosePluginLanguage, CodegenOutput, PluginLanguageOptions, useActivePluginLanguage, usePluginLanguages } from '../plugins/CodegenSection';
import { Playground } from './Playground';
import { ReactExport } from './ReactExport';
import { CodeBlock, codeFor, copyText, EMPTY, LINK_ROW, NOTE, STATUS_LABELS, svgOfLayer, WELL } from './inspectParts';
import { dateLocale } from '../../i18n/translate';

export { codeFor } from './inspectParts';

/**
 * The Inspect tab: Developer Mode. What it says about the selected layer is
 * read from the layer (`inspectLayer`), the code is written from it
 * (`cssFor`, `swiftFor`, `composeFor`), and the notes, links, status and
 * code mapping it edits are kept on the layer in the document.
 */

const STATUS_DOT: Record<DevStatus, string> = { NONE: 'bg-faint', READY: 'bg-accent', CHANGED: 'bg-warning', COMPLETED: 'bg-success' };
/** What the code is written for: the selected layer alone, or it with everything in it. */
const SCOPE_LABELS: Record<CodeScope, string> = { LAYER: 'This layer', FRAME: 'Whole frame' };
/** Targets whose code always has the layer with everything in it. */
const NESTED_TARGETS: ReadonlySet<CodeTarget> = new Set(['REACT', 'REACT_CSS', 'VUE', 'ANDROID_XML', 'FLUTTER']);
const SCREEN_LABELS: Partial<Record<CodeTarget, string>> = { CSS: 'HTML and CSS', TAILWIND: 'HTML with Tailwind' };

/** How far a layer is from each edge of its frame, drawn as Dev Mode draws it: the four distances round a box. */
function FrameDistances({ distances }: { distances: { frameName: string; left: number; top: number; right: number; bottom: number } }) {
  const value = (label: string, amount: number) => (
    <span aria-label={`${label}: ${amount}px`} className="select-text tabular-nums text-ink">
      {amount}
    </span>
  );
  return (
    <div role="group" aria-label={`Distance to the edges of ${distances.frameName}`} className={`grid grid-cols-[1fr_auto_1fr] grid-rows-[auto_auto_auto] items-center justify-items-center gap-1 px-3 py-2.5 ${WELL}`}>
      <span className="col-start-2 row-start-1">{value('Top', distances.top)}</span>
      <span className="col-start-1 row-start-2 justify-self-end">{value('Left', distances.left)}</span>
      <span aria-hidden="true" className="col-start-2 row-start-2 h-6 w-16 rounded-[4px] border border-accent bg-selected" />
      <span className="col-start-3 row-start-2 justify-self-start">{value('Right', distances.right)}</span>
      <span className="col-start-2 row-start-3">{value('Bottom', distances.bottom)}</span>
    </div>
  );
}

function LayerInspect({ layer }: { layer: LayerNode }) {
  const { store, storage, images } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const measuring = useEditor((s) => s.measuring);
  const annotateRequest = useEditor((s) => s.annotateRequest);
  const settings = useDevSettings();
  const { target, scope, options } = settings;
  const pluginLanguages = usePluginLanguages();
  const pluginLanguage = useActivePluginLanguage();
  const [note, setNote] = useState('');
  const [noteCategory, setNoteCategory] = useState<AnnotationCategory | ''>('');
  const [link, setLink] = useState({ name: '', url: '' });
  const [exported, setExported] = useState('');
  const [comparing, setComparing] = useState(false);
  const [copied, setCopied] = useState('');
  const [playing, setPlaying] = useState(false);
  const noteInput = useRef<HTMLInputElement>(null);
  const seenRequest = useRef(annotateRequest);
  useEffect(() => {
    // Shift+T (Annotate selection) asks for a note: the field for a new one is focused.
    if (annotateRequest !== seenRequest.current) {
      seenRequest.current = annotateRequest;
      noteInput.current?.focus();
      noteInput.current?.scrollIntoView?.({ block: 'center' });
    }
  }, [annotateRequest]);
  const sections = useMemo(() => inspectLayer(doc, layer.id), [doc, layer.id]);
  const categories = useMemo(() => annotationCategoryList(doc), [doc]);
  const measured = useMemo(() => measurementsOf(doc, layer.id), [doc, layer.id]);
  const canWhole = hasScreenCode(doc, layer.id);
  const whole = NESTED_TARGETS.has(target) || (scope === 'FRAME' && canWhole);
  const svgFor = (layerId: NodeId): string | null => svgOfLayer(doc, layerId);
  const code = useMemo(() => codeFor(doc, layer.id, target, whole, options, svgFor), [doc, layer.id, target, whole, options]);
  const toFrame = useMemo(() => distanceToFrame(doc, layer.id), [doc, layer.id]);
  const box = useMemo(() => boxModel(doc, layer.id), [doc, layer.id]);
  const inherited = useMemo(() => inheritedHandoff(doc, layer.id), [doc, layer.id]);
  const changes = useMemo(() => (comparing ? handoffChanges(doc, layer.id) : null), [comparing, doc, layer.id]);
  const codeDiff = useMemo(() => (changes ? diffLines(codeFor(changes.before, layer.id, target, whole, options), code) : []), [changes, layer.id, target, whole, options, code]);
  const mapped = codeConnectFor(doc, layer.id);
  const isComponent = isFrame(layer) && (layer.kind === 'COMPONENT' || layer.kind === 'COMPONENT_SET');
  const connect = layer.codeConnect ?? { component: '', source: '', snippet: '' };
  const saveAsset = (targets: ExportTarget[]): void => {
    setExported('Exporting…');
    runExport(doc, targets, exportEnvironment(storage, images), layer.name)
      .then((out) => setExported(out.files.length === 0 ? (out.warnings[0] ?? 'Nothing was exported.') : `Exported ${out.files.map((file) => file.name).join(', ')}.`))
      .catch(() => setExported('The export failed.'));
  };
  const copyValue = (label: string, value: string): void => copyText(value, () => setCopied(`Copied ${label}: ${value}`));
  const own = exportTargetsOf(doc, [layer.id]);
  const handoff = layer.devHandoff;
  const setStatus = (status: DevStatus, statusNote?: string): void => store.getState().apply('Change development status', (d) => setDevStatus(d, [layer.id], status, { note: statusNote ?? (status === layer.devStatus ? handoff?.note : '') }));
  const setOption = (change: Partial<CodeOptions>): void => setDevSettings({ options: change });
  return (
    <>
      <Section title={layer.name}>
        <Row>
          <span className="w-14 flex-none text-dim">Status</span>
          <select aria-label="Development status" className="ev-field min-w-0 flex-1" value={layer.devStatus} onChange={(event) => setStatus(event.currentTarget.value as DevStatus)}>
            {DEV_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </Row>
        {layer.devStatus !== 'NONE' && (
          <>
            <CommitInput label="Status note" value={handoff?.note ?? ''} className="w-full" placeholder={layer.devStatus === 'COMPLETED' ? 'Done with changes? Say what changed' : 'A note with the status'} onCommit={(text) => setStatus(layer.devStatus, text)} />
            {handoff?.markedAt && (
              <p className={NOTE}>
                Marked {new Date(handoff.markedAt).toLocaleString(dateLocale())}
                {handoff.markedBy ? ` by ${handoff.markedBy}` : ''}.
              </p>
            )}
            {layer.devStatus === 'CHANGED' && (
              <Row>
                <button type="button" className="ev-button !h-7 flex-1 !px-2" onClick={() => setStatus('READY')}>
                  Mark ready again
                </button>
                <button type="button" className="ev-button !h-7 flex-1 !px-2" onClick={() => setStatus('COMPLETED')}>
                  Mark completed
                </button>
              </Row>
            )}
            {handoff?.snapshot && (
              <button type="button" aria-pressed={comparing} className="ev-button !h-7 !px-2" onClick={() => setComparing(!comparing)}>
                {comparing ? 'Hide changes' : 'Compare changes since ready'}
              </button>
            )}
          </>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {canFocus(doc, layer.id) && (
            <button type="button" className="ev-button !h-7 flex-1 !px-2" onClick={() => store.getState().setFocus(layer.id)}>
              Open in focus view
            </button>
          )}
          <button type="button" className="ev-button !h-7 flex-1 !px-2" title="Before and now, side by side or overlaid" onClick={() => versionsActions.openCompare(handoff?.snapshot ? HANDOFF : null, CURRENT, layer.id)}>
            Compare changes
          </button>
        </div>
        {playgroundComponent(doc, layer.id) && (
          <button type="button" className="ev-button !h-7 !px-2" title="Try its variants and properties; the file is not changed" onClick={() => setPlaying(true)}>
            Open in playground
          </button>
        )}
        {playing && <Playground id={layer.id} onClose={() => setPlaying(false)} />}
      </Section>
      {changes && (
        <Section title="Changes since marked ready">
          {changes.changes.length === 0 && <p className={EMPTY}>Nothing has changed since it was marked ready.</p>}
          <ul aria-label="Changed layers" className="m-0 flex list-none flex-col gap-1.5 p-0">
            {changes.changes.map((change) => (
              <li key={change.id} className={`flex flex-col gap-1 px-2.5 py-1.5 ${WELL}`}>
                <span className="flex items-center gap-2">
                  <span className={`text-[10.5px] font-semibold uppercase tracking-wide ${change.kind === 'added' ? 'text-success' : change.kind === 'removed' ? 'text-danger' : 'text-warning'}`}>{change.kind}</span>
                  <span className="min-w-0 flex-1 truncate">{change.name}</span>
                </span>
                {change.props.map((prop) => (
                  <span key={prop.prop} className="break-words text-[11px] text-dim">
                    {prop.prop}: <span className="text-danger line-through">{prop.before}</span> → <span className="text-success">{prop.after}</span>
                  </span>
                ))}
              </li>
            ))}
          </ul>
          {codeDiff.some((line) => !line.startsWith('  ')) && <CodeBlock label={`${CODE_TARGET_LABELS[target]} code changes`} code={codeDiff.join('\n')} />}
        </Section>
      )}
      {outermostInstance(doc, layer.id) && <InstanceChangesSection doc={doc} id={layer.id} />}
      {sections.map((section) => (
        <Section key={section.title} title={section.title}>
          {/* Label and value in pairs, like a spec sheet: one hairline between each. A click on a value copies it. */}
          <dl className={`m-0 flex flex-col divide-y divide-line/60 px-2.5 py-0.5 ${WELL}`} aria-label={section.title}>
            {section.rows.map((row, index) => (
              <div key={index} className="flex items-start gap-2 py-[6px]">
                <dt className="w-[84px] flex-none text-dim">{row.label}</dt>
                <dd className="m-0 flex min-w-0 flex-1 items-start gap-1.5 break-words text-ink">
                  {row.color && <span aria-hidden className="mt-px h-3.5 w-3.5 flex-none rounded-[4px] border border-line" style={{ background: cssColor(row.color) }} />}
                  {row.markdown ? (
                    <Markdown text={row.value} className="flex min-w-0 select-text flex-col gap-1 leading-[1.45]" />
                  ) : (
                  <span className="min-w-0 select-text tabular-nums">
                    <button type="button" title="Copy" aria-label={`Copy ${row.label}: ${row.value}`} className="cursor-copy border-0 bg-transparent p-0 text-left text-inherit hover:text-accent" onClick={() => copyValue(row.label, row.value)}>
                      {row.value}
                    </button>
                    {row.token && (
                      <button type="button" title="Copy the token name" aria-label={`Copy token ${row.token}`} className="ml-1.5 cursor-copy rounded-[5px] border-0 bg-selected px-1.5 py-px text-[11px] font-medium text-accent" onClick={() => copyValue('token', row.token as string)}>
                        {row.token}
                      </button>
                    )}
                  </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      ))}
      {copied && (
        <p role="status" aria-label="Copied value" className="m-0 truncate px-3 text-[11px] text-dim">
          {copied}
        </p>
      )}
      {box && (box.padding.top || box.padding.right || box.padding.bottom || box.padding.left || box.border.top || box.margin) && (
        <Section title="Box model">
          <BoxModelView box={box} />
        </Section>
      )}
      {toFrame && toFrame.frameId !== layer.parentId && (
        // When the layer is in a group, the edges of the frame round it are not those of its parent.
        <Section title="Distance to the frame's edges">
          <FrameDistances distances={toFrame} />
          <p className={NOTE}>To the edges of {toFrame.frameName}.</p>
        </Section>
      )}
      <Section
        title="Measurements"
        action={
          <button type="button" aria-pressed={measuring} className="ev-button !h-6 !px-2 text-[11px]" title="Drag from an edge of a layer to an edge of another (Shift+M)" onClick={() => store.getState().setMeasuring(!measuring)}>
            {measuring ? 'Measuring' : 'Measure'}
          </button>
        }
      >
        {measured.length === 0 ? <p className={EMPTY}>No measurements on this layer. Press Shift+M and drag from one of its edges to an edge of another layer.</p> : <MeasurementList doc={doc} items={measured} />}
      </Section>
      <Section title="Code">
        {canWhole && !pluginLanguage && !NESTED_TARGETS.has(target) && (
          <div role="radiogroup" aria-label="Code for" className="ev-segmented">
            {(Object.keys(SCOPE_LABELS) as CodeScope[]).map((entry) => (
              <button
                key={entry}
                type="button"
                role="radio"
                aria-checked={scope === entry}
                className={`h-6 min-w-0 flex-1 cursor-pointer rounded-[7px] border-0 font-medium transition-[color,background-color,box-shadow] duration-150 ${scope === entry ? 'bg-[image:var(--ev-button)] text-ink shadow-[var(--ev-raise)]' : 'bg-transparent text-dim hover:text-ink'}`}
                onClick={() => setDevSettings({ scope: entry })}
              >
                {SCOPE_LABELS[entry]}
              </button>
            ))}
          </div>
        )}
        <select
          aria-label="Code language"
          className="ev-field"
          value={pluginLanguage?.key ?? target}
          onChange={(event) => {
            const value = event.currentTarget.value;
            const chosen = pluginLanguages.find((language) => language.key === value) ?? null;
            choosePluginLanguage(chosen);
            if (!chosen) setDevSettings({ target: value as CodeTarget });
          }}
        >
          {CODE_TARGETS.map((entry) => (
            <option key={entry} value={entry}>
              {CODE_TARGET_LABELS[entry]}
            </option>
          ))}
          <PluginLanguageOptions languages={pluginLanguages} />
        </select>
        {pluginLanguage ? <CodegenOutput layerId={layer.id} language={pluginLanguage} /> : <CodeSettings options={options} onChange={setOption} />}
        {!pluginLanguage && <CodeBlock label={whole ? `${SCREEN_LABELS[target] ?? CODE_TARGET_LABELS[target]} code for the whole frame` : `${CODE_TARGET_LABELS[target]} code`} code={code} />}
        {pluginLanguage ? null : whole ? (
          <p className={NOTE}>{target === 'CSS' || target === 'TAILWIND' || target === 'REACT' || target === 'REACT_CSS' || target === 'VUE' ? 'Every layer in it as an element: Auto Layout as flexbox, other layers placed absolutely, vectors as inline SVG, images by their file name.' : 'Every layer in it, nested as it is in the design: Auto Layout as stacks with their spacing and padding, other layers moved to their places. Vectors and images are named as assets to export.'}</p>
        ) : (
          target !== 'CSS' && target !== 'TAILWIND' && <p className={NOTE}>A starting point written from this layer’s properties: the nearest view and modifiers, not a finished screen.</p>
        )}
      </Section>
      <MotionCodeSection doc={doc} layer={layer} Block={CodeBlock} />
      {(mapped || isComponent) && (
        <Section title="Component in code">
          {mapped && <CodeBlock label="Component code" code={mapped.code} />}
          {isComponent ? (
            <>
              <CommitInput label="Code component name" value={connect.component} className="w-full" placeholder="Name in code, for example Button" onCommit={(component) => store.getState().apply('Change code mapping', (d) => setCodeConnect(d, layer.id, { ...connect, component }))} />
              <CommitInput label="Code import source" value={connect.source} className="w-full" placeholder="Imported from, for example @acme/ui" onCommit={(source) => store.getState().apply('Change code mapping', (d) => setCodeConnect(d, layer.id, { ...connect, source }))} />
              <CommitInput
                label="Code snippet"
                value={connect.snippet}
                className="w-full"
                placeholder={'Snippet, for example <Button variant="{Type}" />'}
                onCommit={(snippet) => store.getState().apply('Change code mapping', (d) => setCodeConnect(d, layer.id, { ...connect, snippet }))}
              />
              <p className={NOTE}>In the snippet, a property’s name in braces stands for the value an instance has for it.</p>
            </>
          ) : (
            <p className={NOTE}>The mapping is set on the component.</p>
          )}
        </Section>
      )}
      <Section title="Assets">
        <Row>
          <button type="button" className="ev-button !h-7 flex-1 !px-2" aria-label="Export as PNG" onClick={() => saveAsset(exportTargetsOf({ ...doc, nodes: { ...doc.nodes, [layer.id]: { ...layer, exportSettings: [newExportSetting()] } } }, [layer.id]))}>
            PNG
          </button>
          <button type="button" className="ev-button !h-7 flex-1 !px-2" aria-label="Export as SVG" onClick={() => saveAsset(exportTargetsOf({ ...doc, nodes: { ...doc.nodes, [layer.id]: { ...layer, exportSettings: [newExportSetting({ format: 'SVG' })] } } }, [layer.id]))}>
            SVG
          </button>
          {own.length > 0 && (
            <button type="button" className="ev-button !h-7 flex-1 !px-2" aria-label="Export with this layer's settings" onClick={() => saveAsset(own)}>
              Its {own.length} {own.length === 1 ? 'export' : 'exports'}
            </button>
          )}
        </Row>
        <ReactExport key={layer.id} id={layer.id} />
        {exported && (
          <p role="status" aria-label="Asset export" className="m-0 break-words leading-[1.45] text-dim">
            {exported}
          </p>
        )}
      </Section>
      <SourceFilesSection doc={doc} layer={layer} />
      <IconsSection doc={doc} layer={layer} />
      <Section title="Annotations">
        {inherited.annotations.length > 0 && (
          <ul aria-label={`Annotations from ${inherited.from}`} className="m-0 flex list-none flex-col gap-1.5 p-0">
            {inherited.annotations.map((annotation) => (
              <li key={annotation.id} className={`flex flex-col gap-1 px-2.5 py-1.5 ${WELL}`}>
                <AnnotationBody doc={doc} layerId={layer.id} annotation={annotation} />
                <span className="text-[11px] text-faint">From {inherited.from}</span>
              </li>
            ))}
          </ul>
        )}
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 empty:hidden">
          {layer.annotations.map((annotation, index) => (
            <li key={annotation.id} className={`flex flex-col gap-1.5 p-1.5 ${WELL}`}>
              <div className="flex items-center gap-1.5">
                <CommitInput label={`Annotation ${index + 1}`} value={annotation.text} onCommit={(text) => store.getState().apply('Change annotation', (d) => updateAnnotation(d, layer.id, annotation.id, text))} />
                <button type="button" className="ev-icon-button flex-none" aria-label={`Remove annotation ${index + 1}`} title="Remove" onClick={() => store.getState().apply('Remove annotation', (d) => removeAnnotation(d, layer.id, annotation.id))}>
                  <Icon name="close" />
                </button>
              </div>
              <AnnotationBody doc={doc} layerId={layer.id} annotation={annotation} />
              <Row>
                <select aria-label={`Category of annotation ${index + 1}`} className="ev-field min-w-0 flex-1" value={annotation.category ?? ''} onChange={(event) => store.getState().apply('Change annotation', (d) => updateAnnotation(d, layer.id, annotation.id, { category: (event.currentTarget.value || null) as AnnotationCategory | null }))}>
                  <option value="">No category</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`Pin a property to annotation ${index + 1}`}
                  className="ev-field min-w-0 flex-1"
                  value=""
                  onChange={(event) => {
                    const prop = event.currentTarget.value as AnnotationProperty;
                    if (prop) store.getState().apply('Change annotation', (d) => updateAnnotation(d, layer.id, annotation.id, { properties: [...(annotation.properties ?? []), prop] }));
                  }}
                >
                  <option value="">+ Property</option>
                  {ANNOTATION_PROPERTIES.filter((prop) => !annotation.properties?.includes(prop)).map((prop) => (
                    <option key={prop} value={prop}>
                      {ANNOTATION_PROPERTY_LABELS[prop]}
                    </option>
                  ))}
                </select>
              </Row>
              {(annotation.properties?.length ?? 0) > 0 && (
                <div className="flex flex-wrap gap-1">
                  {annotation.properties?.map((prop) => (
                    <button key={prop} type="button" className="ev-button !h-6 !px-2 text-[11px]" aria-label={`Unpin ${ANNOTATION_PROPERTY_LABELS[prop]}`} onClick={() => store.getState().apply('Change annotation', (d) => updateAnnotation(d, layer.id, annotation.id, { properties: (annotation.properties ?? []).filter((each) => each !== prop) }))}>
                      {ANNOTATION_PROPERTY_LABELS[prop]} ×
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (note.trim() === '') return;
            store.getState().apply('Add annotation', (d) => addAnnotation(d, layer.id, note.trim(), noteCategory ? { category: noteCategory } : {})?.doc ?? d);
            setNote('');
          }}
        >
          <Row>
            <input ref={noteInput} aria-label="New annotation" className="ev-field min-w-0 flex-1" placeholder="A note for developers (Markdown)" value={note} onChange={(event) => setNote(event.currentTarget.value)} onKeyDown={(event) => event.stopPropagation()} />
            <button type="submit" className="ev-button !h-7 flex-none !px-3" disabled={note.trim() === ''}>
              Add
            </button>
          </Row>
          <select aria-label="Category of the new annotation" className="ev-field" value={noteCategory} onChange={(event) => setNoteCategory(event.currentTarget.value as AnnotationCategory | '')}>
            <option value="">No category</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.label}
              </option>
            ))}
          </select>
        </form>
      </Section>
      <Section title="Development resources">
        {inherited.devResources.length > 0 && (
          <ul aria-label={`Links from ${inherited.from}`} className={`m-0 flex list-none flex-col p-0.5 ${WELL}`}>
            {inherited.devResources.map((resource) => (
              <li key={resource.id} className="ev-row flex h-7 items-center gap-1.5 rounded-[7px] pl-2">
                <a className="min-w-0 flex-1 truncate text-accent underline-offset-2 hover:underline" href={safeUrl(resource.url) ?? undefined} target="_blank" rel="noreferrer noopener" title={resource.url}>
                  {resource.name}
                </a>
                <span className="flex-none pr-2 text-[11px] text-faint">from {inherited.from}</span>
              </li>
            ))}
          </ul>
        )}
        <ul className={`m-0 flex list-none flex-col p-0.5 empty:hidden ${WELL}`}>
          {layer.devResources.map((resource) => (
            <li key={resource.id} className="ev-row flex h-7 items-center gap-1.5 rounded-[7px] pl-2 hover:bg-hover">
              <a className="min-w-0 flex-1 truncate text-accent underline-offset-2 hover:underline" href={safeUrl(resource.url) ?? undefined} target="_blank" rel="noreferrer noopener" title={resource.url}>
                {resource.name}
              </a>
              <button type="button" className="ev-icon-button flex-none" aria-label={`Remove link ${resource.name}`} title="Remove" onClick={() => store.getState().apply('Remove link', (d) => removeDevResource(d, layer.id, resource.id))}>
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (safeUrl(link.url) === null) return;
            store.getState().apply('Add link', (d) => addDevResource(d, layer.id, link.name, link.url)?.doc ?? d);
            setLink({ name: '', url: '' });
          }}
        >
          <input aria-label="Link name" className="ev-field" placeholder="Name, for example Storybook" value={link.name} onChange={(event) => setLink({ ...link, name: event.currentTarget.value })} onKeyDown={(event) => event.stopPropagation()} />
          <Row>
            <input aria-label="Link address" className="ev-field min-w-0 flex-1" placeholder="https://…" value={link.url} onChange={(event) => setLink({ ...link, url: event.currentTarget.value })} onKeyDown={(event) => event.stopPropagation()} />
            <button type="submit" className="ev-button !h-7 flex-none !px-3" disabled={safeUrl(link.url) === null}>
              Add
            </button>
          </Row>
        </form>
      </Section>
    </>
  );
}

/** A note as read: its category, its text with Markdown, and the live values of the properties pinned to it. */
function AnnotationBody({ doc, layerId, annotation }: { doc: Document; layerId: NodeId; annotation: Annotation }) {
  const category = annotationCategoryOf(doc, annotation.category);
  return (
    <div className="flex flex-col gap-1 px-1 leading-[1.45]">
      {category && (
        <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-dim">
          <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: category.color }} />
          {category.label}
        </span>
      )}
      <Markdown text={annotation.text} className="flex flex-col gap-1 break-words" />
      {annotation.properties?.map((prop) => (
        <span key={prop} className="text-[11px] text-dim">
          {ANNOTATION_PROPERTY_LABELS[prop]}: <span className="text-ink">{annotationPropertyValue(doc, layerId, prop)}</span>
        </span>
      ))}
    </div>
  );
}

/** The box model, nested as browser developer tools draw it: the space round the layer, its border, its padding, its content. */
function BoxModelView({ box }: { box: NonNullable<ReturnType<typeof boxModel>> }) {
  const ring = (label: string, sides: { top: number; right: number; bottom: number; left: number } | null, tone: string, inner: React.ReactNode) => (
    <div role="group" aria-label={label} className={`grid grid-cols-[auto_1fr_auto] items-center gap-1 rounded-[6px] border border-dashed px-1.5 py-1 text-center text-[11px] tabular-nums ${tone}`}>
      <span className="col-span-3 flex justify-between text-faint">
        <span>{label}</span>
        <span>{sides ? sides.top : '–'}</span>
        <span />
      </span>
      <span>{sides ? sides.left : '–'}</span>
      {inner}
      <span>{sides ? sides.right : '–'}</span>
      <span className="col-span-3">{sides ? sides.bottom : '–'}</span>
    </div>
  );
  return ring(
    'Margin',
    box.margin,
    'border-line',
    ring('Border', box.border, 'border-warning/60', ring('Padding', box.padding, 'border-success/60', <span className="rounded-[4px] bg-selected px-1 py-0.5 text-ink">{box.content.width} × {box.content.height}</span>)),
  );
}

/** Units, scales and colour format for the code, kept for this person on this device. */
function CodeSettings({ options, onChange }: { options: CodeOptions; onChange: (change: Partial<CodeOptions>) => void }) {
  return (
    <details className={`px-2.5 py-1.5 ${WELL}`}>
      <summary className="cursor-pointer text-dim">Code settings</summary>
      <div className="mt-2 flex flex-col gap-1.5">
        <Row>
          <span className="w-20 flex-none text-dim">CSS unit</span>
          <select aria-label="CSS unit" className="ev-field min-w-0 flex-1" value={options.cssUnit} onChange={(event) => onChange({ cssUnit: event.currentTarget.value as CodeOptions['cssUnit'] })}>
            <option value="px">px</option>
            <option value="rem">rem</option>
          </select>
          <input aria-label="Root font size in pixels" type="number" min={1} className="ev-field w-14 flex-none" value={options.remBase} disabled={options.cssUnit !== 'rem'} onChange={(event) => onChange({ remBase: Number(event.currentTarget.value) || 16 })} onKeyDown={(event) => event.stopPropagation()} />
        </Row>
        {options.cssUnit === 'rem' && (
          <label className="flex items-center gap-2 text-dim">
            <input type="checkbox" checked={options.remTextOnly} onChange={(event) => onChange({ remTextOnly: event.currentTarget.checked })} />
            rem for type only
          </label>
        )}
        <Row>
          <span className="w-20 flex-none text-dim">iOS unit</span>
          <select aria-label="iOS unit" className="ev-field min-w-0 flex-1" value={options.iosUnit} onChange={(event) => onChange({ iosUnit: event.currentTarget.value as CodeOptions['iosUnit'] })}>
            <option value="pt">pt</option>
            <option value="px">px</option>
          </select>
          <input aria-label="iOS unit scale" type="number" min={0.25} step={0.25} className="ev-field w-14 flex-none" value={options.iosScale} onChange={(event) => onChange({ iosScale: Number(event.currentTarget.value) || 1 })} onKeyDown={(event) => event.stopPropagation()} />
        </Row>
        <Row>
          <span className="w-20 flex-none text-dim">Android</span>
          <select aria-label="Android unit" className="ev-field min-w-0 flex-1" value={options.androidUnit} onChange={(event) => onChange({ androidUnit: event.currentTarget.value as CodeOptions['androidUnit'] })}>
            <option value="dp">dp</option>
            <option value="px">px</option>
          </select>
          <select aria-label="Android text unit" className="ev-field w-14 flex-none" value={options.androidTextUnit} onChange={(event) => onChange({ androidTextUnit: event.currentTarget.value as CodeOptions['androidTextUnit'] })}>
            <option value="sp">sp</option>
            <option value="dp">dp</option>
            <option value="px">px</option>
          </select>
          <input aria-label="Android unit scale" type="number" min={0.25} step={0.25} className="ev-field w-14 flex-none" value={options.androidScale} onChange={(event) => onChange({ androidScale: Number(event.currentTarget.value) || 1 })} onKeyDown={(event) => event.stopPropagation()} />
        </Row>
        <Row>
          <span className="w-20 flex-none text-dim">Colours</span>
          <select aria-label="Colour format" className="ev-field min-w-0 flex-1" value={options.colorFormat} onChange={(event) => onChange({ colorFormat: event.currentTarget.value as CodeOptions['colorFormat'] })}>
            <option value="HEX">Hex</option>
            <option value="RGB">RGB</option>
            <option value="HSL">HSL</option>
            <option value="OKLCH">OKLCH</option>
          </select>
        </Row>
        <label className="flex items-center gap-2 text-dim">
          <input type="checkbox" checked={options.variables} onChange={(event) => onChange({ variables: event.currentTarget.checked })} />
          Name variables (var(), code syntax)
        </label>
      </div>
    </details>
  );
}

const STATUS_FILTERS: { label: string; statuses: DevStatus[] | null }[] = [
  { label: 'All', statuses: null },
  { label: 'Ready', statuses: ['READY'] },
  { label: 'Changed', statuses: ['CHANGED'] },
  { label: 'Completed', statuses: ['COMPLETED'] },
];

/** The ready-for-development view: every marked layer in the file, with a count of each status, filtered and sorted. */
function PageInspect() {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const showAnnotations = useEditor((s) => s.showAnnotations);
  const categories = useEditor((s) => s.annotationCategories);
  const [filter, setFilter] = useState(0);
  const [sort, setSort] = useState<DevStatusSort>('PAGE');
  const counts = useMemo(() => devStatusCounts(doc), [doc]);
  const wanted = STATUS_FILTERS[filter]?.statuses ?? null;
  const marked = useMemo(() => devStatusList(doc, { statuses: wanted ?? undefined, sort }), [doc, wanted, sort]);
  const notes = useMemo(() => annotationsOn(doc, pageId, categories ?? undefined), [doc, pageId, categories]);
  const fileCategories = useMemo(() => annotationCategoryList(doc), [doc]);
  const pageMeasurements = useMemo(() => measurementsOn(doc, pageId), [doc, pageId]);
  const measuring = useEditor((s) => s.measuring);
  const go = (page: NodeId, layerId: NodeId): void => {
    store.getState().setPage(page);
    store.getState().setSelection([layerId]);
  };
  return (
    <>
      <Section title="Developer mode">
        <p className={`m-0 px-3 py-2.5 leading-[1.5] text-dim ${WELL}`}>Select a layer to see its measurements, colours, type and code. Move the pointer over another layer to measure the distance to it; press Shift+M to keep measurements between edges. The canvas does not move or resize layers while this tab is open.</p>
      </Section>
      <Section title="Development status">
        <div role="radiogroup" aria-label="Show statuses" className="ev-segmented">
          {STATUS_FILTERS.map((entry, index) => {
            const count = entry.statuses ? entry.statuses.reduce((sum, status) => sum + counts[status], 0) : counts.READY + counts.CHANGED + counts.COMPLETED;
            return (
              <button
                key={entry.label}
                type="button"
                role="radio"
                aria-checked={filter === index}
                className={`h-6 min-w-0 flex-1 cursor-pointer rounded-[7px] border-0 text-[11px] font-medium ${filter === index ? 'bg-[image:var(--ev-button)] text-ink shadow-[var(--ev-raise)]' : 'bg-transparent text-dim hover:text-ink'}`}
                onClick={() => setFilter(index)}
              >
                {entry.label} {count}
              </button>
            );
          })}
        </div>
        <select aria-label="Sort marked layers" className="ev-field" value={sort} onChange={(event) => setSort(event.currentTarget.value as DevStatusSort)}>
          <option value="PAGE">By page</option>
          <option value="RECENT">Most recently marked</option>
          <option value="NAME">By name</option>
        </select>
        {marked.length === 0 && <p className={EMPTY}>{counts.READY + counts.CHANGED + counts.COMPLETED === 0 ? 'Nothing is marked yet. Select a frame and choose “Ready for development”.' : 'Nothing has this status.'}</p>}
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0" aria-label="Marked for development">
          {marked.map(({ pageId: page, layer }) => (
            <li key={layer.id} className="-mx-1.5 flex items-center">
              <button type="button" className={`${LINK_ROW} h-7 min-w-0 flex-1 items-center gap-2`} onClick={() => go(page, layer.id)}>
                <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none rounded-full ${STATUS_DOT[layer.devStatus]}`} />
                <span className="min-w-0 flex-1 truncate">{layer.name}</span>
                <span className="flex-none text-[11px] text-dim">{STATUS_LABELS[layer.devStatus]}</span>
              </button>
              <button type="button" className="ev-icon-button flex-none" aria-label={`Open ${layer.name} in focus view`} title="Focus view" onClick={() => store.getState().setFocus(layer.id)}>
                <Icon name="chevronRight" />
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Annotations on this page">
        <label className="flex items-center gap-2 text-dim">
          <input type="checkbox" checked={showAnnotations} onChange={(event) => store.getState().setShowAnnotations(event.currentTarget.checked)} />
          Show annotations on the canvas
        </label>
        <div role="group" aria-label="Annotation categories" className="flex flex-wrap gap-1">
          {fileCategories.map((category) => {
            const on = categories === null || categories.includes(category.id);
            return (
              <button
                key={category.id}
                type="button"
                aria-pressed={on}
                className={`ev-button !h-6 !gap-1 !px-2 text-[11px] ${on ? '' : 'opacity-50'}`}
                onClick={() => {
                  const ids = fileCategories.map((each) => each.id);
                  const current: AnnotationCategory[] = categories ?? ids;
                  const next = on ? current.filter((each) => each !== category.id) : [...current, category.id];
                  store.getState().setAnnotationCategories(ids.every((id) => next.includes(id)) ? null : next);
                }}
              >
                <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: category.color }} />
                {category.label}
              </button>
            );
          })}
        </div>
        {notes.length === 0 && <p className={EMPTY}>No annotations on this page.</p>}
        <ol className="m-0 flex list-none flex-col gap-0.5 p-0" aria-label="Annotations on this page">
          {notes.map((placed) => (
            <li key={placed.annotation.id} className="-mx-1.5">
              <button type="button" className={`${LINK_ROW} items-start gap-2 py-1.5 leading-[1.45]`} onClick={() => go(pageId, placed.layerId)}>
                <span className="min-w-4 flex-none text-right tabular-nums text-dim">{placed.number}.</span>
                <span className="min-w-0 flex-1 break-words">
                  {annotationCategoryOf(doc, placed.annotation.category) && <span className="mr-1 text-[10.5px] font-semibold uppercase text-dim">{annotationCategoryOf(doc, placed.annotation.category)?.label}</span>}
                  {placed.annotation.text} <span className="text-dim">({isLayer(doc.nodes[placed.layerId]) ? doc.nodes[placed.layerId]?.name : ''})</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        <CategoryEditor doc={doc} />
      </Section>
      <Section
        title="Measurements on this page"
        action={
          <button type="button" aria-pressed={measuring} className="ev-button !h-6 !px-2 text-[11px]" title="Drag from an edge of a layer to an edge of another (Shift+M)" onClick={() => store.getState().setMeasuring(!measuring)}>
            {measuring ? 'Measuring' : 'Measure'}
          </button>
        }
      >
        {pageMeasurements.length === 0 ? <p className={EMPTY}>No measurements. Press Shift+M, then drag from an edge of a layer to an edge of another.</p> : <MeasurementList doc={doc} items={pageMeasurements} />}
      </Section>
    </>
  );
}

/** Kept measurements, each with its distance, its own text and its offset to edit, and a button to delete it. */
function MeasurementList({ doc, items }: { doc: Document; items: ReturnType<typeof measurementsOn> }) {
  const { store } = useEditorContext();
  const selected = useEditor((s) => s.selectedMeasurement);
  return (
    <ul aria-label="Measurements" className="m-0 flex list-none flex-col gap-1.5 p-0">
      {items.map((geometry, index) => (
        <li key={geometry.measurement.id} className={`flex flex-col gap-1.5 p-1.5 ${WELL} ${selected === geometry.measurement.id ? 'ring-1 ring-accent' : ''}`}>
          <div className="flex items-center gap-1.5">
            <button type="button" className="min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left text-ink" onClick={() => store.getState().setSelectedMeasurement(geometry.measurement.id)}>
              {describeMeasurement(doc, geometry)}
            </button>
            <button type="button" className="ev-icon-button flex-none" aria-label={`Delete measurement ${index + 1}`} title="Delete" onClick={() => store.getState().apply('Delete measurement', (d) => removeMeasurement(d, geometry.measurement.id))}>
              <Icon name="close" />
            </button>
          </div>
          <MeasurementFields id={geometry.measurement.id} index={index} text={geometry.measurement.freeText ?? ''} offset={geometry.measurement.offset} />
        </li>
      ))}
    </ul>
  );
}

function MeasurementFields({ id, index, text, offset }: { id: string; index: number; text: string; offset: number }) {
  const { store } = useEditorContext();
  return (
    <Row>
      <CommitInput label={`Text of measurement ${index + 1}`} value={text} placeholder="Its own text (the distance when empty)" onCommit={(value) => store.getState().apply('Change measurement', (d) => updateMeasurement(d, id, { freeText: value }))} />
      <input
        key={offset}
        aria-label={`Offset of measurement ${index + 1}`}
        title="How far the line is moved off the middle"
        type="number"
        className="ev-field w-16 flex-none"
        defaultValue={offset}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        onBlur={(event) => {
          const value = Number(event.currentTarget.value);
          if (Number.isFinite(value) && value !== offset) store.getState().apply('Change measurement', (d) => updateMeasurement(d, id, { offset: value }));
        }}
      />
    </Row>
  );
}

/** The measurement selected on the canvas: shown above whatever else the tab shows, to edit or delete. */
function SelectedMeasurement({ id }: { id: string }) {
  const { store } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const found = measurementById(doc, id);
  const geometry = found ? measurementGeometry(doc, found) : null;
  if (!geometry) return null;
  return (
    <Section
      title="Measurement"
      action={
        <button type="button" className="ev-icon-button" aria-label="Delete the selected measurement" title="Delete (Delete)" onClick={() => {
          store.getState().apply('Delete measurement', (d) => removeMeasurement(d, id));
          store.getState().setSelectedMeasurement(null);
        }}>
          <Icon name="close" />
        </button>
      }
    >
      <p className={`m-0 px-2.5 py-1.5 ${WELL}`}>{describeMeasurement(doc, geometry)}</p>
      <MeasurementFields id={id} index={0} text={geometry.measurement.freeText ?? ''} offset={geometry.measurement.offset} />
    </Section>
  );
}

/** The file's annotation categories: rename, recolour, delete, and make new ones. */
function CategoryEditor({ doc }: { doc: Document }) {
  const { store } = useEditorContext();
  const list = annotationCategoryList(doc);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#0ea5e9');
  return (
    <details className={`px-2.5 py-1.5 ${WELL}`}>
      <summary className="cursor-pointer text-dim">Edit categories</summary>
      <ul aria-label="Annotation categories of the file" className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
        {list.map((category) => (
          <li key={category.id} className="flex items-center gap-1.5">
            <input
              type="color"
              aria-label={`Colour of ${category.label}`}
              className="h-6 w-7 flex-none cursor-pointer rounded border border-line bg-transparent p-0"
              value={category.color}
              onChange={(event) => store.getState().apply('Change annotation category', (d) => updateAnnotationCategory(d, category.id, { color: event.currentTarget.value }))}
            />
            <CommitInput label={`Name of ${category.label}`} value={category.label} onCommit={(label) => store.getState().apply('Rename annotation category', (d) => updateAnnotationCategory(d, category.id, { label }))} />
            <button type="button" className="ev-icon-button flex-none" aria-label={`Delete category ${category.label}`} title="Delete: its notes keep their text" onClick={() => store.getState().apply('Delete annotation category', (d) => removeAnnotationCategory(d, category.id))}>
              <Icon name="close" />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="mt-2 flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          store.getState().apply('Add annotation category', (d) => addAnnotationCategory(d, name, color)?.doc ?? d);
          setName('');
        }}
      >
        <input type="color" aria-label="Colour of the new category" className="h-6 w-7 flex-none cursor-pointer rounded border border-line bg-transparent p-0" value={color} onChange={(event) => setColor(event.currentTarget.value)} />
        <input aria-label="New category" className="ev-field min-w-0 flex-1" placeholder="New category, for example Motion" value={name} onChange={(event) => setName(event.currentTarget.value)} onKeyDown={(event) => event.stopPropagation()} />
        <button type="submit" className="ev-button !h-7 flex-none !px-3" disabled={!name.trim()}>
          Add
        </button>
      </form>
    </details>
  );
}

/** Several layers selected: what they share, or "Mixed", and their CSS one after the other. */
function SelectionInspect({ ids, doc }: { ids: NodeId[]; doc: Document }) {
  const settings = useDevSettings();
  const rows = useMemo(() => inspectSelection(doc, ids), [doc, ids]);
  const code = useMemo(() => ids.map((id) => `/* ${doc.nodes[id]?.name ?? ''} */\n${codeFor(doc, id, settings.target === 'CSS' || settings.target === 'TAILWIND' || settings.target === 'SWIFT' || settings.target === 'COMPOSE' || settings.target === 'UIKIT' ? settings.target : 'CSS', false, settings.options)}`).join('\n\n'), [doc, ids, settings]);
  return (
    <>
      <Section title="Selection">
        <dl className={`m-0 flex flex-col divide-y divide-line/60 px-2.5 py-0.5 ${WELL}`} aria-label="Selection">
          {rows.map((row) => (
            <div key={row.label} className="flex items-start gap-2 py-[6px]">
              <dt className="w-[84px] flex-none text-dim">{row.label}</dt>
              <dd className="m-0 min-w-0 flex-1 select-text break-words tabular-nums text-ink">{row.value}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Code">
        <CodeBlock label="Code for the selected layers" code={code} />
      </Section>
    </>
  );
}

export function InspectPanel() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const selectedMeasurement = useEditor((s) => s.selectedMeasurement);
  const layers = selection.map((id) => doc.nodes[id]).filter(isLayer);
  return (
    <aside aria-label="Inspect" className="h-full overflow-y-auto" data-text-tools>
      <DevSearch />
      {selectedMeasurement && <SelectedMeasurement id={selectedMeasurement} />}
      {layers.length === 0 && <PageInspect />}
      {layers.length === 1 && <LayerInspect key={(layers[0] as LayerNode).id} layer={layers[0] as LayerNode} />}
      {layers.length > 1 && <SelectionInspect ids={layers.map((layer) => layer.id)} doc={doc} />}
    </aside>
  );
}
