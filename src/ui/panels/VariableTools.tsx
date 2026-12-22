import { useRef } from 'react';
import { exportTokens, importDtcg, importCssVariables, previewAllModes, tokenizeSelection, type Document, type NodeId, type TokenCodeFormat, type VariableFilter, type VariableType } from '../../core';
import { useEditor, useEditorContext } from '../editor/EditorContext';

/**
 * The extra tools of the variables dialog and the Variables section:
 * importing and exporting design tokens (W3C DTCG, CSS, SCSS, Tailwind,
 * Swift, Kotlin), searching and filtering the table, previewing a frame in
 * every mode, and turning a selection's raw values into variables.
 */

const FORMATS: { id: TokenCodeFormat; label: string }[] = [
  { id: 'dtcg', label: 'Design tokens (DTCG JSON)' },
  { id: 'css', label: 'CSS custom properties' },
  { id: 'scss', label: 'SCSS' },
  { id: 'tailwind', label: 'Tailwind theme' },
  { id: 'swift', label: 'SwiftUI' },
  { id: 'kotlin', label: 'Jetpack Compose' },
];

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: name.endsWith('.json') ? 'application/json' : 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The mode a token file is for, from its name: "Theme.Dark.tokens.json" is Dark, "dark.json" is dark. */
export function modeFromFileName(name: string): string {
  const parts = name.replace(/\.(tokens\.)?json$/i, '').split('.');
  return (parts.length > 1 ? parts[parts.length - 1] : parts[0]) || 'Mode 1';
}

export function TokenImportExport({ collectionId, onImported }: { collectionId?: string; onImported?: (id: string, message: string) => void }) {
  const { store } = useEditorContext();
  const input = useRef<HTMLInputElement>(null);
  const read = async (files: FileList): Promise<void> => {
    const list = await Promise.all([...files].map(async (file) => ({ name: file.name, text: await file.text() })));
    let message = '';
    let id = '';
    store.getState().apply('Import tokens', (doc: Document) => {
      const css = list.filter((file) => /\.css$/i.test(file.name));
      if (css.length > 0) {
        const out = importCssVariables(doc, css.map((file) => file.text).join('\n'));
        id = out.report.collectionId ?? '';
        message = `${out.report.created.length} created, ${out.report.skipped.length} skipped`;
        return out.doc;
      }
      const parsed: { modeName: string; json: unknown }[] = [];
      for (const file of list) {
        try {
          parsed.push({ modeName: modeFromFileName(file.name), json: JSON.parse(file.text) });
        } catch {
          message = `${file.name} is not JSON`;
        }
      }
      const out = importDtcg(doc, parsed, collectionId ? { collectionId } : { collectionName: list[0]?.name.split('.')[0] });
      id = out.report.collectionId ?? '';
      message = `${out.report.created.length} created, ${out.report.updated.length} updated, ${out.report.skipped.length} skipped`;
      return out.doc;
    });
    onImported?.(id, message);
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".json,.css,application/json,text/css"
        multiple
        hidden
        aria-label="Token files"
        onChange={(event) => {
          if (event.currentTarget.files) void read(event.currentTarget.files);
          event.currentTarget.value = '';
        }}
      />
      <button type="button" className="ev-button !h-7 flex-none !px-3" title="Import W3C design tokens (one JSON file per mode) or CSS custom properties" onClick={() => input.current?.click()}>
        Import tokens…
      </button>
      <select
        aria-label="Export tokens"
        className="ev-field !w-36 flex-none"
        value=""
        onChange={(event) => {
          const format = event.currentTarget.value as TokenCodeFormat;
          if (!format) return;
          for (const file of exportTokens(store.getState().doc, format)) download(file.name, file.text);
        }}
      >
        <option value="">Export tokens…</option>
        {FORMATS.map((format) => (
          <option key={format.id} value={format.id}>
            {format.label}
          </option>
        ))}
      </select>
    </>
  );
}

const TYPES: { id: VariableType | ''; label: string }[] = [
  { id: '', label: 'All types' },
  { id: 'COLOR', label: 'Colour' },
  { id: 'FLOAT', label: 'Number' },
  { id: 'STRING', label: 'String' },
  { id: 'BOOLEAN', label: 'Boolean' },
  { id: 'EASING', label: 'Easing' },
  { id: 'TIMING', label: 'Timing' },
];

export function VariableFilterBar({ filter, onChange }: { filter: VariableFilter; onChange: (filter: VariableFilter) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="search"
        aria-label="Search variables"
        placeholder="Search name, value or group"
        className="ev-field !w-56 flex-none"
        value={filter.query ?? ''}
        onChange={(event) => onChange({ ...filter, query: event.currentTarget.value })}
      />
      <select aria-label="Filter by type" className="ev-field !w-28 flex-none" value={filter.type ?? ''} onChange={(event) => onChange({ ...filter, type: (event.currentTarget.value || undefined) as VariableType | undefined })}>
        {TYPES.map((type) => (
          <option key={type.id} value={type.id}>
            {type.label}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1.5 text-[11px] text-dim">
        <input type="checkbox" aria-label="Only unused variables" checked={filter.unused === true} onChange={(event) => onChange({ ...filter, unused: event.currentTarget.checked || undefined })} />
        Unused
      </label>
      <label className="flex items-center gap-1.5 text-[11px] text-dim">
        <input type="checkbox" aria-label="Only broken aliases" checked={filter.brokenAlias === true} onChange={(event) => onChange({ ...filter, brokenAlias: event.currentTarget.checked || undefined })} />
        Broken aliases
      </label>
    </div>
  );
}

/** "Preview all modes" for a frame, and "Create variables" for a selection, in the Variables section. */
export function SelectionVariableTools({ ids, frameId }: { ids: NodeId[]; frameId: NodeId | null }) {
  const { store } = useEditorContext();
  const table = useEditor((s) => s.doc.variableCollections);
  const collections = Object.values(table).filter((collection) => collection.modes.length > 1);
  return (
    <div className="flex flex-wrap gap-1.5">
      <button
        type="button"
        className="ev-button !h-6 !px-2 !text-[11px]"
        title="Make a variable of every raw colour, radius and spacing in the selection, and bind it"
        onClick={() => store.getState().apply('Create variables from selection', (doc) => tokenizeSelection(doc, ids).doc)}
      >
        Create variables from selection
      </button>
      {frameId &&
        collections.map((collection) => (
          <button
            key={collection.id}
            type="button"
            className="ev-button !h-6 !px-2 !text-[11px]"
            title={`Copy the frame once for each mode of ${collection.name}, side by side`}
            onClick={() => store.getState().apply('Preview all modes', (doc) => previewAllModes(doc, frameId, collection.id).doc)}
          >
            Preview all {collection.name} modes
          </button>
        ))}
    </div>
  );
}
