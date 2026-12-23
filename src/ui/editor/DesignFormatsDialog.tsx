import { useEffect, useMemo, useState } from 'react';
import { getAncestorIds, isLayer, nameFromFile, type Document, type NodeId, type Point } from '../../core';
import { DESIGN_EXPORTS, DESIGN_FORMAT_LABELS, DESIGN_IMPORT_ACCEPT, detectDesignFormat, FormatImportError, type DesignExport } from '../../core/formats';
import { rasterizeLayer } from '../../engine/export/raster';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { desktopBridge } from '../../persistence/desktop';
import { pickFile } from '../../persistence/diskIO';
import { exportDesign, readDesignBytes, saveDesignImages } from '../../persistence/formats';
import { snapshotPage } from '../../persistence/formats/html';
import { DESIGN_EXPORT_EVENT, DESIGN_IMPORT_EVENT, placeDesignOnPage } from '../../state/designFormats';
import { Dialog } from '../components/Dialog';
import { useEditor, useEditorContext, type EditorContextValue } from './EditorContext';
import { downloadBytes, exportEnvironment } from './exporting';

/**
 * File ▸ Import from / Export to Photoshop, After Effects, Framer, Pencil.
 * Importing places the file's boards on the open page and says what was left
 * out; exporting writes the selected frame (or the file, for Pencil) and says
 * what could not be written. Dropping such a file on the canvas imports it too.
 */

const EXTENSIONS = DESIGN_IMPORT_ACCEPT;

/** Whether a dropped file may be another app's (by its name); its bytes decide. */
export function mayBeDesignFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** Reads other apps' files and puts them on the page. Returns what was left out, a line per thing; throws nothing for files it cannot read (they are listed). */
export async function importDesignFiles(context: Pick<EditorContextValue, 'store' | 'storage' | 'images'>, files: readonly File[], at?: Point): Promise<{ placed: NodeId[]; notes: string[]; rejected: File[] }> {
  const notes: string[] = [];
  const placed: NodeId[] = [];
  const rejected: File[] = [];
  const measurer = getBrowserMeasurer() ?? undefined;
  let corner = at;
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!detectDesignFormat(file.name, bytes)) {
      rejected.push(file);
      continue;
    }
    try {
      const design = await readDesignBytes(bytes, file.name, { measurer, snapshot: (page) => snapshotPage(page) });
      await saveDesignImages(context.storage, design);
      for (const [hash, image] of Object.entries(design.images)) {
        const copy = new Uint8Array(image.bytes.byteLength);
        copy.set(image.bytes);
        await context.images.put(hash, { mimeType: image.mimeType, bytes: copy.buffer }).catch(() => undefined);
      }
      const ids = placeDesignOnPage(context.store, design, nameFromFile(file.name), measurer, corner);
      placed.push(...ids);
      if (corner) corner = { x: corner.x + 40, y: corner.y + 40 };
      for (const warning of design.warnings) notes.push(`${file.name} (${design.format}): ${warning}`);
    } catch (error) {
      notes.push(`${file.name}: ${error instanceof FormatImportError ? error.message : `It could not be imported. ${error instanceof Error ? error.message : ''}`}`);
    }
  }
  return { placed, notes, rejected };
}

/** The layer to export: the selected one's top frame on the page, or the first frame of the page. */
function exportRoot(doc: Document, selection: readonly NodeId[], pageId: NodeId): NodeId | null {
  const first = selection[0];
  if (first && isLayer(doc.nodes[first])) {
    const chain = [first, ...getAncestorIds(doc, first)];
    // The outermost frame below the page, or the selected layer itself.
    const frames = chain.filter((id) => doc.nodes[id]?.type === 'FRAME');
    return frames[frames.length - 1] ?? first;
  }
  const top = Object.values(doc.nodes).find((node) => isLayer(node) && node.parentId === pageId && node.type === 'FRAME');
  return top?.id ?? null;
}

const GROUPS: { app: string; kinds: DesignExport[]; note: string }[] = [
  { app: 'Photoshop', kinds: ['psd'], note: 'A layered .psd: each layer a pixel layer (text too, named after it), groups and frames as groups, frames that clip with a vector mask, opacity, blend modes and visibility kept, and the flattened picture.' },
  { app: 'After Effects', kinds: ['aejsx', 'lottie', 'dotlottie'], note: 'The frame and its motion timeline. The .jsx script rebuilds the layers, shapes and keyframes inside After Effects (File ▸ Scripts ▸ Run Script File…). Lottie files play in lottie-web and the Lottie apps, and open in After Effects with a Lottie importer.' },
  { app: 'Framer', kinds: ['framer'], note: 'Data for the “Evora Import” Framer plugin (plugins/framer-evora-import in Evora’s repository), which makes the frames, stacks, text and pictures in Framer. To paste a single graphic instead, use Copy as SVG.' },
  { app: 'Pencil', kinds: ['pen', 'ep'], note: '.pen for pencil.dev (pages, frames with their layout, shapes, text, pictures); .ep for Evolus Pencil (each top-level frame a page).' },
];

export function DesignExportDialog({ onClose }: { onClose: () => void }) {
  const { store, storage, images } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const pageId = useEditor((s) => s.pageId);
  const root = useMemo(() => exportRoot(doc, selection, pageId), [doc, selection, pageId]);
  const [kind, setKind] = useState<DesignExport>('psd');
  const [scale, setScale] = useState(1);
  const [fps, setFps] = useState(60);
  const [allPages, setAllPages] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ title: string; lines: string[] } | null>(null);
  const info = DESIGN_EXPORTS[kind];
  const needsLayer = info.scope === 'layer';
  const rootName = root ? doc.nodes[root]?.name : null;

  const run = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      const env = exportEnvironment(storage, images);
      const current = store.getState().doc;
      const out = await exportDesign(kind, current, root, { loadAsset: (hash) => storage.loadAsset(hash), rasterize: async (d, id, hidden, s) => rasterizeLayer(d, id, hidden, s, env), measurer: getBrowserMeasurer() ?? undefined }, { scale, fps, pageIds: allPages ? undefined : [store.getState().pageId] });
      const bridge = desktopBridge();
      if (bridge) {
        const saved = await bridge.save({ path: null, suggestedName: out.name, kind: 'export', extension: out.extension, filterName: info.label, data: out.bytes });
        if (!saved) {
          setBusy(false);
          return;
        }
      } else downloadBytes(out.name, out.mimeType, out.bytes);
      setResult({ title: out.warnings.length > 0 ? `${out.name} was written. What it could not hold:` : `${out.name} was written.`, lines: out.warnings });
    } catch (error) {
      setResult({ title: 'The export did not work.', lines: [error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '') : String(error)] });
    }
    setBusy(false);
  };

  return (
    <Dialog
      title="Export to other apps"
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="ev-button" onClick={onClose}>
            Close
          </button>
          <button type="button" className="ev-button ev-button-primary" disabled={busy || (needsLayer && !root)} onClick={() => void run()}>
            {busy ? 'Exporting…' : 'Export'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[12px]">
        <p className="m-0 text-dim">{needsLayer ? (rootName ? `Exports “${rootName}”.` : 'Select a frame to export.') : allPages ? 'Exports every page of the file.' : 'Exports this page.'}</p>
        {GROUPS.map((group) => (
          <fieldset key={group.app} className="m-0 flex flex-col gap-1 border-0 p-0">
            <legend className="mb-1 p-0 text-[11px] font-semibold text-ink">{group.app}</legend>
            {group.kinds.map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input type="radio" name="design-export" checked={kind === k} onChange={() => setKind(k)} />
                <span>{DESIGN_EXPORTS[k].label}</span>
              </label>
            ))}
            {group.kinds.includes(kind) && <p className="m-0 text-[11px] text-faint">{group.note}</p>}
          </fieldset>
        ))}
        {kind === 'psd' && (
          <label className="flex items-center gap-2 text-dim">
            Scale
            <select className="ev-input !h-7 w-20" value={scale} onChange={(event) => setScale(Number(event.target.value))}>
              {[0.5, 1, 2, 3].map((s) => (
                <option key={s} value={s}>{`${s}x`}</option>
              ))}
            </select>
          </label>
        )}
        {(kind === 'lottie' || kind === 'dotlottie' || kind === 'aejsx') && (
          <label className="flex items-center gap-2 text-dim">
            Frames per second
            <select className="ev-input !h-7 w-20" value={fps} onChange={(event) => setFps(Number(event.target.value))}>
              {[24, 25, 30, 60].map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
        )}
        {!needsLayer && (
          <label className="flex items-center gap-2 text-dim">
            <input type="checkbox" checked={allPages} onChange={(event) => setAllPages(event.target.checked)} />
            Every page (otherwise only this page)
          </label>
        )}
        {result && (
          <div role="status" className="flex flex-col gap-1 rounded-md bg-field p-2">
            <p className="m-0 font-semibold">{result.title}</p>
            {result.lines.length > 0 && (
              <ul className="m-0 flex max-h-40 list-disc flex-col gap-0.5 overflow-auto pl-4 text-[11px] text-dim">
                {result.lines.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** What an import left out, after it is placed. */
export function ImportReport({ report, onClose }: { report: { title: string; lines: string[] }; onClose: () => void }) {
  return (
    <Dialog
      title="Import"
      onClose={onClose}
      width={520}
      footer={
        <button type="button" className="ev-button ev-button-primary" onClick={onClose}>
          OK
        </button>
      }
    >
      <p className="m-0 mb-2 text-[12px]">{report.title}</p>
      {report.lines.length > 0 && (
        <ul className="m-0 flex max-h-72 list-disc flex-col gap-1 overflow-auto pl-4 text-[11.5px] text-dim">
          {report.lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** Opens the import and export dialogs when their commands ask. */
export function DesignFormatsMount() {
  const context = useEditorContext();
  const [exporting, setExporting] = useState(false);
  const [report, setReport] = useState<{ title: string; lines: string[] } | null>(null);
  useEffect(() => {
    const onExport = (): void => setExporting(true);
    const onImport = (): void => {
      void (async () => {
        const file = await pickFile([...EXTENSIONS, 'application/json', 'text/html'].join(','));
        if (!file) return;
        setReport({ title: `Importing ${file.name}…`, lines: [] });
        const out = await importDesignFiles(context, [file]);
        if (out.rejected.length > 0) setReport({ title: `${file.name} is not a file Evora imports from other apps.`, lines: [`Evora imports ${Object.values(DESIGN_FORMAT_LABELS).join(', ')} files.`] });
        else if (out.notes.length > 0) setReport({ title: out.placed.length > 0 ? `${file.name} was imported. What it had that Evora could not bring over:` : `${file.name} could not be imported.`, lines: out.notes });
        else setReport(null);
      })();
    };
    window.addEventListener(DESIGN_EXPORT_EVENT, onExport);
    window.addEventListener(DESIGN_IMPORT_EVENT, onImport);
    return () => {
      window.removeEventListener(DESIGN_EXPORT_EVENT, onExport);
      window.removeEventListener(DESIGN_IMPORT_EVENT, onImport);
    };
  }, [context]);
  return (
    <>
      {exporting && <DesignExportDialog onClose={() => setExporting(false)} />}
      {report && <ImportReport report={report} onClose={() => setReport(null)} />}
    </>
  );
}
