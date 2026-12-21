# Privacy Policy: Hook Packet Tools

_Last updated: 21 December 2026_

Hook Packet Tools (the "extension", also known as Habbo Hook) is an unofficial browser extension for the Habbo HTML5 web client. It is not made by or connected to the game's publisher.

## Summary
- It collects **no personal data**.
- It runs **entirely in your browser**.
- It has **no analytics, tracking or telemetry**.
- Nothing is **sold or shared**.

## What the extension handles
While you use the Habbo web client with the extension on, it reads the game's own network messages on that page (these can include chat, friend lists and room data) so it can show them to you in its tools. This information stays on your device. It is never sent to the developer or to anyone else.

Your settings, saved presets, wardrobe, installed plugins and optional chat log are stored in your browser's local storage on the Habbo page. You can delete them at any time from the extension's own settings or by clearing site data for the Habbo site.

## Network activity
The extension adds no servers of its own. The only network requests it makes are:
1. **The game itself.** The Habbo client's own launcher script and game data, loaded from the hotel's servers exactly as the normal client does. Packet traffic stays on Habbo's connection; the extension reads and (when you allow it) writes on that same game link - it does not open a second channel to ship your data elsewhere.
2. **Plugin Store (only when you use it).** Opening the Store tab, or Install / Update, downloads the plugin list, images and files from `raw.githubusercontent.com/Femq/habbo-hook-store/` only. That host is allowlisted in the extension; arbitrary URLs are not fetched. GitHub can see your IP address, as with any download from its servers. Each downloaded plugin is checked against a SHA-256 hash before it is installed.
3. **Update notes.** When you view patch notes or launch Scripter on a version whose notes have not yet been shown, the extension fetches `patch_notes.json` from `raw.githubusercontent.com/Femq/habbo-hook/main/patch_notes.json` (it is not bundled in the release zip). If that file is unreachable, the UI simply shows no remote notes. The GitHub request contains no personal data; GitHub can see your IP address.

## Plugins
Plugins are small programs you choose to install or import. Each one lists what it may do before you install it, and a plugin can only send game messages after you allow it. A plugin from a third party is governed by that plugin's own source and behaviour; every Store plugin links to its public source code.

## Data sharing
No data is sold, rented, traded or shared with third parties. No data is used for advertising, credit or lending decisions, or any purpose other than the extension's single purpose (tools for the Habbo web client).

## Children
The extension does not knowingly collect any information from anyone, including children.

## Changes
If this policy changes, the new version will be posted at this address with a new date.

## Contact
Questions or concerns: open an issue at https://github.com/Femq/habbo-hook/issues
