import { TEXT_DIRECTIONS, type TextNode } from '../document/schema';
import { readLanguage } from '../text/language';

/**
 * What Evora keeps in a `.sketch` file that Sketch's format has no field for:
 * the direction a text is set to, and its language. Stored as Sketch stores a
 * plugin's settings on a layer (`userInfo`, by the plugin's name), which
 * Sketch keeps and shows nothing of.
 */
const OWNER = 'evora';

/** The `userInfo` of a text layer, when there is something to keep. */
export function evoraTextOut(node: TextNode): { userInfo?: Record<string, Record<string, string>> } {
  const kept: Record<string, string> = {};
  if (node.direction && node.direction !== 'AUTO') kept.textDirection = node.direction;
  if (node.language) kept.textLanguage = node.language;
  return Object.keys(kept).length > 0 ? { userInfo: { [OWNER]: kept } } : {};
}

/** Direction and language read back from a layer's `userInfo`. */
export function evoraTextIn(layer: { readonly [key: string]: unknown }): Pick<TextNode, 'direction' | 'language'> {
  const kept = field(field(layer.userInfo)[OWNER]);
  const direction = TEXT_DIRECTIONS.find((known) => known !== 'AUTO' && known === kept.textDirection);
  const language = readLanguage(kept.textLanguage);
  return { ...(direction ? { direction } : {}), ...(language ? { language } : {}) };
}

function field(value: unknown): { readonly [key: string]: unknown } {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
