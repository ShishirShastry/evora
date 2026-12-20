import { prototypeSettingsOf, type PrototypeSettings } from '../document/motionTypes';
import type { PageNode, RGB } from '../document/schema';
import { DEVICE_PRESETS, devicePreset, settingsFromDevice } from '../prototype/devices';
import { evoraData, evoraEntry } from './figEvoraData';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * A page's prototype device and presentation background in `.fig` files, by
 * the fields of Figma's schema: `prototypeDevice` on the page (`type` NONE,
 * PRESET, CUSTOM or PRESENTATION; `size`; `presetIdentifier`; `rotation`
 * NONE or CCW_90) and `prototypeBackgroundColor`.
 *
 * Figma's preset identifiers are not known here, so a device is written as
 * CUSTOM at its screen's size (Figma then shows the screen without the
 * device drawn round it), and Evora's exact settings (preset, model colour,
 * scaling) go with it as Evora's plugin data. A device read from Figma is
 * matched to Evora's preset of the same screen size (its colour by the
 * identifier's last word when it names one of the preset's), else kept as a
 * custom size. Taken to be so, not confirmed with a file from Figma: that
 * `size` is the screen upright, whatever the rotation.
 */

type Fields = Record<string, unknown>;

const colourOut = (c: RGB): KiwiObject => ({ r: c.r, g: c.g, b: c.b, a: 1 });

/** The settings a page's prototype is shown with: its own, or those its one-word device stands for. */
function settingsOf(page: PageNode): PrototypeSettings | null {
  if (page.prototypeSettings) return page.prototypeSettings;
  return page.prototypeDevice !== 'NONE' ? settingsFromDevice(page.prototypeDevice) : null;
}

export function figDeviceOut(page: PageNode): { fields: Fields; plugin: KiwiObject[] } {
  const settings = settingsOf(page);
  if (!settings) return { fields: {}, plugin: [] };
  const fields: Fields = {};
  const preset = devicePreset(settings.device);
  const size = settings.device === 'CUSTOM' ? { width: settings.width ?? 390, height: settings.height ?? 844 } : preset ? { width: preset.width, height: preset.height } : null;
  if (size) fields.prototypeDevice = { type: 'CUSTOM', size: { x: size.width, y: size.height }, presetIdentifier: '', rotation: settings.orientation === 'LANDSCAPE' ? 'CCW_90' : 'NONE' };
  else fields.prototypeDevice = { type: 'PRESENTATION', size: { x: 0, y: 0 }, presetIdentifier: '', rotation: 'NONE' };
  if (settings.background) fields.prototypeBackgroundColor = colourOut(settings.background);
  return { fields, plugin: page.prototypeSettings ? [evoraEntry('prototypeSettings', page.prototypeSettings)] : [] };
}

const num = (value: KiwiValue | undefined): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const obj = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});

/** The prototype settings of a page (a CANVAS node), or undefined when it has none. */
export function figDeviceIn(canvas: KiwiObject): PrototypeSettings | undefined {
  const own = evoraData(canvas).prototypeSettings;
  if (own) return prototypeSettingsOf(own);
  const device = obj(canvas.prototypeDevice);
  const type = typeof device.type === 'string' ? device.type : 'NONE';
  if (type === 'NONE') return undefined;
  const c = obj(canvas.prototypeBackgroundColor);
  const background = canvas.prototypeBackgroundColor ? { r: num(c.r), g: num(c.g), b: num(c.b) } : null;
  const orientation = device.rotation === 'CCW_90' ? 'LANDSCAPE' : 'PORTRAIT';
  if (type === 'PRESENTATION') return { device: 'NONE', orientation: 'PORTRAIT', model: '', background, scaling: 'FIT' };
  const width = Math.round(num(obj(device.size).x));
  const height = Math.round(num(obj(device.size).y));
  if (width < 1 || height < 1) return undefined;
  const preset = DEVICE_PRESETS.find((entry) => (entry.width === width && entry.height === height) || (entry.width === height && entry.height === width));
  if (preset) {
    const words = (typeof device.presetIdentifier === 'string' ? device.presetIdentifier : '').toLowerCase().split(/[^a-z]+/);
    const model = preset.colors.find((entry) => words.includes(entry.id))?.id ?? preset.colors[0]?.id ?? '';
    return { device: preset.id, orientation, model, background, scaling: 'FIT' };
  }
  return { device: 'CUSTOM', orientation, model: '', background, scaling: 'FIT', width: Math.min(10000, width), height: Math.min(10000, height) };
}
