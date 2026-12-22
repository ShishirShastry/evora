/** Cropping a picture to a square: what of it shows in the square, and the small picture made of that. */

export interface Size {
  width: number;
  height: number;
}

/** The part of a picture that shows: its middle in the picture's own pixels, and how far it is enlarged (1: as much as fits). */
export interface Crop {
  x: number;
  y: number;
  zoom: number;
}

export const MAX_ZOOM = 5;
/** The side of the picture that is kept, in pixels. */
export const PICTURE_SIDE = 256;

const clamp = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));

/** The side of the square that shows, in the picture's pixels. */
export function cropSide(image: Size, zoom: number): number {
  return Math.min(image.width, image.height) / zoom;
}

export function centred(image: Size): Crop {
  return { x: image.width / 2, y: image.height / 2, zoom: 1 };
}

/** The crop kept within the picture, so that the square is always full. */
export function fitCrop(image: Size, crop: Crop): Crop {
  const zoom = clamp(crop.zoom, 1, MAX_ZOOM);
  const half = cropSide(image, zoom) / 2;
  return { zoom, x: clamp(crop.x, half, image.width - half), y: clamp(crop.y, half, image.height - half) };
}

/** The crop after the picture was dragged by so many pixels of the screen, in a square of `side` pixels there. */
export function dragCrop(image: Size, crop: Crop, by: { x: number; y: number }, side: number): Crop {
  const scale = cropSide(image, crop.zoom) / side;
  return fitCrop(image, { ...crop, x: crop.x - by.x * scale, y: crop.y - by.y * scale });
}

/** Draws the crop small and packs it anew, which leaves out everything else the file held (where a photo was taken, say). */
export async function cropPicture(image: HTMLImageElement, crop: Crop): Promise<{ bytes: Uint8Array; type: string }> {
  const size = { width: image.naturalWidth, height: image.naturalHeight };
  const { x, y, zoom } = fitCrop(size, crop);
  const side = cropSide(size, zoom);
  const canvas = document.createElement('canvas');
  canvas.width = PICTURE_SIDE;
  canvas.height = PICTURE_SIDE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This picture could not be read.');
  // A see-through picture is on white, so that no initials show behind it.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, PICTURE_SIDE, PICTURE_SIDE);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, x - side / 2, y - side / 2, side, side, 0, 0, PICTURE_SIDE, PICTURE_SIDE);
  const pack = (type: string): Promise<Blob | null> => new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
  // A browser that cannot write WebP gives a PNG, which can be larger than the server takes.
  const webp = await pack('image/webp');
  const blob = webp?.type === 'image/webp' ? webp : await pack('image/jpeg');
  if (!blob) throw new Error('This picture could not be read.');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type };
}
