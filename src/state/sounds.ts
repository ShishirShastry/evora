import { MAX_SOUND_BYTES, sha256Hex, sniffSoundType, type AssetInfo } from '../core';
import { decodeSound, SoundBank, SoundError } from '../engine/media/sounds';
import type { DocumentStorage } from '../persistence/storage';
import type { ImageFile } from './images';

/** The decoded sounds of the editor, one set for each place files are kept in. */
const banks = new WeakMap<object, SoundBank>();

export function soundBankOf(storage: Pick<DocumentStorage, 'loadAsset'>): SoundBank {
  let bank = banks.get(storage);
  if (!bank) banks.set(storage, (bank = new SoundBank((hash) => storage.loadAsset(hash))));
  return bank;
}

export interface ImportedSound {
  hash: string;
  info: AssetInfo;
  /** How long it plays. */
  seconds: number;
}

/**
 * Turns a sound file into an asset, as a placed video is: hashed and stored
 * as it is, once the browser has shown that it can play it. Throws a
 * `SoundError` that says what is wrong with the file.
 */
export async function importSound(storage: DocumentStorage, bank: SoundBank, file: ImageFile & { size?: number }, decode: (bytes: ArrayBuffer) => Promise<AudioBuffer> = decodeSound): Promise<ImportedSound> {
  // Not even read when it is far too large.
  if ((file.size ?? 0) > MAX_SOUND_BYTES) throw new SoundError(`“${file.name}” is ${Math.ceil((file.size ?? 0) / 1024 / 1024)} MB. The largest sound file that can be used is ${MAX_SOUND_BYTES / 1024 / 1024} MB: save it as MP3 or M4A, or shorten it.`);
  const bytes = await file.arrayBuffer();
  const buffer = await decode(bytes);
  const mimeType = sniffSoundType(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength))) ?? 'audio/mpeg';
  const hash = await sha256Hex(bytes);
  await storage.saveAsset(hash, { mimeType, bytes });
  bank.put(hash, buffer);
  // Assets have a size in pixels, which a sound has not.
  return { hash, info: { mimeType, width: 1, height: 1, name: file.name, duration: buffer.duration }, seconds: buffer.duration };
}
