/**
 * The interface's texts and their translations (see i18n/README.md).
 *
 *   npm run i18n                      how much of each language is translated, and what is wrong
 *   npm run i18n -- --missing de      the texts German lacks, with where they are, as JSON
 *   npm run i18n -- --merge de FILE   puts the translations of a JSON file (English to German) in, and takes out texts that are gone
 *   npm run i18n -- --check           type-checks the source with its texts looked up (part of npm run typecheck)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { checkTypes } from './check.ts';
import { catalogue, localeFile, localeTags, problemWith, readLocale, type Locale } from './catalogue.ts';

const [command, tag, file] = process.argv.slice(2);
const texts = command === '--check' ? new Map<string, string[]>() : catalogue();

if (command === '--check') process.exitCode = checkTypes() ? 0 : 1;
else if (command === '--missing' && tag) {
  const have = readLocale(tag);
  console.log(JSON.stringify([...texts].filter(([text]) => !Object.hasOwn(have, text)).map(([text, places]) => ({ text, places })), null, 1));
} else if (command === '--merge' && tag && file) {
  const all: Locale = { ...readLocale(tag), ...(JSON.parse(readFileSync(file, 'utf8')) as Locale) };
  const kept: Locale = {};
  let refused = 0;
  for (const text of [...texts.keys()].sort()) {
    const translation = all[text];
    if (translation === undefined) continue;
    const problem = problemWith(text, translation);
    if (problem) {
      refused += 1;
      console.error(`${JSON.stringify(text)}: ${problem}`);
    } else kept[text] = translation;
  }
  writeFileSync(localeFile(tag), `${JSON.stringify(kept, null, 1)}\n`);
  console.log(`${tag}: ${Object.keys(kept).length} of ${texts.size} texts translated${refused ? `, ${refused} refused` : ''}`);
} else {
  for (const each of localeTags()) {
    const have = readLocale(each);
    const done = [...texts.keys()].filter((text) => Object.hasOwn(have, text)).length;
    const gone = Object.keys(have).filter((text) => !texts.has(text)).length;
    console.log(`${each}: ${done} of ${texts.size} texts translated${gone ? `, ${gone} of texts that are gone` : ''}`);
    for (const [text, translation] of Object.entries(have)) {
      const problem = problemWith(text, translation);
      if (problem) console.log(`  ${JSON.stringify(text)}: ${problem}`);
    }
  }
}
