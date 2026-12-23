import { exportReact, type CodeOptions, type Document, type NodeId, type ReactStyling } from '../../core';
import { ExportError, type ExportEnvironment } from './export';
import { alone, drawnWhole, siteReach, type SiteFile } from './layerPicture';

/**
 * A frame or a component as React files (`src/core/dev/reactExport.ts`), with
 * its pictures drawn by the editor's renderer and its images and videos as
 * they were imported.
 */

export interface ReactFiles {
  /** The component the files are for. */
  name: string;
  /** The first one is its `.tsx`. */
  files: SiteFile[];
  notes: string[];
}

export interface ReactFilesOptions {
  styling: ReactStyling;
  code?: Partial<CodeOptions>;
  signal?: AbortSignal;
  /** Draws a layer that is alone on its page as a PNG, where there is no canvas to draw it on. */
  picture?: (doc: Document, id: NodeId) => Promise<Uint8Array>;
}

export async function exportReactFiles(doc: Document, id: NodeId, options: ReactFilesOptions, env: ExportEnvironment): Promise<ReactFiles> {
  const source = exportReact(doc, id, { styling: options.styling, code: options.code, reach: (node, vector) => siteReach(doc, node, 'WHOLE', vector) });
  const encoder = new TextEncoder();
  const files: SiteFile[] = source.files.map(({ path, text }) => ({ path, mimeType: path.endsWith('.css') ? 'text/css' : 'text/plain', bytes: encoder.encode(text) }));
  const failed = new Set<string>();
  for (const { path, hash } of source.assets) {
    const stored = await env.loadAsset(hash);
    if (stored) files.push({ path, mimeType: stored.mimeType, bytes: new Uint8Array(stored.bytes) });
    else failed.add(path);
  }
  for (const drawing of source.drawings) {
    options.signal?.throwIfAborted();
    try {
      let file: SiteFile | null;
      if (drawing.kind === 'PNG' && options.picture) {
        const scene = alone(doc, drawing.nodeId, 'WHOLE', false);
        file = scene && { path: drawing.path, mimeType: 'image/png', bytes: await options.picture(scene.doc, drawing.nodeId) };
      } else file = await drawnWhole(doc, drawing.kind === 'PNG' ? { ...drawing, kind: 'PNG', part: 'WHOLE' } : { ...drawing, kind: 'SVG' }, env, options.signal);
      if (file) files.push(file);
      else failed.add(drawing.path);
    } catch (error) {
      if (!(error instanceof ExportError)) throw error;
      failed.add(drawing.path);
    }
  }
  const notes = [...source.notes];
  for (const path of failed) notes.push(`${path} could not be made. The code asks for it, so put a picture of your own there.`);
  return { name: source.name, files, notes };
}
