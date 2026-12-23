# Changelog

All notable changes to Evora are written down here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/): the version in `package.json` is the
app's version, and each release is the git tag `vX.Y.Z`.

Phases 1 to 9 were built and tested before there was a release pipeline, so
they have no version of their own; the first release, 0.1.0, contains all of
them together with Phase 10.

## [Unreleased]

## [2.2.0] - 2026-12-23

### Added

- Section tool (Shift+S): drag or click to draw a section. Layers wholly inside go into it, also when a section is made larger. With layers selected Shift+S wraps them, as before.
- Layers dragged wholly into a section go in, and out when dragged off. Sections are not dropped into frames, on the canvas or in the layers panel.
- A section's name stands on a tag, readable at every zoom. Double-click the name of a section or a frame on the canvas to rename it. Frames in sections show their names too, and what is in a section is picked as though it were on the page.
- "+" buttons beside a selected frame or component add a copy at the usual gap; for a component set or a variant, a new variant.
- Hold Ctrl (Cmd) while moving, resizing or drawing to pause snapping.
- Pixel grid from 400% zoom (View > Show pixel grid, Shift+').
- Create multiple components, and Create component set from any layers.
- Evenly spaced layers show a bar in each gap that changes all gaps, and a dot on each layer to swap places.
- The arrow keys in number fields step by the nudge amounts.
- Screen reader support for the canvas: layers are read with name, kind, position, state and text. View > Screen reader support, or Ctrl+Alt+Z. The desktop app is meant to switch it on by itself when it detects a screen reader.
- With it on, Tab, Shift+Tab, Enter, Shift+Enter and the tree move the focus on the canvas; the canvas scrolls to the layer and shows a ring. Evora says what was selected, moved, resized, deleted, undone, zoomed, and who joined or left.
- Prototypes and slide shows can be read in order and used from the keyboard; overlays take and return the focus.
- Published websites have a main landmark, headings and names on links that are only a drawing.
- Dialogs keep and return the focus, menus and tabs follow the arrow keys, comment pins are reachable from the keyboard, small grey text has more contrast.
- Text can animate by letter, word or line on the timeline, with a delay between the parts and an order: forward, backward, from the centre, or random (always the same). Emoji, accents, Arabic, Devanagari and right-to-left text stay whole, and kerning and line breaks stay as in the still text. It shows in prototypes, slide shows, videos, GIFs, animated SVG, Lottie, code and published websites.
- Blur can be animated on the timeline.
- Sound on the timeline: MP3, WAV, OGG, M4A and FLAC files with a waveform, moved and trimmed by dragging, with volume, mute, fades and loop. It plays in the Timeline, while dragging the playhead, in prototypes and in slide shows (with a mute button), and is in exported MP4 and WebM videos. Formats without sound say that it was left out.
- Code layers can hold a React component: written in TSX with hooks, run on the canvas, in prototypes and on published websites. Mistakes are shown with their line. Nothing is loaded from the internet, and the sandbox is as strict as before.
- A React component's props (text, number, switch, colour, choice) are fields in the Design tab. They can differ in each instance, come from a variable, and change the component while it runs.
- Save as React: a frame or component becomes `.tsx` files with typed props for its variants and component properties, a file for each component in it, a CSS file or Tailwind classes, and its pictures as files. In the Export section, in Inspect under Assets, and through the MCP server (`export_code` with `language: "react"`).
- Inspect has a search across the whole file: layers, components, styles, variables, annotations and frames marked ready. Choosing a result goes to it; a style or variable shows its values and the layers that use it.
- Inspect lists the icons in a frame or component, one row per different icon with how often it is used. Copy one as SVG, save it as SVG or PNG, or save all as a ZIP.
- The picture behind an image fill can be downloaded as it was put in, in its own size and format.
- Compare an instance with its main component: a list of what was changed (text, colour, size, visibility, swapped parts, properties), and both side by side.
- Component playground: try a component's variants and properties with a live preview and code, without changing the file.
- Component descriptions show Markdown: bold, italic, code, lists, headings and safe links. Component sets can have a description too.
- Version history: copy a link to a version, and copy layers out of an old version.
- Comments on an area: drag with the comment tool. The area shows when its pin is pointed at or open. Its author and editors can move and resize it, also with the arrow keys (Shift for bigger steps).
- Comments in prototypes and slide shows: the comment button, or C, shows the pins of the screen, also in scrolled content and overlays. Click or drag to add one, then answer and resolve as on the canvas. Clicks don't run interactions meanwhile.
- Any emoji as a reaction, from a list with a search by name.
- "Notify me about" in the comments panel, for each shared file: every comment, only mentions and answers, or nothing. For the list in the app and for emails.
- People with a link to the prototype only: comments are now limited to what the prototype can reach, and an address in a name is cut off.
- **Audio calls in shared files.** Start a call beside the avatars at the top of the right sidebar; the others see it and join with one click, guests too. See who is in the call, who is speaking and who is muted; mute with a button or Ctrl+Shift+M (also while typing); choose the microphone and speaker; join muted if you like. Up to 8 people. Free, with no account at any other service: sound goes straight between the people, encrypted, not through the server.
- The microphone is asked for only when you start or join, and let go when you leave, close the file or close the window. Before your first call Evora says that the people in a call can find out each other's network address.
- An owner can switch calls off for a file in the Share dialog.
- For whoever runs a server: `EVORA_STUN_PORT` (the server itself helps people behind home routers to connect), `EVORA_CALL_SERVERS` and `EVORA_TURN_SECRET` (a free coturn relay for strict networks). Without them the app contacts no other server for calls.

### Fixed

- Animated SVG files look the same on every computer: text is written as outlines. Before, a computer without the font showed Arial instead.
- Submenu items could not be chosen with Enter; popup menus never gave the focus back; Share did not close on Escape after its focused button became disabled.
- The timeline of a copied or duplicated frame now follows the copied layers.
- "Compare changes" was cut off in the Inspect tab. Version compare no longer lists settings that are the same on both sides.

## [2.1.0] - 2026-12-23

### Added

- **Whiteboards**: write on a connector (double-click it), nineteen more shapes, fourteen stamps (E), templates to start from (retrospective, brainstorm, flowchart, mind map, kanban, weekly plan), and the name of who wrote a sticky note, which can be hidden. FigJam boards (`.jam`) can be opened; this has not been tried with a file made by FigJam yet.
- **Slides**: numbers and a footer, six themes, parts of a slide that appear one by one, and **live polls** that everyone in a shared file or watching its slide show can answer.
- **PowerPoint files** open as decks, and a deck can be saved as one with its text, shapes, pictures and notes editable. Evora says what did not come over. Checked with LibreOffice, not with PowerPoint itself.
- **Websites**: hover and pressed states, overlays, animations when a page opens or a frame scrolls into view, collections of items such as blog posts with a page for each, and a domain of its own for a website on your server.
- Choose several shared files at once to duplicate, move, favorite or delete them.
- Being asked to review a branch, and the answer to a review, are also sent by email (on servers that send email).

### Changed

- **Very large files can be opened one after another.** Files out of view no longer stay in memory: a large one is saved, let go, and read again when its tab is chosen, with its undo steps, selection and view.
- Saving a large file as `.fig` or `.sketch` happens in the background while you go on editing. The copy is the file as it was when you pressed Save.
- The first shape drawn in a very large file just opened comes much sooner.
- Many more people can edit a file at once: with 100 people making 10 changes a second each, the server does half the work.
- Sharing a large file is much faster: 2,000 layers in about one second instead of ten.
- Whiteboard connectors go round the layers in between, not only the two they join.
- People with a prototype-only link download only the pages the prototype can reach and what those use, without notes or other people's comments.

### Fixed

- Importing a second very large file crashed the window.
- A copy that could not be saved said nothing. It says so now.
- The first click on a running code layer could be lost.
- Links and other interactions set on a main component were missing on published websites.

## [2.0.0] - 2026-12-22

### Added

- Two people can type in the same text at once: both people's letters are kept.
- **Change password…**, **Sign out everywhere…** and **Delete account…** in the account menu, and a way back in for a forgotten password: by email, or with a link the server's owner makes (`npm run reset-link`).
- **Profile picture…** in the account menu: choose a picture, place it in a circle, and it takes the place of your initials wherever you are shown, at once for people in the same file.
- Email invitations can be cancelled, and an invite link can expire or be replaced.
- The Share dialog names the guests in a file and the people who have access through its workspace, and the editor has the notifications bell.
- **The Community works without a server.** Files, templates, UI kits, icons, plugins and widgets come with Evora, also offline in the desktop app: search, filter and sort them, open a copy, and install plugins and widgets right there. What people publish on your server comes before them.
- The file browser has its rail on the left without an account too: recent and favourite files, the files on this device, and the Community. **Work with your team** and **Sign in** say how to set up a team server when there is none, instead of failing.
- **Folders** for the files on this device, and a **trash** that keeps deleted files for 30 days, with **Undo**, **Restore** and **Delete forever…**.
- Several files can be chosen at once in the file browser, to duplicate, favourite, move or delete them, and several dropped files are all imported.
- **Timer** and **Voting** on whiteboards. The timer shows everyone in the file the same time left and ends with a soft sound that each person can mute. In a voting, everyone who can comment puts a set number of votes on layers; others' votes stay hidden until it ends, then the totals show on the layers and in a ranked list, kept for later. Both also work in a file on this device.
- **The Community's public list.** Offer a file or a plugin to everyone who uses Evora, free, with no server: **Publish to Community…** saves one .zip and opens a form on GitHub to drop it on. A person looks at it before it is listed. Entries show who made them and can be reported, and plugins say before installing that someone else wrote them. The list is read from GitHub only when you open the Community or the plugins' **Browse** tab; turn it off there, or for a whole server with `EVORA_PUBLIC_LIST=off`.
- **Account settings**: your name, picture, email, password, access tokens, signing out and deleting the account in one place. Choose your name at the top of the account menu.
- **A way back on every screen.** The Community, folders, the trash, recent and favourite files, shared files, projects and search results have a back button at the top left, and so do comparing versions and files that take long to open.

### Changed

- After signing out of an open shared file, **Sign in** comes first. A file that is not open to its link is no longer offered to guests, and guests who are refused are told that they are guests and can sign in there.
- The Windows installer takes a whole drive, such as `D:\`, and puts Evora in a folder of its own there. Before, **Install** went grey without a reason.
- The Community keeps its tab, search and filters when you go to a file and back. Without a server it starts in the recommended order, and **Newest** is an order of its own.
- The home tab before the open files has a colour of its own, so that it stands out from the header.
- A file's picture in the file browser shows the whole design, and a duplicated file has its picture at once.

### Fixed

- Icons of icon fonts keep their shapes when a file is saved as `.fig`: Figma, and Evora when it opens the file again, show them where the font is not installed. Before, their names showed as words.
- A layer that fits its content inside an instance keeps the side, or the middle, that its constraints name when its content changes, as in Figma. Before, labels made to grow to the left slid under the field beside them.

## [1.4.1] - 2026-12-22

### Added

- **Slides**: a new kind of file (the arrow beside **New design file** ▸ **Slides**) for making and giving presentations. The left panel lists the slides, to add with eight layouts, reorder, rename, duplicate, skip and delete; each has speaker notes and a transition to the next one. **Present** shows them as a slide show that fills the window, and its **Presenter view** opens your notes, the next slide and a timer in a second window. **Slides ▸ Export slides as PDF** writes a page for each slide. Speaker notes are not sent to people whose link opens the prototype only.
- **Whiteboards**: a kind of file for ideas and diagrams, alone or with others at the same time. Start one from the arrow beside **New design file** or **New shared file**. It has its own tools: sticky notes (**S**), shapes with text (**R**, **O**; also rounded rectangles and diamonds) and connectors (**X**) that are elbowed, straight or curved and follow the layers they join. The dots round a selected note pull out a connector, or make the next note with a click.
- **Code layers** (**File ▸ Add code layer…**): layers made of your own HTML, CSS and JavaScript. They show a picture of what the code draws and run on the canvas, in prototypes when you press **Run**, and on websites. The code runs apart from Evora: it cannot reach your files, account or the internet.
- **File ▸ Publish as website…** makes a website from the frames of a page: real text, links and images, pages that fit phones and computers when frames of different widths are put together, and prototype links between pages. **Download ZIP** gives files for any web host; a shared file can also be published on your own Evora server at `/site/<name>/`, updated and taken down. Published pages run apart from the app and cannot reach accounts or files. `EVORA_SITES=off` turns publishing off on a server.
- The Timeline's animation plays on the canvas, and shows there while the playhead is dragged.
- **Auto-keyframe** in the Timeline: while it is on, what you change on the selected layers (on the canvas, in the Design panel or with a shortcut) becomes keyframes at the playhead, and the design itself stays as it was.
- **Presets** in the Timeline: fade, move, scale, pop, spin, pulse, shake and bounce, added to the selected layers as ordinary keyframes, with a length, direction, distance and a stagger between layers.
- Your own **animation styles**: save a layer's animation as a style and use it on others, which follow it when it changes. They are kept, copied and published with the file's other styles.
- **Easing** and **Timing** variables, with a value for each mode, for the length, delay and easing of animations and animation styles. They are written to CSS, SCSS, Tailwind, Swift, Kotlin and design token files.
- The easing between two keyframes can be a curve or a spring of your own.
- Inspect gives a frame's animation as React or JavaScript code for the Motion library (motion.dev) and as JSON, beside CSS.
- **Export animation…** writes a frame's timeline as an animated SVG that plays by itself.
- **Frame selection** (Ctrl+Alt+G): puts the selected layers in a new frame of exactly their bounds, without moving them.
- **Resize to fit** (Ctrl+Alt+Shift+R): fits the selected frames to their visible children; Auto Layout frames are set to hug, and sections keep their padding.
- **Tidy up** (Ctrl+Alt+Shift+T): arranges the selected layers in an even row, column or grid.
- **Edit ▸ Nudge amount…** sets how far the arrow keys move layers and points, and how far with Shift, on this device. The "Nudge … by 10" commands are now called "Big nudge …".
- Right-to-left text: lines that mix Arabic, Hebrew or another right-to-left script with left-to-right text or numbers are shown in the order they are read, on the canvas, on paths, in outlined text and in SVG and PDF.
- **Language** for a text layer (Type details): picks a font's letterforms for that language, decides capitals, and goes into SVG and HTML code.
- A text's direction and language can be changed in one instance of a component, stay in `.fig` and `.sketch` files saved here (Figma and Sketch do not show the language), and can be set by plugins. Plugins made for Figma can also set `textWrapStyle` and `leadingTrim`.
- **Interface languages**: German, Spanish, French, Italian, Brazilian Portuguese, Japanese, Korean and Simplified Chinese beside English. Choose one with View ▸ **Language…** or the button in the file browser; the desktop app's menus and dialogs follow. The translations have not been checked by native speakers yet; corrections are welcome (`i18n/README.md`).
- **Arrow** tool (Shift+L), and an end of its own for each end of a line: an arrowhead (a reversed triangle is new), or a flat, round or square end.
- **Line style** for strokes: dashed, dotted, or a dash pattern of your own, with a choice of dash ends; and a **Miter angle** for pointed corners.
- **Paint bucket** (Shift+B): click or drag over the areas of a shape to give each a colour of its own.
- **Eraser** (E) rubs parts out of shapes and lines, and **Knife** (X) cuts them apart along a dragged line, or at a click.
- Lines and text can take part in boolean groups: a line with the width of its stroke, text with its letters. **Include strokes** and **Include text** in the Boolean group section turn that on and off.
- `.fig` files keep arrowheads and the ends of lines, corner radii of vectors and their points, miter limits, and the colours of a vector's areas, in both directions.
- Saving as `.fig` keeps prototypes (click, drag and every other trigger, actions, transitions, overlays, scrolling and flows), changes made inside instances, component properties, variants, slots, constraints, guides, smoothed corners, and links to variables on corners, border sides, shadows, gradients and layout grids, all in Figma's own fields. Slot limits, measurement positions and grid size limits now use Figma's fields too.
- `.fig` files keep animation in both directions: keyframes of position, rotation, scale, opacity, size, corners and fill colour with their easing, a timeline's length and loop, Figma's animation presets on layers (as keyframes), and easing and timing variables. Animation styles, delays and animation inside instances are kept for Evora.
- Opening a `.fig` file reads instance slots, links and changes at every depth inside library components, and video interactions.

### Changed

- A `duration` in an imported design token file becomes a Timing variable (it was a number), and a `cubicBezier` an Easing variable (it was skipped).
- Large files are much quicker to work in: pointing at, clicking and dragging a selection box over pages with thousands of layers, and panning them, no longer slow down with every layer on the page.
- Large files open much faster: laying out many Auto Layout frames at once no longer slows down with the size of the whole file.
- Files with more than 10,000 components can be worked in: moving, dragging, editing and undoing no longer slow down with the size of the whole file, and such files open much faster. The Components list and the component picker make only the rows in view.
- A file that takes long to save is saved after a longer pause while you work (four seconds at most), so that saving does not hold you up. Closing or hiding the window still saves at once.
- Files too large for the browser to store in one piece (from about 200,000 layers) can be opened, saved and opened again. A save of a large file writes only the parts that changed, and its versions take less room.
- Drawing and dragging inside a large file that was just opened no longer lays out the whole file at every step.
- Large `.fig` files are read in the background, so the window goes on answering, and the home screen says which file is being opened.
- A large file no longer stops for a long time after opening while the fonts in it arrive.
- Figma opens `.fig` files saved by Evora. Before, it refused them (“Internal error during import”), as they had no picture of the file in them. Animation, the height of texts and the background of pages show there too.
- `.fig` files with thousands of icons made of combined shapes (union, subtract and so on) open. Before, opening a kit like that did not finish.

### Fixed

- A webhook gets its events in the order they happened. Two that came close together could arrive the wrong way round.
- Saving as `.fig` keeps the even-odd fill rule of shapes with holes, and texts, switches and swapped components set through the properties of an instance inside another instance.
- How a layer inside an instance is sized in Auto Layout (fixed, hug, fill), whether it is locked, its corner smoothing and an ellipse's arc can be changed in that instance and stay, also in `.fig` files. Links on texts changed inside instances are read from `.fig` files too.
- Reading a `.fig` file, an instance inside an instance that has one of its properties changed keeps the values of its others.
- Arcs that run backwards in a `.fig` file (gauges swept to the left) show their whole arc, and not a thin sliver.
- What is in a layer that fills its frame inside an instance is no longer scaled twice when the component's layer starts to fill its frame.
- A bar in a layer that fills its frame (a player's progress, say) keeps its share of it in instances where that layer is wider than in the component.
- Icons of an icon font that is not installed (Font Awesome, Material Icons and the like) show in files opened from Figma, by the shapes Figma keeps in the file. Before, their names were written instead.
- Corners rounded all the way are round whatever their smoothing: avatars and tags are circles and pills again, and not squarish.
- A column that hugs its width and whose children all fill it is as wide as what is in them, and so is a row's height, as in Figma. Before, the children became fixed and the column kept whatever width it had: table columns in files from Figma came out far too wide.
- Skewed shapes in a `.fig` file, such as the tops of 3D bars, keep their look.
- Files opened from Figma keep Auto Layout padding that is on the left or top side only. Before, the other side was given the same.
- Texts in files opened from Figma have the line height of their text style, also where the file still holds an older percentage.
- Groups and boolean shapes in `.fig` files follow the constraints of the layers in them, as in Figma, where a group has none of its own; saving writes them there.
- An icon swapped inside an instance in a `.fig` file keeps the size it has in Figma. Some showed at two to three times their size.
- Instances in `.fig` files are scaled as a whole only where the file says the scale tool was used. Before, a button with less padding could have its icon shrunk too.
- Groups in `.fig` files open as groups. Before, they opened as frames that cut off what stuck out of them.
- The border of a frame that does not clip its content is drawn under that content, as in Figma, on the canvas and in exports. Before, an avatar's border ran across the badge on it.
- Icons and frames in a boolean group count with their shapes, as in Figma. Before, a group made of icons was empty.
- `.fig` files: charts in cards keep their size, turned layers that keep a picture's proportions are as large as in Figma, menus keep their width, and a component swapped in no longer takes the fill of the one it replaced. What is in a mirrored frame stays at its edge.
- A file opened from Figma starts with its layout guides hidden, as in Figma. **View > Layout guides** shows them.
- A border on only some sides in a `.fig` file (the line under an active tab, between table rows) no longer shows on all four.
- Opening a file no longer says layers were repaired when only the order of their links to styles differed.
- Moving a frame into a component that the frame itself uses, by way of another component, no longer makes Evora hang.
- Exported SVGs show right-to-left text where the design has it; before, it was moved left by its own width.
- PDFs no longer lose Arabic, Hebrew or other text that was cut short with "…" when its font has no "…".
- Text on a path follows its path in PDFs that embed its font; before, it was written in a straight line.
- Justified right-to-left text stays inside its box.
- CSS for right-to-left text says its direction and keeps its alignment.
- **Outline stroke** could give a nearly straight stretch of outline handles thousands of pixels long, which spoiled the shape or anything combined with it.
- A branch that is open shows a reviewer's decision when you come back to its window, or within 30 seconds; before, its banner kept the old review status until a reload.
- **Viewers can't copy, export or use Dev Mode** now also turns off **Export animation…**, **Export to Photoshop, After Effects, Framer, Pencil…** and **Save a copy as .sketch…**, and saving a copy from the desktop app's menu.
- Granting a request for access lists the person under **People with access** at once.
- The file's header no longer grows for a moment while a file is being saved, which moved the panel under it and could lose a click there.
- The tools over the canvas no longer cover the lower part of a dialog, such as **Edit variables** with the Timeline open.
- An animation's CSS colours text with `color` (not `background-color`), and gives layers of the same name a class each.
- Variable links in files saved by current versions of Figma were lost on opening.
- A hidden layer in an Auto Layout frame keeps its size when the frame is resized.
- An instance keeps what its component changed two or more instances deep when the instance changes something else there; before, the component's changes at that depth were lost in it.
- Swapping an instance that hugged its content gives it the size of the new component.
- An instance resized inside a component holds its layers in the right places wherever that component is used, and after a swap that keeps its size; before, they were placed as if it had never been resized.
- An instance swapped for another component keeps its size when the layer it replaced is resized in the main component.
- A setting that only an instance has, such as how sharp a corner may be, is kept when the instance is rebuilt.

## [1.3.0] - 2026-12-21

### Added

- Selection colours in the Design panel: every colour of the selected layers and what is in them (fills, strokes, gradient stops, effects, text parts) with counts; change one everywhere in one undo step, swap or detach styles and variables, give a colour a style or variable, select the layers using a colour, and show all for long lists.
- Branch review: **Request review** asks chosen people to review a branch with a note; reviewers open a review view (main and the branch side by side or overlaid, with the branch's changes) and **Approve** or **Request changes** with a comment. The branch shows Draft, In review, Approved or Changes requested; reviewers and the author are notified; a branch in review merges once approved, or by the main file's owner overriding it. Review actions made offline are sent when back online. New `BRANCH_REVIEW` webhook event and `/api/documents/:id/review` routes.
- `.fig` files keep Dev Mode measurements and extended collections' modes and overridden values (with Figma's own fields), and slot limits (as Evora's data on the component); all are read back.
- **Restore component** keeps components whose copy is larger than 2 MB (as a compressed asset of the file), and **Deleted components** under the Components list restores a deleted main component even when every instance of it was deleted too.
- SwiftUI and Compose code writes text styled in stretches: an `AttributedString` built part by part, and `buildAnnotatedString` with a `SpanStyle` (and `withLink`) per part.
- PDF import keeps soft masks (as mask layers), blend modes, tiling patterns (as tiled image fills) and the appearance of form fields and other annotations, and asks for the password of a protected PDF. The desktop app's **Open…** lists `.pdf` files.
- Sketch files: **Import file…** (home and editor File menu), drag and drop, and the desktop Open dialog read `.sketch` files (pages, artboards, groups, shapes, boolean groups, text, fills, borders, shadows, blurs, images, symbols with overrides, shared styles, colour variables, smart layout, prototype links); what is left out is listed.
- Save a copy as `.sketch` (File menu, Save a copy to disk, the Export dialog, and the desktop app's File menu), with what a Sketch file cannot hold listed.
- Animation export as MP4, WebM and GIF (**File ▸ Export animation…**, and **Export animation…** in a frame's Export section): a frame's Motion timeline with its playing shader fills and videos, a prototype flow played from a frame with its interactions clicked in turn, or a session recorded in the prototype viewer (**Record**). Frames are drawn deterministically by the renderer at a chosen size, frame rate and duration, encoded with WebCodecs into MP4 (H.264, or VP9/AV1) or WebM (VP9, VP8, AV1) by built-in writers, or into a GIF (median-cut palette, optional dithering, only changed areas written) in a worker; with a progress bar and Cancel.
- Crop mode for image fills, as in Figma: double-click an image or choose **Crop**; drag the image, its edge and corner handles (Shift keeps proportions) and the crop box's handles (the layer resizes, the image stays); **Enter** applies. Tiled images get a handle on their first tile that sets the tile size.
- A blend mode for each fill and stroke paint (the **Blend** row of a paint), drawn on the canvas and written to SVG, PDF, CSS (`background-blend-mode`) and `.fig` (`Paint.blendMode`).
- Slices: the **Slice** tool (**S**) draws `SLICE` layers that export whatever shows in their box, with their own export settings, listed in **File ▸ Export…** and kept in `.fig` files as Figma SLICE nodes. Export settings of every layer are now written to `.fig`.
- Sharing controls for shared files: links that open the prototype only, link passwords (hashed, limited attempts) and expiry, embed code with an `/embed/<id>` route and allowed sites, requests for access (notify owners, grant or deny), transferring ownership, and a setting that keeps viewers from copying, exporting and Dev Mode (in the app and on the server).
- Google Fonts in the font picker: a searchable section (bundled list of 1,907 families with categories, styles and variable axes, so search works offline), a category filter, files fetched on demand (only the scripts the text uses), cached for offline use (desktop: user-data folder `google-fonts/`; web: Cache Storage) and embedded in the document like uploaded fonts, so files open offline and on other machines and PDF/SVG exports embed them. A **Google Fonts** checkbox in the font menu turns it off.
- Photoshop, After Effects, Framer and Pencil files: **File ▸ Import from…** / **Export to Photoshop, After Effects, Framer, Pencil…**, drag and drop, the file browser's **Import file…** and the desktop app's Open and Save dialogs. Imports list what they left out.
  - Photoshop `.psd`/`.psb` import: layers, groups, editable text, shapes, masks, clipping, blend modes, layer styles, artboards. Export: a layered `.psd` with a composite.
  - After Effects: Lottie/Bodymovin `.json` and `.lottie` import into frames with a motion timeline; export as Lottie, dotLottie and an After Effects script (`.jsx`) that rebuilds layers and keyframes. `.aep` projects: an outline of compositions and layer names only.
  - Framer: saved web pages (`.html`, or `.zip` with their files) import as frames, Auto Layout, text and pictures; export as data for a new Framer plugin (`plugins/framer-evora-import`, not yet run in Framer).
  - Pencil: pencil.dev `.pen` and Evolus Pencil `.ep`/`.epz`/`.epgz` import; `.pen` and `.ep` export.
- Dev Mode code for videos: HTML `<video>` (autoplay, loop, muted, controls, poster, `object-fit`), SwiftUI `VideoPlayer`, a Compose Media3 ExoPlayer stub; animated GIFs as `<img>`, a SwiftUI note and Compose Coil `AsyncImage`.
- Grid tracks can be moved by dragging their labels on the canvas; what is in them moves with them ("Move column" / "Move row").
- Grid editing on the canvas (track labels, "+" and "×", edges, dropping into a cell, spanning) works on rotated grids.
- Codegen plugins, as in Figma: a plugin with the `codegen` capability, `codegenLanguages` and `codegenPreferences` adds its languages to Dev Mode's Inspect (under **Plugins**); its `evora.codegen.on('generate', …)` returns code sections for the selected layer (3-second limit, read-only), with its unit, choice and action preferences under the code. A sample plugin, `plugins/examples/jsx-codegen`.
- A VS Code extension (`vscode/`, not published): browse files on a self-hosted server or the desktop app's server with an access token, and `.evora` files in the workspace; Inspect data and Evora's code for a layer; insert or copy code; design tokens on hover; open a layer in Evora.
- Developer API: `GET /api/v1/files` lists the files the token's account can open.
- Tabs: several files open at once in tabs above the editor, home first (name, unsaved dot, close, middle-click close, drag to reorder, scrolling row). Ctrl+T new file, Ctrl+W close tab, Ctrl+Tab / Ctrl+Shift+Tab, Ctrl+1…9. Each tab keeps its undo history, selection and view; background tabs are not drawn. Tabs are restored after a reload or restart. "Open in new tab" in the file browser.
- Desktop app: New file in a tab, Close tab, Next / Previous tab and the list of tabs in the menus; the window title, menus and MCP live bridge follow the active tab.
- Plugins written for Figma run unchanged: a Figma-compatible `figma` global in the plugin sandbox (nodes with their properties, auto layout, text and ranges, components, instances and properties, variables, styles, `figma.ui`, `clientStorage`, events, parameters and relaunch buttons, `exportAsync`, `figma.util`). **Manage plugins ▸ Import Figma plugin…** (and the Development tab) load `manifest.json` + `code.js` + `ui.html`, under Evora's permissions and network allowlist; unsupported parts of the API throw clear errors. Samples in `plugins/figma-examples/`.
- Text styles and variables on part of a text, as in Figma: while editing, the Text panel's **Style** and **Bind a property of the selection…** apply a text style or bind font family, size, weight, italic, line height, letter spacing, paragraph spacing and colour of just the selected characters. Changing the style or variable, or the layer's mode, updates every part that uses it; a hand edit of that property detaches the part. Shown per part in Inspect and in Dev Mode CSS (`var(--name, value)`), kept in `.fig` files (`styleIdForText`, `variableConsumptionMap` and `colorVar` on the parts' style entries) and available to plugins (`setRangeTextStyleId`, `getRangeTextStyleId`, `setRangeBoundVariable`, `getRangeBoundVariable`).
- Paragraph spacing per paragraph (a range's `paragraphSpacing`, read at the paragraph's first character).

### Changed

- The Content-Security-Policy (web server and desktop app) now allows exactly `https://fonts.googleapis.com` and `https://fonts.gstatic.com` in `style-src`, `font-src` and `connect-src`.
- **File ▸ Place image…** is now **Place image or video…**.
- A GIF with one frame is a still image: no play button, no playback, no "first frame" export note. GIFs record their frame count when placed (optional `AssetInfo.frames`, no schema change).
- Desktop app: Close window is now Ctrl+Shift+W (Ctrl+W closes the tab).

### Fixed

- `.fig` import, checked against files made by Figma: instances of library components (and of deleted components Figma keeps) now show their components instead of empty frames; library styles and variables referred to by key are linked; deleted styles and variables are left out; frames with no sizing along their direction hug, as in Figma; Figma's "space between" (SPACE_EVENLY) is read as space between; image saturation is Figma's vibrance; Inter's axes at the style's own values are not added; image turns past 360° are kept.
- `.fig` export: space between is written as Figma writes it, saturation as vibrance, iPhone 16 devices as Figma's presets, nested list items marked as Figma marks them, styles hidden, and library components onto Figma's hidden page so their instances keep them.

## [1.2.0] - 2026-12-21

Evora 1.2 finishes what 1.1 started: videos play on the canvas, grids are edited directly, Figma files keep the new features, PDFs open as designs, Dev Mode gets measurements and a focus view, and the server gets a developer API with webhooks.

### Added

- Videos and animated GIFs play on the editing canvas: a play / pause button over each selected video or GIF layer, **View ▸ Videos ▸ Play videos on canvas** (every video and GIF on the page) and **View ▸ Videos ▸ Preview videos on hover**. Playback is driven by the canvas's own animation loop and redraws only the tiles under playing layers; videos are muted and loop on the canvas, and everything pauses while memory is very high.
- A browser test with a real WebM video (`e2e/media.spec.ts`, fixture `e2e/fixtures/rgb-thirds.webm`): placing, the poster frame, playing on the canvas, and a prototype that plays it, pauses it and jumps back with Video actions.

### Changed

- Each layer that shows a video has a playback of its own, on the canvas and in prototypes, even when several layers use the same video file (the file is still read once and shared); Video actions, the on-video controls and the video triggers act on that layer's video only. Animated GIFs also run per layer.
- Grid layout on the canvas: drag the edge between two tracks to resize them (`fr` shares move between neighbours, other tracks become fixed pixels; Shift snaps to 10 px) with live size labels; hover the track labels for **+** buttons between tracks and a **×** to remove one.
- Drag a child onto a grid cell to pin it there (the target cell is highlighted); drag a child's edge or corner across tracks to change its span (Ctrl for an ordinary resize).
- Minimum and maximum sizes per grid track (panel **Min** / **Max**, or typed as `minmax(80px, 1fr)` / `fit-content(240px)`), honoured by the layout and written to CSS as `minmax()`.

### Changed

- Dragging a child inside a grid now pins it to the cell under the pointer instead of changing its order.
### Changed

- `.fig` files are written with the field names, field numbers and enum values of Figma's own schema (a subset of it), so the data reads the same with the schema the file carries or with Figma's.

### Added

- `.fig` export and import of the 1.0/1.1 features: grid Auto Layout (tracks, gaps, cells, spans, alignment), the prototype device (size, rotation) and presentation background, OpenType features and variable font axes (per layer and per part of a text), links in text, line height and letter spacing in %, lists per paragraph, parts of text with a style of their own, paragraph indent and list spacing, the aspect-ratio lock, sections (as sections), layout grids, and styles, variables, collections, modes and bindings.
- What Figma has no field for (spacing "around", lines spread evenly or around, width profiles, Evora's exact device settings, whether a grid child was placed in order) is kept in the file as Evora's plugin data, read back by Evora and listed when saving.

### Fixed

- Image saturation was written to `.fig` in the place Figma's schema gives to brightness; it is now left out and listed.
- Developer Mode: **measurements kept in the file** (Shift+M in Inspect, View ▸ Annotations and measurements ▸ Measure). Drag from an edge of a layer to a parallel edge of another; the distance stays live as layers move, is drawn on the canvas and listed in Inspect, and can have its own text, be moved off the middle, or be deleted (Delete). Kept on the page (`PageNode.measurements`, optional).
- Developer Mode: **focus view** (Open in focus view, or the arrow in the ready-for-development list): one frame with its status, notes, changes since ready and code, tried at other widths and in other variable modes (light and dark) without changing the file.
- Developer Mode: **Compare changes** for one frame: the version comparison scoped to that frame, side by side or as an overlay, against the frame as it was when marked ready or any version.
- Developer Mode: **custom annotation categories**: create, rename, recolour and delete categories (built-in ones included). Kept with the file (`PageNode.annotationCategories`, optional, the same on every page); a note's category may be any category ID.
- Whole-frame HTML (and Tailwind, React, Vue) writes a `<span>` for each stretch of text styled differently, and an `<a>` for a link.

### Changed

- Shift+M in Inspect is the measure tool; elsewhere it is still the shape builder.
- Turning off every annotation category filter now hides every note (it used to show all of them).
- Multi-edit: select several vectors or shapes and press Enter to edit all their points at once. Clicks, boxes and lassos select points across layers; moving, nudging, scaling, rotating, Delete, Smooth and Corner act on all of them as one undo step.
- A box round two or more selected points: drag its sides and corners to scale them (Shift keeps proportions, Alt from the centre), or just outside a corner to rotate them.
- Dragged points snap onto other points.
- Gap handles for wrapping Auto Layout (within lines and between lines) and for Auto spacing (shown as "Auto"; dragging makes the gap fixed), and padding and gap handles on rotated frames.
- Dev Mode code for OpenType features and variable axes: CSS `font-variant-*`, `font-kerning`, `font-feature-settings` and `font-variation-settings`; SwiftUI font modifiers and font descriptors; Compose `fontFeatureSettings` and `FontVariation.Settings`.

### Changed

- Outline text tells you which text layers it left as text and why (font file not readable, or no glyph for a character), instead of leaving them silently.
- A layer with locked proportions that fills its container's height now gets the matching width.
- Slots in nested instances: an instance inside a component exposes its slots on instances of that component (fill, reset, delete contents there); what a main component puts in a nested instance's slot reaches its instances until one changes it.
- Wrap in new slot (Object menu, right-click, Component properties, plugin API `wrapInNewSlot`): layers of a main component go into a new Auto Layout frame that becomes a slot.
- Slot limits: minimum and maximum layer counts and "Only allow preferred instances" in a slot property's settings; instances show a ✓ or ⚠, an edit that breaks a limit warns (they guide, as in Figma), the add menu offers only preferred components when asked; plugin API `setSlotSettings` and `limitViolations` in `getSlots`.
- Restore component: a frame that was an instance of a deleted main component brings the component back (where it was) and makes every former instance an instance again, with its overrides; kept through saving.
- Component pictures in the Components list, redrawn only when a component changes.
- Ctrl+V pastes styles and variable collections copied in "Copy styles and variables…"; an extended collection is copied with the collection it extends.
- Extended collections beyond the canvas: published with the library (with the collection they extend), shown in Inspect (which mode, overridden or not), exported as tokens (DTCG, CSS, SCSS, Swift, Kotlin), and in the plugin API (`extendCollection`, `setExtendedValue`, `valuesByModeForCollection`, `getVariables` of an extension).

### Changed

- A slot's **Add instance…** menu lists every component that fits, preferred ones first (★), not only the preferred.
- PDF import: **Import file…** turns a PDF into a new file, and a PDF dropped on the canvas (or placed with Place image…) lands in the open file, with one white frame per page. Vector paths become editable vectors (or rectangles), with fills, strokes, widths, caps, joins, dashes and opacity; each line of text becomes a text layer with its font family, weight, italic, size, colour and angle; pictures become image fills; axial and radial gradients become gradient fills; content clipped to a box goes in a clipping frame. What was left out or simplified (non-box clipping, soft masks, blend modes, tiling patterns, mesh gradients, annotations and form fields, invisible and vertical text, password-protected files) is listed. PDF.js (`pdfjs-dist`, Apache-2.0) reads the file, loaded only when a PDF is imported.
- Developer API on the self-hosted server, like Figma's REST API, under `/api/v1`: personal access tokens (Account menu ▸ Access tokens…; read or read-and-write scope, an expiry, hashed at rest, revocable), a shared file as JSON (`depth`), nodes by ID, pictures of nodes drawn on the server as PNG, SVG or PDF at a scale, comments (read and post) and versions (paged). Rate limits per token reported in `X-RateLimit-*` headers, and size limits on IDs, depth, scale, pictures and JSON.
- Webhooks for a file or a workspace: `FILE_UPDATE` (after the file is quiet), `FILE_VERSION_UPDATE`, `FILE_COMMENT`, `LIBRARY_PUBLISH` and a first `PING`; payloads signed with HMAC-SHA256 (`X-Evora-Signature`), a passcode, retries with backoff (10 s to 6 h, then failed), and a delivery log of the last 7 days. Endpoints on the server's machine or private networks are refused unless `--webhooks-allow-private` / `EVORA_WEBHOOKS_ALLOW_PRIVATE` is on.

### Changed

- The server's Docker image and bundle now carry the app's `src/` and three small packages (`fractional-indexing`, `@resvg/resvg-wasm`, Inter's TrueType files), which the developer API runs to build file JSON and draw pictures.
### Fixed

- The Actions menu (`Ctrl+K`) and the batch rename dialog put the keyboard in their search and "Rename to" fields: dialogs focused their Close button instead, so typing went nowhere.
- `Ctrl+Alt+F` put the keyboard in the Layers panel's search field: the field was focused before it was drawn, so it opened without focus.
- Double-clicking a padding or gap handle of an Auto Layout frame opens its value field and keeps it open: the canvas took the focus back at once, which closed it.

### Added

- Browser tests for the 1.1 features: slots, library update review and swap, device frames and the motion timeline in a prototype, brush, text on a path, shape builder and repeat, OpenType features and the font in PDF export, layer search and batch rename, padding and gap handles, aspect lock and frame presets, Back to home, the Actions menu and the contrast checker.

## [1.1.0] - 2026-12-20

Evora 1.1 closes the biggest remaining gaps with Figma: video, grid layout, slots, real fonts in exports, OpenType, Figma Draw–style tools, device frames and a motion timeline.

### Added

- Layers panel search (`Ctrl+Alt+F` or the magnifier): by name on this page or all pages, type filters, optional text-content search, results with page and path, keyboard navigation, Select all.
- Batch rename (`Ctrl+R` with several layers): `$&`, `$n`/`$nn`, `$N`, match and replace (plain or regex), start number, ascending or descending, live preview, one undo step. `Ctrl+R` on one layer renames it in place (`Ctrl+Alt+R` still works).
- Padding and gap handles on the canvas for Auto Layout frames: hover to see them, drag to change (Shift: all sides, Alt: opposite sides), double-click to type a value.
- Aspect-ratio lock beside W and H: typed sizes, resize handles and Fill container keep a locked layer's proportions.
- Frame presets: the Frame tool lists Phone, Tablet, Desktop, Presentation, Watch, Paper and Social media sizes; frames get a **Resize to preset** menu and Portrait/Landscape buttons.
- Slots: make a frame in a component a slot (name, description, preferred instances); instances add, remove, reorder and edit their own layers there, kept through component updates, variant switches and swaps; Reset slot, Delete contents, plugin API, Inspect and Code Connect support.
- Library updates item by item: Review lists each changed component, style, variable and collection with before and after, Update one, selected or all, side-by-side or overlay review, and "Update instance only" on right-click.
- Swap library: move every use of one library to another by name matching, with a review of unmatched items, in one undo step.
- Copy styles and variable collections between files (clipboard, or "Import from file…").
- Extended collections (multi-brand theming): override a collection's values per mode while staying linked to its library updates.
- Video fills: place MP4, WebM or MOV files (drop, paste, Place image…); the canvas and exports show the first frame, prototypes play them (autoplay, loop, muted, controls).
- Animated GIFs play in prototypes (exports keep the first frame; the Export section says so).
- Prototype video triggers ("After video ends", "Video hits time") and a Video action (play, pause, toggle, mute, unmute, toggle mute, jump to time, jump forward or backward).
- `.fig` video fills come in with their video when the file holds it.
- Brush tool (B): stretch brushes (Ink, Marker, Comet, Ribbon, Dry bristle, Twin line) and scatter brushes (Dots, Stars, Sparkle, Leaves, Confetti) with size, spacing, angle and jitter; pen pressure sets the width. The brush is a stroke setting, so the path stays editable; export and Outline stroke turn it into paths.
- Text on a path (Object → Draw → Put text on path): offset, side, alignment and baseline shift; the path stays an ordinary, editable vector. Canvas, hit testing, SVG (`textPath`) and PDF.
- Shape builder tool (Shift+M): click or drag across regions of overlapping shapes to merge them, Alt to remove them; one undo step each.
- Lasso: Alt-drag on empty canvas while editing points.
- Live repeat in a row or around a centre (count, step, angle, centre), with Flatten repeat; a draggable rotation origin (Ctrl+Alt-drag) for rotating.
- Grid Auto Layout: Layout direction **Grid**, with fixed / `fr` / auto columns and rows, row and column gaps, children placed in order or pinned to a cell, column and row spans, alignment in the cell, fill and hug, adding and removing tracks, track labels on the canvas, and CSS grid in Developer Mode (SwiftUI and Compose as a starting point). Saved in `.fig` as a plain frame.
- Prototype device frames: Prototype settings choose a device model (iPhone 16/17, Pixel, iPad, MacBook, Desktop, Watch or custom), orientation, model colour, presentation background and scaling (fit, fill, actual size, responsive); the presentation draws an original vector bezel round the screen.
- Motion timeline: per-frame keyframe animation of position, rotation, scale, opacity, fill colour, corner radius and size, with easing (springs included) per segment, duration and loop; a Timeline panel to add, move and delete keyframes, scrub and play; plays in prototypes on load, after a delay or by the new "Play animation" action; Dev Mode writes it as CSS `@keyframes`.
- **OpenType features and variable fonts.** Type details lists the features the font has (ligatures, number styles, fractions, slashed zero, small caps, superscript/subscript, stylistic sets, character variants) per layer or per selected text, and a slider for each variable axis. Text that needs them is shaped from the font's own file (fontkit, loaded on first use).
- **Real fonts in exports.** Vector PDFs embed subset TrueType fonts with a ToUnicode map instead of Helvetica/Times/Courier. SVG export can write text by font name, as outlines, or with subset fonts embedded as `@font-face`.
- **Outline text** (Object menu and layer menu) turns text layers into vectors from their glyph outlines.

### Changed

- File menu: **Back to home** (beside Back to files), and a soft round back button beside the logo in the file header.
- Long menu runs (Select all with same, Colour vision, Theme) open as submenus, and a submenu moves up or scrolls to stay inside the window.

### Fixed

- Browser tests follow the 1.0 features (Space evenly/around, the font picker, unread comment pins, canvas-drawn text in the editor).

## [1.0.1] - 2026-12-20

### Fixed

- "Select all with same" in the right-click and Edit menus works again (a merge had dropped its commands).

## [1.0.0] - 2026-12-20

Evora 1.0 is the first full release. It deepens every part of the editor against Figma's own documentation: auto layout, components, variables and styles, text, prototyping, Dev Mode, collaboration, images and export, the canvas and vector tools, accessibility, and an MCP server that builds designs live in the open app.

### Added

- **Memory limiter.** When the editor's memory use gets high, Evora keeps fewer canvas tiles, shader pictures and pattern tiles; when it gets very high it also lets go of off-screen tiles and GPU buffers, draws progressive blurs at lower quality, shows playing shader fills still and says so. Full quality comes back when memory drops. The desktop app measures the window's own memory. Off with `localStorage['evora.memGuard'] = 'off'`; budget with `evora.memLimit`.
- Auto Layout: Space evenly and Space around (also for the lines of a wrapping layout), "Include strokes in layout", canvas stacking (first on top), and an insertion line while reordering inside a layout.
- Text: truncation at the end or in the middle, and max lines.
- Instances can override their layout's gap and padding.
- Object → Suggest Auto Layout (Ctrl+Alt+Shift+A) and Remove all Auto Layout.
- `.fig` export writes hug/fill, stretch, wrap, line gap, absolute children, min/max sizes, strokes in layout, stacking and truncation; CSS export writes evenly/around, line clamps and ellipsis.
### Added (images, export, copy and paste, plugins)

- **Image adjustments:** temperature, tint, highlights and shadows beside exposure, contrast and saturation; images can be turned by any angle.
- **Images on strokes and text.**
- **Figma files** keep image adjustments, crops and turns both ways.
- **Export:** WebP and AVIF; “Ignore overlapping layers” and “Use absolute bounds”; Display P3; Basic or Detailed resampling; a preview with the file's size.
- **Copy and paste:** Copy as PNG copies the whole selection at 2x; Paste over selection, Paste to replace, Copy and Paste properties, Copy link to selection; pasted SVG text becomes layers.
- **Plugins:** `createNodeFromSvg`, `createImage`, `getImageBytes`, `booleanOperation`, `flatten`, plugin data and shared plugin data, and network access to the https addresses a manifest names.
### Components
- Override list on instances with before/after values, reset per property and per layer, and **Push changes to main component** (all, or one layer).
- Searchable component picker with pictures, grid/list, Preferred and Related groups: **Shift+I** inserts, **Swap instance…** in the right-click menu swaps; drag from the Components list to the canvas (Alt swaps).
- Variants: properties read from `Prop=Value` and slash names on combine, conflict warnings with a fix, default variant, matrix layout, true/false properties as toggles, reorder properties and rename values across a set; overrides on a variant switch follow Figma's rule, and Evora says how many were dropped.
- Component properties: defaults, descriptions, preferred values (also by pattern, e.g. `Icons/*`), reordering; values kept across a swap by name and type; `.fig` import of defaults and descriptions.
- Instances may override their Auto Layout gap, padding and alignment, text resizing and layout grids.
- Select all instances, detach a nested instance, documentation links, opt-out of nested property exposure.
- Libraries: publish notes, a change list with items to leave out, hide when publishing (also `.`/`_` names), per-asset updates in the core (`importLibrary(…, only)`).
- Text: searchable font menu with installed fonts (Local Font Access) and uploaded fonts embedded in the document; missing-font warning and Replace fonts.
- Text: links on parts of text (Shift+Ctrl+U, paste a URL), kept as links in SVG and PDF.
- Text: line height and letter spacing in % and per selected part; per-paragraph lists with five nesting levels (Tab, Ctrl+Shift+7/8, `- ` and `1. `), list spacing, paragraph indent, hanging punctuation.
- Text: underline styles (dotted, dashed, wavy, double), thickness, offset, colour and skip ink; balance and pretty wrapping; vertical trim; Ctrl+Shift+X strikethrough.
- Text: find and replace (Ctrl+F) across the file with case, whole-word and regex options; spell check while editing (desktop suggestions in the context menu).
- Text: grapheme-safe line breaking (emoji, Indic), CJK breaking with kinsoku, basic right-to-left paragraphs; the editor no longer shifts text when editing starts.
- **AI agents design live in the open app.** Evora's MCP server now works in the design open in the desktop app through a local, secret-protected bridge: changes appear at once, are selected, and each is one step you can undo. Without the app it works on `.evora` files as before.
- **Every Evora feature for agents.** All layer types and every property (by its schema name), all paints and effects, images from web addresses or files, styled text ranges, vectors from SVG paths, groups and booleans; and `edit_design`, many operations as one step: components, variants and properties, instances, variables with modes and aliases, styles, prototypes and flows, alignment, SVG import, handoff notes and Code Connect.
- **Agents see their work.** `render` gives a PNG of a frame or page (drawn by the app when it is open), with Inter bundled so text is measured and drawn exactly. New `status`, `get_nodes`, `find_nodes`, `get_design_system`, `export_code`, `get_design_guide` and `get_capabilities` tools.
- Prototyping: one-way **Mouse enter** and **Mouse down** triggers, and a **Wait** on mouse enter, leave, down and up (called off when the pointer leaves or is let go first). Figma's mouse enter and mouse down now import as these instead of the reverting kinds.
- Prototyping: **back** easings, **spring** easings (Gentle, Quick, Bouncy, Slow, custom mass, stiffness and damping), and an easing graph with draggable handles and CSS paste.
- Prototyping: **Manual** overlays placed beside the layer that opened them, kept on the screen and flipped above near the bottom; a **blur** behind overlays; Escape closes an overlay; Back closes it the way it opened.
- Prototyping: **Preserve scroll position**, **Reset component state**, **Set variable mode** (or the next mode), **Add else if**, reordering actions, and Open link in place. Swap overlay with no overlay open swaps the screen.
- Smart Animate: gradients, shadows, blurs and per-corner radii animate, images cross-fade, rotation takes the short way, and **Smart animate matching layers** works on Move, Push and Slide.
- Presentation: flick scrolling with momentum, scroll bars, a **Flows** sidebar with flow descriptions, next and previous frame keys (arrows, Space, N), Z for the scale, and `?hide-ui=1&scaling=…` link options.
- Actions menu (Ctrl+K): fuzzy search over every command, plugin, component (insert or go to) and page, with recent actions first.
- Select matching layers (Ctrl+Alt+A), select inverse (Ctrl+Shift+A), select all frames, select all with the same fill, stroke, effect, font or instance; paste to replace (Ctrl+Shift+R); rasterize selection.
- Show / hide UI (Ctrl+\\), outline mode (Ctrl+Shift+Y), and colour-vision simulation of the canvas (protanopia, deuteranopia, tritanopia, achromatopsia).
- Contrast checker in the colour picker: WCAG 2 ratio with AA/AAA verdicts, APCA Lc, the backdrop worked out from the layers underneath, and one-click fixes that keep the hue; the colour in OKLCH.
- Theme: follow the system, enhanced contrast (also automatic from the system), and canvas selection colours that follow the theme.
- Variable-width strokes: width profiles on vectors (taper, bulge, brush, leaf), drawn on the canvas and in SVG/PDF export and outline stroke; the Pencil records pen pressure as a width profile.
- Variables: bind gradient stops, paint opacity, shadow colour/offset/blur/spread, blur radius, layout-grid fields, each corner radius, each stroke side, min/max sizes, wrap spacing, font weight, italic, paragraph spacing; numbers into text and "true"/"false" strings into visibility. Colour variables have alpha. Figma's full scope list is accepted.
- Styles can be bound to variables (a colour or text style follows each layer's mode). Styles can be made from scratch and duplicated.
- Design tokens: W3C DTCG import (one file per mode, into a new or existing collection, aliases, report) and export; CSS custom properties import; export to CSS (per mode), SCSS, Tailwind, SwiftUI and Compose.
- Variable manager: search and filters (type, unused, broken alias), duplicate variables, modes and collections, reorder, groups (rename, regroup), regex bulk rename, choose the default mode, hide variables, collections and styles from publishing.
- Modes: choose a mode on any layer; mode tag in the layers panel; `{name:Mode}` in expressions; "Preview all modes" puts a copy of a frame in each mode side by side; "Create variables from selection" turns raw colours, radii and spacings into bound variables.
- Plugin API: `setBoundVariable`, `setVariableMode`, `addMode`/`renameMode`/`removeMode`, `updateVariable`, `deleteVariable`, `resolveVariable`, `applyStyle`, `setStyleBoundVariable`, `importTokens`, `exportTokens`.
- Developer Mode code settings, kept per person: CSS in px or rem (root size, rem for type only), iOS in pt or px with a scale, Android in dp or px with text in sp/dp/px and a scale, colours as Hex, RGB, HSL or OKLCH, and variables named or not. The chosen language stays from one selection to the next.
- Variable code syntax for Web, Android and iOS (Variables ▸ details). CSS, SwiftUI and Compose name variables by it.
- Built-in code targets: Tailwind, React (Tailwind or CSS), Vue, UIKit, Android XML and Flutter, beside CSS, SwiftUI and Compose.
- "Changed since ready" status, set on its own when a layer marked ready (or anything in it) is edited; status notes with when and by whom; "Compare changes since ready" with each property's old and new value and a diff of the code.
- Structured annotations: categories with colours, pinned properties with live values, Markdown, a filter by category, View ▸ Show annotations, and Shift+T (Annotate selection). Instances show their component's notes and links.
- Inspect: text ranges, prototype interactions (and `cursor`/`transition` in CSS), a box model, selection colours, alias chains of variables, click-to-copy on every value and token, and inspection of several selected layers.
- The ready-for-development view counts, filters (All, Ready, Changed, Completed) and sorts (page, name, most recent) what is marked; status tags on the canvas are clickable.
### Canvas and vectors
- Number fields evaluate arithmetic (`10*3+2`), relative edits (`+10`, `*2`, `Mixed+100` on each layer) and scrub by dragging their label (one undo step).
- Selection: Enter / Shift+Enter / Tab / Shift+Tab walk the tree, Ctrl+Shift+A inverts, Ctrl-marquee selects nested layers, right-click "Select layer" and "Select all with same" (fill, stroke, effect, font, type, instance, style/variable).
- Scale tool (K) scales strokes, radii, effects, text and children; Ctrl while resizing a frame ignores its children's constraints.
- Corner radius on polygons, stars and vectors (and per point), corner smoothing (squircles, per corner, iOS preset), on-canvas radius handles.
- Enter edits the points of any shape without a separate Flatten; deleting a point refits the healed curve.
- Live, undoable Offset path and Simplify path effects on vectors.
- Mask types (vector, luminance), invert mask, View ▸ Mask outlines with clickable masks.
- Ruler guides can be typed, locked and coloured.
### Collaboration and files

- Spotlight me and Ask to spotlight (with Not now, Rejoin and a follower count), cursor chat (`/`), and hiding others' cursors.
- Comments: emoji reactions, unread dots and Mark as unread, search, sort and filter, Shift+C to hide pins, Copy link, draggable pins that re-attach to layers, and pin clusters when zoomed out.
- Links to layers and pages (Ctrl+L, page menu); pages: drag to reorder, dividers, Move to page, and who is on each page.
- Sections (Object ▸ Wrap in section, Shift+S), read from Figma `.fig` files.
- File thumbnails in the file browser, with Set as thumbnail.
- Version history: Show older, Duplicate as new file; publishing a library records a version. Branches: archive and restore, Active/Archived/Yours tabs, "main has updates".
- Clocks from a device whose time is far ahead no longer drag everyone's changes with them (capped at one hour).

## [0.3.0] - 2026-12-10

Evora 0.3.0 brings Figma's newest effects and fills: glass, noise, texture, progressive blur, pattern fills and shader fills, drawn on the GPU. The canvas is also much faster to pan and edit, because it now redraws only what changed.

**Downloads** (below, under Assets): **Windows** 10 and 11, 64-bit: `Evora-Setup-0.3.0.exe` (installer) or `Evora-0.3.0-portable.exe` (no install). **macOS**: `Evora-0.3.0-arm64.dmg` (Apple silicon) or `Evora-0.3.0-x64.dmg` (Intel). **Linux**: `Evora-0.3.0-x86_64.AppImage` or `evora_0.3.0_amd64.deb`. Self-hosting: `evora-server-0.3.0.tar.gz` or `ghcr.io/shishirshastry/evora:0.3.0`. AI agents: `evora-mcp.mjs`. Installed Windows copies and Linux AppImages offer this update by themselves; Macs tell you it is out.

**These builds are not code-signed.** Windows shows "Windows protected your PC": choose *More info*, then *Run anyway*. macOS says it cannot verify Evora the first time: choose *Done*, then System Settings, Privacy & Security, *Open Anyway*.

**Files saved by 0.3.0 can't be opened by older versions** (the document format is now version 28). Older files open as before.

### Added

- **Glass.** Turn any layer into a pane of glass: what is behind it is frosted, bent at the edges, split into colours a little at the rim and lit from the angle you choose (Frost, Depth, Bend, Split, Light, Shine).
- **Progressive blur.** A layer or background blur can run from one radius to another across the layer, in any direction.
- **Noise and texture.** Noise lays grain over a layer in one colour, two, or many. Texture roughens a layer's edges and content, inside it or spilling out.
- **Pattern fills.** Fill a shape, a stroke or text with another layer repeated in a grid or in brick rows or columns, with a tile size and gaps. Change the source and every pattern follows.
- **Shader fills.** Five built-in shaders (mesh gradient, grain gradient, waves, clouds, plasma) with your own colours, or your own GLSL, with errors shown as you type. They can play in prototypes.
- Figma files bring these effects and pattern fills with them. Inspect shows them and writes the nearest CSS. PNG and JPG keep everything; SVG and PDF get pattern and shader fills as pictures.

### Changed

- **A faster canvas.** The canvas is kept as tiles and redraws only where something changed: panning and small edits are about ten and a hundred times faster in our tests. While you zoom, the canvas is shown scaled and drawn sharp when you stop.
- **Blurs and shadows on the GPU.** Layer and background blurs, the shadows of groups and blended layers, glass and progressive blur use a GPU blur that costs about the same however wide it is.
- **Document format 28.** Older files are upgraded when opened.

## [0.2.1] - 2026-11-26

Evora 0.2.1 tells Mac users when a new version is out, tries every installer on its own system before release, and moves to Electron 45.5.0 with Chromium's latest security fixes. It is also the first release with the MCP server for AI agents in its notes (the file came to 0.2.0 later).

**Downloads** (below, under Assets): **Windows** 10 and 11, 64-bit: `Evora-Setup-0.2.1.exe` (installer) or `Evora-0.2.1-portable.exe` (no install). **macOS**: `Evora-0.2.1-arm64.dmg` (Apple silicon) or `Evora-0.2.1-x64.dmg` (Intel). **Linux**: `Evora-0.2.1-x86_64.AppImage` or `evora_0.2.1_amd64.deb`. Self-hosting: `evora-server-0.2.1.tar.gz` or `ghcr.io/shishirshastry/evora:0.2.1`. AI agents: `evora-mcp.mjs`. Installed Windows copies and Linux AppImages offer this update by themselves. On a Mac, download it by hand this once: from 0.2.1 on, Evora tells you when a new version is out.

**These builds are not code-signed.** Windows shows "Windows protected your PC": choose *More info*, then *Run anyway*. macOS says it cannot verify Evora the first time: choose *Done*, then System Settings, Privacy & Security, *Open Anyway*.

### Added

- **Macs hear about new versions.** A Mac copy of Evora can't install updates itself until the Mac builds are signed by Apple. It used to try and fail without a word. Now it tells you when a new version is out and offers the download for your Mac: once per version when it starts, and from Check for updates… at any time.
- **Every installer is tried before a release.** The release workflow installs or opens each installer on its own system (Windows, both Mac builds, the Linux .deb and AppImage) and starts the app in a check mode (`--smoke-test`), which loads the app's window and starts the team server packed with it. The container image is started and asked for its health before it is pushed.
- **Design with your AI agent.** Evora's MCP server lets Claude Code, Cursor, Claude Desktop, VS Code and other AI agents create and edit `.evora` designs: frames with auto layout, shapes, text, colours, shadows and pages, with an SVG drawing to check the result. It is one file, `evora-mcp.mjs`, attached to each release; see docs/mcp.md.

### Changed

- **Electron 45.5.0** (from 45.3.3), with Chromium's security fixes since 0.2.0.
- **Website design.** Larger section labels and headings, a roomier download card, a bigger footer logo, and a GSAP opening sequence with the screenshot tilting flat as you scroll. Visitors who prefer less motion get the page without it.
- **macOS and Linux downloads.** The website and README now offer the macOS (Apple silicon and Intel) and Linux (AppImage and .deb) apps beside the Windows one, and the website's download button picks the visitor's system.
- **macOS builds open with "Open Anyway".** Without a signing certificate the Mac app is now signed ad hoc, so its signature covers the whole app. Before, macOS called a downloaded copy "damaged" and it could only be opened from Terminal.
- **Release workflow.** It can now add one platform's builds to a release that exists already (Actions -> Release -> Run workflow with a tag); see RELEASING.md. 0.2.0's macOS files were added this way.

## [0.2.0] - 2026-11-18

Evora 0.2.0 brings design libraries your whole team can share, prototype links you can send, email from your own team server, and Continue with Google in the desktop app.

**Downloads** (below, under Assets): **Windows** 10 and 11, 64-bit: `Evora-Setup-0.2.0.exe` (installer) or `Evora-0.2.0-portable.exe` (no install). macOS (`Evora-0.2.0-arm64.dmg`, `Evora-0.2.0-x64.dmg`) and Linux (`.AppImage`, `.deb`) builds are attached too, not yet tried on real machines. Self-hosting: `evora-server-0.2.0.tar.gz` or `ghcr.io/shishirshastry/evora:0.2.0`. Installed 0.1.0 apps on Windows should offer this update by themselves (the first real test of automatic updates).

**These builds are not code-signed.** Windows shows "Windows protected your PC": choose *More info*, then *Run anyway*.

### Added

- **Team libraries.** A shared file published as a library can be used by everyone who can view it: the Libraries dialog lists your team's libraries by workspace beside the files on this device; adding one copies its components, styles, variables and images into your file (so it still opens offline); files that use it are told when a newer version is published and can take it as one undo step.
- **Prototype links.** Shared files can be presented, and "Copy prototype link" (presentation bar, Prototype panel, each flow, View menu, Share dialog) opens the presentation at the chosen frame for anyone who can open the file, guests through the file's link included. People without access are told how to get it.
- **Email from your team server** (optional, off by default): with `EVORA_SMTP_URL` and `EVORA_MAIL_FROM`, the server sends invitations, mention emails (each person can turn them off) and links to confirm an address; an email invitation then goes only to someone who has confirmed that address. Capped at 100 emails a day, 30 an hour and 5 a day to one address (`EVORA_MAIL_DAILY_LIMIT`, `EVORA_MAIL_HOURLY_LIMIT`), so a relay never costs money.
- **Continue with Google in the desktop app**, through your browser and back to Evora, without leaving the design you have open; the sign-in is bound to the app (PKCE).

### Changed

- File format version 27: a page that holds a library also records when its version was published. Version 26 files open unchanged.
- Restoring or merging a version no longer brings back an old library publication.

### Fixed

- On a computer several people use, a shared file's offline copy is shown only to the person who kept it.
- Changing an account's email address is rate-limited, keeps the confirmed address until the new one is confirmed, and needs a recent sign-in for accounts without a password.
- The server's log no longer shows whole email addresses from a relay's errors.

## [0.1.0] - 2026-11-18

The first release of Evora: a free, open-source design tool for interfaces,
products and ideas, with an infinite canvas, real-time teamwork and
interactive prototypes, now as a desktop app for Windows, macOS and Linux and
as a server you can host yourself.

**Downloads** (below, under Assets):

- **Windows** 10 and 11, 64-bit: `Evora-Setup-0.1.0.exe` (installer) or
  `Evora-0.1.0-portable.exe` (no install).
- **macOS**: `Evora-0.1.0-arm64.dmg` for Apple silicon, `Evora-0.1.0-x64.dmg`
  for Intel (or the `.zip` of each).
- **Linux**, 64-bit: the `.AppImage` (any distribution; make it executable
  first) or the `.deb` (Debian and Ubuntu).
- **Self-hosting**: `evora-server-0.1.0.tar.gz` (needs Node.js 24), or the
  container image `ghcr.io/shishirshastry/evora:0.1.0`. See the
  [self-hosting guide](https://github.com/ShishirShastry/evora/blob/main/docs/self-hosting.md).

**These builds are not code-signed.** Windows shows "Windows protected your
PC": choose *More info*, then *Run anyway*. macOS will not open the app at
first: right-click it and choose *Open*, or allow it under System Settings ->
Privacy & Security; if macOS says the app is damaged, run
`xattr -dr com.apple.quarantine /Applications/Evora.app` in Terminal. Automatic
updates work on Windows and with the Linux AppImage; on macOS, download new
versions by hand until the app is signed. The macOS and Linux builds have not
yet been tried on real machines; please report anything that goes wrong.

### Phase 10 - Desktop and production release

- **Desktop app** (Electron) for Windows, macOS and Linux: works fully offline,
  opens and saves `.evora`, `.fig` and SVG files on disk, recent files, a
  native menu, recovery of unsaved work after a crash, a save that asks where
  to save when the file's folder is gone, automatic updates from GitHub
  Releases, and hosting a team server from the app.
- **Self-hosting**: one process serves the app and the collaboration server;
  Docker and Docker Compose, systemd, nginx and Caddy examples, configuration
  by environment, `/api/health` and `/api/version`, graceful shutdown, a
  trusted-proxy setting and online backups (`npm run backup`).
- **Security review** with 17 fixes and a test that checks every one of the
  server's 98 routes; see [SECURITY.md](https://github.com/ShishirShastry/evora/blob/main/SECURITY.md).
- **Release pipeline** on GitHub Actions: checks on every push, and on a
  version tag installers for every platform, the self-hosting bundle and the
  container image.
- **Documentation**: a user guide with every keyboard shortcut, the API
  reference, the self-hosting guide and the desktop app's notes.
- "Save to version history" moved to Shift+Shift+S (Shift+S is
  Subtract).
- Known limitations are listed in
  [HANDOFF.md](https://github.com/ShishirShastry/evora/blob/main/HANDOFF.md).

## Before the first release

These phases were built between 2026-11-15 and 2026-11-17. Details, tests and
known limitations of each are in [HANDOFF.md](HANDOFF.md).

### Phase 9 - Ecosystem (2026-11-17)

- Version history: automatic and named versions for local and shared files,
  view, rename, restore (one undo step), and compare side by side or overlaid
  with a list of layer differences.
- Branches of shared files: update from main, merge with conflict review per
  layer, rollback; a merged branch is read-only.
- Plugins in a sandbox with permissions (read, write, export, ui, storage), a
  plugin manager, a development mode, developer documentation, four examples
  and a plugin directory on the server; widgets drawn by plugins (schema 26).
- The Community library: publish files, templates, UI kits and libraries,
  browse, search and duplicate.
- File management: projects, moving files, favourites, recents, search, and a
  trash that keeps deleted shared files for 30 days.

### Phase 8 - Collaboration (2026-11-17)

- A self-hostable collaboration server using only Node's built-ins: accounts,
  guests, workspaces with unlimited members, roles, invites and link sharing.
- Real-time editing that merges concurrent changes, live cursors and
  selections, following, offline edits merged on reconnect.
- Comments with replies, mentions and notifications.
- Continue with Google, off until the server is given its own OAuth client.
- Everything free and unlimited: no plans, seats or feature gates.

### The name and the interface (2026-11-17)

- The application is now Evora (files `.evora`; `.opendesign` files still open
  and are moved over), with the owner's logo and a new interface in the spirit
  of Figma's layout and Framer's dark theme.
- Gaps closed across feature areas (schema 25): mouse leave and mouse up
  triggers, key triggers with modifiers, paragraph spacing, inner shadows on
  text and groups, shadow spread on every shape, split at intersections,
  angular and diamond gradients in SVG and PDF export, code for a whole frame.

### Phase 7 - Export and production workflows (2026-11-16 and 17)

- Export as PNG, JPG, SVG and PDF with scales, suffixes and ZIP archives; copy
  as PNG, SVG and CSS; SVG files imported as editable layers.
- Developer Mode: inspection, measurements, CSS, SwiftUI and Compose code,
  assets, status, annotations and component code mapping.
- Figma `.fig` files: open one as an editable file, and save a copy as `.fig`,
  checked against a real Figma file (every layer, component, instance, style,
  variable, Auto Layout setting and interaction comes through). Not verified:
  that a file saved here opens in Figma.

### Phase 6 - Prototyping (2026-11-16)

- Connections, triggers, actions, transitions, Smart Animate, overlays, scroll
  behaviour, interactive components, variables, conditional logic and a
  presentation mode (schema 22).

### Phase 5 - Components and design systems (2026-11-16)

- Components and instances with overrides, reset, detach and swap; component
  sets, variants and component properties.
- Colour, text, effect and grid styles; variables with collections, modes,
  aliases and scopes (design tokens); libraries shared between files
  (schemas 18 to 21).

### Phase 4 - Auto Layout and responsive design (2026-11-16)

- Frames that lay out their children in rows or columns: padding, spacing,
  alignment, wrapping, hug contents, fill container, minimum and maximum
  sizes, absolute children, nested layouts (schemas 15 to 17).

### Phase 3 - Vector editing (2026-11-16)

- Vector networks, flatten to vector, the Pen and Pencil tools, point and
  handle editing, boolean operations and boolean groups, arcs, arrowheads and
  outline stroke (schemas 8 to 11).

### Phase 2 - Design functionality (2026-11-15 and 16)

- Groups, alignment, distribution and flips; text with styled parts, lists and
  justification, and the bundled Inter typeface; snapping, smart guides and
  distances; gradients, strokes, corner radii, effects and blend modes; images
  with crop and adjustments; constraints and layout grids; rulers and guides;
  masks; a colour picker; resizable panels and a light theme.

### Phase 1 - Editor foundation (2026-11-15)

- The infinite canvas with its own Canvas 2D renderer, the drawing tools,
  selection and transforms, frames, the layers panel, pages, the properties
  panel, undo and redo, menus and shortcuts, and files kept on this device
  with autosave.
