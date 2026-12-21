# Plugins (Plugin API 8)

**Always target `// @api 8` (the latest Plugin API)** for all new plugins. Everything in this guide is available on API 8. Older plugins written for `@api 1` - `7` continue to run unchanged for backward compatibility, so you do not need to worry about older API versions - just declare `// @api 8` and use the full API below.

Plugins add features to the packet tool: chat logging, room logging, presets, build helpers, UI tweaks, and more. Manage them from **Mod Tools -> Plugins** (with **Enabled**, **Open**, **Can send**, and **Remove** controls, plus the **Store** tab), or write, run, and export plugins live in **Explorer -> Studio**.

- [Quick Start](#quick-start)
- [File Format & Lifecycle](#file-format--lifecycle)
- [Two Ways to Work with Game Data](#two-ways-to-work-with-game-data)
- [Plugin API 8 Reference](#plugin-api-8-reference)
  - [1. Core State](#1-core-state)
  - [2. Low-Level Packets & Wire Helpers](#2-low-level-packets--wire-helpers)
  - [3. Sending, Jobs, Commands & In-Room View](#3-sending-jobs-commands--in-room-view)
  - [4. UI, Client UI, Storage, Timers & Meta](#4-ui-client-ui-storage-timers--meta)
- [Permissions & Safety Rules for Sending](#permissions--safety-rules-for-sending)
- [Packaging (.hook) & Store](#packaging-hook--store)
- [Built-in Plugins](#built-in-plugins)

## Quick Start

### Option 1: Explorer -> Studio (fastest)
Open **Explorer** (`Ctrl+Shift+H`) -> **Studio**. Studio is a live JavaScript editor built into the extension:

- **Templates**: pick a starter from the template dropdown, including the **Room Furni** API 8 template.
- **Live syntax & error checking**: JavaScript syntax highlighting and inline error checks, with runtime errors mapped back to the editor line.
- **`? API` cheat sheet**: click **? API** in the toolbar to open the built-in quick reference without leaving the game.
- **Run & inspect**: press **Ctrl+Enter** or **Ctrl+S** (or click **Run**) to run your draft immediately, watch output in the **Console**, and click **Stop** when done.
- **Install & share**: click **Install** to save the plugin into **Mod Tools -> Plugins**, or **Export .hook** to pack a shareable `.hook` file.

### Option 2: External `.js` file + Import
Prefer your own editor? Save a plain `.js` file with the header below, then open **Mod Tools -> Plugins -> Import plugin** (or drag the file onto the Plugins window) and confirm the Habbo install dialog.

- Accepted files: `.js`, `.hook`, or `.habplugin` up to 512 kB.
- Re-importing a file with the same `@id` updates the installed copy.
- Installed plugins are stored in this browser (IndexedDB `habboHookPlugins`).

```js
// ==HabboPlugin==
// @id          my-plugin
// @name        My Plugin
// @version     1.0.0
// @author      You
// @description List floor furni in the current room.
// @api         8
// ==/HabboPlugin==

(async () => {
  await api.ensureFurnidata();
  for (const item of api.floorItems()) {
    const meta = api.furniMeta(item.typeId);
    api.log(item.id, meta ? meta.name : item.typeId, `(${item.x}, ${item.y}, z=${item.z})`);
  }
})();
```

## File Format & Lifecycle

One plain JavaScript file: a metadata header between `// ==HabboPlugin==` and `// ==/HabboPlugin==`, followed by your plugin code. No build step, no zip, no imports. The header is parsed before any code runs so the user can review it in the install dialog, and your code can inspect it at runtime via `api.meta` and `api.apiVersion` (`8`).

| Tag | Required | Meaning |
|---|---|---|
| `@id` | yes | 2-63 chars of `a-z 0-9 . _ -`. Unique; also used as the key for saved data and permissions |
| `@name` | yes | Shown in the Plugins window |
| `@version` | yes | Semantic version, e.g. `1.2.0`. Bump it for every release; the Store compares versions |
| `@author` | no | Shown in the install dialog |
| `@description` | no | One line about what the plugin does |
| `@api` | no | Plugin API version required. **Use `8`** for all new plugins (default is `1`; older extensions refuse newer plugins) |
| `@background` | no | `true` = run while Enabled even with the window closed. Default = session (**Open** starts, closing stops) |
| `@permissions` | no | `send` asks for permission to send packets. Without it the plugin only reads |
| `@sends` | no | Comma-separated packet names the plugin may send. Anything else is refused. Empty means "any", with a warning in the dialog |
| `@injects` | no | Comma-separated packet names `api.inject` may show to your own client |

The code after the header is the body of a strict-mode function receiving one argument, `api`. There is no top-level `await`; wrap async work in `async` functions or `.then()`. Everything a plugin creates (windows, styles, packet/state subscriptions, `api.setTimeout`, `api.setInterval`) is cleaned up automatically when it stops.

### Lifecycle (session vs background)
By default a plugin is a **session** plugin:
- **Enabled** only means it is installed and available. It does **not** register packet handlers, intercepts, or jobs.
- **Open** starts the plugin (runs its script) and should show its window (`api.onOpen(() => win.show())`).
- **Closing the last open window** stops the plugin: jobs abort, intercepts, timers, and handlers are removed. Open again to start fresh.
- Installing or turning Enabled on alone must not send packets or leave place/intercept hooks armed.

Opt into always-on with `@background true` in the header (Floor Tools only among built-ins). Background plugins start when Enabled (on the client's first packet, or when you open the Plugins window) and keep running with their window closed. Session is the right default for Chat Log and for anything that places furni, intercepts clicks, or auto-acts.

### How plugin code is loaded (page CSP)
Plugins run in the game page (the same "MAIN world" as the hook) because that is where packets and tool windows live. The Habbo client page sends `Content-Security-Policy: script-src 'self' 'unsafe-eval' 'unsafe-inline' ...`, so:
1. The plugin body is wrapped as a function and added as an inline `<script>` with `//# sourceURL=habbo-plugin:<id>.js` (clean DevTools stack traces attributed to the plugin).
2. If inline scripts are blocked, it falls back to `new Function` (needs `'unsafe-eval'`).
3. If both are blocked, the plugin reports a CSP error and does not run. Built-in plugins ship as extension files and do not depend on page CSP.

### Errors, testing & debugging
- **Errors never break the client.** Every call into a plugin is guarded: start-up, packet handlers, state events, window/menu handlers, `api.setTimeout` / `api.setInterval`, and async errors from the plugin's own `sourceURL`. Errors appear on the plugin's row in the Plugins window (count, time, where, message; stack in tooltip). A plugin that throws 25 times in 5 seconds is stopped; **Retry** restarts it.
- **Use Studio first.** **Explorer -> Studio** checks syntax as you type, maps runtime errors back to editor lines, and streams `api.log(...)` to its Console panel.
- `api.log(...)` also writes to the plugin row's log (last 50 lines) and the browser console.
- **Waiting for header map: X** means this client build has no packet named `X`; use `api.packetName(dir, header)` and `api.headerOf(dir, name)` to look names up.
- Plugins run with page access (the guard prevents crashes, not malicious code). Keep plugins small and readable, and only install plugins from people you trust.

## Two Ways to Work with Game Data

Plugin API 8 gives you two complementary layers that work side-by-side in the same plugin:

- **High-Level Core State API** (`api.room()`, `api.isRoomReady()`, `api.users()`, `api.floorItems()`, `api.wallItems()`, `api.ensureFurnidata()`, `api.furniMeta()`, `api.variableFx()`, `api.on(...)`):
  - Maintained continuously by Hook from the moment the client loads, so a plugin opened mid-room sees the full room immediately.
  - Handles wire parsing, exact float heights (`z`/`h`), high 32-bit server IDs (`2147418113+`), injected-packet filtering, and shared furnidata caching for you.
  - Best for room tools, build helpers, presets, dashboards, furni/user trackers, and Wired Variable FX monitors.
- **Low-Level Raw Packet API** (`api.onPacket(...)`, `api.lastPackets(...)`, `api.waitFor(...)`, `api.intercept(...)`, `api.reader(...)`, `api.writer()`, `api.encode(...)`, `api.send(...)`):
  - Direct access to every incoming and outgoing packet, decoded fields, raw payload bytes, synchronous packet interception/rewriting, and custom packet sending.
  - Best for custom protocol work, packets not tracked in core state, intercepting user actions, or rewriting incoming streams.

| Need | High-Level Core State | Low-Level Raw Packets |
|---|---|---|
| Current room furni (even when opened mid-room) | `api.floorItems()` / `api.wallItems()` | `api.lastPackets(['Objects'])` + `api.onPacket('in', ['Objects', 'ObjectAdd', 'ObjectUpdate', 'ObjectRemove'], ...)` + `api.reader(p.bytes)` |
| Furni names & dimensions | `await api.ensureFurnidata()` + `api.furniMeta(id)` | Manual `fetch('/gamedata/furnidata_json/1')` and indexing |
| Wired Variable FX values | `api.variableFx()` + `api.on('variableFx', ...)` | Parse raw variable FX packets with `api.reader(p.bytes)` |
| Custom / untracked packets (e.g. marketplace, trades, chat bubbles) | Not in core state | `api.onPacket('in', 'Chat', p => ...)` / `api.waitFor(...)` |
| Blocking or rewriting packets | Read-only state | `api.intercept('in' \| 'out', names, fn)` |

Both layers run together with no conflict in the same plugin:

```js
// ==HabboPlugin==
// @id          room-and-floor-inspector
// @name        Room & Floor Inspector
// @version     1.0.0
// @api         8
// ==/HabboPlugin==

// High-Level Core State: instant snapshot + live updates
async function logFloorSummary() {
  if (!api.isRoomReady()) return;
  await api.ensureFurnidata();
  const items = api.floorItems();
  api.log(`Room "${api.room().name}" has ${items.length} floor items`);
}
api.on('floorItem', ev => api.log('Floor update:', ev.action, ev.items ? ev.items.length : ev.count));
logFloorSummary();

// Low-Level Raw Packets: inspect a packet not tracked in Core State
api.onPacket('in', 'FloorHeightMap', p => {
  const r = p.reader();
  const scale = r.B();
  const wallHeight = r.i();
  const map = r.s();
  api.log('Floor map rows:', map.split('\r').length, 'wallHeight:', wallHeight, 'scale:', scale);
});
```

## Plugin API 8 Reference

> **Version compatibility note:** Target `// @api 8` for all new plugins. Every method below is part of Plugin API 8 (including Core State floor/wall items, shared furnidata, Wired Variable FX, Client UI, overlays/shortcuts/screenshots, multi-region room highlights, synchronous incoming packet rewriting, and `setInterval`/`meta`). Legacy plugins declaring `@api 1` - `7` continue to run automatically.

The `api` object passed to your plugin is frozen.

### 1. Core State
Tracked by `core/state.js` from login onward across room entries and updates, so plugins opened mid-room immediately see accurate state.

#### Room, users, self, and friends
- `api.room()` -> `{ id, name, ownerId, ownerName, visit, enteredAt, objectsLoaded }` (or `null` when not in a room).
  - Note: `api.room` is also a namespace carrying the in-room highlight helpers (`api.room.highlight`, `api.room.pick`, etc.) documented under [In-room view](#in-room-view-apiroom).
- `api.isRoomReady()` -> `boolean` (`true` when `room.id != null && !!room.objectsLoaded`, meaning the room's initial objects have arrived).
- `api.users()` -> `[{ index, id, name, figure, motto, gender, type, kind, x, y, z, dir, headDir, idle, status, to }]`, `api.user(id)`, `api.userName(index)`.
  - `kind` is `'user' | 'pet' | 'bot'`; `gender` is `'M'` / `'F'` (users and rentable bots).
  - Positions follow `UserUpdate`, `idle` follows `Sleep`, `to` is the walk target (`{ x, y, z }` or `null`).
- `api.self()` -> `{ id, name, figure, index, gender, respectTotal, respectLeft, petRespectLeft }` (`UserObject`, `FigureUpdate`, `RespectNotification`).
- `api.friends()` -> `[{ id, name, gender, online, followingAllowed, figure, motto, categoryId, relationship }]`, `api.friend(id)`: kept by the core from login (`FriendListFragment` / `FriendListUpdate`), so a plugin started later sees the whole list.
- Built from `OpenConnection` / `RoomReady` / `RoomEntryInfo` (room id, a new `visit` each time you enter), `GetGuestRoomResult` (name, owner), `Users` / `UserRemove` / `UserChange`, `UserObject` (you), and `CloseConnection` (left). If `UserObject` was missed, your room index is learnt from the echo of your own chat.

```js
const room = api.room();
const people = api.users();
const me = api.self();
const pals = api.friends();

api.on('room', r => api.log('room', r ? r.id : null));
api.on('users', ev => api.log('joined', ev.added.map(u => u.name), 'left', ev.removed.map(u => u.name)));
api.on('move', list => list.forEach(u => api.log(u.name, 'at', u.x, u.y)));
api.on('friends', () => api.log(api.friends().filter(f => f.online).length, 'friends online'));
```

#### Floor and wall items
- `api.floorItems()` -> cloned `FloorItem[]`.
- `api.floorItem(id)` -> cloned `FloorItem | null`.
  - `FloorItem` shape: `{ id, typeId, x, y, dir, z, h, extra, state, stuff, expires, usage, ownerId, ownerName, staticClass?, classname?, name? }`.
  - Preserves high 32-bit server IDs (`2147418113+`), parses exact float `z`/`h`, ignores client-only injected packets, and populates immediately even if the plugin is opened mid-room.
- `api.wallItems()` -> cloned `WallItem[]`.
- `api.wallItem(id)` -> cloned `WallItem | null`.
  - `WallItem` shape: `{ id, typeId, loc, pos: { wx, wy, lx, ly, side } | null, state, expires, usage, ownerId, ownerName, classname?, name? }`.

#### Shared furnidata cache
- `api.ensureFurnidata()` -> `Promise<{ byId, byClass }>`: single lazy session-wide fetch of `/gamedata/furnidata_json/1`, shared across the extension and all plugins.
- `api.furniMeta(typeIdOrClass, wall?)` -> `{ id, classname, name, revision, xdim, ydim, bcOfferId, wall } | null`. Pass a numeric `typeId` or a string `classname`; set `wall` to `true` for wall items. Call `await api.ensureFurnidata()` first if furnidata has not loaded yet.

```js
async function inspectRoom() {
  if (!api.isRoomReady()) return api.log('Waiting for room objects...');
  await api.ensureFurnidata();

  const floor = api.floorItems();
  const wall = api.wallItems();
  api.log(`Room has ${floor.length} floor items and ${wall.length} wall items`);

  for (const item of floor.slice(0, 5)) {
    const meta = api.furniMeta(item.typeId);
    api.log(item.id, meta ? meta.name : item.typeId, `at ${item.x},${item.y} z=${item.z} dir=${item.dir}`);
  }
}

api.on('floorItemData', ev => {
  for (const d of ev.items) api.log('State changed:', d.id, d.prevState, '->', d.state);
});
```

#### Wired Variable FX
- `api.variableFx(itemOrId?, opts?)`:
  - With no argument: returns `{ furni: FxEntry[], user: FxEntry[] }`.
  - With a floor item `{ id }` or numeric `id` (and optional `{ kind: 'user' | 'furni' }`, default `'furni'`): returns `FxEntry[]` for that entity.
  - `FxEntry` shape: `{ key, kind, entityId, configId, variableId, value, minVal, maxVal, extra, updatedAt }`.

```js
const allFx = api.variableFx();                 // { furni: FxEntry[], user: FxEntry[] }
const itemFx = api.variableFx(someFloorItem);   // or api.variableFx(itemId, { kind: 'furni' })
const userFx = api.variableFx(userId, { kind: 'user' });

api.on('variableFx', ev => {
  api.log('Variable FX', ev.action, ev.entries.map(e => `${e.kind}:${e.entityId}=${e.value}`));
});
```

#### State events & environment helpers
- `api.on(event, fn)` -> `unsubscribe()`. Supported events:
  - `'room'` -> room object on enter/change/leave.
  - `'users'` -> `{ added, removed, changed }`.
  - `'self'` -> updated self object.
  - `'move'` -> list of moved users.
  - `'friends'` -> `{ all }` or `{ changed, removed }`.
  - `'floorItem'` -> `{ action: 'reset', count }` or `{ action: 'add' | 'update' | 'remove' | 'move', items: FloorItem[] }`.
  - `'floorItemData'` -> `{ items: [{ id, typeId, state, stuff, prevState }] }`.
  - `'wallItem'` -> `{ action: 'reset', count }` or `{ action: 'add' | 'update' | 'data' | 'remove' | 'move', items: WallItem[] }`.
  - `'variableFx'` -> `{ action: 'set', entries: FxEntry[] }` or `{ action: 'remove', entries: [{ key, kind, entityId, configId, variableId }] }`.
  - `'*'` -> receives every state event.
- `api.mods()` -> `{ ctrl, shift, alt }` held now.
- `api.alert(text, { title, habbo = true, flash = true, os = true })`: Habbo popup + title blink while the tab is in the background + OS notification if allowed (max one per 2 s per plugin).
- `api.hotel()`, `api.build()`: current hotel domain and detected client build number.

### 2. Low-Level Packets & Wire Helpers
Runs side-by-side with Core State for packets not covered by state helpers or when you need raw wire control.

- `api.onPacket(dir, filter, handler)` -> `unsubscribe()`.
  - `dir`: `'in'` (hotel to you), `'out'` (you to hotel), or `'both'`.
  - `filter`: a packet name (`'Chat'`), a header number (`1538`), an array of those, `'*'`/`null` for all, or a function `p => boolean`. Also supports `api.onPacket({ dir: 'in', name: 'Chat' }, handler)`.
  - Prefer names: header numbers change between client builds, while names follow the per-build table (built-in for build **140**, with automatic header mapping for newer builds).
- The handler receives a read-only packet `p`:

| Field | Value |
|---|---|
| `p.dir`, `p.header`, `p.name` | direction, header number, name (or `null` if unknown for this build) |
| `p.time`, `p.seq`, `p.length` | ms timestamp, sequence number, payload length in bytes |
| `p.bytes` | copy of the payload (after the 2-byte header); `p.reader()` reads it |
| `p.fields`, `p.named`, `p.structure` | decoded values in order, `{ label: value }` for named fields, structure string (e.g. `isiii`); decoded lazily on first read |
| `p.chat` | incoming `Chat`, `Shout`, `Whisper` only (else `null`): `{ type: 'normal'\|'shout'\|'whisper'\|'wired', bubble, wiredReason, index, userName, userId, userKind ('user'\|'pet'\|'bot'), bot, self, text, styleId, gesture, hideUsername, location, links }` |
| `p.manual` | `true` for packets sent/injected from the Composer or a plugin |

```js
api.onPacket('in', 'Chat', p => api.log(p.chat.userName, p.chat.text));
api.onPacket('out', ['MoveAvatar', 'Dance'], p => api.log(p.name, p.fields));
const nextChat = await api.waitFor('in', 'Chat', { timeout: 5000, match: p => p.chat.self });
```

- `api.lastPackets(names)`: recent room packets (room entry, furni, inventory pages) so a plugin started late can rebuild what it missed.
- `api.waitFor(dir, filter, { timeout = 5000, match })` -> Promise resolving to the next matching packet (rejects on timeout).
- `api.intercept('in' | 'out', names, fn)` -> `off()` (needs send permission). `fn(view)` runs synchronously before the packet goes on; return `true` to hold it back.
  - Out: `{ dir, name, header, fields, mods }` (the client's own values, before encoding; needs the `out-veto` hook; `mods` is `{ ctrl, shift, alt }` at the click).
  - In: `{ dir, name, header, bytes, reader(), chat }`; `chat` is set for `Chat` / `Shout` / `Whisper` like `p.chat`. In handlers may return a `Uint8Array` instead of `true`: the game reads those bytes in place of the original, keeping packet order without hold-and-inject delay.
  - The user's own Traffic rules (Explorer -> Composer) also apply: for incoming packets they run before plugin intercepts and blocks; for outgoing packets they run after them. Errors are listed and never block the packet.

```js
// Ctrl-click a furni to intercept PickupObject instead of picking it up
api.intercept('out', 'PickupObject', v => {
  if (!v.mods.ctrl) return false;
  api.log('ctrl-clicked furni', v.fields[1]);
  return true;
});

// Alert on incoming whispers
api.intercept('in', 'Whisper', v => {
  if (v.chat && !v.chat.self) api.alert(`${v.chat.userName}: ${v.chat.text}`, { title: 'Whisper' });
});

// Rewrite an incoming packet in-place
api.intercept('in', 'FloorHeightMap', v => {
  const r = v.reader();
  r.B(); r.i();
  /* build modified Uint8Array */
  return newBytes;
});
```

- `api.reader(bytes)` (also `p.reader()` on a packet): binary reader with `.i() .s() .B() .b() .u() .l() .ints() .strs() .pos .left .eof`.
- `api.writer()`: binary writer matching the wire format.
- `api.encode(fields)` -> `Uint8Array` payload bytes.
- `api.headerOf(dir, name)` -> header number (or `null`), `api.packetName(dir, header)` -> name (or `null`).
- `api.needs({ in: [...], out: [...] })`: packet names the plugin depends on; missing ones show a "Waiting for header map" chip in its windows. `api.missingNames()` lists any currently missing names.

### 3. Sending, Jobs, Commands & In-Room View
- `await api.send(name | header, ...fields)`: sends one packet to the server. Fields: string -> `s`, integer -> `i`, boolean -> `B`, array -> count + items, `api.types.short/byte/long/int/string/bool/bytes(v)` for other widths, `Uint8Array` -> raw bytes. Example: `await api.send('MoveObject', id, x, y, rot)`.
- `await api.sendRaw(name | header, bytes)`: sends raw payload bytes for `name` or `header`.
- `api.sending`: `{ allowed, request(), stopped, live, stopAll(), limits }`. `request()` shows the permission dialog.
- `api.sleep(ms)` -> Promise that resolves after `ms` (auto-cancelled on unload).
- `api.job(label, { stopOnRoomChange = true })` -> a job handle with the same `send / waitFor / sleep / pickTile / nextLine`, plus `progress(text)`, `check()`, `onAbort(fn)`, `abort(reason)`, `done()`, `aborted`. Use a job for anything longer than one packet: Stop all, room change, or unload aborts it at the next `await`.

```js
api.needs({ out: ['MoveAvatar'] });

const job = api.job('Walk the line', { stopOnRoomChange: true });
try {
  for (let x = 0; x < 5; x++) {
    job.check();
    await job.send('MoveAvatar', x, 3);
    await job.sleep(300);
  }
} finally {
  job.done();
}
```

- `api.block('in' | 'out', names, onBlocked)` -> `release()`: hides incoming packets from the client, or stops the user's own outgoing packets, while you need it (for example a reply you asked for). Needs send permission.
- `api.notice(text)`: a whisper bubble in the game chat that only you see (max 6 per second; falls back to a toast).
- `api.inject(name, ...fields)` / `api.injectRaw(name, bytes)`: injects a packet into your own client as if the hotel sent it; nothing goes to the hotel. Only names in `@injects` (when given), max 400 per second, needs send permission and the "Inject to client" hook. Shown in the packet log as "shown by <plugin>"; other plugins see `p.manual`.
- `api.commands`:
  - `available`: `true` when the client's `out-veto` hook is present; when `false`, offer buttons instead.
  - `register(':cmd' | [':a', ':b'] | RegExp | fn, handler)` -> `unregister()`. Only an exact command token we own is vetoed (`:cmd` or `:cmd args`, never a prefix of a longer word). Habbo commands (`:floor`, `:pickall`, `:chooser`, `:furni`, ...) always pass through, and `:stop`, `:a`, `:abort` are reserved.
  - `watchTiles(fn)` reports tiles clicked in the room (`fn({ x, y, ctrl, shift, alt })`, the walk is not sent) until you call the returned `off()`; needs no send permission.
  - `nextLine()` captures the next thing you type, and `pickTile()` captures the next tile you click (without walking).

#### In-room view: `api.room`
Draws client-only furni or native area shading on room tiles so selections and previews can be seen in the real room. Uses injected `ObjectAdd` / `ObjectRemove` with ids from `2147400000` up; packets about these ids (click, move, pick up) are dropped before they reach the hotel.
- `api.room.available` / `.reason` (why not, for example "Waiting for header map: ObjectAdd").
- `api.room.highlight(key, tiles, { typeId, state, dir, z, mode, style })`: replaces the set for `key` (only changes are sent). Tiles: `"x,y"`, `[x, y]`, or `{ x, y, z, typeId, dir, state, layer, stuff, extra }`. Max 1500 per call. `typeId` is a furnidata floor type id (for example `tile_stackmagic`).
  - `mode: 'auto' | 'area' | 'furni'`, `style: 'darken' | 'brighten' | 'blue'`. `auto` (default) draws one rectangle with the client's own area shading; other shapes, a second claimant, or builds without `area-highlight` fall back to furni. `area` draws the biggest rectangle natively + the rest as furni. Layered tiles (`layer`) are furni only. Returns `{ mode: 'area'|'mixed'|'furni', tiles, area }`.
  - `api.room.areaAvailable`, `areaReason`, `furniAvailable`; `available` = either.
  - With `api.room.multiArea` (patch anchor `area-highlight` with multi-region support), every key is its own native region: any tile set, any number of keys, nothing shared between keys or plugins. `api.room.keys()` lists your keys.
  - A tile may include `stuff` (`{ type: 1, map: { r, g, b } }` for recolourable furni, `{ type: 0, state }` for a legacy string, `{ type: 5, ints }` for an int list) and `extra`.
  - A wall item is `{ wall: ':w=x,y l=ox,oy l|r', typeId, state }` and is injected as `ItemAdd` (removed with `ItemRemove`). Floor height `z` is kept to three decimals.
- `api.room.pick(fn, { style: 'darken'|'brighten'|'blue', onEnd })`: the game's own drag-select. While it runs the avatar does not walk, the room does not drag, and furni are not clicked. `fn({ x, y, w, h, ctrl, shift, alt, button })` per finished drag (a click is 1x1); it re-arms itself. Returns `stop()`. `onEnd(reason)` fires when it ends without you (`'room'`, `'game'`). One session at a time; check `api.room.pickAvailable` and `api.room.picking`.
- `api.room.clear(key?)`, `api.room.count(key?)`, `api.room.isHighlight(id)`, `api.room.onTile(fn)` (= `commands.watchTiles`).
- Highlights are removed automatically when you change room, turn the plugin off, or call `clear`.

### 4. UI, Client UI, Storage, Timers & Meta

#### Windows and UI
- `api.ui.window(title, { id, width, height, minWidth, minHeight })` -> window handle: `body` (put your DOM here), `element`, `show()`, `hide()`, `close()`, `toggle()`, `setTitle(t)`, `isOpen`, `popOut()` (opens a real browser popup via `background.js`, mirrored live; closing it docks it back), `dock()`, `poppedOut`, `document`, `onClose(fn)`, `onResize = fn`, `onPopOut = fn`, `parent` / `setDock(parent, fn)` / `snapBack()` / `reveal()`, `compact`, `setCompact(v)`, `onCompact(fn)`, `setStatus(text, on)` (small chip in the title bar, e.g. `"ON"` or `"3 sel"`). Windows are Habbo-styled, draggable, resizable, kept on screen, and remember their size and place. Keys and clicks in them never reach the game.
- `api.ui.contextMenu(event, [{ label, action, disabled }, '-', ...])` (works in popped-out windows too).
- `api.ui.el(tag, props, ...children)`: small DOM helper (`class`, `text`, `style` object, `onclick` etc. are guarded).
- `api.ui.style(css)` -> `remove()`; styles go into the tool's shadow DOM. Scope them to a class on `window.element` and use the theme variables (`--bg --bg2 --ink --mut --line --line2 --ok --bad --acc`) so your UI matches every theme.
- `api.ui.overlay({ interactive, cursor })` -> viewport-sized overlay handle with `element`, `setInteractive(on)`, `setCursor(cursor)`, and `destroy()`. Click-through unless enabled, sits below Hook windows, and is removed when the plugin stops.
- `api.ui.shortcut(combo, handler, { when, allowInInput })` -> unsubscribe function. Active only while `when(event)` is true (if supplied), ignores text-entry fields by default. Return `false` to leave the key event untouched.
- `api.ui.captureRoom(clickEvent)` -> Promise of `{ blob, width, height, view }`: a PNG of the current room drawn by the client's own screenshot renderer (whole room at 100% zoom, no windows), without opening a save dialog or sending anything. `view` has `scale`, `offsetX`, `offsetY`, `originX`, `originY`, `baseWidth`, `baseHeight`; a screen point `(x, y)` in the room view lands at `((x - offsetX) / scale - originX, (y - offsetY) / scale - originY)` in the image. Pass the real click event.
- `api.ui.toast(text)`, `await api.ui.confirm(title, text, okLabel)` (Habbo dialog).
- `api.onOpen(fn)`: runs when **Open** is clicked in the Plugins window. Show your window here.

```js
const win = api.ui.window('Hello', { id: 'main', width: 240, height: 160 });
win.element.classList.add('hello');
api.ui.style('.hello .big { font-size: 20px; text-align: center; padding: 8px }');
win.body.append(
  api.ui.el('div', { class: 'big', text: 'Hi there' },
    api.ui.el('button', { text: 'Wave', onclick: () => api.ui.toast('Hello!') }))
);
api.onOpen(() => win.show());
```

#### Client UI: `api.ui.client`
Hide, restyle, or replace parts of the game's own UI. Hook locates parts by structure across client builds; on an unknown build `available` is `false`, calls return `{ ok: false, supported: false }`, and nothing changes.

Part ids: `toolbar`, `friendbar`, `chatinput`, `infostand`, `roomtools`, `purse`, `navigator`, `catalog`, `inventory`, `friendlist`, `messenger`. Navigator, catalogue, inventory, friend list, and messenger are rebuilt each time they open, so hides/styles re-apply automatically. `roomtools` and `purse` are experimental.

- `api.ui.client.available` -> `true` when the client UI hooks are present.
- `api.ui.client.list()` -> array of capability objects, one per part id.
- `api.ui.client.capabilities(id)` -> `{ id, label, supported, present, onDemand, experimental, hide, show, style: { alpha, tint, filter }, replace, forward: [...], owner }`.
- `api.ui.client.hide(id)` / `show(id)` -> `{ ok, id, supported, reason? }`. Hidden parts stop taking clicks; if the client tries to show a hidden part, Hook keeps it hidden and restores what the client last asked for on `restore`.
- `api.ui.client.style(id, { alpha, tint, filter })` -> result. `alpha` 0-1, `tint` number or `"#rrggbb"`, `filter` a Pixi filter or array (`null` clears). Pass `{}` to clear. `tint` and `filter` need the Pixi hook (`capabilities(id).style.tint`).
- `api.ui.client.replace(id, { mount(el, ctx), unmount() })` -> result. Hides the original and keeps `el` positioned over it.
  - `ctx.rect` (page pixels, plus `rect.stage` in game pixels), `ctx.forwards` (available actions), `ctx.forward(action, ...args)`:
    - `chatinput`: `ctx.forward('send', text, { mode: 'talk' | 'shout' | 'whisper', to })` sends through the client's own chat path.
    - `toolbar`: `ctx.forward('click', 'navigator')` acts like clicking that toolbar icon (`navigator`, `catalogue`, `inventory`, `memenu`, `games`, `help`, `achievements`, `progression`, `stories`, `reception`, `home`, `guide`, `builder`, `camera`, `wired_menu`, `roominfo`, `zoom`).
  - `forward` must be called from a real click or key press and throws when unavailable. If `mount` throws, the part is restored.
- `api.ui.client.restore(id)` -> `true` if undone. `restoreAll()` -> count restored.
- `api.ui.client.on(id, 'created' | 'shown' | 'hidden' | 'disposed' | 'moved', fn)` -> unsubscribe. `fn({ id, type, rect, suppressed })`.
- `api.ui.client.find({ name } | { tag })` -> handle or `null` (**experimental**). Looks up a client window by layout name or tag.
- `api.ui.client.pixi()` -> `{ app, stage }` or `null` (**unstable**). The game's Pixi application; no stability guarantees between client builds.

Ownership: the first plugin to change a part owns it; another plugin's `hide` / `style` / `replace` throws until the owner restores it. Everything a plugin changed is restored on stop, disable, remove, crash, or page unload. **Settings -> Advanced -> Restore client UI** resets all plugins at once.

```js
// @api 8
const c = api.ui.client;
if (!c.available) return api.ui.toast('Client UI is not supported on this client version');
c.hide('toolbar');
c.style('friendbar', { alpha: 0.4 });
c.replace('chatinput', {
  mount(el, ctx) {
    const box = api.ui.el('input', { style: { width: '100%', height: '100%' } });
    box.addEventListener('keydown', e => {
      if (e.key === 'Enter') { ctx.forward('send', box.value); box.value = ''; }
    });
    el.append(box);
  },
  unmount() {},
});
```

#### Storage, files, timers, logging, and metadata
- `api.storage.get(key, default)`, `.set(key, value)`, `.remove(key)`, `.keys()`: async, per plugin, JSON values, IndexedDB (deleted when the plugin is removed).
- `api.download(filename, text, mime = 'text/plain')`: saves a file from the page. `text` may be a string, `Blob`, `ArrayBuffer`, or typed array. Path segments and unsafe characters are stripped from the filename.
- `api.log(...)`: shown under the plugin in the Plugins window (last 50 lines), in the Studio Console, and in the browser console.
- `api.formatTime(ms)` -> `11:22pm` (or `23:22` with the 24h setting).
- `api.setTimeout(fn, ms)` / `api.clearTimeout(id)`: guarded and cleared automatically when the plugin stops.
- `api.setInterval(fn, ms)` / `api.clearInterval(id)`: guarded and cleared automatically when the plugin stops.
- `api.apiVersion`: current runtime API version (`8`).
- `api.meta`: frozen parsed header metadata object (`id`, `name`, `version`, `author`, `description`, `api`, `permissions`, `sends`, `injects`, `rate`, etc.).
- `api.onUnload(fn)`: runs when the plugin is turned off, removed, updated, or (session plugins) when its last window closes.

```js
api.log(`${api.meta.name} v${api.meta.version} running on Plugin API ${api.apiVersion}`);
const timer = api.setInterval(() => {
  if (api.isRoomReady()) api.log('Floor items:', api.floorItems().length);
}, 10000);
```

## Permissions & Safety Rules for Sending

Sending is off for every plugin until you allow it:
- **Declare it.** Add `@permissions send` and list every packet in `@sends` (and `@injects` for client-only injections).
- **Per-plugin approval.** The first `api.send` shows a Habbo dialog listing the plugin's packets (**Allow / Not now**). The **Can send** toggle on the plugin's row turns it on or off at any time. Removing a plugin removes its permission, and a plugin cannot grant itself permission.
- **Allow-list enforcement.** Only packets listed in `@sends` are allowed when `@sends` is set.
- **Sensitive packets ask again.** Packets that can act on your account (purchases, trades, marketplace, moderation, chat, friends, gifts, credits, ...) need a second, separate confirm per plugin and packet name.
- **Rate limits.** Defaults: 15 packets/s per plugin, bursts of 5, 20/s across all plugins, at least 25 ms apart. `api.send` waits its turn, so `await` it in loops. Change limits under **Limits** in the Plugins window.
- **Stop all.** The red chip at the top while a plugin is sending, **Stop all** in the Plugins window, `:hookstop`, or `:stop` in chat pauses all plugin sending until you press **Resume**. `:a` / `:abort` aborts running jobs.
- **Room-change safety.** Jobs stop automatically when you change room or leave (`CloseConnection`).
- **Audit trail.** Everything a plugin sends appears in the packet log tagged "sent by <plugin>" (and "shown by <plugin>" for notices/injects). `__habboHook.send` / `inject` still throw for page scripts.

## Packaging (.hook) & Store

### The `.hook` format
A `.hook` file packs a `.js` plugin into one compressed container (`HOOK/1` header with id/version/api + deflate + base64). The extension and Store accept `.js` and `.hook` alike; a `.hook` is decoded and then runs through the same loader, header parser, and permission checks.

Export one from **Explorer -> Studio -> Export .hook**, or pack from the command line:
```
node scripts/pack.js my-plugin.js     # writes my-plugin.hook
node scripts/pack.js --all            # packs every plugins/<id>/<id>.js
```
This deters casual reading only - plugins run in the page, so source code is always recoverable. Never put secrets in a plugin. Built-in plugins ship as `.hook` + generated `plugins/builtin/load.js` only (maintainers run `node scripts/pack.js --builtins` from private sources before commit/release).

### Store
**Mod Tools -> Plugins -> Store** lists approved community plugins from [habbo-hook-store](https://github.com/Femq/habbo-hook-store) (`registry.json`, fixed URL).
- Cards show name, author, version, description, and images; click for full details, permissions, supported builds, changelog, and **View source**.
- **Install** shows permissions first, verifies the download's SHA-256 against the registry, checks `@id` / `@version` / permissions against the listing, and installs it like an imported file.
- Newer versions show **Update** and a badge on the Store tab (plus a startup notice). **Uninstall** removes the plugin and its saved data.
- To publish a plugin, add it under `plugins/<id>/` with an entry in `registry.json` and open a PR in [habbo-hook-store](https://github.com/Femq/habbo-hook-store) (see its [CONTRIBUTING.md](https://github.com/Femq/habbo-hook-store/blob/main/CONTRIBUTING.md) and [docs/FORMAT.md](https://github.com/Femq/habbo-hook-store/blob/main/docs/FORMAT.md)).

## Built-in Plugins

Built-in plugins ship with the extension, are on by default, and can be disabled (not removed). Only Floor Tools is `@background`; Chat Log, Presets, and Build Tools are session plugins.

### Build Tools
Building helpers (furni mover, quickdrop, wired duplicator, stack tile tools, poster mover, hide furni), powered by Plugin API 8 core state. Open from **Mod Tools -> Plugins -> Build Tools -> Open**. A plugin with the same `@id` (`buildtools`) is skipped: the built-in wins.

### Floor Tools
`@background`: starts when Enabled and keeps running with its window closed. Paint bucket, rectangle drag, fill gaps / square, and grow, in a panel docked to the left of the client's Floor Plan Editor (`:floor`; follows the window, `?` explains each tool). It does not send packets and never saves - it edits the editor's height map and redraws; you press the editor's Save. Needs the core `floor-editor` hook; setting **Floor Tools panel** turns it off. Same `@id` (`floortools`): built-in wins.

### Chat Log
- **Open** from Mod Tools -> Plugins (session: Open starts, closing the window stops). Logs incoming `Chat`, `Shout`, and `Whisper` while running.
- Grouped by room visit: a header row with room name, id, owner, and time whenever the room changes (the name fills in when `GetGuestRoomResult` arrives).
- Names come from room state. Bots are tagged; your own messages are highlighted. Outgoing whispers show "You -> Name"; whispers to you show "-> you".
- Filters: Normal / Shout / Whisper / Wired, search box (text and names), and right-click a name -> **Show only <name>**.
- Right-click a message: Copy message, Copy line, Copy name, **Copy with tags**. Right-click a room header: copy room name or id.
- **Export .txt** saves everything grouped per room (right-click to export only what is shown). **Keep log** (off by default) persists up to 5000 messages in this browser. **Clear** asks first.
- Empty chat bubbles are skipped. Habbo markup tags (`[b]`, `[i]`, `[u]`, `[red]`/`[orange]`/`[yellow]`/`[green]`/`[cyan]`/`[blue]`/`[purple]`/`[pink]`, and leading `@color@` prefixes) are rendered using the client's official palette.

#### How wired messages are identified
Wired "show message" effects arrive as ordinary `Chat` / `Shout` / `Whisper` packets and are identified from fields only wired effects set (`chatstyles_xml` in `habbo-free-flow-chat-com.hab`):
- Chat bubble **style id**: `34` (`notification`), `200-252` (`notification_*`), `253` (`wired_link_speaker`), and `130-133` (`wired_team_*`).
- Or newer wired chat fields after the tracking id: `hideUsername`, a fixed bubble `location`, or a negative speaker index.
- If a hotel uses another style id for wired, add it to `WIRED_STYLE` in `core/state.js`.

### Presets
Save part of a room (furni, rotations, heights, states, wired settings, snapshot bindings, ads backgrounds, recolours, wall items, optional `floorPlan`) as a `.json` preset and build it again elsewhere. Powered by Plugin API 8 core state. Open from **Mod Tools -> Plugins -> Presets -> Open**.

**Views:** **Presets** | **Settings** | **Config**.
- Status checklist with **Load inventory** and **Load furnidata**, live **room view** (with `.hab` furni sprite rendering, **Sprites** toggle, and **Opacity** slider), colour-coded **log** (`?` lists chat commands), and preset list with **Check availability**, **Build**, and **Export**.
- Room view controls: click a tile to build (green footprint + hover ghost); drag to select a rectangle; **Ctrl+click** toggles single tiles; **Shift+drag / Shift+click** adds a rectangle; **Select in room** (or `:sel`) selects tiles directly in the game room.
- **Config** holds item source, stack tile, allow-incomplete, **Fit floor to preset**, speed, root / free tile, Dry run, **Show in the game room** (Selection + Build preview), and **Reuse furni already in the room**.

**Chat commands** (not sent to the hotel):
| Command | What it does |
|---|---|
| `:ep` / `:exportpreset` | click the first corner, click the second corner, then type the name |
| `:ep all` / `:exportpreset all` | whole room (0,0 to 100,100), then type the name |
| `:ip` / `:importpreset` | build the selected preset: click a free tile, then where to build |
| `:ip x,y` / `:ip x, y` | same, with the root given (only the free tile is clicked) |
| `:a` / `:abort` | abort the running export or import |
| `:stop` | pause all plugin sending (Resume in the chip or Plugins window) |

#### How an import works
1. Checks: in a room, furnidata, inventory loaded (loaded automatically if needed), chosen stack tile in room, move rights, wired rights (when needed), and a preset selected.
2. Applies "Reuse furni already in the room" replacements and checks item availability (stops if missing unless **Allow building without all furni** is on).
3. Pick a free tile (for state toggles and text / dataframe boxes), then the build root (or `:ip x,y`).
4. Unstackable furni (rollers, water, holes, gates, ...) are placed straight on their tile with their rotation.
5. Main stack tile moves to the first flat free spot without wired; every other furni is dropped on it (triggers one tile to the right), waiting for each `ObjectAdd`.
6. Ads backgrounds get their image and offsets.
7. Wired is saved in dependency order: variables without links, add-ons without, variables with, add-ons with, conditions, effects, triggers, selectors. Snapshot bindings are applied and undone around saves; text / dataframe boxes move to the free tile while saving. Variable ids are resolved via `WiredGetAllVariablesDiffs`.
8. Everything is moved into place with stack tiles (non-triggers first, triggers last, states set along the way), followed by a cleanup pass and returning stack tiles.

Pauses are "base + speed slider" (0-100 ms, default 22): drop from BC 230 ms, inventory 150 ms, move 60 ms, stack height 40 ms, ads 100 ms, wired fetch 100 ms, wired save gap 300 ms, state toggles `max(60, (ping + ping variation + 10) * 3)`. While an import runs, manual drops/moves/wired saves are blocked to avoid corrupting the build.

#### Floor plan
Exports store `floorPlan` from `FloorHeightMap`, `RoomEntryTile`, and `RoomVisualizationSettings`. Config -> **Fit floor to preset** offers **Expand** (`UpdateFloorProperties` expand-only merge at the build root) or **Replace** (stored plan, with a warning). Saving a floor plan requires Builders Club; Habbo usually reloads the room after a save, so build again once reloaded.
