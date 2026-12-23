/**
 * "Viewers may not copy, export or use Dev Mode" (a sharing setting of a
 * shared file, server/sharing.ts): while the open file restricts the person
 * looking at it, the commands that copy, export or save a copy do nothing,
 * and the Inspect (Dev Mode) tab and the Export sections are not shown. The
 * server refuses the same things to them (the developer API, exports,
 * duplicating); this is the app's half.
 */

/** The commands that copy, export or save a copy of the file, or open Dev Mode. */
export const RESTRICTED_COMMANDS: ReadonlySet<string> = new Set([
  'edit.copy',
  'edit.cut',
  'edit.copyAsPng',
  'edit.copyAsSvg',
  'edit.copyAsCss',
  'edit.copyProperties',
  'file.export',
  'file.exportAnimation',
  'file.exportDesign',
  'file.save',
  'file.saveAs',
  'file.saveSketch',
  'slides.exportPdf',
  'slides.exportPptx',
  'file.tokens',
  'file.website',
  'view.inspectTab',
]);

let restricted = false;
const listeners = new Set<() => void>();

/** Whether copying, exporting and Dev Mode are off for the person looking at the open file. */
export function copyRestricted(): boolean {
  return restricted;
}

export function setCopyRestricted(value: boolean): void {
  if (value === restricted) return;
  restricted = value;
  for (const listener of listeners) listener();
}

export function subscribeCopyRestricted(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether a command may not run now, for that reason. */
export function commandRestricted(id: string): boolean {
  return restricted && RESTRICTED_COMMANDS.has(id);
}
