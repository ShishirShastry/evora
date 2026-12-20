/** Addresses that open a place in Evora: a layer of a shared file opens at `#/doc/<key>/node/<id>` (src/state/fileLinks.ts). */

export function fileUrl(base: string, key: string): string {
  return `${base}/#/doc/${encodeURIComponent(key)}`;
}

export function layerUrl(base: string, key: string, nodeIds: string | readonly string[]): string {
  const ids = typeof nodeIds === 'string' ? [nodeIds] : nodeIds;
  if (ids.length === 0) return fileUrl(base, key);
  return `${fileUrl(base, key)}/node/${ids.map(encodeURIComponent).join(',')}`;
}
