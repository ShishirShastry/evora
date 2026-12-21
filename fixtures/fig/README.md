# .fig files made by Figma (test fixtures)

Used by `src/fig-real.test.ts`. Each file was saved from Figma by the people
named below and is copied here unchanged under its project's licence.

| File | From | Licence |
| --- | --- | --- |
| `components.fig` | [gridaco/grida](https://github.com/gridaco/grida) `fixtures/test-fig/L0/components.fig` (commit `d8dd4912`) | Apache-2.0, see `LICENSE-grida.txt` |
| `slots.fig` | [open-pencil/open-pencil](https://github.com/open-pencil/open-pencil) `tests/fixtures/slots.fig` (commit `8abb6461`) | MIT, see `LICENSE-openpencil.txt` |
| `variable-override-precedence.fig` | open-pencil `tests/fixtures/variable-override-precedence.fig` | MIT, see `LICENSE-openpencil.txt` |
| `circle-text.fig` | open-pencil `tests/fixtures/circle-text.fig` | MIT, see `LICENSE-openpencil.txt` |

## Larger files (not in this repository)

Tests for these run only when `EVORA_FIG_SAMPLES` names a folder holding
them (by these names); otherwise they are skipped.

| File | From | Licence |
| --- | --- | --- |
| `gold-preview.fig` | open-pencil `tests/fixtures/` | MIT repository; where its contents come from is not stated, so not copied |
| `1510053249065427020-workos-radix-icons.fig` | grida `fixtures/test-fig/community/` (Figma Community file 1510053249065427020) | CC BY 4.0 (0.8 MB) |
| `784448220678228461-figma-auto-layout-playground.fig` | grida `fixtures/test-fig/community/` (Figma Community file 784448220678228461) | CC BY 4.0 (23 MB) |
| `1380235722331273046-figma-simple-design-system.fig` | grida `fixtures/test-fig/community/` (Figma Community file 1380235722331273046) | CC BY 4.0 (8 MB) |

The `.fig` files in both repositories are Git LFS objects. Grida also has
Figma's REST API output for the Auto Layout Playground
(`fixtures/test-figma/community/…auto-layout-playground.zip`), which was used
to check what Figma's own fields mean (see HANDOFF, ".fig checked against
files made by Figma").
