# The interface's languages

Evora's interface comes in English, German, Spanish, French, Italian, Brazilian Portuguese, Japanese, Korean and Simplified Chinese. **View ▸ Language…** changes it, on this device. The words that go into a design (layer names, page names, steps in the history) stay as they are, so a file is the same in every language.

The translations have been written by machine and not yet been checked by people who speak these languages. Corrections are very welcome: see below.

## How it works

The source is written in plain English, with nothing to remember:

```tsx
<p>Copied {count} layer{count === 1 ? '' : 's'}.</p>
```

When the app is built (and in development and in the unit tests), a Vite plugin (`plugin.ts`) finds the words and makes each text a call that looks it up. This one becomes a text with two forms, `Copied {0} layer.` and `Copied {0} layers.`. The rules for what counts as words on the screen are in `rules.ts`, and the rewriting is in `transform.ts`.

The translations are in `src/i18n/locales/<language>.json`, from the English text to its translation. `{0}`, `{1}` … stand for values, and may be put in any order. Only the file of the chosen language is loaded. A text that has no translation is shown in English, so nothing breaks when one is missing.

The desktop app's main process is not built by Vite. It looks up its menus and dialogs in the same files as it shows them (`electron/words.ts`). Messages from the collaboration server are written in English and translated when they are shown (`translateMessage`).

## Correct a translation

Open the file of your language in `src/i18n/locales`, find the text, and change the right-hand side. Keep every `{0}` that the English has. `npm run i18n` tells you if something is wrong.

A note after `##` says which meaning of a word is meant, as in `"Light##font weight"`. It is not shown, and does not belong in the translation.

## After changing the interface

Nothing is required: new texts show in English until someone translates them.

```bash
npm run i18n                      # how much of each language is translated
npm run i18n -- --missing de      # the texts German lacks, with where they are, as JSON
npm run i18n -- --merge de FILE   # puts in the translations of a JSON file, and takes out texts that are gone
```

- **Two meanings.** When one English word needs two translations, add it to `MEANINGS` in `rules.ts`.
- **A text that stays in English** though it has a translation, or is not listed: the rules did not take it for words. Most often it is an argument of a function that shows it (`TEXT_ARGUMENTS`) or the value of a property that usually holds code (`CODE_PROPERTIES`).
- **One word, or one word and a value** (`'frame'`, `Line ${line}`) outside of JSX: the rules take these for code. Put them in `phrase(…)` from `src/i18n/phrase.ts`.
- **Put sentences together whole.** `Hide ${isFill ? 'fill' : 'stroke'}` works, because each choice gives a text of its own. `Hide ${noun}` does not: the word stays English inside the translated sentence.

## Words the code relies on

A translated text is no longer the English words that were written. Code must not compare it, or use it as a key. `npm run typecheck` type-checks the source once more with its texts looked up (`check.ts`), and fails where a text is used as one of a fixed set of values, such as `'File' | 'Edit'`, or compared with one. Keep an identifier for the code and a table of names for the screen, or list the constant in `CODE_CONSTANTS`.

## Add a language

Add it to `src/i18n/languages.ts` and create `src/i18n/locales/<tag>.json` with `{}` in it. `npm run i18n -- --missing <tag>` then lists all the texts. Languages written from right to left need work on the layout first.
