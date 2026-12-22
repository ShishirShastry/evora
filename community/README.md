# The Community

- `resources/`, `designs/`, `icons/`: what comes with Evora. `node community/build-index.ts` lists it in `public/community/`.
- `entry.ts`, `submission.ts`: check what people send in for the **public list**, for `.github/workflows/community-list.yml`.

## The public list

The list is the branch `community-list` of this repository (`index.json`, `files/`, `covers/`, `plugins/`), made by the workflow with the first entry. The app reads it from `raw.githubusercontent.com`, which may take five minutes to show a change. Do not merge that branch, and change it only through the labels below.

### Set up once

1. The issue form and the workflow work once they are on the default branch, `main`.
2. Make three labels: `community-entry` (the form adds it), `community-approved` and `community-removed`.
3. If branches are protected by a rule for all names, leave `community-list` out of it: the workflow pushes to it.

### Approve an entry

1. Open the issue. Wait for the comment that says what is in the .zip.
2. Download the .zip **from the issue**, unpack it, and look:
   - A file: open `file.evora` in Evora with **Import file…**. Is it what it says? Is it theirs to give away: no brands, bought icons or fonts, or photos of people? Nothing private on hidden layers or other pages? If the comment says it has code layers, read their code before you press Run.
   - A plugin: read the whole of its code (`code` and `ui` in `plugin.evora-plugin`). Does it do only what it says, and does it need each permission and internet address it asks for? If the code cannot be read, because it is packed or scrambled, ask for the source or say no.
3. Add the label `community-approved`. A comment says that it is listed, or why not.

Only people with write access can approve; a label from anyone else does nothing. The label lists exactly the .zip that was checked. If it was changed in the five minutes before, the label is refused and comes off: look at the .zip again, then add it again.

To say no, write why and close the issue. The .zip stays on GitHub until the issue is deleted.

### Update and remove

- **Update:** the same person edits the issue and puts a new .zip in place of the old one. After the new check, take the label off and add it again. A plugin needs a higher version.
- **Remove:** add the label `community-removed` to the entry's issue. Its files leave the list, but stay in the branch's history; if they must be gone altogether (someone's private data, say), delete the branch's history as well.
- **Reports** arrive as issues called "Report: …", with a link to the entry's issue.

### What the check does, and does not

It never runs what was sent, and has no token while it reads it. It limits the .zip's size, entries and names; reads the file or plugin with Evora's own parser and writes it again from what that understood; checks the cover by its bytes; and makes sure that an entry is replaced only by the GitHub account that sent it in, and that no plugin takes the ID of another. It cannot tell whether a plugin is honest or a design is stolen. That is what you look for.
