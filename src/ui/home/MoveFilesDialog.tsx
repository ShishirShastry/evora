import { useState, type FormEvent } from 'react';
import { errorMessage } from '../../collab/api';
import type { DeviceFolder } from '../../persistence/deviceFolders';
import { Dialog } from '../components/Dialog';

const NEW = 'new';

interface MoveFilesDialogProps {
  folders: DeviceFolder[];
  /** The folder the file is in now (null: none), or undefined for several files. */
  current?: string | null;
  onClose: () => void;
  onMove: (folderId: string | null) => void;
  /** Makes a folder; answers with its ID. */
  onNewFolder: (name: string) => string;
}

/** Choosing the folder files on this device go to: one there is, a new one, or none. */
export function MoveFilesDialog({ folders, current, onClose, onMove, onNewFolder }: MoveFilesDialogProps) {
  const [target, setTarget] = useState(folders.find((folder) => folder.id !== current)?.id ?? NEW);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    try {
      onMove(target === NEW ? onNewFolder(name) : target || null);
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };
  return (
    <Dialog title="Move to folder" onClose={onClose} width={380}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <label className="flex flex-col gap-1">
          <span className="text-dim">Folder</span>
          <select data-autofocus className="ev-field" value={target} onChange={(event) => setTarget(event.target.value)}>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
            <option value={NEW}>New folder…</option>
            {current !== null && <option value="">No folder</option>}
          </select>
        </label>
        {target === NEW && (
          <label className="flex flex-col gap-1">
            <span className="text-dim">Name</span>
            <input className="ev-field" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
          </label>
        )}
        {error && (
          <p role="alert" className="m-0 text-danger">
            {error}
          </p>
        )}
        <button type="submit" className="ev-button ev-button-primary" disabled={target === NEW && !name.trim()}>
          Move
        </button>
      </form>
    </Dialog>
  );
}
