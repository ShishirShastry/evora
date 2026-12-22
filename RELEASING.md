# Releasing Evora

How a version of Evora is built, published and found by the copies people have
installed. Everything here runs on GitHub Actions from the files in
`.github/workflows/`; nothing is built or uploaded from a personal machine.

## Versions

- The version in `package.json` (`"version"`) is the app's version. The
  desktop app, the update files and the self-hosting bundle all take it from
  there.
- A release is the git tag `vX.Y.Z` for that same version. The release
  workflow stops if the tag and `package.json` disagree.
- [Semantic Versioning](https://semver.org/): while the version starts with
  `0.`, a minor step (0.1 -> 0.2) may change things people rely on; a patch
  step (0.1.0 -> 0.1.1) only fixes. A change to the document schema that
  older versions cannot open is at least a minor step.
- [CHANGELOG.md](CHANGELOG.md) collects changes under `## [Unreleased]` as
  they are made.

## Cutting a release

A merge to `main` never makes a release. One deliberate step does:

**Actions -> Cut a release -> Run workflow**, on `main`:

- **What to release:** `minor` for new features (1.3.0 -> 1.4.0), `patch` for
  fixes only (1.3.0 -> 1.3.1), `major` (1.3.0 -> 2.0.0), `again` (below), or an
  exact version higher than the current one, such as `1.4.1`.
- **Publish it when every check has passed:** on, people and installed copies get
  the version without another step. Off, it stops at a draft to look at first.
- **Only show the version and the notes:** a trial that changes nothing. The
  notes are on the run's summary page.

It then does the rest by itself, usually in 10 to 15 minutes:

1. Stops unless CI has passed on the newest commit of `main`.
2. Sets the version in `package.json` and `package-lock.json`, turns
   `## [Unreleased]` in `CHANGELOG.md` into `## [X.Y.Z] - date` (the release's
   description) and commits that to `main` with the tag `vX.Y.Z`. It stops if
   nothing is under "Unreleased".
3. Starts the Release workflow on the tag (next section). If any job fails,
   nothing is published.
4. With publishing on, checks that the draft holds every file and publishes it.
5. Points the download links in `README.md` and `website/index.html` at the new
   version (`release-links.yml`), and publishes the website. This also runs when
   a draft is published by hand. The website's "Evora X.Y" news line is not
   changed: write that by hand.

The steps that change files are `scripts/release.ts`.

**When a build fails,** no release was published, but `main` already has the new
version, and the container image may already be out (the *self-host* job pushes it
as soon as its own checks pass). When GitHub had no free Mac, `wait-for-mac.yml` asks again by itself for up to
five hours. If it was another passing problem, re-run the failed jobs. If it needs a fix,
merge the fix (with its note under the version's own section of `CHANGELOG.md`),
then run **Cut a release** with `again`: it deletes the unpublished draft and
its tag, tags the newest `main` with the same version and builds it. A version
that has been published is never built again: release a higher one.

### By hand

Setting the version and the changelog yourself, committing and pushing the tag
`vX.Y.Z` still works. The Release workflow then stops at a draft.

## What the Release workflow does

1. **Watch Actions -> Release.** It runs these jobs:
   - *prepare*: checks the tag against `package.json`, takes the notes from
     the changelog and opens a **draft** release for the tag.
   - *desktop* (Windows, macOS, Linux): `npm run dist:desktop -- --publish always`
     builds the installers with electron-builder and uploads them, with the
     update files, into the draft. On macOS one job builds both Apple silicon
     (arm64) and Intel (x64), so one `latest-mac.yml` lists both. Then each
     job runs the desktop app's tests (`npm run e2e:desktop`) on its own system.
     Pull requests do not wait for a Mac, so this is where the Mac tests must pass
     for a release. After that each job **smoke-tests** what it built on its own system: it installs the
     Windows installer silently, opens each Mac disk image (the Intel one
     through Rosetta), installs the `.deb` and runs the AppImage, and starts the
     app with `--smoke-test` (electron/smoke.ts). The app's window must load
     the app and reach the desktop bridge, and the team server packed with it
     must start with the app's own Node and answer. The portable Windows build
     is not started.
   - *self-host*: builds the web app, packs it with the server into
     `evora-server-X.Y.Z.tar.gz` (with a `.sha256`), checks that it starts and
     answers `/api/health`, attaches it to the draft, and, if `deploy/Dockerfile`
     exists, builds the container image, starts it, checks that it answers
     `/api/health` and serves the app, and pushes it as
     `ghcr.io/<owner>/<repo>:X.Y.Z` and `:latest`.
   - *publish* (only when "Cut a release" asked for it): after all of the above
     have passed, checks that no file is missing and publishes the draft.
2. **Check the draft** (Releases -> the draft for vX.Y.Z), when it was not
   published for you. It should hold:
   - Windows: `Evora-Setup-X.Y.Z.exe`,
     its `.blockmap`, and `latest.yml`;
   - macOS: a `.dmg` and a `.zip` for each of arm64 and x64, their
     `.blockmap`s, and `latest-mac.yml`;
   - Linux: the `.AppImage` (and any `.deb`), and `latest-linux.yml`;
   - `evora-server-X.Y.Z.tar.gz` and its `.sha256`.

   Download at least one installer and try it.
3. **Publish the draft** (Edit -> Publish release), **only if every job of the
   Release run is green.** The desktop jobs upload into the draft before their
   tests run, so a draft can hold installers that failed them. Only now can people and
   installed copies see it. To withdraw a bad release, delete it (or mark it
   as a pre-release) and release a higher version; never re-use a tag.

To try the builds **without releasing**, run Actions -> Release -> "Run
workflow" on a branch. Nothing is published then; the installers and the
bundle are kept as workflow artifacts for 14 days.

## Adding a missing platform to a release

If one platform's build failed, was cancelled or never got a runner after the
release was published, build it again from the release's own tag and add its
files to the release:

1. Actions -> Release -> "Run workflow" (on `main`).
2. **Tag:** the release's tag, for example `v0.2.0`.
3. **Platforms:** the one that is missing (`windows`, `macos` or `linux`), or `all`.

The chosen platforms are built from that tag (not from `main`) and their files,
update files included, are uploaded into the release with `gh release upload
--clobber`, replacing files of the same name. The self-hosting bundle and the
container image are left alone. From a terminal:

```sh
gh workflow run release.yml --repo ShishirShastry/evora -f tag=v0.2.0 -f platforms=macos
```

This is how the macOS files were added to 0.2.0, whose macOS job was
cancelled before it got a runner.

## How automatic updates find a release

The desktop app uses `electron-updater` with the GitHub provider. When it
checks for updates it asks GitHub for the repository's **latest published
release** (drafts and pre-releases are not offered) and reads the update file
for its platform from it:

| Platform | File it reads | What it downloads |
|---|---|---|
| Windows | `latest.yml` | the NSIS installer, in pieces using the `.blockmap` where it can |
| macOS | `latest-mac.yml` | the `.zip` for the Mac's own architecture |
| Linux | `latest-linux.yml` | the `.AppImage` |

Each file names the version, the file and its SHA-512. If the version is
higher than the running app's, the update is downloaded and installed as the
desktop app's code decides (on quitting, or when the person accepts).
Publishing the draft is what makes an update reach people; deleting a release
stops offering it.

Where the app looks is set by the `publish` section of the electron-builder
configuration (the GitHub owner and repository); electron-builder writes it into
the app as `app-update.yml` when it builds.

What does **not** update itself: the `.deb` package (update it by installing
the new one), the self-hosted server (download the new bundle or pull the new
image), and, while builds are unsigned, macOS (see below).

## Unsigned builds, and what that means for people

There are no code-signing certificates yet, so every installer is **unsigned**.

- **Windows.** SmartScreen shows "Windows protected your PC" when the
  installer is first run; people have to choose "More info" and then
  "Run anyway". Some antivirus programs are more suspicious of unsigned
  installers. Automatic updates still work.
- **macOS.** Gatekeeper does not open an app that is not signed and notarized
  by Apple. Without a certificate the workflow signs the app **ad hoc**
  (`-c.mac.identity=-`, with the hardened runtime off), so that the bundle's
  signature is complete and valid. The first time it is opened, macOS says it
  cannot verify Evora; people choose Done, then System Settings -> Privacy &
  Security -> "Open Anyway", once. (Builds up to 0.1.0 were not signed ad hoc:
  only Electron's executable carried a signature, which no longer matched the
  bundle, so macOS called a downloaded copy "damaged" and the only way in was
  `xattr -dr com.apple.quarantine /Applications/Evora.app` in Terminal.) **Automatic updates
  do not work on macOS without signing** (macOS refuses to swap in an update
  that is not signed by the same developer), so Mac users have to download each
  new version by hand until the app is signed. From 0.2.1 the app tells them:
  a Mac copy that is not signed with a Developer ID looks for a new version
  without downloading it, and offers the new version's disk image for that Mac
  (once per version when it starts, and every time from Check for updates…).
  Copies of 0.2.0 and earlier only report an error from the menu.
- **Linux.** Linux packages are not signed by this pipeline either; AppImages
  run once they are made executable, and their updates work.

## Turning code signing on later

Nothing in the workflows has to change: the *desktop* job turns signing on by
itself when the secrets below exist, and leaves it off when they do not. Add
them under the repository's Settings -> Secrets and variables -> Actions ->
"New repository secret".

### Windows

1. Get a code-signing certificate (an OV or EV certificate from a certificate
   authority, exported as a `.pfx`/`.p12` with its private key). Note: EV
   certificates and many newer OV ones are only issued on hardware tokens or
   cloud signing services, which cannot be put in a secret; those need
   electron-builder's `win.signtoolOptions` / Azure Trusted Signing settings
   instead, a change to the desktop configuration.
2. Encode the file: `base64 -w0 certificate.p12` (macOS: `base64 -i certificate.p12`).
3. Add the secrets `CSC_LINK` (the base64 text) and `CSC_KEY_PASSWORD` (its
   password).

### macOS (signing and notarization)

1. In an Apple Developer account, create a **Developer ID Application**
   certificate and export it with its private key from Keychain Access as a
   `.p12`.
2. Add `CSC_LINK` (the `.p12` as base64) and `CSC_KEY_PASSWORD`. When the Windows
   and Mac certificates differ, the Windows one can go in `WIN_CSC_LINK` /
   `WIN_CSC_KEY_PASSWORD` instead, which electron-builder prefers on Windows;
   the workflow then needs those two names added to its signing step.
3. For notarization add `APPLE_ID` (the account's email), `APPLE_APP_SPECIFIC_PASSWORD`
   (made at appleid.apple.com -> Sign-In and Security -> App-Specific Passwords)
   and `APPLE_TEAM_ID` (the 10-character team ID from the developer account).
   Notarization runs only when all three and `CSC_LINK` are present.
4. The desktop configuration needs the hardened runtime and entitlements that
   Electron needs (`mac.hardenedRuntime`, `mac.entitlements`), which is part of
   the desktop app's own configuration.

The next tagged release is then signed (and notarized); the log of the
*desktop* job says "Code signing: ON" and "Notarization: ON".

## Settings the repository needs

- **Settings -> Actions -> General -> Workflow permissions:** "Read and write
  permissions". The workflows ask only for what each job needs (`contents:
  write` to create the release and upload files, `packages: write` for the
  container image), but GitHub caps every job at this setting.
- **Container image (optional).** The first push creates the package
  `ghcr.io/<owner>/<repo>` as private; make it public under the package's
  settings if anyone should pull it without signing in. Set the repository
  variable `PUBLISH_CONTAINER_IMAGE` to `false` to stop pushing images.
- **Branch protection (optional):** none is set today. If `main` gets a rule
  that requires pull requests or checks, let GitHub Actions bypass it, or
  "Cut a release" and "Release links" cannot commit to `main`.
- **Private vulnerability reporting (recommended):** Settings -> Code security,
  so the issue template's security link works.

## Files

| File | What it does |
|---|---|
| `.github/workflows/ci.yml` | Checks on every push and pull request to `main` |
| `.github/workflows/desktop.yml` | The desktop app's tests on Windows, macOS and Linux |
| `.github/workflows/cut-release.yml` | The one step that makes a release: version, notes, tag, and the start of the builds |
| `.github/workflows/release.yml` | Builds, tests and publishes the release, on a `vX.Y.Z` tag or by hand |
| `.github/workflows/release-links.yml` | Moves the download links to a release once it is published |
| `scripts/release.ts` | The release steps that change files |
| `.github/dependabot.yml` | Weekly pull requests for npm packages and actions |
| `.github/ISSUE_TEMPLATE/`, `.github/pull_request_template.md` | Forms for issues and pull requests |
| `CHANGELOG.md` | What changed in each version |
