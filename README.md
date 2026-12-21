# Habbo Hook

Mod tools for the Habbo HTML5 (classic-js) client: packet log and composer, plugins (with a community Store and in-app Studio), and .hab / sprite / theme editors in Habbo's own window style. Works on every official hotel and adapts to new client builds (header names for build 140 are built in, with automatic header mapping for newer builds).

Official builds ship on the [Chrome Web Store](https://chromewebstore.google.com/detail/hook-packet-tools/pfgfdpflkgkhipbohchbjblcpkcbjfgo) and [GitHub Releases](https://github.com/Femq/habbo-hook/releases). Plugins and pull requests are welcome.

- [Install](#install)
- [Features](#features)
- [Screenshots](#screenshots)
- [Plugins](#plugins)
- [Contributing](#contributing)
- [Privacy](#privacy)
- [Build and releases](#build-and-releases)
- [Project layout](#project-layout)
- [Safety](#safety)

## Install
**Chrome Web Store.** Install the published listing (search for Hook Packet Tools / Habbo Hook).

**From a release.** Download `habbo-hook-<version>.zip` from [Releases](https://github.com/Femq/habbo-hook/releases) and unzip it. You get a `habbo-hook-extension/` folder.

**From source.** Clone this repo; the root *is* the extension (the release zip holds only the runtime files).

Then (release zip or source):
1. Open `chrome://extensions` and turn on **Developer mode**.
2. **Load unpacked** and pick the folder that contains `manifest.json`.
3. Open your hotel, click **Play in browser**, then **Launch Scripter**.

To update, replace the folder’s contents (or load the new folder) and press the reload icon on the extension.

Keys (click the game first): **Ctrl+Shift+M** Mod Tools, **Ctrl+Shift+H** Explorer. Double-click a tab to pop it out; press **v** or drop it on Explorer’s title bar to dock it back. Double-click a window’s title bar to shrink it to a pill or restore it. In chat: `:hookallow` allows sending for all plugins, `:hookstop` stops all plugin sending.

## Features
- **Packets**: live log with names, one-line summaries, decoded fields, structure, expression, and hex; search, filters, repeat filter, export of shown or all packets.
- **Composer**: build a packet from an expression or typed fields, checked against the client's own signature. Recent sends (load or resend), batch send with delay, repeat and Stop, and Traffic rules to block packets or replace incoming ones (off after each reload, clearly marked while on).
- **Plugin Studio** (Explorer -> Studio): live JS plugin editor with syntax highlighting, live error checking, built-in `? API` quick reference, starter templates (including Room Furni for API 8), Console, Install, and Export `.hook`.
- **Plugin Store & API 8** (Mod Tools -> Plugins): browse, install, and update SHA-256 verified community plugins or import `.js` / `.hook` files. Plugin API 8 adds shared room floor/wall furni state, shared furnidata caching, and Wired Variable FX alongside raw packet hooks. Built in: Chat Log, Presets (with `.hab` furni sprite rendering, Sprites toggle, and Opacity slider), Build Tools, Floor Tools.
- **.hab editor**: XML/text editor and a pixel editor for the client's asset bundles; edits are served to the client on reload.
- **Sprite editor**: splits a pet or furni sheet into size, layer, direction, and pose groups from the pack's own data, with pixel tools, group recolour, and a live preview.
- **Window Styles & Theme editor**: 6 Habbo window skins (Plain, Classic, Modern, Clean, Dark, and Leaderboard with rarity colour variants) plus a theme editor read from your own client's skin at runtime.
- **Inspector live edit**: inspect client windows and components, edit `X`, `Y`, `W`, `H`, `Visible`, and `Caption` live with Reset, and jump directly to the selected node's XML.
- **Admin Mode**: optional toggle in Settings that adds extra IDs, class names, coordinates, rotation, state, and owner details inside the client's info panels.
- **Pop-out windows**: double-click a tab in Explorer to pop it out. Press **v** or drop it on Explorer's title bar to dock it back. Double-click a window's title bar to shrink it to a pill, or to restore it.

## Screenshots

### Packet Logger and Composer
Follow incoming and outgoing traffic, search the log, inspect decoded packet details, and compose packets from the same workspace.

![Packet Logger alongside the Composer](docs/images/packet-logger-composer.png)

### Furniture previews and asset editing
Open a furniture `.hab` bundle to inspect its sprite assets and edit pixel art while keeping the furniture states and colors in view.

![Furniture bundle and sprite editor](docs/images/furniture-assets-editor.png)

### Pet previews and palette editing
Preview a pet's posture while testing palette colors and tint.

![Pet preview with palette and tint controls](docs/images/pet-preview-palette-editor.png)

### Plugin Studio
Write, run and debug plugins live in the Explorer Studio tab, with syntax highlighting and error checking.

![Plugin Studio editor](docs/images/studio.png)

### Installed Plugins
Manage installed plugins from Mod Tools, with status, settings and quick actions.

![Installed Plugins window](docs/images/plugins-installed.png)

### Plugin Store
Browse and install approved community plugins from the Store.

![Plugin Store](docs/images/plugin-store.png)

### Settings & Themes
Adjust startup, keybinds, window styles, Leaderboard colours and themes from the redesigned Settings page.

![Settings and themes](docs/images/settings.png)

## Plugins
Write your own in **Explorer -> Studio** or your favourite editor, or install approved ones from the Store. Always target `// @api 8` for new plugins.

| I want to… | Go to |
|---|---|
| Build a plugin / Plugin API 8 reference | [PLUGINS.md](PLUGINS.md) |
| Install or submit a community plugin | [habbo-hook-store](https://github.com/Femq/habbo-hook-store) |

Mod Tools → Plugins → **Store** lists plugins from [habbo-hook-store](https://github.com/Femq/habbo-hook-store). Downloads are checked against the SHA-256 in the registry; a plugin can only send packets after you allow it.

## Contributing
1. Clone the repo and **Load unpacked** the root folder.
2. Develop and test there (same shape as public release zips).
3. For plugins, see [PLUGINS.md](PLUGINS.md); submit community plugins via [habbo-hook-store](https://github.com/Femq/habbo-hook-store).
4. Open a pull request for fixes and improvements.

## Privacy
The extension collects **no personal data**, has no analytics or tracking, and runs in your browser. Full policy: [docs/PRIVACY-POLICY.md](docs/PRIVACY-POLICY.md).

## Build and releases
`node scripts/build.js` packs a local candidate to `dist/builds/habbo-hook-<version>.zip` (version from `manifest.json`; Node 14+, no dependencies). Same input → same zip. Unpacks to `habbo-hook-extension/`. Published ZIPs are archived separately under `dist/published/`; don't upload a candidate until it has been tested and its version confirmed.

Bump `version` in `manifest.json` and `extVersion` in `core/hook.js`, commit, then:

```
node scripts/build.js
gh release create v<version> dist/builds/habbo-hook-<version>.zip --title "Habbo Hook <version>" --notes "What changed"
```

Tag-based automation: [docs/RELEASING.md](docs/RELEASING.md). Chrome Web Store updates are published separately.

## Project layout
```
manifest.json, rules.json   manifest; rule that blocks the original launcher
patch_notes.json            version-keyed release notes, fetched from GitHub by the Scripter UI (not bundled)
background.js               popout windows, Store and patch-note downloads
core/       hook, patcher, adapt, loader, launch, fallback, state, notify, bridge, chat commands
data/       header names, decoding, summaries, composer signatures, .hab reader
ui/         windows, dialogs, theme, editors, debug, popout
plugins/    runtime.js (loader, API, Plugins window), store.js (Store), builtin/ (*.hook + load.js; sources not published)
store/      bundled registry (empty list)
docs/       guides, privacy/release docs, README screenshots
scripts/    build.js (release zip), pack.js (plugin .hook packing; --builtins regenerates hooks + load.js)
dist/       published/ (published ZIP archive), builds/ (local candidates), testing/ (local unpacked tests and baselines)
```

## Safety
- Nothing is sent or changed unless you send it, or allow a plugin to (per plugin, listed packets only, rate limited, Stop all).
- Plugins run in the game page, so only install ones you trust.
- No Habbo assets are included; the look is read from your own client at runtime.
- Extension-originated network is limited to Habbo’s own game URLs and the Store files at `raw.githubusercontent.com/Femq/habbo-hook-store/` (when you use the Store). Patch notes are fetched from `raw.githubusercontent.com/Femq/habbo-hook/main/patch_notes.json`. No personal data, analytics or telemetry is sent.
