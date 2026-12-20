import { useState } from 'react';
import {
  approximateMeasurer,
  composeFor,
  cssFor,
  getWorldMatrix,
  isLayer,
  layerCodeFor,
  swiftFor,
  tailwindClasses,
  tailwindFor,
  type CodeOptions,
  type CodeTarget,
  type DevStatus,
  type Document,
  type NodeId,
} from '../../core';
import { composeScreenFor, htmlPageFor, swiftScreenFor } from '../../core/dev/screen';
import { exportSvg } from '../../engine/export/svg';
import { buildVectorScene } from '../../engine/export/vector';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { Icon } from '../components/Icon';

/** Pieces the Inspect tab and the focus view share: the code for a layer, a code block with its copy button, the status names. */

export const STATUS_LABELS: Record<DevStatus, string> = { NONE: 'Not marked', READY: 'Ready for development', CHANGED: 'Changed since ready', COMPLETED: 'Completed' };

/** A layer drawn by the export engine as an SVG element in its own box: how a whole frame's HTML shows vectors and other drawings. */
export function svgOfLayer(doc: Document, id: NodeId): string | null {
  const node = doc.nodes[id];
  if (!isLayer(node)) return null;
  const at = getWorldMatrix(doc, id);
  const scene = buildVectorScene(doc, [id], { measurer: getBrowserMeasurer() ?? approximateMeasurer, origin: { x: at[4], y: at[5] } });
  return exportSvg(scene, { width: node.width, height: node.height }).svg;
}

/** The code for a layer, in one target, for it alone or with everything in it, in the units and formats of the code settings. */
export function codeFor(doc: Document, id: NodeId, target: CodeTarget, whole: boolean, options: CodeOptions, svgFor?: (layerId: NodeId) => string | null): string {
  const screen = { svgFor, code: options };
  if (whole) {
    if (target === 'CSS') return htmlPageFor(doc, id, screen);
    if (target === 'TAILWIND') return tailwindFor(doc, id, screen);
    if (target === 'SWIFT') return swiftScreenFor(doc, id, options);
    if (target === 'COMPOSE') return composeScreenFor(doc, id, options);
  }
  if (target === 'SWIFT') return swiftFor(doc, id, options);
  if (target === 'COMPOSE') return composeFor(doc, id, options);
  if (target === 'TAILWIND') return tailwindClasses(cssFor(doc, id, options).split('\n'));
  return layerCodeFor(doc, id, target, options, screen);
}

/** A rounded well pressed into the panel: what code and measurements sit in. */
export const WELL = 'rounded-[10px] bg-bg/50 shadow-[var(--ev-sunk)]';
/** What an empty list says, in a quiet dashed outline where its rows would be. */
export const EMPTY = 'm-0 rounded-[8px] border border-dashed border-line px-3 py-2.5 text-center leading-[1.45] text-faint';
/** A note under the controls it is about. */
export const NOTE = 'm-0 leading-[1.45] text-faint';
/** A row of a list that takes you somewhere: Figma's list row, lit on hover. */
export const LINK_ROW = 'ev-row flex w-full rounded-[6px] border-0 bg-transparent px-1.5 text-left text-ink hover:bg-hover';

export function copyText(text: string, done: () => void): void {
  if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).then(done, () => undefined);
}

export function CodeBlock({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    // The code in a well, as Dev Mode shows it, with its copy button on a strip along the foot.
    <div className={`flex flex-col ${WELL}`}>
      <pre aria-label={label} tabIndex={0} className="m-0 max-h-64 select-text overflow-auto whitespace-pre rounded-t-[10px] px-3 py-2.5 font-mono text-[11px] leading-[1.65] text-ink focus-visible:-outline-offset-2">
        {code}
      </pre>
      <div className="flex items-center justify-end border-t border-line/70 p-1">
        <button
          type="button"
          className="ev-button !h-6 !gap-1 !rounded-[7px] !px-2 text-[11px]"
          onClick={() =>
            copyText(code, () => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          {copied && (
            <span aria-hidden="true" className="flex text-accent">
              <Icon name="check" size={12} />
            </span>
          )}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

