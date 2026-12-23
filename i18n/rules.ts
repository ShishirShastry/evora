/**
 * Which English texts of the source are words on the screen, and so may be
 * translated. `transform.ts` applies these rules, both when the app is built
 * and when `npm run i18n` lists the texts that need a translation.
 *
 * A text the rules miss, or that has no translation, simply stays in English.
 */

/** Attributes of interface components and elements that hold words to read. */
export const TEXT_ATTRIBUTES = new Set([
  'aria-label', 'aria-description', 'aria-roledescription', 'aria-valuetext', 'title', 'label', 'placeholder', 'alt', 'prefix', 'suffix',
  'hint', 'reason', 'submitLabel', 'exitLabel', 'autoLabel', 'leaveLabel', 'empty', 'note', 'text', 'action', 'detail', 'message', 'description',
]);

/** Properties whose text is never shown as it is: identifiers, keys, CSS, and names that are saved in a file. */
export const CODE_PROPERTIES = new Set([
  'id', 'key', 'code', 'html', 'css', 'js', 'group', 'type', 'kind', 'name', 'shortcut', 'className', 'style', 'icon', 'method', 'accept', 'mime', 'mimeType',
  'fontFamily', 'family', 'postscriptName', 'format', 'channel', 'event', 'section', 'keywords', 'extensions', 'credentials', 'cache', 'mode', 'accelerator',
  'boxShadow', 'background', 'filter', 'outline', 'border', 'transform', 'transition', 'gridTemplateColumns', 'font', 'cursor',
]);

/**
 * Functions that show the text they are given, and which argument it is.
 * Text given to any other function is left alone: most of it names a step in
 * the undo history, a layer or a command.
 */
export const TEXT_ARGUMENTS: Record<string, readonly number[]> = {
  setError: [0], setNotice: [0], setProblem: [0], setSaid: [0], setNote: [0], setHint: [0], setCopied: [0], setExported: [0], setMessage: [0],
  doing: [0], toast: [0], say: [0], said: [0], notify: [0], act: [1], save: [1], onDone: [0], openShare: [0],
  radio: [1, 2, 3], commandItem: [3], openBelow: [2], percent: [1, 2], limit: [1], ring: [0], value: [0], group: [0], push: [0], unshift: [0], booleanCommand: [1], nudgeCommand: [1], toolCommand: [1], tool: [1],
  alignCommand: [2], report: [0], simulationCommand: [1], button: [1], item: [1], section: [0], shared: [0], command: [1], plain: [1], message: [0, 1], failed: [0],
};

/** The same, for functions given single words that need not begin with a capital (`phrase` is in src/i18n/phrase.ts). */
export const WORD_ARGUMENTS: Record<string, readonly number[]> = { plural: [1, 2], phrase: [0] };

/** Errors whose message people read. The plugin and widget errors are for the authors of plugins, and stay in English. */
export const TEXT_ERRORS = /^(Error|ApiError|ExportError|FileFormatError|FormatImportError|PdfImportError|PdfPasswordError|SvgImportError|SoundError|CodeSyntaxError|SketchError|FigError|LiveError|DirectoryError|InflateLimitError|HttpError)$/;

/** In `src/core`, `src/engine`, `src/persistence` and `src/collab`, functions that note what an import or export could not do. */
export const WARNING_ARGUMENTS: Record<string, readonly number[]> = { miss: [0], warnOnce: [1], add: [0], push: [0], warn: [0], note: [0] };

/** Functions in those files that are only ever given a message for people, which may have code in it. */
export const MESSAGE_ARGUMENTS: Record<string, readonly number[]> = { mistake: [0] };

/** Files where the rules for the interface apply in full. */
export const INTERFACE = /^src\/((ui|state)\/|collab\/(versions|libraries|live)\.ts$|core\/dev\/inspect\.ts$)/;
/** Files where only errors, warnings and labels are taken. */
export const LIBRARY = /^(src\/(core|engine|persistence|collab|plugins)\/|server\/(?!backup|testing|smtp-testing|email|mail))/;
/** The desktop app's main process. It is not built by Vite: its dialogs and menus translate finished texts (`electron/words.ts`), so its texts are only listed. */
export const DESKTOP = /^electron\/(main|appProtocol|menu|menuSpec|files|auth|hostServer|updates|updateNotice)\.ts$/;
/** Library files whose texts are code or data, but for the constants below. */
export const CONSTANTS_ONLY = /^src\/plugins\/|^src\/core\/(dev|tokens|math)\/(?!inspect\.ts|reactExport\.ts)|^src\/core\/(prototype\/(motion|expression)|text\/rangeTokens|ops\/nodes)\.ts$|^src\/engine\/(input\/|video\/(mp4|webm|frameSources|gif\.worker|gifClient)\.ts$)|^src\/persistence\/(thumbnails|formats\/psd)\.ts$/;
/** Tables of names in library files that the interface shows. */
export const TEXT_CONSTANTS = /^(NOTES|REASONS|IMPORT_TITLES|DEVICE_FAMILY_LABELS|MOTION_PROPERTY_LABELS|ANNOTATION_PROPERTY_LABELS|ANNOTATION_LABELS|STATUS_TEXT|PERMISSION_LABELS|KIND_LABELS|IN_TRASH_MESSAGE)$/;
/** Tables in the interface's own files whose every value is a name to show. */
export const NAME_TABLES = /_(LABELS?|TITLES|NAMES|TEXT|TEXTS|HINTS|NOTES)$/;
/** Names from tables that also go into documents: the interface looks them up as it shows them (`translateMessage`). */
export const SHOWN_NAMES: readonly string[] = ['Frame', 'Group', 'Section', 'Rectangle', 'Ellipse', 'Polygon', 'Star', 'Line', 'Vector', 'Text', 'Slice', 'Component', 'Weight', 'Width', 'Slant', 'Italic', 'Optical size'];
/** Files that hold no words for people using the app, or whose words are data (names saved in files, code). */
export const SKIPPED = /^src\/core\/board\/templates\.ts$|\.test\.tsx?$|\.d\.ts$|^src\/i18n\/|^src\/state\/sections\.ts$|^src\/core\/document\/|^src\/ui\/code\/helper\.ts$/;

/** Constants whose text becomes part of a document, or is compared with one. */
export const CODE_CONSTANTS = /^(BOOLEAN_NAMES|GROUP_ORDER|KEYWORDS|MENU_ORDER|SAME_IDS|KEY|LEGACY_KEY)$/;

/**
 * English words that mean different things in different places, with a note
 * of which one it is there. The text is then looked up as "Light##font weight",
 * so each meaning has a translation of its own.
 */
export const MEANINGS: Record<string, Record<string, string>> = {
  'src/ui/panels/DesignPanel.tsx': {
    Thin: 'font weight', Light: 'font weight', Regular: 'font weight', Medium: 'font weight', Semibold: 'font weight', Bold: 'font weight', Black: 'font weight',
    Line: 'line height, short', Space: 'letter spacing, short', List: 'space between list items, short', Para: 'space between paragraphs, short', Diamond: 'line end',
  },
  'src/ui/panels/DrawSections.tsx': { Shift: 'distance from the path', Above: 'side of a path' },
  'src/ui/panels/PaintList.tsx': { Fill: 'how an image fits: covers the layer', Fit: 'how an image fits: all of it shows', Crop: 'how an image fits: part of it shows', Tile: 'how an image fits: it repeats' },
  'src/ui/panels/EffectsSection.tsx': { Light: 'where light comes from' },
  'src/ui/panels/PrototypePanel.tsx': { Push: 'transition: the new screen pushes the old one out', Back: 'action: go to the previous screen' },
  'src/ui/panels/ComponentExtras.tsx': { Push: 'push changes to the main component' },
  'src/ui/panels/LayoutSections.tsx': { Scale: 'constraint: scales with its parent' },
  'src/ui/panels/VideoInteractionFields.tsx': { To: 'to a time', By: 'by a number of seconds', At: 'at a time' },
  'src/ui/panels/TextDetails.tsx': { Open: 'open the link', Line: 'line spacing, short', Space: 'spacing, short', List: 'list spacing, short' },
  'src/ui/panels/PaintExtras.tsx': { Tile: 'kind of pattern or image fit' , Crop: 'crop the image' },
  'src/ui/panels/FontPicker.tsx': { variable: 'kind of font' },
  'src/ui/panels/TokenSections.tsx': { '{0} styles': 'heading: the styles of one kind, such as Text' },
  'src/ui/editor/AnimationExportDialog.tsx': { Normal: 'quality' },
  'src/ui/reader/describe.ts': { component: 'kind of layer, read out', image: 'kind of layer, read out' },
  'src/ui/panels/blendNames.ts': { Screen: 'blend mode', Overlay: 'blend mode', Color: 'blend mode' },
  'src/ui/panels/ShapeExtrasSections.tsx': { Type: 'kind of mask' },
  'src/ui/editor/LibraryWorkflows.tsx': { New: 'state: added', Before: 'the version before', After: 'the version after' },
  'src/ui/editor/PublishControls.tsx': { New: 'state: added' },
  'src/ui/collab/AccessTokens.tsx': { Read: 'scope: may read' },
  'src/ui/community/CommunityScreen.tsx': { Duplicates: 'how many copies were made' },
  'src/engine/text/googleFonts.ts': { Display: 'kind of typeface' },
  'src/state/commands.ts': { Star: 'shape', Pen: 'drawing tool', Pencil: 'drawing tool', Slice: 'export area tool', Hand: 'tool that moves the view', Text: 'tool' },
};

/** Units, names and examples of code that are the same in every language. */
const CODE_WORDS = /^(px|rem|em|pt|dp|sp|ms|fps|iOS|sRGB|Aa|ab|Alt|Meta|Control|Evora|Android|Framer|Photoshop|X-Evora-Token|center, center|transparent, transparent|https?:\/\/\S*(\s+https?:\/\/\S*)*|https:\/\/, mailto:, #layer)$/;

/** A CSS rule, a selector, a media query or a `url()`, whose words are code. */
const CODE_TEXT = /^(url\(|\[data-|input:not\(|button, |\((prefers|forced)-)/;

/** Whether a text has words in it at all: at least two letters in a row, once its placeholders are out. */
export function hasWords(text: string): boolean {
  const bare = text.replace(/\{\d+\}/g, ' ').trim();
  if (CODE_TEXT.test(bare)) return false;
  return /\p{L}{2}/u.test(bare) && /\p{Ll}/u.test(bare) && !CODE_WORDS.test(bare);
}

/** Whether a text outside a place that always shows words reads like some: it begins as a label or sentence does, and is no code. */
export function readsAsWords(text: string): boolean {
  if (!hasWords(text)) return false;
  const bare = text.replace(/\{\d+\}/g, 'X').trim();
  if (/^(https?:|data:|#|\.|\/|<|--)/.test(bare)) return false;
  if (/(px\b|var\(|rgba?\(|hsl\(|\bflex\b|\bbg-|\btext-)/.test(bare)) return false;
  // One word: capitalised like "Centred", so not CENTER, KeyA, dataType or a unit.
  if (!/\s/.test(bare)) return /^[A-Z][a-z]+(-[a-z]+)*[….:]?$/.test(bare);
  // Several: at least one is an ordinary lower-case word, or each begins with a capital.
  return /(^|[\s“(])[a-z’']{2,}([\s.,;:…”")?!]|$)/.test(bare) || /^([A-Z][a-z]+\s?)+…?$/.test(bare);
}

/** Whether text noted by an import or export is a remark for people: a sentence or a phrase that begins as one, on one line. */
export function readsAsRemark(text: string): boolean {
  return readsAsWords(text) && /^(\p{Lu}|“|\{0\} \p{L})/u.test(text) && /\s/.test(text.trim()) && !/[\n<>=]|;(?! )/.test(text);
}
