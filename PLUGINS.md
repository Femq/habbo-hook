# Plugin reference (plugin API 7)

New to plugins? Start with the [plugin-building guide](docs/PLUGIN-GUIDE.md) (a short guide with API snippets). This file is the full reference.

Plugins add features to the packet tool: chat logging, room logging, presets and so on. They are opened from
**Mod Tools → Plugins**. That window lists every installed plugin with its name, version, author, description, an
**Enabled** toggle, **Open** (starts the plugin / shows its window) and **Remove** (imported plugins only, with a confirm). The
**Store** tab lists approved plugins to install and update (see [Store](#store)).

### Lifecycle (enable vs open)
By default a plugin is a **session** plugin:
- **Enabled** only means it is installed and available. It does **not** register packet handlers, intercepts or jobs.
- **Open** starts the plugin (runs its script) and should show its window (`api.onOpen(() => win.show())`).
- **Closing the last open window** stops the plugin: jobs abort, intercepts and handlers are removed. Open again to start fresh.
- Installing or turning Enabled on alone must not send packets or leave place/intercept hooks armed.

Opt into always-on with `@background true` in the header (Floor Tools only among built-ins). Background plugins start when Enabled and keep running with their window closed. Session is the right default for Chat Log and for anything that places furni, intercepts clicks or auto-acts.

Plugins can read packets, show windows, and **send packets when you allow it**. Sending is off for
every plugin until you say yes: the first time a plugin tries to send, a Habbo dialog asks **Allow / Not now**, and the
**Can send** toggle on its row in the Plugins window turns it on or off at any time. See [Sending](#sending).

## Install a plugin
- **Import plugin** (pick a file), or drag a file onto the Plugins window.
- Accepted files: `.js` or `.habplugin`, up to 512 kB, with the header below. A Habbo-styled dialog shows the name,
  version, author and description before anything runs. Importing a plugin with the same `@id` updates it.
- Installed plugins are stored in this browser (IndexedDB `habboHookPlugins`). Background ones start again on the next load when enabled; session ones wait for **Open**.
- Or install from the **Store** tab: approved plugins from the [habbo-hook-store](https://github.com/Femq/habbo-hook-store) registry (see [Store](#store)).
- Built-in plugins (Chat Log, Presets, Build Tools, Floor Tools) ship with the extension, are on by default and can be turned off. They cannot be removed. Only Floor Tools is `@background`; Chat Log, Presets and Build Tools are session (Open to use, close to stop).

## File format
One plain JavaScript file. A header block, then the plugin's code. The code is the body of a function that receives `api`.
```js
// ==HabboPlugin==
// @id          my-plugin            (required, 2-63 chars: a-z 0-9 . _ -, unique)
// @name        My Plugin            (required)
// @version     1.0.0                (required)
// @author      You
// @description One line about what it does.
// @api         7                    (plugin API version it needs; default 1)
// @background  true                 (optional: run while Enabled even with the window closed; default = session)
// @permissions send                 (optional: asks for send permission; without it the plugin only reads)
// @sends       MoveObject, UseFurniture   (optional: the only packets it may send; empty = any, with a warning)
// @injects     ObjectAdd, ObjectRemove    (optional, the only packets api.inject may show to your client)
// ==/HabboPlugin==
api.onPacket('in', 'Chat', p => api.log(p.chat.userName, p.chat.text));
```
Why this format: one file is easy to share, read before installing and drag in; no zip or build step; the header can
be read without running the code. 
## .hook files
A plugin can also ship as a `.hook` file: the `.js` source compressed into one container (`HOOK/1` header + deflate + base64). Build with `node scripts/pack.js`. The extension and Store accept `.js` and `.hook` alike; a `.hook` is decoded, then loaded exactly like a `.js`. It deters casual reading only, since page code is recoverable. Built-in plugins ship as `.hook` + generated `plugins/builtin/load.js` only (maintainers run `node scripts/pack.js --builtins` from private sources before commit/release).

## How plugin code is loaded (page CSP)
Plugins run in the game page (the same "MAIN world" as the hook), because that is where packets and the tool windows are.
The Habbo client page sends `Content-Security-Policy: script-src 'self' 'unsafe-eval' 'unsafe-inline' …` (checked on
www.habbo.com/client and www.habbo.fi/client on 3 Dec 2026). So:
1. The plugin body is wrapped as a function and added as an inline `<script>` with `//# sourceURL=habbo-plugin:<id>.js`
   (good stack traces; errors are attributed to the plugin).
2. If inline scripts were blocked, it falls back to `new Function` (needs `'unsafe-eval'`).
3. If both were blocked, the plugin shows "the page blocks both inline scripts and eval (CSP)" and does not run. A
   sandboxed iframe was not needed: it would inherit the same CSP, and it could not see packets without a message bridge.
Built-in plugins are extension files and load like the rest of the extension, so they do not depend on the CSP.

Background plugins start in the frame where the client runs (on its first packet, or when you open the Plugins window there). Session plugins start when you press **Open**.

## Errors never break the client
Every call into a plugin is guarded: start-up, packet handlers, room/user events, window and menu handlers, timers from
`api.setTimeout`, and async errors that come from the plugin's own file (matched by its sourceURL). Errors are listed on
the plugin's row in the Plugins window (count, time, where, message; the stack is in the tooltip). A plugin that throws
25 times in 5 seconds is stopped; **Retry** starts it again. A plugin that crashes while starting shows "error". The
packet log, the client and the other plugins keep running.

Plugins run with page access, so a malicious plugin could still do what any page script can do. The guard keeps
mistakes from breaking things; it is not a security sandbox. Only install plugins from people you trust.

## API (`api`, frozen)
### Packets
- `api.onPacket(dir, filter, handler)` → `unsubscribe()`. `dir` is `'in'`, `'out'` or `'both'`. `filter` is a packet
  name (`'Chat'`), a header number (`1538`), an array of those, `'*'`/`null` for all, or a function `p => boolean`.
  Also `api.onPacket({ dir: 'in', name: 'Chat' }, handler)`.
  Names follow the per-build table (built-in for build 128, auto-mapped for new builds), so name filters keep working
  when header numbers change.
- The handler gets a read-only packet `p`:
  - `p.dir`, `p.header`, `p.name` (or `null`), `p.time` (ms), `p.seq`, `p.length`, `p.manual` (sent/injected from the Composer)
  - `p.bytes`: a copy of the payload (after the 2-byte header)
  - `p.fields`: the decoded values in order, `p.named`: `{ label: value }` for fields with known names, `p.structure`
    (for example `isiii`). Decoding uses the same decoder as Explorer (client parser structures, then a predictor) and
    only runs when you read these.
  - `p.chat` (incoming Chat, Shout, Whisper only; else `null`): `{ type: 'normal'|'shout'|'whisper'|'wired', bubble,
    wiredReason, index, userName, userId, userKind ('user'|'pet'|'bot'), bot, self, text, styleId, gesture, hideUsername,
    location, links }`.
### Room and users (core state tracker)
- `api.room()` → `{ id, name, ownerId, ownerName, visit, enteredAt, userCount }` (id `null` outside a room)
- `api.users()` → `[{ index, id, name, figure, motto, gender, type, kind, x, y, z, dir, headDir, idle, status, to }]`, `api.user(index)`, `api.userName(index)`.
  Positions follow UserUpdate, `idle` follows Sleep, `to` is the walk target (`{ x, y, z }` or `null`).
- `api.self()` → `{ id, name, figure, index, gender, respectTotal, respectLeft, petRespectLeft }` (UserObject, FigureUpdate, RespectNotification)
- `api.friends()` → `[{ id, name, gender, online, followingAllowed, figure, motto, categoryId, relationship }]`, `api.friend(id)`: kept by the core from
  login (FriendListFragment / FriendListUpdate), so a plugin started later sees the whole list.
- `api.on('room' | 'users' | 'self' | 'move' | 'friends' | '*', fn)` → `unsubscribe()`. `users` events carry `{ added, removed, changed }`,
  `move` a list of moved users, `friends` `{ all }` or `{ changed, removed }`.
- `api.mods()` → `{ ctrl, shift, alt }` held now. `api.alert(text, { title, habbo, flash, os })`: Habbo popup + title blink + OS notification
  while the tab is in the background (max one per 2 s per plugin).
- Built from OpenConnection / RoomReady / RoomEntryInfo (room id, a new visit each time you enter), GetGuestRoomResult
  (name, owner), Users / UserRemove / UserChange (who is in the room), UserObject (you), CloseConnection (left).
  If UserObject was missed, your room index is learnt from the echo of your own chat.
- `api.packetName(dir, header)`, `api.hotel()`, `api.build()`
### Windows and UI
- `api.ui.window(title, { id, width, height, minWidth, minHeight })` → window handle: `body` (put your DOM here),
  `element`, `show()`, `hide()`, `close()`, `toggle()`, `setTitle(t)`, `isOpen`, `popOut()` (moves it into its own
  browser window; closing that window docks it back), `dock()`, `poppedOut`, `document` (the document it is in now),
  `onClose(fn)`, `onResize = fn`, `onPopOut = fn`. `parent` / `setDock(parent, fn)` / `snapBack()`: a section window
  snapped out of a parent can show a dock (`v`) control; `snapBack()` (or dropping it on the parent's title bar) re-attaches it and
  should reopen the parent (`reveal()` shows it, expanded). `popOut()` opens a real browser popup (no address bar) through the
  extension (`background.js`); the window is mirrored live into it, so keep handlers on the real elements (they run in the game page).
  `compact`, `setCompact(v)`, `onCompact(fn)`, `setStatus(text, on)` (a small chip in the title bar while the window is open; call it for
  anything worth a glance, e.g. "ON" or "3 sel"). Compacted windows shrink to a short title-sized pill (click the pill or the compact toggle to restore). Windows are Habbo-styled like the other tool windows, draggable,
  resizable, kept on screen, and remember their size and place. Keys and clicks in them never reach the game.
- `api.ui.contextMenu(event, [{ label, action, disabled }, '-', …])` (works in popped-out windows too)
- `api.ui.el(tag, props, ...children)` small DOM helper (`class`, `text`, `style` object, `onclick` etc. are guarded)
- `api.ui.style(css)` → `remove()`; styles go into the tool's shadow DOM. Scope them to a class you add to `window.element`.
- `api.ui.overlay({ interactive, cursor })` → a viewport-sized overlay handle with `element`, `setInteractive(on)`, `setCursor(cursor)`, and `destroy()`. The layer is click-through unless enabled, sits below Hook windows, and is removed when the plugin stops.
- `api.ui.shortcut(combo, handler, { when, allowInInput })` → unsubscribe function. Shortcuts are active only while `when(event)` is true (if supplied), and ignore text-entry fields by default. Return `false` from the handler to leave the key event untouched.
- `api.ui.captureRoom(clickEvent)` → Promise of `{ blob, width, height, view }`: a PNG of the current room drawn by the client's own screenshot renderer (the same image Habbo's `:screenshot` saves: the whole room at 100% zoom, no windows), without opening a save dialog and without sending anything. `view` describes the live screen so you can line things up: `scale` (current zoom), `offsetX`/`offsetY` (room position on screen), `originX`/`originY` (where the room's top-left sits in the image's room space) and `baseWidth`/`baseHeight` (room view size). A screen point (x, y) in the room view lands at `((x - offsetX) / scale - originX, (y - offsetY) / scale - originY)` in the image. Pass the real click event; rejects when the client hook is unavailable (unsupported build) or you are not in a room.
- `api.ui.toast(text)`, `await api.ui.confirm(title, text, okLabel)` (Habbo dialog)
- `api.onOpen(fn)`: what **Open** in the Plugins window does (after the runtime has started a session plugin). Show your window here.
### Client UI (API 7): `api.ui.client`
Hide, restyle or replace parts of the game's own UI. Infrastructure only: the client's internal names change every
build, so Hook finds each part by structure. On an unknown build `available` is `false`, calls return
`{ ok: false, supported: false }` and nothing changes.

Part ids: `toolbar`, `friendbar`, `chatinput`, `infostand`, `roomtools`, `purse`, `navigator`, `catalog`, `inventory`,
`friendlist`, `messenger`. Navigator, catalogue, inventory, friend list and messenger are rebuilt each time they open,
so a hide or style is re-applied automatically when they reappear. `roomtools` and `purse` are experimental.

- `api.ui.client.available` → `true` when the client UI hooks are present.
- `api.ui.client.list()` → array of capability objects (below), one per part id.
- `api.ui.client.capabilities(id)` → `{ id, label, supported, present, onDemand, experimental, hide, show, style: { alpha, tint, filter }, replace, forward: [...], owner }`.
  `present` = the part exists right now. `forward` lists the verified actions for `replace` (`'send'` for `chatinput`, `'click'` for `toolbar`). `owner` = the plugin id holding it, or `null`.
- `api.ui.client.hide(id)` / `show(id)` → `{ ok, id, supported, reason? }`. Hidden parts also stop taking clicks.
  If the client tries to show a hidden part, Hook keeps it hidden and remembers the request; restoring puts back what the client last asked for.
- `api.ui.client.style(id, { alpha, tint, filter })` → result. `alpha` 0–1, `tint` number or `"#rrggbb"`, `filter` a Pixi filter or array (`null` clears). Pass `{}` to clear the style.
  `tint` and `filter` need the Pixi hook (`capabilities(id).style.tint`).
- `api.ui.client.replace(id, { mount(el, ctx), unmount() })` → result. Hides the original and gives you `el`, a page element kept on top of the original's place (follows moves and resizes).
  `ctx.rect` (page pixels, plus `rect.stage` in game pixels), `ctx.forwards` (available actions), `ctx.forward(action, ...args)`:
  - `chatinput`: `ctx.forward('send', text, { mode: 'talk' | 'shout' | 'whisper', to })` sends through the client's own chat path.
  - `toolbar`: `ctx.forward('click', 'navigator')` acts like clicking that toolbar icon. Icons: `navigator`, `catalogue`, `inventory`, `memenu`, `games`, `help`, `achievements`, `progression`, `stories`, `reception`, `home`, `guide`, `builder`, `camera`, `wired_menu`, `roominfo`, `zoom`.
  - `forward` must be called from a real click or key press, and throws when the action is not available. Parts with no verified action are display-only.
  - If `mount` throws, the part is restored.
- `api.ui.client.restore(id)` → `true` if something was undone. `restoreAll()` → number of parts restored. Both only touch your own changes.
- `api.ui.client.on(id, 'created' | 'shown' | 'hidden' | 'disposed' | 'moved', fn)` → unsubscribe. `fn({ id, type, rect, suppressed })`; `suppressed: true` means the client tried to show a part you hid.
- `api.ui.client.find({ name } | { tag })` → handle or `null` (**experimental**). Looks up a client window by its layout name or tag; pass the handle anywhere an id is accepted. `handle.window` is the raw client object, which can change with any client update.
- `api.ui.client.pixi()` → `{ app, stage }` or `null` (**unstable**). The game's Pixi application, for advanced plugins. Not a stable API: no guarantees between client builds.

Ownership: the first plugin to change a part owns it; another plugin's `hide` / `style` / `replace` on it throws a clear error until the owner restores it.
Everything a plugin changed is restored when it stops, is disabled or removed, crashes, or the page unloads. **Settings → Advanced → Restore client UI** undoes every plugin's changes at once.

```js
// @api 7
const c = api.ui.client;
if (!c.available) return api.ui.toast('Client UI is not supported on this client version');
c.hide('toolbar');
c.style('friendbar', { alpha: 0.4 });
api.onUnload(() => c.restoreAll());   // optional: stopping restores anyway
```
### Storage, files, logging, time
- `api.storage.get(key, default)`, `.set(key, value)`, `.remove(key)`, `.keys()`: async, per plugin, JSON values, IndexedDB.
- `api.download(filename, text, mime = 'text/plain')`: saves a file from the page with a download link. `text` may be a string, `Blob`, `ArrayBuffer` or typed array. Folder parts and unsafe characters are removed from the filename.
- `api.log(...)`: shown under the plugin in the Plugins window (last 50 lines) and in the console.
- `api.formatTime(ms)` → `11:22pm` (or `23:22` with the 24h setting)
- `api.setTimeout(fn, ms)` / `api.clearTimeout(id)`: cleared when the plugin stops.
- `api.onUnload(fn)`: runs when the plugin is turned off, removed, updated, or (session plugins) when its last window closes. Windows, styles, packet and state
  subscriptions and `api.setTimeout` timers are cleaned up automatically.
### Sending
- `await api.send(name | header, ...fields)`: sends one packet to the server. Fields: string → `s`, integer → `i`,
  boolean → `B`, array → count + items, `api.types.short/byte/long/int/string/bool/bytes(v)` for other types,
  `Uint8Array` → raw bytes. Example: `await api.send('MoveObject', id, x, y, rot)`.
- `await api.sendRaw(name | header, bytes)`, `api.encode(fields)` → bytes, `api.writer()` / `api.reader(bytes)` (also
  `p.reader()` on a packet: `.i() .s() .B() .b() .u() .l() .ints() .strs() .pos .left .eof`).
- `api.waitFor(dir, filter, { timeout = 5000, match })` → the next matching packet; `api.sleep(ms)`.
- `api.job(label, { stopOnRoomChange = true })` → a job with the same `send / waitFor / sleep / pickTile / nextLine`, plus
  `progress(text)`, `check()`, `onAbort(fn)`, `abort(reason)`, `done()`, `aborted`. Use a job for anything longer than
  one packet: every stop below aborts it at the next await.
- `api.block('in' | 'out', names, onBlocked)` → `release()`: hides incoming packets from the client, or stops the user's
  own outgoing packets, while you need it (for example a reply you asked for). Needs send permission.
- `api.notice(text)`: a whisper bubble in the game chat that only you see (max 6 per second; falls back to a toast).
- `api.sending`: `allowed`, `request()` (shows the dialog), `stopped`, `live`, `stopAll()`, `limits`.
- `api.commands`: `available`, `register(':cmd' | [':a', ':b'] | RegExp | fn, handler)` → `unregister()`;
  only an exact command token we own is vetoed (`:cmd` or `:cmd args`, never a prefix of a longer word). Habbo commands (`:floor`, `:pickall`, `:chooser`, `:furni`, …) always pass through. `watchTiles(fn)` keeps reporting the tiles the user clicks in the room (`fn({ x, y, ctrl, shift, alt })`, the walk is not sent) until
  you call the returned `off()`; needs no send permission. `nextLine()` (the next thing you type) and `pickTile()` (the next tile you
  click; you do not walk). Needs the client's `out-veto` hook; when that is missing `available` is false and plugins
  should offer buttons instead.
- `api.lastPackets(names)`: recent room packets (room entry, furni, inventory pages) so a plugin started late can
  rebuild what it missed.
- `api.headerOf(dir, name)`.
- `api.needs({ in: [...], out: [...] })`: names the plugin depends on; missing ones show a "Waiting for
  header map" chip in its windows. `api.missingNames()`.

### Intercept and inject (need send permission)
- The user's own Traffic rules (Explorer → Composer) also apply: for incoming packets they run before plugin
  intercepts and blocks; for outgoing packets they run after them. Blocked or replaced packets never reach your
  intercept in those cases.
- `api.intercept('in' | 'out', names, fn)` → `off()`. `fn(view)` runs before the packet goes on; return `true` to hold
  it back. Out: `{ dir, name, header, fields }` (the client's own values, before encoding; needs the `out-veto` hook).
  Out views also have `mods` (`{ ctrl, shift, alt }` at the click). In: `{ dir, name, header, bytes, reader(), chat }`; `chat` is set for Chat / Shout / Whisper like `p.chat` (type `normal|shout|whisper|wired`). In handlers may instead return a `Uint8Array` (API 4): the game reads it in place of the original, keeping packet order. Errors are listed and never block the packet. Keep it fast (synchronous).
- `api.inject(name, ...fields)` / `api.injectRaw(name, bytes)`: the packet goes into your own client as if the hotel
  sent it; nothing goes to the hotel. Only names in `@injects` (when given), max 400 per second, needs the
  "Inject to client" hook. Shown in the packet log as "shown by <plugin>"; other plugins see `p.manual`.

### In-room view: `api.room`
Draws client-only furni on room tiles, so selections can be seen in the real room. Uses injected ObjectAdd /
ObjectRemove with ids from 2147400000 up; the client renders them exactly on the tile, on any build. Packets about
these ids (click, move, pick up) are dropped before they reach the hotel.
- `api.room.available` / `.reason` (why not, for example "Waiting for header map: ObjectAdd").
- `api.room.highlight(key, tiles, { typeId, state, dir, z })`: replaces the set for `key` (only changes are sent).
  Tiles: `"x,y"`, `[x, y]` or `{ x, y, z, typeId, dir, state, layer }`. Max 1500 per call. `typeId` is a furnidata
  floor type id (for example the room's `tile_stackmagic`).
- `highlight(key, tiles, { mode: 'auto'|'area'|'furni', style: 'darken'|'brighten'|'blue', typeId, ... })`. `auto` (default)
  draws one rectangle with the client's own area (the shaded Hide-Area look, no fake furni); other shapes, a second claimant, or builds
  without the `area-highlight` anchor fall back to furni (then `typeId` is needed). `area` = the biggest rectangle natively + the rest as
  furni. Layered tiles (`layer`) are furni only. One key owns the area at a time; the game's own Select Area wins. Returns
  `{ mode: 'area'|'mixed'|'furni', tiles, area }`. `api.room.areaAvailable`, `areaReason`, `furniAvailable`; `available` = either.
- with `api.room.multiArea` (patch anchor `area-highlight` with the multi-region edit) every key is its own native region: any tile set, any number
  of keys, nothing shared between keys or plugins (ids are `<plugin>\u0001<key>` inside the client). Furni is then only the fallback. `api.room.keys()` lists your keys.
  Older clients still get one area at a time.
- `api.room.pick(fn, { style: 'darken'|'brighten'|'blue', onEnd })`: the game's own drag-select. While it runs the avatar does not walk, the room
  does not drag and furni are not clicked. `fn({ x, y, w, h, ctrl, shift, alt, button })` per finished drag (a click is 1x1); it re-arms itself. Returns `stop()`.
  `onEnd(reason)` when it ends without you ('room', 'game'). One session at a time; check `api.room.pickAvailable`; `api.room.picking`. Draw regions yourself with `highlight`.
- `api.room.clear(key?)`, `api.room.count(key?)`, `api.room.isHighlight(id)`, `api.room.onTile(fn)` (= `commands.watchTiles`).
- a tile may also have `stuff` (`{ type: 1, map: { r, g, b } }` for recolorable furni, `{ type: 0, state }` for a legacy string, `{ type: 5, ints }` for an int list) and `extra`. That is written into the injected ObjectAdd so colours and other states render. Without `stuff`, a legacy string `state` is used as before.
- a wall item is `{ wall: ':w=x,y l=ox,oy l|r', typeId, state }` and is injected as `ItemAdd` (removed with `ItemRemove`). Floor height `z` is kept to three decimals.
- They are removed when you change room, turn the plugin off, or call clear.

### Safety rules for sending
- Off until you allow it, per plugin (**Can send** on its row). Removing a plugin removes its permission. A plugin cannot
  grant itself permission.
- Only packets in the plugin's `@sends` list are allowed (when it has one).
- Packets that can act on your account (purchases, trades, marketplace, moderation, chat, friends, gifts, credits, …)
  need a second, separate confirm per plugin and packet name.
- Rate limits for all plugins together and per plugin (defaults: 15 packets/s per plugin, bursts of 5, 20/s in total,
  at least 25 ms apart). Change them under **Limits** in the Plugins window.
- **Stop all**: the red chip at the top while a plugin is sending, **Stop all** in the Plugins window, `:hookstop`,
  or `:stop` in chat. This pauses all plugin sending until you press **Resume**. `:a` / `:abort` aborts running jobs.
- Jobs stop on their own when you change room or leave it (CloseConnection).
- Everything a plugin sends is in the packet log, tagged "sent by <plugin>" (and "shown by" for notices).
- `__habboHook.send` / `inject` still throw for page scripts; the Composer keeps its own one-click-per-packet send.

## Store
**Mod Tools → Plugins → Store** lists the plugins in a registry (a JSON index). Only listed plugins can be installed from it.
- Cards show name, author, version, a short description and an image; click one for the full description, images,
  permissions, supported builds and changelog. Search, **All / Installed / Updates**, **↻** refresh, **Update all**.
- **Install** shows the plugin's permissions first. The file is downloaded, its SHA-256 must match the registry, its
  `@id` / `@version` must match the listing and it may not ask for more than the listing's permissions; then it is
  installed like an imported file (same loader, same send permission dialog on first send).
- A newer version in the registry shows **Update** and a badge on the Store tab; on startup a Habbo notice says when
  installed Store plugins have updates. **Uninstall** removes the plugin and its saved data. Built-in plugins stay on
  the Installed tab and are not listed in the Store.
- The Store reads `https://raw.githubusercontent.com/Femq/habbo-hook-store/main/registry.json` (fixed, not editable).
- Every entry links its public GitHub source (`source`); the card and details show **View source**.
  Relative `url` and `images` entries resolve against the registry URL. To submit a plugin, see the
  [habbo-hook-store](https://github.com/Femq/habbo-hook-store) repo.

## Build Tools (built-in)
Building helpers (furni mover, quickdrop, wired duplicator, stack tile tools, poster mover, hide furni). Open it from
**Mod Tools → Plugins → Build Tools → Open**. A plugin with the same `@id` (`buildtools`) is skipped: the built-in wins. Built-in plugins cannot be removed; turn them off instead.

## Floor Tools (built-in)
`@background`: starts when Enabled and keeps running with its window closed (the only built-in that does).
Paint bucket, rectangle drag, fill gaps / square and grow, in a panel docked to the left of the client's Floor Plan Editor (`:floor`; it follows the window, `?` explains each tool). It does not send
packets and never saves - it edits the editor's height map and redraws; you press the editor's Save. Needs the core
`floor-editor` hook; without it the panel says "Needs core hook". Setting **Floor Tools panel** turns it off.
Same `@id` (`floortools`): a store copy with that id is skipped (built-in wins).

## Chat Log (built-in)
- **Open** it from Mod Tools → Plugins (session: Open starts, closing the window stops). It logs incoming Chat, Shout and Whisper (1538, 1504, 1059 on build 128;
  matched by name on other builds) while running.
- Grouped by room visit: a header row with room name, id, owner and time whenever the room changes (the name fills in
  when GetGuestRoomResult arrives). Messages from before the room is known go under "Unknown room".
- Names come from room state (room index → user). Bots are tagged; your own messages are highlighted. For your own
  whispers the recipient is taken from your outgoing Whisper ("You → Name"); whispers to you show "→ you".
- Filters: Normal / Shout / Whisper / Wired, a search box (text and names), and right-click a name → **Show only <name>**.
- Right-click a message: Copy message, Copy line, Copy name. Right-click a room header: copy the room name or id.
- **Export .txt** saves everything grouped per room; right-click it to export only what is shown. Example:
  ```
  Habbo chat log - habbo.com - exported 03/12/2026 11:22pm
  9 messages

  === Lobby (id 101) - owner Ann - entered 11:20pm ===
  [11:21pm] [Normal] Bob: hello there
  [11:21pm] [Shout] Bob: HEY
  [11:22pm] [Whisper] Me -> Bob: psst secret
  [11:22pm] [Wired] Wired (Me): You won the game!
  ```
- **Keep log** (off by default) saves the log in this browser (up to 5000 messages) so it survives a reload. **Clear** asks first.
- Empty chat bubbles (sent by the client for some effects) are skipped.
- Wired (and any other) messages that use Habbo markup are rendered, not shown as raw tags. Supported tags are the ones
  the client itself applies (`ChatMarkup` in the launcher): `[b]`, `[i]`, `[u]`, `[red]` `[orange]` `[yellow]` `[green]`
  `[cyan]` `[blue]` `[purple]` `[pink]` (colours are the official dark palette used on light backgrounds: red `#8B1919`,
  orange `#9C3B00`, yellow `#6F5B00`, green `#008000`, cyan `#007F7F`, blue `#004C99`, purple `#4C004C`, pink `#9C145B`),
  and a leading `@pink@` / `@red@` / … prefix. Closing a tag only works when it matches the most recently opened tag.
  Unknown or unclosed tags stay visible as text. Search, Copy message, Copy line and the .txt export use the plain text;
  **Copy with tags** keeps the original.

### How wired messages are identified
Wired "show message" effects arrive as ordinary Chat / Shout / Whisper packets (usually a Whisper to you, with your own
room index as the speaker). They are told apart by fields only the server's wired effects set, from the client's chat
parser and its chat style list (`chatstyles_xml` in habbo-free-flow-chat-com.hab, build 128):
- the chat bubble **style id**: 34 (`notification`, the classic wired "show message" bubble), 200-252 (`notification_*`
  icon bubbles), 253 (`wired_link_speaker`) and 130-133 (`wired_team_*`). Players cannot pick these styles
  (they are `systemStyle`).
- or the newer wired chat fields the client parser reads after the tracking id: **hideUsername**, a fixed bubble
  **location**, or a negative speaker index.
Checked against 10 real chat packets from a live capture (styles 0, 3, 7, 11, 25, 1020): none were marked wired.
Not yet seen on a live hotel: an actual wired message. If a hotel uses another style id for wired, add it to
`WIRED_STYLE` in `core/state.js`.

## Presets (built-in)
Save part of a room (furni, rotations, heights, states, wired settings, snapshot bindings, ads backgrounds, recolours, wall items)
as a preset and build it again somewhere else. Exports may include a `floorPlan` block (heightmap, door, wall height, wall/floor thickness); it is optional, so older files still load. Preset files are `.json` in the common preset format, so existing preset files load. Wall items are stored in an extra `wallItems` list. Open it from **Mod Tools → Plugins → Presets → Open**.

**Views:** **Presets** (three columns, stacked when the window is narrow) · **Settings** · **Config**.
The Presets tab has a status checklist (green when ready, grey when not) with **Load inventory** and **Load furnidata**,
a live **room view** and a plain **log** (colour-coded, short timestamps, right-click to copy; the **?** button lists the
chat commands), and the preset list with **Check availability**, **Build** and **Export**.
Room view: click a tile = build here (green footprint of the selected preset; hover shows a ghost); drag = select a
rectangle; **Ctrl+click** adds / removes single tiles; **Shift+drag / Shift+click** adds a rectangle; blue = tiles that
will be exported, hover shows the furni name and id. **Export** saves only the furni on the selected tiles (size = bounding
box). **Select in room** (or `:sel`) lets you click tiles in the game room itself (the avatar does not walk; Shift+click
adds a rectangle); the same selection shows in the planner. `:ep` uses the current selection. **Config** holds the item
source, stack tile, allow-incomplete, **Fit floor to preset**, speed, root / free tile, Dry run, and **Reuse furni already in the room** (a dropdown per
preset furni listing the matching furni in the room; default Place new).

**Chat commands** (the line is not sent to the hotel):
| Command | What it does |
|---|---|
| `:ep` / `:exportpreset` | click the first corner, click the second corner, then type the name |
| `:ep all` / `:exportpreset all` | whole room (0,0 to 100,100), then type the name |
| `:ip` / `:importpreset` | build the selected preset: click a free tile, then where to build |
| `:ip x,y` / `:ip x, y` | same, with the root given (only the free tile is clicked) |
| `:a` / `:abort` | abort the running export or import |
| `:stop` | pause all plugin sending (Resume in the chip or Plugins window) |

### How an import works
1. Checks: in a room, furnidata, inventory loaded (loaded for you if needed), the chosen stack tile is in the room,
   rights to move furni, wired rights (only when the preset has wired and wired is not skipped), a preset selected.
2. "Reuse furni already in the room" replacements are applied (preset furni name → an id already in the room: that item is not placed, and wired / bindings point at the existing id), then the availability check for the item source; when something is
   missing it stops, unless **Allow building without all furni** is on ("Some items were not available, building
   anyways..").
3. Pick a free tile (used to toggle states and to save text / dataframe boxes), then the root (or `:ip x,y`).
4. Unstackable furni (rollers, water, holes, gates, …) are placed straight on their tile with their rotation.
5. The main stack tile moves to the first flat free spot without wired; every other furni is dropped on it
   (triggers one tile to the right). Each drop waits for its ObjectAdd (matched by tile and type, first in first out);
   after the last one it waits up to 9 × 500 ms, then stops ("not all furniture were placed") unless allow-incomplete.
6. Ads backgrounds get their image and offsets.
7. Wired, in this order: variables without variable links, add-ons without, variables with, add-ons with, conditions,
   effects, triggers, selectors. Snapshot bindings (state / rotation / position / altitude) are applied to the furni
   first and undone after the save; text / dataframe boxes are moved to the free tile while they are saved. Ids, picked
   furni and variable ids are mapped to the new furni and variables. Each save waits up to 5 s for WiredSaveSuccess and
   is tried 3 times; saves of one kind are at least 300 ms apart. Variable ids are looked up with
   WiredGetAllVariablesDiffs (waits up to 5 s).
8. Everything is moved into place with the stack tiles (largest tile that fits a flat area first, custom stack height
   for the z), non-triggers first, triggers last, states set on the way. A second pass re-moves anything still on the
   stack tile or free tile. All stack tiles go back to where they were. "Imported the preset successfully".

Every pause is "base + speed slider" (slider 0–100 ms, default 22): drop from BC 230 ms, from inventory 150 ms, move
60 ms, stack height 40 ms, ads 100 ms, wired fetch 100 ms per box, wired save gap 300 ms, state toggles
max(60, feedback) where feedback = (ping + ping variation + 10) × 3, ping measured from the client's latency pings.

While an import runs, your own furni drops are refused ("Can't drop furniture while the importer is active"), and during
the wired and move steps your own moves, uses, stack heights and wired saves are refused ("Don't adjust furniture while
the importer is active!").

### Show in the game room
Config → **Show in the game room**: **Selection** draws the selected tiles in the room with the furni class from
**Highlight furni** (default `tile_stackmagic`), **Build preview** draws the selected preset's furni at the build
spot. Client only (see `api.room`); needs the "Inject to client" hook.

### Floor plan
Exports store `floorPlan` from `FloorHeightMap` (text + `fixedWallsHeight`), `RoomEntryTile` (door x/y/dir) and `RoomVisualizationSettings` (wall/floor thickness as the packet ints, −2…1). Config → **Fit floor to preset** offers **Expand** (`UpdateFloorProperties` with an expand-only merge at the build root) or **Replace** (the stored plan, with a warning). Saving a floor plan needs Builders Club; if `BuildersClubSubscriptionStatus` has already arrived with `secondsLeft` 0, the UI says "Can't save floor (not BC)". After a successful save, Habbo usually reloads the room - build again then.
