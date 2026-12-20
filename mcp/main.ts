// evora-mcp: lets AI agents (Claude Code, Cursor, Claude Desktop and any
// other MCP client) design in Evora: live in the open Evora app (through
// its local bridge, electron/mcpBridge.ts), or in .evora files in one folder:
//
//   node evora-mcp.mjs --root ~/Designs
//
// See docs/mcp.md.

import path from 'node:path';
import { version } from '../package.json';
import { serve } from './protocol.ts';
import { createTools, Workspace } from './tools.ts';

function option(name: string): string | undefined {
  const args = process.argv.slice(2);
  const index = args.indexOf(name);
  if (index !== -1) return args[index + 1];
  const inline = args.find((arg) => arg.startsWith(`${name}=`));
  return inline?.slice(name.length + 1);
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  process.stdout.write(`evora-mcp ${version}: an MCP server that lets AI agents create and edit Evora designs.

Usage: node evora-mcp.mjs [--root <folder>]

  --root <folder>  The folder whose .evora files agents may read and write.
                   Defaults to EVORA_MCP_ROOT, then the current folder.

Add it to Claude Code with:
  claude mcp add evora -- node /path/to/evora-mcp.mjs --root ~/Designs
`);
  process.exit(0);
}

const root = path.resolve(option('--root') ?? process.env.EVORA_MCP_ROOT ?? process.cwd());
const workspace = new Workspace(root);

process.stderr.write(`[evora-mcp] ${version}: designs in ${root}\n`);

await serve(createTools(workspace), {
  name: 'evora',
  version,
  instructions:
    `Evora is a free, open-source design tool. These tools design in Evora: in the design open in the Evora desktop app (live: the person sees each change at once and can undo it), or in .evora files in ${root}. ` +
    'Start with status. Without "path", tools work on the design open in the app; with "path", on a file (open_in_app shows it in Evora). ' +
    'Read get_design_guide before building something big. Build whole screens in one add_layers call: a FRAME per screen (1440 x 1024 desktop, 390 x 844 phone) with nested auto-layout frames ("layout"), real copy, images ("image": "<url>"), icons (VECTOR "path"). ' +
    'Use edit_design for components and variants, variables with modes, styles, prototypes, grouping, booleans and alignment, as one undoable step. Every layer property can be set by its schema name (get_capabilities lists them). ' +
    'Always check your work with render (a PNG you can see) and fix what looks wrong.',
});
