import type { Document, LayerNode, NodeId } from '../document/schema';
import type { Rect } from '../math/geometry';
import { releaseSizing } from './autoLayout';
import { getChildIds, getWorldBounds } from '../scene/tree';
import { addLayer } from './nodes';
import { resizeFromTopLeft, setLayerBox } from './transform';

/**
 * Frame presets, as the Frame tool lists them in Figma's right panel: common
 * device screens, slides, paper sizes and social media formats. A preset makes
 * a new frame of its size, or resizes a selected frame to it.
 */

export interface FramePreset {
  name: string;
  width: number;
  height: number;
}

export interface FramePresetGroup {
  name: string;
  presets: readonly FramePreset[];
}

const p = (name: string, width: number, height: number): FramePreset => ({ name, width, height });

export const FRAME_PRESET_GROUPS: readonly FramePresetGroup[] = [
  {
    name: 'Phone',
    presets: [
      p('iPhone 16', 393, 852),
      p('iPhone 16 Pro', 402, 874),
      p('iPhone 16 Pro Max', 440, 956),
      p('iPhone 16 Plus', 430, 932),
      p('iPhone 14 & 15 Pro', 393, 852),
      p('iPhone 13 & 14', 390, 844),
      p('iPhone SE', 320, 568),
      p('Android Compact', 412, 917),
      p('Android Medium', 700, 840),
      p('Google Pixel 9', 412, 923),
      p('Samsung Galaxy S24', 360, 780),
    ],
  },
  {
    name: 'Tablet',
    presets: [
      p('Surface Pro 8', 1440, 960),
      p('iPad mini 8.3', 744, 1133),
      p('iPad Pro 11"', 834, 1194),
      p('iPad Pro 12.9"', 1024, 1366),
      p('Android Expanded', 1280, 800),
    ],
  },
  {
    name: 'Desktop',
    presets: [
      p('MacBook Air', 1280, 832),
      p('MacBook Pro 14"', 1512, 982),
      p('MacBook Pro 16"', 1728, 1117),
      p('Desktop', 1440, 1024),
      p('Wireframes', 1440, 1024),
      p('TV', 1280, 720),
    ],
  },
  {
    name: 'Presentation',
    presets: [p('Slide 16:9', 1920, 1080), p('Slide 4:3', 1024, 768)],
  },
  {
    name: 'Watch',
    presets: [
      p('Apple Watch Series 10 42mm', 187, 223),
      p('Apple Watch Series 10 46mm', 208, 248),
      p('Apple Watch 41mm', 176, 215),
      p('Apple Watch 45mm', 198, 242),
      p('Apple Watch 44mm', 184, 224),
      p('Apple Watch 40mm', 162, 197),
    ],
  },
  {
    name: 'Paper',
    presets: [p('A4', 595, 842), p('A5', 420, 595), p('A6', 297, 420), p('Letter', 612, 792), p('Tabloid', 792, 1224)],
  },
  {
    name: 'Social media',
    presets: [
      p('Twitter post', 1200, 675),
      p('Twitter header', 1500, 500),
      p('Facebook post', 1200, 630),
      p('Facebook cover', 820, 312),
      p('Instagram post', 1080, 1080),
      p('Instagram post portrait', 1080, 1350),
      p('Instagram story', 1080, 1920),
      p('Dribbble shot', 400, 300),
      p('Dribbble shot HD', 800, 600),
      p('LinkedIn cover', 1584, 396),
    ],
  },
];

export const FRAME_PRESETS: readonly FramePreset[] = FRAME_PRESET_GROUPS.flatMap((group) => group.presets);

/** Finds a preset by its name. */
export function framePreset(name: string): FramePreset | undefined {
  return FRAME_PRESETS.find((preset) => preset.name === name);
}

/** The preset a size matches, in either orientation, if any (the first by list order). */
export function presetForSize(width: number, height: number): { preset: FramePreset; landscape: boolean } | null {
  for (const preset of FRAME_PRESETS) {
    if (preset.width === width && preset.height === height) return { preset, landscape: false };
  }
  for (const preset of FRAME_PRESETS) {
    if (preset.width === height && preset.height === width) return { preset, landscape: true };
  }
  return null;
}

/** The gap left between a new preset frame and the top-level layer it is put beside. */
export const PRESET_GAP = 100;

/**
 * Adds a frame of a preset's size to a page, named after the preset: to the
 * right of `beside` (a top-level layer on the page) when given, otherwise
 * centred on `center` (the middle of the view), rounded to whole units.
 */
export function addPresetFrame(
  doc: Document,
  pageId: NodeId,
  preset: FramePreset,
  place: { beside?: NodeId | null; center?: { x: number; y: number } },
): { doc: Document; id: NodeId } {
  let x = Math.round((place.center?.x ?? 0) - preset.width / 2);
  let y = Math.round((place.center?.y ?? 0) - preset.height / 2);
  const beside = place.beside ? doc.nodes[place.beside] : undefined;
  if (beside && beside.type !== 'PAGE' && beside.parentId === pageId) {
    const bounds: Rect = getWorldBounds(doc, beside.id);
    x = Math.round(bounds.x + bounds.width + PRESET_GAP);
    y = Math.round(bounds.y);
    // Further along, past anything already there at that height.
    for (const id of getChildIds(doc, pageId)) {
      if (id === beside.id) continue;
      const other = getWorldBounds(doc, id);
      const overlaps = other.x < x + preset.width && other.x + other.width > x && other.y < y + preset.height && other.y + other.height > y;
      if (overlaps) x = Math.round(other.x + other.width + PRESET_GAP);
    }
  }
  return addLayer(doc, 'FRAME', pageId, { name: preset.name, x, y, width: preset.width, height: preset.height });
}

/**
 * Resizes frames to a preset, keeping each one's top-left corner and its
 * orientation: a landscape frame gets the preset's size turned on its side.
 */
export function resizeToPreset(doc: Document, ids: readonly NodeId[], preset: FramePreset, keepOrientation = true): Document {
  let next = doc;
  for (const id of ids) {
    const node = next.nodes[id];
    if (!node || node.type !== 'FRAME') continue;
    const landscape = keepOrientation && node.width > node.height;
    const wide = preset.width > preset.height;
    const [width, height] = landscape !== wide && keepOrientation && preset.width !== preset.height ? [preset.height, preset.width] : [preset.width, preset.height];
    next = setLayerBox(next, id, resizeFromTopLeft(node, width, height));
  }
  return releaseSizing(next, ids, { horizontal: true, vertical: true });
}

/** Swaps the width and height of frames (portrait to landscape and back), about their top-left corners. */
export function swapOrientation(doc: Document, ids: readonly NodeId[]): Document {
  let next = doc;
  for (const id of ids) {
    const node = next.nodes[id];
    if (!node || node.type !== 'FRAME' || node.width === node.height) continue;
    next = setLayerBox(next, id, resizeFromTopLeft(node, node.height, node.width));
  }
  return releaseSizing(next, ids, { horizontal: true, vertical: true });
}

export function isLandscape(node: Pick<LayerNode, 'width' | 'height'>): boolean {
  return node.width > node.height;
}
