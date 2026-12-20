import { framer } from 'framer-plugin';

/**
 * Evora Import for Framer: reads the `.evora-framer.json` file Evora writes
 * (File › Export to Photoshop, After Effects, Framer, Pencil… › Framer) and
 * makes its layers on the Framer canvas with the plugin API: frames with
 * their position, size, fill, corners, border, opacity, rotation and stack
 * layout; text with its font, size, colour, spacing and alignment (through
 * a text style per look, named "Evora/…"); pictures uploaded to the project
 * and set as fills; other shapes as SVG pictures. The attributes in the file
 * are already in Framer's names and units (see Evora's
 * src/core/formats/framer/framerExport.ts).
 */

interface EvoraFramerNode {
  id: string;
  parent: string | null;
  kind: 'frame' | 'text' | 'svg';
  attributes: Record<string, unknown>;
  text?: { characters: string; fontFamily: string; fontWeight: number; italic: boolean; fontSize: number; color: string; lineHeight: string | null; letterSpacing: string; align: 'left' | 'center' | 'right' | 'justify' };
  image?: { url: string; name: string; fit: 'fill' | 'fit' };
  gradient?: { type: 'linear' | 'radial'; angle: number; stops: { position: number; color: string }[] };
  svg?: string;
}

interface EvoraFramerData {
  format: 'evora-framer';
  version: number;
  name: string;
  width: number;
  height: number;
  nodes: EvoraFramerNode[];
}

type AnyNode = { id: string; setText?: (text: string) => Promise<void>; setAttributes?: (attributes: Record<string, unknown>) => Promise<unknown> };
type Api = typeof framer & {
  createTextNode?: (attributes: Record<string, unknown>, parentId?: string) => Promise<AnyNode | null>;
};

framer.showUI({ position: 'top right', width: 280, height: 200 });

const status = document.getElementById('status') as HTMLDivElement;
const input = document.getElementById('file') as HTMLInputElement;
(document.getElementById('pick') as HTMLButtonElement).addEventListener('click', () => input.click());
input.addEventListener('change', () => {
  const file = input.files?.[0];
  if (!file) return;
  void file.text().then(async (text) => {
    try {
      const data = JSON.parse(text) as EvoraFramerData;
      if (data.format !== 'evora-framer') throw new Error('This is not a file Evora wrote for Framer.');
      if (data.version > 1) throw new Error('This file was written by a newer Evora. Update the plugin.');
      await importData(data);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    }
    input.value = '';
  });
});

const svgDataUrl = (svg: string): string => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;

async function importData(data: EvoraFramerData): Promise<void> {
  const api = framer as Api;
  const made = new Map<string, string>();
  const styles = new Map<string, unknown>();
  const skipped: string[] = [];
  let count = 0;
  status.textContent = `Importing “${data.name}”…`;
  for (const node of data.nodes) {
    const parentId = node.parent ? made.get(node.parent) : undefined;
    const attributes: Record<string, unknown> = { ...node.attributes };
    try {
      let created: AnyNode | null = null;
      if (node.kind === 'frame' || node.kind === 'svg') {
        if (node.image) attributes.backgroundImage = await framer.uploadImage({ image: node.image.url, name: node.image.name });
        if (node.svg) attributes.backgroundImage = await framer.uploadImage({ image: svgDataUrl(node.svg), name: `${String(attributes.name ?? 'Shape')}.svg` });
        if (node.gradient) skipped.push(`${String(attributes.name)}: gradient fill (set as its first colour)`);
        created = (await framer.createFrameNode(attributes as never, parentId)) as AnyNode | null;
      } else if (node.text) {
        const text = node.text;
        if (!api.createTextNode) {
          skipped.push(`${String(attributes.name)}: text (this Framer version cannot make text from a plugin)`);
          continue;
        }
        const { width, height, ...rest } = attributes;
        created = await api.createTextNode({ ...rest, ...(width !== 'fit-content' ? { width } : {}), ...(height !== 'fit-content' ? { height } : {}) }, parentId);
        if (created?.setText) await created.setText(text.characters);
        const font = await framer.getFont(text.fontFamily, { weight: text.fontWeight as never, style: text.italic ? 'italic' : 'normal' }).catch(() => null);
        const key = [text.fontFamily, text.fontWeight, text.italic, text.fontSize, text.color, text.lineHeight, text.letterSpacing, text.align].join('|');
        let style = styles.get(key);
        if (!style && font) {
          style = await framer
            .createTextStyle({ name: `Evora/${text.fontFamily} ${text.fontSize}`, font, color: text.color, fontSize: `${text.fontSize}px`, letterSpacing: text.letterSpacing as never, ...(text.lineHeight ? { lineHeight: text.lineHeight as never } : {}), alignment: text.align as never } as never)
            .catch(() => null);
          if (style) styles.set(key, style);
        }
        if (created?.setAttributes) {
          if (style) await created.setAttributes({ inlineTextStyle: style }).catch(() => undefined);
          else if (font) await created.setAttributes({ font }).catch(() => undefined);
        }
        if (!font) skipped.push(`${String(attributes.name)}: the font “${text.fontFamily}” is not in Framer (default font used)`);
      }
      if (created) {
        made.set(node.id, created.id);
        count++;
      }
    } catch (error) {
      skipped.push(`${String(attributes.name ?? node.kind)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const first = data.nodes[0] ? made.get(data.nodes[0].id) : undefined;
  if (first) await framer.zoomIntoView(first).catch(() => undefined);
  status.textContent = `Imported “${data.name}”: ${count} layers.${skipped.length > 0 ? `\nNot brought over:\n• ${skipped.slice(0, 20).join('\n• ')}` : ''}`;
  framer.notify(`Imported “${data.name}” from Evora (${count} layers).`, { variant: 'success' });
}
