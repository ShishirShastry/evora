# Evora user guide

Evora is a free, open-source design tool. You can design screens, build components and design systems, make clickable prototypes, hand designs to developers and work on them with other people. Everything is free, with no plans and no seat limits.

Evora is **local-first**: your files live on your own device and keep working offline. A server is only needed when you want to work with other people.

This guide walks through the app as it is today. Where a feature stops short of what you might expect, it says so.

**A note on keys.** This guide writes shortcuts with **Ctrl**. On a Mac, **Cmd** works too. **Alt** is the **Option** key on a Mac. Letter shortcuts follow the physical key positions of a QWERTY keyboard, so on another layout they sit on the same keys, not the same letters.

## Contents

- [Getting started](#getting-started)
- [Files](#files)
- [Drawing and editing](#drawing-and-editing)
- [Whiteboards](#whiteboards)
- [Layout](#layout)
- [Design systems](#design-systems)
- [Prototyping](#prototyping)
- [Slides](#slides)
- [Handoff](#handoff)
- [Pages, sections and thumbnails](#pages-sections-and-thumbnails)
- [Working together](#working-together)
- [Plugins and widgets](#plugins-and-widgets)
- [Finding commands, views and accessibility](#finding-commands-views-and-accessibility)
- [Community](#community)
- [Projects, favourites, recents, search and trash](#projects-favourites-recents-search-and-trash)
- [Desktop app specifics](#desktop-app-specifics)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Troubleshooting](#troubleshooting)

---

## Getting started

### The desktop app

The desktop app is made for Windows, macOS and Linux. It works fully offline, opens and saves files on your disk, and can recover your work after a crash.

No release has been published yet. Until then, the installer has to be built from the source code (`npm run dist:desktop`, see [electron/README.md](../electron/README.md)). So far only the Windows installer has been built and tried.

The Windows build comes in two forms:

- **`Evora-Setup-<version>.exe`**, an installer. It asks whether to install for you only (the default, which needs no administrator rights) or for everyone, and lets you choose the folder.
- **`Evora-<version>-portable.exe`**, which runs without installing.

On macOS there will be a `.dmg` and a `.zip` (Intel and Apple silicon). On Linux there will be an AppImage and a `.deb`.

The installers are not code-signed yet, so your system will warn you the first time. See [Unsigned installer warnings](#unsigned-installer-warnings).

### In your browser

You need [Node.js](https://nodejs.org) 24. In the project folder, run:

```bash
npm install
npm run dev
```

Then open http://localhost:5173. You do not need an account or a server. Your files are kept in the browser on this device.

If your team runs an Evora server, open its address instead (for example `https://evora.example.com`). The [self-hosting guide](self-hosting.md) explains how to run one.

> The editor is made for a desktop-sized window. At phone and tablet widths its side panels and menus do not fit yet.

### Your first file

1. On the file browser, choose **New design file** (or **Create your first file** when you have none).
2. The editor opens. Your file is saved automatically, moments after each change.
3. Press **F** and drag on the canvas to draw a frame. This is your screen.
4. Press **R** and drag inside the frame to draw a rectangle. Press **T** and click to add text.
5. Choose the Evora logo at the top left (the **Main menu**) and pick **File ▸ Back to files** to return to the file browser.

### A tour of the interface

**The file browser** is the first screen. It lists the files on this device as cards (or as a list). From here you can create, open, rename, duplicate, favourite, publish and delete files, keep them in folders, and import files (drop several at once to import them all). The rail on the left leads to your recent and favourite files, the files on this device with their folders and trash, and the Community. When you are signed in to a server, it adds your workspaces and the files shared with you. Without one, **Work with your team** says how to set one up.

**Tabs.** Every file you open gets a tab in a bar above the editor, as in Figma. The home tab (the Evora logo) is always first and brings back the file browser. See [Tabs](#tabs).

**The editor** has four parts:

- **The left sidebar.** At the top is the file header: the **Main menu** (the logo), the file's name (click it to rename the file) and its save status. The clock button beside it opens **Version history**. Below that are **Pages**, the **Components** list and the **Layers** panel.
- **The canvas** in the middle. It is infinite. Pan with the scroll wheel, by holding **Space** and dragging, with the middle mouse button, or with the Hand tool (**H**). Zoom with **Ctrl** and the wheel, or pinch.
- **The tool dock**, floating at the bottom of the canvas. It holds Move, Hand, Frame, the shapes (Rectangle, Ellipse, Line, Polygon, Star), Pen, Pencil, Text and Comment.
- **The right sidebar.** At the top: the people in the file, **Share**, **Present**, Undo and Redo, and the zoom. Below that, a switch with three tabs and a comment button:
  - **Design**: the properties of what is selected, or of the page when nothing is.
  - **Prototype** (**Shift+E**): interactions, flows and prototype settings.
  - **Inspect** (**Shift+D**): developer handoff. Measurements, code and assets.
  - **Comments**: the comment threads of a shared file.

You can drag the inner edge of either side panel to make it wider or narrower (180 to 480 pixels). Double-click the edge to reset it. **Main menu ▸ View ▸ Light theme** switches between the dark and light themes. Both choices are remembered on this device. **View ▸ Language…** changes the language of the interface (see [Finding commands, views and accessibility](#finding-commands-views-and-accessibility)).

**The Main menu** holds File, Edit, View, Object, Arrange, Version history, Plugins and Help. Right-click a layer for its context menu, or the empty canvas for a shorter one. **Help ▸ Keyboard shortcuts** (**Ctrl+/**) lists every shortcut.

---

## Files

### The library on this device

Every file you work on is kept in Evora's library on this device. In a browser, the library is the browser's own storage for that address. In the desktop app it is the app's own storage.

Some things to know:

- Files live in the browser profile that made them, and only at that address. A file made at `localhost:5173` does not appear at another address or in another browser.
- **Clearing your browser's site data deletes your files.** For anything that matters, keep a copy on disk with **File ▸ Save a copy to disk…** (**Ctrl+Shift+S**).
- A file deleted from the file browser goes to the trash, where it can be restored for 30 days. See [Trash](#trash).
- When a file is opened, it is checked and repaired if needed. If something was repaired, a message lists it. A file saved by a newer version of Evora is refused, with a message asking you to update.

### Tabs

Opening a file, a shared file or a new file puts it in a tab of its own; opening a file that already has a tab goes to that tab. The tab bar appears above the editor once a file is open; the home tab, first, goes back to the file browser (and the Community).

- A tab shows the file's name, a **dot** while it has changes not yet saved (and, in the desktop app, while its linked file on disk is behind), and **×** to close it. A **middle click** closes a tab too.
- **Drag** a tab to change the order. When the tabs do not fit, the row scrolls (also with the mouse wheel).
- **+** at the end of the bar, or **Ctrl+T**, makes a new file in a new tab. **Ctrl+W** closes the active tab, and the tab to its right (or else to its left, or else home) takes its place.
- **Ctrl+Tab** and **Ctrl+Shift+Tab** go to the next and previous tab (also **Ctrl+Page Down** and **Ctrl+Page Up**), round the end through home. **Ctrl+1** is home, **Ctrl+2** to **Ctrl+8** the file tabs in order, and **Ctrl+9** the last tab.
- In the file browser, right-click a file and choose **Open in new tab** to add its tab without leaving the browser.
- Each tab keeps its own editor while another is in front: the undo history, the selection, the page and the view are as you left them. Only the tab in front is drawn; the others use no drawing time. Changes are saved as usual when you switch away.
- The open tabs come back after a reload and when the app starts again.

In a browser, the browser keeps some of these keys for its own tabs (usually Ctrl+T, Ctrl+W, Ctrl+Tab and Ctrl+1…9); use the tab bar with the mouse there. The desktop app has all of them, also in its menus.

### Autosave

Changes are saved automatically about 0.4 seconds after you make them. The file header shows the state:

| Status | Meaning |
|---|---|
| **Saved** | Everything is stored on this device. |
| **Unsaved changes** | A save is about to happen. |
| **Saving…** | A save is under way. |
| **Not saved** | The save failed. Hover over the status to see why. |

**File ▸ Save now** (**Ctrl+S**) saves at once. Reloading the page brings back the file, the page you were on and your view.

Shared files are not saved on this device; they are sent to the server. See [Live editing](#live-editing).

### Files on disk (desktop app)

In the desktop app, **Ctrl+S** saves to a file on your disk and **Ctrl+O** opens one. See [Open and save](#open-and-save).

### Importing

**From the file browser:** choose **Import file…**, or drop the file on the file browser. In an open file, **File ▸ Import file…** does the same, and so does dropping a `.sketch`, `.fig` or `.evora` file on the canvas: the file opens as a new file. It takes:

- **Evora files** (`.evora`, and `.opendesign` files from before the rename).
- **Figma files** (`.fig`). The file becomes a new file on this device with its layers, components, instances, styles, variables, Auto Layout, constraints and prototype interactions. If anything in it could not be brought over, a **Figma file opened** dialog lists it before the file opens. Large files can take a few seconds.
- **PDF files** (`.pdf`). The PDF becomes a new file with one white frame per page, side by side, named "*file* — Page *N*". Inside each page, every vector path is an editable vector layer (or a rectangle when it is one), with its fill, stroke, stroke width, caps, joins, dashes and opacity; every line of text is a text layer with its font (family, weight, italic), size, colour and angle; every picture is a rectangle with an image fill; gradients become linear or radial gradient fills; what was clipped to a box is in a frame that clips. Soft masks become mask layers (by luminosity or alpha) grouped with what they fade; blend modes (Multiply, Screen…) become the layers' blend modes; tiling patterns become an image fill of the pattern's cell, tiled; form fields and other annotations with an appearance (a filled-in field, a checkbox, a stamp, a highlight) are drawn as they look, each as a group named after the field ("Field “Name”"). A file protected by a password asks for it (**Password needed**); a wrong one asks again, **Cancel** stops. If anything was left out or simplified, a dialog lists it before the file opens.
- **Sketch files** (`.sketch`, from Sketch 43 or later). Pages, artboards (frames), groups, shapes (rectangles with their corners, ovals, polygons, stars, triangles), paths, combined shapes (boolean groups: union, subtract, intersect, difference), text with its styled parts, fills (colour, gradient, picture), borders, shadows, inner shadows, blurs, bitmaps, masks, constraints, export settings, symbols (components) and their instances with text, symbol, picture and style overrides, shared layer and text styles (styles), colour variables and document colours (variables in the collection "Colour variables", bound where they are used), smart layout (Auto Layout where the layers sit in an even row or column) and prototype links (click → go to an artboard or back, with slides) come through. Symbols from libraries go to a page "Library symbols". A **Sketch file opened** dialog lists what was left out or simplified (slices, noise fills, stack layouts of newer Sketch versions, smart layouts whose layers are uneven or overlap, and so on).
- **Figma files** (`.fig`). The file becomes a new file on this device with its layers, components, instances, styles, variables, Auto Layout, constraints and prototype interactions. If anything in it could not be brought over, a **Figma file opened** dialog lists it before the file opens. Large files can take a few seconds. Components from Figma libraries (and deleted components that instances still use), which Figma keeps hidden in the file, come over too, so their instances show them: they are listed under **Libraries ▸ Used in this file** as "Components kept by Figma" and cannot be edited. Only the components the file's instances use are brought over. Deleted styles and variables that Figma still keeps in a file are left out.
- **PDF files** (`.pdf`). The PDF becomes a new file with one white frame per page, side by side, named "*file* — Page *N*". Inside each page, every vector path is an editable vector layer (or a rectangle when it is one), with its fill, stroke, stroke width, caps, joins, dashes and opacity; every line of text is a text layer with its font (family, weight, italic), size, colour and angle; every picture is a rectangle with an image fill; gradients become linear or radial gradient fills; what was clipped to a box is in a frame that clips. If anything was left out or simplified, a dialog lists it before the file opens.

**Into an open file:** choose **File ▸ Place image or video…** (**Ctrl+Shift+K**), drop files on the canvas, or paste from the clipboard. Evora takes PNG, JPEG, WebP, GIF, SVG and PDF.

- A picture becomes a rectangle with an image fill, at its natural size unless that would not fit in the view. It lands inside the frame under it.
- An SVG file comes in as a frame of editable layers (rectangles, ellipses, vectors, groups, text and gradients). A notice lists anything it left out. If the SVG cannot be read that way, it is placed as a picture.
- A GIF is placed as its first frame; an animated GIF can play on the canvas (see **Videos and GIFs** below) and plays in presented prototypes.
- A GIF is placed as its first frame.
- A PDF file comes in as one frame per page, as above, placed where you dropped it (or in the middle of the view), all selected; one **Undo** takes it out again. A notice lists anything it left out.

Limits: From SVG files, clipping paths (other than a plain rectangle around a group), masks, filters, patterns and embedded pictures are left out. From PDF files: fonts are used by name, so text shows in a stand-in font when the font is not installed, and each line is its own text layer; clipping that is not a box is simplified to the box around it; mesh gradients become a plain colour; a tiling pattern's cell keeps only its shapes (text and pictures in it are left out) and starts at the layer's corner; annotations without an appearance of their own (comments), invisible text (the searchable text over a scanned page) and vertical text are left out. At most 500 pages and 50,000 layers are imported from one file, and pictures of up to 8192 × 8192 pixels.

### Photoshop, After Effects, Framer and Pencil

Evora reads and writes the files of these apps. **Import:** **File ▸ Import from Photoshop, After Effects, Framer, Pencil…**, dropping the file on the canvas (its frames go where you drop it), **Import file…** in the file browser (a new file), or **Open** in the desktop app. When something in the file could not be brought over, a dialog lists it. **Export:** **File ▸ Export to Photoshop, After Effects, Framer, Pencil…**, or the button under **Export** in the right panel. It exports the frame of the selected layer (or the first frame on the page); the Pencil formats write the whole file. The dialog lists what the file could not hold. In the desktop app, export asks where to save.

| App | Import | Export |
|---|---|---|
| **Photoshop** (`.psd`, `.psb`) | Yes: each layer as a layer | Yes: a layered `.psd` |
| **After Effects** | **Lottie / Bodymovin** (`.json`, `.lottie`): layers and keyframes. **Project** (`.aep`): outline only (see below) | **Script** (`.jsx`) that rebuilds the animation in After Effects; **Lottie** (`.json`) and **dotLottie** (`.lottie`) |
| **Framer** | **Web pages**: a Framer site (or any page) saved as `.html`, or `.zip` with its files | Data for the **Evora Import** Framer plugin (`.evora-framer.json`) |
| **Pencil** | **pencil.dev** (`.pen`); **Evolus Pencil** (`.ep`, `.epz`, `.epgz`) | `.pen` and `.ep` |

**Photoshop import.** Each pixel layer becomes a rectangle with the layer's pixels as an image fill. Groups become groups. Text layers become editable text with the font, size, colour, alignment, tracking, leading and styled runs. Shape layers become vectors, or rectangles and ellipses when Photoshop kept their shape, with fill (colour or gradient) and stroke. Layer masks become luminance masks and vector masks become outline masks; clipping masks clip as in Photoshop. Opacity, fill opacity, blend modes and visibility are kept. Layer styles Evora has come with the layer: drop and inner shadow, stroke, colour overlay, and outer and inner glow (as shadows without an offset). Artboards become frames where they are. **Left out, and listed:** adjustment layers, bevel and emboss, satin, gradient and pattern overlays, warped and vertical text (brought in plain), and smart objects (their pixels only). Blend modes Evora lacks are mapped to the nearest one (linear burn → colour burn, for example). Files with 16 or 32 bits per channel are brought in at 8.

**Photoshop export.** One pixel layer per layer, at 1×, 2× or 3×. Text is a pixel layer named after the text and **cannot be edited in Photoshop**. Groups and frames become layer groups; a frame's own fill is a "background" layer, and a frame that clips gets a vector mask of its box. Opacity, blend modes and visibility are Photoshop's own. A flattened picture of the whole frame is included. Layers under an Evora mask are exported together as one pixel layer.

**After Effects.** An `.aep` project is Adobe's closed binary format. Evora reads only its outline: one frame per composition (size, length, background) with the names of its layers and the precomp or footage each one shows. Shapes, keyframes and effects in an `.aep` are **not** read. To bring the animation itself, export it from After Effects as Lottie with the free Bodymovin or LottieFiles extension and import that file. A Lottie file becomes a frame with a motion timeline:

- Shape layers keep their rectangles, ellipses and paths, with fills, gradients and strokes.
- Text, image, solid and null layers come through, and so do precomps (as frames that clip), parenting (nested frames) and track mattes (Evora masks).
- Keyframes of position, scale, rotation and opacity, and of fill colours and rectangle sizes and corners, become motion tracks with their easing.
- Path morphs, trim paths, expressions, effects, 3D and time remapping are listed as left out.

The **After Effects script** (`.jsx`) rebuilds the frame in After Effects: run it with **File ▸ Scripts ▸ Run Script File…**. It makes a composition and precomps; shape layers with their rectangles, ellipses, paths, fills and strokes; text, solid and image layers; parenting; track mattes; drop shadow and blur effects; and every keyframe with its easing. When the frame has pictures, the script comes in a `.zip` with an `images` folder: unzip it and keep the folder next to the script. After Effects cannot set gradient colours from a script, so gradients become their first colour. Text uses the font's name, so the font must be installed. **The Lottie export** plays in lottie-web and the Lottie players for iOS and Android. Text in a Lottie file needs the font installed where it plays. Pictures are stretched to their box, inside and outside strokes become centred, and groups are flattened.

**Framer.** Framer has no file format other apps can open. **Into Evora:** open the published site in a browser, save it with **Save Page As… (Web page, complete)**, put the `.html` file and its folder in a `.zip`, and import that. A single `.html` file works too, but without its pictures. Evora lays the page out in a hidden frame that runs no scripts and loads nothing from the internet, at 1440 pixels wide, and reads it back:

- Boxes with a background, border, shadow or clipping become frames. Flex containers become Auto Layout frames with their direction, gap, padding and alignment.
- Text keeps its font, size, weight, colour, spacing and the styles of its parts. Framer's layer names (`data-framer-name`) name the layers.
- Pictures become image fills and inline SVG becomes vectors. Pictures that are only on the internet become grey boxes, and the dialog says so.

**Into Framer:** export **Framer plugin data**. Then, in Framer, run the **Evora Import** plugin (in Evora's repository, `plugins/framer-evora-import`: run it with `npm install` and `npm run dev`, then open it from Framer's Plugins menu in development mode). Choose the file, and the plugin makes:

- frames with their position, size, fill, corners, border, opacity, rotation and stacks (from Auto Layout);
- text, with a text style named "Evora/…" for each look;
- pictures, uploaded to the project;
- every other shape, as an SVG picture.

Shadows, blurs and blend modes cannot be set by Framer plugins and are left out. Gradients become their first colour. The plugin was checked against the Framer plugin API's type definitions but **has not been run in Framer**. For a single graphic, **Copy as SVG** and paste it into Framer.

**Pencil.**

- **pencil.dev `.pen`:** pages become pages and top-level frames become frames.
  - Frames with a layout become Auto Layout frames, with direction, gap, padding, alignment, and fit and fill sizing.
  - Rectangles, ellipses (arcs too), polygons, paths, text, groups and notes come in, and so do fills (colours, gradients, pictures inside the file), strokes, shadows and blurs.
  - Variables take their default value. Component instances become copies with their overrides.
  - Icons from icon libraries become named placeholders.
  - Exporting writes the same things back.
- **Evolus Pencil:** each page becomes a frame.
  - Rectangles, ovals, lines, text boxes and pictures come in as Evora layers with their colours, borders, fonts and text.
  - Every other stencil (buttons, icons, flowchart shapes…) comes in from the drawing Pencil saved for it, as vectors.
  - Exporting writes an `.ep` file (one XML file, which Pencil 2 and 3 open) with one page per top-level frame. Rectangles and frames become Pencil rectangles, ellipses ovals, text plain text, pictures bitmaps, and other shapes SVG images. Groups are flattened.

### Saving a copy and exporting

**File ▸ Save a copy to disk…** (**Ctrl+Shift+S**) asks which format to use:

- **Evora** (`.evora`): the whole file, with its images bundled in. Import it again with **Import file…**.
- **Figma** (`.fig`): the dialog says what a `.fig` file cannot hold. Figma opens these files (**Import** in its file list); this was tried in December 2026 with test files, not with every feature. It keeps prototypes (interactions, overlays, scrolling and flows), changes made inside instances, component properties, variants, slots, constraints and guides. The file is written with the names and numbers of Figma's own file format. It keeps grid Auto Layout, the prototype device and background, OpenType features, variable font axes, links in text, line height and letter spacing in %, lists in single paragraphs, parts of text with a style of their own, the aspect-ratio lock, sections, layout grids, styles, variables and the layers bound to them. Figma has no spacing "around" and no width profile on strokes, so they are written as the nearest thing Figma has, and Evora's own value is kept in the file: Evora reads it back unchanged. Figma's "space between" is kept as such (Figma has no spacing evenly or around). An iPhone 16, 16 Plus, 16 Pro or 16 Pro Max is written as Figma's own device in the same colour; any other device is written at its screen size, without the device's frame. Image saturation is kept as Figma's saturation.

To export pictures, SVG or PDF, see [Export settings](#export-settings); for videos and GIFs, [Exporting animations](#exporting-animations-mp4-webm-gif).

### Version history

Evora keeps versions of your files so you can look back, compare and restore.

Open the history with the clock button in the file header, or **Main menu ▸ Version history ▸ Show version history**.

**Automatic versions.** For files on this device, Evora saves a version when you open a file that changed since its last version, and every 10 minutes while it changes. For shared files, the server saves a version when changes arrive 10 minutes or 1,000 changes after the last one. While a file is first being shared it saves none until the file has arrived, and many changes in a row make one at most every 10 seconds. Older automatic versions are thinned out: all of the last day are kept, then one a day for 30 days, then one a week.

**Named versions.** Choose **Version history ▸ Save to version history…** (**Shift+Shift+S**) and give the version a title and a description. Named versions are always kept.

In the history panel, open a version's menu to:

- **Name this version…** or **Edit version info…**
- **Compare with current**
- **Restore this version**
- **Delete version**

Click a version to view it, read-only.

**Restoring.** On this device, a restore is one undo step, and Evora first keeps a "Before restoring…" version. On a shared file, the restore happens on the server and everyone in the file sees it.

**Comparing.** **Version history ▸ Compare versions…** compares two versions, or a version with the file as it is now. Choose **Side by side** (the two views pan together) or **Overlay** (with a slider for the newer side). A list shows the layers that were added, removed and changed, and what changed. Click one to go to it.

### Branches

Branches are for shared files (they live on the server). A branch is a copy of the main file where you can try changes without touching the main file.

From **Main menu ▸ Version history**:

- **Create branch…** makes a branch and asks for its name. You need to be signed in and able to edit the file.
- **Show branches…** lists the file's branches.

Inside a branch, the same menu has:

- **Update from main…** brings in the main file's changes since the branch was made or last updated.
- **Merge into main…** shows the branch's changes and every **conflict**: a property of a layer that changed in both the branch and main. For each conflict choose **Keep main** or **Take branch**, then merge. Only editors of the main file can merge.
- **Show branches of main…**

Merging records "Before merging…" and "Merged…" versions on the main file. To undo a merge, restore the "Before merging…" version.

After a merge, the branch is kept, archived and view-only. It shows "This branch has been merged into *main*; it can be viewed but not changed".

In file lists, branches do not appear as files of their own. A file with open branches shows "*N* branches" under it.

#### Branch review

A branch's banner shows where its review stands: **Draft**, **In review**, **Approved** or **Changes requested**.

- **Request review** (on the banner, or **Request review…** in the menu) asks people who can open the branch to review it, with an optional note. They get a notification.
- **Review** opens the review: main and the branch side by side or overlaid, the list of the branch's changes (click one to go to it), and the review beside them: the note, each reviewer's decision and comment, and the history. If you were asked, write a comment and choose **Approve** or **Request changes** (a comment is needed to request changes). The author is notified.
- **Ask again…** after making changes sets every reviewer back to waiting; **Withdraw request** puts the branch back to Draft.
- A branch that is **In review** or has **Changes requested** cannot be merged until it is approved. The owner of the main file can tick **Merge without approval** in **Merge into main…**; that is recorded in the review's history. A branch nobody was asked to review merges as before.
- Offline, a request or a decision is kept on this device and sent when the server can be reached again.

---

## Drawing and editing

### Tools

| Tool | Key | What it does |
|---|---|---|
| Move | V | Select, move and resize. |
| Hand | H | Pan the canvas. |
| Frame | F | Draw a frame: a screen, a card, a container. |
| Section | Shift+S | Draw a section: a named area that keeps screens together. |
| Slice | S | Draw a slice: a region of the canvas to export, whatever layers are in it. |
| Rectangle | R | Draw a rectangle. |
| Ellipse | O | Draw an ellipse. |
| Line | L | Draw a line. |
| Arrow | Shift+L | Draw a line with an arrowhead at its end; hold **Alt** for one at each end. |
| Polygon | (none) | Draw a polygon. |
| Star | (none) | Draw a star. |
| Pen | P | Draw paths point by point. |
| Pencil | Shift+P | Draw freehand. |
| Paint bucket | Shift+B | Fill the area under the pointer. |
| Eraser | E | Rub parts out of shapes and lines. |
| Knife | X | Cut shapes and lines apart. |
| Text | T | Add text. |
| Comment | C | Pin a comment (shared files only). |

Drag to draw, or click for a default size. Hold **Shift** for a square, a circle or a 45° line. Hold **Alt** to draw from the centre. Shapes drawn over a frame go inside it.

### Selecting and moving

- Click to select. **Shift**-click adds to the selection. Drag on empty canvas to select with a box.
- Double-click to go inside a group or frame. **Ctrl**-click picks the deepest layer under the pointer.
- Drag to move. **Shift** keeps to one axis, **Alt** drags a copy, **Escape** cancels.
- Dropping a layer on a frame puts it inside; dragging it out takes it out.
- Use the eight handles to resize (**Shift** keeps proportions, **Alt** resizes from the centre).
- Drag just outside a corner to rotate (**Shift** for 15° steps).
- **Add a copy beside a frame:** with one frame or component selected, point near it: a small **+** beside each side adds a copy there, at the gap its neighbours have (100 pixels when it has none) and past whatever is in the way. For a component set, or a variant in one, it adds a variant. The buttons are left out for a layer that is small on screen and on a side where another layer is right there.
- The arrow keys nudge by a small amount, **Shift** and an arrow by a big one: 1 and 10 pixels unless you change them. **Edit ▸ Nudge amount…** sets both, from 0.01 to 1000, and **Reset** goes back to 1 and 10. The amounts are kept on this device and apply to every file. They also apply to selected points of a vector and to the arrow keys in the number fields of the panels.

Hidden and locked layers cannot be clicked on the canvas.

**Moving round the selection.** **Enter** selects the children of a selected frame or group, **Shift+Enter** its parent, **Tab** and **Shift+Tab** the next and previous layer beside it. **Ctrl+Shift+A** inverts the selection among its siblings. **Ctrl**-drag a box to select nested layers inside frames and groups. Right-click a layer for **Select layer** (every layer under the pointer) and **Select all with same** fill, stroke, effect, font, layer type, instance or style and variable (also in the Edit menu).

**Number fields.** Type sums (`10*3+2`), or start with an operator to change the value: `+10`, `-=5`, `*2`, `/2`. With several layers selected and the field showing Mixed, `+100` (or `Mixed+100`) adds 100 to each layer's own value. Drag a field's label (X, W, R…) sideways to scrub the value: **Shift** for steps of 10, **Alt** for tenths; one drag is one undo step.

**Scale tool (K).** Resizing with the Scale tool keeps proportions and scales everything inside: stroke weights, corner radii, dashes, effects, text sizes, Auto Layout gaps and padding, and the children of frames. **Ctrl** while resizing a frame with the Move tool keeps its children where they are, ignoring their constraints.

### Layers and pages

The **Layers** panel shows the current page as a tree. You can select, rename, show or hide, lock or unlock, expand or collapse layers, and drag them to reorder or nest them. Right-click for the context menu. It stays quick with thousands of layers.

**Search layers.** Click the magnifier in the Layers header, or press `Ctrl+Alt+F` (`Ctrl+F` stays find and replace of text on the canvas). Type part of a name; choose **This page** or **All pages**, turn on **Text content** to also find text layers by what they say, and pick types (Frame, Group, Component, Instance, Text, Image, Vector, Shape, Boolean) to filter. With only a type picked and no text, every layer of that type is listed. Each result shows its page and the layers it sits in. Click a result, or use `↑`/`↓` and `Enter`, to select it and zoom to it; **Select all** (`Ctrl+Enter`) selects every match (on the first match's page). `Esc` closes the search.

**Rename several layers.** Select them and press `Ctrl+R` (with one layer, `Ctrl+R` renames it in place). In **Rename to**, `$&` is the current name, `$n` a number, `$nn` and `$nnn` that number padded with zeros, `$N` how many layers are renamed and `$$` a dollar sign. **Match** and **Replace with** change part of each name first (tick **Regular expression** to use one; its replacement can use `$1`). Set the **Start number** and the **Order**: ascending numbers from the top layer of the Layers panel down, descending from the bottom up. The preview shows every new name; **Rename** is one undo step.

The **Pages** section lists the file's pages. Use **Add page**, or right-click a page to **Rename**, **Duplicate**, **Move up**, **Move down** or **Delete** it.

**Group selection** (**Ctrl+G**) and **Ungroup** (**Ctrl+Shift+G**) are in the Object menu. A group always fits its contents, and resizing a group scales what is in it.

**Frame selection** (**Ctrl+Alt+G**, Object menu or right-click) puts the selected layers in a new frame of exactly their bounds, with no fill and **Clip content** off. The layers stay where they are on the page, and the frame takes the place of the top-most one in the stack. Inside an Auto Layout frame, the new frame takes a place in the layout, which may move it. It is not offered when a section is selected.

### Shapes

Select a shape to see its properties in the **Design** tab:

- **Position and size**: X, Y, width, height, rotation and corner radius. Choose **Separate corner radii** to set each corner.
- **Polygons and stars**: the point count, and for stars the inner radius. Polygons, stars and vectors have a **Corner radius** too.
- **Corner smoothing**: rounded corners can be smoothed into squircles (**iOS** sets Figma's 60%). For rectangles and frames, the corners button beside it smooths each corner separately.
- **Radius handles**: a selected rectangle, polygon or star shows a dot inside its corners; drag it to round the corners (**Alt**: one corner of a rectangle only).
- **Ellipses**: **Arc start**, **Arc sweep** and **Arc ratio** turn a circle into a slice, a ring or a piece of a ring. A selected ellipse also has handles on the canvas for this (when it is at least 48 pixels across on screen).
- **Frames**: **Clip content** hides what spills over the edge. **Resize to preset** sizes a frame to a device, slide, paper or social media preset (keeping it portrait or landscape), and the **Portrait** / **Landscape** buttons turn it.
- **Evenly spaced layers:** with three or more layers selected that stand evenly in a row, a column or a grid (as Tidy up leaves them), point at them: drag a pink bar between two of them to change the gap for all, or drag the dot in the middle of a layer onto another one to swap their places.
- **Resize to fit** (**Ctrl+Alt+Shift+R**, Object menu or right-click) shrinks or grows each selected frame to the bounds of its visible children, which stay where they are whatever their constraints. A frame with Auto Layout is set to **Hug contents** instead, in each direction that allows it, and a section keeps 40 pixels of space round what it holds. It does nothing to instances or empty frames.
- **Constrain proportions**: the lock beside W and H keeps width and height in proportion when either is typed, when a resize handle is dragged (as if Shift were held), and when Auto Layout makes the layer **Fill container** across its width.
- **Frame presets**: with the Frame tool (**F**) chosen, the Design tab lists presets in groups (Phone, Tablet, Desktop, Presentation, Watch, Paper, Social media). Click one to add a frame of that size in the middle of the view, or beside the selected frame.

### The Pen, vectors and points

**Pen (P).** Click to place points joined by straight lines. Drag as you place a point to curve the path. Click the first point to close the path. **Shift** keeps to 45° steps. **Escape** ends the current path; press it again to put the pen down. **Enter** finishes.

**Pencil (Shift+P).** Drag to draw freehand. When you let go, the stroke is smoothed into a few curves. A stroke that ends near where it began becomes a closed shape.

**Flatten to vector** (**Ctrl+E**) turns rectangles, ellipses, lines, polygons and stars into a vector you can reshape.

**Editing points.** Double-click a vector, or select it and press **Enter** (or choose **Object ▸ Edit points**). **Enter** on a rectangle, ellipse, line, polygon or star edits its points too, turning it into a vector; leaving again without a change turns it back. With points selected, **Point corner radius** rounds just those points (a vector's own **Corner radius** rounds all of them). Deleting a point in a curved path refits the joining curve to the shape that was there.

**Path effects** (vectors): **Offset** grows or shrinks the shape and **Simplify** smooths it into fewer curves. Both are live: the points stay as you drew them, and you can change or remove the effect at any time. **Apply to points** bakes them in.

- Click, **Shift**-click or drag a box to select points; **Alt**-drag draws a freehand lasso instead. **Ctrl+A** selects all of them.
- Drag points or segments to move them. The arrow keys nudge the selected points. A dragged point snaps onto other points (of the layers being edited and the vectors beside them), marked with a ring.
- With two or more points selected a box is drawn round them, a little way out from them. Drag a side or corner handle to scale the points (**Shift** keeps the proportions, **Alt** scales from the centre); drag just outside a corner to rotate them about the box's centre (**Shift**: 15° steps). The points' handles turn and scale with them.
- **Multi-edit:** select several vectors (or shapes) and press **Enter** to edit all their points at once. Clicks, **Shift**-clicks, boxes and lassos pick points in any of them; moving, nudging, scaling, rotating, **Delete**, **Smooth** and **Corner** act on the selected points of every layer, as one undo step. The Pen continues the first layer.
- Drag a point's handles to reshape its curves. **Alt** moves one handle alone.
- **Ctrl**-click switches a point between corner and smooth.
- Double-click a segment to add a point.
- **Delete** removes the selected points. **Ctrl+J** joins two selected points.
- The Object menu also has **Cut path at points**, **Split at intersections**, **Smooth points** and **Corner points**.
- **Escape** clears the point selection, then leaves point editing.

**Ends of a line.** The Stroke section of a line or a vector has **Start arrow** and **End arrow**: no arrow, line arrow, triangle, reversed triangle, circle or diamond, or a flat, round or square end for that end alone. On a vector, they go on the loose ends of its open paths. The **Arrow** tool (**Shift+L**) draws a line that has a head already.

**Dashes.** **Line style** is Solid, Dashed, Dotted or Custom. Dashes have a length and a gap, and **Dash ends** says how each dash ends. Custom takes a **Dash pattern** of your own: the lengths of dash, gap, dash, gap and so on, such as `20 5 2 5`.

**Miter angle.** Where a stroke has pointed corners, corners sharper than this angle are cut flat. Make it smaller to keep sharper points.

**Paint bucket (Shift+B).** Click an area to fill it, or drag across several; the area under the pointer is shown first. Lines that cross make areas, so a shape drawn with the Pen can have a different colour in each of its parts. Choose the colour in the Design panel. Hold **Alt** to take a fill away. The colours stay with their areas when you move points, round corners or flip the layer; **Reset area colours** in the Design panel goes back to one fill.

**Eraser (E).** Drag over shapes and lines to rub out what the round tip passes over; the Design panel sets its **Width**. With layers selected, only those change. Text, frames, instances and locked layers are left alone.

**Knife (X).** Drag a line across shapes to cut them apart (**Shift** keeps it to 45° steps): each part becomes a layer. Click a path to cut it open at that point.

**Outline stroke** (**Ctrl+Shift+O**) turns a stroke into a filled shape.

Limits: strokes have one width along their length unless given a width profile. Text is turned into shapes with **Outline text** (see Text).

### Boolean shapes

Select two or more shapes and choose one of these from the Object menu, the context menu, or the buttons in the Design tab:

| Operation | Shortcut | Result |
|---|---|---|
| Union selection | Ctrl+Alt+U | Everything any shape covers. |
| Subtract selection | Shift+S | The bottom shape, with the others cut out. |
| Intersect selection | Ctrl+Alt+I | Only what all the shapes share. |
| Exclude selection | Ctrl+Alt+X | What an odd number of shapes cover. |

The result is a **boolean group**. The shapes stay inside it and stay editable: move, resize or restyle one and the result follows. You can change the operation in the **Boolean group** section. **Ungroup** releases the shapes; **Flatten to vector** makes the result an ordinary vector.

Lines and text can take part too. A line counts with the width of its stroke, so you can cut a gap into a shape with one; **Include strokes** in the **Boolean group** section makes the strokes of all the shapes count, or none. Text counts with its letters, and stays text you can edit. If Evora can't read the text's font, the text is left out and a message says so.


### Text

Press **T**. Click to add text that grows as you type, or drag a box for text that wraps. Double-click text, or select it and press **Enter**, to edit it. **Escape**, **Ctrl+Enter** or clicking away finishes. New text left empty is not kept.

The **Text** section sets the font family, weight, size, line height, letter spacing, paragraph spacing, alignment, text box sizing (auto width, auto height or fixed), letter case, underline or strikethrough, and lists (bulleted or numbered).

**Styling part of a text.** While editing, select some characters. The section becomes **Text (selected part)** and changes only that part: font, weight, size, letter spacing, decoration, italic and its own colour. **Ctrl+B**, **Ctrl+I** and **Ctrl+U** switch bold, italic and underline.

**Fonts.** The Inter typeface ships with Evora, so it looks the same everywhere. The font menu is searchable and shows each family in its own face, with the fonts used in the file first. **Show installed fonts** lists every font on your computer (the browser asks once; Chrome, Edge and the desktop app). **Upload font…** takes a `.ttf`, `.otf`, `.woff` or `.woff2` file and embeds it in the document, so the file looks the same on any machine and in `.evora` copies. **Google Fonts** are listed in their own section of the font menu, searchable even offline (the list of families ships with Evora), with a category filter; each family shows its category, or "variable" when it has variable axes (hover for the axes and their ranges). Choosing one downloads only the files its text needs (Latin first, other scripts when you type them), keeps them for offline use (the desktop app's data folder; the browser's cache), and embeds them in the document like an uploaded font, so the file opens the same offline and on other computers and PDF and SVG exports embed the real font. Variable families come with their whole axes, so weights and Type details axes work. Untick **Google Fonts** at the bottom of the font menu to turn them off on this device: the section disappears and nothing is fetched from Google; fonts already embedded in files keep working. A font the file uses that is not available here is marked with a warning sign; click it for **Replace fonts**, which swaps it throughout the file, styled parts and text styles included.
**Text styles and variables on part of a text.** With characters selected, **Style** (under the font) gives just those characters a text style, and **Bind a property of the selection…** binds their font family, size, weight, italic, line height, letter spacing, paragraph spacing or colour to a variable. Editing the style or the variable, or choosing another mode for the layer or its frame, changes those characters too. Changing one of those properties by hand takes the characters off the style (or that variable); choosing **None** does the same and keeps their look. A text style's letter case applies to whole layers only. Inspect lists each part's style and variables, and Dev Mode CSS writes bound values as `var(--name, value)`.

**Fonts.** The Inter typeface ships with Evora, so it looks the same everywhere. The font menu is searchable and shows each family in its own face, with the fonts used in the file first. **Show installed fonts** lists every font on your computer (the browser asks once; Chrome, Edge and the desktop app). **Upload font…** takes a `.ttf`, `.otf`, `.woff` or `.woff2` file and embeds it in the document, so the file looks the same on any machine and in `.evora` copies. A font the file uses that is not available here is marked with a warning sign; click it for **Replace fonts**, which swaps it throughout the file, styled parts and text styles included.

**OpenType features and variable axes.** At the end of **Type details**, Evora lists only the features the selected font actually has: ligatures (standard, contextual, discretionary), contextual alternates, number styles (lining or old-style, proportional or tabular), fractions, ordinals, slashed zero, superscript and subscript, small caps, stylistic sets and character variants. They apply to the whole layer or, while editing, to the selected characters. A variable font shows a slider for each of its axes (weight, width, slant, optical size and any custom axis); **Reset axes** goes back to the font's defaults. Features a canvas cannot draw by itself are shaped from the font's own file, so they work for Inter, uploaded fonts and installed fonts the browser lets Evora read.

**Outline text.** **Object ▸ Outline text** (also in the layer's right-click menu) turns the selected text layers into vector layers made of their glyphs, with features and axes as drawn. A layer whose font file Evora cannot read (an installed font the browser does not let Evora read, say) or whose font has no glyph for one of its characters stays text, and a notice names those layers and says why. Upload the font to embed it, then try again.

**Links.** Select text and press **Shift+Ctrl+U**, or type in the **Link** field: a web address, `mailto:`, `tel:` or `#layer-id`. Pasting a web address over selected text links it. Links stay clickable in exported SVG and PDF. Typing right after a link does not extend it.

**Lists and paragraphs.** Lists apply per paragraph: **Ctrl+Shift+8** bulleted, **Ctrl+Shift+7** numbered, or type `- ` or `1. ` at the start of a line. **Tab** and **Shift+Tab** (or **Ctrl+]** and **Ctrl+[**) nest an item up to five levels; bullets and numbers change by level (1, a, i). Enter in an empty item ends the list. **Type details** sets line height and letter spacing as a % of the size (per selected part too), a first-line paragraph indent, list spacing, wrap style (auto, balance, or pretty, which avoids a lone last word), vertical trim to cap height, text direction (auto-detects right-to-left scripts), hanging punctuation and the text's language.

**Decorations.** With underline or strikethrough on, choose solid, dotted, dashed, wavy or double, a thickness, an underline offset, a colour of its own, and whether the underline skips descenders (on by default). **Ctrl+Shift+X** switches strikethrough.

**Find and replace.** **Ctrl+F** searches the text of all pages, this page or the selection, with match case, whole words and regular expressions (replacements can use `$1`). Replace all is one undo step and leaves locked layers alone.

**Spell check.** Text you are editing is spell-checked; in the desktop app right-click a marked word for suggestions or to add it to the dictionary.

Line breaking keeps emoji and Indic conjuncts whole and breaks Chinese and Japanese between characters (never before 。、 and similar). While you edit, the canvas keeps drawing the text exactly as it is laid out; the editor on top only shows the caret and selection.

**Right-to-left text.** Arabic, Hebrew and other right-to-left scripts are drawn, wrapped, edited and exported in the order they are read, also when a line mixes them with English or numbers. Each paragraph takes its direction from its first letter; **Text direction** under **Type details** sets it for the whole layer. Text on a path runs right to left too, with Arabic letters joined.

**Language.** **Type details ▸ Language** says what language a layer is in: pick a name or type a code such as `pt-BR`. Fonts with letterforms of their own for a language use them, capitals follow its rules (Turkish İ), the browser can check spelling in it, and it is written to SVG and to HTML code. An instance of a component can have a language and a direction of its own, for a translated text. Both are kept in `.fig` and `.sketch` files you save and open again here; Figma and Sketch do not show the language.

Limits: an Arabic word that is styled in parts (one letter in another colour, say) is drawn unjoined where the style changes. Typing with an input method (for Chinese, Japanese, Korean and similar) is built but untested.

### Width profiles and pen pressure

A vector's stroke can vary in width: in the stroke section, **Width profile** offers Uniform, Taper end, Taper start, Taper both, Bulge, Brush and Leaf, with a preview. Each run of a branching network follows the profile along its own length. Drawing with a pen tablet and the Pencil records the pressure as the stroke's width (shown as **Custom**); a mouse draws an even line. Profiles are kept in SVG and PDF export and in **Outline stroke**. Dashes and inside/outside alignment do not apply to such strokes.

### Draw: brushes, text on a path, shape builder, repeats

- **Brush (B).** Draws like the Pencil, with the brush chosen in the Design panel (shown while the Brush is in hand: brush and weight). Stretch brushes lay a shape along the line; scatter brushes repeat a stamp along it. A pen's pressure makes the line thicker or thinner. The brush is part of the stroke: select any vector and pick a brush (or None) in its **Brush** section, where scatter brushes also have Size, Gap, Angle and Jitter. The points stay editable. Object → Outline stroke, and SVG and PDF export, turn the brush into filled paths.
- **Text on a path.** Select a text layer and a vector, then Object → Draw → Put text on path. The text follows the vector's first path; change the vector and the text follows. The **Text on path** section sets where the text starts (Offset %), which side of the path it sits on, Start/Centre/End, and Baseline shift. Take text off path puts it back in its box.
- **Shape builder (Shift+M; in Inspect, Shift+M is the measure tool).** Select two or more overlapping shapes, then hover: each region is highlighted. Click a region, or drag across several, to merge them into one shape; hold Alt to remove them instead. Each click is one undo step.
- **Lasso.** While editing points, Alt-drag on empty canvas to draw a lasso; the points inside are selected (Shift adds to the selection).
- **Repeat.** Object → Draw → Repeat in a row / Repeat around a centre gives the selected layers live copies; the **Repeat** section sets Count, Angle and the step (row) or centre (radial). Flatten repeat turns the copies into layers.
- **Rotation origin.** With the Move tool, Ctrl+Alt-drag sets the point the selection rotates about; drag the crosshair to move it. Object → Draw → Reset rotation origin goes back to the centre.

### Fills, strokes and effects

**Fill** and **Stroke** can each hold several paints. A paint can be a solid colour, a linear, radial, angular or diamond gradient, an image, a pattern or a shader.

- A **pattern** repeats another layer of the page: choose it in the list, then the arrangement (a grid, or brick rows or columns), the tile size and the gaps. Change the source layer and the pattern follows. The source can be hidden.
- A **shader** is drawn on the GPU: a mesh gradient, a grain gradient, waves, clouds or plasma, with two to four colours, a scale, a seed and a moment in time. **Play in prototypes** makes it move when presented. **Custom GLSL** runs your own fragment shader; if it does not compile, the error is shown under it.

- Click a colour swatch to open the colour picker. It has a saturation square, a hue strip, HEX, RGB and HSL fields, and (in Chrome and Edge) a dropper.
- A gradient has a button that shows its handles on the canvas. Drag them to turn or stretch it. Colour stops are edited in the panel.
- Strokes have a weight, a position (inside, centre or outside), ends, corners and dashes.
- Each paint has a **blend mode** of its own (the two-circle button on the paint's row opens its **Blend** row): it mixes the paint with the paints under it and with the layers beneath, like Figma's paint blend modes. It is kept in `.fig` files and written to SVG (`mix-blend-mode`), PDF (`/BM`) and CSS (`background-blend-mode`); on text it is drawn on the canvas and in pictures but not written to SVG or PDF.

**Effects** (the **+** of the Effects section): drop shadow, inner shadow, layer blur, background blur, noise, texture and glass. They stack, and each can be hidden.

- A layer or background blur can be **Even** or **Progressive**: a progressive blur runs from one radius to another in the direction you give it (0° is left to right, 90° top to bottom).
- **Noise** lays grain over the layer, in one colour, two, or many; set the grain's size and density.
- **Texture** roughens the layer's edges and content, as if seen through textured glass. **Keep inside the layer** stops it spilling out.
- **Glass** turns the layer into a pane of glass: what is behind is frosted, bent near the edges (Depth and Bend), split into colours a little at the rim (Split), and lit from the angle you give. Lower the layer's fill opacity to see through it. A layer can have one pane of glass.

**Selection colours.** With several layers selected, or a frame or group, the Design panel's **Selection colours** lists every colour in them and in everything inside them: solid fills and strokes, each stop of a gradient, shadow and noise colours, and the colours of parts of a text and of underlines. Each colour shows how many times it is used.

- Change a colour's HEX, picker or opacity and every use of it in the selection changes, as one undo step.
- A colour that comes from a style or a variable is listed as that style or variable: choose another in its list to swap it everywhere, or **Detach**. The **⋯** list of a plain colour gives it a colour style (which takes over each layer's whole fill or stroke list) or binds it to a colour variable.
- The pointer button selects the layers that use the colour.
- Long lists show the first eight colours; **Show all** shows the rest.

The **Layer** section has opacity, sixteen blend modes and **Mask the layers above** (also **Object ▸ Use as mask**, **Ctrl+Alt+M**).

### Images

Any shape's fill can be an image, set to **Fill**, **Fit**, **Crop** or **Tile**.

**Crop mode.** Double-click an image (or choose **Crop** beside the image's fit) to crop it on the canvas, as in Figma. An image that fills or fits becomes a crop of what it shows. The whole image is shown faintly round the layer: drag the image to move it, drag the round handles on its edges and corners to make it bigger or smaller (**Shift** keeps its proportions at a corner), and drag the square handles of the crop box to make the layer bigger or smaller while the image stays where it is. Press **Enter** (or **Esc**, or **Done**) to finish; every drag is one undo step. A tiled image shows its first tile with a handle at its corner instead: drag it to change the tile size. An image turned by **Turn** can only be moved in crop mode. Every image also has **Exposure**, **Contrast**, **Saturation**, **Temperature** (warmer or cooler), **Tint** (magenta or green), **Highlights** and **Shadows**, which change how it is drawn, never the stored image. **Turn** rotates the picture inside the layer by any angle (**Rotate 90°** in steps); Fill and Fit keep it covering or inside the layer. **Replace image** swaps the picture and keeps the layer.

**Videos and GIFs.** Place an MP4, WebM or MOV file like an image (drop it, paste it, or **Place image or video…**): it becomes a rectangle with a **video fill**, which fits, fills, crops and tiles like an image. The canvas shows its first frame until it is played; under the fill, **Autoplay**, **Loop**, **Muted** and **Show controls** say how it plays when the prototype is presented. Animated GIFs play in presented prototypes too.

*Playing on the canvas.* Select a layer with a video or an animated GIF and click the **▶** button in its middle to play it on the canvas (click **❚❚** to pause it where it is). **View ▸ Videos ▸ Play videos on canvas** plays every video and GIF on the page; **View ▸ Videos ▸ Preview videos on hover** plays one while the pointer is over it and shows its first frame again when the pointer leaves. A layer played or paused with its button keeps that until **Play videos on canvas** is switched. On the canvas videos are always muted and loop. Each layer plays on its own, even when several layers show the same video, in prototypes too. Only the part of the canvas under a playing layer is drawn again each frame. When memory is very high (the **Reduce memory** label) videos and GIFs pause where they are, and play on when it is back to normal; Outline mode shows no video.

Exports (PNG, JPG, SVG, PDF) hold the first frame of a video or GIF, and the Export section says so.

A GIF with a single frame is a still image: it gets no **▶** button, never plays, and exports and code treat it like any other picture. (Evora counts a GIF's frames when it is placed; a GIF placed with an older version is treated as one that may move.)

Strokes and text can be images too: choose **Image** as the paint's type in **Stroke**, or in **Fill** for a text layer. Figma files bring their image adjustments, crops and turns with them, and a file saved as `.fig` keeps them.

### Alignment and arranging

With layers selected, use the **Arrange** menu or the buttons in the Design tab:

- Align left, horizontal centres, right, top, vertical centres or bottom. A single layer aligns to its parent frame.
- Distribute horizontal or vertical spacing (three or more layers).
- **Tidy up** (**Ctrl+Alt+Shift+T**, two or more layers) arranges layers in the row, column or grid they are already roughly in, with even gaps and lined up by their top and left edges. The gaps are the average of those there now, in whole pixels (10 where the layers overlap too much to tell). The top-left corner of the selection stays where it is. Layers placed by Auto Layout are left alone.
- **Object ▸ Flip horizontal** (**Shift+H**) and **Flip vertical** (**Shift+V**).
- **Object ▸ Bring to front**, **Bring forward**, **Send backward**, **Send to back**.

> **Alt+D** (align right) is also a browser shortcut, and the browser may take it first. The menu item always works.

### Guides, snapping and measuring

**Snapping.** While you move, resize or draw, edges and centres snap to nearby layers, the frame's edges and centre, layout grids and guides. A moving layer also snaps to even spacing with its neighbours, and the equal gaps are shown. Turn snapping off with **View ▸ Snap to objects** (**Ctrl+Shift+'**). Hold **Ctrl** (**Cmd** on a Mac) while dragging to pause it. **View ▸ Snap to pixel grid** (**Ctrl+Alt+'**) controls whole-pixel snapping.

**Pixel grid.** From 400% zoom, thin lines show the pixels. **View ▸ Show pixel grid** (**Shift+'**) turns them on or off, for you and on this device only.

**Measuring.** Select a layer and hold **Alt**. Point at another layer to see the distances between them. Point at nothing to see the distance to the frame's edges.

**Rulers and guides.** **View ▸ Rulers and guides** (**Shift+R**) shows rulers. Drag out of a ruler to make a guide. Drag a guide to move it, or back onto its ruler to remove it. A guide let go over a frame belongs to that frame and moves with it.

**Layout grids.** A frame can have column, row and grid layouts (the **Layout grid** section). They are guides only, never part of the design. **View ▸ Show layout grids** (**Shift+G**) shows or hides them.

**Typed, locked and coloured guides.** With nothing selected, the Page section lists the page's guides: type a position, give a guide its own colour, or lock it so it cannot be dragged (a locked guide is dashed). **Add vertical guide** and **Add horizontal guide** add one at a typed position.

**Masks.** A selected mask has a **Mask** section: **Alpha** (as before), **Vector** (its outline, whatever its paint) or **Luminance** (bright shows, dark hides), and **Invert** to show what the mask does not cover. **View ▸ Mask outlines** draws every mask in green and lets you click a mask on the canvas.

Limits: nothing snaps inside a rotated frame. Mask types and inverted masks are drawn on the canvas and in PNG, JPG and picture PDFs; SVG and vector PDF export draw them as alpha masks.

---

## Whiteboards

A whiteboard is a file for collecting ideas and drawing diagrams. Choose the arrow beside **New design file** (or **New shared file**, in a workspace) and then **Whiteboard**. Everything else works as in a design file: pages, comments, sharing, live editing, version history, branches and export.

| Tool | Key | What it does |
|---|---|---|
| Sticky note | S | Click to put a note down and write on it. A note grows with its text. |
| Shape with text | R, O | Click, or drag to draw it at a size, then write. **R** is a rectangle and **O** an ellipse; rounded rectangles and diamonds are in the bar above the tools. |
| Connector | X | Drag from one layer to another. Either end can also be left on empty canvas. |

Move, Hand, Pencil, Text and Comment are there too, with their usual keys. The colours, shapes and connector paths of the tool in use are in a bar above the tools.

- **Write again** with a double-click, or **Enter** with a note or shape selected. **Escape** ends the writing. A note is named after what is written on it.
- **Connectors follow.** They are drawn again when a layer they join is moved, resized or turned. Dropped near the middle of a side, an end stays on that side; anywhere else on a layer, it takes the side that faces the other end. Any layer can be joined, not only notes and shapes.
- **Dots** appear round a layer that is selected. Drag from one to pull out a connector; click one on a note or shape to make another like it on that side, already joined.
- **Move an end** by selecting the connector and dragging the end to another layer.
- **Change the look** in the **Whiteboard** section of the properties panel: colour, shape, and an elbowed, straight or curved path. Line weight, colour, dashes and arrowheads are under **Stroke**.
- When a layer is deleted, its connectors stay with that end loose. Copies of layers made together with their connectors are joined to each other.

### Timer

**Timer**, at the end of the tools, counts down for everyone in the file. Choose 1, 3, 5, 10 or 15 minutes or type a time (`2.5`, or `1:30` for a minute and a half), then **Start timer**. The time left shows at the top left of the canvas, where it can be paused, given another minute and stopped.

- Everyone sees the same time left, whatever their computer's clock says, and so does someone who joins late. The server keeps the time, so the timer runs on when whoever started it leaves.
- It ends with **Time's up** and a soft sound. The loudspeaker button turns the sound off for you, on this device, not for the others.
- People who can edit the file run the timer. Viewers and guests see it.

### Voting

**Voting** lets people choose between ideas. Give it a title and a number of votes per person (up to 50) and choose **Start voting**. It opens for everyone in the file.

- **Vote** with **Click to vote** and a click on a layer: a whole note counts, not its text. Hold **Alt** and click to take a vote back. Or select a layer and choose **Vote for …** in the panel, where **+** and **−** change the votes you have given. Several votes may go to one layer.
- **Who can vote:** everyone who can comment, so viewers and guests too. People who can edit the file start and end a voting. One runs at a time.
- **While it is open** you see your own votes and how many you have left. Nobody is shown what others vote for. When someone chooses **End voting**, the totals show on the layers and in a list, most votes first. Click a row to go to its layer.
- **Results are kept** with the file, under **Voting**: how many people voted and the totals, but not who voted for what. A file keeps up to 50; people who can edit it can delete them.
- **Offline**, your votes wait on your device and are sent when you are back. They count if the voting is still open by then; if not, you are told.
- **A deleted layer** keeps its votes. You can take yours back while the voting is open; afterwards the list shows it as deleted.

How secret votes are: the server sends no one another person's votes, but whoever runs the server could read them in its database until the voting ends, and others may see your pointer where you click. Someone who joins as a guest twice can vote twice.

The timer and votes are not undo steps, do not change the design and are not in `.fig` files. A branch or a copy of a shared file starts without them. In a file on this device they work the same for you alone: votings are saved in the file, and the timer in this browser. When such a file is shared, its earlier results stay readable, and a voting still open in it is left behind.

A whiteboard saved as `.fig` keeps how it looks, as ordinary layers; its connectors no longer follow. Not there yet: text on connectors, stamps, templates, and opening FigJam (`.jam`) files.

---

## Layout

### Constraints

A layer directly inside a frame has **Constraints**: horizontally **Left**, **Right**, **Center**, **Left and right** or **Scale**, and the same vertically with **Top** and **Bottom**. When the frame is resized, its children move and resize to keep their constraints.

Limits: minimum and maximum sizes apply only in Auto Layout, not with constraints.

### Auto Layout

Auto Layout lays out a frame's children in a row or a column, like a flexbox in code.

- **Add:** **Object ▸ Add Auto Layout** (**Shift+A**), or the **+** of the **Auto layout** section. A selected frame keeps everything where it is and reads its settings from the current spacing. Any other selection is wrapped in a new frame.
- **Remove:** **Object ▸ Remove Auto Layout** (**Alt+Shift+A**), or the **−** of the section. Everything stays where it was. **Remove all Auto Layout** does the same for every frame inside the selection too.
- **Suggest:** **Object ▸ Suggest Auto Layout** (**Ctrl+Alt+Shift+A**) adds Auto Layout to the selected frames and every plain frame inside them whose children already sit in a neat row or column. Nothing moves by more than a pixel; frames with overlapping or unevenly spaced children are left alone. One undo step.

The **Auto layout** section sets:

- **Layout direction** (horizontal or vertical) and **Wrap**.
- **Spacing between items**: a number, or **Auto** to spread items out. Choose how in **Alignment along the layout**: **Space between**, **Space evenly** (same space at the edges and between) or **Space around** (half the space at the edges).
- Padding, as one value per axis or (with **Separate padding**) per side.
- **Alignment along the layout** and **Alignment across the layout**, including **Stretch** and, for rows, **Text baseline**.
- For a wrapping layout: **Spacing between lines** and **Line distribution** (packed, between, evenly or around).
- **Reverse order**.
- **Include strokes in layout**: the frame's own inside stroke (half of a centre stroke) takes room, like padding.
- **Canvas stacking: first on top**: the first item is drawn above the next ones (handy for overlapping avatars). The layers panel keeps its order.

The **Resizing** section sets each child's width and height to **Fixed**, **Hug contents** or **Fill container**, with minimum and maximum widths and heights. **Ignore auto layout** takes a child out of the flow.

On the canvas, drag a child to change its place in the layout (a blue line shows where it goes), or use the arrow keys.

**Padding and gap handles:** with an Auto Layout frame selected, move the pointer over it. A pink bar shows in each padding area and in each gap between items; the area under the pointer is shaded with its value. Drag a bar to change that padding or the gap (**Shift**: all four paddings; **Alt**: that side and the opposite one). Double-click a bar to type a value (arithmetic such as `+8` works; **Shift+Enter** sets all sides, **Alt+Enter** both opposite sides). A layout that wraps has a bar between its lines as well (**Spacing between lines**). When spacing is **Auto**, the gaps show **Auto** at their size; dragging or typing one makes the spacing a fixed number and packs the items at the start, as the panel does. The handles turn with a rotated frame.

**Aspect-ratio lock and Fill container:** a locked layer that fills its container's width gets the height that keeps its proportions, and one that fills its container's height gets the matching width (when its width is fixed).

In an instance you can change the layout's spacing and padding; direction and alignment stay the component's.

Text can be cut short: in the **Text** section choose **Truncate end…** or **Truncate middle…** (keeps the end of a file name) and set **Lines** to the most lines to show (0 for no limit).

Limits: A dragged child jumps to its new place instead of following the pointer. Children's strokes take up no room.

#### Grid

Choose **Grid** as the **Layout direction** to place the children in the cells of columns and rows (a row becomes as many columns, a column one column, anything else a near-square grid).

- **Cols** and **Rows** set how many tracks there are. Under them each column and row has its size, typed as a number of pixels (`120`), a share of the room left over (`1fr`, `2fr`) or `auto` to hug what is in it; **+** adds one and **−** removes one (nothing in it is deleted; it is placed again). When there are more children than cells, rows are added that hug.
- A track that is not fixed has a **Min** and a **Max** (pixels; empty for none). A hugging track stays between them whatever it holds; a flexible one takes its share within them, and what a limit holds back goes to the other flexible tracks. You can also type them with the size, as CSS does: `minmax(80px, 1fr)`, `minmax(40px, auto)`, `fit-content(240px)`.
- **↔** and **↕** are the gaps between columns and between rows. Padding works as for rows and columns. A grid that hugs its width or height treats its `fr` tracks as `auto`.
- Children fill the cells in order, left to right and top to bottom. Select a child for the **Grid cell** section: its **Col** and **Row** (pins it to that cell), its two **Span**s, and where it sits in its cell (**Auto**, left/top, centre, right/bottom). **Place in order** puts it back in the flow. **Fill container** makes a child take its whole cell (or its span).
- On the canvas, a selected grid (or a selected child of one) shows its track edges as dashed lines and each track's size in a blue label above each column and left of each row.
- **Adding and removing tracks on the canvas:** hover over the labels: a **+** appears between the tracks and at both ends (click to add a column or row there) and each label gets a **×** (click to remove that track).
- **Resizing tracks on the canvas:** with the grid selected, drag the edge between two tracks (the pointer becomes a resize arrow). Between two `fr` tracks the share moves from one to the other, so the grid still stretches with the frame; after an `fr` track and before a fixed one, the fixed one gives way; otherwise the track becomes a fixed size in pixels. Hold **Shift** to snap to steps of 10. The labels show the new size as you drag (`fr` tracks also show their pixels). The far edge of the last track can be dragged when the grid hugs that way or has no `fr` tracks.
- **Dropping a child into a cell:** drag a child (or a layer from outside) over the grid: the cell it will go to is shaded blue, and it is pinned to that cell when you let go; the other children flow round it.
- **Moving tracks:** drag a track's label along its axis (the pointer becomes a hand) and let go over another column or row: the track moves there, and what is in it moves with it. Every child is pinned to its cell first, so nothing else changes places; a child spanning several tracks starts at the first of them. One undo step ("Move column" / "Move row"); **Esc** while dragging puts it back.
- **Rotated grids** are edited the same way: the labels, **+** and **×** buttons and edges turn with the frame, and dropping a child into a cell and spanning by dragging follow the frame's own directions.
- **Spanning by dragging:** drag an edge or corner handle of a selected child across the tracks: it snaps to the nearest track line, so its span grows or shrinks, and it fills what it spans (the cells are shaded while you drag). Hold **Ctrl** for an ordinary resize instead.
- Code: CSS is `display: grid` with `grid-template-columns` / `-rows` (tracks with limits as `minmax()` or `fit-content()`), `gap`, and `grid-column` / `grid-row` spans on children. SwiftUI (`Grid`) and Compose (`LazyVerticalGrid`) are a starting point; their whole-frame code places the cells by offset.
- `.fig` files: a grid is saved as a plain frame with its children where the grid put them, and a grid in a `.fig` file is opened that way too (both are listed).
- On the canvas, a selected grid (or a selected child of one) shows its track edges as dashed lines and each track's size in a blue label.
- Code: CSS is `display: grid` with `grid-template-columns` / `-rows`, `gap`, and `grid-column` / `grid-row` spans on children. SwiftUI (`Grid`) and Compose (`LazyVerticalGrid`) are a starting point; their whole-frame code places the cells by offset.
- `.fig` files: a grid is saved as a Figma grid, with its columns and rows, gaps, cells, spans and alignment, and a grid in a Figma file opens as a grid. A child placed in order is written in its cell, because every child of a Figma grid has a cell, and opens in Evora placed in order again.

Limits: A dragged child jumps to the cell it will take instead of following the pointer. Children's strokes take up no room. A locked grid, or one too small on screen, shows its labels only. An `fr` track with a **Max** is written to CSS as `minmax(min, max)`, which shares the room equally rather than by its `fr`.

---

## Design systems

### Components and instances

- **Create a component:** select a frame (or anything) and choose **Object ▸ Create component** (**Ctrl+Alt+K**).
- **Several at once:** with several layers selected, **Object ▸ Create multiple components** makes each of them a component of its own, named after the layer. **Create component set** does that and puts them in a set, as its variants.
- **Place an instance:** **Object ▸ Create instance**, or the **+** beside a component in the **Components** list in the left sidebar.

Changes to the component reach every instance. In an instance, double-click a layer inside it to change what it shows (fill, stroke, effects, text, visibility). These **overrides** are kept even when the component changes later.

The Object menu also has **Go to component**, **Reset instance**, and **Detach instance** (**Ctrl+Alt+B**). In an instance's properties you can swap it for another component.

The **Components** list shows the file's components, each with a small picture of it (redrawn a moment after the component changes). A slash in a name files it under a heading. Search by name or description, and click one to go to it. Drag a row onto the canvas to place an instance there (into the frame under the pointer); hold **Alt** while dropping to swap the instance under the pointer instead.

- **Insert component…** (**Shift+I**) and **Swap instance…** (right-click menu, or the button in an instance's properties) open a picker with fuzzy search (“btn pri” finds Button/Primary, short forms like *btn*, *img*, *nav* work), pictures of each component, a grid or list view, and groups: **Preferred**, **Related** (the same set or folder), then by folder. A set appears once, as its default variant.
- **Overrides:** an instance's properties list every override, with the component's value beside the instance's. **Reset** resets one property; a layer inside an instance has **Reset all changes to this layer**.
- **Push changes to main component** (Object menu, right-click, or **Push** per layer in the overrides list) writes the instance's changes into the component as one undo step; every other instance follows and keeps its own changes. Not for library components or instances inside instances.
- **Select all instances** selects every instance of a component (or of any variant of a set).
- **Restore component:** when a main component is deleted, its instances become ordinary frames that remember it. Select one and choose **Restore component** (Object menu, right-click, or the button in its properties): the component comes back where it was (beside the frame, if that place is gone too), and every frame that was its instance is one again, with its overrides. This survives saving; it is not offered for a library's component removed with its library. A large component (its copy over 2 MB) is kept as a compressed asset of the file and travels with it like an image. **Deleted components**, at the bottom of the **Components** list, lists every main component deleted from the file that is still gone, even when all its instances were deleted too: **Restore** puts it back where it was (one undo step) and makes any frames that were its instances instances again.
- **Detach instance** also works on an instance inside an instance: the outer one is detached first.
- An instance may also change its own Auto Layout gap, padding and alignment, a text's resizing, and a frame's layout grids.
- A component (or set) can have any number of **documentation links**, shown with its description on every instance, and can be **hidden when publishing** (so can any component whose name starts with `.` or `_`).

Limits: you cannot move, resize, or add layers to the inside of an instance.

### Variants

Select components and choose **Object ▸ Combine as variants**. They become a set. On the set, add, rename and remove **variant properties**, and use **Add variant**. An instance of a variant has a menu for each variant property.

Names become properties when combining: `Size=Small, State=Hover` gives two properties, and slash names (`Button/Primary`, `Button/Secondary`) give a set named `Button` with one property per part. On the set: a warning lists variants that clash (the same values, or a missing value) with **Fix conflicts**; **Default** chooses the default variant (the one at the top left, inserted for the set); **Arrange as matrix** lays the variants out in rows and columns by property. A variant property whose values are true/false (or yes/no, on/off) is a checkbox on instances.

When an instance changes variant, an override is kept only where the two variants had the same value for that property (Figma's rule); texts and names are always kept. Evora says how many overrides were dropped.

### Component properties

A component (or a set) can have **Boolean** (whether a layer shows), **Text** (what a text says) and **Instance swap** (which component an inner instance shows) properties. Bind a layer to a property in its **Component properties** section. Each instance then gets a switch, a text field or a menu.

Each property can have a **default** (written to the bound layers and shown by new instances), a **description** (shown on hover on instances) and, for instance swap, **preferred values**: component names or patterns such as `Icons/*`, so new icons qualify by themselves. Preferred values are listed first (with a ★) and the search button beside the menu opens the picker. The ↑ button reorders properties. Property values are carried over a swap to a property of the same name and type. For an instance inside a component, **Show its properties on instances** decides whether instances of the outer component offer its properties; turned on explicitly, the instances inside it are offered too. `.fig` import keeps property defaults and descriptions.

### Slots

A **slot** is a frame inside a component whose content each instance chooses for itself (a card's body, a list's items). Select a frame inside a main component and click **Convert to slot** in **Component properties** (or add a **Slot** property and bind a frame to it). The slot property has a name, a description and **preferred instances** (names or patterns such as `Icons/*`).

To make a slot from layers that are not a frame (a text, a group, an instance, or several layers), select them inside the main component and choose **Wrap in new slot** (Object menu, right-click, or **Component properties**): they go into a new frame with Auto Layout in their place, which becomes a slot named **Slot**.

In an instance, the slot first shows the main component's content. Add, remove, reorder and edit any layers in it: drop or draw layers on the slot, or pick a component under **Add instance…** in the instance's properties (preferred ones first, with a ★). These layers belong to the instance (they are not overrides) and the slot is marked **Modified**. Auto Layout on the slot lays them out. They stay through changes to the main component, variant switches and swaps to a component with a slot of the same name. **Reset slot** brings back the main's content; **Delete contents** empties the slot. Detaching keeps what is in it. The Layers panel tags slots with **Slot**, and Inspect and Code Connect snippets (`{SlotName}`) include what a slot holds.

**Nested instances.** An instance inside a component exposes its slots on instances of that component: they are listed under the inner instance's name in the properties, and its slot can be filled, reset and emptied there as on any instance. What a main component puts into the slot of an instance inside it is shown in every instance of the main component and follows the main, until an instance changes that slot itself.

**Limits.** In a slot property's settings, **Layers** takes a minimum and a maximum number of layers, and **Only allow preferred instances** asks for instances of the preferred components only (the **Add instance…** menu then offers only those). As in Figma these guide rather than block: an instance's slot shows its count and limits with a green ✓ when it keeps them or an orange ⚠ when not, and an edit that breaks a limit says so at the bottom of the screen. Limits are kept in `.fig` files (in Figma's own fields).

### Styles

With a layer selected, the **Styles** section has a menu for each kind of style that fits: fill, stroke, text, effect and grid. Choose a style, **None** to detach, **New style from this layer**, or update a style to match the layer.

With nothing selected, **Local styles** lists the file's styles. You can rename, describe and delete them, and edit solid colours and a text style's font, size and weight there.

Changing a style changes every layer that uses it. Changing a styled property by hand detaches it.

### Variables and modes

Variables can be colours, numbers, strings, booleans, easings or timings (a length in milliseconds), grouped in collections. Easings and timings are for the Timeline's animations.

- With nothing selected, the **Local variables** section has **Edit variables**. It opens a dialog with collections, modes (for example Light and Dark) and a row per variable, with its value in each mode. A variable can also stand for another variable.
- With a layer selected, the **Variables** section binds a property to a variable (**Bind a property…**, then the variable). On a frame, it also chooses the mode of each collection that has more than one.
- The page's mode is chosen under **Local variables**.

- On any layer (not only frames), the **Variables** section chooses the mode of each collection with more than one. A layer with a mode chosen shows it as a small tag in the layers panel.
- Almost every property can be bound: solid colours, gradient stops, each paint's opacity, shadow colour, offset, blur and spread, blur radius, layout-grid count, gutter, offset and width, each corner, each stroke side, minimum and maximum sizes, font weight, italic, paragraph spacing. A number can be bound to a text (it is written without trailing noise) and a "true"/"false" string to visibility.
- A colour variable has an alpha (the per-cent field beside it). Bound to a paint, it sets the paint's opacity too.
- In the dialog: **Search** (name, value or group), filter by type, **Unused** and **Broken aliases**; **Duplicate** a variable, a mode (**+** by its name) or a collection; **★** makes a mode the default (it moves first, and layers on "Auto" follow it); **Hide from publishing** on a collection or (under **Details**) on a variable.
- **Import tokens…** reads W3C design-token (DTCG) JSON files, one per mode (the mode is taken from the file name, e.g. `Theme.Dark.tokens.json`), or a CSS file of custom properties. With a collection open, tokens are matched to it by name; otherwise a new collection is made. **Export tokens…** writes DTCG JSON (one file per mode), CSS custom properties (default modes in `:root`, others under `[data-<collection>="<mode>"]`), SCSS, a Tailwind theme, SwiftUI or Jetpack Compose constants.
- With layers selected, **Create variables from selection** makes a variable of every distinct raw colour, radius and spacing in them and binds it. On a frame, **Preview all … modes** places a copy of the frame for each other mode beside it.
- In a prototype expression, `{size:Large}` reads a variable's value in a named mode.
- A style can take parts of its value from variables (plugins: `setStyleBoundVariable`), so one colour style is light in a light frame and dark in a dark one.

Limits: styles and variables do not travel when you copy layers into another file, and there is no "swap library" yet. Text ranges cannot be bound or given a text style. Saved as `.fig`, styles, variables, collections and modes, the layers' links to styles, bound properties and modes are written; extended collections are written with Figma's fields for the modes they stand for and the values they override. Variables bound inside styles and code syntax are not (the dialog lists them).

### Libraries

**File ▸ Libraries…** shares components, styles and variables between files.

- **This file**: **Publish**, **Publish changes** or **Unpublish**. Before publishing, a checklist shows what is new, changed and removed since the last version; untick an item to leave it out this time (its previous version stays published). An optional note is kept with the version, with the list of what changed. In a shared file, publishing needs edit access, and the new version is offered to every file that uses the library.
- **Used in this file**: the libraries this file has, with their version. **Update** takes a newer version when there is one; **Remove** takes the library out (instances become ordinary frames, and layers keep the look its styles and variables gave them).
- **On this device**: the other published files on this computer, in this browser. **Add to this file** to use one.
- **Team libraries**: the shared files published in your workspaces (and shared files others gave you access to), grouped by workspace, with what each holds and its version. **Add to this file** to use one. This needs an account: when you are not signed in the section says **Sign in to use your team's libraries**, and when the server cannot be reached it says you are offline, with **Try again**.

A library's components appear in the Components list under its name. Its items cannot be changed in the file that uses them.

What a file has from a library is a copy, kept in the file with the images it uses. A file therefore opens and draws without the library, the server or a connection, and a file on your device can use team libraries just as a shared file can.

**Updates.** When a file is opened, when **Libraries…** is opened, and every five minutes while the file stays open and you are online, Evora looks for newer versions of the libraries the file uses. When there are some, a quiet **Library updates available** bar above the canvas (and in the Libraries dialog) lists them, for example `Kit: version 1 → 2`. **Update** (or **Update all**) takes them all as one step, which a single undo takes back. **Not now** hides the bar until a newer version still is published. Someone who may only view a shared file is not offered updates.

**Reviewing an update item by item.** In **Libraries…**, **Review** beside a library with a newer version lists every component, style, variable and collection that changed, each with what it was and what it becomes. Tick the ones you want and choose **Update selected**, or **Update** on one row, or **Update all**. **Review** on a component shows the old and new versions side by side or overlaid, with a slider between them. Taking only some changes keeps the file at its version, so the rest is still offered. To update a single instance, right-click it and choose **Update instance only**: that instance shows the new version and the others follow when you take the update.

**Swap library.** **Swap…** beside a library in **Libraries…** moves everything that uses it to another library: choose the library, check the items matched by name (case, spaces and separators do not count, and close spellings match), pick a match by hand for the ones listed under **Not matched** or keep them as they are, and choose **Swap library**. Instances, styles, variable bindings and chosen modes all change in one step, which a single undo takes back. Tick **Remove … afterwards** to take the old library out.

**Copying styles and variables between files.** **File ▸ Copy styles and variables…** lists the file's styles and variable collections: tick some and **Copy**, then open another file and press **Ctrl+V** (or open the same dialog there and **Paste**). An extended collection is copied with the collection it extends and stays an extension of it. **Import from file…** reads an `.evora` file and lets you choose what to bring in. What arrives belongs to the file (it is not linked to where it came from); a name already used gets a number.

**Extended collections.** **File ▸ Extended collections…** makes a collection that extends another one (the file's own or a library's), for one design system with several brands. It has the parent's variables and modes and overrides only the values you change (bold, with ↺ to go back to the parent's value); everything else follows the parent, including its library updates. On a frame, choose the extension's mode in the Variables section under the parent collection (for example `Brand B / Light`). **Sync modes** adds modes the parent gained since. An extended collection is published with the library (with the collection it extends, even one hidden from publishing), so files that use the library can choose its modes. Inspect shows which extension's mode a variable's value comes from and whether it is overridden; **Export tokens…** writes the extension's files (DTCG marks overridden values; in CSS its modes are `[data-…]` themes, never the defaults); plugins read and set it with `extendCollection`, `setExtendedValue` and `valuesByModeForCollection`.

Limits: a guest (someone without an account who opened a link) is asked to sign in with an account to see team libraries, and a library a file reaches only through a link is not checked for updates. An image of a team library that cannot be downloaded when it is added shows as missing.

---

## Prototyping

Switch to the **Prototype** tab (**Shift+E**).

### Connections

Select a layer. A round handle appears beside its right edge. Drag it onto a frame to make an "on click, navigate to" connection. Or build interactions in the panel under **Interactions**. Connections show on the canvas as arrows.

On a frame, **Start a flow here** marks where a flow begins and names it.

### Triggers

On click or tap, On drag, While hovering, While pressing, After delay, Key press, Mouse enter, Mouse leave, Mouse down, Mouse up, After video ends, Video hits time.

**After video ends** and **Video hits time** (at a number of seconds) go on a layer with a video fill; a looping video ends each time it comes round.

**While hovering** and **While pressing** undo what they did when they end. **Mouse enter**, **Mouse leave**, **Mouse down** and **Mouse up** happen once and are kept, and each can **Wait** a number of milliseconds first: a wait on mouse enter is called off if the pointer leaves first, and one on mouse down if it is let go first.

For **Key press**, type the key, or choose **Record** and press it. It can include modifiers, such as `Ctrl+K` or `Shift+Enter`.

### Actions

Navigate to, Open overlay, Swap overlay, Close overlay, Scroll to, Back, Change to (another variant of an interactive component), Set variable, Set variable mode, Conditional (with "if it holds" and "otherwise" lists), Type into variable, and Open link.

- **Reorder** actions with the up and down arrows, or by dragging one onto another.
- **Add else if** under a condition adds another condition to try when it does not hold.
- **Set variable mode** switches a collection to a mode (Light, Dark…) for the whole prototype, or with **Next mode** to the next one, round to the first: a theme toggle in one action.
- **Navigate to** can **Preserve scroll position** (frames of the same name keep how far they are scrolled) and **Reset component state** (interactive components on the destination go back to how they were designed).
- **Swap overlay** with no overlay open swaps the screen, with no step to come back to.
- **Open link** opens a new tab, or, with **Open in a new tab** off, opens in place of the prototype.
- **Video** plays, pauses, toggles, mutes, unmutes, toggles sound, **jumps to** a time or **jumps forward or backward** by some seconds, on the video of this layer or of another layer chosen in the list.

### Transitions

Instant, Dissolve, Smart Animate, Move in, Move out, Push, Slide in and Slide out. Set the direction, the duration, the easing and a delay.

**Easings**: Linear, Ease in, Ease out, Ease in and out, the three **back** curves (which overshoot), a **custom curve**, and **springs**: Gentle, Quick, Bouncy, Slow, or a custom spring with its mass, stiffness and damping. A spring's time is how long it takes to settle, so its duration is shown, not typed. The graph under the easing shows the curve; drag a custom curve's two handles, or paste CSS (`cubic-bezier(0.2, 0.8, 0.2, 1)` or `ease-in-out`) into the field under it.

**Smart Animate** matches layers by name and type, and animates position, size, rotation (the short way round), opacity, corner radii, stroke weight, font size, letter spacing, line height, solid colours, gradients with the same number of stops, shadows and blurs. A different image cross-fades. On Move, Push and Slide, **Smart animate matching layers** animates the layers both screens have while the rest moves the transition's way.

### Scrolling and overlays

- **Scrolling**: whether a frame scrolls (No scrolling, Horizontal, Vertical, Both directions), and whether a layer scrolls with it, stays fixed, or is sticky at the top.
- **As an overlay**: where an overlay sits (centre, one of six edges and corners, or **Manual**), whether a click outside closes it (Escape closes it too), and its background, which can also **blur** the screen behind. A **Manual** overlay opens beside the layer that opened it, at the X and Y offset set on the Open overlay action, kept on the screen; near the bottom it opens above the layer. **Back** closes an overlay the way it opened.

With nothing selected, the panel sets the device: None, Phone (390 × 844), Tablet (820 × 1180) or Desktop (1440 × 900).

### Presenting

Choose **Present** (**Ctrl+Alt+Enter**). The viewer has:

- **Back to the editor**
- The flow, the device and the scale (**Fit to window**, **Fit width**, **Actual size**)
- **Back** and **Restart** (or press **R**)
- **Copy prototype link** and **Full screen**
- **Flows**: a sidebar listing the flows with their descriptions (write a flow's description under its name in the Prototype panel, for example a task for a usability test). Choose one to start it.

Keys: **→**, **Space** or **N** go to the next frame of the page, **←** or **Shift+N** to the previous one, **Z** goes round the scales, **R** restarts. Scrolling carries on after a flick, slowing down, and shows thin scroll bars while it moves. A link can end in `?hide-ui=1` to hide the controls and `?scaling=fit`, `width` or `actual` to choose the scale.

**Prototype links.** Share the file first (see [Sharing and links](#sharing-and-links)); then **Copy prototype link** (in the presentation bar, the Prototype panel, beside each flow, the View menu or the Share dialog) gives a link that opens straight into the presentation, at the chosen frame or flow. Anyone who can open the file can open its prototype: teammates, and anyone with the link when the file's link lets anyone view (they give a name first). Someone without access is told how to get it. For a file kept only on this device, the button offers to share it first.

Limits: a presentation shows the file as it was when it was opened; reload to see later changes. There is no separate permission for prototypes only. Videos play muted unless their fill says otherwise; sticky layers stick to the top only.

### Device frames

With nothing selected, the Prototype panel's **Prototype settings** choose how the page's prototype is presented: the **Model** (iPhone 16 and 17 sizes, iPhone Air and SE, Pixel 9 and 9 Pro XL, a compact Android phone, iPad mini, Air and Pro, MacBook Air and Pro, Desktop and Desktop HD, three watch sizes, or **Custom size** with its width and height), **Turned** (portrait or landscape; laptops and desktops are always landscape), the model's **Colour**, **Scaling** (**Fit to window**, **Fill window**, **Actual size**, or **Responsive**, where the screen is as big as the window and no device is drawn) and the colour **Behind** the device. The presentation draws the model as a clean vector frame round the screen (no makers' logos), with its camera island or hole over the screen; its **Device** menu still offers the plain phone, tablet and desktop.

### Motion (keyframe animation)

A frame can animate its layers on a timeline, as in Figma Motion. Open the **Timeline** (View menu, or **Open timeline** in the Prototype panel's **Animation** section for a frame). It shows the outermost frame of the selection:

- **Add keyframe** records the selected layer's chosen property (X, Y, rotation, scale, opacity, fill colour, corner radius, width or height) at the playhead. Change the layer, move the playhead and add another: the value moves between them.
- Each layer and property has a track of diamonds. Click one to select it (the playhead jumps to it), drag it along to move it, press **Delete** or choose **Delete keyframe** to remove it. With one selected, change its **Value** and the **easing** of the segment that starts at it (linear, ease, back curves, or a spring).
- **Length** sets the duration, **Loop** plays it round, and the menu beside them says when it starts in a prototype: **On load**, **After delay** (with the wait), or only from an interaction's **Play animation** action. **Play** shows it on the canvas and in the small preview beside the tracks; so does dragging the playhead. When it stops, the canvas shows the design again.
- **Auto-keyframe** records what you change. While it is on (the panel has a red edge), the canvas and the Design panel show the layers as they are at the playhead, and moving, resizing, turning or recolouring the selected layers, or changing their opacity or corner radius, sets keyframes there. The design itself stays as it was. A property that had no track also gets a keyframe at the start with the design's value, so that it moves. Anything that cannot be animated (names, strokes, new layers, a vector's points) changes the design as always. Turn it off, or close the Timeline, to go back to editing the design.
- **Presets** adds a ready-made animation to the selected layers from the playhead on: **Fade**, **Move** and **Scale** in and out, **Fade and move in**, **Pop in**, **Spin**, **Pulse**, **Shake** and **Bounce**. Set its length, for moves a direction and a distance, and with several layers a **Stagger** between one and the next. It makes ordinary keyframes, which you can change afterwards.
- **Your own animation styles.** With a layer that is animated selected and **Presets** open, type a name and choose **Save as style**. The style is then in the same list as the presets, under **Your styles**: select other layers, move the playhead and choose **Apply style**. Each layer moves from its own place and size, and goes on following the style. When the selected layer uses a style, the Timeline lists it with its start, **Detach** (keep the keyframes, stop following) and **Remove**. Changing one of the style's keyframes by hand detaches the layer too.
  - Change a style's duration or easing under **Local styles** with nothing selected, or change a layer's animation, choose the style in the list and then **Update style from layer**. Every layer using it follows. Styles are published with a library like the others.
- **Timing and easing variables.** Once the file has variables of the type **Timing** or **Easing**, the Timeline shows a list beside the length, the delay and a segment's easing to follow one. Keyframes are stretched or squeezed with a length that follows a variable, so a mode can make a whole animation faster. Typing a value takes it off the variable. Animation styles can follow variables too, in the mode of each layer that uses the style.
- In a prototype, **Play animation** (an action of any interaction, such as on click) starts the animation of the frame you choose, or of the frame the layer is in.
- In Inspect (Dev Mode), the **Motion** section gives the frame's animation as CSS `@keyframes` with the `animation` that plays them, as a **React** component or **JavaScript** for the [Motion](https://motion.dev) library, or as **JSON**. The Motion code moves layers from where your own CSS puts them, and its springs are the same as Evora's.

**Figma files.** A `.fig` file opens with its animation: keyframes, Figma's presets on layers (as ordinary keyframes), and easing and timing variables. Saving as `.fig` writes yours the same way. Figma has one timeline for each outermost frame, so in Figma the animation of a frame inside another plays on the outer frame's timeline, and layers using an animation style have ordinary keyframes; Evora reads both back as they were. Animated strokes, effects, path trims and 3D turns are listed and shown at rest. This hasn't been tried in Figma itself yet.

Limits: scale changes a layer's box about its centre (its children and text size are not scaled); the frame itself animates its look, not its place on the screen; CSS has no springs, so a spring is written there as the nearest curve; Motion blends colours its own way, so the colours between two keyframes can differ a little; and a frame duplicated elsewhere keeps tracks only for its own layers.

---

## Slides

A slides file is for making and giving a presentation. On the file browser, choose the arrow beside **New design file**, then **Slides**. The file opens on a title slide of 1920 × 1080.

### Making slides

- **The Slides panel** on the left lists the slides in order. Choose one to go to it. **+** adds a slide after it, with the same size and background; the arrow beside it offers layouts: title, title and text, section heading, two columns, text and picture, quote, big number and blank. What a layout puts on a slide is ordinary text and shapes: edit, move or delete it like anything else.
- **Order:** drag slides in the list (or on the canvas), press **Alt+↑** or **Alt+↓** in the list, or right-click ▸ **Move up** or **Move down**. The slides on the canvas lie in the order of the deck, five in a row.
- Right-click a slide in the list for **Duplicate**, **Rename** (or **F2**), **Skip in slide show**, **Present from here** and **Delete slide**. Choose several with **Shift** or **Ctrl**.
- **Speaker notes** are under the canvas, for the slide you are on. Anyone who can open the file can read them; people whose link opens the prototype only do not get them.
- **Transition to the next slide** is at the top of the Design panel while a slide is selected, with **Apply to all slides**.

### Giving the presentation

**Present** starts at the slide you are on; **Slides ▸ Present from the beginning**, in the main menu, at the first. Each slide fills the window. A click goes to the next slide, unless what you click has an interaction of its own: links, overlays, videos and animations on slides work as in [prototypes](#prototyping).

| Key | What it does |
|---|---|
| **→**, **↓**, **Space**, **Enter**, **Page Down**, **N** | Next slide |
| **←**, **↑**, **Backspace**, **Page Up**, **P** | Previous slide |
| **Home**, **End** | First slide, last slide |
| A number, then **Enter** | That slide |
| **B** or **.** | Black screen, and back |
| **F** | Full screen |
| **Esc** | Leave the slide show |

Move the pointer to see the controls. **Presenter view** opens a second window with your notes, the slide showing, the next one, a timer and every slide to jump to: keep it on your own screen, and put the slide show on the projector. Either window steers the show. If nothing opens, allow the site to open windows in your browser.

**Copy link** gives a link that opens the slide show, once the file is shared (see [Sharing and links](#sharing-and-links)).

### Polls

**Slides ▸ Add a poll** puts a question with two to six answers on a slide. Write them in the Design tab; **Several answers a person** lets people choose more than one.

- **Open poll** is in the slide show's bar, in the presenter view and in the Design tab, for people who can edit the file. Everyone in the file and everyone watching the slide show can then answer, guests and people with a prototype-only link too, and change their answer until you choose **Close poll**.
- **The results** grow as bars on the slide. Nobody is told who chose what. After the poll closes only the totals are kept: they stay on the slide, in PDFs and in thumbnails.
- **Reset poll** deletes every answer. Opening a closed poll again starts from nothing.
- **A poll needs a shared file.** In a file on this device it is shown, but nobody can answer it.

### Slides as a PDF

**Slides ▸ Export slides as PDF** in the main menu saves a page for each slide of the slide show, in order. Skipped slides are left out.

Not there yet: PowerPoint and Figma Slides files, slide numbers, and themes to choose from.

---

## Handoff

### Inspect

Open the **Inspect** tab (**Shift+D**). While it is open, a click selects the deepest layer under the pointer, nothing can be moved by accident, and hovering measures from the selection to the layer under the pointer.

With a layer selected, Inspect shows:

- Its **status**: Not marked, **Ready for development**, **Changed since ready** or **Completed**, with a **Status note** (for example "Done with changes: the button is now 48 high") and when it was marked.
- What it is, in sections: layout, spacing, Auto Layout, typography, **text ranges** (stretches of a text styled differently), colours, borders, effects, **interactions** (trigger, action, destination and motion), component, variables and styles (with the chain of variables an alias goes through), and, for a frame, its **selection colours**.
- A **box model**: the space round the layer in its parent, its border, its padding and its content size.
- Its code (see below), and PNG and SVG assets.
- Annotations and links, including those of the component an instance comes from.

**Click any value to copy it**; click a token name beside a value to copy the token's name.

With several layers selected, Inspect shows what they share (or "Mixed") and their code one after another.

With nothing selected, it is the **ready-for-development view**: how many layers are Ready, Changed and Completed, a filter for each, and sorting by page, by name or by most recently marked; the arrow beside each opens it in the focus view. Below it are the page's annotations, which you can filter by category and show or hide on the canvas, the file's annotation categories (**Edit categories**), and the page's measurements.

### Measurements

Press **Shift+M** in Inspect (or **View ▸ Annotations and measurements ▸ Measure**, or **Measure** in Inspect) to turn on the measure tool. Hover a layer: the edge nearest the pointer lights up. Drag from it to an edge of another layer (or the other edge of the same layer): the distance is kept in the file, drawn in pink on the canvas, and listed in Inspect for both layers and for the page. Measurements stay live: move or resize a layer and the number follows. Only parallel edges are measured (left or right with left or right, top or bottom with top or bottom).

Measurements are kept in `.fig` files (Figma's own measurement fields) and read from them. Click a measurement's label to select it; drag it to move the line off the middle; press **Delete** to delete it. In Inspect, give a measurement **its own text** (shown in place of the number, for example "Gutter") or an exact **offset**, or delete it. **Esc** deselects a measurement, then turns the measure tool off. Measurements are hidden while one of their layers is deleted and come back if it is restored. Outside Inspect, **Shift+M** is still the shape builder.

### Focus view

Choose **Open in focus view** in Inspect for a frame or anything marked for development (or **View ▸ Open in focus view**). It shows that frame alone, with its status and status note, its notes, what changed since it was marked ready, and its code. Try it at another **width** (its own, Mobile 375, Tablet 768, Laptop 1280, Desktop 1440, or any number) and, for each variable collection with more than one mode, in another **mode** (Light and Dark, say): its children follow their constraints and its Auto Layout, and the code is written for what you see. This is a preview: the file is not changed. **Compare changes** opens the comparison for this frame; **Inspect on page** goes back to the canvas with it selected; **Back** or **Esc** closes it.

### Compare changes

**Compare changes** (in Inspect or the focus view) compares one frame, and only what is in it, before and now: **side by side**, or as an **overlay** with a slider between the two, with the list of added, removed and changed layers beside it (click one to zoom to it). The older side is **When marked ready** for a layer marked ready, or any version from the version history; the newer side is the file now or another version.

### Statuses and changes

Mark a frame (or any layer) **Ready for development**. Evora keeps a snapshot of it then. If anyone edits it, or anything in it, afterwards, its status becomes **Changed since ready** on its own (notes, links and statuses do not count). Choose **Compare changes since ready** to see, layer by layer, each property's old and new value, and a diff of its code in the language you chose. **Mark ready again** or **Mark completed** when you are done. On the canvas, the status tags are clickable: a click selects the layer.

### Annotations

Select a layer and press **Shift+T** (**View ▸ Annotate selection**) to write a note. Notes may use Markdown: `**bold**`, `*italic*`, `` `code` ``, links and lists. Give a note a **category** (Development, Interaction, Accessibility, Content, or one of your own), which sets its colour on the canvas, and pin properties to it with **+ Property** (width, fill, font size, padding…): a pinned property always shows the layer's current value. Notes and links on a component show on all its instances. **View ▸ Show annotations** hides or shows the pins.

With nothing selected, **Edit categories** (under the page's annotations) lists the file's categories: change a category's colour or name, delete it (its notes keep their text and have no category), or add one with a name and a colour. The four built-in categories can be renamed, recoloured and deleted too. Categories belong to the file, so everyone who opens it sees the same ones.

### Code

Inspect writes code as **CSS**, **Tailwind**, **React** (with Tailwind or with CSS), **Vue**, **iOS (SwiftUI)**, **iOS (UIKit)**, **Android (Compose)**, **Android (XML)** or **Flutter**, with **Copy**: all built in, no plugins. Under **Code for**, choose **This layer** or **Whole frame**. For a whole frame, CSS comes out as HTML and CSS with Auto Layout as flexbox. Text styled in stretches (a bold word, a coloured link) is written with a `<span>` for each stretch, with a class for what it changes, and an `<a>` for a link; stretches styled alike share a class. In SwiftUI such a text is an `AttributedString` built stretch by stretch (font, colour, underline, strikethrough, kerning, link), and in Compose `buildAnnotatedString` with a `SpanStyle` for each stretch and `withLink` for links; what neither can set for part of a text (line height, and in SwiftUI OpenType features) is written as a comment. Tailwind and React write the same spans with utility classes. React, Vue, Android XML and Flutter always write the layer with everything in it.

**Code settings** (under the language) choose CSS units (**px** or **rem**, with the root size, and rem for type only), iOS units (**pt** or **px**, with a scale), Android units (**dp** or **px**, text in **sp**, **dp** or **px**, with a scale), the colour format (**Hex**, **RGB**, **HSL** or **OKLCH**) and whether variables are named. The language and the settings are kept for you on this device, from one selection and one visit to the next.

**Languages from plugins.** Codegen plugins add their own languages to the language menu, under **Plugins** (for example the sample plugin **JSX and HTML code**, in `plugins/examples/jsx-codegen.evora-plugin`, adds **React (JSX, sample plugin)** and **HTML (sample plugin)**). Choose one and Inspect shows the sections of code the plugin writes for the selected layer, asked again when the layer changes, with the plugin's own settings under them (a unit such as rem, choices, buttons). A plugin has 3 seconds to answer; it can read the file but not change it. Choose a built-in language to go back. Turning the plugin off or uninstalling it brings back the built-in languages.

**In VS Code.** The Evora extension (in the repository's `vscode/` folder, installed from its `.vsix`) shows your shared files (from your Evora server or the desktop app's hosted server, with an access token, see [Access tokens](#access-tokens-the-developer-api-and-webhooks)) and the workspace's `.evora` files, Inspect data and code for a layer, inserts the code at the cursor, shows design tokens' values when you hover their names in code, and opens a layer in Evora. See `vscode/README.md`.

Variables are named in code by their **code syntax**: in **Variables**, open a variable's details and fill in its Web, Android and iOS names (`--brand-500`, `AppTheme.colors.brand500`, `Color.brand500`). CSS writes `var(--name, value)`; SwiftUI and Compose use a variable's name when it has a code syntax for that platform, and its value otherwise.

You can also use **Edit ▸ Copy as CSS**, **Copy as SVG** and **Copy as PNG** (**Ctrl+Shift+C**), which copies everything selected as one picture at twice its size.

**More ways to paste** (Edit menu): **Paste over selection** (**Ctrl+Shift+V**) centres what you copied over what is selected; **Paste to replace** (**Ctrl+Shift+R**) puts it in place of each selected layer, at its place in the layer list. **Copy properties** (**Ctrl+Alt+C**) and **Paste properties** (**Ctrl+Alt+Shift+V**) carry a layer's look (fills, strokes, effects, opacity, corners, and the text style between texts) to others. **Copy link to selection** (**Ctrl+L**) copies a link that opens the file with those layers selected. Pasting SVG text (copied from a code editor, say) brings it in as editable layers.

**Fonts in code.** OpenType features and variable axes come through: CSS writes `font-variant-ligatures`, `font-variant-numeric`, `font-variant-caps`, `font-variant-position` and `font-kerning` where a keyword says exactly what the features do, `font-feature-settings` for the rest (stylistic sets, character variants, alternates) and `font-variation-settings` for the axes. SwiftUI uses `.monospacedDigit()` and the small-caps modifiers, and a `UIFontDescriptor` with Core Text's OpenType feature and variation keys for anything else. Compose passes features as `fontFeatureSettings` and axes as `FontVariation.Settings` on the font.

**Videos and GIFs in code.** A rectangle or ellipse whose top fill is a video is a `<video>` element in HTML (React and Vue too) with `autoplay`, `loop`, `muted` and `controls` as the fill says (and `playsinline`), the poster frame as `poster` (named after the video, `clip-poster.png`: export the layer as PNG for it) and `object-fit: cover` (or `contain` for **Fit**); its CSS has the poster as background and the `object-fit`. SwiftUI writes a `VideoPlayer` with the `AVPlayer` to keep in the view, started muted and looping with `.onAppear` and `.onReceive`; Compose writes a Media3 `ExoPlayer`, remembered and released, in a `PlayerView` inside an `AndroidView` (repeat mode, volume, autoplay and controller as the fill says; the file goes in `res/raw`). An animated GIF is an `<img>` in HTML, which plays it; SwiftUI notes that `Image` shows its first frame, and Compose loads it with Coil's `AsyncImage` and GIF decoder.

Code is a starting point, not a finished screen. Hidden layers are left out, and some alignment is approximated.

### Export settings

At the end of the **Design** tab, the **Export** section exports the selected layers, or the page when nothing is selected.

1. Choose **+** (**Add a way to export**) to add a way to export: a size (`2x`, `512w`, `300h`), a suffix and a format (**PNG**, **JPG**, **WEBP**, **AVIF**, **SVG** or **PDF**). Some browsers cannot write AVIF; the export then says so.
2. Open the arrow for options: on the page's colour, JPG quality, ids in SVG, SVG text (**As text (fonts by name)**, **Outline text (glyph paths)** or **As text, fonts embedded**, which adds a subset of each font as an `@font-face`), PDF vectors or **As a picture (keeps shadows and blurs)**, and PDF text **As text, fonts embedded (selectable)** or **As pictures (exact look)**. For a layer: **Ignore overlapping layers** (on by default; off draws whatever on the page overlaps it) and **Use absolute bounds** (the layer's own box, leaving out shadows and strokes that reach past it). For pictures: the colour profile (**sRGB** or **Display P3**) and how images are resampled (**Detailed** or **Basic**, nearest pixel). **Preview** shows what the setting makes, with its size in pixels and its file size.
3. Choose **Export *name***.

**Slices.** The **Slice** tool (**S**) draws a slice: a region kept only to be exported. It paints nothing (a dashed outline shows it on the canvas), takes no place in Auto Layout, and starts with a PNG export setting. Exporting it gives everything on its page that shows inside its box, whatever layers those are. Slices are listed in **File ▸ Export…** with everything else and are kept in `.fig` files as Figma's slices.

**File ▸ Export…** (**Ctrl+Shift+E**) lists everything in the file that has export settings, to export together. More than one file is saved as one ZIP archive.

Limits: a picture is at most 16,384 pixels on a side. Vector PDFs embed a subset of each font used (copying the text gives the design's text); text whose font file Evora cannot read uses Helvetica, Times or Courier, or a picture where those lack its characters. SVG and PDF have no background blur or glass; SVG has no noise or texture, and writes a progressive blur as an even one (choose a PNG, or a PDF “As a picture”, to keep them). Pattern and shader fills are written to SVG and PDF as pictures. 

### Exporting animations (MP4, WebM, GIF)

**File ▸ Export animation…**, or **Export animation…** in the Export section of a selected frame, makes a video or an animated GIF. Choose:

- **What to export.** **Frame animation**: the frame's Motion timeline (looping if it is set to loop), with its playing shader fills, videos and GIFs. **Prototype flow**: the prototype played from the frame, each of its click interactions clicked in turn (top layer first, each once) with their transitions, pausing on each screen. **Recorded session**: what you did in the prototype viewer: present from the frame, choose **Record** in the viewer's bar (the prototype starts again), click, scroll and type, then **Stop**. The last session recorded from each start frame is kept in this browser (at most two minutes).
- **Format** (**MP4**, **WebM**, **GIF**, or for a frame's timeline **SVG (animated)**), **Frame rate**, **Size** (a scale of the frame or the prototype's screen), **Duration** (it starts at the source's own length), **Quality** for video, **Dither colours** for GIF, **Loop** for GIF and SVG, and **Show taps** (a mark where the pointer went down) for prototypes.

Every frame is drawn by the same renderer as the canvas at its own moment, so an export does not depend on how fast the computer is, and the same file always gives the same video. A progress bar counts the frames; **Cancel** stops the export. MP4 is H.264 where the browser can encode it (VP9 or AV1 in MP4 otherwise); WebM is VP9 (or VP8, AV1). Video needs WebCodecs (Chrome, Edge, the desktop app, recent Safari and Firefox); where it is missing only GIF is offered. GIFs are made in the background with a palette of up to 256 colours per frame.

An **animated SVG** is one file that plays by itself in a browser, also as a picture on a page, and stays sharp at any size. A layer that moves, turns or fades is written once; one that changes colour, size or corner radius is written once for each look, so long animations of those make bigger files (a lower frame rate makes them smaller). Its background is transparent; videos and playing shader fills in it stand still.

Limits: at most 3,840 pixels on a side and two minutes; no sound; video sizes are rounded up to even numbers; GIF frame rates stop at 50.

### Code layers

A code layer draws itself with your own HTML, CSS and JavaScript: a working slider, a chart, a small game. **File ▸ Add code layer…** opens a window with a tab for each language and a preview. **Run** (Ctrl+Enter) tries the code and shows its errors below; **Add to canvas** puts the layer in the middle of the view.

- On the canvas the layer shows a picture of what the code drew. Select it and press **Run** to use it in place, and **Stop** to go back to the picture. Move, resize, round and mask it like any rectangle; after resizing, open the code and **Save** to make the picture again.
- **Edit code…** in the Design tab, or a double-click on the layer, opens the code. Saving is one undo step.
- In a prototype, press **Run** on the layer. On a [website](#publishing-as-a-website) the code runs for every visitor.
- Exports (PNG, SVG, PDF) show the picture. `.fig` files keep the code for Evora; Figma shows the picture.

Code that came with a file never runs until you press **Run** or **Save**. It runs apart from Evora and cannot see your files, your account or the internet, so put pictures and fonts in the code itself as `data:` addresses. Code that someone else changes while it runs stops.

Limits: HTML, CSS and JavaScript only (no React components or packages); a running layer is in front of everything else on the canvas; the picture is taken just after the code starts, and in Safari it may not be possible to take it, in which case the layer keeps the fill it had.

### Publishing as a website

**File ▸ Publish as website…** makes a website from the frames of the current page, with a preview.

- **Pages.** Each frame starts as a page of its own, in reading order; the first (where the prototype starts, if it has a flow) is the home page. Give each page a **Title** and an **Address**, or choose **Make home page**. Under **Frames**, choose the page each frame is on, **New page** or **Not on the website**. These choices are kept in the file and can be undone.
- **Phones and computers.** Put frames of different widths on one page and each window shows the one that suits it. Frames called “About – Desktop” and “About – Mobile” are put together from the start. Between those widths, Auto Layout, constraints and Fill sizes do in the browser what they do in the editor.
- **Links.** Prototype clicks that open another frame, a web address, scroll to a layer or go back become links. Text keeps its links.
- **Hover and press.** An instance that changes to another variant **While hovering** or **While pressing** does so on the website, also when it is reached with the keyboard. Smart Animate and Dissolve run there too.
- **Overlays.** **Open overlay**, **Swap overlay** and **Close overlay** work, with their position, background and **Close when clicking outside**. Escape always closes one. The keyboard stays in an open overlay and goes back to where it was. A frame that is only opened as an overlay is not a page of its own.
- **Animations.** The timeline of a page's frame plays when the page opens; that of a frame further down plays when it is scrolled into view. Visitors whose computer asks for less motion see where it ends instead.
- **Content.** Under **Content**, a collection holds items such as blog posts, each with a title, an address, a date, a picture and text. Choose **A page for each item of…** at a page to make its frame the template of every item’s page. To list the items, select a layer in an Auto Layout frame before you open the window, then choose **Repeat … for …**: each copy opens the item’s page. Choose what each text and picture shows; layers called Title, Date, Text or Picture are set for you.
- **Download ZIP** saves the website as plain files (HTML, one stylesheet, pictures and fonts). Unpack them on any web host; nothing else is needed.
- **Publish** puts the website of a shared file on your Evora server, at an address like `https://evora.example.com/site/my-studio/`. Anyone who has the address can see it, without an account. Later changes show when you choose **Publish changes**; **Unpublish** takes it down. A file has one website. Publishing takes an account and the right to edit the file.
- **Domain.** Where the server allows it, a published website can have a domain of its own. Type it, choose **Use domain**, add the TXT record shown where you manage the domain, point the domain at the server, and choose **Check domain**.

At the width a frame was designed at, the page looks as it does on the canvas. Text is real text; what a web page cannot draw (some fills, effects, masks and shapes) becomes a picture. [Code layers](#code-layers) run on the website. **Differences from the design** lists what was left out, such as variables changed by clicks. A font that is only installed on your computer is not given away with the website: upload it to the file (see [Text](#text)) to include it, and check that its licence allows use on the web.

---

## Pages, sections and thumbnails

- **Reorder pages** by dragging them in the Pages list (or **Move up**/**Move down** in the page menu).
- **Dividers:** right-click a page ▸ **Add divider below**. A divider is an empty page named only with dashes (`---`), as in Figma.
- **Move to page:** right-click layers ▸ **Move to page ▸ *page***, or right-click a page ▸ **Move selection to this page**. They keep their place on the canvas.
- **Sections:** a section is a named area that organises the canvas: it never clips, can hold other sections, and is never inside a frame. Pick the **Section** tool (**Shift+S**) and drag, or click for one of a usual size: the layers that lie wholly inside it go into it. With layers selected on a page, **Shift+S** puts a section round them instead (also **Object ▸ Wrap in section**). Drag a layer wholly into a section to put it in, and off it to take it out; making a section larger takes in the layers it then covers. Its name stands on a tag at its top left; double-click it to rename the section (this works for the names of frames too). **Ungroup** (**Ctrl+Shift+G**) deletes the section only, keeping what is in it. Sections in `.fig` files made by Figma open as sections, and Evora writes them to `.fig` as sections.
- **Thumbnails:** the file browser shows a picture of each file you have opened on this device: its first page, or the frame chosen with **Set as thumbnail** (layer menu or **File** menu; **Use first page as thumbnail** goes back).

## Working together

Working together needs an Evora **collaboration server**. Anyone can run one, for free. In the browser, it is the server the app is served from. In the desktop app, you choose it under **File ▸ Collaboration…** (see [Collaboration settings](#collaboration-settings)).

### Accounts

On the file browser, choose **Sign in**. (Where there is no team server to sign in to, Evora says how to set one up instead.) The dialog has two tabs, **Sign in** and **Create account**. An account has a name, an email and a password of at least 8 characters. Once you are signed in, your avatar opens the account menu, with **Change name…**, **Profile picture…**, **Email settings…**, **Access tokens…**, **Change password…**, **Sign out**, **Sign out everywhere…** and **Delete account…**. (A guest's menu has **Sign in…** and **Create an account…**.)

**Continue with Google** appears in these dialogs when the server's owner has set it up (see the [self-hosting guide](self-hosting.md#continue-with-google)). In the desktop app it opens your browser to sign in with Google, then brings you back to Evora; your browser may ask whether to open Evora. It needs the team server at its public https address.

**Your picture.** **Profile picture…** puts a picture where your initials are: beside your name in files, comments, Share, workspace members and the Community. Choose a picture, drag it (or use the arrow keys) and zoom until the circle shows what you want, then **Save**. It is made small on your device before it is sent, without the place or camera that a photo may name. People in a file with you see it at once. **Remove picture** brings your initials back. The team server must be version 2.0 or later.

**Your password.** **Change password…** asks for the current one and signs out every other device. **Sign out everywhere…** ends every sign-in, this one too. If you forgot your password, choose **Forgot your password?** in the **Sign in** dialog. A server that sends email sends you a link that works once, for one hour (the answer is the same whether or not there is an account with that address). On a server that does not, ask the person who runs it: they can make you a one-time link (see the [self-hosting guide](self-hosting.md#forgotten-passwords)).

**Deleting your account** asks for your password and cannot be undone. The dialog lists what goes:

- Workspaces that only you are in are deleted, with every file in them.
- A workspace with other people in it is never deleted this way. If you are its only owner, make someone else an owner first, or delete the workspace yourself; until then the account cannot be deleted.
- Files you made in other people's workspaces stay there and belong to an owner of the workspace. Your comments stay, by "Someone".
- What you published in the Community, your access tokens and your invite links go. Files on your device are not touched.

### Access tokens, the developer API and webhooks

**Access tokens…** in the account menu makes personal access tokens for the server's developer API, which scripts and other services use to read your shared files as JSON, get pictures of layers (PNG, SVG or PDF), read and post comments, list versions, and set up **webhooks** that tell another service when a file changes, gets a comment, a named version or a new library version. Give the token a name, choose **Read** or **Read and write** (write also posts comments and manages webhooks) and when it expires, then **Make token**. Copy it at once: it is shown only this once. The list shows each token's last four characters and when it was last used; **Revoke** ends it at once. A token can do only what your account can, and only through the developer API. How to use it: [Developer API](api.md#developer-api-personal-access-tokens) and [Webhooks](api.md#webhooks).

### Workspaces and roles

When you are signed in, the file browser has a rail with **Recents**, **Favorites**, **Files on this device**, **Shared with me**, **Community** and your **Workspaces**. Choose **New workspace** to make one.

A workspace holds shared files and projects. Invite people by email, or with an **Invite link** ("Anyone who opens it and signs in joins the workspace with this role"). Every seat is free.

**New invite link** makes a link that works for 1, 7 or 30 days, or with no end, and ends every link made before it. **End it now** stops the link without making another. An invitation by email that nobody has taken up yet can be taken back with the **×** beside it, in **Members** and in a file's **Share** dialog.

| Role | What they can do |
|---|---|
| **Owner** | Everything, including managing people and deleting files. |
| **Can edit** | Change the design, and invite people (but not make owners). |
| **Can view** | Look and comment, but not change the design. |

**Email.** When the server's owner has given it a mail server (see the [self-hosting guide](self-hosting.md#sending-email)), Evora emails invitations, @mentions, branches you are asked to review and the answers to reviews you asked for, and asks each person to confirm their address with a link (a notice with **Resend** shows until it is confirmed). An email invitation is then taken up only by an account that has confirmed that address. You can turn the emails about mentions and reviews off from the account menu. Without a mail server, no email is sent: an email invitation waits until someone signs up with that address, and addresses are not confirmed, so it goes to whoever signs up with it first. Invite links work at once either way.

### Sharing and links

Choose **Share** at the top of the right sidebar.

- **A file on this device:** choose a workspace (or **A new workspace for it**) and **Share this file**. It becomes a shared file.
- **A shared file:** see **People with access** and change their roles. People who have access through the workspace are listed by name, and so are guests who are in the file now. Under **Who can open the link**, choose:
  - **No one**: only the people invited can open it.
  - **Anyone with the link can view**: they can look and comment, also without an account.
  - **Anyone with the link can edit**: they can change the design, also without an account.

Choose **Copy link** to copy it. Someone without an account who opens the link is asked for a name to show on their cursor and comments.

People who may only view see a **View only** badge in the file header, and only the Move and Hand tools. The Design panel shows them values to read, not to change; **Export** stays usable.

If your access is taken away while the file is open, a message covers it. Changes you had made that were not saved yet are kept on this device. When you are given access again the file comes back by itself, usually within half a minute (at once when you come back to the window), and those changes are sent if you can edit. If you can only view a file from now on, a message says how many of your last changes could not be saved.

**Sharing controls** (owners and editors, under the link in the Share dialog; free for every file):

- **The link opens: The prototype only.** People who open the link see the prototype, not the file (they can still comment). Only the pages the prototype can reach, and what those use, are sent to them, without notes or other people’s comments. People invited to the file are not limited.
- **Password.** Type one and choose **Set**: whoever opens the link gives it once. **Change** asks everyone again; **Remove** takes it away. Wrong passwords are limited (10 per person in 15 minutes).
- **Link expires.** Pick a date and time; after it the link opens nothing (and people who had it open only through the link are disconnected). **Never** takes the date away.
- **Viewers can't copy, export or use Dev Mode.** For viewers of the file, copying, **Copy as**, **Export**, the Export sections, saving a copy and the **Inspect** tab are off, and the server refuses them the developer API and duplicating.
- **Embed.** Choose **Only these sites** (one address per line, like `https://blog.example.com`, then **Save sites**) or **Any site**, pick **Prototype** or **File**, and **Copy embed code**: an `<iframe>` of `/embed/<id>`. Only the sites allowed can show it; an embed opens for whom the link lets in, and its visitors join as guests.
- **Requests for access.** Someone signed in who opens a file they cannot open can **Request access** (to view or edit, with a note). Owners get a notification; the request is listed in the Share dialog with **Grant** (with the role you choose) and **Deny**, and the person asking is told.
- **Transfer ownership** (owners): choose a person who is in the file or its workspace, **Transfer**, then **Yes, transfer**. They become the owner; you stay as an editor.

Opening a link that needs a password shows a **Password** field; an expired link says so.

### Live editing

Shared files open at an address like `#/doc/<id>`. Everyone's changes reach everyone else as they are made.

- The avatars at the top of the right sidebar show who is in the file. Click one to **follow** that person's view. **Stop following**, or press **Escape**, to stop.
- You see other people's cursors and selections on the canvas.
- Undo and redo undo only your own changes. A property that someone else has changed since keeps their value.

The file header shows the connection: **Synced**, **Saving…**, **Connecting…**, **Offline** (with the number of changes waiting) or **No access**.

**Typing in the same text.** Two or more people can type in one text at the same time, also after working offline: everyone's letters are kept, your cursor stays where you are typing, and undo takes out only your own letters. Two things cannot be merged. When two people replace the same word, both new words are kept, side by side, for you to choose from. When two people give the same letters a different style, one of the styles wins. This needs a server of version 2.0 or later; with an older one, the last whole version of the text wins.

**Spotlight.** Choose **Spotlight me** beside the avatars to have everyone follow your view. Others see a notice and follow you after 3 seconds unless they choose **Not now** (they can **Rejoin** later). While you spotlight, a dashed ring shows how many people follow. Right-click an avatar for **Ask *name* to spotlight**; they see your request with a **Spotlight me** button.

**Cursor chat.** Press **/** over the canvas and type: others see your words beside your cursor as you type (up to 52 characters). **Enter** starts a new message, **Escape** clears it or closes the chat. Messages fade 5 seconds after they last changed. Right-click an avatar ▸ **Hide other people's cursors** to hide them (remembered on this device).

**Who is where.** The Pages list shows the avatars of people on each page.

**Links to a place.** **Edit ▸ Copy link to selection** (**Ctrl+L**, also in the layer menu) copies a link that opens the file with those layers selected and in view; with nothing selected, it links to the page. Right-click a page ▸ **Copy link to page**. Links look like `#/doc/<id>/node/<layer>` and `#/doc/<id>/page/<page>`.

### Audio calls

Talk with the people in a shared file without leaving it. Choose **Start call** (the microphone beside the avatars at the top of the right sidebar). The others see **Join call** with the number of people in it, and join with one click. Anyone who may open the file can join, guests too, but not people with a link that opens only the prototype.

- **The call bar**, at the top left of the canvas, shows who is in the call. A green ring round an avatar means that person is speaking; a crossed-out microphone means they are muted.
- **Mute** with the microphone button or **Ctrl+Shift+M** (⌘⇧M on a Mac), which also works while you type.
- The arrow beside it opens **Call settings**: which **Microphone** and **Speaker** to use, and **Join calls muted**. They are remembered on this device.
- **Leave** ends the call for you. So does closing the file, going to another file's tab, or closing the window. Evora lets go of the microphone at once, and never asks for it before you start or join a call.
- A call has room for 8 people. Each person's sound goes straight to every other person, so each more is more work for everyone's connection.
- If the connection to the server is lost for a moment, the sound goes on. After reloading the page, join again.

**What others can learn.** You are connected directly to each person in the call, so they can find out your network (IP) address, and you theirs. The sound is encrypted, does not pass through the Evora server, and is not recorded. Evora tells you this before your first call.

**When you cannot hear someone.** Two people on different networks cannot always connect directly. Evora then names whom you cannot hear, and keeps trying. Being on the same network helps, or the person who runs the server can [set up help for calls](self-hosting.md#audio-calls). In a browser, calls need Evora at an `https://` address (or `localhost`); the desktop app has no such limit.

**Switching calls off.** An owner of the file can switch off **Audio calls in this file** in the **Share** dialog. That ends a call that is on.

### Comments

Comments belong to shared files. Press **C** (or the comment button in the tool dock) and click the canvas to pin a comment. Type **@** to mention someone. Others can reply. **Resolve** closes a thread and **Reopen** opens it again. The **Comments** tab lists threads, **Open** or **Resolved**.

- **Reactions:** hover a comment and choose **+🙂** to react; click a reaction to add or take back yours. In a comment, `:rocket:`-style shortcodes become emoji.
- **Unread:** threads with comments you have not seen have a blue dot (and a blue ring on their pin). Opening a thread reads it; **Mark as unread** is in the thread's **⋯** menu and on each row of the Comments tab.
- **Find:** the Comments tab has a search box, a sort (**Newest activity**, **Oldest first**, **Unread first**, **Position on canvas**) and a filter (**All threads**, **Only yours**, **This page**).
- **Move a pin:** drag it. Dropped on a layer, the comment attaches to that layer. Only its author or an editor can move it.
- **Shift+C** hides or shows comment pins. Zoomed out below 50%, nearby pins gather into a numbered cluster; click it to zoom in.
- **Copy link** (the link button in a thread, or on a row) copies a link that opens that comment.

The bell on the file browser, and beside your avatar in the editor, shows your **Notifications**: mentions, replies and invitations.

### Branches and version history extras

- In the history panel, right-click a version ▸ **Duplicate as new file** makes a new file in the workspace from it. Long histories load 100 versions at a time; **Show older versions** reads more.
- Publishing a library records a named version ("Published library version *N*").
- A branch can be **Archived** without merging (from its banner): it is kept, view only, and **Restore branch** opens it again. The branch list has **Active**, **Archived** and **Yours** tabs. The banner says **main has updates** when main has changed since the branch last took it in.

### Offline

Files on this device always work offline. A shared file you have opened before also opens offline from what this device last held. Changes you make offline wait (the header says "Offline — *N* changes waiting") and are sent and merged when the connection is back.

---

## Plugins and widgets

Plugins add commands to Evora. Widgets are live, clickable objects on the canvas. Both are installed on this device and are available in every file on it.

### Installing safely

Open **Main menu ▸ Plugins ▸ Manage plugins…**. The **Installed** tab has **Install from file…**, which takes a `.evora-plugin` file. The **Browse** tab lists the plugin directory on your collaboration server.

Before anything is installed, a dialog shows what the plugin asks to do. Install only what you trust, and only with permissions that make sense for it.

### Permissions

| Permission | What it allows |
|---|---|
| `read` | Read the current file: its pages, layers, selection, components, styles and variables |
| `write` | Change the current file: create, edit and delete layers, styles and variables |
| `export` | Export layers as pictures, SVG or PDF |
| `ui` | Show a window of its own |
| `storage` | Keep its own data on this device |

Plugins run apart from Evora and your other files, with no access to the network unless their manifest names the https addresses they may reach, which are shown before you install them (and nothing else can be reached). They can do only what their permissions allow. A plugin without `write` cannot change your file, and no plugin can change a file you may only view.

### Running plugins

Installed, enabled plugins appear in **Main menu ▸ Plugins**. Codegen plugins (with no commands of their own) are not in this menu: their languages are in Inspect's language menu (see [Code](#code)). **Run last plugin** (**Ctrl+Alt+P**) runs the last one again. Each change a plugin makes is one undo step (a plugin can group several changes into one step), and on a shared file everyone sees the result.

### Widgets

Insert a widget from **Main menu ▸ Plugins ▸ Widgets**. Clicking a widget runs its action. The new state is one undo step, and everyone in a shared file sees it.

### The plugin manager

In **Manage plugins…**, each installed plugin has:

- **Run**, and a switch to enable or disable it.
- Its permissions, its **Stored data** (if it uses `storage`) and its **Console**, where its messages and errors appear.
- **Uninstall**, and **Publish to directory** when you are signed in.

The **Development** tab loads a plugin from its files (`manifest.json`, its code and its window's HTML) and reloads it after each change. The [plugin guide](../plugins/PLUGINS.md) explains how to write one.

### Plugins written for Figma

Many plugins written for Figma run in Evora unchanged. In **Manage plugins… ▸ Installed**, choose **Import Figma plugin…** and pick the plugin's `manifest.json`, `code.js` and `ui.html` together (the **Development** tab loads them the same way, with **Reload**). The install dialog shows the same permissions as for any plugin: such a plugin asks to read and change the file, export, keep its data on this device and, with a window, show one. Its network access is Evora's allowlist: the https addresses its manifest names; a plugin that asks for any address ("*") gets none, and the import says so.

Its menu commands appear under **Main menu ▸ Plugins** and in the Actions menu (Ctrl+K). A command with parameters (Figma's quick actions) first asks for them one at a time, with the plugin's suggestions as you type; Enter takes a suggestion, Esc stops the plugin. Buttons a plugin leaves on layers (Figma's relaunch buttons) appear in the Design panel under **Plugins** when those layers are selected. Everything one run of such a plugin changes is one undo step.

Not everything in Figma's plugin API exists in Evora: a plugin that uses such a part (team libraries, FigJam objects, payments, prototype interactions, …) gets an error saying so in its console. Figma widgets do not run.


Limits: a plugin stuck in an endless loop can freeze its tab. A plugin's errors appear only in its console.

---

## Finding commands, views and accessibility

**Actions menu.** Press **Ctrl+K** (⌘K) and type: every command, plugin command, component of the file (**Insert …** places an instance, **Go to …** shows the main component) and page can be found, even by a few letters (`ztf` finds *Zoom to fit*) or another name (*wireframe* finds Outline mode). Up and Down move, Enter runs, Esc closes. The five you used last come first.

**Selecting.** Edit ▸ **Select matching layers** (Ctrl+Alt+A) selects every layer on the page of the same kind that looks the same (fills, strokes, effects, text style), wherever it is and whatever its size. **Select all with same fill / stroke / effect / font / instance**, **Select inverse** (Ctrl+Shift+A) and **Select all frames** are beside it. **Paste to replace** (Ctrl+Shift+R) puts what you copied in place of each selected layer. Object ▸ **Rasterize selection** turns layers into a picture (at 2x).

**Views.** **Show / hide UI** (Ctrl+\\) leaves only the canvas. **Outline mode** (Ctrl+Shift+Y) draws every layer as a thin line, so hidden and overlapped layers can be found. **Play videos on canvas** and **Preview videos on hover** play videos and animated GIFs on the canvas (see [Videos and GIFs](#images)). View ▸ **Simulate protanopia, deuteranopia, tritanopia or achromatopsia** shows the canvas as people with those colour-vision deficiencies see it; the design is not changed, and the editor's own marks are not filtered.

**Contrast.** The colour picker shows the contrast of the colour against what is under the selected layer: the WCAG 2 ratio with AA and AAA verdicts (for normal text, large text or graphics, chosen automatically from the layer), and the APCA Lc proposed for WCAG 3. The backdrop is worked out from the solid fills under the layer; type another colour to check against it. When it fails, **Fix for AA** or **Fix for AAA** changes only the colour's lightness (in OKLCH), keeping its hue. The colour is also shown in OKLCH.

**Theme.** View ▸ **Follow system theme** switches between light and dark with your operating system. **Enhanced contrast** makes lines, secondary text, focus rings and the selection colours on the canvas stronger; it comes on by itself when the system asks for more contrast. Selection colours on the canvas follow the theme.

**Language.** View ▸ **Language…**, or the button with the language's letters in the file browser, chooses the language of the interface: English, German, Spanish, French, Italian, Brazilian Portuguese, Japanese, Korean or Simplified Chinese. Evora saves your work and reloads. The choice is kept on this device and changes nothing in your files: names of new layers and pages are the same in every language. In the desktop app the menus and dialogs change too. The names in this guide are the English ones. Texts without a translation are shown in English.

---

## Community

The Community is a library of free files, templates, UI kits, component libraries, icon libraries, plugins and widgets. Open it from the file browser (**Community**).

A collection comes with Evora, marked **Included with Evora**. It needs no server and no account, and in the desktop app no internet connection. When a collaboration server is set, what people publish there comes first and the collection follows. After it comes the **public list**: what people offer to everyone who uses Evora.

### The public list

Entries marked **Public list** were made by other people and sent in on GitHub, where a person looks at each before it is listed. Each shows the name its maker chose; its page also shows their GitHub name and **Report on GitHub…**. Before a plugin from the list is installed, Evora says that someone else wrote it, and what it asks for: install it only if you trust it with that.

Evora reads the list from GitHub (`raw.githubusercontent.com`) only when you open the Community or **Manage plugins…** ▸ **Browse**. GitHub then sees your internet address, as any website does; Evora sends nothing about you or your files. The list is kept for when you are offline. Turn it off, on this device, with the checkbox at the bottom of the Community. The owner of a server can turn it off for everyone there.

### Publishing

**To everyone, on the public list.** From a file's menu in the file browser, choose **Publish to Community…**; with a server, then **Everyone, on the public list…**. For a plugin, use **Publish to Community…** in its settings in **Manage plugins…** ▸ **Installed**. You need a free GitHub account, and no server.

1. Fill in the title, type, description, tags, the name to show and the licence, and confirm that anyone may see and use it.
2. Choose **Save .zip and open GitHub**. Evora saves one .zip and opens a form in your browser. It sends nothing itself.
3. Drop the .zip on the form and submit it.

A check says on that page what is in the .zip, and then a person looks at it. The page and the .zip on it are public from the moment you submit them, also if the entry is not listed. The whole file goes along: every page, hidden layers, images and embedded fonts. Comments and earlier versions do not. To change an entry, publish again and put the new .zip in place of the old one on the same page; to take it off, ask there. A file you want to share only with some people is better sent to them: **Save file to share…**.

**On your server.** Choose **Publish to Community…** in the file's menu. Publishing needs a free account. Fill in:

- **Title**, **Type** (Design file, Template, UI kit, Component library or Icon library), **Description** and **Tags**.
- A cover is drawn from the file's first page.

A copy of the file as it is now is published. Later edits change nothing until you publish again. Publishing again from the same file adds a new version, with **What changed in this version**.

### Finding

The **Files & templates** tab has search, a **Type** filter, tags, and sorting by **Newest** or **Most duplicated** (**Recommended**, without a server). The **Plugins & widgets** tab has search, a choice of plugins or widgets, sorting, and **Install**, which first shows what the plugin asks to do. Once installed, it is in every file, under **Plugins** in the main menu. The same list is in **Manage plugins…** ▸ **Browse**.

### Duplicating

On a resource's page:

- **Duplicate** copies it into a workspace (you need an account, and for the files that come with Evora it shows once you are signed in).
- **Open a copy on this device** works without an account.

**Your resources** lists what you have published, with **Unpublish…**. Copies people already made stay theirs.

Limits: a copy keeps the source file's name, not the resource's title.

---

## Projects, favourites, recents, search and trash

### Folders on this device

Choose **New folder…** in the rail, under **Files on this device**. Drag files onto a folder, or choose **Move to folder…** in a file's menu. A new or imported file goes into the folder that is open. **Files on this device** lists every file, whatever folder it is in. The **⋯** button beside an open folder's name has **Rename folder…** and **Delete folder…** (its files are kept).

### Several files at once

In **Files on this device** and in folders, point at a file and click its box, or **Ctrl**-click files (**Cmd** on a Mac); **Shift**-click takes everything in between, and **Ctrl+A** every file listed. The bar at the bottom has **Duplicate**, **Add to favorites**, **Move to folder…** and **Move to trash** (or press **Delete**). **Escape** lets them go.

### Projects

Inside a workspace, choose **New project…** to group files. A project's menu has **Rename project…** and **Delete project…** (its files move to the workspace itself). A shared file's menu has **Move to…**, to move it to another project or workspace.

### Favourites and recents

Choose **Add to favorites** in a file's menu. A star then marks the file, and **Favorites** lists it. **Recents** lists the files you opened last. For shared files these are kept on the server. For files on this device they are kept on this device.

Recents of shared files are recorded when you open them from the file browser, not from a direct link.

### Search, sort and views

**Search files** at the top of the file browser searches both your local and your shared files. Above the files, you can **Filter files**, sort by **Last edited**, **Date created** or **Alphabetical**, and switch between **Grid view** and **List view**.

### Trash

Deleting a **shared** file (only an owner can) moves it to its workspace's **Trash**. Nobody can open it there, and anyone who has it open is disconnected. From the trash you can **Restore** it or **Delete forever…**. Files are deleted for good after 30 days.

A file **on this device** goes to the **Trash** in the rail, under **Files on this device** (**Move to trash** in its menu; **Undo** takes it back at once). **Restore** puts it back in the folder it was in. **Delete forever…** and **Empty trash…** cannot be undone. Files are deleted for good after 30 days, except one that was changed after it went to the trash, which leaves it instead.

---

## Desktop app specifics

### Open and save

The desktop app adds a native **File** menu with **New design file**, **New window** (**Ctrl+Shift+N**), **Open…** (**Ctrl+O**), **Open recent**, **Save** (**Ctrl+S**), **Save as…** (**Ctrl+Shift+S**), **Save a copy as .fig…**, **Save a copy as .sketch…** and **Import file…**. **Open…** also opens `.sketch` files.
The desktop app adds a native **File** menu with **New design file**, **New file in a tab** (**Ctrl+T**), **Close tab** (**Ctrl+W**), **Close window** (**Ctrl+Shift+W**), **New window** (**Ctrl+Shift+N**), **Open…** (**Ctrl+O**), **Open recent**, **Save** (**Ctrl+S**), **Save as…** (**Ctrl+Shift+S**) and **Save a copy as .fig…**.

**Open…** lists Evora, Figma, SVG and PDF files. A PDF opens as a new file, one frame a page (asking for its password if it has one). Files can also reach the app by double-click (the installers register `.evora`, `.opendesign` and `.fig`), by dropping them on the window, or from the system's recent documents.

How saving works:

- The editor always works on a file in the app's library and saves it there automatically.
- A `.evora` file opened from disk is **linked** to its path. **Save** writes it back there. The window title shows **•** while the file on disk is behind.
- `.opendesign`, `.fig`, `.svg` and `.pdf` files open as new, unlinked files. **Save** asks where to write a `.evora` file.
- `.opendesign`, `.fig`, `.sketch` and `.svg` files open as new, unlinked files. **Save** asks where to write a `.evora` file.
- **Save a copy as .fig…** writes a Figma file and lists what it cannot hold.
- **Save a copy as .sketch…** writes a Sketch file and lists what it cannot hold. In a browser the same is **File ▸ Save a copy as .sketch…**, **Sketch (.sketch)** in **Save a copy to disk**, and **Save as .sketch** in **File ▸ Export…**.

**Saving as .sketch.** The file follows Sketch's published open file format (document version 146). Top-level frames become artboards; components become symbols (components inside other frames, and the variants of a component set, named "Set/Variant", are written beside the page's content, with an instance where a nested one was); instances keep their text, swap and picture overrides; a frame inside a frame becomes a group with a "Background" rectangle that clips; Auto Layout rows and columns become smart layout; paint and effect styles become layer styles, text styles become text styles, colour variables become colour variables (swatches) with their first mode's value; vectors with several paths become combined shapes. What Sketch cannot hold (noise, texture and glass effects, pattern and shader fills, grid layouts, variable modes, interactions other than click-to-navigate and back, and so on) is listed. Not yet checked by opening the result in Sketch itself.

The **Window** menu lists the window's tabs (the active one ticked, **Ctrl+1** to **Ctrl+9**), with **Next tab** (**Ctrl+Tab**) and **Previous tab** (**Ctrl+Shift+Tab**). The window's title, the menus' commands and an AI agent working through Evora's MCP server all follow the active tab; with the home tab in front, no design is open for them. The first window restores the tabs open when the app was last closed; a new window starts with only the home tab.

When you close the active tab and its linked file has unsaved changes, the app asks the same as when closing a window. A tab in the background is closed without asking: its changes stay in the app's library.

When you close a window with unsaved changes to a linked file, the app asks: **Save**, **Don't save** (the changes stay in the app's library, and the file on disk keeps its last saved version) or **Cancel**.

### Recovery

While a linked file has unsaved changes, the app keeps a recovery copy. If the app closes unexpectedly, the next start asks "Evora closed unexpectedly. Recover …?" with **Recover** or **Discard**.

If the window crashes or stops responding, the app offers to **Reload** it. Your file comes back from what was saved automatically.

The window's place and size are remembered.

### Collaboration settings

Choose **File ▸ Collaboration…** (on macOS, **Evora ▸ Collaboration…**).

- **Collaboration server**: type the server's address (for example `http://192.168.1.20:8787`) and choose **Connect**. **Use this computer only** goes back to working without a server. Changing this reloads the windows after saving them.

### Hosting a team server

In the same dialog, **Host a team server from this computer** runs Evora's server on your computer for people on your network.

1. Choose a **Port** (8787 by default) and whether to **Use it in this app**.
2. Choose **Start the server**.
3. The dialog lists the addresses others use, in a browser or in their own Evora app.

The server runs while Evora is open, and stops when you quit. Its accounts and files are kept in the app's data folder (the dialog shows where). Your system's firewall may ask whether Evora may accept connections. For a server that runs all the time, see the [self-hosting guide](self-hosting.md).

### Updates

An installed app checks for updates when it starts, and from **Help ▸ Check for updates…** (on macOS, **Evora ▸ Check for updates…**). It downloads in the background and offers **Restart to update** or **Later**. If you choose later, the update is installed when you quit.

- The portable Windows build does not update itself.
- On macOS, unsigned builds can find and download an update but cannot install it. The app offers the releases page instead.
- Updates have not been tried end to end yet, since no release has been published.

### Other menu items

**View ▸ Full screen** (**F11**; **Ctrl+Cmd+F** on macOS). **Help** has **Evora on GitHub**, **Report a problem**, **Show the app's data folder** and **Reload window**.

---

## Keyboard shortcuts

These are the shortcuts of Evora's command table, the same table the menus and **Help ▸ Keyboard shortcuts** are built from. On a Mac, **Cmd** works wherever the table says **Ctrl**.

> This table was generated from the command table in `src/state/commands.ts` (labels, shortcuts and groups) and the main menu's layout in `src/ui/editor/menus.ts`. Keep it in step with those files when commands change.

<!-- shortcuts:begin -->
| Group | Command | Shortcut | Where else to find it |
|---|---|---|---|
| Tools | Move | `V` | Tool dock |
| Tools | Scale | `K` | Tool dock |
| Tools | Hand | `H` | Tool dock |
| Tools | Frame | `F` | Tool dock |
| Tools | Section | `Shift+S` | Tool dock |
| Tools | Rectangle | `R` | Tool dock |
| Tools | Ellipse | `O` | Tool dock |
| Tools | Line | `L` | Tool dock |
| Tools | Arrow | `Shift+L` | Tool dock |
| Tools | Text | `T` | Tool dock |
| Tools | Pen | `P` | Tool dock |
| Tools | Pencil | `Shift+P` | Tool dock |
| Tools | Paint bucket | `Shift+B` | Tool dock |
| Tools | Eraser | `E` | Tool dock |
| Tools | Knife | `X` | Tool dock |
| Tools | Comment | `C` | Tool dock |
| Tools (whiteboards) | Sticky note | `S` | Tool dock |
| Tools (whiteboards) | Rectangle with text | `R` | Tool dock |
| Tools (whiteboards) | Ellipse with text | `O` | Tool dock |
| Tools (whiteboards) | Connector | `X` | Tool dock |
| Edit | Undo | `Ctrl+Z` | Main menu ▸ Edit |
| Edit | Redo | `Ctrl+Shift+Z` | Main menu ▸ Edit |
| Edit | Cut | `Ctrl+X` | Main menu ▸ Edit |
| Edit | Copy | `Ctrl+C` | Main menu ▸ Edit |
| Edit | Copy link to selection | `Ctrl+L` | Main menu ▸ Edit |
| Edit | Copy as PNG | `Ctrl+Shift+C` | Main menu ▸ Edit |
| Edit | Copy properties | `Ctrl+Alt+C` | Main menu ▸ Edit |
| Edit | Paste properties | `Ctrl+Alt+Shift+V` | Main menu ▸ Edit |
| Edit | Paste to replace | `Ctrl+Shift+R` | Main menu ▸ Edit |
| Edit | Paste over selection | `Ctrl+Shift+V` | Main menu ▸ Edit |
| Edit | Paste | `Ctrl+V` | Main menu ▸ Edit |
| Edit | Duplicate | `Ctrl+D` | Main menu ▸ Edit |
| Edit | Delete | `Delete` | Main menu ▸ Edit |
| Edit | Select all | `Ctrl+A` | Main menu ▸ Edit |
| Edit | Select inverse | `Ctrl+Shift+A` | Main menu ▸ Edit |
| Edit | Select matching layers | `Ctrl+Alt+A` | Main menu ▸ Edit |
| Edit | Deselect / cancel | `Esc` | Main menu ▸ Edit |
| Edit | Nudge left | `←` | Shortcut only |
| Edit | Nudge right | `→` | Shortcut only |
| Edit | Nudge up | `↑` | Shortcut only |
| Edit | Nudge down | `↓` | Shortcut only |
| Edit | Big nudge left | `Shift+←` | Shortcut only |
| Edit | Big nudge right | `Shift+→` | Shortcut only |
| Edit | Big nudge up | `Shift+↑` | Shortcut only |
| Edit | Big nudge down | `Shift+↓` | Shortcut only |
| Edit | Select parent | `Shift+Enter` | Main menu ▸ Edit |
| Edit | Select next layer | `Tab` | Main menu ▸ Edit |
| Edit | Select previous layer | `Shift+Tab` | Main menu ▸ Edit |
| Edit | Find and replace text | `Ctrl+F` | Shortcut only |
| Edit | Find layers | `Ctrl+Alt+F` | Main menu ▸ Edit |
| Object | Bring to front | `]` | Main menu ▸ Object |
| Object | Bring forward | `Ctrl+]` | Main menu ▸ Object |
| Object | Send backward | `Ctrl+[` | Main menu ▸ Object |
| Object | Send to back | `[` | Main menu ▸ Object |
| Object | Group selection | `Ctrl+G` | Main menu ▸ Object |
| Object | Ungroup | `Ctrl+Shift+G` | Main menu ▸ Object |
| Object | Frame selection | `Ctrl+Alt+G` | Main menu ▸ Object |
| Object | Resize to fit | `Ctrl+Alt+Shift+R` | Main menu ▸ Object |
| Object | Wrap in section | `Shift+S` | Main menu ▸ Object |
| Object | Create component | `Ctrl+Alt+K` | Main menu ▸ Object |
| Object | Go to component | `Ctrl+Alt+Shift+K` | Main menu ▸ Object |
| Object | Detach instance | `Ctrl+Alt+B` | Main menu ▸ Object |
| Object | Insert component… | `Shift+I` | Main menu ▸ Object |
| Object | Add Auto Layout | `Shift+A` | Main menu ▸ Object |
| Object | Remove Auto Layout | `Alt+Shift+A` | Main menu ▸ Object |
| Object | Suggest Auto Layout | `Ctrl+Alt+Shift+A` | Main menu ▸ Object |
| Object | Flatten to vector | `Ctrl+E` | Main menu ▸ Object |
| Object | Outline stroke | `Ctrl+Shift+O` | Main menu ▸ Object |
| View | Mute or unmute yourself in a call | `Ctrl+Shift+M` | Main menu ▸ View |
| Object | Use as mask | `Ctrl+Alt+M` | Main menu ▸ Object |
| Object | Union selection | `Ctrl+Alt+U` | Main menu ▸ Object |
| Object | Subtract selection | `Ctrl+Alt+S` | Main menu ▸ Object |
| Object | Intersect selection | `Ctrl+Alt+I` | Main menu ▸ Object |
| Object | Exclude selection | `Ctrl+Alt+X` | Main menu ▸ Object |
| Object | Flip horizontal | `Shift+H` | Main menu ▸ Object |
| Object | Flip vertical | `Shift+V` | Main menu ▸ Object |
| Object | Edit text or points | `Enter` | Main menu ▸ Object |
| Object | Join points | `Ctrl+J` | Main menu ▸ Object |
| Object | Rename | `Ctrl+R` | Main menu ▸ Object |
| Object | Show / hide | `Ctrl+Shift+H` | Main menu ▸ Object |
| Object | Lock / unlock | `Ctrl+Shift+L` | Main menu ▸ Object |
| Arrange | Align left | `Alt+A` | Main menu ▸ Arrange |
| Arrange | Align horizontal centres | `Alt+H` | Main menu ▸ Arrange |
| Arrange | Align right | `Alt+D` | Main menu ▸ Arrange |
| Arrange | Align top | `Alt+W` | Main menu ▸ Arrange |
| Arrange | Align vertical centres | `Alt+V` | Main menu ▸ Arrange |
| Arrange | Align bottom | `Alt+S` | Main menu ▸ Arrange |
| Arrange | Distribute horizontal spacing | `Ctrl+Alt+H` | Main menu ▸ Arrange |
| Arrange | Distribute vertical spacing | `Ctrl+Alt+V` | Main menu ▸ Arrange |
| Arrange | Tidy up | `Ctrl+Alt+Shift+T` | Main menu ▸ Arrange |
| View | Zoom in | `Ctrl++` | Main menu ▸ View |
| View | Zoom out | `Ctrl+-` | Main menu ▸ View |
| View | Zoom to fit | `Shift+1` | Main menu ▸ View |
| View | Zoom to selection | `Shift+2` | Main menu ▸ View |
| View | Zoom to 100% | `Shift+0` | Main menu ▸ View |
| View | Snap to objects | `Ctrl+Shift+'` | Main menu ▸ View |
| View | Snap to pixel grid | `Ctrl+Alt+'` | Main menu ▸ View |
| View | Present prototype | `Ctrl+Alt+Enter` | Main menu ▸ View |
| View | Prototype panel | `Shift+E` | Main menu ▸ View |
| View | Developer mode (Inspect) | `Shift+D` | Main menu ▸ View |
| View | Annotate selection | `Shift+T` | Main menu ▸ View |
| View | Measure (keep measurements) | `Shift+M` in Inspect | Main menu ▸ View |
| View | Open in focus view | | Main menu ▸ View |
| View | Rulers and guides | `Shift+R` | Main menu ▸ View |
| View | Show pixel grid | `Shift+'` | Main menu ▸ View |
| View | Show layout grids | `Shift+G` | Main menu ▸ View |
| View | Show / hide UI | `Ctrl+\` | Main menu ▸ View |
| View | Outline mode | `Ctrl+Shift+Y` | Main menu ▸ View |
| File | Save now | `Ctrl+S` | Main menu ▸ File |
| File | Save a copy to disk… | `Ctrl+Shift+S` | Main menu ▸ File |
| File | Place image or video… | `Ctrl+Shift+K` | Main menu ▸ File |
| File | Export… | `Ctrl+Shift+E` | Main menu ▸ File |
| Help | Actions… | `Ctrl+K` | Main menu ▸ Help |
| Help | Keyboard shortcuts | `Ctrl+/` | Main menu ▸ Help |
<!-- shortcuts:end -->

Some keys also have a second binding in the command table: **Redo** is also **Ctrl+Y**, **Delete** is also **Backspace**, **Zoom in** and **Zoom out** also work with **=** and **-** without Ctrl, and **Zoom to 100%** is also **Ctrl+0**.

### Other keys

These are handled outside the command table, so they are listed by hand.

| Where | Keys | What they do |
|---|---|---|
| Canvas | Space + drag, or the middle button | Pan |
| Canvas | Ctrl + wheel, or pinch | Zoom |
| Canvas | Wheel (Shift for sideways) | Scroll |
| Canvas | Double-click, or Ctrl + click | Select inside |
| Canvas | Shift + click | Add to selection |
| Canvas | Alt + drag | Duplicate while moving |
| Canvas | Shift while dragging | Constrain |
| Canvas | Alt while resizing or drawing | From the centre |
| Canvas | Hold Alt | Measure distances from the selection |
| Editing text | Ctrl+B, Ctrl+I, Ctrl+U | Bold, italic, underline |
| Editing text | Escape or Ctrl+Enter | Finish editing |
| Editor | Shift+Shift+S | Save to version history |
| Editor | Ctrl+Alt+P | Run last plugin |
| Prototype viewer | R | Restart |
| Desktop app | Ctrl+O | Open… |
| Desktop app | Ctrl+S / Ctrl+Shift+S | Save / Save as… (to disk) |
| Desktop app | Ctrl+Shift+N | New window |
| Tabs | Ctrl+T | New file in a new tab |
| Tabs | Ctrl+W | Close tab |
| Tabs | Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab |
| Tabs | Ctrl+1 … Ctrl+8, Ctrl+9 | Home and the tabs by place, the last tab |
| Desktop app | Ctrl+Shift+W | Close window |
| Desktop app | F11 (Ctrl+Cmd+F on macOS) | Full screen |

---

## Troubleshooting

### Unsigned installer warnings

The installers are not code-signed yet.

- **Windows**: SmartScreen warns about an unknown publisher. Choose **More info**, then **Run anyway**.
- **macOS**: Gatekeeper refuses to open the app at first. Allow it in **System Settings ▸ Privacy & Security**, or right-click the app and choose **Open**.

### The app's data folder

In the desktop app, **Help ▸ Show the app's data folder** opens it. It holds:

- `settings.json` (the app's settings, such as the collaboration server) and `window-state.json` (where the window was).
- `recent-files.json` and `disk-links.json` (which library files are linked to which files on disk).
- `recovery/`, the recovery copies of files with unsaved changes.
- `team-server/`, the data of a team server hosted from this computer.

The app's own browser storage, which holds your library of files, is kept there too. Do not delete this folder unless you have copies of your files on disk.

### "Memory is high — Evora reduced effects quality"

When Evora uses a lot of memory it keeps fewer canvas tiles and pictures, and if memory gets very high it also draws progressive blurs at lower quality and shows playing shader fills still; a small **Reduce memory** label shows at the bottom left of the canvas while this is on, and full quality comes back by itself once memory drops. To turn this off, or to set the memory budget yourself, see *Memory limiter* in `HANDOFF.md` (`evora.memGuard` and `evora.memLimit`).

### "This file is in the trash"

The shared file you opened was deleted and is in its workspace's trash. If you can restore it, choose **Go to the trash** and then **Restore**. It can be restored for 30 days after it was deleted. Otherwise, nobody can open it until someone who can edit its workspace restores it.

If the file was deleted while you had it open, you may see **No access** instead.

### "View only"

The **View only** badge in the file header means you cannot change this file. Hover over it to see why:

- "You can look and comment, but not change the design": your role is **Can view**, or the link gives view access. Ask an owner for edit access.
- "This branch has been merged into *main*; it can be viewed but not changed": the branch is archived. Open the main file instead.

### Where are my files?

- **In the browser**: in the browser's storage, for that browser profile and that address only. They are not in a folder you can browse. Use **File ▸ Save a copy to disk…** to keep a copy.
- **In the desktop app**: in the app's library, inside its data folder. Files you open from or save to disk are also on disk where you put them. **File ▸ Open recent** lists them.
- **Shared files**: on the collaboration server. A copy of what you last opened is kept on this device for offline use.

### Other messages

| Message | What to do |
|---|---|
| "This file had problems that were repaired when it was opened." | The file was damaged and has been fixed. Check the listed items. |
| "This file was saved by a newer version of Evora…" | Update Evora to open it. |
| **Figma file opened**, with a list | These parts of the `.fig` file could not be brought over. The rest of the file opens normally. |
| **Not saved** in the file header | Saving to this device failed. Hover over it for the reason, and save a copy to disk. |
| **Offline — *N* changes waiting** | Your changes are kept and will be sent when the connection is back. |
| "Evora's window stopped working." / "Evora is not responding." | Choose **Reload**. Your file comes back from what was saved automatically. |
| The Comment tool opens **Share**, saying comments are kept with shared files | Comments belong to shared files. Share the file first. |
