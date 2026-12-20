import { TEXT_TRUNCATIONS, type LayerNode, type TextTruncation } from './schema';

/**
 * The optional Auto Layout and text-fitting fields added without a schema
 * version bump (see DOCUMENT_SCHEMA.md §5.7). Each is left out of a layer
 * while it has its default, so that files that do not use them are byte for
 * byte what they were; a value that is damaged is dropped, which is the default.
 */
export function normalizeLayoutExtras(layer: LayerNode, raw: Record<string, unknown>): void {
  // Any layer: the aspect-ratio lock beside W and H.
  if (raw.constrainProportions === true) layer.constrainProportions = true;
  else delete layer.constrainProportions;
  if (layer.type === 'FRAME') {
    if (raw.strokesIncludedInLayout === true) layer.strokesIncludedInLayout = true;
    if (raw.itemReverseZIndex === true) layer.itemReverseZIndex = true;
  } else if (layer.type === 'TEXT') {
    const truncation = raw.textTruncation;
    if (typeof truncation === 'string' && truncation !== 'DISABLED' && (TEXT_TRUNCATIONS as readonly string[]).includes(truncation)) layer.textTruncation = truncation as TextTruncation;
    const lines = raw.maxLines;
    if (typeof lines === 'number' && Number.isFinite(lines) && lines >= 1) layer.maxLines = Math.min(10000, Math.round(lines));
  }
}
