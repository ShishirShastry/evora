import { FILE_EXTENSION, LEGACY_FILE_EXTENSIONS } from '../core';

/** Reading and writing `.evora` files on the user's disk from the browser (and reading `.opendesign` ones from before the rename). */

interface PickerWindow {
  showSaveFilePicker?: (options: unknown) => Promise<{ createWritable(): Promise<{ write(data: string | Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }> }>;
  showOpenFilePicker?: (options: unknown) => Promise<{ getFile(): Promise<File> }[]>;
}

const PICKER_TYPES = [{ description: 'Evora file', accept: { 'application/json': [FILE_EXTENSION, ...LEGACY_FILE_EXTENSIONS] } }];

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/**
 * Saves text to a file the user chooses. Uses the native save dialog where the
 * browser has one and falls back to a download. Returns false if the user
 * cancelled. What takes long to make is given as a function: the dialog comes
 * first, as a browser shows none long after the click that asked for it.
 */
export async function saveTextToDisk(fileName: string, content: string | (() => Promise<Uint8Array<ArrayBuffer>>)): Promise<boolean> {
  const made = async (): Promise<string | Uint8Array<ArrayBuffer>> => (typeof content === 'string' ? content : content());
  const picker = (window as unknown as PickerWindow).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker.call(window, { suggestedName: fileName, types: PICKER_TYPES });
      const writable = await handle.createWritable();
      try {
        await writable.write(await made());
      } catch (error) {
        await writable.abort?.();
        throw error;
      }
      await writable.close();
      return true;
    } catch (error) {
      if (isAbort(error)) return false;
      // Fall through to a plain download if the picker is not usable here.
    }
  }
  const url = URL.createObjectURL(new Blob([await made()], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** Lets the user choose image files. Returns an empty list if they cancelled. */
export function pickImageFiles(multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    // Videos only where several files may be placed (Place image or video…); replacing an image fill takes an image.
    input.accept = multiple ? 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v,application/pdf,.pdf' : 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Lets the user choose one file of the given kinds (an `accept` list). Null if they cancelled. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Lets the user choose a file and returns its text, or null if they cancelled. */
export async function pickTextFile(): Promise<string | null> {
  const picker = (window as unknown as PickerWindow).showOpenFilePicker;
  if (picker) {
    try {
      const [handle] = await picker.call(window, { types: PICKER_TYPES, multiple: false });
      return handle ? await (await handle.getFile()).text() : null;
    } catch (error) {
      if (isAbort(error)) return null;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = [FILE_EXTENSION, ...LEGACY_FILE_EXTENSIONS, 'application/json'].join(',');
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) resolve(null);
      else file.text().then(resolve, () => resolve(null));
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}
