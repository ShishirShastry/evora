import type { PrototypeSettings } from '../document/motionTypes';
import type { PrototypeDevice, RGB } from '../document/schema';
import type { Size } from './stage';

/**
 * Prototype devices (1.1): the screen sizes of current phones, tablets,
 * laptops, a desktop and watches, and the vector artwork of a clean,
 * logo-free bezel drawn round the presented screen in each model colour.
 * The artwork is original: rounded bodies, a camera island or hole, side
 * buttons and, for a laptop, a base; no makers' marks.
 */

export type DeviceFamily = 'PHONE' | 'TABLET' | 'LAPTOP' | 'DESKTOP' | 'WATCH';

export interface DeviceColor {
  id: string;
  label: string;
  /** The body, as CSS colour. */
  body: string;
}

export interface DevicePreset {
  id: string;
  label: string;
  family: DeviceFamily;
  /** The screen in portrait (landscape for laptops and desktops), in points. */
  width: number;
  height: number;
  /** Bezel around the screen, in points. */
  bezel: number;
  /** The screen's corner radius, in points. */
  radius: number;
  /** What is cut into the screen: a pill-shaped island, a round hole, a notch-free screen, or a webcam in the bezel. */
  camera: 'ISLAND' | 'HOLE' | 'NONE' | 'BEZEL';
  colors: DeviceColor[];
}

const PHONE_COLORS = {
  apple16: [
    { id: 'black', label: 'Black', body: '#2b2c2e' },
    { id: 'white', label: 'White', body: '#e9e8e4' },
    { id: 'pink', label: 'Pink', body: '#e7c3c6' },
    { id: 'teal', label: 'Teal', body: '#a6c8c4' },
    { id: 'ultramarine', label: 'Ultramarine', body: '#7584d6' },
  ],
  pro: [
    { id: 'black', label: 'Black titanium', body: '#3a3a3c' },
    { id: 'white', label: 'White titanium', body: '#dcdad5' },
    { id: 'natural', label: 'Natural titanium', body: '#b9b2a7' },
    { id: 'desert', label: 'Desert titanium', body: '#bfa48b' },
  ],
  pro17: [
    { id: 'silver', label: 'Silver', body: '#d7d8da' },
    { id: 'orange', label: 'Cosmic orange', body: '#d9763c' },
    { id: 'blue', label: 'Deep blue', body: '#2f3c55' },
  ],
  pixel: [
    { id: 'obsidian', label: 'Obsidian', body: '#25272a' },
    { id: 'porcelain', label: 'Porcelain', body: '#ece6dd' },
    { id: 'green', label: 'Wintergreen', body: '#bfd6c6' },
    { id: 'pink', label: 'Peony', body: '#f1c5d2' },
  ],
};
const SILVER_GREY = [
  { id: 'grey', label: 'Space grey', body: '#5b5c60' },
  { id: 'silver', label: 'Silver', body: '#d6d7d9' },
];
const MAC = [...SILVER_GREY, { id: 'midnight', label: 'Midnight', body: '#2e3440' }, { id: 'starlight', label: 'Starlight', body: '#e5ddd0' }];
const WATCH = [
  { id: 'black', label: 'Jet black', body: '#1d1d1f' },
  { id: 'silver', label: 'Silver', body: '#d6d7d9' },
  { id: 'rose', label: 'Rose gold', body: '#e8c8bb' },
];
const PLAIN = [
  { id: 'black', label: 'Black', body: '#1f1f22' },
  { id: 'white', label: 'White', body: '#ececec' },
];

export const DEVICE_PRESETS: readonly DevicePreset[] = [
  { id: 'IPHONE_17', label: 'iPhone 17', family: 'PHONE', width: 402, height: 874, bezel: 14, radius: 55, camera: 'ISLAND', colors: [...PHONE_COLORS.apple16.slice(0, 2), { id: 'sage', label: 'Sage', body: '#b7c2a8' }, { id: 'lavender', label: 'Lavender', body: '#cdc3e3' }] },
  { id: 'IPHONE_17_PRO', label: 'iPhone 17 Pro', family: 'PHONE', width: 402, height: 874, bezel: 13, radius: 55, camera: 'ISLAND', colors: PHONE_COLORS.pro17 },
  { id: 'IPHONE_17_PRO_MAX', label: 'iPhone 17 Pro Max', family: 'PHONE', width: 440, height: 956, bezel: 13, radius: 58, camera: 'ISLAND', colors: PHONE_COLORS.pro17 },
  { id: 'IPHONE_AIR', label: 'iPhone Air', family: 'PHONE', width: 420, height: 912, bezel: 12, radius: 56, camera: 'ISLAND', colors: [{ id: 'black', label: 'Space black', body: '#26272a' }, { id: 'white', label: 'Cloud white', body: '#eeeeec' }, { id: 'gold', label: 'Light gold', body: '#e6d8bd' }, { id: 'blue', label: 'Sky blue', body: '#c8d8e8' }] },
  { id: 'IPHONE_16', label: 'iPhone 16', family: 'PHONE', width: 393, height: 852, bezel: 15, radius: 53, camera: 'ISLAND', colors: PHONE_COLORS.apple16 },
  { id: 'IPHONE_16_PLUS', label: 'iPhone 16 Plus', family: 'PHONE', width: 430, height: 932, bezel: 15, radius: 55, camera: 'ISLAND', colors: PHONE_COLORS.apple16 },
  { id: 'IPHONE_16_PRO', label: 'iPhone 16 Pro', family: 'PHONE', width: 402, height: 874, bezel: 13, radius: 55, camera: 'ISLAND', colors: PHONE_COLORS.pro },
  { id: 'IPHONE_16_PRO_MAX', label: 'iPhone 16 Pro Max', family: 'PHONE', width: 440, height: 956, bezel: 13, radius: 58, camera: 'ISLAND', colors: PHONE_COLORS.pro },
  { id: 'IPHONE_SE', label: 'iPhone SE', family: 'PHONE', width: 375, height: 667, bezel: 14, radius: 4, camera: 'NONE', colors: PLAIN },
  { id: 'PIXEL_9', label: 'Pixel 9', family: 'PHONE', width: 412, height: 923, bezel: 14, radius: 44, camera: 'HOLE', colors: PHONE_COLORS.pixel },
  { id: 'PIXEL_9_PRO_XL', label: 'Pixel 9 Pro XL', family: 'PHONE', width: 448, height: 998, bezel: 13, radius: 46, camera: 'HOLE', colors: PHONE_COLORS.pixel },
  { id: 'ANDROID_COMPACT', label: 'Android compact', family: 'PHONE', width: 360, height: 800, bezel: 14, radius: 36, camera: 'HOLE', colors: PLAIN },
  { id: 'IPAD_MINI', label: 'iPad mini', family: 'TABLET', width: 744, height: 1133, bezel: 26, radius: 22, camera: 'BEZEL', colors: [...SILVER_GREY, { id: 'purple', label: 'Purple', body: '#cfc6de' }] },
  { id: 'IPAD_AIR_11', label: 'iPad Air 11″', family: 'TABLET', width: 820, height: 1180, bezel: 28, radius: 22, camera: 'BEZEL', colors: [...SILVER_GREY, { id: 'blue', label: 'Blue', body: '#a9bdd3' }] },
  { id: 'IPAD_PRO_13', label: 'iPad Pro 13″', family: 'TABLET', width: 1032, height: 1376, bezel: 26, radius: 24, camera: 'BEZEL', colors: SILVER_GREY },
  { id: 'MACBOOK_AIR_13', label: 'MacBook Air 13″', family: 'LAPTOP', width: 1470, height: 956, bezel: 22, radius: 12, camera: 'BEZEL', colors: MAC },
  { id: 'MACBOOK_PRO_14', label: 'MacBook Pro 14″', family: 'LAPTOP', width: 1512, height: 982, bezel: 22, radius: 12, camera: 'BEZEL', colors: SILVER_GREY },
  { id: 'MACBOOK_PRO_16', label: 'MacBook Pro 16″', family: 'LAPTOP', width: 1728, height: 1117, bezel: 22, radius: 12, camera: 'BEZEL', colors: SILVER_GREY },
  { id: 'DESKTOP', label: 'Desktop', family: 'DESKTOP', width: 1440, height: 1024, bezel: 20, radius: 6, camera: 'NONE', colors: PLAIN },
  { id: 'DESKTOP_HD', label: 'Desktop HD', family: 'DESKTOP', width: 1920, height: 1080, bezel: 22, radius: 6, camera: 'NONE', colors: PLAIN },
  { id: 'WATCH_42', label: 'Watch 42 mm', family: 'WATCH', width: 187, height: 223, bezel: 16, radius: 40, camera: 'NONE', colors: WATCH },
  { id: 'WATCH_46', label: 'Watch 46 mm', family: 'WATCH', width: 208, height: 248, bezel: 17, radius: 44, camera: 'NONE', colors: WATCH },
  { id: 'WATCH_ULTRA', label: 'Watch Ultra 49 mm', family: 'WATCH', width: 205, height: 251, bezel: 20, radius: 42, camera: 'NONE', colors: [{ id: 'natural', label: 'Natural', body: '#c9c3b8' }, { id: 'black', label: 'Black', body: '#26262a' }] },
];

export const DEVICE_FAMILY_LABELS: Record<DeviceFamily, string> = { PHONE: 'Phones', TABLET: 'Tablets', LAPTOP: 'Laptops', DESKTOP: 'Desktops', WATCH: 'Watches' };

export function devicePreset(id: string): DevicePreset | undefined {
  return DEVICE_PRESETS.find((preset) => preset.id === id);
}

/** The settings a page has when none are set: from its older one-word device. */
export function settingsFromDevice(device: PrototypeDevice): PrototypeSettings {
  const id = device === 'PHONE' ? 'IPHONE_16' : device === 'TABLET' ? 'IPAD_AIR_11' : device === 'DESKTOP' ? 'DESKTOP' : 'NONE';
  return { device: id, orientation: 'PORTRAIT', model: devicePreset(id)?.colors[0]?.id ?? '', background: null, scaling: 'FIT' };
}

/** The screen a prototype plays on by its settings, in points; null for none (as big as the frame) or responsive. */
export function screenSize(settings: PrototypeSettings, room?: Size): Size | null {
  if (settings.scaling === 'RESPONSIVE') return room ? { width: Math.max(1, Math.round(room.width)), height: Math.max(1, Math.round(room.height)) } : null;
  let size: Size | null = null;
  if (settings.device === 'CUSTOM') size = { width: settings.width ?? 390, height: settings.height ?? 844 };
  else {
    const preset = devicePreset(settings.device);
    if (preset) size = { width: preset.width, height: preset.height };
  }
  if (!size) return null;
  // Laptops and desktops are always landscape, as drawn; the rest turn.
  const preset = devicePreset(settings.device);
  const wide = preset !== undefined && (preset.family === 'LAPTOP' || preset.family === 'DESKTOP');
  return !wide && settings.orientation === 'LANDSCAPE' ? { width: size.height, height: size.width } : size;
}

export function modelColor(settings: PrototypeSettings): DeviceColor | null {
  const preset = devicePreset(settings.device);
  if (!preset) return null;
  return preset.colors.find((entry) => entry.id === settings.model) ?? preset.colors[0] ?? null;
}

/** The device drawn round a screen: its whole size, where the screen sits in it, and its SVG. */
export interface DeviceArtwork {
  width: number;
  height: number;
  screen: { x: number; y: number; width: number; height: number; radius: number };
  /** The body, drawn under the screen. */
  svg: string;
  /** What the hardware puts over the screen (a camera island or hole), drawn over it; same size and box. */
  overlay: string;
}

const round = (n: number): number => Math.round(n * 100) / 100;

function shade(hex: string, amount: number): string {
  const value = /^#([0-9a-f]{6})$/i.exec(hex) ? parseInt(hex.slice(1), 16) : 0x333333;
  const channel = (shift: number): number => {
    const c = (value >> shift) & 255;
    return Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount);
  };
  return `#${[16, 8, 0].map((s) => channel(s).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The vector artwork of a device round a screen of `screen` size, or null
 * for no device. The screen area is left empty (the prototype is painted
 * there); everything is in points, from (0, 0).
 */
export function deviceArtwork(settings: PrototypeSettings, screen: Size): DeviceArtwork | null {
  if (settings.scaling === 'RESPONSIVE') return null;
  const preset = devicePreset(settings.device);
  if (!preset) return null;
  const color = modelColor(settings)?.body ?? '#2b2c2e';
  const edge = shade(color, -0.35);
  const light = shade(color, 0.25);
  const landscape = screen.width > screen.height;
  const b = preset.bezel;
  const parts: string[] = [];
  const over: string[] = [];
  let width = screen.width + b * 2;
  let height = screen.height + b * 2;
  let sx = b;
  let sy = b;
  const r = preset.radius;
  if (preset.family === 'LAPTOP' || preset.family === 'DESKTOP') {
    // A lid (or monitor) with a thin black bezel; a laptop has a base under it, a desktop a stand.
    const lidW = width;
    const lidH = height;
    const base = preset.family === 'LAPTOP' ? Math.round(lidH * 0.045) : Math.round(lidH * 0.16);
    const overhang = preset.family === 'LAPTOP' ? Math.round(lidW * 0.06) : 0;
    width = lidW + overhang * 2;
    height = lidH + base;
    sx = overhang + b;
    sy = b;
    parts.push(`<rect x="${overhang}" y="0" width="${lidW}" height="${lidH}" rx="${r + b}" fill="${edge}"/>`);
    parts.push(`<rect x="${overhang + 2}" y="2" width="${lidW - 4}" height="${lidH - 4}" rx="${r + b - 2}" fill="#0b0b0c"/>`);
    if (preset.camera === 'BEZEL') parts.push(`<circle cx="${round(overhang + lidW / 2)}" cy="${round(b / 2)}" r="${round(Math.max(2, b * 0.14))}" fill="#22252b"/>`);
    if (preset.family === 'LAPTOP') {
      parts.push(`<path d="M0 ${lidH} H${width} V${lidH + base * 0.55} Q${width} ${height} ${width - base} ${height} H${base} Q0 ${height} 0 ${lidH + base * 0.55} Z" fill="${color}"/>`);
      parts.push(`<rect x="0" y="${lidH}" width="${width}" height="${round(base * 0.18)}" fill="${light}"/>`);
      parts.push(`<rect x="${round(width / 2 - lidW * 0.08)}" y="${lidH}" width="${round(lidW * 0.16)}" height="${round(base * 0.35)}" rx="${round(base * 0.17)}" fill="${edge}"/>`);
    } else {
      const neck = Math.round(lidW * 0.08);
      parts.push(`<rect x="${round(width / 2 - neck / 2)}" y="${lidH}" width="${neck}" height="${round(base * 0.8)}" fill="${color}"/>`);
      parts.push(`<rect x="${round(width / 2 - neck * 1.6)}" y="${round(lidH + base * 0.8)}" width="${neck * 3.2}" height="${round(base * 0.2)}" rx="${round(base * 0.1)}" fill="${edge}"/>`);
    }
  } else {
    // A phone, tablet or watch: a coloured frame, a darker rim and black glass, with buttons on its sides.
    const outer = r + b;
    if (preset.family === 'WATCH') {
      const strap = Math.round(screen.width * 0.62);
      const strapLong = Math.round(height * 0.18);
      parts.push(`<rect x="${round((width - strap) / 2)}" y="${-strapLong}" width="${strap}" height="${height + strapLong * 2}" rx="${round(strap * 0.18)}" fill="${shade(color, -0.15)}"/>`);
    }
    parts.push(`<rect x="0" y="0" width="${width}" height="${height}" rx="${outer}" fill="${color}"/>`);
    parts.push(`<rect x="1.5" y="1.5" width="${width - 3}" height="${height - 3}" rx="${outer - 1.5}" fill="none" stroke="${light}" stroke-width="1"/>`);
    const rim = Math.max(3, Math.round(b * 0.3));
    parts.push(`<rect x="${rim}" y="${rim}" width="${width - rim * 2}" height="${height - rim * 2}" rx="${outer - rim}" fill="#050506"/>`);
    // Side buttons, sticking out a little: on the long sides.
    const button = (x: number, y: number, w: number, h: number): string => `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="${round(Math.min(w, h) / 2)}" fill="${edge}"/>`;
    const t = 3;
    if (preset.family === 'WATCH') parts.push(button(width - 1, height * 0.3, 7, height * 0.16), button(width - 1, height * 0.55, 4, height * 0.18));
    else if (!landscape) parts.push(button(-t + 1, height * 0.18, t, height * 0.05), button(-t + 1, height * 0.26, t, height * 0.08), button(-t + 1, height * 0.36, t, height * 0.08), button(width - 1, height * 0.28, t, height * 0.12));
    else parts.push(button(width * 0.18, -t + 1, width * 0.05, t), button(width * 0.26, -t + 1, width * 0.08, t), button(width * 0.36, -t + 1, width * 0.08, t), button(width * 0.28, height - 1, width * 0.12, t));
    // The camera, drawn over the screen as the hardware covers it.
    const cx = landscape ? sx + 18 : sx + screen.width / 2;
    const cy = landscape ? sy + screen.height / 2 : sy + 18;
    if (preset.camera === 'ISLAND') {
      const long = 124;
      const short = 36;
      over.push(landscape ? `<rect data-camera="island" x="${round(cx - short / 2)}" y="${round(cy - long / 2)}" width="${short}" height="${long}" rx="${short / 2}" fill="#000"/>` : `<rect data-camera="island" x="${round(cx - long / 2)}" y="${round(cy - short / 2 + 2)}" width="${long}" height="${short}" rx="${short / 2}" fill="#000"/>`);
    } else if (preset.camera === 'HOLE') over.push(`<circle data-camera="hole" cx="${round(cx)}" cy="${round(cy)}" r="11" fill="#000"/>`);
    else if (preset.camera === 'BEZEL') parts.push(landscape ? `<circle cx="${round(b / 2)}" cy="${round(height / 2)}" r="3.5" fill="#22252b"/>` : `<circle cx="${round(width / 2)}" cy="${round(b / 2)}" r="3.5" fill="#22252b"/>`);
  }
  // The watch's strap goes past the body: the drawing's box includes it.
  const top = preset.family === 'WATCH' ? -Math.round(height * 0.18) : 0;
  const left = preset.family === 'PHONE' || preset.family === 'TABLET' ? -3 : 0;
  const right = preset.family === 'WATCH' ? 7 : preset.family === 'PHONE' || preset.family === 'TABLET' ? 3 : 0;
  const boxW = width - left + right;
  const boxH = height - top * 2;
  const wrap = (body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="${boxW}" height="${boxH}" viewBox="${left} ${top} ${boxW} ${boxH}" data-device="${preset.id}">${body}</svg>`;
  return { width: boxW, height: boxH, screen: { x: sx - left, y: sy - top, width: screen.width, height: screen.height, radius: preset.family === 'LAPTOP' || preset.family === 'DESKTOP' ? 0 : r }, svg: wrap(parts.join('')), overlay: wrap(over.join('')) };
}

/** How big the presentation draws a device (or the bare screen) in the room it has, by the scaling. */
export function presentationScale(scaling: PrototypeSettings['scaling'], content: Size, room: Size): number {
  if (scaling === 'ACTUAL' || scaling === 'RESPONSIVE') return 1;
  const fit = Math.min(room.width / content.width, room.height / content.height);
  const fill = Math.max(room.width / content.width, room.height / content.height);
  return Math.max(0.05, scaling === 'FILL' ? fill : fit);
}

export function rgbCss(color: RGB): string {
  return `rgb(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)})`;
}
