import { useEffect, useRef, useState } from 'react';
import { updateAccountUser } from '../../collab/account';
import { api as defaultApi, ApiError, errorMessage, type EvoraApi } from '../../collab/api';
import type { User } from '../../collab/protocol';
import { pickFile } from '../../persistence/diskIO';
import { Dialog } from '../components/Dialog';
import { Avatar } from './Avatar';
import { centred, cropPicture, cropSide, dragCrop, fitCrop, MAX_ZOOM, type Crop } from './crop';

/** The side of the square the picture is placed in, on the screen. */
const SQUARE = 240;
const STEPS: Record<string, { x: number; y: number }> = { ArrowLeft: { x: 8, y: 0 }, ArrowRight: { x: -8, y: 0 }, ArrowUp: { x: 0, y: 8 }, ArrowDown: { x: 0, y: -8 } };

function problem(cause: unknown): string {
  // A server from before there were pictures has no such address.
  if (cause instanceof ApiError && (cause.status === 404 || cause.status === 405)) return 'This team server is an older version, which cannot keep profile pictures. Ask its owner to update it.';
  return errorMessage(cause);
}

/** Choosing a profile picture, placing it in a square, or taking it away. It is made small here: the file itself never leaves the device. */
export function ProfilePictureDialog({ user, onClose, api = defaultApi, pick = pickFile }: { user: User; onClose: () => void; api?: EvoraApi; pick?: (accept: string) => Promise<File | null> }) {
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [crop, setCrop] = useState<Crop>({ x: 0, y: 0, zoom: 1 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const choose = async (): Promise<void> => {
    const file = await pick('image/png,image/jpeg,image/webp,image/gif,image/avif');
    if (!file) return;
    setError(null);
    setSize(null);
    setUrl(URL.createObjectURL(file));
  };

  const run = (change: () => Promise<User>): void => {
    setBusy(true);
    setError(null);
    void change()
      .then((changed) => {
        updateAccountUser(changed);
        onClose();
      })
      .catch((cause: unknown) => {
        setError(problem(cause));
        setBusy(false);
      });
  };
  const save = (): void =>
    run(async () => {
      const { bytes, type } = await cropPicture(image.current as HTMLImageElement, crop);
      return api.setPicture(bytes, type);
    });

  const scale = size ? SQUARE / cropSide(size, crop.zoom) : 1;
  return (
    <Dialog
      title="Profile picture"
      onClose={onClose}
      width={360}
      footer={
        <>
          {user.picture && !url && (
            <button type="button" className="ev-button ev-button-danger" disabled={busy} onClick={() => run(() => api.removePicture())}>
              Remove picture
            </button>
          )}
          <button type="button" className={`ev-button ${url ? '' : 'ev-button-primary'}`} disabled={busy} onClick={() => void choose()}>
            {url ? 'Choose another…' : 'Choose a picture…'}
          </button>
          {url && (
            <button type="button" className="ev-button ev-button-primary" disabled={busy || !size} onClick={save}>
              Save
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-col items-center gap-3">
        {url ? (
          <>
            <div
              role="group"
              aria-label="Place the picture: drag it, or use the arrow keys"
              tabIndex={0}
              className="relative cursor-grab touch-none overflow-hidden rounded-[10px] bg-field active:cursor-grabbing"
              style={{ width: SQUARE, height: SQUARE }}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                last.current = { x: event.clientX, y: event.clientY };
              }}
              onPointerMove={(event) => {
                const from = last.current;
                if (!from || !size) return;
                const by = { x: event.clientX - from.x, y: event.clientY - from.y };
                last.current = { x: event.clientX, y: event.clientY };
                setCrop((current) => dragCrop(size, current, by, SQUARE));
              }}
              onPointerUp={() => (last.current = null)}
              onPointerCancel={() => (last.current = null)}
              onKeyDown={(event) => {
                const by = STEPS[event.key];
                if (!by || !size) return;
                event.preventDefault();
                setCrop((current) => dragCrop(size, current, by, SQUARE));
              }}
            >
              <img
                ref={image}
                src={url}
                alt=""
                draggable={false}
                className="absolute max-w-none select-none"
                style={size ? { width: size.width * scale, height: size.height * scale, left: SQUARE / 2 - crop.x * scale, top: SQUARE / 2 - crop.y * scale } : { visibility: 'hidden' }}
                onLoad={(event) => {
                  const found = { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight };
                  setSize(found);
                  setCrop(centred(found));
                }}
                onError={() => {
                  setUrl(null);
                  setError('This file is not a picture that can be shown here.');
                }}
              />
              {/* What the round avatar leaves out is dimmed. */}
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_120px_rgba(0,0,0,0.5)]" />
            </div>
            <label className="flex w-[240px] items-center gap-2 text-dim">
              Zoom
              <input
                type="range"
                className="min-w-0 flex-1 accent-[var(--ev-accent)]"
                min={1}
                max={MAX_ZOOM}
                step={0.01}
                value={crop.zoom}
                disabled={!size}
                onChange={(event) => size && setCrop((current) => fitCrop(size, { ...current, zoom: Number(event.target.value) }))}
              />
            </label>
          </>
        ) : (
          <>
            <Avatar name={user.name} color={user.color} picture={user.picture} size={96} />
            <p className="m-0 text-center leading-relaxed text-dim">People you work with see it beside your name, your comments and your files.</p>
          </>
        )}
        {error && (
          <p role="alert" className="m-0 text-center text-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
