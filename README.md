# Habbo Hook

Mod tools for the Habbo HTML5 (classic-js) client: packet log and composer, plugins (with a community Store), and .hab / theme editors in Habbo’s own window style. Works on every official hotel and adapts to new client builds (header names for 128, 133, and 134 are built in).

Official builds ship on the [Chrome Web Store](https://chromewebstore.google.com/detail/hook-packet-tools/pfgfdpflkgkhipbohchbjblcpkcbjfgo) and [GitHub Releases](https://github.com/Femq/habbo-hook/releases). Plugins and pull requests are welcome.

- [Install](#install)
- [Features](#features)
- [Plugins](#plugins)
- [Contributing](#contributing)
- [Privacy](#privacy)
- [Build and releases](#build-and-releases)
- [Project layout](#project-layout)
- [Safety](#safety)

## Install
**Chrome Web Store.** Install the published listing (search for Hook Packet Tools / Habbo Hook).

**From a release.** Download `habbo-hook-<version>.zip` from [Releases](https://github.com/Femq/habbo-hook/releases) and unzip it. You get a `habbo-hook-extension/` folder.

**From source.** Clone this repo; the root *is* the extension (same layout as the release zip).

Then (release zip or source):
1. Open `chrome://extensions` and turn on **Developer mode**.
2. **Load unpacked** and pick the folder that contains `manifest.json`.
3. Open your hotel, click **Play in browser**, then **Launch Scripter**.

To update, replace the folder’s contents (or load the new folder) and press the reload icon on the extension.

Keys (click the game first): **Ctrl+Shift+M** Mod Tools, **Ctrl+Shift+H** Explorer. Double-click a tab to pop it out; press **v** or drop it on Explorer’s title bar to dock it back. Double-click a window’s title bar to shrink it to a pill or restore it. In chat: `:hookallow` allows sending for all plugins, `:hookstop` stops all plugin sending.

## Features
- **Packets**: live log with names, one-line summaries, decoded fields, structure, expression and hex; search, filters, export.
- **Composer**: build a packet from an expression or typed fields, checked against the client’s own signature; one packet per click.
- **Plugins** (Mod Tools → Plugins): import a `.js` plugin or install one from the Store. Built in: Chat Log, Presets, Build Tools, Floor Tools.
- **.hab editor**: XML/text editor and a pixel editor for the client’s asset bundles; edits are served to the client on reload.
- **Theme editor** and Habbo-styled windows read from your own client’s skin at runtime.
- **Debug**: window and component inspector.
- **Pop-out windows**: double-click a tab in Explorer to pop it out. Press **v** or drop it on Explorer’s title bar to dock it back. Double-click a window’s title bar to shrink it to a pill, or to restore it.

## Plugins
Write your own, or install approved ones from the Store.

| I want to… | Go to |
|---|---|
| Build a plugin | [docs/PLUGIN-GUIDE.md](docs/PLUGIN-GUIDE.md) |
| Look up the full API | [PLUGINS.md](PLUGINS.md) |
| Install or submit a community plugin | [habbo-hook-store](https://github.com/Femq/habbo-hook-store) |

Mod Tools → Plugins → **Store** lists plugins from [habbo-hook-store](https://github.com/Femq/habbo-hook-store). Downloads are checked against the SHA-256 in the registry; a plugin can only send packets after you allow it.

## Contributing
1. Clone the repo and **Load unpacked** the root folder.
2. Develop and test there (same shape as public release zips).
3. For plugins, use the [plugin guide](docs/PLUGIN-GUIDE.md) and [API reference](PLUGINS.md); submit community plugins via [habbo-hook-store](https://github.com/Femq/habbo-hook-store).
4. Open a pull request for fixes and improvements.

## Privacy
The extension collects **no personal data**, has no analytics or tracking, and runs in your browser. Full policy: [docs/PRIVACY-POLICY.md](docs/PRIVACY-POLICY.md).

## Build and releases
`node scripts/build.js` packs `dist/habbo-hook-<version>.zip` (version from `manifest.json`; Node 14+, no dependencies). Same input → same zip. Unpacks to `habbo-hook-extension/`.

Bump `version` in `manifest.json` and `extVersion` in `core/hook.js`, commit, then:

```
node scripts/build.js
gh release create v<version> dist/habbo-hook-<version>.zip --title "Habbo Hook <version>" --notes "What changed"
```

Tag-based automation: [docs/RELEASING.md](docs/RELEASING.md). Chrome Web Store updates are published separately.

## Project layout
```
manifest.json, rules.json   manifest; rule that blocks the original launcher
background.js               popout windows, Store downloads
core/       hook, patcher, adapt, loader, launch, fallback, state, notify, bridge, chat commands
data/       header names, decoding, summaries, composer signatures, .hab reader
ui/         windows, dialogs, theme, editors, debug, popout
plugins/    runtime.js (loader, API, Plugins window), store.js (Store), builtin/ (*.hook + load.js; sources not published)
store/      bundled registry (empty list)
docs/       plugin-building guide, privacy, releasing
scripts/    build.js (release zip), pack.js (plugin .hook packing; --builtins regenerates hooks + load.js)
```

## Safety
- Nothing is sent or changed unless you send it, or allow a plugin to (per plugin, listed packets only, rate limited, Stop all).
- Plugins run in the game page, so only install ones you trust.
- No Habbo assets are included; the look is read from your own client at runtime.
- Extension-originated network is limited to Habbo’s own game URLs and (when you use the Store) `raw.githubusercontent.com/Femq/habbo-hook-store/`. No analytics or telemetry.
