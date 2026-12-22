# Writing plugins and widgets for Evora

Evora can be extended with **plugins** (commands in the Plugins menu, with or without a window of their own) and **widgets** (interactive objects placed on the canvas, such as a counter or a vote). Both are free to make, install and publish.

This page describes the format, the API and how to develop one. The examples in [`examples/`](examples/) are complete, working plugins to start from:

| Example | Kind | Shows |
|---|---|---|
| [`rename-layers`](examples/rename-layers/) | plugin | a window (`ui.html`) that talks to the plugin; batch changes; events |
| [`tidy-up`](examples/tidy-up/) | plugin | two commands, no window; closing with a message |
| [`lorem-ipsum`](examples/lorem-ipsum/) | plugin | creating text; the plugin's own storage |
| [`vote-counter`](examples/vote-counter/) | widget | two widgets, state and click handlers |
| [`jsx-codegen`](examples/jsx-codegen/) | codegen plugin | React and HTML in Dev Mode's Inspect; a unit and a choice as preferences (§5a) |

Each `examples/<name>.evora-plugin` is the installable file made from the folder of the same name.

The plugins and widgets of the Community page are in [`community/`](community/), made and bundled the same way; `node plugins/build-community.mjs` puts them, and the examples, in `public/community/plugins/`.

Plugins written for **Figma's Plugin API** also run, unchanged: see [§8](#8-plugins-written-for-figma) and the samples in [`figma-examples/`](figma-examples/).

## 1. What a plugin is

A plugin is a folder with:

- `manifest.json` — what it is and what it may do;
- `main.js` — its code (the file named by `"main"`);
- `ui.html` — only if it has a window (the file named by `"ui"`).

For installing, the three are bundled into **one JSON file** with the extension `.evora-plugin`:

```json
{
  "format": "evora-plugin",
  "formatVersion": 1,
  "manifest": { "...": "the manifest" },
  "code": "the text of main.js",
  "ui": "the text of ui.html, or null"
}
```

`node plugins/build-examples.mjs` bundles every folder in `plugins/examples/`; the function `bundleFolder(dir)` in that script, or `makeBundle(manifest, code, ui)` from `src/plugins/manifest.ts`, does the same for a plugin of your own. During development you do not need to bundle at all (see §6).

### The manifest

```json
{
  "id": "com.example.rename-layers",
  "name": "Rename layers",
  "version": "1.0.0",
  "description": "Renames the selected layers in one go.",
  "author": "Your name",
  "kind": "plugin",
  "api": 1,
  "permissions": ["read", "write", "ui"],
  "commands": [{ "id": "rename", "name": "Rename selected layers…" }],
  "main": "main.js",
  "ui": "ui.html"
}
```

| Field | |
|---|---|
| `id` | Unique, lowercase, in reverse-domain style: parts of letters and digits joined by `.` or `-` (`com.example.my-plugin`). In the directory, an ID belongs to whoever published it first. |
| `name` | Up to 60 characters; shown in the Plugins menu. |
| `version` | `major.minor.patch`. A new version in the directory must be higher than the last. |
| `description`, `author` | Shown in the plugin manager and the directory. |
| `kind` | `"plugin"` or `"widget"`. |
| `api` | The plugin API version it was written for: `1`. |
| `permissions` | What it may do; see below. May be empty. |
| `commands` | Plugins: its menu commands, each `{ "id", "name" }`. Without any, it has one command named after it (ID `run`). |
| `widgets` | Widget plugins: its widgets, each `{ "id", "name" }` (at least one). |
| `main` | The code's file name (default `main.js`). |
| `ui` | The window's HTML file name, if it has a window. Needs the `ui` permission. |

### Network access

A plugin is cut off from the network unless its manifest names the addresses it needs, as https origins:

```json
"networkAccess": { "allowedDomains": ["https://api.example.com", "https://*.cdn.example.com"] }
```

They are shown before the plugin is installed, and the code and the window can `fetch` from them and nowhere else (their Content-Security-Policy's `connect-src`). At most 20; no paths, no plain http.

### Permissions

A plugin can do only what its permissions allow. They are shown, in words, before it is installed, and every call is checked against them: a call without its permission is refused with an error that names the permission.

| Permission | Allows |
|---|---|
| `read` | Reading the current file: pages, layers, the selection, components, styles, variables; the `selectionchange`, `documentchange` and `currentpagechange` events; setting the selection and the page shown. |
| `write` | Changing the current file: creating, editing, grouping and deleting layers; creating and changing styles and variables. |
| `export` | `evora.exportAsync`: layers as PNG, JPG, SVG or PDF. |
| `ui` | A window (`evora.showUI`) and messages with it. |
| `storage` | `evora.clientStorage`: data of its own, kept on this device. |

Every plugin may show notifications (`evora.notify`) and close itself.

## 2. Where plugins run

A plugin's code runs in a **sandbox**: an iframe with `sandbox="allow-scripts"` and no `allow-same-origin`, so it has an opaque origin and no access to Evora, its storage, cookies or other files; and a Content-Security-Policy that allows inline scripts and styles and nothing else: **no network** (`fetch`, `XMLHttpRequest`, WebSockets, images from addresses), no `eval`, no other frames, no forms. The only way out is the `evora` API, which sends each call to Evora as a message and gets the answer back as a promise.

A plugin's window is a second sandbox of the same kind, shown in a floating window that can be dragged by its title bar. It reaches the plugin only through messages (§4).

What follows from this:

- Everything in the API is **asynchronous**: `await` it.
- What you get back is **plain data** (JSON objects, and bytes for exports), a snapshot at the time of the call. Change a layer with `evora.setProperties`, not by changing the object you were given.
- Your code runs as the body of an `async` function, so `await` and `return` work at its top level.
- `console.log`, `console.warn` and `console.error` go to the plugin's **console** in the plugin manager, with the errors you do not catch.

## 3. The API

The object is `evora`.

```js
evora.apiVersion   // 1
evora.pluginId     // your manifest's id
evora.command      // the ID of the menu command it was run with
```

### Running and closing

| Call | |
|---|---|
| `evora.closePlugin(message?)` | Ends the plugin. A message is shown as a notification. A plugin keeps running until it closes (or the person stops it), so close it when its work is done. |
| `evora.notify(message, { error?, timeout? })` | A short notification at the foot of the canvas. `timeout` in ms (500–60000, 3000 by default). |

Running a plugin again while it runs restarts it. "Run last plugin" (Ctrl+Alt+P) runs the last plugin and command again.

### Reading (`read`)

| Call | Answer |
|---|---|
| `getDocument()` | `{ id, name, currentPageId, pages: [{ id, name }] }` |
| `getPages()`, `getCurrentPage()` | page nodes |
| `setCurrentPage(pageId)` | shows another page |
| `getSelection()` | the selected layers, as nodes |
| `setSelection(ids)` | selects layers of the page shown; answers with what is selected |
| `getNode(id)` | a node, or `null` |
| `getChildren(id)` | the nodes inside a page, frame or group, bottom to top |
| `findAll({ name?, nameContains?, type?, within? })` | every layer under `within` (the page shown by default) that matches; `type` is one type or a list (`"TEXT"`, `["RECTANGLE", "ELLIPSE"]`), `name` an exact name, `nameContains` part of a name, case aside |
| `findOne(query)` | the first such layer, or `null` |
| `getComponents()` | the file's components |
| `getStyles(type?)` | styles, all or of one type (`PAINT`, `TEXT`, `EFFECT`, `GRID`) |
| `getVariableCollections()`, `getVariables(collectionId?)` | variables and their collections |

A **node** is:

```js
{
  id, type,            // "FRAME", "GROUP", "RECTANGLE", "ELLIPSE", "LINE", "POLYGON", "STAR", "TEXT", "VECTOR", "BOOLEAN_OPERATION" or "PAGE"
  name, parentId, pageId, visible, locked,
  x, y, width, height, rotation, opacity,   // x and y within the parent
  fills, strokes, strokeWeight,             // paints, as in Evora's file format (colours from 0 to 1)
  children,                                 // the IDs of what is inside it, bottom to top
  cornerRadius,                             // frames and rectangles
  characters, fontFamily, fontSize, fontWeight, textAlign,   // text
  direction, language,                      // text: "AUTO", "LTR" or "RTL", and a tag such as "ar" (empty when not said)
  layoutMode, itemSpacing, padding,         // frames: Auto Layout
  component: { kind, componentId, description },             // components and instances
  widget: { pluginId, widgetId },           // widgets
}
```

A solid paint is `{ "type": "SOLID", "color": { "r": 1, "g": 0.5, "b": 0 }, "opacity": 1, "visible": true }`.

### Changing (`write`)

| Call | |
|---|---|
| `createRectangle(props)`, `createEllipse(props)`, `createFrame(props)`, `createText(props)` | a new layer, answered as a node. `props.parentId` puts it in a frame or group (the page shown by default), `props.index` at a place in its stack (on top by default). |
| `createInstance(componentId, props)` | an instance of a component |
| `setProperties(id, props)` | changes a layer; answers with the node as it now is |
| `remove(ids)` | deletes layers and what is in them |
| `group(ids, { name? })` | groups layers of one parent; answers with the group |
| `createStyle({ type: "PAINT" \| "EFFECT", name, paints \| effects, description? })` | a new style |
| `updateStyle(id, { name?, description?, paints?, effects? })` | changes a style of this file |
| `createVariableCollection(name)` | a collection, with one mode |
| `createVariable({ collectionId, type, name, value? })` | `type` is `COLOR`, `FLOAT`, `STRING` or `BOOLEAN`; `value` is given to every mode |
| `setVariableValue(id, modeId, value)` | a value in one mode, of the variable's type, or `{ alias: otherVariableId }` |
| `createNodeFromSvg(svgText, { parentId?, x?, y?, name? })` | SVG text as editable layers in a frame; answers with the frame |
| `booleanOperation(ids, "UNION" \| "SUBTRACT" \| "INTERSECT" \| "EXCLUDE")`, `flatten(ids)` | combines layers, or turns them into one vector |
| `createImage(bytes)` | keeps a PNG, JPEG, WebP or GIF with the file; answers `{ hash, width, height, paint }`, where `paint` is an image fill to give `setProperties` |
| `getImageBytes(hash)` (`read`) | the bytes of an image of the file |
| `setPluginData(id, key, text)`, `getPluginData(id, key)`, `getPluginDataKeys(id)` | text your plugin keeps on a layer, saved with the file; other plugins cannot read it. An empty text removes the key. At most 100,000 characters per layer |
| `setSharedPluginData(id, namespace, key, text)`, `getSharedPluginData(id, namespace, key)` | the same, in a namespace every plugin can read |
| `updateVariable(id, { name?, description?, scopes?, hiddenFromPublishing? })`, `deleteVariable(id)` | scopes may be Evora's or Figma's (`CORNER_RADIUS`, `ALL_FILLS`, …) |
| `addMode(collectionId, name?)`, `renameMode(collectionId, modeId, name)`, `removeMode(collectionId, modeId)` | modes of a collection of this file |
| `setBoundVariable(nodeId, key, variableId \| null)` | binds a property: `"width"`, `"fills.0"`, `"fills.0.stops.1"`, `"effects.0.color"`, `"cornerRadii.2"`, `"strokeSides.top"`, `"fontWeight"`, … |
| `setRangeTextStyleId(nodeId, start, end, styleId \| null)`, `getRangeTextStyleId(nodeId, start, end)` | a text style on part of a text (positions in UTF-16 units, end not included); the getter answers the ID, `null` or `"mixed"` |
| `setRangeBoundVariable(nodeId, start, end, field, variableId \| null)`, `getRangeBoundVariable(nodeId, start, end, field)` | binds part of a text: `field` is `fontFamily`, `fontSize`, `fontWeight`, `italic` (or Figma's `fontStyle`), `lineHeight`, `letterSpacing`, `paragraphSpacing` or `color` (or `fills`) |
| `setVariableMode(nodeId, collectionId, modeId \| null)` | the mode of a collection for a layer or page and what is in it |
| `resolveVariable(variableId, nodeId)` | the variable's value where that layer is, in its mode (read permission) |
| `extendCollection(collectionId, name?)` | an extended collection of a collection (the file's or a library's): the parent's variables and modes, overriding nothing yet |
| `setExtendedValue(extensionId, variableId, modeId, value \| null)` | overrides a variable's value in a mode of an extended collection; `null` goes back to the parent's value |
| `valuesByModeForCollection(variableId, collectionId)` | a variable's value in each mode of a collection, its own or an extended collection's (read permission). `getVariables(extensionId)` lists the variables an extended collection has |
| `getSlots(id)` (read), `createSlot(frameId, { name?, description?, preferred? })`, `resetSlot(instanceId, slot)`, `clearSlot(instanceId, slot)` | slots of an instance (also one nested in another) or a main component; each has `settings` and `limitViolations` (`BELOW_MIN`, `ABOVE_MAX`, `HAS_NON_PREFERRED`) |
| `setSlotSettings(componentId, slot, { minChildren?, maxChildren?, allowPreferredValuesOnly? })` | a slot's limits (`null` takes one away); they guide, as in Figma, and do not block |
| `wrapInNewSlot(ids, { name? })` | puts layers of a main component into a new slot in their place; answers `{ slotId, propertyId }` |
| `applyStyle(nodeIds, "fills" \| "strokes" \| "text" \| "effects" \| "grids", styleId \| null)` | uses a style |
| `setStyleBoundVariable(styleId, path, variableId \| null)` | binds a part of a style (`"paints.0"`, `"text.fontSize"`) to a variable |
| `importTokens([{ modeName, json }], { collectionId? , collectionName? })` | imports W3C design tokens (DTCG); answers what was created, updated and skipped |
| `exportTokens(format)` | `dtcg`, `css`, `scss`, `tailwind`, `swift` or `kotlin`: a list of `{ name, text }` (read permission) |

The properties a plugin can set: `name`, `visible`, `locked`, `x`, `y`, `width`, `height`, `rotation`, `opacity`, `fills`, `strokes`, `effects`, `strokeWeight`, `strokeAlign`, `blendMode`, `cornerRadius`, `clipsContent`, `constraints`, `description`; text: `characters`, `fontFamily`, `fontSize`, `fontWeight`, `italic`, `textAlign`, `verticalAlign`, `textAutoResize`, `letterSpacing`, `lineHeight`, `direction` (`"AUTO"`, `"LTR"`, `"RTL"`), `language` (a tag such as `"ar"` or `"pt-BR"`, empty for none); Auto Layout: `layoutMode`, `itemSpacing`, `paddingLeft`, `paddingRight`, `paddingTop`, `paddingBottom`, `primaryAxisAlignItems`, `counterAxisAlignItems`, `layoutSizingHorizontal`, `layoutSizingVertical`. Any other property is refused, as is a value of the wrong type or a name a property cannot have; numbers out of range are brought into range, as when a file is opened.

**Undo.** Each call that changes the file is **one undo step**, named after your plugin. To make many changes one step, put them in a batch:

```js
await evora.batch(async () => {
  for (const layer of await evora.getSelection()) {
    await evora.setProperties(layer.id, { name: layer.name.toUpperCase() });
  }
});
```

Inside a batch, what you read includes what the batch has changed so far; Evora shows it, as one step, when the batch ends. (Sizes that Auto Layout and text fitting work out are worked out when the batch ends.)

**Shared files.** Changes are made like the person's own: on a shared file they reach everyone at once. On a file the person may only view, every change is refused with the error "This file can only be viewed here, so plugins cannot change it."

### Exporting (`export`)

```js
const bytes = await evora.exportAsync(nodeId, { format: 'PNG', scale: 2 }); // Uint8Array; format PNG, JPG, SVG or PDF; scale 0.01–16
```

### Events

```js
evora.on('selectionchange', ({ selection }) => { … });        // read
evora.on('documentchange', ({ changes }) => { … });           // read; changes: [{ id, type: 'CREATE' | 'DELETE' | 'PROPERTY_CHANGE', properties }]
evora.on('currentpagechange', ({ pageId }) => { … });         // read
evora.on('message', (message) => { … });                      // ui: a message from the plugin's window
evora.on('close', () => { … });                               // the plugin is closing
evora.off(event, handler);  evora.once(event, handler);
```

### Storage (`storage`)

```js
await evora.clientStorage.setAsync('settings', { size: 12 });  // any JSON value, up to 1 MB
await evora.clientStorage.getAsync('settings');                // the value, or null
await evora.clientStorage.deleteAsync('settings');
await evora.clientStorage.keysAsync();
```

The data belongs to the plugin, on this device, in every file. The plugin manager shows it (the plugin's settings) and can reset it; uninstalling removes it.

## 4. A window (`ui`)

```js
evora.showUI({ width: 300, height: 240, title: 'Rename layers' });
evora.ui.postMessage({ type: 'selection', count: 3 });   // to the window
evora.on('message', (message) => { … });                  // from the window
evora.ui.resize(320, 280);
evora.ui.close();                                         // the window goes; the plugin keeps running
```

The window's HTML (`ui.html`) is shown in a floating Evora window with your title and a close button (closing it closes the plugin). It talks to the plugin the same way as in Figma:

```html
<script>
  // To the plugin:
  parent.postMessage({ pluginMessage: { type: 'rename', pattern: 'Card $n' } }, '*');
  // From the plugin:
  window.onmessage = (event) => {
    const message = event.data.pluginMessage;
  };
</script>
```

Evora's colours are there as CSS variables, so a window can look at home in the dark and the light theme: `--evora-bg`, `--evora-panel`, `--evora-field`, `--evora-line`, `--evora-text`, `--evora-dim`, `--evora-accent`, `--evora-danger`. The window has the same policy as the plugin's code: inline scripts and styles, pictures from `data:` addresses, no network. Forms work (their `submit` event reaches your script; call `event.preventDefault()`), but cannot be sent anywhere.

## 5. Widgets

A widget is an object on the canvas that its plugin draws from the widget's **state**, and that changes its state when a part of it is clicked (with the Move tool). Everyone on a shared file sees the same state. Make a plugin with `"kind": "widget"` that lists its widgets, and register each in its code:

```js
evora.widget.register('counter', {
  initialState: { count: 0 },                 // or a function that returns it
  render(state) {
    return {
      type: 'frame', direction: 'horizontal', padding: 8, spacing: 8, align: 'center',
      fill: '#ffffff', cornerRadius: 12,
      children: [
        { type: 'text', text: String(state.count), fontSize: 20, fontWeight: 600 },
        { type: 'frame', width: 32, height: 32, cornerRadius: 16, fill: '#0d99ff',
          align: 'center', justify: 'center', onClick: 'increment',
          children: [{ type: 'text', text: '+', fill: '#ffffff' }] },
      ],
    };
  },
  handlers: {
    increment: (state) => ({ ...state, count: state.count + 1 }),
  },
});
```

`render(state)` returns a tree of **nodes**; the top one must be a frame:

| Property | Nodes | |
|---|---|---|
| `type` | all | `frame`, `rectangle`, `ellipse` or `text` |
| `name` | all | the layer's name |
| `width`, `height` | all | pixels, `"hug"` (fit the contents; frames with a direction and text) or `"fill"` (fill the frame it is in). Frames with a direction hug by default. |
| `fill`, `stroke` | all | `"#rgb"`, `"#rrggbb"` or `"#rrggbbaa"`, or `null` for none |
| `strokeWidth`, `opacity` | all | |
| `cornerRadius` | frame, rectangle | |
| `direction` | frame | `"horizontal"` (the default) or `"vertical"`: Auto Layout; `"none"` places children by their `x` and `y` |
| `padding` | frame | a number, or `{ top, right, bottom, left }`, or `{ vertical, horizontal }` |
| `spacing` | frame | the space between children |
| `align` | frame | across the layout: `"start"`, `"center"`, `"end"` |
| `justify` | frame | along the layout: `"start"`, `"center"`, `"end"`, `"space-between"` |
| `children` | frame | nodes |
| `text`, `fontSize`, `fontWeight`, `textAlign` | text | `textAlign`: `"left"`, `"center"`, `"right"`; a text with a width wraps |
| `onClick` | all | the name of a handler |

Evora turns the tree into **real layers** inside the widget's frame, so a widget is painted, exported and shared like any other layers. It is selected and moved as one object; a click on a part with `onClick` (or inside one) runs that handler with the current state and `{ path }`; what the handler returns (or the promise it returns resolves to) is the new state, which is drawn again. The new state and what is drawn from it are **one undo step**. A widget may draw up to 500 layers, 16 deep; its state is JSON, up to 100 000 characters.

Widgets are placed from **Plugins › Widgets**. A widget whose plugin is not installed is still shown (its layers are in the file) but cannot be clicked.

## 5a. Codegen plugins (Dev Mode)

A **codegen plugin** adds languages to Dev Mode's Inspect, beside the built-in ones, as in Figma. Its manifest has the `codegen` capability, its languages and, if it wants, preferences:

```json
{
  "kind": "plugin",
  "permissions": ["read"],
  "capabilities": ["codegen"],
  "codegenLanguages": [{ "label": "React", "value": "react" }, { "label": "HTML", "value": "html" }],
  "codegenPreferences": [
    { "itemType": "unit", "scaledUnit": "rem", "defaultScaleFactor": 16, "default": false, "includedLanguages": ["html"] },
    { "itemType": "select", "propertyName": "styling", "label": "Styles", "options": [{ "label": "Inline", "value": "inline", "isDefault": true }, { "label": "Classes", "value": "classes" }] },
    { "itemType": "action", "propertyName": "settings", "label": "More settings…" }
  ]
}
```

- `capabilities`: `codegen`, and Figma's `inspect` and `vscode`, which are accepted and do nothing yet. Only a plugin (not a widget) can be a codegen plugin.
- `codegenLanguages`: 1 to 20, each a `label` (shown in Inspect's language menu, under **Plugins**) and a `value` (given to the plugin).
- `codegenPreferences` (at most 30), each for the languages in its `includedLanguages` (all when it is left out): `unit` (pixels or `scaledUnit` with a `defaultScaleFactor`; `default: true` starts on the scaled unit; one per language), `select` (a choice of `options`, the one with `isDefault` first), `action` (a button: the plugin is told, and usually opens its window).
- A codegen plugin with no `commands` is not in the Plugins menu. With commands, it is run from the menu as usual, and `evora.mode` is `"default"` there.

When one of its languages is chosen, Evora starts the plugin in **codegen mode** (`evora.mode === "codegen"`; one sandbox per plugin, kept while the file is open) and calls its `generate` callback for the selected layer, again when the layer changes, a preference changes or the plugin calls `evora.codegen.refresh()`:

```js
evora.codegen.on('generate', async ({ node, language }) => {
  const css = await node.getCSSAsync(); // { width: '320px', display: 'flex', … }
  return [
    { title: 'Component', language: 'TYPESCRIPT', code: `<Card width="${css.width}" />` },
    { title: 'Styles', language: 'CSS', code: '…' },
  ];
});
evora.codegen.on('preferenceschange', ({ propertyName }) => {
  if (propertyName === 'settings') evora.showUI({ width: 300, height: 200, title: 'Settings' });
});
```

- `node` is the layer as `getNode` gives it, plus `css` (its CSS properties), `getCSSAsync()` and `childNodes` (the layers in it, the same way; at most 2,000 layers in all).
- The callback returns a list of sections `{ title, code, language }`; `language` is one of `BASH`, `CPP`, `CSS`, `GO`, `GRAPHQL`, `HTML`, `JAVASCRIPT`, `JSON`, `KOTLIN`, `PLAINTEXT`, `PYTHON`, `RUBY`, `RUST`, `SQL`, `SWIFT`, `TYPESCRIPT` (anything else is shown as plain text). At most 20 sections and 500,000 characters.
- It has **3 seconds**; after that Inspect shows that the plugin did not answer in time.
- `evora.codegen.preferences` is `{ unit: 'PIXEL' | 'SCALED', scaleFactor, customSettings: { [propertyName]: value } }`, set before each call. The choices are kept per plugin on this device.
- In codegen mode a plugin may read the file (with `read`), use its storage and show a window, but **not change the file**: every call that needs `write` fails with a message.
- Where a `figma` object is present (Figma-compatible plugins), `figma.codegen` and `figma.mode` are the same.

## 6. Developing

1. Make a folder with `manifest.json` and `main.js` (and `ui.html`).
2. In Evora: **Plugins › Development…**, then **Load from files…**, and choose the folder's files together.
3. Run it from the Plugins menu (or the **Run** button beside it). Its console is under it in the same tab: `console.log` output and errors.
4. After changing a file, choose **Reload**. In browsers that allow it (Edge, Chrome), Evora reads the files again from the disk; elsewhere it asks for them again.

When it works, bundle it (§1) to share it as a `.evora-plugin` file, which anyone can install from **Plugins › Manage plugins… › Install from file…**, or publish it.

## 7. The directory

With a collaboration server (`npm run server`), Evora has a directory of plugins and widgets: **Plugins › Browse plugins and widgets…** searches it and installs from it (showing the permissions first, as for a file). Anyone signed in can publish: open the plugin in **Manage plugins**, then **Publish to directory**. Only the first publisher of an ID can publish its new versions, each higher than the last. Browsing, searching and installing need no account. The server's routes:

| Route | | Who |
|---|---|---|
| `GET /api/plugins/directory?q=&kind=` | `[{ id, name, description, version, kind, author: { id, name }, installs, updatedAt }]`, most installed first | anyone |
| `GET /api/plugins/directory/:id` | the same, with `permissions`, `commands`, `widgets` and `versions` | anyone |
| `GET /api/plugins/directory/:id/versions/:version` | `{ bundle }` | anyone |
| `POST /api/plugins/directory/:id/install` `{ version? }` | `{ bundle, installs }`; counted once per person (or address) | anyone |
| `POST /api/plugins/directory` `{ bundle, description?, notes? }` | the entry (201 when new) | an account; new versions by the publisher |
| `DELETE /api/plugins/directory/:id` | `{}` | the publisher |

Everything is free and unlimited.

## 8. Plugins written for Figma

Evora runs plugins written for [Figma's Plugin API](https://developers.figma.com/docs/plugins/api/) as they are: their code gets a `figma` global (and `__html__`, `__uiFiles__`) that behaves like Figma's.

### Loading one

Choose its `manifest.json`, `code.js` and `ui.html` (the files the manifest names) together:

- **Plugins › Manage plugins… › Import Figma plugin…** installs it, after the usual dialog;
- **Plugins › Development… › Load from files…** loads it for development, with **Reload**.

In code, `figmaBundle(manifest, code, ui)` from `src/plugins/figma/manifest.ts` makes the bundle (an ordinary `.evora-plugin`, which can be installed, shared and published like any other); it answers `{ bundle, warnings }`.

Figma's manifest is turned into Evora's:

| Figma | Evora |
|---|---|
| `id` | `figma.<id>` |
| `menu` (with submenus and separators) | the plugin's commands; `figma.command` is Figma's command name. Without a menu, one command named after the plugin (`figma.command` is `''`) |
| `parameters`, `parameterOnly` (top level or per command) | asked for before the command runs (see below) |
| `relaunchButtons` | buttons in the Design panel (see below) |
| `networkAccess.allowedDomains` | Evora's allowlist, as https origins (`example.com` → `https://example.com`, paths dropped). `"none"` is none; `"*"`, plain `http` and `devAllowedDomains` are left out, with a warning |
| `ui` (one file, or several by name) | the window (`__html__`); with several, `main` or the first is `__html__` |
| `permissions` (`currentuser`, `activeusers`) | `figma.currentUser` / `figma.activeUsers` work only with them, as in Figma |
| `editorType` | must include `"figma"`: FigJam-, Slides- and Dev Mode-only plugins are refused |
| `containsWidget` | refused: Figma widgets do not run (write an Evora widget, §5) |
| `capabilities` (`codegen`, `inspect`, `textreview`) | ignored, with a warning: the plugin runs as an ordinary one |

Evora's permissions still apply: such a plugin asks for `read`, `write`, `export`, `storage` and (with a window) `ui`, which the install dialog shows. Its code and window run in the same sandboxes as any plugin (§2), with the same policy.

### How it works

Figma's API is synchronous (`figma.createRectangle()` answers with a node, `node.x = 10` takes effect at once), but a sandbox reaches the file only through messages. So the `figma` layer (`src/plugins/figma/shim.js`) keeps a **copy of the document** in the sandbox, sent when the plugin starts. Reads come from the copy; a change is made to the copy at once and sent to Evora, with the others made in the same turn, as a list of operations (`src/plugins/figma/host.ts` checks and carries them out). Evora then sends back what changed (`"figma.sync"`), and changes others make in a shared file reach the copy the same way. IDs of new layers, variables and styles are chosen in the sandbox, so they are the file's own.

What follows from this:

- What Evora **works out** (Auto Layout positions and hugging sizes, a group's box, an instance's layers after a change to its component, a text's size) is in the copy after the plugin's next `await` (of any promise, e.g. `await figma.loadFontAsync(…)`). A new text's size is estimated in the meantime.
- An operation Evora refuses (a layer moved into an instance, say) is reported in the plugin's console, and the copy is read again from the file.
- **Undo:** everything one run changes is one undo step, named after the plugin, as in Figma; `figma.commitUndo()` starts a new step, `figma.triggerUndo()` undoes.
- IDs are Evora's (16 letters and digits), not Figma's `"1:2"`; `figma.root.id` is `"0:0"`.
- `x`, `y`, `rotation`, `relativeTransform` are Figma's (anticlockwise, about the top-left corner, in the space of the nearest frame or page past groups); Evora's file keeps its own.
- `figma.root.setPluginData` is kept on the file's first page. Relaunch data is plugin data under `relaunch:<plugin ID>`.

### What it covers

- **The document:** `figma.root`, `figma.currentPage` (and `setCurrentPageAsync`), `page.selection`, `figma.getNodeById(Async)`, `figma.loadAllPagesAsync`, `figma.createPage`, page `backgrounds`, `guides`, `on('nodechange')`.
- **Nodes:** `FRAME`, `GROUP`, `COMPONENT`, `COMPONENT_SET`, `INSTANCE`, `SECTION`, `RECTANGLE`, `ELLIPSE` (`arcData`), `LINE`, `POLYGON`, `STAR`, `VECTOR` (`vectorNetwork`, `vectorPaths`), `TEXT`, `BOOLEAN_OPERATION`; `figma.mixed` where values differ (corner radii, stroke sides, text ranges).
- **Properties:** name, visible, locked, opacity, blendMode, isMask, maskType, x, y, width, height, rotation, transforms and bounds, `resize` (with constraints), `resizeWithoutConstraints`, `rescale`, constraints, fills and strokes (solid, gradients with `gradientTransform`, images; colours bound to variables), stroke weight, align, cap, join, dash and per-side weights, effects (shadows, blurs, progressive blur), corner radius and smoothing, per-corner radii, clipsContent, layout grids, guides, export settings.
- **Auto Layout:** `layoutMode` (`HORIZONTAL`, `VERTICAL`, `GRID`), sizing modes, alignment, spacing, padding, wrap, `layoutAlign`, `layoutGrow`, `layoutSizingHorizontal/Vertical`, `layoutPositioning`, min and max sizes, strokes in layout, z-order, grid tracks and cells.
- **Text:** `characters`, `fontName`, `fontSize`, alignment, auto-resize and truncation, case, decoration, letter spacing and line height (pixels or percent), paragraph spacing and indent, `textWrapStyle`, `leadingTrim`, hyperlinks, `insertCharacters`, `deleteCharacters`, `getRange*` / `setRange*` (font, size, fills, decoration, spacing, line height, hyperlink, list options, indentation), `getStyledTextSegments`. As in Figma, text cannot be changed until its fonts are loaded (`figma.loadFontAsync`); `figma.listAvailableFontsAsync` lists the fonts Evora has.
- **Structure:** `appendChild`, `insertChild`, `clone`, `remove`, `children`, `findAll`, `findOne`, `findChild(ren)`, `findAllWithCriteria` (types, plugin data, shared plugin data), `figma.group`, `ungroup`, `flatten`, `union`, `subtract`, `intersect`, `exclude`, `createNodeFromSvg`.
- **Components:** `createComponent`, `createComponentFromNode`, `combineAsVariants`, `createInstance`, `mainComponent` / `getMainComponentAsync`, `swapComponent`, `detachInstance`, `resetOverrides`, `componentProperties`, `setProperties` (text, boolean, instance swap and variant values), `componentPropertyDefinitions`, `add/edit/deleteComponentProperty`, `componentPropertyReferences`, `variantProperties`, `getInstancesAsync`, `description`, `documentationLinks`.
- **Variables:** `figma.variables` (local variables and collections, sync and async, create, alias), variable `name`, `description`, `valuesByMode`, `setValueForMode`, `scopes`, `codeSyntax`, `resolveForConsumer`, `remove`; collection `modes`, `addMode`, `renameMode`, `removeMode`; `setBoundVariableForPaint`, node `setBoundVariable`, `boundVariables`, explicit and resolved variable modes.
- **Styles:** local paint, text, effect and grid styles (create, read, change, remove), `fillStyleId`, `strokeStyleId`, `effectStyleId`, `gridStyleId`, `textStyleId` (and their `set…Async`), `getStyleConsumersAsync`.
- **Plugin data:** `get/setPluginData`, `getPluginDataKeys`, shared plugin data, `setRelaunchData` / `getRelaunchData`.
- **The plugin:** `figma.showUI` (with `width`, `height`, `title`, `visible`, `themeColors`: the window gets Figma's `--figma-color-*` variables and `figma-light` / `figma-dark` class), `figma.ui.postMessage`, `onmessage`, `on/once/off('message')`, `resize`, `show`, `hide`, `close`; `figma.clientStorage`; `figma.notify`; `figma.closePlugin`; `figma.on/once/off` for `selectionchange`, `currentpagechange`, `documentchange` (with `documentChanges`, `origin` `LOCAL` or `REMOTE`), `stylechange`, `run` and `close`; `figma.viewport` (`center`, `zoom`, `bounds`, `scrollAndZoomIntoView`); `exportAsync` (PNG, JPG, SVG, `SVG_STRING`, PDF; scale, width or height); `getCSSAsync`; `figma.createImage`, `createImageAsync`, `getImageByHash`; `figma.util` (`rgb`, `rgba`, `solidPaint`), `base64Encode/Decode`, `getSelectionColors`, `currentUser`.

**Parameters and quick actions.** A command whose manifest has `parameters` asks for them before it runs, one at a time: as the person types, the plugin's `figma.parameters.on('input', ({ key, query, parameters, result }) => …)` gives suggestions (`result.setSuggestions`, `setError`); then `figma.on('run', ({ command, parameters }) => …)` gets the values. A command with `"parameterOnly": false` runs from the menu without them. Every other command gets `run` with no parameters after its code starts.

**Relaunch buttons.** `node.setRelaunchData({ edit: 'Edit this chart' })` with a matching entry in `relaunchButtons` shows the button in the Design panel when that layer is selected (with `multipleSelection`, also for several); it runs that command.

### What it does not cover

These throw an error that names them and says they are not supported in Evora: `figma.teamLibrary`, `importComponentByKeyAsync`, `importComponentSetByKeyAsync`, `importStyleByKeyAsync`, `importVariableByKeyAsync` (libraries are added in the Assets panel), `figma.payments`, `figma.codegen`, `figma.textreview`, `figma.timer`, `figma.annotations`, `figma.devResources`, `figma.vscode`, FigJam and Slides objects (`createSticky`, `createConnector`, `createShapeWithText`, `createCodeBlock`, `createSlide`, …), `createSlice`, `createTable`, `createGif`, `createVideoAsync`, `createLinkPreviewAsync`, `createNodeFromJSXAsync`, `createBooleanOperation`, `reactions` and `setReactionsAsync`, `annotations` on nodes, `outlineStroke`, `fillGeometry`, `strokeGeometry`, dev resources, the `drop` and timer events, `exportAsync` with `JSON_REST_V1`, `setRangeTextCase`, `setRangeTextWrapStyle`, `setRangeTextStyleId`, `setRangeFillStyleId` (Evora sets these for a whole text layer), page `clone`, a `VIDEO` paint set by a plugin, and plugin data on styles, variables and collections. Blend modes Evora lacks (`LINEAR_BURN`, `LINEAR_DODGE`) become the nearest it has; `SMALL_CAPS` text case is refused.

