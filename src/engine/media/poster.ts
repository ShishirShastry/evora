/** A video's first frame as a PNG, with the video's size and length. */
export interface VideoPoster {
  png: ArrayBuffer;
  width: number;
  height: number;
  /** Seconds. */
  duration: number;
}

export type PosterCapture = (bytes: ArrayBuffer, mimeType: string) => Promise<VideoPoster>;

/**
 * Takes a video's poster frame in the browser: the video is loaded into a
 * video element, the first frame drawn into a canvas and saved as a PNG.
 * Rejects when the browser cannot play the file.
 */
export const captureWithBrowser: PosterCapture = async (bytes, mimeType) => {
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const video = document.createElement('video');
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The video took too long to load')), 15000);
      video.onloadeddata = () => {
        clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error('This video cannot be played here'));
      };
      video.src = url;
    });
    // Some browsers show nothing until the time is set; the very start is the first frame.
    if (video.currentTime !== 0) video.currentTime = 0;
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (width <= 0 || height <= 0) throw new Error('A video without pictures');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The first frame could not be saved');
    return { png: await blob.arrayBuffer(), width, height, duration: Number.isFinite(video.duration) ? video.duration : 0 };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
};
