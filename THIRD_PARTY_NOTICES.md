# Third-party notices

Evora ships with the following third-party material. Libraries used only to build or test the application are listed in `package.json` and carry their own licences in `node_modules`.

## Inter (font)

- What: the Inter typeface, all nine weights, upright and italic. It is the font new text is set in and the font of the application's own interface, so that both look the same on every machine.
- Where it comes from: the npm package `@fontsource/inter` (version 5.3.0 at the time of writing), which repackages the font files of the Inter project (https://github.com/rsms/inter).
- Copyright: 2016 The Inter Project Authors.
- Licence: SIL Open Font License, Version 1.1. The full text is in [`public/licenses/Inter-OFL-1.1.txt`](public/licenses/Inter-OFL-1.1.txt) and is served with the application at `/licenses/Inter-OFL-1.1.txt`.
- How it is used: the font files are bundled unmodified by the build (`src/fonts.ts` imports the package's style sheets). They are not sold on their own.

## PDF.js (pdfjs-dist)

- What: Mozilla's PDF.js, which reads PDF files for **Import file…** and for PDFs dropped on the canvas. Evora uses its parser only (each page's drawing operations, fonts and pictures); it does not use its viewer.
- Where it comes from: the npm package `pdfjs-dist` (version 6.5.438 at the time of writing), its "legacy" build (`legacy/build/pdf.mjs` and its worker `pdf.worker.min.mjs`), bundled unmodified by the build as files loaded only when a PDF is imported.
- Copyright: Mozilla Foundation and the PDF.js contributors.
- Licence: Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0); the licence text is in `node_modules/pdfjs-dist/LICENSE`.

## ag-psd

- What: ag-psd, which reads and writes Photoshop documents for the Photoshop import and export (`src/persistence/formats/psd.ts`).
- Where it comes from: the npm package `ag-psd` (version 34.2.8 at the time of writing), with its dependencies `pako` (MIT and Zlib) and `base64-js` (MIT), bundled unmodified as a part loaded only when a Photoshop file is read or written.
- Copyright: 2016 Agamnentzar.
- Licence: MIT; the licence text is in `node_modules/ag-psd/LICENSE`.

## Lucide and Feather (icons in the Community library)

- What: 265 icons of the Lucide icon set, in the Community page's icon library (`public/community/files/evora-icons.evora`, with its cover) and in the Icon inserter plugin (`public/community/plugins/icon-inserter.evora-plugin`). Some of Lucide's icons come from the Feather project.
- Where it comes from: the npm package `lucide-static` 1.95.0 (https://github.com/lucide-icons/lucide). `community/build-icons.mjs` takes the drawings from it into `community/icons/icons.json` and turns them into Evora components; the outlines are not changed. The package is not a dependency of the application.
- Copyright: 2026 Lucide Icons and Contributors; for the icons from Feather, 2013-present Cole Bemis.
- Licences: Lucide, ISC License; the icons from Feather, MIT License. Both texts, with the list of the icons that come from Feather, are in [`public/licenses/Lucide-ISC-and-Feather-MIT.txt`](public/licenses/Lucide-ISC-and-Feather-MIT.txt) and are served with the application at `/licenses/Lucide-ISC-and-Feather-MIT.txt`.

## resvg and Inter on the collaboration server

- What: `@resvg/resvg-wasm` (resvg compiled to WebAssembly) draws PNG pictures for the server's developer API, with Inter's TrueType files from `@expo-google-fonts/inter`. They are copied unmodified into the server's Docker image and bundle.
- Copyright: the resvg authors (Yevhenii Reizner and contributors); 2016 The Inter Project Authors.
- Licences: resvg, Mozilla Public License 2.0 (https://www.mozilla.org/MPL/2.0/; the package carries no licence file of its own); Inter, SIL Open Font License 1.1 (see above). `fractional-indexing`, which the server also copies in, is CC0-1.0.

## Google Fonts list

- What: the names, categories, styles and variable axes of the Google Fonts families (`src/engine/text/googleFontsList.json`), so the font picker can search them offline. No font files ship with Evora: they are downloaded from Google Fonts only when chosen (each family has its own licence, mostly SIL OFL 1.1, Apache 2.0 or Ubuntu Font Licence, shown on fonts.google.com).
- Where it comes from: written by `scripts/google-fonts-list.mjs` from the data of the npm package `google-font-metadata` 6.0.8 (MIT, by the Fontsource authors), which records the Google Fonts Developer API's answers.

## GSAP (website only)

- What: the GSAP animation library and its ScrollTrigger plugin, version 3.15.1. They animate the project website's opening sequence and scroll effects. The Evora application does not use or ship them.
- Where it comes from: the npm package `gsap`; the files `dist/gsap.min.js` and `dist/ScrollTrigger.min.js` are copied unmodified into `website/assets/vendor/`, so the website still makes no outside requests.
- Copyright: 2008-2026 GreenSock.
- Licence: GreenSock's standard "no charge" license, https://gsap.com/standard-license. It is not an open-source licence, which is why the library is used only on the website.
