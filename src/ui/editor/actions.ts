import { createInstance, getPageIdOf, getPages, isComponent, libraryOf, type NodeId } from '../../core';
import { commandRestricted } from '../../state/shareRestrictions';
import { COMMANDS, runCommand, zoomToSelection, type CommandEnv } from '../../state/commands';
import type { EditorState } from '../../state/editorStore';
import type { MenuItem } from '../components/Menu';
import { menuItems as pluginMenuItems } from '../plugins/menu';

/**
 * The Actions menu's index (Ctrl+K): every command of the command table, the
 * plugins' commands, the file's components and its pages, each something
 * that can be run from a search. Built from the same tables the menus and
 * shortcuts use, so it can never offer what they do not.
 */
export interface ActionEntry {
  id: string;
  label: string;
  /** Where it comes from, shown beside it: a menu's name, "Plugins", "Components", "Pages". */
  section: string;
  shortcut?: string;
  disabled: boolean;
  checked?: boolean;
  /** More words it is found by. */
  keywords?: string;
  run: () => void;
}

/** Extra words for commands people look for by another name (as in Figma's Actions menu). */
const KEYWORDS: Record<string, string> = {
  'view.hideUI': 'toggle interface panels chrome focus',
  'view.outline': 'wireframe x-ray',
  'view.playVideos': 'gif animation movie autoplay',
  'view.previewVideosOnHover': 'gif animation movie hover',
  'view.lightTheme': 'appearance dark mode',
  'view.followSystemTheme': 'appearance dark mode auto os',
  'view.language': 'translate locale english deutsch español français italiano português 日本語 한국어 中文',
  'view.screenReader': 'accessibility a11y nvda jaws voiceover narrator keyboard blind',
  'view.enhancedContrast': 'accessibility a11y high contrast',
  'edit.pasteToReplace': 'swap',
  'object.rasterize': 'bitmap image flatten png',
  'help.shortcuts': 'keyboard keys hotkeys',
  'object.outlineStroke': 'expand stroke',
  'edit.selectMatching': 'similar same',
  'edit.nudgeAmount': 'arrow keys step distance big small settings preferences',
  'file.codeLayer': 'html css javascript js script embed interactive widget insert',
  'file.website': 'site html css web page host export',
  'object.frameSelection': 'wrap in frame',
  'object.resizeToFit': 'fit to contents shrink hug',
  'arrange.tidyUp': 'even spacing grid distribute align',
};

function flattenMenu(items: readonly MenuItem[], prefix: string, out: ActionEntry[], section: string): void {
  for (const item of items) {
    if (item.type === 'separator') continue;
    if (item.type === 'submenu') {
      flattenMenu(item.items, `${prefix}${item.label} › `, out, section);
      continue;
    }
    out.push({ id: `${section}:${prefix}${item.label}`, label: `${prefix}${item.label}`, section, shortcut: item.shortcut, disabled: item.disabled ?? false, checked: item.checked, run: item.onSelect });
  }
}

export function actionIndex(env: CommandEnv, state: EditorState): ActionEntry[] {
  const out: ActionEntry[] = [];
  for (const command of COMMANDS) {
    if (command.id === 'help.actions') continue;
    out.push({
      id: command.id,
      label: command.label,
      section: command.group,
      shortcut: command.shortcut,
      disabled: (command.enabled ? !command.enabled(state) : false) || commandRestricted(command.id),
      checked: command.checked?.(state),
      keywords: KEYWORDS[command.id],
      run: () => void runCommand(command, env),
    });
  }
  flattenMenu(pluginMenuItems(env, state), '', out, 'Plugins');
  // Components of this file: insert an instance, or go to the component.
  for (const node of Object.values(state.doc.nodes)) {
    if (!isComponent(node) || node.type !== 'FRAME') continue;
    const id = node.id as NodeId;
    const fromLibrary = libraryOf(state.doc, id) !== null;
    out.push({
      id: `component:${id}`,
      label: `Insert ${node.name}`,
      section: 'Components',
      disabled: state.readOnly,
      keywords: 'instance component asset',
      run: () => {
        let made: NodeId | null = null;
        env.store.getState().apply('Insert instance', (doc) => {
          const result = createInstance(doc, id);
          if (!result) return doc;
          made = result.id;
          return result.doc;
        });
        if (made) {
          const page = getPageIdOf(env.store.getState().doc, made);
          if (page) env.store.getState().setPage(page);
          env.store.getState().setSelection([made]);
        }
      },
    });
    if (!fromLibrary) {
      out.push({
        id: `component-go:${id}`,
        label: `Go to ${node.name}`,
        section: 'Components',
        disabled: false,
        keywords: 'component main find',
        run: () => {
          const page = getPageIdOf(env.store.getState().doc, id);
          if (page) env.store.getState().setPage(page);
          env.store.getState().setSelection([id]);
          zoomToSelection(env.store);
        },
      });
    }
  }
  for (const page of getPages(state.doc)) {
    if (page.library) continue;
    out.push({ id: `page:${page.id}`, label: `Go to page ${page.name}`, section: 'Pages', disabled: page.id === state.pageId, run: () => env.store.getState().setPage(page.id) });
  }
  return out;
}

/**
 * Fuzzy score of a query against a text: every character of the query must
 * appear in order. Matches at word starts and runs of consecutive characters
 * score higher; an exact prefix highest. Null for no match.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  if (q === '') return 0;
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 1000 - t.length;
  const at = t.indexOf(q);
  if (at >= 0) return 600 - at - t.length / 10;
  let score = 0;
  let ti = 0;
  let previous = -2;
  for (const ch of q) {
    if (ch === ' ') continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    const wordStart = found === 0 || /[\s›/.(-]/.test(t[found - 1] ?? '');
    score += (found === previous + 1 ? 8 : 1) + (wordStart ? 10 : 0);
    previous = found;
    ti = found + 1;
  }
  return score - t.length / 20;
}

/** The entries that match, best first; with no query, the recent ones first and then everything in order. */
export function searchActions(entries: readonly ActionEntry[], query: string, recent: readonly string[] = []): ActionEntry[] {
  if (query.trim() === '') {
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const first = recent.map((id) => byId.get(id)).filter((entry): entry is ActionEntry => entry !== undefined);
    const seen = new Set(first.map((entry) => entry.id));
    return [...first, ...entries.filter((entry) => !seen.has(entry.id))];
  }
  const scored: { entry: ActionEntry; score: number }[] = [];
  for (const entry of entries) {
    const label = fuzzyScore(query, entry.label);
    const extra = fuzzyScore(query, `${entry.section} ${entry.keywords ?? ''}`);
    const best = Math.max(label ?? -Infinity, extra === null ? -Infinity : extra - 200);
    if (best === -Infinity) continue;
    // Recently used, and available now, come a little earlier.
    const bonus = (recent.includes(entry.id) ? 50 : 0) - (entry.disabled ? 100 : 0);
    scored.push({ entry, score: best + bonus });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.entry);
}

// ------------------------------------------------------------- recent actions

const RECENT_KEY = 'evora:recentActions';
export const RECENT_LIMIT = 5;

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function loadRecentActions(store: Storage | undefined = storage()): string[] {
  try {
    const parsed = JSON.parse(store?.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string').slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export function rememberAction(id: string, store: Storage | undefined = storage()): string[] {
  const next = [id, ...loadRecentActions(store).filter((other) => other !== id)].slice(0, RECENT_LIMIT);
  try {
    store?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not remembered; the menu still works.
  }
  return next;
}
