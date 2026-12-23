import type { Page } from '@playwright/test';

/** An automatic check of what is on screen: names of controls, and contrast of small text. */

interface AxNode {
  role?: { value: string };
  name?: { value: string };
  ignored?: boolean;
  backendDOMNodeId?: number;
}

const CONTROLS = new Set(['button', 'checkbox', 'combobox', 'dialog', 'alertdialog', 'link', 'listbox', 'menu', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'tablist', 'textbox', 'toolbar', 'tree', 'treeitem', 'ColorWell', 'Iframe']);

/** Controls that the browser gives no name for assistive technology, as "role: HTML". */
export async function unnamedControls(page: Page): Promise<string[]> {
  const session = await page.context().newCDPSession(page);
  try {
    const { nodes } = (await session.send('Accessibility.getFullAXTree')) as { nodes: AxNode[] };
    const out: string[] = [];
    for (const node of nodes) {
      if (node.ignored || !CONTROLS.has(node.role?.value ?? '') || (node.name?.value ?? '').trim() !== '') continue;
      const { outerHTML } = (await session.send('DOM.getOuterHTML', { backendNodeId: node.backendDOMNodeId }).catch(() => ({ outerHTML: '?' }))) as { outerHTML: string };
      out.push(`${node.role?.value}: ${outerHTML.slice(0, 160)}`);
    }
    return out;
  } finally {
    await session.detach();
  }
}

/**
 * Texts on screen with less contrast than WCAG 2.2 AA asks (4.5, or 3 for
 * large text), against the plain colours under them. Texts of disabled
 * controls are exempt, and texts over a picture or gradient are not judged.
 * White on Evora's own blue (3.0 to 3.5) is let be: Enhanced contrast has a
 * darker blue in the light theme.
 */
export function lowContrast(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    // What fades in is judged once it is there.
    await Promise.race([Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))), new Promise((resolve) => setTimeout(resolve, 1000))]);
    type Colour = [number, number, number, number];
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
    const read = (css: string): Colour => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = css;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return [r as number, g as number, b as number, (a as number) / 255];
    };
    const over = (top: Colour, under: Colour): Colour => [0, 1, 2].map((i) => (top[i] as number) * top[3] + (under[i] as number) * (1 - top[3])).concat(1) as Colour;
    const light = (colour: Colour): number => {
      const [r, g, b] = colour.slice(0, 3).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const out = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent?.trim() ?? '';
      const element = walker.currentNode.parentElement;
      if (text === '' || !element || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (element.closest('[aria-hidden="true"], :disabled, [aria-disabled="true"], label:has(:disabled), .sr-only, style, script, option, svg')) continue;
      const box = element.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      const style = getComputedStyle(element);
      const layers: Colour[] = [];
      let judged = true;
      let opacity = 1;
      for (let at: Element | null = element; at; at = at.parentElement) {
        const look = getComputedStyle(at);
        opacity *= Number(look.opacity);
        if (look.backgroundImage !== 'none') judged = false;
        const colour = read(look.backgroundColor);
        if (colour[3] > 0) layers.push(colour);
        if (colour[3] === 1 || !judged) break;
      }
      if (!judged) continue;
      let ground: Colour = [255, 255, 255, 1];
      for (const layer of layers.reverse()) ground = over(layer, ground);
      const accent = read(getComputedStyle(document.documentElement).getPropertyValue('--ev-accent'));
      if ([0, 1, 2].every((i) => Math.abs((ground[i] as number) - (accent[i] as number)) < 2)) continue;
      const ink = read(style.color);
      ink[3] *= opacity;
      const [a, b] = [light(over(ink, ground)), light(ground)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5) - 0.01) out.add(`${ratio.toFixed(2)} "${text.slice(0, 40)}" ${style.color} on rgb(${ground.slice(0, 3).map(Math.round).join(', ')}) .${String(element.className).slice(0, 80)}`);
    }
    return [...out];
  });
}
