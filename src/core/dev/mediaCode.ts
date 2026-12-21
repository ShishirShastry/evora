import type { Document, ImagePaint, LayerNode, VideoSettings } from '../document/schema';
import { isAnimatedGifAsset, isVideoPaint } from '../media/media';

/**
 * Dev Mode code for videos and animated GIFs. A layer whose top visible fill
 * is a video is a `<video>` element in HTML (autoplay, loop, muted,
 * playsinline and controls as the fill says, the poster frame as `poster`,
 * `object-fit` for fit or fill), a `VideoPlayer` in SwiftUI and a Media3
 * ExoPlayer in an `AndroidView` in Jetpack Compose. An animated GIF is an
 * `<img>` in HTML (browsers play it), and a note in SwiftUI and a Coil
 * `AsyncImage` with its GIF decoder in Compose, which otherwise show its first
 * frame only. A one-frame GIF is an ordinary image.
 */

export type VideoFill = ImagePaint & { video: VideoSettings };

/** The video a rectangle or ellipse shows as its top visible fill (other fills under it are covered). */
export function videoFillOf(node: LayerNode): VideoFill | null {
  if (node.type !== 'RECTANGLE' && node.type !== 'ELLIPSE') return null;
  const paints = node.fills.filter((paint) => paint.visible && paint.opacity > 0);
  const top = paints[paints.length - 1];
  return top && isVideoPaint(top) ? top : null;
}

/** Whether an image fill is an animated GIF. */
export function isAnimatedGifPaint(doc: Document, paint: ImagePaint): boolean {
  return !paint.video && isAnimatedGifAsset(doc.assets[paint.imageHash]);
}

/** How a video's picture fills its box, as CSS `object-fit`. */
export function videoObjectFit(paint: ImagePaint): 'contain' | 'cover' {
  return paint.scaleMode === 'FIT' ? 'contain' : 'cover';
}

const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i;

/** The files a video fill needs: the video and its poster frame, with the video's name as stem and extension. */
export function videoFiles(doc: Document, paint: VideoFill): { video: string; poster: string; stem: string; extension: string } {
  const video = doc.assets[paint.video.hash]?.name ?? 'video.mp4';
  const match = /^(.*?)(?:\.([A-Za-z0-9]+))?$/.exec(video);
  const stem = match?.[1] || 'video';
  const extension = (match?.[2] ?? 'mp4').toLowerCase();
  const posterName = doc.assets[paint.imageHash]?.name;
  const poster = posterName && posterName !== video && IMAGE_FILE.test(posterName) ? posterName : `${stem}-poster.png`;
  return { video, poster, stem, extension };
}

/** A file stem as an Xcode or Android resource name: lower case, underscores. */
export function resourceName(stem: string): string {
  return stem.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'video';
}

const escapeAttr = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The `<video>` element of a video fill. */
export function videoElementHtml(doc: Document, paint: VideoFill, cls: string, label: string): string {
  const files = videoFiles(doc, paint);
  const flags = [paint.video.autoplay ? 'autoplay' : '', paint.video.loop ? 'loop' : '', paint.video.muted ? 'muted' : '', 'playsinline', paint.video.controls ? 'controls' : ''].filter(Boolean);
  return `<video class="${cls}" src="${escapeAttr(files.video)}" poster="${escapeAttr(files.poster)}" ${flags.join(' ')} aria-label="${escapeAttr(label)}"></video>`;
}

const lowerCamel = (stem: string): string => {
  const words = stem.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const joined = words.map((word, i) => (i === 0 ? word.charAt(0).toLowerCase() + word.slice(1) : word.charAt(0).toUpperCase() + word.slice(1))).join('');
  return /^[0-9]/.test(joined) ? `v${joined}` : joined || 'video';
};

/** The name code gives a video's player. */
export const playerName = (doc: Document, paint: VideoFill): string => `${lowerCamel(videoFiles(doc, paint).stem)}Player`;

/**
 * SwiftUI for a video fill: the player to keep in the view, a `VideoPlayer`,
 * and how it starts, loops and mutes. The caller adds the frame and clip.
 */
export function swiftVideoLines(doc: Document, paint: VideoFill): { head: string[]; modifiers: string[] } {
  const files = videoFiles(doc, paint);
  const player = playerName(doc, paint);
  const head = [
    `// import AVKit; keep the player in the view: @State private var ${player} = AVPlayer(url: Bundle.main.url(forResource: "${files.stem}", withExtension: "${files.extension}")!)`,
    `VideoPlayer(player: ${player})`,
  ];
  const start = [paint.video.muted ? `${player}.isMuted = true` : '', paint.video.autoplay ? `${player}.play()` : ''].filter(Boolean);
  const modifiers: string[] = [];
  if (start.length > 0) modifiers.push(`.onAppear { ${start.join('; ')} }`);
  if (paint.video.loop) modifiers.push(`.onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime, object: ${player}.currentItem)) { _ in ${player}.seek(to: .zero); ${player}.play() }`);
  if (!paint.video.controls) modifiers.push('.allowsHitTesting(false) // No controls (VideoPlayer draws its own; an AVPlayerLayer has none)');
  modifiers.push(`.aspectRatio(contentMode: .${paint.scaleMode === 'FIT' ? 'fit' : 'fill'})`);
  return { head, modifiers };
}

/**
 * Jetpack Compose for a video fill: a Media3 ExoPlayer, remembered and
 * released, shown by a PlayerView in an `AndroidView`. `modifier` is the
 * `modifier = …` argument line(s) for the view.
 */
export function composeVideoLines(doc: Document, paint: VideoFill, modifier: readonly string[]): string[] {
  const files = videoFiles(doc, paint);
  const player = playerName(doc, paint);
  const raw = resourceName(files.stem);
  return [
    `// Media3 ExoPlayer (androidx.media3:media3-exoplayer, media3-ui); ${files.video} goes in res/raw as ${raw}.${files.extension}`,
    'val context = LocalContext.current',
    `val ${player} = remember {`,
    '    ExoPlayer.Builder(context).build().apply {',
    `        setMediaItem(MediaItem.fromUri("android.resource://" + context.packageName + "/" + R.raw.${raw}))`,
    `        repeatMode = Player.REPEAT_MODE_${paint.video.loop ? 'ONE' : 'OFF'}`,
    `        volume = ${paint.video.muted ? '0f' : '1f'}`,
    `        playWhenReady = ${paint.video.autoplay}`,
    '        prepare()',
    '    }',
    '}',
    `DisposableEffect(Unit) { onDispose { ${player}.release() } }`,
    'AndroidView(',
    `    factory = { PlayerView(it).apply { player = ${player}; useController = ${paint.video.controls}; resizeMode = AspectRatioFrameLayout.RESIZE_MODE_${paint.scaleMode === 'FIT' ? 'FIT' : 'ZOOM'} } },`,
    ...modifier.map((line) => `    ${line}`),
    ')',
  ];
}

/** SwiftUI's note over an animated GIF, which `Image` shows still. */
export const SWIFT_GIF_NOTE = '// Animated GIF: Image shows its first frame; play it with a UIImageView (UIViewRepresentable) or a GIF package';

/** The Compose call for an animated GIF: Coil's AsyncImage with its GIF decoder (coil-gif). */
export function composeGifHead(resource: string): string[] {
  return [
    '// Animated GIF: Coil (io.coil-kt:coil-gif) plays it; painterResource would show its first frame',
    'AsyncImage(',
    `    model = ImageRequest.Builder(LocalContext.current).data(R.drawable.${resource}).decoderFactory(if (Build.VERSION.SDK_INT >= 28) ImageDecoderDecoder.Factory() else GifDecoder.Factory()).build(),`,
  ];
}
