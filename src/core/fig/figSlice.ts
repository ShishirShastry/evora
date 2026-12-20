import type { BlendMode, ExportSetting, Paint } from '../document/schema';
import { BLEND_MODES } from '../document/schema';
import type { KiwiObject } from './kiwi';

/**
 * `.fig` mappings for slices' and layers' export settings and for each
 * paint's own blend mode. A slice is Figma's SLICE node (type 14): a box with
 * export settings and nothing painted; it is read and written as Evora's
 * SLICE layer. Export settings are Figma's `ExportSettings` (NodeChange field
 * 45); paint blend modes are `Paint.blendMode` (field 5).
 */

/** Sets the blend mode Figma gives a paint on the paint just read, if one was (`out` grew past `before`). */
export function figPaintBlendIn(out: Paint[], before: number, figBlend: string): void {
  if (out.length <= before) return;
  const mode = figBlend === 'LINEAR_BURN' ? 'MULTIPLY' : figBlend === 'LINEAR_DODGE' ? 'SCREEN' : figBlend;
  if (mode === 'NORMAL' || mode === 'PASS_THROUGH' || !(BLEND_MODES as readonly string[]).includes(mode)) return;
  for (let i = before; i < out.length; i++) out[i] = { ...(out[i] as Paint), blendMode: mode as BlendMode };
}

/** A layer's or slice's export settings as Figma keeps them. WEBP and AVIF, which Figma has not, are written as PNG. */
export function figExportSettingsOut(settings: readonly ExportSetting[], miss: (what: string) => void): KiwiObject[] {
  return settings.map((setting) => {
    let imageType = setting.format === 'JPG' ? 'JPEG' : setting.format;
    if (imageType === 'WEBP' || imageType === 'AVIF') {
      miss('WEBP and AVIF export settings (written as PNG)');
      imageType = 'PNG';
    }
    const out: KiwiObject = {
      suffix: setting.suffix,
      imageType,
      constraint: { type: setting.constraint.type === 'WIDTH' ? 'CONTENT_WIDTH' : setting.constraint.type === 'HEIGHT' ? 'CONTENT_HEIGHT' : 'CONTENT_SCALE', value: setting.constraint.value },
      svgIDMode: setting.svgIds ? 'ALWAYS' : 'IF_NEEDED',
      svgOutlineText: setting.pdfText === 'PICTURE',
      contentsOnly: setting.contentsOnly !== false,
      useAbsoluteBounds: setting.useAbsoluteBounds === true,
      colorProfile: setting.colorProfile === 'DISPLAY_P3' ? 'DISPLAY_P3_V4' : 'DOCUMENT',
    };
    if (setting.format === 'JPG') out.quality = setting.quality;
    return out;
  });
}
