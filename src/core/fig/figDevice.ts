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
 * Seen in files made by Figma: a preset is `type: PRESET` with the screen's
 * upright size and an identifier of maker, model and colour in capitals
 * (`APPLE_IPHONE_16_WHITE`, `APPLE_IPHONE_16_PLUS_ULTRAMARINE`,
 * `APPLE_IPHONE_15_PRO_NATURALTITANIUM`); Presentation is
 * `type: PRESENTATION` with size 0 × 0 and no identifier. The iPhone 16
 * models are written as such presets (the colour as Apple names it, run
 * together), every other device as CUSTOM at its screen's size (Figma then
 * shows the screen without a device round it), and Evora's exact settings
 * (preset, model colour, scaling) go with it as Evora's plugin data. A
 * device read from Figma is matched to Evora's preset by its identifier, or
 * else by its screen size, with the colour its identifier names when the
 * preset has it; otherwise it is kept as a custom size.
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
  const identifier = preset && settings.device !== 'CUSTOM' ? presetIdentifierOf(settings.device, settings.model) : '';
  if (size) fields.prototypeDevice = { type: identifier ? 'PRESET' : 'CUSTOM', size: { x: size.width, y: size.height }, presetIdentifier: identifier, rotation: settings.orientation === 'LANDSCAPE' ? 'CCW_90' : 'NONE' };
  else fields.prototypeDevice = { type: 'PRESENTATION', size: { x: 0, y: 0 }, presetIdentifier: '', rotation: 'NONE' };
  if (settings.background) fields.prototypeBackgroundColor = colourOut(settings.background);
  return { fields, plugin: page.prototypeSettings ? [evoraEntry('prototypeSettings', page.prototypeSettings)] : [] };
}

/** Presets written as Figma's own (the pattern of its identifiers is seen in its files for these models). */
const FIGMA_PRESETS = new Set(['IPHONE_16', 'IPHONE_16_PLUS', 'IPHONE_16_PRO', 'IPHONE_16_PRO_MAX']);
const compact = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Figma's identifier for one of Evora's presets in a colour, or '' when it is not written as Figma's preset. */
export function presetIdentifierOf(device: string, model: string): string {
  const preset = devicePreset(device);
  if (!preset || !FIGMA_PRESETS.has(preset.id)) return '';
  const colour = preset.colors.find((entry) => entry.id === model) ?? preset.colors[0];
  return colour ? `APPLE_${preset.id}_${compact(colour.label)}` : '';
}

/** Evora's preset and colour for one of Figma's identifiers, when it names one of Evora's presets. */
function presetFromIdentifier(identifier: string): { device: string; model: string } | null {
  const body = identifier.toUpperCase().replace(/^(APPLE|GOOGLE|SAMSUNG|MICROSOFT)_/, '');
  const preset = [...DEVICE_PRESETS].sort((a, b) => b.id.length - a.id.length).find((entry) => body.startsWith(`${entry.id}_`) || body === entry.id);
  if (!preset) return null;
  return { device: preset.id, model: colourOf(preset.colors, body.slice(preset.id.length + 1)) };
}

/** The colour of a preset that the end of an identifier names ("NATURALTITANIUM", "WHITE"), else the preset's first. */
function colourOf(colours: readonly { id: string; label: string }[], words: string): string {
  const name = compact(words);
  return (colours.find((entry) => compact(entry.label) === name) ?? colours.find((entry) => name !== '' && name.startsWith(compact(entry.id))) ?? colours[0])?.id ?? '';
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
  const identifier = typeof device.presetIdentifier === 'string' ? device.presetIdentifier : '';
  const named = type === 'PRESET' ? presetFromIdentifier(identifier) : null;
  if (named) return { device: named.device, orientation, model: named.model, background, scaling: 'FIT' };
  const width = Math.round(num(obj(device.size).x));
  const height = Math.round(num(obj(device.size).y));
  if (width < 1 || height < 1) return undefined;
  const preset = DEVICE_PRESETS.find((entry) => (entry.width === width && entry.height === height) || (entry.width === height && entry.height === width));
  if (preset) {
    // A model Evora has no preset for (an iPhone 15 Pro): the preset of its screen size, in the colour it names if that preset has it.
    const tail = identifier.toUpperCase().split('_').pop() ?? '';
    return { device: preset.id, orientation, model: colourOf(preset.colors, tail), background, scaling: 'FIT' };
  }
  return { device: 'CUSTOM', orientation, model: '', background, scaling: 'FIT', width: Math.min(10000, width), height: Math.min(10000, height) };
}
