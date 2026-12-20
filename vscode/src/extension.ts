/**
 * Evora for VS Code. The Files view lists the shared files of a self-hosted
 * Evora server (or of the server the desktop app hosts on this computer),
 * read with a personal access token, and the `.evora` files of the
 * workspace; under each, its pages and layers. A layer opens in the Inspect
 * view (its properties, tokens and code, made by Evora's own code), its code
 * can be inserted at the cursor, and it opens in Evora. Hovering a design
 * token's name in code shows its values.
 *
 * The parts that do not need VS Code are in `src/lib` (tested by the root
 * `npm test`).
 */
import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { Document } from '../../src/core';
import { baseUrl, EvoraApiError, EvoraClient, isAccessToken, type ConnectionSettings } from './lib/client';
import { childRows, documentFromApi, documentFromFileText, findLayers } from './lib/document';
import { codeFor, inspectData, isCodeTarget, languageIdOf, targetForLanguageId, type CodeTarget } from './lib/inspect';
import { fileUrl, layerUrl } from './lib/links';
import { hoverMarkdown, TokenIndex, tokenWordAt } from './lib/tokens';
import { inspectHtml, readViewMessage } from './lib/view';

const SECRET_KEY = 'evora.accessToken';
const MAX_LOCAL_FILES = 200;

/** Where a design comes from: a shared file on the server, or a `.evora` file on disk. */
type Source = { kind: 'remote'; key: string; name: string; base: string } | { kind: 'local'; uri: vscode.Uri; name: string };

type Item =
  | { type: 'group'; label: string; group: 'remote' | 'local' }
  | { type: 'message'; label: string; detail?: string; error?: boolean; command?: vscode.Command }
  | { type: 'file'; source: Source; detail?: string }
  | { type: 'node'; source: Source; id: string; name: string; nodeType: string; hasChildren: boolean };

function sourceKey(source: Source): string {
  return source.kind === 'remote' ? `remote:${source.base}:${source.key}` : `local:${source.uri.toString()}`;
}

function sourceLabel(source: Source): string {
  if (source.kind === 'local') return vscode.workspace.asRelativePath(source.uri);
  return `${source.name} (${source.base.replace(/^https?:\/\//, '')})`;
}

function settings(): ConnectionSettings & { codeLanguage: string; localFiles: boolean; hover: boolean } {
  const config = vscode.workspace.getConfiguration('evora');
  return {
    kind: config.get<string>('connection') === 'desktop' ? 'desktop' : 'server',
    serverUrl: config.get<string>('serverUrl') ?? '',
    desktopPort: config.get<number>('desktopPort') ?? 8787,
    codeLanguage: config.get<string>('codeLanguage') ?? 'auto',
    localFiles: config.get<boolean>('localFiles') ?? true,
    hover: config.get<boolean>('hover') ?? true,
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The documents read so far, and the tokens in them. */
class Designs {
  private readonly docs = new Map<string, { doc: Document; label: string }>();
  private readonly loading = new Map<string, Promise<Document>>();
  tokens = new TokenIndex();
  readonly onDidLoad = new vscode.EventEmitter<void>();

  constructor(private readonly client: () => Promise<EvoraClient | null>) {}

  async load(source: Source): Promise<Document> {
    const key = sourceKey(source);
    const known = this.docs.get(key);
    if (known) return known.doc;
    let pending = this.loading.get(key);
    if (!pending) {
      pending = this.read(source).finally(() => this.loading.delete(key));
      this.loading.set(key, pending);
    }
    const doc = await pending;
    this.docs.set(key, { doc, label: source.kind === 'local' ? vscode.workspace.asRelativePath(source.uri) : source.name });
    this.reindex();
    return doc;
  }

  private async read(source: Source): Promise<Document> {
    if (source.kind === 'local') {
      const bytes = await vscode.workspace.fs.readFile(source.uri);
      return documentFromFileText(new TextDecoder().decode(bytes));
    }
    const client = await this.client();
    if (!client) throw new EvoraApiError('Not signed in to Evora.', 401);
    return documentFromApi(source.key, await client.file(source.key));
  }

  forget(filter: (key: string) => boolean = () => true): void {
    for (const key of [...this.docs.keys()]) if (filter(key)) this.docs.delete(key);
    this.reindex();
  }

  get count(): number {
    return this.docs.size;
  }

  private reindex(): void {
    const index = new TokenIndex();
    for (const { doc, label } of this.docs.values()) index.add(doc, label);
    this.tokens = index;
    this.onDidLoad.fire();
  }
}

class FilesView implements vscode.TreeDataProvider<Item> {
  private readonly changed = new vscode.EventEmitter<Item | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(
    private readonly designs: Designs,
    private readonly client: () => Promise<EvoraClient | null>,
  ) {}

  refresh(): void {
    this.changed.fire(undefined);
  }

  getTreeItem(item: Item): vscode.TreeItem {
    switch (item.type) {
      case 'group': {
        const tree = new vscode.TreeItem(item.label, vscode.TreeItemCollapsibleState.Expanded);
        tree.contextValue = `group-${item.group}`;
        tree.iconPath = new vscode.ThemeIcon(item.group === 'remote' ? 'cloud' : 'folder');
        return tree;
      }
      case 'message': {
        const tree = new vscode.TreeItem(item.label, vscode.TreeItemCollapsibleState.None);
        tree.description = item.detail;
        tree.tooltip = item.detail ? `${item.label}\n${item.detail}` : item.label;
        tree.iconPath = new vscode.ThemeIcon(item.error ? 'warning' : 'info');
        tree.command = item.command;
        tree.contextValue = 'message';
        return tree;
      }
      case 'file': {
        const tree = new vscode.TreeItem(item.source.kind === 'local' ? vscode.workspace.asRelativePath(item.source.uri) : item.source.name, vscode.TreeItemCollapsibleState.Collapsed);
        tree.description = item.detail;
        tree.iconPath = new vscode.ThemeIcon('file-media');
        tree.contextValue = `file-${item.source.kind}`;
        tree.id = sourceKey(item.source);
        return tree;
      }
      case 'node': {
        const tree = new vscode.TreeItem(item.name, item.hasChildren ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
        tree.id = `${sourceKey(item.source)}#${item.id}`;
        tree.description = item.nodeType === 'PAGE' ? 'page' : item.nodeType.toLowerCase();
        tree.iconPath = new vscode.ThemeIcon(ICONS[item.nodeType] ?? 'symbol-misc');
        if (item.nodeType !== 'PAGE') {
          tree.contextValue = 'layer';
          tree.command = { command: 'evora.inspect', title: 'Inspect', arguments: [item] };
        } else tree.contextValue = 'page';
        return tree;
      }
    }
  }

  async getChildren(item?: Item): Promise<Item[]> {
    const config = settings();
    if (!item) {
      const groups: Item[] = [{ type: 'group', label: config.kind === 'desktop' ? 'Evora desktop app' : 'Evora server', group: 'remote' }];
      if (config.localFiles) groups.push({ type: 'group', label: 'In this workspace', group: 'local' });
      return groups;
    }
    if (item.type === 'group' && item.group === 'remote') return this.remoteFiles(config);
    if (item.type === 'group' && item.group === 'local') return this.localFiles();
    if (item.type === 'file' || item.type === 'node') {
      try {
        const doc = await this.designs.load(item.source);
        const rows = childRows(doc, item.type === 'file' ? null : item.id);
        return rows.map((row) => ({ type: 'node', source: item.source, id: row.id, name: row.name, nodeType: row.type, hasChildren: row.hasChildren }));
      } catch (error) {
        return [{ type: 'message', label: 'Could not read this file', detail: message(error), error: true }];
      }
    }
    return [];
  }

  private async remoteFiles(config: ConnectionSettings): Promise<Item[]> {
    let base: string;
    try {
      base = baseUrl(config);
    } catch (error) {
      return [{ type: 'message', label: 'Set your Evora server', detail: message(error), command: { command: 'evora.chooseConnection', title: 'Choose connection' } }];
    }
    const client = await this.client();
    if (!client) return [{ type: 'message', label: 'Sign in with an access token…', detail: base, command: { command: 'evora.signIn', title: 'Sign in' } }];
    try {
      const files = await client.files();
      if (files.length === 0) return [{ type: 'message', label: 'No files', detail: 'This account has no shared files on the server.' }];
      return files.map((file) => ({ type: 'file', source: { kind: 'remote', key: file.key, name: file.name, base }, detail: file.workspace.name ?? undefined }));
    } catch (error) {
      if (config.kind === 'desktop' && error instanceof EvoraApiError && error.status === 0) {
        return [{ type: 'message', label: 'The desktop app’s server is not running', detail: 'In Evora: File ▸ Collaboration… ▸ host a team server, then Refresh.', error: true }];
      }
      return [{ type: 'message', label: 'Could not list files', detail: message(error), error: true, command: error instanceof EvoraApiError && error.status === 401 ? { command: 'evora.signIn', title: 'Sign in' } : undefined }];
    }
  }

  private async localFiles(): Promise<Item[]> {
    const uris = await vscode.workspace.findFiles('**/*.evora', '**/node_modules/**', MAX_LOCAL_FILES);
    if (uris.length === 0) return [{ type: 'message', label: 'No .evora files in this workspace' }];
    return uris
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((uri) => ({ type: 'file', source: { kind: 'local', uri, name: uri.path.split('/').pop() ?? 'Design' } }));
  }
}

const ICONS: Record<string, string> = { PAGE: 'files', FRAME: 'symbol-structure', GROUP: 'folder', RECTANGLE: 'primitive-square', ELLIPSE: 'circle-large-outline', TEXT: 'symbol-text', VECTOR: 'pencil', LINE: 'dash', IMAGE: 'file-media', BOOLEAN_OPERATION: 'combine' };

/** The Inspect view: one panel, showing the last layer inspected. */
class InspectPanel {
  private panel: vscode.WebviewPanel | null = null;
  private current: { source: Source; id: string } | null = null;
  private chosenTarget: CodeTarget | null = null;
  private whole = false;
  private lastEditor: vscode.TextEditor | undefined = vscode.window.activeTextEditor;

  constructor(private readonly designs: Designs) {}

  watchEditors(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) this.lastEditor = editor;
      }),
    );
  }

  /** The language of the code: the one chosen in the panel, the setting, or what suits the file being edited. */
  target(): CodeTarget {
    if (this.chosenTarget) return this.chosenTarget;
    const setting = settings().codeLanguage;
    if (isCodeTarget(setting)) return setting;
    return (this.lastEditor && targetForLanguageId(this.lastEditor.document.languageId)) ?? 'CSS';
  }

  async show(source: Source, id: string): Promise<void> {
    this.current = { source, id };
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel('evora.inspect', 'Evora Inspect', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, localResourceRoots: [] });
      this.panel.onDidDispose(() => (this.panel = null));
      this.panel.webview.onDidReceiveMessage((raw) => void this.onMessage(raw));
    }
    await this.render();
    this.panel.reveal(undefined, true);
  }

  async refresh(): Promise<void> {
    if (this.panel && this.current) await this.render();
  }

  private async render(): Promise<void> {
    if (!this.panel || !this.current) return;
    const { source, id } = this.current;
    try {
      const doc = await this.designs.load(source);
      const data = inspectData(doc, id);
      if (!data) throw new Error('This layer is no longer in the file.');
      const target = this.target();
      const whole = this.whole && data.canWhole;
      this.panel.title = `Evora: ${data.name}`;
      this.panel.webview.html = inspectHtml({ data, code: codeFor(doc, id, target, whole), target, whole, fileLabel: sourceLabel(source), canOpen: true, canInsert: true, nonce: randomBytes(16).toString('hex'), cspSource: this.panel.webview.cspSource });
    } catch (error) {
      this.panel.webview.html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><p>${message(error).replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))}</p>`;
    }
  }

  private async onMessage(raw: unknown): Promise<void> {
    const msg = readViewMessage(raw);
    if (!msg || !this.current) return;
    switch (msg.type) {
      case 'target':
        this.chosenTarget = msg.target;
        await this.render();
        return;
      case 'whole':
        this.whole = msg.whole;
        await this.render();
        return;
      case 'insert':
        await insertCode(this.designs, this.current.source, this.current.id, this.target(), this.whole, this.lastEditor);
        return;
      case 'copy':
        await copyCode(this.designs, this.current.source, this.current.id, this.target(), this.whole);
        return;
      case 'copyValue':
        await vscode.env.clipboard.writeText(msg.value);
        vscode.window.setStatusBarMessage(`Copied ${msg.value}`, 2000);
        return;
      case 'open':
        await openInEvora(this.current.source, this.current.id);
        return;
    }
  }
}

async function insertCode(designs: Designs, source: Source, id: string, target: CodeTarget, whole: boolean, editor: vscode.TextEditor | undefined): Promise<void> {
  const doc = await designs.load(source);
  const all = whole && (inspectData(doc, id)?.canWhole ?? false);
  const code = codeFor(doc, id, target, all);
  const into = editor && !editor.document.isClosed ? editor : undefined;
  if (!into) {
    const created = await vscode.workspace.openTextDocument({ language: languageIdOf(target, all), content: code });
    await vscode.window.showTextDocument(created);
    return;
  }
  await vscode.window.showTextDocument(into.document, into.viewColumn);
  await into.edit((edit) => {
    for (const selection of into.selections) edit.replace(selection, code);
  });
}

async function copyCode(designs: Designs, source: Source, id: string, target: CodeTarget, whole: boolean): Promise<void> {
  const doc = await designs.load(source);
  await vscode.env.clipboard.writeText(codeFor(doc, id, target, whole && (inspectData(doc, id)?.canWhole ?? false)));
  vscode.window.setStatusBarMessage('Copied the code', 2000);
}

async function openInEvora(source: Source, id: string | null): Promise<void> {
  if (source.kind === 'remote') {
    await vscode.env.openExternal(vscode.Uri.parse(id ? layerUrl(source.base, source.key, id) : fileUrl(source.base, source.key)));
    return;
  }
  // A file on disk opens in the desktop app (it is registered for .evora files).
  await vscode.env.openExternal(source.uri);
}

export function activate(context: vscode.ExtensionContext): void {
  const clientFor = async (): Promise<EvoraClient | null> => {
    const token = await context.secrets.get(SECRET_KEY);
    if (!token) return null;
    try {
      return new EvoraClient(baseUrl(settings()), token);
    } catch {
      return null;
    }
  };
  const designs = new Designs(clientFor);
  const files = new FilesView(designs, clientFor);
  const inspect = new InspectPanel(designs);
  inspect.watchEditors(context);
  const tree = vscode.window.createTreeView('evora.files', { treeDataProvider: files, showCollapseAll: true });
  context.subscriptions.push(tree, designs.onDidLoad);

  const refreshAll = (): void => {
    designs.forget();
    files.refresh();
    void inspect.refresh();
  };

  const nodeArg = (item: unknown): Extract<Item, { type: 'node' }> | null => (item && typeof item === 'object' && (item as Item).type === 'node' ? (item as Extract<Item, { type: 'node' }>) : null);

  context.subscriptions.push(
    vscode.commands.registerCommand('evora.signIn', async () => {
      let base: string;
      try {
        base = baseUrl(settings());
      } catch {
        await vscode.commands.executeCommand('evora.chooseConnection');
        try {
          base = baseUrl(settings());
        } catch (error) {
          void vscode.window.showErrorMessage(message(error));
          return;
        }
      }
      const token = await vscode.window.showInputBox({
        title: `Sign in to Evora at ${base}`,
        prompt: 'A personal access token, made in Evora: account menu ▸ Access tokens… ("read" is enough).',
        placeHolder: 'evp_…',
        password: true,
        ignoreFocusOut: true,
        validateInput: (text) => (isAccessToken(text) ? null : 'An Evora access token starts with "evp_".'),
      });
      if (!token) return;
      try {
        const me = await new EvoraClient(base, token.trim()).me();
        await context.secrets.store(SECRET_KEY, token.trim());
        void vscode.window.showInformationMessage(`Signed in to Evora as ${me.name}.`);
        refreshAll();
      } catch (error) {
        void vscode.window.showErrorMessage(message(error));
      }
    }),
    vscode.commands.registerCommand('evora.signOut', async () => {
      await context.secrets.delete(SECRET_KEY);
      designs.forget((key) => key.startsWith('remote:'));
      files.refresh();
    }),
    vscode.commands.registerCommand('evora.chooseConnection', async () => {
      const config = vscode.workspace.getConfiguration('evora');
      const pick = await vscode.window.showQuickPick(
        [
          { label: 'A self-hosted Evora server', detail: 'Your team’s server, at its address', connection: 'server' as const },
          { label: 'The Evora desktop app on this computer', detail: `The server it hosts (File ▸ Collaboration…), on port ${config.get<number>('desktopPort') ?? 8787}`, connection: 'desktop' as const },
        ],
        { title: 'Connect to Evora' },
      );
      if (!pick) return;
      if (pick.connection === 'server') {
        const url = await vscode.window.showInputBox({ title: 'The address of your Evora server', value: config.get<string>('serverUrl') ?? '', placeHolder: 'https://evora.example.com', ignoreFocusOut: true, validateInput: (text) => {
          try {
            baseUrl({ kind: 'server', serverUrl: text, desktopPort: 0 });
            return null;
          } catch (error) {
            return message(error);
          }
        } });
        if (url === undefined) return;
        await config.update('serverUrl', baseUrl({ kind: 'server', serverUrl: url, desktopPort: 0 }), vscode.ConfigurationTarget.Global);
      } else {
        const health = await new EvoraClient(baseUrl({ kind: 'desktop', serverUrl: '', desktopPort: config.get<number>('desktopPort') ?? 8787 }), null).health();
        if (!health) void vscode.window.showWarningMessage('The Evora desktop app’s server does not answer. In Evora: File ▸ Collaboration… ▸ host a team server.');
      }
      await config.update('connection', pick.connection, vscode.ConfigurationTarget.Global);
      refreshAll();
    }),
    vscode.commands.registerCommand('evora.refresh', refreshAll),
    vscode.commands.registerCommand('evora.inspect', async (item: unknown) => {
      const node = nodeArg(item);
      if (node) await inspect.show(node.source, node.id);
    }),
    vscode.commands.registerCommand('evora.insertCode', async (item: unknown) => {
      const node = nodeArg(item);
      if (node) await insertCode(designs, node.source, node.id, inspect.target(), false, vscode.window.activeTextEditor);
    }),
    vscode.commands.registerCommand('evora.copyCode', async (item: unknown) => {
      const node = nodeArg(item);
      if (node) await copyCode(designs, node.source, node.id, inspect.target(), false);
    }),
    vscode.commands.registerCommand('evora.openInEvora', async (item: unknown) => {
      const value = item as Item | undefined;
      if (value?.type === 'node') await openInEvora(value.source, value.id);
      else if (value?.type === 'file') await openInEvora(value.source, null);
    }),
    vscode.commands.registerCommand('evora.findLayer', async () => {
      const roots = await files.getChildren();
      const sources: Source[] = [];
      for (const group of roots) for (const child of await files.getChildren(group)) if (child.type === 'file') sources.push(child.source);
      if (sources.length === 0) {
        void vscode.window.showInformationMessage('No Evora files to search: sign in, or add a .evora file to the workspace.');
        return;
      }
      const file = sources.length === 1 ? sources[0] : (await vscode.window.showQuickPick(sources.map((source) => ({ label: source.name, description: sourceLabel(source), source })), { title: 'Find a layer in…' }))?.source;
      if (!file) return;
      try {
        const doc = await designs.load(file);
        const pick = await vscode.window.showQuickPick(
          findLayers(doc, '', 5000).map((layer) => ({ label: layer.name, description: layer.type.toLowerCase(), detail: layer.path, id: layer.id })),
          { title: `Layers in ${file.name}`, matchOnDetail: true },
        );
        if (pick) await inspect.show(file, pick.id);
      } catch (error) {
        void vscode.window.showErrorMessage(message(error));
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('evora.connection') || event.affectsConfiguration('evora.serverUrl') || event.affectsConfiguration('evora.desktopPort') || event.affectsConfiguration('evora.localFiles')) refreshAll();
      else if (event.affectsConfiguration('evora.codeLanguage')) void inspect.refresh();
    }),
  );

  // A .evora file changed on disk: read it again.
  const watcher = vscode.workspace.createFileSystemWatcher('**/*.evora');
  const changed = (uri: vscode.Uri): void => {
    designs.forget((key) => key === `local:${uri.toString()}`);
    files.refresh();
    void inspect.refresh();
  };
  watcher.onDidChange(changed);
  watcher.onDidCreate(changed);
  watcher.onDidDelete(changed);
  context.subscriptions.push(watcher);

  // Design tokens on hover: from the files opened in the Files view, or else the workspace's .evora files.
  let primed = false;
  const prime = async (): Promise<void> => {
    if (primed || designs.count > 0 || !settings().localFiles) return;
    primed = true;
    for (const uri of await vscode.workspace.findFiles('**/*.evora', '**/node_modules/**', 20)) {
      await designs.load({ kind: 'local', uri, name: uri.path.split('/').pop() ?? 'Design' }).catch(() => undefined);
    }
  };
  context.subscriptions.push(
    vscode.languages.registerHoverProvider([{ scheme: 'file' }, { scheme: 'untitled' }], {
      async provideHover(document, position) {
        if (!settings().hover) return null;
        await prime();
        const found = tokenWordAt(document.lineAt(position.line).text, position.character);
        if (!found) return null;
        const tokens = designs.tokens.find(found.word);
        if (tokens.length === 0) return null;
        return new vscode.Hover(new vscode.MarkdownString(hoverMarkdown(tokens)), new vscode.Range(position.line, found.start, position.line, found.end));
      },
    }),
  );
}

export function deactivate(): void {
  // Nothing to stop: every request ends on its own.
}
