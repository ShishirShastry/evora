/**
 * What the extension shows of a layer: Dev Mode's Inspect sections and the
 * code Evora writes for it, in any of Evora's languages, made by the app's
 * own code (src/core/dev), so it is the same as in Evora's Inspect tab
 * (without inline SVG for vectors: they are named as assets to export).
 */
import {
  boxModel,
  CODE_TARGET_LABELS,
  CODE_TARGETS,
  composeFor,
  cssFor,
  DEFAULT_CODE_OPTIONS,
  inspectLayer,
  isLayer,
  layerCodeFor,
  swiftFor,
  tailwindClasses,
  tailwindFor,
  type CodeOptions,
  type CodeTarget,
  type Document,
  type InspectSection,
  type NodeId,
} from '../../../src/core';
import { composeScreenFor, hasScreenCode, htmlPageFor, swiftScreenFor } from '../../../src/core/dev/screen';

export { CODE_TARGET_LABELS, CODE_TARGETS, type CodeTarget };

/** Languages whose code is always for the layer with everything in it. */
const NESTED: ReadonlySet<CodeTarget> = new Set(['REACT', 'REACT_CSS', 'VUE', 'ANDROID_XML', 'FLUTTER']);

export function isCodeTarget(value: unknown): value is CodeTarget {
  return typeof value === 'string' && (CODE_TARGETS as readonly string[]).includes(value);
}

/** The code for a layer: alone, or (`whole`, for frames) with everything in it. */
export function codeFor(doc: Document, id: NodeId, target: CodeTarget, whole: boolean, options: Partial<CodeOptions> = {}): string {
  const code = { ...DEFAULT_CODE_OPTIONS, ...options };
  const all = NESTED.has(target) || (whole && hasScreenCode(doc, id));
  if (all) {
    if (target === 'CSS') return htmlPageFor(doc, id, { code });
    if (target === 'TAILWIND') return tailwindFor(doc, id, { code });
    if (target === 'SWIFT') return swiftScreenFor(doc, id, code);
    if (target === 'COMPOSE') return composeScreenFor(doc, id, code);
  }
  if (target === 'SWIFT') return swiftFor(doc, id, code);
  if (target === 'COMPOSE') return composeFor(doc, id, code);
  if (target === 'TAILWIND') return tailwindClasses(cssFor(doc, id, code).split('\n'));
  return layerCodeFor(doc, id, target, code, { code });
}

/** The VS Code language of a target's code, for highlighting and for inserting it. */
export function languageIdOf(target: CodeTarget, whole: boolean): string {
  switch (target) {
    case 'CSS':
      return whole ? 'html' : 'css';
    case 'TAILWIND':
      return whole ? 'html' : 'plaintext';
    case 'REACT':
    case 'REACT_CSS':
      return 'typescriptreact';
    case 'VUE':
      return 'vue';
    case 'SWIFT':
    case 'UIKIT':
      return 'swift';
    case 'COMPOSE':
      return 'kotlin';
    case 'ANDROID_XML':
      return 'xml';
    case 'FLUTTER':
      return 'dart';
  }
}

/** The Evora language that suits a file being edited (by its VS Code language), or null to keep the chosen one. */
export function targetForLanguageId(languageId: string): CodeTarget | null {
  const map: Record<string, CodeTarget> = { css: 'CSS', scss: 'CSS', less: 'CSS', html: 'CSS', typescriptreact: 'REACT_CSS', javascriptreact: 'REACT_CSS', vue: 'VUE', swift: 'SWIFT', kotlin: 'COMPOSE', xml: 'ANDROID_XML', dart: 'FLUTTER' };
  return map[languageId] ?? null;
}

export interface InspectData {
  id: NodeId;
  name: string;
  type: string;
  size: { width: number; height: number };
  sections: InspectSection[];
  /** The design tokens (variables and styles) the layer uses, by name. */
  tokens: string[];
  canWhole: boolean;
  box: ReturnType<typeof boxModel>;
}

export function inspectData(doc: Document, id: NodeId): InspectData | null {
  const node = doc.nodes[id];
  if (!isLayer(node)) return null;
  const sections = inspectLayer(doc, id);
  const tokens = [...new Set(sections.flatMap((section) => section.rows.map((row) => row.token).filter((token): token is string => !!token)))];
  return { id, name: node.name, type: node.type, size: { width: node.width, height: node.height }, sections, tokens, canWhole: hasScreenCode(doc, id), box: boxModel(doc, id) };
}
