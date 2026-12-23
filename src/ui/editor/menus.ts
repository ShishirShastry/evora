import { menuItems as pluginMenuItems } from '../plugins/menu';
import { commandRestricted } from '../../state/shareRestrictions';
import { menuItems as versionMenuItems } from '../versions/menu';
import { COMMANDS, getCommand, runCommand, type Command, type CommandEnv, type CommandGroup } from '../../state/commands';
import type { EditorState } from '../../state/editorStore';
import type { MenuItem } from '../components/Menu';
import { contentPages, moveSelectionToPage } from '../../state/pageTools';
import { onSlidesPage } from '../../state/slides';

/** Builds a menu item from a command, so menus and shortcuts can never disagree. */
export function commandItem(id: string, env: CommandEnv, state: EditorState, label?: string): MenuItem {
  const command = getCommand(id);
  if (!command) throw new Error(`Unknown command "${id}"`);
  return {
    label: label ?? command.label,
    shortcut: command.shortcut,
    disabled: (command.enabled ? !command.enabled(state) : false) || commandRestricted(command.id),
    checked: command.checked?.(state),
    onSelect: () => void runCommand(command, env),
  };
}

const separator: MenuItem = { type: 'separator' };

/** The commands "Select all with same …" as the items of a submenu of that name. */
const SAME_NAMES: Record<string, string> = {
  'edit.selectSame.fill': 'fill',
  'edit.selectSame.stroke': 'stroke',
  'edit.selectSame.effect': 'effect',
  'edit.selectSame.font': 'font',
  'edit.selectSame.type': 'layer type',
  'edit.selectSame.instance': 'instance',
  'edit.selectSame.style': 'style or variable',
};

/** What each group of commands is called where they are listed. */
export const GROUP_TITLES: Record<string, string> = {
  Tools: 'Tools',
  File: 'File',
  Edit: 'Edit',
  View: 'View',
  Object: 'Object',
  Arrange: 'Arrange',
  Slides: 'Slides',
  Help: 'Help',
  Plugins: 'Plugins',
  Components: 'Components',
  Pages: 'Pages',
};

const SAME_IDS = ['fill', 'stroke', 'effect', 'font', 'type', 'instance', 'style'].map((p) => `edit.selectSame.${p}`);

function depthOf(state: EditorState, id: string): number {
  let depth = 0;
  let node = state.doc.nodes[id];
  while (node && node.parentId && state.doc.nodes[node.parentId]?.type !== 'PAGE') {
    depth += 1;
    node = state.doc.nodes[node.parentId];
  }
  return depth;
}

/** The menu shown when right-clicking a layer on the canvas or in the layers panel. */
export function layerMenu(env: CommandEnv, state: EditorState, under: readonly string[] = []): MenuItem[] {
  const item = (id: string, label?: string): MenuItem => commandItem(id, env, state, label);
  // Figma's "Select layer": every layer under the pointer, deepest last.
  const selectLayer: MenuItem[] =
    under.length > 1
      ? [
          {
            type: 'submenu',
            label: 'Select layer',
            items: under.map((id) => ({
              label: `${'  '.repeat(Math.max(0, depthOf(state, id)))}${state.doc.nodes[id]?.name ?? id}`,
              checked: state.selection.includes(id),
              onSelect: () => env.store.getState().setSelection([id]),
            })),
          },
          {
            type: 'submenu',
            label: 'Select all with same',
            items: SAME_IDS.map((id) => item(id, SAME_NAMES[id])),
          },
          separator,
        ]
      : [
          {
            type: 'submenu',
            label: 'Select all with same',
            items: SAME_IDS.map((id) => item(id, SAME_NAMES[id])),
          },
          separator,
        ];
  return [
    ...selectLayer,
    item('edit.copy'),
    item('edit.copyAsPng'),
    item('edit.copyAsSvg'),
    item('edit.copyAsCss'),
    item('edit.copyLink'),
    item('edit.cut'),
    item('edit.paste'),
    item('edit.pasteToReplace'),
    item('edit.copyProperties'),
    item('edit.pasteProperties'),
    item('edit.copyLink'),
    item('edit.duplicate'),
    item('edit.selectMatching'),
    separator,
    item('object.group'),
    item('object.ungroup'),
    item('object.frameSelection'),
    item('object.resizeToFit'),
    item('arrange.tidyUp'),
    item('object.wrapInSection'),
    item('object.autoLayout'),
    item('object.removeAutoLayout'),
    item('object.suggestAutoLayout'),
    item('object.removeAllAutoLayout'),
    separator,
    item('object.createComponent'),
    item('object.createComponents'),
    item('object.createSet'),
    item('object.createComponentSet'),
    item('object.createInstance'),
    item('object.goToMain'),
    item('object.selectInstances'),
    item('object.restoreComponent'),
    item('object.wrapInSlot'),
    item('object.swapInstance'),
    item('object.resetInstance'),
    item('object.pushToMain'),
    item('object.detachInstance'),
    item('object.updateInstanceOnly'),
    separator,
    item('object.flatten'),
    item('object.editVector'),
    item('object.splitIntersections'),
    item('object.outlineStroke'),
    { type: 'submenu', label: 'Draw', items: ['object.textOnPath', 'object.detachTextFromPath', 'object.repeatLinear', 'object.repeatRadial', 'object.flattenRepeat', 'object.resetRotationOrigin'].map((id) => item(id)) },
    item('object.outlineText'),
    item('object.rasterize'),
    item('object.mask'),
    separator,
    item('object.union'),
    item('object.subtract'),
    item('object.intersect'),
    item('object.exclude'),
    separator,
    item('object.front'),
    item('object.forward'),
    item('object.backward'),
    item('object.back'),
    separator,
    item('object.flipHorizontal'),
    item('object.flipVertical'),
    separator,
    item('object.rename'),
    item('object.toggleVisible'),
    item('object.toggleLocked'),
    separator,
    item('view.zoomSelection'),
    item('file.setThumbnail'),
    ...moveToPageItems(env, state),
    separator,
    { ...item('edit.delete'), danger: true } as MenuItem,
  ];
}

/** "Move to page", when there is another page to move the selection to. */
function moveToPageItems(env: CommandEnv, state: EditorState): MenuItem[] {
  const others = contentPages(state.doc).filter((page) => page.id !== state.pageId);
  if (others.length === 0 || state.selection.length === 0) return [];
  return [{ type: 'submenu', label: 'Move to page', items: others.map((page) => ({ label: page.name, onSelect: () => void moveSelectionToPage(env.store, page.id) })) }];
}

/** The menu shown when right-clicking empty canvas. */
export function canvasMenu(env: CommandEnv, state: EditorState): MenuItem[] {
  const item = (id: string): MenuItem => commandItem(id, env, state);
  return [
    item('edit.paste'),
    item('edit.selectAll'),
    separator,
    item('view.zoomFit'),
    item('view.zoom100'),
    item('view.zoomIn'),
    item('view.zoomOut'),
  ];
}

const MENU_ORDER: Record<Exclude<CommandGroup, 'Tools'>, string[]> = {
  File: ['file.home', 'file.backHome', '-', 'file.share', 'file.import', 'file.importDesign', 'file.placeImage', 'file.codeLayer', 'file.libraries', 'file.tokens', 'file.extendedCollections', 'file.export', 'file.exportAnimation', 'file.exportDesign', 'file.website', '-', 'file.setThumbnail', 'file.resetThumbnail', '-', 'file.save', 'file.saveAs', 'file.saveSketch'],
  Edit: [
    'edit.undo',
    'edit.redo',
    '-',
    'edit.cut',
    'edit.copy',
    'edit.copyAsPng',
    'edit.copyAsSvg',
    'edit.copyAsCss',
    'edit.copyLink',
    'edit.paste',
    'edit.pasteOverSelection',
    'edit.pasteToReplace',
    '-',
    'edit.copyProperties',
    'edit.pasteProperties',
    '-',
    'edit.pasteToReplace',
    'edit.duplicate',
    'edit.delete',
    '-',
    'edit.selectAll',
    'edit.selectInverse',
    'edit.selectAllFrames',
    'edit.selectMatching',
    ...SAME_IDS,
    'edit.selectParent',
    'edit.selectNextSibling',
    'edit.selectPreviousSibling',
    'edit.deselect',
    '-',
    'edit.findLayers',
    'edit.nudgeAmount',
  ],
  View: ['view.present', 'view.copyPrototypeLink', 'view.callMute', 'view.prototypeTab', 'view.timeline', 'view.inspectTab', 'view.annotate', 'view.annotations', 'view.measure', 'view.focus', '-', 'view.zoomIn', 'view.zoomOut', '-', 'view.zoomFit', 'view.zoomSelection', 'view.zoom100', '-', 'view.snapping', 'view.pixelSnap', 'view.rulers', 'view.layoutGrids', 'view.pixelGrid', 'view.maskOutlines', 'view.outline', 'view.hideUI', '-', 'view.playVideos', 'view.previewVideosOnHover', '-', 'view.simulate.none', 'view.simulate.protanopia', 'view.simulate.deuteranopia', 'view.simulate.tritanopia', 'view.simulate.achromatopsia', '-', 'view.lightTheme', 'view.followSystemTheme', 'view.enhancedContrast', 'view.screenReader', 'view.language'],
  Object: [
    'object.group',
    'object.ungroup',
    'object.frameSelection',
    'object.resizeToFit',
    'object.wrapInSection',
    '-',
    'object.autoLayout',
    'object.removeAutoLayout',
    'object.suggestAutoLayout',
    'object.removeAllAutoLayout',
    '-',
    'object.createComponent',
    'object.createComponents',
    'object.createSet',
    'object.createComponentSet',
    'object.createInstance',
    'object.goToMain',
    'object.selectInstances',
    'object.restoreComponent',
    'object.wrapInSlot',
    'object.swapInstance',
    'object.quickInsert',
    'object.resetInstance',
    'object.pushToMain',
    'object.detachInstance',
    '-',
    'object.flatten',
    'object.outlineStroke',
    'object.textOnPath',
    'object.detachTextFromPath',
    'object.repeatLinear',
    'object.repeatRadial',
    'object.flattenRepeat',
    'object.outlineText',
    'object.rasterize',
    'object.mask',
    '-',
    'object.union',
    'object.subtract',
    'object.intersect',
    'object.exclude',
    '-',
    'object.flipHorizontal',
    'object.flipVertical',
    '-',
    'object.front',
    'object.forward',
    'object.backward',
    'object.back',
    '-',
    'object.editText',
    'object.editVector',
    'vector.join',
    'vector.cut',
    'object.splitIntersections',
    'vector.smooth',
    'vector.corner',
    '-',
    'object.rename',
    'object.toggleVisible',
    'object.toggleLocked',
  ],
  Arrange: [
    'arrange.align.left',
    'arrange.align.centerX',
    'arrange.align.right',
    '-',
    'arrange.align.top',
    'arrange.align.centerY',
    'arrange.align.bottom',
    '-',
    'arrange.distribute.horizontal',
    'arrange.distribute.vertical',
    'arrange.tidyUp',
  ],
  Slides: ['slides.new', 'slides.poll', 'slides.skip', 'slides.numbers', '-', 'slides.present', 'slides.exportPdf', 'slides.exportPptx'],
  Help: ['help.actions', 'help.shortcuts'],
};

/** The application's main menu: File, Edit, View, Object, Arrange, Help. */
export function mainMenu(env: CommandEnv, state: EditorState, extra: { renameFile: () => void }): MenuItem[] {
  // Long runs of related commands go into a submenu, so no menu grows taller than the window.
  const SUBMENUS: { label: string; test: (id: string) => boolean }[] = [
    { label: 'Select all with same', test: (id) => id.startsWith('edit.selectSame.') },
    { label: 'Colour vision', test: (id) => id.startsWith('view.simulate.') },
    { label: 'Theme', test: (id) => id === 'view.lightTheme' || id === 'view.followSystemTheme' || id === 'view.enhancedContrast' },
    { label: 'Videos', test: (id) => id === 'view.playVideos' || id === 'view.previewVideosOnHover' },
    { label: 'Annotations and measurements', test: (id) => id === 'view.annotate' || id === 'view.annotations' || id === 'view.measure' },
  ];
  const build = (ids: string[]): MenuItem[] => {
    const out: MenuItem[] = [];
    const placed = new Set<string>();
    for (const id of ids) {
      if (id === '-') {
        out.push(separator);
        continue;
      }
      const group = SUBMENUS.find((sub) => sub.test(id));
      if (!group) {
        out.push(commandItem(id, env, state));
        continue;
      }
      if (placed.has(group.label)) continue;
      placed.add(group.label);
      out.push({ type: 'submenu', label: group.label, items: ids.filter((other) => other !== '-' && group.test(other)).map((other) => commandItem(other, env, state)) });
    }
    // No separator twice in a row, first or last.
    return out.filter((item, index, all) => !(item.type === 'separator' && (index === 0 || index === all.length - 1 || all[index - 1]?.type === 'separator')));
  };
  const file = build(MENU_ORDER.File);
  file.splice(1, 0, { label: 'Rename file…', onSelect: extra.renameFile });
  // Phase 9's parts add their own submenus: version history, and plugins.
  const phase9: MenuItem[] = [];
  const history = versionMenuItems(env, state);
  if (history.length > 0) phase9.push({ type: 'submenu', label: 'Version history', items: history });
  const plugins = pluginMenuItems(env, state);
  if (plugins.length > 0) phase9.push({ type: 'submenu', label: 'Plugins', items: plugins });
  return [
    { type: 'submenu', label: 'File', items: file },
    { type: 'submenu', label: 'Edit', items: build(MENU_ORDER.Edit) },
    { type: 'submenu', label: 'View', items: build(MENU_ORDER.View) },
    { type: 'submenu', label: 'Object', items: build(MENU_ORDER.Object) },
    { type: 'submenu', label: 'Arrange', items: build(MENU_ORDER.Arrange) },
    ...(onSlidesPage(state) ? [{ type: 'submenu', label: 'Slides', items: build(MENU_ORDER.Slides) } satisfies MenuItem] : []),
    ...phase9,
    { type: 'submenu', label: 'Help', items: build(MENU_ORDER.Help) },
  ];
}

const GROUP_ORDER: CommandGroup[] = ['Tools', 'Edit', 'Object', 'Arrange', 'View', 'File', 'Slides', 'Help'];

/** Commands grouped for the keyboard shortcut reference. Only commands that have a shortcut are listed. */
export function shortcutGroups(): { group: CommandGroup; commands: Command[] }[] {
  const order: CommandGroup[] = GROUP_ORDER;
  return order
    .map((group) => ({ group, commands: COMMANDS.filter((c) => c.group === group && c.shortcut) }))
    .filter((entry) => entry.commands.length > 0);
}
