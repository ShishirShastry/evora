# Design with your AI agent (MCP)

Evora comes with an [MCP](https://modelcontextprotocol.io) server, so AI agents such as **Claude Code, Cursor, Claude Desktop, VS Code and Windsurf** can create and edit Evora designs. Ask your agent for a screen, a component or a whole flow, then open the file in Evora to refine it yourself.

Everything stays on your computer: the server works in the design open in the Evora app, or in `.evora` files in one folder you choose. It goes online only to download an image the agent asks for by web address.

## Get it

You need [Node.js](https://nodejs.org/) 20 or later.

- **Download** `evora-mcp.mjs` from the [latest release](https://github.com/ShishirShastry/evora/releases/latest). It is one file with nothing else to install.
- **Or build it** from a clone of this repository: `npm ci`, then `npm run mcp:build`, which writes `dist-mcp/evora-mcp.mjs`.

## Connect your agent

In the examples, replace `/path/to/evora-mcp.mjs` with where you saved the file, and `~/Designs` with the folder for your designs. Use full paths in JSON files.

**Claude Code**

```bash
claude mcp add evora -- node /path/to/evora-mcp.mjs --root ~/Designs
```

**Cursor** (`~/.cursor/mcp.json`) and **Claude Desktop** (Settings → Developer → Edit Config)

```json
{
  "mcpServers": {
    "evora": {
      "command": "node",
      "args": ["/path/to/evora-mcp.mjs", "--root", "/Users/you/Designs"]
    }
  }
}
```

**VS Code** (`.vscode/mcp.json`)

```json
{
  "servers": {
    "evora": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/evora-mcp.mjs", "--root", "/Users/you/Designs"]
    }
  }
}
```

Without `--root`, the server uses the `EVORA_MCP_ROOT` environment variable, then the folder the agent starts it in.

## Try it

- "Create `onboarding.evora` with three phone screens for a meditation app: welcome, pick your goals, and a daily reminder."
- "Read `dashboard.evora` and make the sidebar narrower, with 8 pixels more space between the items."
- "Add a dark version of the Home frame next to the light one."

Then open the file in Evora (**File → Open**). If it is already open, open it again to see the agent's changes.

## Live in the open app

While the Evora desktop app is running, the agent works **in the design you have open**: each change appears on the canvas at once, the new layers are selected, and every call is one step you can undo with Ctrl+Z (⌘Z). Just leave out `path`. The agent can also open a file for you (`open_in_app`, or `create_file` with `"open": true`).

How it connects: the app listens on `127.0.0.1` only, on a port it picks, and writes the port and a random secret to `mcp-bridge.json` in its data folder (`%APPDATA%\Evora` on Windows, `~/Library/Application Support/Evora` on macOS, `~/.config/Evora` on Linux), readable only by you. The MCP server reads that file and sends the secret with every call; nothing on your network, and no web page, can use it. The file is removed when the app quits. If you start the app with `EVORA_USER_DATA`, start the server with the same variable (or `EVORA_BRIDGE_FILE` pointing at the file).

When the app is closed, the agent works on `.evora` files in the workspace folder instead, and you open them in Evora.

## Connect it to Claude Desktop, step by step

1. Install [Node.js](https://nodejs.org/) 20 or later.
2. Download `evora-mcp.mjs` from the [latest release](https://github.com/ShishirShastry/evora/releases/latest) and keep it somewhere, e.g. `C:\Evora\evora-mcp.mjs`.
3. In Claude Desktop open **Settings → Developer → Edit Config** and add, with your own paths (on Windows, double the backslashes):

```json
{
  "mcpServers": {
    "evora": {
      "command": "node",
      "args": ["C:\\Evora\\evora-mcp.mjs", "--root", "C:\\Users\\you\\Designs"]
    }
  }
}
```

4. Restart Claude Desktop, open Evora with a design, and ask: "Design a pricing page with three plans in Evora."

## What the agent can do

| Tool | What it does |
|---|---|
| `status` | Whether Evora is open, which design, what is selected; the workspace folder. |
| `list_files`, `create_file`, `open_in_app` | Files in the workspace; a new design; opening one in the app. |
| `read_file`, `get_nodes`, `find_nodes` | A page's layers as a tree; every property of chosen layers (or the selection); finding layers by name, type, text or component kind. |
| `get_design_system` | The design's components (variants, properties), styles, and variables with their modes. |
| `add_layers` | Whole screens in one call: every layer type (frames, rectangles, ellipses and arcs, polygons, stars, lines, text, vectors from SVG paths, groups, boolean shapes, component instances), nested as deep as needed. Fills (solid, all gradients, images from a web address or file, patterns, shaders), strokes (dashes, caps, sides), every effect (shadows, blurs including progressive, noise, texture, glass), corner radii, blend modes, masks, constraints, auto layout (wrap, gaps, padding, alignment, hug, fill, min and max sizes), and text with styled ranges, lists and OpenType-free typography. Any property can be given by its schema name. |
| `update_layers`, `delete_layers`, `add_page` | Changes, deletions, pages. |
| `edit_design` | Many operations as one undoable step: move, reorder, duplicate, group, booleans, flatten, outline stroke, align, distribute, flip, wrap in auto layout, import SVG; components, component sets and variants, component properties, instances, swaps; variable collections, modes, variables (with aliases), binding and modes on layers; styles; prototype interactions, connections and flows; dev status, notes, links, Code Connect, export settings; pages. |
| `render` | A PNG of a frame or page, for the agent to look at and correct. Drawn by the app itself when it is open (exact), otherwise by the server (GPU effects simplified). |
| `export_svg`, `export_code` | SVG of a layer; CSS, SwiftUI, Jetpack Compose, or React: `.tsx` files with typed props, styled with CSS or Tailwind, written to a folder with their pictures. |
| `get_design_guide` | Spacing and type scales, colour, layout recipes and complete examples, so designs come out polished. |
| `get_capabilities` | Every layer property with its default, every paint and effect, every operation with its arguments. |

## Good to know

- Text is measured with Inter's own metrics (the font is inside `evora-mcp.mjs`), so text and auto layout come out at the sizes Evora draws.
- Every change is checked the way Evora checks a file it opens; a change that would leave the design invalid is refused with what was wrong, and nothing is changed.
- If you edit the design while the agent works, its change is made again on top of yours.
- The server only touches `.evora`, `.svg`, image files and the React code you ask for inside the folder you gave it, and the app's open design.

The server's code is in [`mcp/`](../mcp); the app's side is `electron/mcpBridge.ts` and `src/ui/desktop/mcpHandler.ts`.
