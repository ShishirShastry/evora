import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { exportFileName, getPageIdOf, iconsIn, mediaTypeOf, newExportSetting, sourceFileName, sourceFilesOf, uniqueFileNames, type Document, type FoundIcon, type LayerNode, type SourceFile } from '../../core';
import { svgOf } from '../../engine/export/export';
import { ComponentListThumbnail } from '../components/ComponentPicker';
import { downloadBytes, exportEnvironment, runExport } from '../editor/exporting';
import { useEditorContext } from '../editor/EditorContext';
import { copyText, WELL } from './inspectParts';
import { Row, Section } from './panelParts';
import { RowsInView } from './RowsInView';

/** What was done with an asset, said for a moment; nothing is said once the panel shows something else. */
function useSaid(): [string, (text: string) => void] {
  const [said, setSaid] = useState('');
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  return [said, (text) => live.current && setSaid(text)];
}

const ICON_ROW = 40;
/** Mid grey: both a black and a white icon can be seen on it, in either theme. */
const ICON_BACKDROP = 'bg-[#8c8c8c] p-0.5';
const SMALL = 'ev-button !h-6 flex-none !px-1.5 text-[11px]';

/** The icons in the selected frame: each different one once, to copy or save, or all of them together in a ZIP archive. */
export function IconsSection({ doc, layer }: { doc: Document; layer: LayerNode }) {
  const { store, storage, images } = useEditorContext();
  // Looking through a large frame can wait until what was clicked is shown.
  const looked = useDeferredValue(doc, null as Document | null);
  const icons = useMemo(() => (looked?.nodes[layer.id] ? iconsIn(looked, layer.id) : []), [looked, layer.id]);
  const [said, say] = useSaid();
  if (icons.length === 0) return null;
  const save = (chosen: readonly FoundIcon[], format: 'SVG' | 'PNG'): void => {
    say('Exporting…');
    const setting = newExportSetting({ format });
    const names = uniqueFileNames(chosen.map((icon) => exportFileName(icon.name, setting)));
    const targets = chosen.map((icon, index) => ({ nodeId: icon.ids[0] as string, setting, fileName: names[index] as string }));
    runExport(doc, targets, exportEnvironment(storage, images), `${layer.name} icons`)
      .then((out) => say(out.files.length === 0 ? (out.warnings[0] ?? 'Nothing was exported.') : out.files.length === 1 ? `Saved ${out.files[0]?.name}.` : `Saved ${out.files.length} icons in one ZIP file.`))
      .catch(() => say('The export failed.'));
  };
  const copy = (icon: FoundIcon): void => {
    svgOf(doc, icon.ids[0] as string, exportEnvironment(storage, images)).then(
      (svg) => copyText(svg, () => say(`Copied ${icon.name} as SVG.`)),
      () => say('The icon could not be drawn.'),
    );
  };
  const select = (icon: FoundIcon): void => {
    const pageId = getPageIdOf(doc, layer.id);
    if (pageId && store.getState().pageId !== pageId) store.getState().setPage(pageId);
    store.getState().setSelection(icon.ids.slice(0, 1));
  };
  return (
    <Section title="Icons" action={<span className="text-[11px] text-dim">{icons.length}</span>}>
      <RowsInView
        label="Icons in this layer"
        count={icons.length}
        rowHeight={ICON_ROW}
        maxHeight={ICON_ROW * 7}
        className="-mx-1.5"
        row={(index) => {
          const icon = icons[index] as FoundIcon;
          return (
            <div className="flex h-full items-center gap-1 rounded-[6px] px-1.5 hover:bg-hover">
              <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left text-ink" title={`${icon.name} (${icon.sizes.slice(0, 3).join(', ')}): select it`} aria-label={`Select icon ${icon.name}`} onClick={() => select(icon)}>
                <ComponentListThumbnail key={icon.ids[0]} doc={doc} id={icon.ids[0] as string} size={28} backdrop={ICON_BACKDROP} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{icon.name}</span>
                  <span className="block truncate text-[10.5px] text-dim">
                    {icon.ids.length === 1 ? '1 use' : `${icon.ids.length} uses`}
                  </span>
                </span>
              </button>
              <button type="button" className={SMALL} aria-label={`Copy icon ${icon.name} as SVG`} title="Copy as SVG" onClick={() => copy(icon)}>
                Copy
              </button>
              <button type="button" className={SMALL} aria-label={`Save icon ${icon.name} as SVG`} title="Save as SVG" onClick={() => save([icon], 'SVG')}>
                SVG
              </button>
              <button type="button" className={SMALL} aria-label={`Save icon ${icon.name} as PNG`} title="Save as PNG" onClick={() => save([icon], 'PNG')}>
                PNG
              </button>
            </div>
          );
        }}
      />
      {icons.length > 1 && (
        <Row>
          <button type="button" className="ev-button !h-7 flex-1 !px-2" onClick={() => save(icons, 'SVG')}>
            All icons as SVG
          </button>
          <button type="button" className="ev-button !h-7 flex-1 !px-2" onClick={() => save(icons, 'PNG')}>
            All icons as PNG
          </button>
        </Row>
      )}
      {said && (
        <p role="status" aria-label="Icon export" className="m-0 break-words leading-[1.45] text-dim">
          {said}
        </p>
      )}
    </Section>
  );
}

/** The picture and video files the selected layer is painted with, to save as they were put in: at their own size, in their own format. */
export function SourceFilesSection({ doc, layer }: { doc: Document; layer: LayerNode }) {
  const { storage } = useEditorContext();
  const files = useMemo(() => sourceFilesOf(doc, layer.id), [doc, layer.id]);
  const [said, say] = useSaid();
  if (files.length === 0) return null;
  const save = (file: SourceFile): void => {
    say('Reading the file…');
    storage.loadAsset(file.hash).then(
      (asset) => {
        if (!asset) return say('The file is not on this device.');
        const bytes = new Uint8Array(asset.bytes);
        const type = mediaTypeOf(bytes, asset.mimeType);
        const name = sourceFileName(file.name, type);
        downloadBytes(name, type ?? 'application/octet-stream', bytes);
        say(`Saved ${name}.`);
      },
      () => say('The file could not be read.'),
    );
  };
  return (
    <Section title="Source files">
      <ul aria-label="Source files" className={`m-0 flex list-none flex-col p-0.5 ${WELL}`}>
        {files.map((file) => (
          <li key={file.hash} className="flex h-8 items-center gap-2 pl-2 pr-0.5">
            <span className="min-w-0 flex-1 truncate" title={file.name}>
              {file.name}
            </span>
            <span className="flex-none text-[10.5px] tabular-nums text-dim">
              {file.width > 0 && file.height > 0 ? `${file.width} × ${file.height}` : ''}
            </span>
            <button type="button" className={SMALL} aria-label={`Download ${file.name}`} title="As it was put in: its own size and format" onClick={() => save(file)}>
              Download
            </button>
          </li>
        ))}
      </ul>
      {said && (
        <p role="status" aria-label="Source file" className="m-0 break-words leading-[1.45] text-dim">
          {said}
        </p>
      )}
    </Section>
  );
}
