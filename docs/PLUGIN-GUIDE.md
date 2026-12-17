# Building a plugin

A plugin is one plain JavaScript file: a metadata header, then code that gets an `api` object. No build step, no imports. The snippets below show how each part of the API is used; they are illustrations, not plugins to install. [PLUGINS.md](../PLUGINS.md) is the full API reference.

- [Starting a plugin](#starting-a-plugin)
- [The header](#the-header)
- [Reading packets](#reading-packets)
- [Room and users](#room-and-users)
- [Keys, alerts and intercepted chat](#keys-alerts-and-intercepted-chat-api-3)
- [Rewriting incoming packets](#rewriting-incoming-packets-api-4)
- [Windows and UI](#windows-and-ui)
- [Changing the game's UI](#changing-the-games-ui-api-7)
- [Saving data](#saving-data)
- [Sending packets](#sending-packets)
- [Chat commands](#chat-commands)
- [Testing and debugging](#testing-and-debugging)
- [The .hook format](#the-hook-format)
- [Publishing to the Store](#publishing-to-the-store)

## Starting a plugin
Write a file that starts with the header (next section), then your code. In the game open **Mod Tools → Plugins → Import plugin** (or drag the file onto the window) and confirm the dialog. Re-importing a file with the same `@id` replaces the installed one.

An illustrative header and a one-line handler:

```js
// ==HabboPlugin==
// @id          my-plugin
// @name        My Plugin
// @version     1.0.0
// @description What it does.
// @api         7
// ==/HabboPlugin==

api.onPacket('in', 'Chat', p => api.log(p.chat.userName, p.chat.text));
```

Session is the default: **Enabled** = available, **Open** starts the plugin, closing its last window stops it. Add `@background true` only if it must keep working with the window closed.

## The header
The block between `// ==HabboPlugin==` and `// ==/HabboPlugin==` is read before any code runs, so the user sees it in the install dialog.

| Tag | Required | Meaning |
|---|---|---|
| `@id` | yes | 2-63 chars of `a-z 0-9 . _ -`. Unique; it is also the key for saved data and permissions |
| `@name` | yes | Shown in the Plugins window |
| `@version` | yes | Semantic version, e.g. `1.2.0`. Bump it for every change; the Store compares versions |
| `@author` | no | Shown in the install dialog |
| `@description` | no | One line |
| `@api` | no | Plugin API version the code needs (current: `7`). Older extensions refuse newer plugins |
| `@background` | no | `true` = run while Enabled even with the window closed. Default = session (Open starts, close stops) |
| `@permissions` | no | `send` asks for permission to send packets. Without it the plugin can only read |
| `@sends` | no | Comma-separated packet names the plugin may send. Anything else is refused. Empty means "any", with a warning in the dialog |
| `@injects` | no | Packet names `api.inject` may show to your own client (see PLUGINS.md) |

The code after the header is the body of a strict-mode function with one parameter, `api`. There are no top-level `await`s; use `async` functions or `.then`. Everything the plugin creates (windows, styles, subscriptions, `api.setTimeout` timers) is cleaned up when it is turned off, removed, updated, or (session plugins) when its last window closes.

## Reading packets
`api.onPacket(dir, filter, handler)` returns an unsubscribe function.

- `dir`: `'in'` (hotel to you), `'out'` (you to hotel) or `'both'`.
- `filter`: a packet name (`'Chat'`), a header number, an array of those, `'*'` / `null` for everything, or a function `p => boolean`. Prefer names: header numbers change between client builds, names are mapped for you.

```js
api.onPacket('in', 'Chat', p => api.log(p.chat.userName, p.chat.text));
api.onPacket('out', ['MoveAvatar', 'Dance'], p => api.log(p.name, p.fields));
api.onPacket('in', '*', p => { if (p.length > 2000) api.log('big packet', p.name || p.header, p.length); });
```

The handler gets a read-only packet `p`:

| Field | Value |
|---|---|
| `p.dir`, `p.header`, `p.name` | direction, number, name (or `null` if unknown for this build) |
| `p.time`, `p.seq`, `p.length` | ms timestamp, sequence number, payload bytes |
| `p.fields` | decoded values in order (decoded on first read) |
| `p.named` | `{ label: value }` for fields with known names |
| `p.bytes` | copy of the payload; `p.reader()` reads it: `.i() .s() .B() .b() .u() .l() .ints() .strs()` |
| `p.chat` | for `Chat`, `Shout`, `Whisper`: `{ type, userName, userId, text, self, bot, … }`, otherwise `null` |
| `p.manual` | `true` for packets sent from the Composer |

To wait for one packet inside an async function: `const p = await api.waitFor('in', 'Chat', { timeout: 5000, match: p => p.chat.self })` (throws on timeout).

## Room and users
The tool tracks the room, your account and your friend list from the moment the game loads, so a plugin started late still sees everything.

```js
const room = api.room();       // { id, name, ownerId, ownerName, visit, enteredAt, userCount }; id is null outside a room
const people = api.users();    // [{ index, id, name, figure, motto, gender, type, kind, x, y, z, dir, headDir, idle, status, to }]
const me = api.self();         // { id, name, figure, index, gender, respectTotal, respectLeft, petRespectLeft }
const pals = api.friends();    // [{ id, name, gender, online, followingAllowed, figure, motto, categoryId, relationship }]

api.on('room', r => api.log('room', r.id));
api.on('users', ev => api.log('joined', ev.added.map(u => u.name), 'left', ev.removed.map(u => u.name)));
api.on('move', list => list.forEach(u => api.log(u.name, 'at', u.x, u.y)));   // avatar positions (UserUpdate)
api.on('friends', ev => api.log(api.friends().filter(f => f.online).length, 'friends online'));
```

- `kind` is `'user' | 'pet' | 'bot'`; `gender` is `'M'` / `'F'` (users and rentable bots).
- `x, y, z, dir, headDir` follow every move; `to` is the tile being walked to (`{ x, y, z }` or `null`); `idle` follows the sleep state (a `users` event with `changed`).
- `api.friend(id)` looks one friend up. The list is built from the messenger packets the game gets at login and every update after.
- `api.self().respectLeft` and `respectTotal` update when you get a respect.

## Keys, alerts and intercepted chat (API 3)
- `api.mods()` → `{ ctrl, shift, alt }` held right now. Inside `api.intercept('out', …)` the view also has `view.mods`, the keys held at the click that sent the packet. Ctrl-click a furni and the game sends `PickupObject` (category, id) with `mods.ctrl === true`; return `true` to stop the pickup and run your own action instead.
- Incoming `Chat`, `Shout` and `Whisper` intercept views have `view.chat`, like `p.chat`: `{ type: 'normal'|'shout'|'whisper'|'wired', index, text, styleId, userName, userId, userKind, bot, self }`.
- `api.alert(text, { title, habbo = true, flash = true, os = true })` gets your attention: a Habbo notification popup, the tab title blinks while the tab is in the background, and an OS notification is shown if the browser allows it. At most one alert every 2 s per plugin.

```js
api.intercept('out', 'PickupObject', v => { if (!v.mods.ctrl) return false; api.log('ctrl-clicked furni', v.fields[1]); return true; });
api.intercept('in', 'Whisper', v => { if (v.chat && !v.chat.self) api.alert(v.chat.userName + ': ' + v.chat.text, { title: 'Whisper' }); });
```

## Rewriting incoming packets (API 4)
An `api.intercept('in', …)` handler may return a `Uint8Array` instead of `true`: the game then reads those bytes in place of the original, in the same spot in the stream, so packet order is kept. Use it to edit a packet (for example a floor map at room entry) without the hold-and-inject delay.

```js
api.intercept('in', 'FloorHeightMap', v => { const r = v.reader(); r.B(); r.i(); /* … */ return newBytes; });
```

## Windows and UI
Windows are Habbo-styled, draggable and resizable, and remember their size and place. Put your DOM in `win.body`. Build elements with `api.ui.el(tag, props, ...children)`; `class`, `text`, `style` and `on…` handlers are supported and guarded. Add CSS with `api.ui.style(css)`, scoped to a class you put on `win.element`, and use the theme variables (`--bg --bg2 --ink --mut --line --line2 --ok --bad --acc`) so it fits every theme.

```js
const win = api.ui.window('Hello', { id: 'main', width: 240, height: 160 });
win.element.classList.add('hello');
api.ui.style('.hello .big { font-size: 20px; text-align: center; padding: 8px }');
win.body.append(api.ui.el('div', { class: 'big', text: 'Hi there' }, api.ui.el('button', { text: 'Wave', onclick: () => api.ui.toast('👋') })));
api.onOpen(() => win.show());          // Open starts the plugin (session) and should show the window
```

**Lifecycle:** Enabled = available. **Open** runs your script and should show the window. Closing the last window stops a session plugin (handlers and jobs go away). Use `@background true` only if it must keep working with the window closed (e.g. Floor Tools).

Also: `win.setStatus(text, on)` (a chip in the title bar), `win.setTitle`, `win.hide()`, `win.onClose(fn)`, `win.popOut()`, `api.ui.toast(text)`, `await api.ui.confirm(title, text, okLabel)` and `api.ui.contextMenu(event, [{ label, action }, '-', …])`.

## Changing the game's UI (API 7)
`api.ui.client` hides, restyles or replaces parts of the game's own UI (toolbar, friend bar, chat input and more). Check `available` first: on a client build Hook does not know, every call returns `{ ok: false, supported: false }` and changes nothing.

```js
const c = api.ui.client;
if (!c.available) return api.ui.toast('Not supported on this client version');
c.hide('toolbar');                         // hidden and click-through until restored
c.style('friendbar', { alpha: 0.4 });      // also tint: '#ff8800', filter: <Pixi filter>
c.on('catalog', 'created', () => api.log('catalogue opened'));
```

Replace a part with your own element. Hook hides the original and keeps `el` over its place:

```js
c.replace('chatinput', {
  mount(el, ctx) {
    const box = api.ui.el('input', { style: { width: '100%', height: '100%' } });
    box.addEventListener('keydown', e => { if (e.key === 'Enter') { ctx.forward('send', box.value); box.value = ''; } });
    el.append(box);
  },
  unmount() {},
});
```

`ctx.forward` exists only where it is verified (`capabilities(id).forward`) and must run from a click or key press. One plugin owns a part at a time; the others get an error until it restores. Everything comes back when the plugin stops, and **Settings → Advanced → Restore client UI** resets all plugins at once. See [PLUGINS.md](../PLUGINS.md) for the full list.

## Saving data
- `await api.storage.get(key, default)`, `.set(key, value)`, `.remove(key)`, `.keys()`: per plugin, JSON values, kept in this browser. Removing the plugin deletes them.
- `api.download('log.txt', text)` saves a file.
- `api.formatTime(ms)` formats like the rest of the tool (12 h or 24 h by the user's setting).
- `api.setTimeout(fn, ms)` / `api.clearTimeout(id)` are cleaned up automatically; `api.onUnload(fn)` runs when the plugin stops.

## Sending packets
Sending is the one thing that can affect the user's account, so it is locked down.

1. **Declare it.** Add `@permissions send` and list every packet in `@sends`.
2. **The user allows it.** The first `api.send` shows an "Allow sending?" dialog listing those packets. The **Can send** toggle on the plugin's row turns it off again at any time.
3. **Sensitive packets ask again.** Names that can act on an account (chat, trades, purchases, marketplace, moderation, friends, gifts, credits and similar) need a second confirm per plugin and packet name.
4. **Rate limits.** By default 15 packets/s per plugin, bursts of 5, 20/s for all plugins together and at least 25 ms apart. `api.send` waits its turn, so `await` it in a loop instead of firing everything at once.
5. **Stop everything.** The red chip, **Stop all** in the Plugins window, `:hookstop` or `:stop` in chat pauses all plugin sending; running jobs abort when you change room or leave.
6. Everything sent shows in the packet log as "sent by <plugin>".

`await api.send(name | header, ...fields)`. Fields: string → string, integer → int, boolean → bool, array → count then items. For other widths use `api.types.short(v) / byte / long / int / string / bool / bytes`, or pass a `Uint8Array` for raw bytes. `api.sending.allowed` says if the user has already said yes.

The header needs `@permissions send` and an `@sends` list. The first `api.send` asks for permission. For example, sending one expression:

```js
api.needs({ out: ['AvatarExpression'] });  // a chip if this build has no such packet

async function wave() {
  if (api.room().id == null) return api.notice('Enter a room first');
  await api.send('AvatarExpression', 1);   // 1 = wave
}
```

For anything longer than one packet use a **job**, which stops cleanly on Stop all or a room change:

```js
const job = api.job('Walk the line', { stopOnRoomChange: true });
try {
  for (let x = 0; x < 5; x++) { job.check(); await job.send('MoveAvatar', x, 3); await job.sleep(300); }
} finally { job.done(); }
```

## Chat commands
`api.commands.register(':cmd' | [':a', ':b'] | RegExp | fn, handler)` returns `unregister()`. The matching line is not sent to the hotel. The handler receives the text after the command. Habbo's own commands (`:floor`, `:chooser`, …) always pass through, and `:stop`, `:a` and `:abort` are reserved. Check `api.commands.available` first; offer a button when it is false. `await api.commands.nextLine()` captures the next thing the user types, and `await api.commands.pickTile()` the next tile they click.

## Testing and debugging
- **Errors never break the client.** Every call into your code is guarded. Errors are listed on the plugin's row (count, time, where, message); a plugin that throws 25 times in 5 seconds is stopped and shows **Retry**.
- `api.log(...)` writes to the row's log (last 50 lines) and the browser console.
- Syntax errors show as the plugin's error when you import it. The file is loaded with `//# sourceURL=habbo-plugin:<id>.js`, so DevTools shows it under that name.
- **Waiting for header map: X** means this client build has no packet named `X`; use `api.packetName(dir, header)` and `api.headerOf(dir, name)` to look names up.
- Plugins are not a sandbox: they run in the game page. Keep them small and readable, as reviewers will read them.

## The .hook format
A `.hook` is a plugin packed into one compressed file instead of plain `.js`, so it can't be read by just opening it. The extension and Store accept both `.js` and `.hook`; a `.hook` is decoded and then runs through the same loader, header parsing and permission checks.

Pack one with:

```
node scripts/pack.js my-plugin.js     # writes my-plugin.hook
node scripts/pack.js --all            # packs every plugins/<id>/<id>.js
```

A `.hook` keeps a short readable header (`HOOK/1` + the plugin's id/version/api) so the Store can check it without decoding; the code after it is deflate-compressed and base64-encoded. This is a deterrent only: plugins run in the page, so a determined reader can always decompress and recover the source. Don't put secrets in a plugin.

## Publishing to the Store
Once it works, submit it to the [habbo-hook-store](https://github.com/Femq/habbo-hook-store) repo: add the file under `plugins/<id>/`, an entry in `registry.json`, and open a pull request. The store's [CONTRIBUTING.md](https://github.com/Femq/habbo-hook-store/blob/main/CONTRIBUTING.md) lists the rules and [docs/FORMAT.md](https://github.com/Femq/habbo-hook-store/blob/main/docs/FORMAT.md) the entry format.
