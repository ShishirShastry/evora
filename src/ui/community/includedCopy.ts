import type { EvoraApi } from '../../collab/api';
import type { FilesApi } from '../../collab/files';
import type { Included } from './included';
import { openFile } from '../../persistence/files';
import { importDesignFile } from '../../persistence/importDesign';
import { MemoryStorage, type DocumentStorage } from '../../persistence/storage';
import { uploadDocument } from '../collab/upload';

/** Keeps a copy of a file that comes with Evora on this device, with its images. Answers with the new file's ID. */
export async function copyIncluded(source: Included, storage: DocumentStorage, resourceId: string): Promise<string> {
  const { id } = await importDesignFile(storage, { name: `${resourceId}.evora`, bytes: await source.file(resourceId) });
  return id;
}

/** Makes a shared file in a workspace from one that comes with Evora, with its images. Answers with its ID. */
export async function shareIncluded(source: Included, api: EvoraApi, files: FilesApi, resourceId: string, workspaceId: string, projectId: string | null): Promise<string> {
  // Read apart from this device's files, so that no copy is left among them.
  const storage = new MemoryStorage();
  const opened = await openFile(storage, await copyIncluded(source, storage, resourceId));
  if (!opened) throw new Error('The file could not be read.');
  const id = await uploadDocument(api, storage, opened.doc, workspaceId);
  if (projectId) await files.moveFile(id, { projectId });
  return id;
}
