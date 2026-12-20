# Evora for VS Code

Your Evora designs beside your code.

- **Files**: the Evora activity bar lists the shared files of your self-hosted Evora server, or of the server the Evora desktop app hosts on this computer, and the `.evora` files in your workspace. Open a file to see its pages and layers.
- **Inspect**: click a layer to see what Evora's Inspect tab shows (size, layout, colours, type, effects, with the design tokens they come from) and the code Evora writes for it: CSS, HTML, Tailwind, React, Vue, SwiftUI, UIKit, Jetpack Compose, Android XML or Flutter. The language follows the file you are editing, or the `evora.codeLanguage` setting.
- **Insert code**: "Insert at cursor" (or the layer's menu) puts the code where your cursor is; "Copy" copies it.
- **Design tokens on hover**: hover a token's name in code (`--brand-primary`, `var(--brand-primary)`, `$brand-primary`, `brand.primary`, `brandPrimary`) to see its value in every mode.
- **Open in Evora**: opens the layer in Evora in your browser (`…/#/doc/<file>/node/<layer>`), or a `.evora` file in the desktop app.

## Connecting

1. In Evora, make a personal access token: account menu ▸ **Access tokens…** ("read" is enough).
2. In VS Code: **Evora: Choose connection** — a self-hosted server (its address, like `https://evora.example.com`) or the desktop app (it must host its server: File ▸ Collaboration… ▸ host a team server; port 8787 unless changed).
3. **Evora: Sign in with an access token** and paste the token. It is kept in VS Code's secret storage.

The extension uses the developer API (`GET /api/v1/files`, `GET /api/v1/files/:key`; see `docs/api.md` in the Evora repository) and reads nothing else. Code and Inspect data are made on your computer by Evora's own code, bundled into the extension.

## Settings

| Setting | |
|---|---|
| `evora.connection` | `server` or `desktop` |
| `evora.serverUrl` | your server's address |
| `evora.desktopPort` | the desktop app's server port (8787) |
| `evora.codeLanguage` | `auto` (follows the file being edited) or one of Evora's languages |
| `evora.localFiles` | list the workspace's `.evora` files (on) |
| `evora.hover` | design tokens on hover (on) |

## Building

```sh
cd vscode
npm install
npm run build       # dist/extension.js (esbuild; Evora's code from ../src is bundled in)
npm run typecheck
npm run package     # evora-vscode-<version>.vsix, to install with "Extensions: Install from VSIX…"
```

The repository's root `npm test` runs the extension's unit tests (`src/lib`), and the root `npm run typecheck` checks `src/lib`; the parts that use VS Code are checked here with `npm run typecheck`. The extension is not published to the Marketplace.
