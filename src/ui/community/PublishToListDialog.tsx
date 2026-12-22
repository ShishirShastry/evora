import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { errorMessage } from '../../collab/api';
import { KIND_LABELS, RESOURCE_KINDS, type ResourceKind } from '../../collab/community';
import { bytesToBase64, referencedAssetHashes, serializeFile, toFile, type Document } from '../../core';
import { writeZip, type ZipEntry } from '../../core/files/zip';
import { serializeBundle, type PluginBundle } from '../../plugins/manifest';
import { Dialog } from '../components/Dialog';
import { downloadBytes } from '../editor/exporting';
import { renderCover } from './cover';
import { FILE_LICENSES, FILE_NAME, MANIFEST_NAME, MAX_SUBMISSION_BYTES, PLUGIN_LICENSES, PLUGIN_NAME, readSubmission, SUBMISSION_FORMAT, submissionUrl } from './listFormat';
import { publicListAllowed } from './publicList';

export type LoadedFile = { doc: Document; loadAsset: (hash: string) => Promise<{ mimeType: string; bytes: ArrayBuffer } | null> };

/** What is offered to everyone: a file, read when the dialog opens, or a plugin. */
export type Offer = { type: 'file'; name: string; load: () => Promise<LoadedFile> } | { type: 'plugin'; bundle: PluginBundle };

interface PublishToListDialogProps {
  what: Offer;
  onClose: () => void;
  /** Other ways to publish or share it, beside this one. */
  others?: ReactNode;
  cover?: typeof renderCover;
  /** Saves the .zip and opens the form (tests give their own). */
  save?: (name: string, bytes: Uint8Array) => void;
  open?: (url: string) => void;
  allowed?: () => Promise<boolean>;
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

async function fileText({ doc, loadAsset }: LoadedFile): Promise<string> {
  const now = new Date().toISOString();
  const assetData: Record<string, string> = {};
  for (const hash of referencedAssetHashes(doc)) {
    const asset = await loadAsset(hash);
    if (asset) assetData[hash] = bytesToBase64(new Uint8Array(asset.bytes));
  }
  const file = toFile(doc, { createdAt: now, updatedAt: now });
  return serializeFile(Object.keys(assetData).length > 0 ? { ...file, assetData } : file);
}

const saveZip = (name: string, bytes: Uint8Array): void => downloadBytes(name, 'application/zip', bytes);
const openOutside = (url: string): void => void window.open(url, '_blank', 'noopener,noreferrer');

/**
 * Offering a file or a plugin to everyone, on the public list
 * (src/ui/community/listFormat.ts). Evora sends nothing: it saves one .zip,
 * and opens the form on GitHub where the person drops it. Someone looks at
 * it there before it is listed.
 */
export function PublishToListDialog({ what, onClose, others, cover = renderCover, save = saveZip, open = openOutside, allowed = publicListAllowed }: PublishToListDialogProps) {
  const plugin = what.type === 'plugin' ? what.bundle.manifest : null;
  const licenses: readonly string[] = plugin ? PLUGIN_LICENSES : FILE_LICENSES;
  const [title, setTitle] = useState(what.type === 'plugin' ? what.bundle.manifest.name : what.name);
  const [kind, setKind] = useState<ResourceKind>('file');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [name, setName] = useState(plugin?.author ?? '');
  const [license, setLicense] = useState<string>(licenses[0] as string);
  const [agreed, setAgreed] = useState(false);
  const [loaded, setLoaded] = useState<LoadedFile | null>(null);
  const [coverBytes, setCoverBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState(false);
  /** The .zip that was saved, and where its form is. */
  const [saved, setSaved] = useState<{ file: string; form: string } | null>(null);

  useEffect(() => {
    let current = true;
    void allowed().then((yes) => current && setOff(!yes));
    if (what.type === 'file')
      void what
        .load()
        .then(async (found) => {
          const bytes = await cover(found.doc, found.loadAsset).catch(() => null);
          if (!current) return;
          setCoverBytes(bytes);
          setLoaded(found);
        })
        .catch((cause: unknown) => current && setError(errorMessage(cause)));
    return () => {
      current = false;
    };
    // Read once for the dialog.
  }, []);

  const ready = !busy && !off && agreed && title.trim() !== '' && name.trim() !== '' && (what.type === 'plugin' || loaded !== null);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      // Checked here as it is checked when it arrives.
      const entry = readSubmission({ format: SUBMISSION_FORMAT, formatVersion: 1, type: what.type, kind, title, description: plugin?.description ?? description, tags: tags.split(','), name, license, agreed });
      const entries: ZipEntry[] = [{ name: MANIFEST_NAME, bytes: encode(`${JSON.stringify(entry, null, 2)}\n`) }];
      if (what.type === 'plugin') entries.push({ name: PLUGIN_NAME, bytes: encode(serializeBundle(what.bundle)) });
      else {
        entries.push({ name: FILE_NAME, bytes: encode(await fileText(loaded as LoadedFile)) });
        if (coverBytes) entries.push({ name: 'cover.png', bytes: coverBytes });
      }
      const bytes = writeZip(entries);
      if (bytes.length > MAX_SUBMISSION_BYTES) throw new Error('This is larger than the 25 MB GitHub takes. Use smaller images, or fewer of them.');
      const file = `${entry.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'entry'}.zip`;
      const form = submissionUrl(entry.title);
      save(file, bytes);
      setSaved({ file, form });
      open(form);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  if (saved)
    return (
      <Dialog
        title="One step left, on GitHub"
        onClose={onClose}
        footer={
          <>
            <button type="button" className="ev-button" onClick={onClose}>
              Done
            </button>
            <button type="button" className="ev-button ev-button-primary" onClick={() => open(saved.form)}>
              Open the form again
            </button>
          </>
        }
      >
        <ol role="status" className="m-0 flex flex-col gap-2 pl-5 leading-relaxed text-ink">
          <li>
            <strong className="font-semibold">{saved.file}</strong> is saved with your downloads.
          </li>
          <li>The form is open in your browser. Sign in to GitHub there, or make a free account.</li>
          <li>Drop the .zip on the form and submit it. Nothing is sent until you do.</li>
        </ol>
        <p className="m-0 mt-3 leading-relaxed text-dim">A person looks at it before it is listed, and the answer comes on that page. To change it later, publish again from here and drop the new .zip on the same page, in place of the old one.</p>
      </Dialog>
    );

  return (
    <Dialog title="Publish to Community" onClose={onClose} width={560}>
      <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
        <p className="m-0 leading-relaxed text-dim">
          Offer {plugin ? `“${plugin.name}”` : 'a copy of this file'} to everyone who uses Evora, free. It is sent on GitHub, with a free account there. A person checks it before it is listed.
        </p>
        {off && (
          <p role="alert" className="m-0 text-danger">
            The owner of this server has turned the public list off.
          </p>
        )}
        {!plugin && (
          <>
            <div className="flex gap-3 max-sm:flex-col">
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-dim">Title</span>
                <input className="ev-field" value={title} maxLength={100} onChange={(event) => setTitle(event.target.value)} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-dim">Type</span>
                <select className="ev-field" value={kind} onChange={(event) => setKind(event.target.value as ResourceKind)}>
                  {RESOURCE_KINDS.map((value) => (
                    <option key={value} value={value}>
                      {KIND_LABELS[value]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-dim">Description</span>
              <textarea className="ev-field !h-16 resize-none py-1.5" value={description} maxLength={2000} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-dim">Tags</span>
              <input className="ev-field" placeholder="mobile, dashboard, icons" value={tags} onChange={(event) => setTags(event.target.value)} />
            </label>
          </>
        )}
        <div className="flex gap-3 max-sm:flex-col">
          <label className="flex flex-1 flex-col gap-1">
            <span className="text-dim">Your name, as everyone sees it</span>
            <input className="ev-field" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-dim">License</span>
            <select className="ev-field" value={license} onChange={(event) => setLicense(event.target.value)}>
              {licenses.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="m-0 rounded-[10px] bg-field px-3 py-2 leading-relaxed text-dim shadow-[var(--ev-sunk)]">
          {plugin
            ? 'What goes along: all of the plugin’s code and its window, the name of its author, your GitHub name, and the name above.'
            : 'What goes along: every page of the file with its layers, texts, images and embedded fonts, also what is hidden, your GitHub name, and the name above. Comments and earlier versions do not.'}
        </p>
        <label className="flex items-start gap-2 leading-relaxed text-ink">
          <input type="checkbox" className="mt-[3px]" checked={agreed} onChange={(event) => setAgreed(event.currentTarget.checked)} />
          <span>Anyone online can see and use this under the license above. I made it, or I am allowed to share it.</span>
        </label>
        {error && (
          <p role="alert" className="m-0 text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {others}
          <button type="submit" className="ev-button ev-button-primary" disabled={!ready}>
            {busy ? 'Saving…' : 'Save .zip and open GitHub'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
