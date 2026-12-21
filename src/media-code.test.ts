import { describe, expect, it } from 'vitest';
import {
  addLayer,
  composeFor,
  countGifFrames,
  createDocument,
  cssFor,
  exportsMediaStill,
  getPages,
  imagePaint,
  isAnimatedGifAsset,
  repairDocument,
  swiftFor,
  usesMedia,
  videoPaint,
  type Document,
  type NodeId,
} from './core';
import { composeScreenFor, htmlFor, swiftScreenFor } from './core/dev/screen';
import { reactFor } from './core/dev/targets';
import { ImageCache, type AssetBytes } from './engine/images/imageCache';
import { showsMedia } from './engine/media/playback';
import { MemoryStorage } from './persistence/storage';
import { hasPlayableMedia, mediaLayersOnPage } from './state/canvasMedia';
import { importImageFiles } from './state/images';
import { COMMANDS } from './state/commands';

/** Dev Mode code for videos and GIFs, and one-frame GIFs as still images. */

const POSTER = 'a'.repeat(64);
const VIDEO = 'b'.repeat(64);
const GIF = 'c'.repeat(64);
const STILL = 'd'.repeat(64);

/** A GIF with `frames` frames (the pixel data is not real LZW: only the blocks are walked). */
function gifBytes(frames: number, extras = true): Uint8Array {
  const out: number[] = [...'GIF89a'].map((c) => c.charCodeAt(0));
  out.push(2, 0, 2, 0, 0x81, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255);
  if (extras) out.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  for (let i = 0; i < frames; i++) {
    out.push(0x21, 0xf9, 4, 0, 10, 0, 0, 0);
    out.push(0x2c, 0, 0, 0, 0, 2, 0, 2, 0, i === 1 ? 0x80 : 0, ...(i === 1 ? [0, 0, 0, 255, 255, 255] : []));
    out.push(2, 3, 0x4c, 0x01, 0x05, 0);
  }
  out.push(0x3b);
  return new Uint8Array(out);
}

function screen(): { doc: Document; frame: NodeId; video: NodeId; round: NodeId; gif: NodeId; still: NodeId } {
  const base = createDocument('Media code');
  const pageId = getPages(base)[0]!.id;
  const doc: Document = {
    ...base,
    assets: {
      [POSTER]: { mimeType: 'image/png', width: 16, height: 9, name: 'Intro clip.mp4' },
      [VIDEO]: { mimeType: 'video/mp4', width: 16, height: 9, name: 'Intro clip.mp4', duration: 4 },
      [GIF]: { mimeType: 'image/gif', width: 2, height: 2, name: 'spinner.gif', frames: 8 },
      [STILL]: { mimeType: 'image/gif', width: 2, height: 2, name: 'logo.gif', frames: 1 },
    },
  };
  const frame = addLayer(doc, 'FRAME', pageId, { name: 'Screen', x: 0, y: 0, width: 400, height: 400, layoutMode: 'VERTICAL' });
  const video = addLayer(frame.doc, 'RECTANGLE', frame.id, { name: 'Hero video', width: 320, height: 180, fills: [videoPaint(POSTER, VIDEO)] });
  const round = addLayer(video.doc, 'ELLIPSE', frame.id, { name: 'Avatar video', width: 80, height: 80, fills: [{ ...videoPaint(POSTER, VIDEO, { autoplay: false, loop: false, muted: false, controls: true }), scaleMode: 'FIT' }] });
  const gif = addLayer(round.doc, 'RECTANGLE', frame.id, { name: 'Spinner', width: 20, height: 20, fills: [imagePaint(GIF)] });
  const still = addLayer(gif.doc, 'RECTANGLE', frame.id, { name: 'Logo', width: 20, height: 20, fills: [imagePaint(STILL)] });
  return { doc: still.doc, frame: frame.id, video: video.id, round: round.id, gif: gif.id, still: still.id };
}

describe('Dev Mode code for videos', () => {
  it('HTML writes a <video> with the fill’s settings, the poster and object-fit', () => {
    const s = screen();
    const { html, css } = htmlFor(s.doc, s.frame);
    expect(html).toContain('<video class="hero-video" src="Intro clip.mp4" poster="Intro clip-poster.png" autoplay loop muted playsinline aria-label="Hero video"></video>');
    expect(html).toContain('<video class="avatar-video" src="Intro clip.mp4" poster="Intro clip-poster.png" playsinline controls aria-label="Avatar video"></video>');
    expect(css).toMatch(/\.hero-video \{[^}]*object-fit: cover;/);
    expect(css).toMatch(/\.avatar-video \{[^}]*object-fit: contain;/);
    expect(css).not.toMatch(/\.hero-video \{[^}]*background:/);
    // An animated GIF is an <img>, which browsers play.
    expect(html).toContain('<img class="spinner" src="spinner.gif" alt="Spinner">');
  });

  it('per-layer CSS gives the poster as background and object-fit', () => {
    const s = screen();
    const css = cssFor(s.doc, s.video);
    expect(css).toContain('background: url("Intro clip-poster.png") center / cover no-repeat;');
    expect(css).toContain('object-fit: cover;');
    expect(cssFor(s.doc, s.round)).toContain('object-fit: contain;');
    expect(cssFor(s.doc, s.gif)).not.toContain('object-fit');
  });

  it('JSX writes React’s attribute names', () => {
    const s = screen();
    const jsx = reactFor(s.doc, s.frame, { styling: 'CSS' });
    expect(jsx).toContain('autoPlay loop muted playsInline');
    expect(jsx).not.toContain(' autoplay');
  });

  it('SwiftUI writes a VideoPlayer that starts muted and loops; Compose an ExoPlayer in an AndroidView', () => {
    const s = screen();
    const swift = swiftScreenFor(s.doc, s.frame);
    expect(swift).toContain('@State private var introClipPlayer = AVPlayer(url: Bundle.main.url(forResource: "Intro clip", withExtension: "mp4")!)');
    expect(swift).toContain('VideoPlayer(player: introClipPlayer)');
    expect(swift).toContain('.onAppear { introClipPlayer.isMuted = true; introClipPlayer.play() }');
    expect(swift).toContain('.AVPlayerItemDidPlayToEndTime');
    expect(swift).toContain('.aspectRatio(contentMode: .fit)');
    expect(swift).toContain('.clipShape(Ellipse())');
    expect(swift).toContain('// Animated GIF: Image shows its first frame');

    const compose = composeScreenFor(s.doc, s.frame);
    expect(compose).toContain('ExoPlayer.Builder(context).build().apply {');
    expect(compose).toContain('R.raw.intro_clip');
    expect(compose).toContain('repeatMode = Player.REPEAT_MODE_ONE');
    expect(compose).toContain('volume = 0f');
    expect(compose).toContain('playWhenReady = true');
    expect(compose).toContain('useController = false; resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM');
    // The round one: no autoplay, no loop, sound, controls, fitted.
    expect(compose).toContain('repeatMode = Player.REPEAT_MODE_OFF');
    expect(compose).toContain('useController = true; resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT');
    expect(compose).toContain('.clip(CircleShape)');
    expect(compose).toContain('AsyncImage(');
    expect(compose).toContain('GifDecoder.Factory()');
    expect(compose).toContain('release()');
    // Braces balance, so the stub pastes into a composable.
    expect(compose.split('{').length).toBe(compose.split('}').length);
  });

  it('per-layer SwiftUI and Compose write the player too', () => {
    const s = screen();
    const swift = swiftFor(s.doc, s.video);
    expect(swift).toContain('VideoPlayer(player: introClipPlayer)');
    expect(swift).toContain('.allowsHitTesting(false)');
    expect(swift).toContain('.clipped()');
    expect(swift).not.toContain('Rectangle()');
    const compose = composeFor(s.doc, s.video);
    expect(compose).toContain('AndroidView(');
    expect(compose).toContain('.size(width = 320.dp, height = 180.dp)');
    expect(compose.split('(').length).toBe(compose.split(')').length);
  });

  it('a one-frame GIF is written as a plain image', () => {
    const s = screen();
    expect(swiftScreenFor(s.doc, s.frame).match(/Animated GIF/g)).toHaveLength(1);
    const compose = composeScreenFor(s.doc, s.frame);
    expect(compose).toContain('painterResource(R.drawable.logo)');
    expect(compose).toContain('R.drawable.spinner).decoderFactory');
  });
});

describe('one-frame GIFs are still images', () => {
  it('counts GIF frames without decoding them', () => {
    expect(countGifFrames(gifBytes(1))).toBe(1);
    expect(countGifFrames(gifBytes(3))).toBe(3);
    expect(countGifFrames(gifBytes(2, false))).toBe(2);
    expect(countGifFrames(new TextEncoder().encode('PNG not a gif'))).toBeNull();
    // Cut short: what was there before the cut.
    expect(countGifFrames(gifBytes(3).subarray(0, 70))).toBeGreaterThanOrEqual(1);
  });

  it('import records the frame count; validation keeps it', async () => {
    const decode = async (asset: AssetBytes) => ({ image: {} as CanvasImageSource, width: asset.mimeType === 'image/gif' ? 2 : 1, height: 2 });
    const images = new ImageCache(async () => null, decode);
    const file = (name: string, bytes: Uint8Array) => ({ name, type: 'image/gif', arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer });
    const { imported } = await importImageFiles(new MemoryStorage(), images, [file('still.gif', gifBytes(1)), file('moving.gif', gifBytes(4))]);
    expect(imported.map((entry) => entry.info.frames)).toEqual([1, 4]);
    const s = screen();
    const repaired = repairDocument(JSON.parse(JSON.stringify(s.doc)));
    expect(repaired.doc.assets[STILL]?.frames).toBe(1);
    const bad = JSON.parse(JSON.stringify(s.doc));
    bad.assets[GIF].frames = -2;
    expect(repairDocument(bad).doc.assets[GIF]?.frames).toBeUndefined();
  });

  it('no play button, no canvas or prototype playback, no "first frame" export note', () => {
    const s = screen();
    expect(isAnimatedGifAsset(s.doc.assets[STILL])).toBe(false);
    expect(isAnimatedGifAsset(s.doc.assets[GIF])).toBe(true);
    // A GIF never counted (an older file) may move.
    expect(isAnimatedGifAsset({ mimeType: 'image/gif', width: 1, height: 1, name: 'old.gif' })).toBe(true);
    expect(hasPlayableMedia(s.doc, s.doc.nodes[s.still])).toBe(false);
    expect(hasPlayableMedia(s.doc, s.doc.nodes[s.gif])).toBe(true);
    const pageId = getPages(s.doc)[0]!.id;
    expect(mediaLayersOnPage(s.doc, pageId)).not.toContain(s.still);
    expect(showsMedia(s.doc, s.doc.nodes[s.still] as never)).toBe(false);
    expect(exportsMediaStill(s.doc, [s.still])).toBe(false);
    expect(exportsMediaStill(s.doc, [s.gif])).toBe(true);
    const onlyStill: Document = { ...s.doc, nodes: Object.fromEntries(Object.entries(s.doc.nodes).filter(([id]) => id !== s.video && id !== s.round && id !== s.gif)) };
    expect(usesMedia(onlyStill)).toBe(false);
  });
});

describe('"Place image or video…"', () => {
  it('is the command’s name', () => {
    const command = COMMANDS.find((entry) => entry.id === 'file.placeImage');
    expect(command?.label).toBe('Place image or video…');
  });
});
