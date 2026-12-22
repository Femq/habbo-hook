(() => {
  if (globalThis.__habboPlugins) return;
  const H = globalThis.__habboHook, D = globalThis.__habboDecode, ST = globalThis.__habboState;
  const host = () => {
    const ui = globalThis.__habboHookUI;
    if (!ui || !ui.host) return null;
    if (!ui.__pluginHost) {
      const h = Object.create(ui.host);
      h.makeOverlay = ui.createPluginOverlay;
      Object.defineProperty(ui, '__pluginHost', { value: Object.freeze(h) });
    }
    return ui.__pluginHost;
  };
  const API_VERSION = 8, MAX_SIZE = 512 * 1024, MAX_KV = 4 * 1024 * 1024;
  const ID_RE = /^[a-z0-9][a-z0-9._-]{1,62}$/;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------- format ----------
  function parsePlugin(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    if (text.length > MAX_SIZE) throw new Error(`plugin file is too big (${Math.round(text.length / 1024)} kB, limit ${MAX_SIZE / 1024} kB)`);
    const m = /^[ \t]*\/\/[ \t]*==HabboPlugin==[ \t]*\r?\n([\s\S]*?)^[ \t]*\/\/[ \t]*==\/HabboPlugin==[ \t]*$/m.exec(text);
    if (!m) throw new Error('not a Habbo plugin: the file needs a "// ==HabboPlugin==" … "// ==/HabboPlugin==" header (see PLUGINS.md)');
    const meta = {};
    for (const line of m[1].split(/\r?\n/)) {
      const x = /^[ \t]*\/\/[ \t]*@([A-Za-z]+)[ \t]+(.*?)[ \t]*$/.exec(line); if (!x) continue;
      meta[x[1].toLowerCase()] = x[2];
    }
    if (!meta.id || !ID_RE.test(meta.id)) throw new Error('@id is missing or invalid (use 2-63 chars: a-z 0-9 . _ -)');
    if (!meta.name) throw new Error('@name is missing');
    if (!meta.version) throw new Error('@version is missing');
    if (meta.api && Number(meta.api) > API_VERSION) throw new Error(`this plugin needs plugin API ${meta.api}; this extension has API ${API_VERSION}`);
    const body = text.slice(m.index + m[0].length);
    const list = v => String(v || '').split(/[\s,]+/).map(x => x.trim()).filter(Boolean).slice(0, 200);
    const truthy = v => /^(1|true|yes|on)$/i.test(String(v || '').trim());
    return { meta: { id: meta.id, name: meta.name.slice(0, 60), version: meta.version.slice(0, 20), author: (meta.author || 'unknown').slice(0, 60), description: (meta.description || '').slice(0, 300), api: Number(meta.api || 1),
      permissions: list(meta.permissions).map(x => x.toLowerCase()), sends: list(meta.sends), injects: list(meta.injects),
      background: truthy(meta.background), icon: safeIcon(meta.icon) || undefined }, body, bodyLineOffset: (text.slice(0, m.index + m[0].length).match(/\n/g) || []).length, source: text };
  }
  const isBackground = rec => !!(rec && rec.meta && rec.meta.background);

  // ---------- .hook container ----------
  // A .hook file is a compressed plugin: "HOOK/1 {json id/version/api}\n<base64 deflate-raw source>".
  // It only deters casual reading; page code is always recoverable. The source runs through the exact .js path.
  const isHook = t => /^HOOK\/1[ \t]/.test(t);
  function b64ToU8(b64) { const s = atob(String(b64).replace(/\s+/g, '')); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  async function inflateRaw(u8) {
    const ds = new DecompressionStream('deflate-raw');
    const buf = await new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(buf);
  }
  async function decodeHook(text) {
    const nl = text.indexOf('\n'); if (nl < 0) throw new Error('bad .hook file');
    let meta; try { meta = JSON.parse(text.slice(6, nl).trim()); } catch { throw new Error('bad .hook header'); }
    const decoded = await inflateRaw(b64ToU8(text.slice(nl + 1)));
    const limit = 512 * 1024;
    if (decoded.length > limit) throw new Error(`.hook decompressed source is too big (${Math.round(decoded.length / 1024)} kB, limit ${limit / 1024} kB)`);
    const source = new TextDecoder().decode(decoded);
    return { meta, source };
  }
  // Returns { source, container }. Accepts a string or bytes; a .hook is decoded, plain .js passes through.
  async function toSource(input) {
    const text = typeof input === 'string' ? input.replace(/^\uFEFF/, '') : new TextDecoder().decode(input);
    if (isHook(text)) { const d = await decodeHook(text); return { source: d.source, container: d.meta }; }
    return { source: text, container: null };
  }
  function u8ToB64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s).replace(/.{1,76}/g, '$&\n').trim();
  }
  async function deflateRaw(u8) {
    const cs = new CompressionStream('deflate-raw');
    const buf = await new Response(new Blob([u8]).stream().pipeThrough(cs)).arrayBuffer();
    return new Uint8Array(buf);
  }
  async function packHook(source) {
    const p = parsePlugin(source);
    const hdr = { id: p.meta.id, version: p.meta.version, api: p.meta.api };
    if (p.meta.icon) hdr.icon = p.meta.icon;
    const raw = await deflateRaw(new TextEncoder().encode(p.source));
    return { id: p.meta.id, filename: safeDownloadName(p.meta.id) + '.hook', text: 'HOOK/1 ' + JSON.stringify(hdr) + '\n' + u8ToB64(raw) + '\n' };
  }

  // ---------- IndexedDB ----------
  let dbP = null;
  function db() {
    if (dbP) return dbP;
    dbP = new Promise((res, rej) => {
      const r = indexedDB.open('habboHookPlugins', 1);
      r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('plugins')) d.createObjectStore('plugins', { keyPath: 'id' }); if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); if (!d.objectStoreNames.contains('flags')) d.createObjectStore('flags'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return dbP;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => { const t = d.transaction(store, mode), s = t.objectStore(store); let out; const r = fn(s); if (r) r.onsuccess = () => { out = r.result; }; t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  }
  const idb = {
    all: () => tx('plugins', 'readonly', s => s.getAll()),
    put: rec => tx('plugins', 'readwrite', s => s.put(rec)),
    del: id => tx('plugins', 'readwrite', s => s.delete(id)),
    flag: k => tx('flags', 'readonly', s => s.get(k)),
    setFlag: (k, v) => tx('flags', 'readwrite', s => s.put(v, k)),
    kvGet: k => tx('kv', 'readonly', s => s.get(k)),
    kvPut: (k, v) => tx('kv', 'readwrite', s => s.put(v, k)),
    kvDel: k => tx('kv', 'readwrite', s => s.delete(k)),
    kvKeys: pre => tx('kv', 'readonly', s => s.getAllKeys(IDBKeyRange.bound(pre, pre + '\uffff'))),
  };

  // ---------- registry ----------
  const reg = new Map();          // id -> rec
  let builtinFlags = {};          // id -> enabled (built-ins default to on)
  const ready = { done: false };
  function newRec(meta, extra) {
    return Object.assign({ id: meta.id, meta, builtin: false, enabled: true, status: 'off', errors: [], errorCount: 0, log: [], ctx: null, loadedVia: null, hasOpen: false, stoppedReason: '' }, extra);
  }
  function registerBuiltin(def) {
    try {
      let p, main = null, body = null, source = def.source || null;
      if (source) { p = parsePlugin(source); body = p.body; }
      else { p = parsePlugin(def.header + '\n'); main = def.main; }
      if (reg.has(p.meta.id) && reg.get(p.meta.id).builtin) return;
      reg.set(p.meta.id, newRec(p.meta, { builtin: true, main, body, source, enabled: true, fileKey: def.file || p.meta.id }));
      if (ready.done) { const r = reg.get(p.meta.id); r.enabled = builtinFlags[r.id] !== false; if (r.enabled && started && isBackground(r)) start(r); renderSoon(); }
    } catch (e) { console.warn('[habbo-hook] bad built-in plugin', e); }
  }
  async function registerBuiltinHook(text) {
    const { source, container } = await toSource(text);
    const p = parsePlugin(source);
    if (container && (container.id !== p.meta.id || container.version !== p.meta.version)) throw new Error('.hook header does not match the plugin');
    registerBuiltin({ source, file: p.meta.id });
  }

  // ---------- errors ----------
  function fail(rec, where, err) {
    const msg = err && err.message ? err.message : String(err);
    const entry = { t: Date.now(), where, msg: msg.slice(0, 400), stack: String(err && err.stack || '').split('\n').slice(0, 6).join('\n') };
    rec.errors.push(entry); if (rec.errors.length > 20) rec.errors.shift(); rec.errorCount++;
    console.warn(`[habbo-hook] plugin "${rec.meta.name}" error in ${where}: ${msg}`);
    const now = Date.now(); rec._burst = (rec._burst || []).filter(t => now - t < 5000); rec._burst.push(now);
    if (rec._burst.length >= 25 && rec.status === 'running') stop(rec, 'stopped after repeated errors (25 in 5 s)', 'error');
    let loc = null;
    if (rec.preview) {
      const st = String(err && err.stack || '');
      const rx = /habbo-plugin:[a-z0-9._-]+\.js:(\d+):(\d+)/;
      const m = rx.exec(st);
      if (m) {
        const mapped = Number(m[1]) - (rec._wrapOffset || 1) + (rec._headerOffset == null ? 0 : rec._headerOffset);
        if (mapped >= 1) loc = { line: mapped, col: Number(m[2]) || 1 };
      }
    }
    if (rec._onLog) { try { rec._onLog('error', '[' + where + ']' + (loc ? ' Line ' + loc.line + ':' : '') + ' ' + msg); } catch {} }
    if (rec._onError) { try { rec._onError({ where, message: msg, line: loc ? loc.line : 0, col: loc ? loc.col : 1 }); } catch {} }
    if (!rec.preview) hostNotice('error', rec.meta.name, `error in ${where}: ${msg}`.slice(0, 110), 'perr:' + rec.id + ':' + Math.floor(now / 30000));
    renderSoon();
  }
  const guard = (rec, where, fn) => function (...a) { if (rec.status !== 'running') return; try { return fn.apply(this, a); } catch (e) { fail(rec, where, e); } };
  const ownerOf = (file, stack) => {
    const s = String(file || '') + '\n' + String(stack || '');
    let m = /habbo-plugin:([a-z0-9._-]+)\.js/.exec(s); if (m) return reg.get(m[1]) || null;
    m = /plugins\/builtin\/([a-z0-9._-]+)\.(?:js|hook)/.exec(s); if (m) { for (const r of reg.values()) if (r.builtin && r.fileKey === m[1]) return r; }
    return null;
  };
  addEventListener('error', ev => { const r = ownerOf(ev.filename, ev.error && ev.error.stack); if (r) { ev.preventDefault(); fail(r, 'async', ev.error || ev.message); } });
  addEventListener('unhandledrejection', ev => { const r = ownerOf('', ev.reason && ev.reason.stack); if (r) { ev.preventDefault(); fail(r, 'promise', ev.reason); } });

  // ---------- loading code under the page CSP ----------
  const pending = new Map(); let tok = 0;
  function _def(token, fn) { const p = pending.get(token); if (p) { pending.delete(token); p(fn); } }
  function compile(rec) {
    if (rec.builtin && typeof rec.main === 'function') { rec.loadedVia = 'built-in (extension file)'; return rec.main; }
    const token = 'p' + (++tok) + '_' + Math.random().toString(36).slice(2), url = `habbo-plugin:${rec.id}.js`;
    let fn = null, synErr = null;
    pending.set(token, f => { fn = f; });
    const onErr = ev => { if (fn) return; synErr = ev.error || new Error(ev.message); ev.preventDefault(); };
    const parent = document.head || document.documentElement;
    if (parent) {
      const s = document.createElement('script');
      const sig = rec.preview ? 'function (api, console)' : 'function (api)';
      s.textContent = `globalThis.__habboPlugins._def(${JSON.stringify(token)}, ${sig} { "use strict";\n${rec.body}\n});\n//# sourceURL=${url}`;
      addEventListener('error', onErr, true);
      try { parent.appendChild(s); }
      catch (e) { synErr = e; }
      finally { removeEventListener('error', onErr, true); s.remove(); }
    }
    pending.delete(token);
    if (fn) { rec.loadedVia = rec.builtin ? 'built-in (.hook)' : 'inline <script>'; return fn; }
    if (synErr) { const msg = String(synErr && synErr.message || synErr).replace(/^Failed to execute 'appendChild' on 'Node': /, ''); throw new SyntaxError(msg); }
    try { fn = rec.preview ? new Function('api', 'console', '"use strict";\n' + rec.body + '\n//# sourceURL=' + url) : new Function('api', '"use strict";\n' + rec.body + '\n//# sourceURL=' + url); rec.loadedVia = rec.builtin ? 'built-in (.hook, new Function)' : 'new Function (inline scripts blocked)'; return fn; }
    catch (e) { if (e instanceof SyntaxError) throw e; throw new Error('the page blocks both inline scripts and eval (CSP), so plugins cannot load here: ' + e.message); }
  }

  // ---------- packets ----------
  const names = () => (H && H.names) || globalThis.__HABBO_NAMES || { in: {}, out: {} };
  const tblOf = (dir, h) => (names()[dir] || {})[h] || null;
  const CHAT = { Chat: 'normal', Shout: 'shout', Whisper: 'whisper' };
  function packetView(e) {
    const tbl = tblOf(e.dir, e.h), name = tbl && tbl.n || null;
    let dec, chat;
    const decoded = () => dec || (dec = (() => { try { return D.decode(e, tbl); } catch { return { tokens: [], labels: null, structure: '', source: 'error' }; } })());
    const v = {
      dir: e.dir, header: e.h, name, time: e.t, seq: e.seq, manual: !!e.by, length: e.data.length,
      get bytes() { return e.data.slice(); }, by: e.by || null,
      reader() { return reader(e.data); },
      get structure() { return decoded().structure || ''; },
      get fields() { return decoded().tokens.map(k => k.t === 'X' ? Array.from(k.v) : k.v); },
      get named() { const d = decoded(), o = {}; for (const k of d.tokens) { const l = k.label || (d.labels && k.k >= 0 && d.labels[k.k]); if (l && !(l in o)) o[l] = k.t === 'X' ? Array.from(k.v) : k.v; } return o; },
      get chat() {
        if (chat !== undefined) return chat;
        if (e.dir !== 'in' || !CHAT[name] || !ST) return (chat = null);
        try {
          const m = ST.parseChat(e.data), c = ST.classifyChat(m), u = ST.user(m.index);
          chat = Object.freeze({ type: c.wired ? 'wired' : CHAT[name], bubble: CHAT[name], wiredReason: c.why, index: m.index, text: m.text, styleId: m.styleId, gesture: m.gesture,
            userName: ST.userName(m.index), userId: u ? u.id : null, userKind: u ? u.kind : null, bot: !!(u && u.kind === 'bot') || ST.BOT_STYLE(m.styleId), self: ST.isSelf(m.index),
            hideUsername: m.hideUsername, location: m.location, links: m.links.map(l => l[0]) });
        } catch { chat = null; }
        return chat;
      },
    };
    return Object.freeze(v);
  }
  function matches(sub, e, view) {
    if (sub.dir !== 'both' && sub.dir !== e.dir) return false;
    const f = sub.filter; if (f == null || f === '*') return true;
    const one = x => typeof x === 'number' ? x === e.h : /^\d+$/.test(String(x)) ? Number(x) === e.h : !!view.name && String(x).toLowerCase() === view.name.toLowerCase();
    if (Array.isArray(f)) return f.some(one);
    if (typeof f === 'function') return !!f(view);
    return one(f);
  }
  if (H && H.subscribe) H.subscribe(e => {
    if (!activated) activate();
    if (e.by && String(e.by).startsWith('render:')) return;
    let view = null;
    for (const rec of reg.values()) {
      if (rec.status !== 'running' || !rec.ctx.subs.size) continue;
      for (const sub of rec.ctx.subs) {
        try { view = view || packetView(e); if (matches(sub, e, view)) sub.fn(view); }
        catch (err) { fail(rec, 'onPacket(' + (view && view.name || e.h) + ')', err); }
        if (rec.status !== 'running') break;
      }
    }
  });
  if (ST) ST.on((type, data) => {
    for (const rec of reg.values()) {
      if (rec.status !== 'running') continue;
      for (const s of rec.ctx.stateSubs) if (s.type === type || s.type === '*') { try { s.fn(data, type); } catch (err) { fail(rec, 'on ' + type, err); } }
    }
  });

  // ---------- sending (v1.6.0) ----------
  // Plugins may send packets when the user allows it per plugin ("Can send" on the Plugins row; asked on first use).
  // Safety: header @sends allow-list, extra confirm for sensitive packets, per-plugin + global rate limits,
  // global Stop (chip, :hookstop, :stop) and automatic abort of running jobs on room change / disconnect.
  const CAP = (() => { try { return H && H.claimPlugins ? H.claimPlugins() : null; } catch (e) { console.warn('[habbo-hook] plugin send capability unavailable', e); return null; } })();
  const SENSITIVE = /purchase|buy|marketplace|trad(e|ing)|^mod|moderat|sanction|callforhelp|^quit$|^chat$|^shout$|^whisper$|sendmsg|roominvite|friend|redeem|donate|gift|credit|vault|changeusername|approvename|deleteroom|banuser|kickuser|muteuser|recycl|exchange|sell|bid|bet|respect|wallet|clubgift|pet(respect|purchase)/i;
  const LIM_KEY = 'habboHook.pluginLimits';
  const LIM_DEF = { perPlugin: 15, burst: 5, global: 20, floorMs: 25 };
  const limits = (() => { try { return Object.assign({}, LIM_DEF, JSON.parse(localStorage.getItem(LIM_KEY) || '{}')); } catch { return { ...LIM_DEF }; } })();
  function setLimits(o) {
    for (const k of Object.keys(LIM_DEF)) if (o && o[k] != null && Number.isFinite(+o[k])) limits[k] = Math.max(k === 'floorMs' ? 0 : 1, Math.min(k === 'floorMs' ? 2000 : 50, +o[k]));
    try { localStorage.setItem(LIM_KEY, JSON.stringify(limits)); } catch {}
    renderSoon(); return { ...limits };
  }
  let grants = {};                // id -> { send: bool, at, ok: [sensitive names allowed] }
  const saveGrants = () => idb.setFlag('sendGrants', grants).catch(() => {});
  let allowAll = false;            // :hookallow - every plugin may send without asking, until :hookstop
  let stopped = false, lastGlobal = 0;
  const gBucket = { tokens: 0, t: 0 };
  class StopError extends Error { constructor(m) { super(m); this.name = 'StopError'; this.stopped = true; } }
  const outHeader = n => { const t = names().out || {}; const want = String(n).toLowerCase(); for (const h in t) if (t[h] && t[h].n && t[h].n.toLowerCase() === want) return +h; return null; };
  const inHeader = n => { const t = names().in || {}; const want = String(n).toLowerCase(); for (const h in t) if (t[h] && t[h].n && t[h].n.toLowerCase() === want) return +h; return null; };
  function safeDownloadName(name) {
    let n = String(name == null ? '' : name).split(/[\\/]/).pop().replace(/[<>:"|?*\x00-\x1f]+/g, '_').replace(/^[.\s]+/, '').trim().slice(0, 120);
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = '_' + n;
    return n || 'download';
  }
  const cmdsAvailable = () => { try { return !!(H && H.status && Array.isArray(H.status.anchors) && H.status.anchors.some(a => a.name === 'out-veto' && a.ok)); } catch { return false; } };

  function stuffFields(st, stateFallback) {
    if (st && typeof st === 'object') {
      const type = Number.isInteger(st.type) ? st.type : (st.map ? 1 : Array.isArray(st.ints) ? 5 : Array.isArray(st.arr) ? 2 : 0);
      const flags = st.flags | 0, out = [type | flags];
      if (type === 1) { const map = st.map || {}, keys = Object.keys(map); out.push(keys.length); for (const k of keys) out.push(String(k), String(map[k] ?? '')); }
      else if (type === 2) { const arr = st.arr || []; out.push(arr.length, ...arr.map(x => String(x))); }
      else if (type === 3) out.push(String(st.state ?? ''), st.result | 0);
      else if (type === 4) { /* empty */ }
      else if (type === 5) { const ints = st.ints || []; out.push(ints.length, ...ints.map(x => x | 0)); }
      else if (type === 7) out.push(String(st.state ?? ''), st.hits | 0, st.target | 0);
      else out.push(String(st.state != null ? st.state : (stateFallback != null ? stateFallback : '')));
      if (flags & 256) out.push(st.uniqueSerial | 0, st.uniqueSize | 0);
      return out;
    }
    return [0, String(stateFallback != null ? stateFallback : '')];
  }
  function stuffSig(st, stateFallback) { return JSON.stringify(stuffFields(st, stateFallback)); }
  function encodeFields(fields) {
    const out = [], sig = [];
    const i32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v | 0); out.push(b); };
    const one = (t, v) => {
      if (t === 's') { const b = new TextEncoder().encode(String(v)); if (b.length > 65535) throw new Error('string too long'); const l = new Uint8Array(2); new DataView(l.buffer).setUint16(0, b.length); out.push(l, b); }
      else if (t === 'i') { if (!Number.isFinite(+v)) throw new Error('not a number: ' + v); i32(Math.trunc(+v)); }
      else if (t === 'B') out.push(new Uint8Array([v ? 1 : 0]));
      else if (t === 'u') { const b = new Uint8Array(2); new DataView(b.buffer).setInt16(0, +v | 0); out.push(b); }
      else if (t === 'b') out.push(new Uint8Array([(+v) & 255]));
      else if (t === 'l') { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(v)); out.push(b); }
      else if (t === 'X') { const u = v instanceof Uint8Array ? v : Uint8Array.from(v || []); i32(u.length); out.push(u); }
      else throw new Error('unknown field type ' + t);
      sig.push(t);
    };
    for (const f of fields) {
      if (typeof f === 'string') one('s', f);
      else if (typeof f === 'boolean') one('B', f);
      else if (typeof f === 'number') { if (!Number.isInteger(f)) throw new Error('fields must be integers (got ' + f + ')'); one('i', f); }
      else if (typeof f === 'bigint') one('l', f);
      else if (f instanceof Uint8Array) { out.push(f); sig.push('?'); }
      else if (f && typeof f === 'object' && typeof f.t === 'string') one(f.t, f.v);
      else if (Array.isArray(f)) { i32(f.length); sig.push('i'); for (const x of f) { if (typeof x === 'string') one('s', x); else one('i', x); } }
      else throw new Error('cannot encode field ' + String(f));
    }
    let n = 0; for (const b of out) n += b.length;
    const u8 = new Uint8Array(n); let o = 0; for (const b of out) { u8.set(b, o); o += b.length; }
    return { u8, sig: sig.join('') };
  }
  function reader(u8) {
    u8 = u8 instanceof Uint8Array ? u8 : Uint8Array.from(u8 || []);
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let o = 0;
    const need = n => { if (o + n > u8.length) throw new RangeError('read past end of packet (at ' + o + ', need ' + n + ')'); };
    const r = {
      get pos() { return o; }, set pos(x) { o = Math.max(0, Math.min(u8.length, x | 0)); },
      get left() { return u8.length - o; }, get eof() { return o >= u8.length; },
      i() { need(4); const x = v.getInt32(o); o += 4; return x; },
      s() { need(2); const n = v.getUint16(o); o += 2; need(n); const x = new TextDecoder().decode(u8.subarray(o, o + n)); o += n; return x; },
      B() { need(1); return u8[o++] !== 0; },
      b() { need(1); return v.getInt8(o++); },
      u() { need(2); const x = v.getInt16(o); o += 2; return x; },
      l() { need(8); const x = v.getBigInt64(o); o += 8; return x; },
      bytes(n) { need(n); const x = u8.slice(o, o + n); o += n; return x; },
      ints() { const n = r.i(); if (n < 0 || n > 100000) throw new RangeError('bad count ' + n); const a = []; for (let k = 0; k < n; k++) a.push(r.i()); return a; },
      strs() { const n = r.i(); if (n < 0 || n > 100000) throw new RangeError('bad count ' + n); const a = []; for (let k = 0; k < n; k++) a.push(r.s()); return a; },
    };
    return r;
  }
  function writer() {
    const fields = [];
    const w = {
      i(v) { fields.push({ t: 'i', v }); return w; }, s(v) { fields.push({ t: 's', v }); return w; }, B(v) { fields.push({ t: 'B', v: !!v }); return w; },
      b(v) { fields.push({ t: 'b', v }); return w; }, u(v) { fields.push({ t: 'u', v }); return w; }, l(v) { fields.push({ t: 'l', v }); return w; },
      ints(a) { w.i(a.length); for (const x of a) w.i(x); return w; }, strs(a) { w.i(a.length); for (const x of a) w.s(x); return w; },
      bytes(u8) { fields.push(u8 instanceof Uint8Array ? u8 : Uint8Array.from(u8)); return w; },
      toBytes() { return encodeFields(fields).u8; }, get fields() { return fields.slice(); },
    };
    return w;
  }

  // token buckets
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function take(b, rate, cap) { const now = performance.now(); if (!b.t) { b.t = now; b.tokens = cap; } b.tokens = Math.min(cap, b.tokens + (now - b.t) * rate / 1000); b.t = now; if (b.tokens >= 1) { b.tokens -= 1; return 0; } return Math.ceil((1 - b.tokens) * 1000 / rate); }
  async function waitTurn(rec, job) {
    for (;;) {
      if (stopped) throw new StopError('sending is stopped (Resume to continue)');
      if (job && job.aborted) throw new StopError(job.reason || 'aborted');
      if (rec.status !== 'running') throw new StopError('plugin stopped');
      const b = rec.bucket || (rec.bucket = { tokens: 0, t: 0 });
      const wFloor = Math.max(0, lastGlobal + limits.floorMs - performance.now());
      const wp = wFloor ? 0 : take(b, limits.perPlugin, Math.max(1, limits.burst));
      if (!wFloor && !wp) { const wg = take(gBucket, limits.global, Math.max(1, Math.min(limits.global, 5))); if (!wg) { lastGlobal = performance.now(); return; } b.tokens += 1; await sleep(wg); continue; }
      await sleep(Math.max(wFloor, wp, 5));
    }
  }

  // permission
  const asks = new Map();
  async function grantSend(id, { packets } = {}) {
    const rec = reg.get(id);
    const prev = grants[id] || {};
    const ok = new Set(prev.ok || []);
    const list = packets != null ? packets : (rec && rec.meta.sends) || [];
    for (const n of list) if (n != null && n !== '') ok.add(String(n));
    grants[id] = { send: true, at: Date.now(), ok: [...ok] };
    await saveGrants(); renderSoon();
    return true;
  }
  async function ensureGrant(rec) {
    if (grants[rec.id] && grants[rec.id].send) return true;
    if (allowAll) { await grantSend(rec.id); return true; }
    if (asks.has(rec.id)) return asks.get(rec.id);
    const p = (async () => {
      const h = host(); if (!h) return false;
      const list = rec.meta.sends && rec.meta.sends.length ? rec.meta.sends.join(', ') : 'any packet (no list in its header)';
      const r = await h.dialog({ title: 'Allow sending?', text: `${rec.meta.name} wants to send packets to the hotel for you.\n\nPackets: ${list}\n\nYou can turn this off on the Plugins window, and stop all sending with :hookstop.`, buttons: [{ id: 'ok', label: 'Allow', kind: 'go' }, { id: 'cancel', label: 'Not now' }], enter: 'cancel' });
      if (r !== 'ok') return false;
      await grantSend(rec.id); return true;
    })();
    asks.set(rec.id, p); try { return await p; } finally { asks.delete(rec.id); }
  }
  async function ensureSensitive(rec, name) {
    const g = grants[rec.id]; if (!g) return false;
    if (g.ok && g.ok.includes(name)) return true;
    const key = rec.id + '|' + name; if (asks.has(key)) return asks.get(key);
    const p = (async () => {
      const h = host(); if (!h) return false;
      const r = await h.dialog({ title: 'Sensitive packet', text: `${rec.meta.name} wants to send ${name}. This can act on your account (chat, trades, purchases, moderation).\n\nAllow ${name} for this plugin?`, buttons: [{ id: 'ok', label: 'Allow ' + name, kind: 'danger' }, { id: 'cancel', label: 'Block' }], enter: 'cancel' });
      if (r !== 'ok') return false;
      (g.ok = g.ok || []).push(name); await saveGrants(); return true;
    })();
    asks.set(key, p); try { return await p; } finally { asks.delete(key); }
  }
  async function pluginSend(rec, job, target, fields, raw) {
    if (!CAP) throw new Error('sending is not available on this page');
    let h, name;
    if (typeof target === 'number') { h = target; const t = tblOf('out', h); name = t && t.n || null; }
    else { name = String(target); h = outHeader(name); if (h == null) throw new Error('Waiting for header map: ' + name + ' (no outgoing header has this name on client build ' + ((H && H.build) || '?') + ')'); name = tblOf('out', h).n; }
    if (!(Number.isInteger(h) && h >= 0 && h <= 32767)) throw new Error('header must be 0..32767');
    const allow = rec.meta.sends;
    if (allow && allow.length && !(name && allow.some(a => a.toLowerCase() === name.toLowerCase())) && !allow.includes(String(h))) throw new Error(`${name || h} is not in this plugin's @sends list`);
    if (!(await ensureGrant(rec))) throw new Error('send permission was not given');
    if (name && SENSITIVE.test(name) && !(await ensureSensitive(rec, name))) throw new Error(name + ' was blocked (sensitive packet)');
    const enc = raw ? { u8: raw instanceof Uint8Array ? raw : Uint8Array.from(raw), sig: null } : encodeFields(fields || []);
    await waitTurn(rec, job);
    if (!CAP.live()) { abortAll('connection closed', false); throw new StopError('no live connection'); }
    CAP.send(h, enc.u8, enc.sig, 'plugin:' + rec.id);
    rec.sent = (rec.sent || 0) + 1; rec.lastSent = Date.now();
    return true;
  }

  const jobs = new Set();
  function makeJob(rec, label, opts = {}) {
    const ctx = rec.ctx; const aborters = new Set();
    const job = {
      id: Math.random().toString(36).slice(2), label: String(label || 'Working').slice(0, 40), rec, aborted: false, reason: '', progress: null, paused: false,
      stopOnRoomChange: opts.stopOnRoomChange !== false,
      abort(reason) { if (job.aborted) return; job.aborted = true; job.reason = reason || 'aborted'; for (const f of [...aborters]) { try { f(job.reason); } catch {} } jobs.delete(job); ctx && ctx.jobs.delete(job); chip(); },
      onAbort(fn) { aborters.add(fn); return () => aborters.delete(fn); },
      check() { if (job.aborted) throw new StopError(job.reason); },
    };
    jobs.add(job); ctx.jobs.add(job); chip();
    return job;
  }
  function abortAll(reason, pause) {
    if (pause) stopped = true;
    const n = jobs.size;
    for (const j of [...jobs]) j.abort(reason);
    for (const rec of reg.values()) if (rec.ctx) for (const w of [...rec.ctx.waits]) w.cancel(reason);
    chip(); renderSoon();
    return n;
  }
  function resume() { stopped = false; chip(); renderSoon(); }

  // the Stop chip: visible while a plugin job runs or sending is stopped
  let chipEl = null;
  function chip() {
    const h = host(); if (!h) return;
    if (!chipEl) {
      chipEl = document.createElement('div'); chipEl.className = 'hkchip';
      const st = document.createElement('style'); st.textContent = `.hkchip{position:fixed;left:50%;top:6px;transform:translateX(-50%);z-index:2147483000;display:none;align-items:center;gap:6px;font:11px/16px Verdana,Ubuntu,Arial,sans-serif;color:#fff;background:rgba(20,40,55,.94);border:1px solid #000;border-radius:3px;padding:2px 4px 2px 8px;box-shadow:2px 2px 0 rgba(0,0,0,.35);max-width:min(560px,96vw);pointer-events:auto}
.hkchip.on{display:flex}.hkchip .t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.hkchip .d{width:7px;height:7px;border-radius:50%;background:#7ed957;flex:none}.hkchip.stop .d{background:#e74c3c}
.hkchip button{font:inherit;color:#000;background:#e8e8e8;border:1px solid #000;border-radius:2px;padding:0 6px;cursor:pointer}.hkchip button.x{background:#e74c3c;color:#fff}`;
      h.root.appendChild(st); h.root.appendChild(chipEl);
      for (const ev of ['mousedown', 'pointerdown', 'click', 'keydown']) chipEl.addEventListener(ev, e => e.stopPropagation());
      chipEl.addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; if (b.dataset.a === 'stop') abortAll('stopped by you', true); else if (b.dataset.a === 'resume') resume(); });
    }
    const list = [...jobs];
    const on = stopped || list.length > 0;
    chipEl.classList.toggle('on', on); chipEl.classList.toggle('stop', stopped);
    if (!on) return;
    const j = list[0];
    const txt = stopped ? 'Plugin sending stopped' : `${j.rec.meta.name}: ${j.label}${j.progress ? ' ' + j.progress : ''}${list.length > 1 ? ' +' + (list.length - 1) : ''}`;
    chipEl.innerHTML = `<span class="d"></span><span class="t"></span>${stopped ? '<button type="button" data-a="resume" title="Allow plugins to send again">Resume</button>' : '<button type="button" class="x" data-a="stop" title="Stop all plugin sending (:hookstop)">Stop</button>'}`;
    chipEl.querySelector('.t').textContent = txt;
  }
  if (ST) ST.on((type, data) => { if (type === 'room') for (const j of [...jobs]) if (j.stopOnRoomChange) j.abort('room changed'); });

  const CORE_CMDS = { ':stop': () => { abortAll('stopped by you (:stop)', true); notice(null, 'Plugin sending stopped. Resume on the Stop chip.'); }, ':a': () => coreAbort(), ':abort': () => coreAbort(),
    ':hookallow': () => hookAllow(), ':hookstop': () => hookStop() };
  async function hookAllow() {
    allowAll = true; idb.setFlag('sendAllowAll', true).catch(() => {});
    let n = 0;
    for (const r of reg.values()) if (!r.preview && (r.meta.permissions || []).includes('send') && !(grants[r.id] && grants[r.id].send)) { grants[r.id] = { send: true, at: Date.now(), ok: (grants[r.id] && grants[r.id].ok) || [] }; n++; }
    await saveGrants(); resume();
    notice(null, `Sending allowed for all plugins${n ? ' (' + n + ' new)' : ''}. :hookstop to stop.`);
  }
  function hookStop() {
    allowAll = false; idb.setFlag('sendAllowAll', false).catch(() => {});
    abortAll('stopped by you (:hookstop)', true);
    notice(null, 'Plugin sending stopped. :hookallow to allow again.');
  }
  function coreAbort() { const n = abortAll('aborted (:abort)', false); if (!n) notice(null, 'Nothing to abort'); }
  function chatText(fields) { return Array.isArray(fields) && typeof fields[0] === 'string' ? fields[0] : null; }
  // keys held at the moment of a click (read when a tile click arrives): Ctrl/Cmd, Shift, Alt
  const MODS = { ctrl: false, shift: false, alt: false };
  try {
    const upd = e => {
      MODS.ctrl = !!(e.ctrlKey || e.metaKey); MODS.shift = !!e.shiftKey; MODS.alt = !!e.altKey;
      if (e.type === 'pointerdown' || e.type === 'mousedown') { MODS.dctrl = MODS.ctrl; MODS.dshift = MODS.shift; MODS.dalt = MODS.alt; MODS.btn = e.button | 0; }
    };
    for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'keydown', 'keyup']) window.addEventListener(t, upd, true);
    window.addEventListener('blur', () => { MODS.ctrl = MODS.shift = MODS.alt = false; });
  } catch { /* no window (tests in node) */ }
  function vetoOut(h, fields) {
    const t = tblOf('out', h), name = (t && t.n) || null;   // unnamed headers can still be blocked by number
    if (FAKE.size && Array.isArray(fields) && !CHAT_OUT.has(name) && isFakeRef(fields)) return true;
    // one-shot captures (tile picks, next chat line)
    for (const rec of reg.values()) {
      if (rec.status !== 'running' || !rec.ctx) continue;
      for (const w of rec.ctx.captures) {
        if (w.name !== name) continue;
        let val; try { val = w.read(fields); } catch { continue; }
        if (val === undefined) continue;
        rec.ctx.captures.delete(w); setTimeout(() => w.done(val), 0); return true;
      }
    }
    if (name === 'MoveAvatar' && Array.isArray(fields) && Number.isInteger(fields[0])) {
      for (const rec of reg.values()) {
        if (rec.status !== 'running' || !rec.ctx || !rec.ctx.tileWatch.size) continue;
        const t = { x: fields[0], y: fields[1], ctrl: MODS.ctrl, shift: MODS.shift, alt: MODS.alt };
        for (const w of [...rec.ctx.tileWatch]) setTimeout(() => { try { w(t); } catch (e) { fail(rec, 'tile watcher', e); } }, 0);
        return true;
      }
    }
    if (name === 'MoveAvatar' && PICK.rec && PICK.rec.status === 'running') return true;
    if (name === 'Chat' || name === 'Shout' || name === 'Whisper') {
      const text = chatText(fields); if (text == null) return false;
      const CC = globalThis.__hkChatCmd;
      const parsed = CC && CC.parse ? CC.parse(text) : null;
      if (!parsed) return false;
      // Never swallow Habbo's own commands (:floor, :pickall, :chooser, :furni, …).
      if (CC.isHabbo(parsed.name)) return false;
      if (CORE_CMDS[parsed.name]) { setTimeout(CORE_CMDS[parsed.name], 0); return true; }
      const low = parsed.raw;
      for (const rec of reg.values()) {
        if (rec.status !== 'running' || !rec.ctx) continue;
        for (const c of rec.ctx.cmds) {
          const m = c.test(low); if (!m) continue;
          setTimeout(() => { try { const r = c.fn(m.args, low); if (r && r.catch) r.catch(e => fail(rec, 'command ' + c.label, e)); } catch (e) { fail(rec, 'command ' + c.label, e); } }, 0);
          return true;
        }
      }
    }
    if (INTERCEPTS.n && interceptHit('out', h, name, fields, null)) return true;
    for (const rec of reg.values()) {
      if (rec.status !== 'running' || !rec.ctx) continue;
      for (const b of rec.ctx.blocks) if (b.dir === 'out' && (b.names.has(name) || b.names.has(String(h)))) { if (b.onBlocked) setTimeout(() => { try { b.onBlocked(name); } catch {} }, 0); return true; }
    }
    if (TRAFFIC) { try { if (TRAFFIC.out(h, name)) return true; } catch {} }
    return false;
  }
  function vetoIn(h, payload) {
    const t = tblOf('in', h), name = t && t.n;
    if (TRAFFIC) { try { const r = TRAFFIC.in(h, name || null); if (r) return r; } catch {} }
    if (INTERCEPTS.n) { const r = interceptHit('in', h, name || null, null, payload); if (r) return r; }
    for (const rec of reg.values()) {
      if (rec.status !== 'running' || !rec.ctx) continue;
      for (const b of rec.ctx.blocks) if (b.dir === 'in' && ((name && b.names.has(name)) || b.names.has(String(h)))) return true;
    }
    return false;
  }
  if (CAP) { CAP.setVeto(vetoOut); CAP.setInVeto(vetoIn); }
  // Explorer > Composer > Traffic rules (user rules; read once so later scripts cannot swap them)
  var TRAFFIC = (() => { try { const t = globalThis.__habboHookUI && globalThis.__habboHookUI.traffic; return t && typeof t.out === 'function' && typeof t.in === 'function' ? t : null; } catch { return null; } })();

  const INTERCEPTS = { n: 0 };
  const CHAT_OUT = new Set(['Chat', 'Shout', 'Whisper']);
  const modsNow = () => Object.freeze({ ctrl: !!MODS.ctrl, shift: !!MODS.shift, alt: !!MODS.alt });
  function interceptInView(dir, name, h, payload) {
    let chat;
    return Object.freeze({
      dir, name, header: h, get bytes() { return payload ? payload.slice() : new Uint8Array(0); }, reader: () => reader(payload ? payload.slice() : new Uint8Array(0)),
      get chat() {
        if (chat !== undefined) return chat;
        if (!CHAT[name] || !ST || !payload) return (chat = null);
        try {
          const m = ST.parseChat(payload), c = ST.classifyChat(m), u = ST.user(m.index);
          chat = Object.freeze({ type: c.wired ? 'wired' : CHAT[name], bubble: CHAT[name], index: m.index, text: m.text, styleId: m.styleId,
            userName: ST.userName(m.index), userId: u ? u.id : null, userKind: u ? u.kind : null, bot: !!(u && u.kind === 'bot') || ST.BOT_STYLE(m.styleId), self: ST.isSelf(m.index) });
        } catch { chat = null; }
        return chat;
      },
    });
  }
  function interceptHit(dir, h, name, fields, payload) {
    let view = null;
    for (const rec of reg.values()) {
      if (rec.status !== 'running' || !rec.ctx || !rec.ctx.intercepts.size) continue;
      for (const ic of rec.ctx.intercepts) {
        if (ic.dir !== dir || !((name && ic.names.has(name.toLowerCase())) || ic.names.has(String(h)))) continue;
        if (!view) view = dir === 'out'
          ? Object.freeze({ dir, name, header: h, fields: Array.isArray(fields) ? fields.slice() : null, mods: modsNow() })
          : interceptInView(dir, name, h, payload);
        let r = false;
        try { const v = ic.fn(view); r = v === true || (dir === 'in' && v instanceof Uint8Array ? v : false); } catch (e) { fail(rec, 'intercept(' + (name || h) + ')', e); }
        if (r) return r;
      }
    }
    return false;
  }
  const FAKE = new Map();               // fake furni id -> plugin id
  let fakeNext = 2147400000;
  const fakeId = () => { for (let k = 0; k < 80000; k++) { const id = fakeNext++; if (fakeNext > 2147480000) fakeNext = 2147400000; if (!FAKE.has(id) && !(ST && ST.floorItem && ST.floorItem(id))) return id; } throw new Error('too many highlights'); };
  function isFakeRef(fields) {
    for (let k = 0; k < Math.min(2, fields.length); k++) {
      const v = fields[k];
      if (typeof v === 'number' && FAKE.has(v)) return true;
      if (typeof v === 'string' && FAKE.has(parseInt(v, 10))) return true;
    }
    return false;
  }
  const injectOk = () => { try { return !!(CAP && H && H.status && Array.isArray(H.status.anchors) && H.status.anchors.some(a => a.name === 'inject' && a.ok)); } catch { return false; } };
  const AREA = { owner: null };
  const PICK = { rec: null, end: null };
  function pickStop(rec, why, silent) {
    if (!rec || PICK.rec !== rec) return false;
    const e = PICK.end; PICK.rec = null; PICK.end = null;
    try { const a = globalThis.__hkArea; a && typeof a.__hkAreaUnpick === 'function' && a.__hkAreaUnpick(); } catch {}
    if (!silent && e) { try { e(why); } catch {} }
    return true;
  }
  const areaObj = () => { try { const a = globalThis.__hkArea; return a && typeof a.__hkAreaSet === 'function' ? a : null; } catch { return null; } };
  const areaOk = () => { try { return !!(H && H.status && Array.isArray(H.status.anchors) && H.status.anchors.some(a => a.name === 'area-highlight' && a.ok) && areaObj()); } catch { return false; } };
  const areaWhy = () => { try { if (!(H && H.status && Array.isArray(H.status.anchors) && H.status.anchors.some(a => a.name === 'area-highlight' && a.ok))) return 'the client could not be patched for the area highlight (Hook status: In-room area highlight)'; if (!areaObj()) return 'the room area tool is not ready yet (enter a room)'; return ''; } catch { return 'unknown'; } };
  // largest axis-aligned rectangle inside a tile set (greedy; sets are small)
  function bigRect(set) {
    let best = null; const has = (x, y) => set.has(x + ',' + y);
    for (const k of set) { const [x, y] = k.split(',').map(Number); if (has(x - 1, y) && has(x, y - 1)) continue;
      let w = 0; while (has(x + w, y)) w++;
      for (let mw = w; mw >= 1; mw--) { let h = 1; outer: while (true) { for (let i = 0; i < mw; i++) if (!has(x + i, y + h)) break outer; h++; } if (!best || mw * h > best.w * best.h) best = { x, y, w: mw, h }; } }
    return best;
  }
  const areaMulti = () => { try { const a = areaObj(); return a && typeof a.__hkAreaAdd === 'function' ? a : null; } catch { return null; } };
  const MAX_RECTS = 600;
  // exact decomposition of a tile set into non-overlapping rectangles (greedy, row-major)
  function decompose(set) {
    const left = new Set(set), out = [];
    const ks = [...set].map(k => { const [x, y] = k.split(',').map(Number); return [x, y]; }).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    for (const [x, y] of ks) {
      if (!left.has(x + ',' + y)) continue;
      let w = 1; while (left.has((x + w) + ',' + y)) w++;
      let h = 1;
      grow: while (true) { for (let i = 0; i < w; i++) if (!left.has((x + i) + ',' + (y + h))) break grow; h++; }
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) left.delete((x + i) + ',' + (y + j));
      out.push([x, y, w, h]);
    }
    return out;
  }
  function areaDrop(rec, key, why) {
    const ctx = rec.ctx; if (!ctx || !ctx.areas || !ctx.areas.has(key)) return;
    const ent = ctx.areas.get(key);
    ctx.areas.delete(key);
    if (ent && ent.multi) { try { const a = areaMulti(); a && a.__hkAreaRemove(rec.id + '\u0001' + key); } catch {} return; }
    if (AREA.owner === rec.id + '\u0001' + key) { AREA.owner = null; if (why !== 'room') { try { const a = areaObj(); a && a.__hkAreaOff(); } catch {} } }
  }
  function renderAvailable(needWall) {
    if (!injectOk()) return 'the client could not be patched for injecting (Hook status: Inject to client)';
    if (inHeader('ObjectAdd') == null || inHeader('ObjectRemove') == null) return 'Waiting for header map: ObjectAdd / ObjectRemove';
    if (needWall && (inHeader('ItemAdd') == null || inHeader('ItemRemove') == null)) return 'Waiting for header map: ItemAdd / ItemRemove';
    return '';
  }
  const injQ = []; let injT = 0;
  function renderSend(rec, name, fields) {
    injQ.push({ rec, name, fields, tries: 0 });
    if (!injT) injT = setTimeout(pumpInj, 0);
  }
  function pumpInj() {
    injT = 0; let n = 0;
    while (injQ.length && n < 24) {
      const x = injQ.shift();
      try { CAP.inject(inHeader(x.name), encodeFields(x.fields).u8, 'render:' + x.rec.id); n++; }
      catch (e) {
        x.tries++;
        if (x.tries < 5) { injQ.unshift(x); if (!injT) injT = setTimeout(pumpInj, 16); }
        break;
      }
    }
    if (injQ.length && !injT) injT = setTimeout(pumpInj, 16);
  }
  function hlRemove(rec, f) { FAKE.delete(f.id); try { if (f.kind === 'wall') renderSend(rec, 'ItemRemove', [String(f.id), 0, false]); else renderSend(rec, 'ObjectRemove', [String(f.id), false, 0, 0, false]); } catch {} }
  function hlClear(rec, key, inject = true) {
    const ctx = rec.ctx; if (!ctx || !ctx.hl) return;
    if (ctx.areas) for (const k of key == null ? [...ctx.areas.keys()] : [String(key)]) areaDrop(rec, k, inject ? 'clear' : 'room');
    for (const k of key == null ? [...ctx.hl.keys()] : [String(key)]) {
      const m = ctx.hl.get(k); if (!m) continue;
      for (const f of m.values()) { if (inject) hlRemove(rec, f); else FAKE.delete(f.id); }
      ctx.hl.delete(k);
    }
  }
  if (ST) ST.on(type => { if (type !== 'room') return; if (PICK.rec) pickStop(PICK.rec, 'room'); for (const rec of reg.values()) if (rec.ctx && rec.ctx.hl) hlClear(rec, null, false); });   // the client dropped them already

  // attention alert: Habbo popup, tab title flash and an OS notification while the tab is in the background
  const ALERT = { t: new Map(), flashT: 0, title: null };
  function flashTitle(text) {
    try {
      if (!document.hidden && document.hasFocus()) return;
      if (ALERT.title == null) ALERT.title = document.title;
      clearInterval(ALERT.flashT); let on = false, n = 0;
      const stop = () => { clearInterval(ALERT.flashT); ALERT.flashT = 0; if (ALERT.title != null) document.title = ALERT.title; ALERT.title = null; removeEventListener('focus', stop); };
      ALERT.flashT = setInterval(() => { on = !on; document.title = on ? '\u2022 ' + text : ALERT.title; if (++n > 60) stop(); }, 1000);
      addEventListener('focus', stop);
    } catch {}
  }
  function alertUser(rec, text, opts) {
    opts = opts || {}; text = String(text == null ? '' : text).slice(0, 150); if (!text) return false;
    const now = Date.now(), last = ALERT.t.get(rec.id) || 0; if (now - last < 2000) return false; ALERT.t.set(rec.id, now);
    const title = String(opts.title || rec.meta.name).slice(0, 60);
    if (opts.habbo !== false) { try { if (!(globalThis.__hkNotify && globalThis.__hkNotify(title, text, null, {}))) toast(title + ': ' + text); } catch {} }
    if (opts.flash !== false) flashTitle(text);
    if (opts.os !== false) {
      try {
        const N = globalThis.Notification;
        if (N && (document.hidden || !document.hasFocus())) {
          if (N.permission === 'granted') new N(title, { body: text, tag: 'hk-' + rec.id });
          else if (N.permission === 'default') N.requestPermission().catch(() => {});
        }
      } catch {}
    }
    return true;
  }
  // local-only notice in the game chat (a whisper bubble only you see); falls back to a toast
  let noticeT = [];
  function notice(rec, text) {
    text = String(text == null ? '' : text).slice(0, 400);
    const now = Date.now(); noticeT = noticeT.filter(t => now - t < 1000);
    const h = inHeader('Whisper');
    if (CAP && h != null && noticeT.length < 6) {
      try {
        noticeT.push(now);
        const { u8 } = encodeFields([-1, text, 0, 30, 0, -1]);
        CAP.inject(h, u8, rec ? 'plugin:' + rec.id : 'you (injected)'); return true;
      } catch {}
    }
    toast((rec ? rec.meta.name + ': ' : '') + text); return false;
  }

  function noteNeeds(rec, dir, filter) {
    const ctx = rec && rec.ctx; if (!ctx || !ctx.needs || filter == null || typeof filter === 'function') return;
    const set = ctx.needs[dir === 'both' ? 'both' : dir === 'out' ? 'out' : 'in'];
    let added = false;
    for (const f of [].concat(filter)) if (typeof f === 'string' && f && !/^\d+$/.test(f) && !set.has(f)) { set.add(f); added = true; }
    if (added) refreshNeeds(rec);
  }
  function missingNeeds(rec) {
    const n = rec && rec.ctx && rec.ctx.needs; if (!n) return [];
    const out = [];
    for (const x of n.in) if (inHeader(x) == null) out.push(x);
    for (const x of n.out) if (outHeader(x) == null && !out.includes(x)) out.push(x);
    for (const x of n.both) if (inHeader(x) == null && outHeader(x) == null && !out.includes(x)) out.push(x);
    return out;
  }
  function refreshNeeds(rec) {
    const ctx = rec && rec.ctx; if (!ctx || !ctx.chips || !ctx.chips.size) return;
    const miss = missingNeeds(rec);
    const txt = miss.length ? 'Packet names unavailable: ' + miss.slice(0, 6).join(', ') + (miss.length > 6 ? ` +${miss.length - 6}` : '') : '';
    const tip = miss.length ? `These packet names aren't recognized for this client version: ${miss.join(', ')}.\nAdd or import matching names to use them. Other plugin features will keep working.` : '';
    for (const c of ctx.chips) { c.hidden = !miss.length; c.textContent = txt; c.title = tip; }
  }
  function refreshAllNeeds() { for (const r of reg.values()) if (r.ctx) refreshNeeds(r); }
  let needStyled = false;
  function needStyle() {
    if (needStyled) return; const h = host(); if (!h) return; needStyled = true;
    const st = document.createElement('style');
    st.textContent = '.hkneed{flex:none;margin:4px 6px 0;padding:2px 8px;border:1px solid #b8860b;border-radius:10px;background:#fff4cc;color:#5c4400;font:11px/16px Verdana,Ubuntu,Arial,sans-serif;align-self:flex-start;max-width:calc(100% - 12px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hkneed[hidden]{display:none}';
    h.root.appendChild(st);
  }
  try { if (H) (H._statusSubs = H._statusSubs || []).push(() => setTimeout(refreshAllNeeds, 0)); } catch {}

  // ---------- client UI layer (plugin API 7) ----------
  // Finds the game's own UI parts (component registry + window tree) and lets plugins hide, restyle or
  // replace them. Every change is owned by one plugin and undone on restore, stop, unload or error.
  const CUI = (() => {
    const hk = () => globalThis.__habboHook || null;
    const safe = (f, d = null) => { try { const v = f(); return v === undefined ? d : v; } catch { return d; } };
    const wm = () => safe(() => hk().wm);
    const isWin = o => !!o && typeof o === 'object' && typeof o.findChildByName === 'function' && typeof o.getGlobalRectangle === 'function';
    const ICONS = ['navigator', 'catalogue', 'inventory', 'memenu', 'games', 'help', 'achievements', 'progression', 'stories', 'reception', 'home', 'guide', 'builder', 'camera', 'wired_menu', 'roominfo', 'zoom'];
    const CHAT = { talk: 0, whisper: 1, shout: 2 };
    // id -> how to find it. comp = component class name(s); path = known readable route; scan = look through the component's fields.
    const DESC = [
      { id: 'toolbar', label: 'Toolbar', comp: ['HabboToolbar'], path: c => [safe(() => c._view.window), safe(() => c._view._window)], forward: ['click'] },
      { id: 'friendbar', label: 'Friend bar', comp: ['HabboFriendBarView'], scan: true },
      { id: 'chatinput', label: 'Chat input', tag: 'room_widget_chatinput', forward: ['send'] },
      { id: 'infostand', label: 'Info stand', tag: 'room_widget_infostand' },
      { id: 'roomtools', label: 'Room tools', name: 'room_tools' },
      { id: 'purse', label: 'Purse', name: 'purse' },
      { id: 'navigator', label: 'Navigator', comp: ['HabboNewNavigator', 'HabboNavigator'], scan: true, onDemand: true },
      { id: 'catalog', label: 'Catalogue', comp: ['HabboCatalog'], scan: true, onDemand: true },
      { id: 'inventory', label: 'Inventory', comp: ['HabboInventory'], scan: true, onDemand: true },
      { id: 'friendlist', label: 'Friend list', comp: ['HabboFriendList'], scan: true, onDemand: true },
      { id: 'messenger', label: 'Messenger', comp: ['HabboMessenger'], scan: true, onDemand: true },
    ];
    const byId = new Map(DESC.map(d => [d.id, d]));
    const finds = new Map(); let findSeq = 0;           // 'find:N' -> { win, label }
    const entries = new Map();                            // id -> active change { id, rec, hidden, style, repl, wins: Map(win -> st) }
    const listeners = new Set();                          // { rec, id, type, fn }
    const watch = new Map();                              // id -> { wins: Set, rects: Map }
    const winId = new WeakMap();                          // window -> id
    let quiet = 0, timer = 0, raf = 0, queued = false;

    // ----- discovery -----
    let compCache = null, compAt = 0;
    function components(force) {
      const now = Date.now();
      if (!force && compCache && now - compAt < 1500) return compCache;
      const out = new Set(), seen = new Set(), w = wm();
      const visit = (ctx, depth) => {
        if (!ctx || depth > 4 || seen.has(ctx)) return; seen.add(ctx);
        const list = safe(() => ctx._components);
        if (!Array.isArray(list)) return;
        for (const c of list) { if (c && typeof c === 'object' && !out.has(c)) { out.add(c); visit(c, depth + 1); } }
      };
      if (w) for (const c of [safe(() => w.context), safe(() => w._context)]) { visit(c, 0); visit(safe(() => c.root), 0); }
      compCache = out; compAt = now; return out;
    }
    function component(names) {
      for (const pass of [false, true]) {
        for (const c of components(pass)) { const n = safe(() => c.constructor.name, ''); if (names.includes(n) && !safe(() => c.disposed, false)) return c; }
      }
      return null;
    }
    function desktops() {
      const out = [], w = wm(); if (!w) return out;
      for (let i = 0; i < 8; i++) { const d = safe(() => w.getDesktop(i)); if (d && !out.includes(d)) out.push(d); }
      return out;
    }
    const rectOf = w => { const r = { x: 0, y: 0, width: 0, height: 0 }; try { w.getGlobalRectangle(r); } catch {} return r; };
    function scanWins(comp, ds) {
      const comps = components(), found = new Set(), look = new Set();
      const skip = /^(_?context|_?windowManager|_?assets|_?events|_?localization|_?config|_?connection)$/i;
      const add = o => { if (isWin(o) && !ds.includes(o)) found.add(o); };
      for (const k of Object.keys(comp)) {
        if (skip.test(k)) continue;
        const v = safe(() => comp[k]); if (!v || typeof v !== 'object' || comps.has(v)) continue;
        if (isWin(v)) { add(v); continue; }
        if (Array.isArray(v)) { v.slice(0, 20).forEach(add); continue; }
        look.add(v);
      }
      for (const o of look) for (const k of Object.keys(o).slice(0, 80)) {
        if (skip.test(k)) continue;
        const v = safe(() => o[k]); if (v && typeof v === 'object' && !comps.has(v)) add(v);
      }
      // top-level only, and never something the size of the whole screen (that would hide the room)
      const d0 = ds[0] ? rectOf(ds[0]) : null, big = d0 ? d0.width * d0.height * 0.9 : Infinity;
      return [...found].filter(w => { const p = safe(() => w.parent); if (p && !ds.includes(p)) return false; const r = rectOf(w); return r.width * r.height < big; });
    }
    function resolve(id) {
      if (finds.has(id)) { const f = finds.get(id); return f.win && !safe(() => f.win.disposed, false) ? [f.win] : []; }
      const d = byId.get(id); if (!d || !wm()) return [];
      const ds = desktops(); let wins = [];
      if (d.comp) {
        const c = component(d.comp);
        if (c) {
          if (d.path) wins = d.path(c).filter(isWin);
          if (!wins.length && d.scan) wins = scanWins(c, ds);
        }
      }
      if (!wins.length && (d.tag || d.name)) {
        for (const desk of ds) {
          const w = d.tag ? safe(() => desk.findChildByTag(d.tag)) : safe(() => desk.findChildByName(d.name));
          if (isWin(w)) { wins.push(w); break; }
        }
      }
      return [...new Set(wins)].filter(w => !safe(() => w.disposed, false));
    }

    // ----- low-level window changes -----
    function protoDesc(o, k) { let p = Object.getPrototypeOf(o); while (p) { const x = Object.getOwnPropertyDescriptor(p, k); if (x) return x; p = Object.getPrototypeOf(p); } return null; }
    const canHide = w => { const x = protoDesc(w, 'visible'); return !!(x && x.get && x.set); };
    function lock(w, st) {
      if (st.locked) return true;
      const x = protoDesc(w, 'visible'); if (!x || !x.get || !x.set) return false;
      st.wanted = !!x.get.call(w); st.vdesc = x;
      quiet++; try { x.set.call(w, false); } finally { quiet--; }
      Object.defineProperty(w, 'visible', { configurable: true, enumerable: false, get() { return false; }, set(v) { st.wanted = !!v; if (v) emitWin('shown', w, { suppressed: true }); } });
      st.locked = true; return true;
    }
    function unlock(w, st) {
      if (!st.locked) return;
      st.locked = false;
      try { delete w.visible; } catch {}
      quiet++; try { st.vdesc.set.call(w, st.wanted); } catch {} finally { quiet--; }
    }
    const pixiOf = w => { const px = safe(() => hk().pixi); const g = safe(() => w._graphics); return px && g ? safe(() => px.display(g)) : null; };
    const tintNum = t => { if (t == null) return null; if (typeof t === 'number') return t & 0xffffff; const m = /^#?([0-9a-f]{6})$/i.exec(String(t)); if (!m) throw new Error('style: tint must be a number or "#rrggbb"'); return parseInt(m[1], 16); };
    function applyStyle(w, st, s) {
      if (s.alpha != null) {
        if (protoDesc(w, 'blend')) { if (!('blend0' in st)) st.blend0 = safe(() => w.blend, 1); if (safe(() => w.blend) !== s.alpha) try { w.blend = s.alpha; } catch {} }
      }
      const c = (s.tint != null || s.filter !== undefined || (s.alpha != null && !protoDesc(w, 'blend'))) ? pixiOf(w) : null;
      if (c && st.pixi !== c) { if (st.pixi) unstylePixi(st); st.pixi = c; st.p0 = { tint: safe(() => c.tint), filters: safe(() => c.filters), alpha: safe(() => c.alpha) }; }
      if (c) {
        if (s.tint != null && c.tint !== s.tint) try { c.tint = s.tint; } catch {}
        if (s.filter !== undefined && st.fset !== s.filter) { try { c.filters = s.filter == null ? null : (Array.isArray(s.filter) ? s.filter : [s.filter]); st.fset = s.filter; } catch {} }
        if (s.alpha != null && !protoDesc(w, 'blend') && c.alpha !== s.alpha) try { c.alpha = s.alpha; } catch {}
      }
    }
    function unstylePixi(st) { const c = st.pixi, o = st.p0 || {}; if (c) { try { c.tint = o.tint == null ? 0xffffff : o.tint; } catch {} try { c.filters = o.filters || null; } catch {} try { if (o.alpha != null) c.alpha = o.alpha; } catch {} } st.pixi = null; st.p0 = null; st.fset = undefined; }
    function unstyle(w, st) { if ('blend0' in st) { try { w.blend = st.blend0; } catch {} delete st.blend0; } unstylePixi(st); }

    // ----- canvas mapping for overlays -----
    function mapping() {
      let cv = null, area = 0;
      for (const c of document.querySelectorAll('canvas')) { const r = c.getBoundingClientRect(), a = r.width * r.height; if (a > area) { area = a; cv = c; } }
      if (!cv) return null;
      const cr = cv.getBoundingClientRect(), d = desktops()[0], dr = d ? rectOf(d) : null;
      const sw = dr && dr.width ? dr.width : cr.width, sh = dr && dr.height ? dr.height : cr.height;
      return { left: cr.left, top: cr.top, sx: cr.width / sw, sy: cr.height / sh };
    }
    function pageRect(wins) {
      const m = mapping(); if (!m || !wins.length) return null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const w of wins) { const r = rectOf(w); if (!r.width || !r.height) continue; x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height); }
      if (x0 === Infinity) return null;
      return Object.freeze({ x: Math.round(m.left + x0 * m.sx), y: Math.round(m.top + y0 * m.sy), width: Math.round((x1 - x0) * m.sx), height: Math.round((y1 - y0) * m.sy), stage: Object.freeze({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }) });
    }

    // ----- capabilities -----
    const supported = () => !!wm();
    function forwards(id) {
      const d = byId.get(id), out = []; if (!d || !d.forward) return out;
      const h = hk();
      if (d.forward.includes('send') && safe(() => typeof h.chatWidget.sendChat === 'function')) out.push('send');
      if (d.forward.includes('click') && safe(() => typeof h.toolbarClick === 'function')) out.push('click');
      return out;
    }
    function caps(id) {
      const d = byId.get(id), f = finds.get(id);
      if (!d && !f) throw new Error(`client UI: unknown id "${id}" (see api.ui.client.list())`);
      const sup = supported(), wins = sup ? resolve(id) : [], px = !!safe(() => hk().pixi);
      const hide = sup && (wins.length ? wins.every(canHide) : true);
      const e = entries.get(id);
      return Object.freeze({
        id, label: d ? d.label : f.label, supported: sup, present: wins.length > 0, onDemand: !!(d && d.onDemand), experimental: !!f || !!(d && d.name),
        hide, show: hide, style: Object.freeze({ alpha: sup, tint: sup && px, filter: sup && px }), replace: hide, forward: Object.freeze(sup ? forwards(id) : []),
        owner: e ? e.rec.id : null,
      });
    }

    // ----- sync loop: re-apply on recreate, emit created / moved / disposed -----
    function emit(id, type, extra) {
      for (const l of [...listeners]) if (l.id === id && l.type === type) { try { l.fn(Object.freeze({ id, type, ...extra })); } catch (e) { fail(l.rec, 'client UI ' + type, e); } }
    }
    function emitWin(type, w, extra) { if (quiet) return; const id = winId.get(w); if (id) emit(id, type, { rect: pageRect([w]), ...(extra || {}) }); }
    const hasListen = id => { for (const l of listeners) if (l.id === id) return true; return false; };
    function syncId(id) {
      const e = entries.get(id), listen = hasListen(id);
      if (!e && !listen) { watch.delete(id); return; }
      let wv = watch.get(id); if (!wv) { wv = { wins: new Set(), rect: null, init: false }; watch.set(id, wv); }
      const now = supported() ? resolve(id) : [];
      const fresh = now.filter(w => !wv.wins.has(w)), gone = [...wv.wins].filter(w => !now.includes(w));
      for (const w of fresh) winId.set(w, id);
      wv.wins = new Set(now);
      if (e) {
        try {
          for (const w of gone) e.wins.delete(w);
          for (const w of now) {
            let st = e.wins.get(w); if (!st) { st = {}; e.wins.set(w, st); }
            if (e.hidden || e.repl) { if (!lock(w, st)) throw new Error('this part cannot be hidden on this client version'); }
            if (e.style) applyStyle(w, st, e.style);
          }
        } catch (err) { fail(e.rec, 'client UI ' + id, err); undo(id); }
      }
      if (listen) {
        if (wv.init) { if (fresh.length) emit(id, 'created', { rect: pageRect(fresh) }); if (gone.length) emit(id, 'disposed', {}); }
        const r = pageRect(now), key = r ? `${r.x},${r.y},${r.width},${r.height}` : '';
        if (wv.init && key && key !== wv.rect) emit(id, 'moved', { rect: r });
        wv.rect = key; wv.init = true;
      }
    }
    function syncAll() { queued = false; for (const id of new Set([...entries.keys(), ...[...listeners].map(l => l.id)])) syncId(id); place(); ensureTimer(); }
    function soon() { if (!queued) { queued = true; queueMicrotask(syncAll); } }
    function ensureTimer() {
      const need = entries.size > 0 || listeners.size > 0;
      if (need && !timer) timer = setInterval(syncAll, 400);
      else if (!need && timer) { clearInterval(timer); timer = 0; }
      const needRaf = [...entries.values()].some(e => e.repl);
      if (needRaf && !raf) { const loop = () => { place(); raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); }
      else if (!needRaf && raf) { cancelAnimationFrame(raf); raf = 0; }
    }
    function place() {
      for (const e of entries.values()) {
        const r = e.repl; if (!r || !r.box) continue;
        const pr = pageRect(e.wins.size ? [...e.wins.keys()] : []);
        if (!pr) { r.box.style.display = 'none'; continue; }
        const s = r.box.style; s.display = 'block'; s.left = pr.x + 'px'; s.top = pr.y + 'px'; s.width = pr.width + 'px'; s.height = pr.height + 'px';
        r.rect = pr;
      }
    }
    // events from the patched client (window added / built / shown / hidden)
    function onWin(type, w, parent) {
      if (type === 'added' || type === 'built') { if ((entries.size || listeners.size) && (type === 'built' || !safe(() => parent.parent))) soon(); return; }
      if (type === 'shown' || type === 'hidden') emitWin(type, w);
    }
    function install() {
      const h = hk(); if (!h || (h.uiWin && h.uiWin.__cui)) return;
      const prev = typeof h.uiWin === 'function' ? h.uiWin : null;
      const fn = function (type, w, x) { if (prev) { try { prev(type, w, x); } catch {} } try { onWin(type, w, x); } catch {} };
      Object.defineProperty(fn, '__cui', { value: true });
      try { h.uiWin = fn; } catch {}
    }
    install();
    addEventListener('resize', () => { if (entries.size || listeners.size) soon(); });

    // ----- undo -----
    function undo(id) {
      const e = entries.get(id); if (!e) return false;
      entries.delete(id);
      for (const [w, st] of e.wins) { try { unstyle(w, st); } catch {} try { unlock(w, st); } catch {} }
      if (e.repl) { const r = e.repl; try { r.unmount && r.unmount(); } catch (err) { fail(e.rec, 'client UI unmount', err); } try { r.overlay && r.overlay.destroy(); } catch {} }
      ensureTimer(); return true;
    }
    function undoPart(id, part) {
      const e = entries.get(id); if (!e) return;
      if (part === 'hide') { e.hidden = false; if (!e.repl) for (const [w, st] of e.wins) unlock(w, st); }
      if (part === 'style') { e.style = null; for (const [w, st] of e.wins) unstyle(w, st); }
      if (!e.hidden && !e.style && !e.repl) undo(id);
    }
    function restoreOwner(rec) { let n = 0; for (const [id, e] of [...entries]) if (e.rec === rec) { undo(id); n++; } return n; }
    function restoreEverything() { let n = 0; for (const id of [...entries.keys()]) { undo(id); n++; } return n; }
    function dropListeners(rec) { for (const l of [...listeners]) if (l.rec === rec) listeners.delete(l); ensureTimer(); }

    // ----- per-plugin API -----
    function make(rec, G, ctx) {
      install();
      const keyOf = x => {
        const id = x && typeof x === 'object' && x.__cuiId ? x.__cuiId : String(x || '');
        if (!byId.has(id) && !finds.has(id)) throw new Error(`client UI: unknown id "${id}" (see api.ui.client.list())`);
        return id;
      };
      const no = (id, reason) => Object.freeze({ ok: false, id, supported: supported(), reason });
      const yes = id => Object.freeze({ ok: true, id, supported: true });
      function take(id) {
        const e = entries.get(id);
        if (e && e.rec !== rec) throw new Error(`client UI "${id}" is already changed by plugin "${e.rec.meta.name}". Restore it there first.`);
        if (e) return e;
        const n = { id, rec, hidden: false, style: null, repl: null, wins: new Map() };
        entries.set(id, n); return n;
      }
      const live = () => { if (rec.status !== 'running' || rec.ctx !== ctx) throw new Error('client UI: plugin is not running'); };
      const api = {
        get available() { return supported(); },
        list() { return DESC.map(d => caps(d.id)); },
        capabilities: x => caps(keyOf(x)),
        hide(x) {
          live(); const id = keyOf(x);
          if (!supported()) return no(id, 'unsupported client');
          const wins = resolve(id); if (wins.length && !wins.every(canHide)) return no(id, 'cannot be hidden on this client version');
          const e = take(id); e.hidden = true; syncId(id); ensureTimer();
          return entries.has(id) ? yes(id) : no(id, 'could not hide');
        },
        show(x) { live(); const id = keyOf(x); const e = entries.get(id); if (e && e.rec !== rec) take(id); if (e) undoPart(id, 'hide'); return yes(id); },
        style(x, s = {}) {
          live(); const id = keyOf(x);
          if (!supported()) return no(id, 'unsupported client');
          if (s == null || typeof s !== 'object') throw new Error('style: pass { alpha, tint, filter }');
          const st = {};
          if (s.alpha != null) { const a = Number(s.alpha); if (!(a >= 0 && a <= 1)) throw new Error('style: alpha must be 0 to 1'); st.alpha = a; }
          if (s.tint != null) st.tint = tintNum(s.tint);
          if ('filter' in s) st.filter = s.filter == null ? null : s.filter;
          if ((st.tint != null || 'filter' in st) && !safe(() => hk().pixi)) return no(id, 'tint and filter need the Pixi hook, which is unavailable on this client version');
          const e = take(id);
          if (e.style) for (const [w, ws] of e.wins) unstyle(w, ws);
          e.style = Object.keys(st).length ? st : null;
          if (!e.style && !e.hidden && !e.repl) { undo(id); return yes(id); }
          syncId(id); ensureTimer(); return entries.has(id) ? yes(id) : no(id, 'could not style');
        },
        replace(x, r = {}) {
          live(); const id = keyOf(x);
          if (!r || typeof r.mount !== 'function') throw new Error('replace: pass { mount(el, ctx), unmount() }');
          if (!supported()) return no(id, 'unsupported client');
          const h = host(); if (!h || typeof h.makeOverlay !== 'function') return no(id, 'overlay support is not available on this page');
          const wins = resolve(id); if (wins.length && !wins.every(canHide)) return no(id, 'cannot be hidden on this client version');
          const e = take(id);
          if (e.repl) throw new Error(`replace: "${id}" is already replaced; restore it first`);
          const overlay = h.makeOverlay(rec.id + '-' + id);
          const box = document.createElement('div');
          box.style.cssText = 'position:fixed;display:none;pointer-events:auto;overflow:hidden;box-sizing:border-box;';
          box.dataset.clientUi = id;
          overlay.element.appendChild(box);
          const can = forwards(id);
          const rp = e.repl = { overlay, box, unmount: typeof r.unmount === 'function' ? r.unmount : null, rect: null };
          syncId(id); ensureTimer(); place();
          const c = Object.freeze({
            id, get rect() { return rp.rect || pageRect([...e.wins.keys()]); }, forwards: Object.freeze(can.slice()),
            forward: (action, ...a) => forward(rec, id, action, a),
          });
          try { r.mount(box, c); }
          catch (err) { fail(rec, 'client UI mount ' + id, err); undo(id); return no(id, 'mount failed: ' + String(err && err.message || err)); }
          return yes(id);
        },
        restore(x) { const id = keyOf(x); const e = entries.get(id); if (e && e.rec !== rec) throw new Error(`client UI "${id}" is owned by plugin "${e.rec.meta.name}"`); return undo(id); },
        restoreAll: () => restoreOwner(rec),
        on(x, type, fn) {
          live(); const id = keyOf(x);
          if (!['created', 'shown', 'hidden', 'disposed', 'moved'].includes(type)) throw new Error('client UI on: event must be created, shown, hidden, disposed or moved');
          if (typeof fn !== 'function') throw new Error('client UI on: handler must be a function');
          const l = { rec, id, type, fn: G('client UI ' + type, fn) }; listeners.add(l); syncId(id); ensureTimer();
          return () => { listeners.delete(l); ensureTimer(); };
        },
        find(q = {}) {
          if (!supported()) return null;
          const name = q && q.name != null ? String(q.name) : null, tag = q && q.tag != null ? String(q.tag) : null;
          if (!name && !tag) throw new Error('find: pass { name } or { tag }');
          for (const d of desktops()) {
            const w = name ? safe(() => d.findChildByName(name)) : safe(() => d.findChildByTag(tag));
            if (!isWin(w)) continue;
            for (const [k, f] of finds) if (f.win === w) return handle(k);
            const k = 'find:' + (++findSeq); finds.set(k, { win: w, label: name || tag });
            if (finds.size > 200) { for (const [kk] of finds) { if (!entries.has(kk)) { finds.delete(kk); break; } } }
            return handle(k);
          }
          return null;
        },
        pixi() { const p = safe(() => hk().pixi); return p ? Object.freeze({ app: p.app, stage: p.stage }) : null; },
      };
      function handle(k) {
        const f = finds.get(k), w = f.win;
        return Object.freeze({ __cuiId: k, id: k, experimental: true, get name() { return safe(() => w.name, ''); }, get tags() { return safe(() => (w.tags || []).slice(0, 20), []); }, get visible() { return safe(() => w.visible, null); }, get rect() { return pageRect([w]); }, get window() { return w; } });
      }
      return Object.freeze(api);
    }
    function forward(rec, id, action, a) {
      if (rec.status !== 'running') throw new Error('plugin is not running');
      const ua = globalThis.navigator && navigator.userActivation;
      if (ua && !ua.isActive) throw new Error('forward: call it from a click or key press');
      const h = hk();
      if (action === 'send' && id === 'chatinput') {
        const w = safe(() => h.chatWidget); if (!w || typeof w.sendChat !== 'function') throw new Error('forward: chat is not available (enter a room first)');
        const text = String(a[0] == null ? '' : a[0]).replace(/[\r\n]+/g, ' ').slice(0, 500), o = a[1] || {};
        if (!text.trim()) return false;
        const mode = CHAT[o.mode || 'talk']; if (mode == null) throw new Error('forward send: mode must be talk, shout or whisper');
        w.sendChat(text, mode, mode === 1 ? String(o.to || '') : '', 0); return true;
      }
      if (action === 'click' && id === 'toolbar') {
        const icon = String(a[0] || '').toLowerCase(); if (!ICONS.includes(icon)) throw new Error('forward click: icon must be one of ' + ICONS.join(', '));
        const tb = component(['HabboToolbar']); if (!tb || typeof h.toolbarClick !== 'function') throw new Error('forward: toolbar is not available');
        return !!h.toolbarClick(tb, 'HTIE_ICON_' + icon.toUpperCase());
      }
      throw new Error(`forward: "${action}" is not available for "${id}"`);
    }
    return { make, restoreOwner, restoreEverything, dropListeners, get count() { return entries.size; } };
  })();

  // ---------- the API ----------
  function makeApi(rec) {
    const ctx = rec.ctx = { needs: { in: new Set(), out: new Set(), both: new Set() }, chips: new Set(), subs: new Set(), stateSubs: new Set(), windows: new Set(), overlays: new Set(), shortcuts: new Set(), styles: new Set(), timers: new Set(), intervals: new Set(), unload: [], open: null, jobs: new Set(), waits: new Set(), captures: new Set(), cmds: new Set(), blocks: new Set(), intercepts: new Set(), hl: new Map(), areas: new Map(), injectT: [], tileWatch: new Set() };
    if (rec.meta && rec.meta.sends && rec.meta.sends.length) noteNeeds(rec, 'out', rec.meta.sends);
    const G = (where, fn) => guard(rec, where, fn);
    const kvKey = k => rec.id + '\u0001' + String(k);
    const fmt = t => { const h = host(); if (h) return h.fmtTime(t); const d = new Date(t), hh = d.getHours(); return `${hh % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${hh < 12 ? 'am' : 'pm'}`; };
    const ui = Object.freeze({
      client: CUI.make(rec, G, ctx),
      window(title, opts = {}) {
        const h = host(); if (!h) throw new Error('UI is not available on this page');
        const w = h.makeWindow({ title, key: 'plugin:' + rec.id + ':' + (opts.id || title), width: opts.width, height: opts.height, minWidth: opts.minWidth, minHeight: opts.minHeight, cls: 'plug-' + rec.id.replace(/[^a-z0-9_-]/g, '_'), parent: opts.parent, onDock: opts.onDock });
        if (rec.preview && rec._restoreGeom) {
          const rg = rec._restoreGeom; rec._restoreGeom = null;
          if (rg.width >= 200) w.el.style.width = rg.width + 'px';
          if (rg.height >= 120) w.el.style.height = rg.height + 'px';
          if (Number.isFinite(rg.left)) w.el.style.left = rg.left + 'px';
          if (Number.isFinite(rg.top)) w.el.style.top = rg.top + 'px';
        }
        ctx.windows.add(w);
        // Session plugins (default): closing the last open window stops the plugin so intercepts/jobs cannot keep firing.
        w.onClose(() => {
          if (isBackground(rec)) return;
          setTimeout(() => {
            if (rec.status !== 'running' || rec.ctx !== ctx) return;
            let any = false;
            for (const x of ctx.windows) { try { if (x.isOpen) { any = true; break; } } catch {} }
            if (!any) stop(rec, 'window closed');
          }, 0);
        });
        try { const c = document.createElement('div'); c.className = 'hkneed'; c.hidden = true; w.body.parentNode.insertBefore(c, w.body); ctx.chips.add(c); needStyle(); refreshNeeds(rec); } catch {}
        const handle = Object.freeze({
          body: w.body, element: w.el,
          get document() { return w.document; },
          get isOpen() { return w.isOpen; }, get poppedOut() { return w.poppedOut; },
          show: () => { w.show(); return handle; }, hide: () => { w.hide(); return handle; }, close: () => { w.close(); return handle; },
          toggle: () => { if (w.isOpen) w.close(); else w.show(); return handle; },
          setTitle: t => w.setTitle(t), popOut: () => w.popOut(), dock: () => w.dock(),
          snapBack: () => { w.snapBack(); return handle; }, setDock: (parent, fn) => { w.setDock(parent, fn); return handle; },
          reveal: () => { w.reveal(); return handle; },
          get compact() { return w.compact; }, setCompact: v => { w.setCompact(v); return handle; }, onCompact: f => w.onCompact(G('window compact', f)),
          setStatus: (text, on) => { w.setStatus(text, on); return handle; },
          onClose: f => w.onClose(G('window close', f)),
          set onResize(f) { w.onResize = f ? G('window resize', f) : null; },
          set onPopOut(f) { w.onPop = f ? G('window pop-out', f) : null; },
        });
        return handle;
      },
      overlay(opts = {}) {
        const h = host(); if (!h || typeof h.makeOverlay !== 'function') throw new Error('Overlay support is not available on this page');
        const raw = h.makeOverlay(rec.id);
        ctx.overlays.add(raw);
        let destroyed = false;
        const handle = Object.freeze({
          element: raw.element,
          setInteractive: on => { if (!destroyed) raw.setInteractive(on); return handle; },
          setCursor: cursor => { if (!destroyed) raw.setCursor(cursor); return handle; },
          destroy: () => { if (!destroyed) { destroyed = true; raw.destroy(); ctx.overlays.delete(raw); } return handle; },
        });
        if (opts.interactive) handle.setInteractive(true);
        if (opts.cursor) handle.setCursor(opts.cursor);
        return handle;
      },
      shortcut(combo, fn, opts = {}) {
        if (typeof fn !== 'function') throw new Error('shortcut: handler must be a function');
        const parts = String(combo || '').toLowerCase().split('+').map(x => x.trim()).filter(Boolean);
        const key = parts.pop();
        const mods = new Set(parts);
        if (!key || parts.some(x => !['ctrl', 'alt', 'shift', 'meta'].includes(x)) || mods.size !== parts.length) throw new Error('shortcut: use modifiers plus one key, such as Ctrl+Shift+Z');
        const keyName = ({ esc: 'escape', space: ' ' })[key] || key;
        const active = typeof opts.when === 'function' ? G('shortcut condition', opts.when) : () => true;
        const onKey = G('shortcut ' + combo, ev => {
          if (ev.defaultPrevented || ev.isComposing || ev.repeat || !active(ev)) return;
          const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [ev.target];
          if (!opts.allowInInput && path.some(node => node && node.nodeType === 1 && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)))) return;
          if (ev.key.toLowerCase() !== keyName || ev.ctrlKey !== mods.has('ctrl') || ev.altKey !== mods.has('alt') || ev.shiftKey !== mods.has('shift') || ev.metaKey !== mods.has('meta')) return;
          if (fn(ev) !== false) { ev.preventDefault(); ev.stopPropagation(); }
        });
        document.addEventListener('keydown', onKey, true);
        const off = () => { document.removeEventListener('keydown', onKey, true); ctx.shortcuts.delete(off); };
        ctx.shortcuts.add(off);
        return off;
      },
      captureRoom(ev) {
        if (!ev || ev.isTrusted !== true || ev.type !== 'click') return Promise.reject(new Error('Click the screenshot button to capture the room.'));
        try {
          const eng = globalThis.__hkRoomEngine;
          if (!eng || typeof eng.__hkRoomShot !== 'function') return Promise.reject(new Error('Room capture is not available on this client version'));
          const r = eng.__hkRoomShot();
          const png = r && r.png;
          if (!png || png.length < 33 || png[1] !== 80 || png[2] !== 78 || png[3] !== 71) return Promise.reject(new Error('Enter a room first.'));
          const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
          const n = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
          return Promise.resolve({
            blob: new Blob([png], { type: 'image/png' }), width: dv.getUint32(16), height: dv.getUint32(20),
            view: Object.freeze({ scale: n(r.scale), offsetX: n(r.offsetX), offsetY: n(r.offsetY), originX: n(r.originX), originY: n(r.originY), baseWidth: n(r.baseWidth), baseHeight: n(r.baseHeight) }),
          });
        } catch (e) { return Promise.reject(new Error('Could not capture the room.')); }
      },
      contextMenu(ev, items) {
        const h = host(); if (!h) return;
        if (ev && ev.preventDefault) ev.preventDefault();
        const list = (items || []).filter(Boolean).map(it => it === '-' ? '-' : [String(it.label), G('menu: ' + it.label, it.action || (() => {})), !!it.disabled]);
        const doc = ev && ev.view && ev.view.document, parent = doc && doc !== document ? doc.body : null;
        h.showMenu(list, ev ? ev.clientX : 40, ev ? ev.clientY : 40, parent);
      },
      style(css) { const h = host(); if (!h) return () => {}; const st = document.createElement('style'); st.dataset.plugin = rec.id; st.textContent = String(css); h.root.appendChild(st); ctx.styles.add(st); return () => { st.remove(); ctx.styles.delete(st); }; },
      toast: t => { const h = host(); if (h) h.toast(String(t)); },
      confirm: async (title, text, okLabel = 'OK') => { const h = host(); if (!h) return false; return (await h.dialog({ title: String(title), text: String(text), buttons: [{ id: 'ok', label: okLabel, kind: 'go' }, { id: 'cancel', label: 'Cancel' }] })) === 'ok'; },
      el(tag, props, ...kids) {
        const e = document.createElement(tag);
        for (const [k, v] of Object.entries(props || {})) { if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), G(tag + ' ' + k, v)); else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v); else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); }
        for (const c of kids.flat()) if (c != null) e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
        return e;
      },
    });
    const api = {
      apiVersion: API_VERSION,
      meta: Object.freeze({ ...rec.meta }),
      onPacket(dir, filter, fn) {
        if (dir && typeof dir === 'object' && !Array.isArray(dir)) { fn = filter; filter = dir.name != null ? dir.name : dir.header; dir = dir.dir || 'in'; }
        if (typeof filter === 'function' && fn === undefined) { fn = filter; filter = null; }
        if (!['in', 'out', 'both'].includes(dir)) throw new Error('onPacket: dir must be "in", "out" or "both"');
        if (typeof fn !== 'function') throw new Error('onPacket: handler must be a function');
        noteNeeds(rec, dir, filter);
        const sub = { dir, filter, fn }; ctx.subs.add(sub); return () => ctx.subs.delete(sub);
      },
      on(type, fn) { if (!['room', 'users', 'self', 'move', 'friends', 'floorItem', 'floorItemData', 'wallItem', 'variableFx', '*'].includes(type)) throw new Error('on: event must be room, users, self, move, friends, floorItem, floorItemData, wallItem, variableFx or *'); const s = { type, fn }; ctx.stateSubs.add(s); return () => ctx.stateSubs.delete(s); },
      room: () => ST ? ST.room() : null,
      users: () => ST ? ST.users() : [],
      user: idx => ST ? ST.user(idx) : null,
      userName: idx => ST ? ST.userName(idx) : null,
      self: () => ST ? ST.self() : null,
      friends: () => ST && ST.friends ? ST.friends() : [],
      friend: id => ST && ST.friend ? ST.friend(id) : null,
      floorItems: () => ST && ST.floorItems ? ST.floorItems() : [],
      floorItem: id => ST && ST.floorItem ? ST.floorItem(id) : null,
      wallItems: () => ST && ST.wallItems ? ST.wallItems() : [],
      wallItem: id => ST && ST.wallItem ? ST.wallItem(id) : null,
      furniMeta: (typeIdOrClass, wall) => ST && ST.furniMeta ? ST.furniMeta(typeIdOrClass, wall) : null,
      ensureFurnidata: () => ST && ST.ensureFurnidata ? ST.ensureFurnidata() : Promise.resolve(null),
      variableFx: (itemOrId, opts) => ST && ST.variableFx ? ST.variableFx(itemOrId, opts) : (itemOrId == null ? { furni: [], user: [] } : []),
      isRoomReady: () => ST && ST.isRoomReady ? ST.isRoomReady() : false,
      mods: () => modsNow(),
      alert: (text, opts) => alertUser(rec, text, opts),
      packetName: (dir, h) => { const t = tblOf(dir, h); return t && t.n || null; },
      hotel: () => (H && H.hotel) || location.hostname,
      build: () => (H && H.build) || null,
      ui,
      storage: Object.freeze({
        async get(k, def) { const v = await idb.kvGet(kvKey(k)); return v === undefined ? def : v; },
        async set(k, v) { const s = JSON.stringify(v); if (s === undefined) throw new Error('storage.set: value is not JSON-serialisable'); if (s.length > MAX_KV) throw new Error('storage.set: value too big'); await idb.kvPut(kvKey(k), JSON.parse(s)); return true; },
        async remove(k) { await idb.kvDel(kvKey(k)); return true; },
        async keys() { return (await idb.kvKeys(rec.id + '\u0001')).map(k => String(k).slice(rec.id.length + 1)); },
      }),
      download(filename, text, mime = 'text/plain') { const h = host(); if (!h) throw new Error('UI is not available'); const data = text instanceof Blob || text instanceof ArrayBuffer || ArrayBuffer.isView(text) ? text : String(text); h.download(safeDownloadName(filename), data, mime); },
      log(...a) { const line = a.map(x => typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()).join(' '); rec.log.push({ t: Date.now(), line: line.slice(0, 500) }); if (rec.log.length > 50) rec.log.shift(); if (rec._onLog) { try { rec._onLog('log', line); } catch {} } console.debug(`[plugin ${rec.id}]`, ...a); renderSoon(); },
      formatTime: fmt,
      setTimeout(fn, ms) { const id = setTimeout(() => { ctx.timers.delete(id); G('timer', fn)(); }, ms); ctx.timers.add(id); return id; },
      clearTimeout(id) { clearTimeout(id); ctx.timers.delete(id); },
      setInterval(fn, ms) { const id = setInterval(G('interval', fn), Math.max(10, +ms || 0)); ctx.intervals.add(id); return id; },
      clearInterval(id) { clearInterval(id); ctx.intervals.delete(id); },
      onOpen(fn) { ctx.open = G('open', fn); rec.hasOpen = true; renderSoon(); },
      onUnload(fn) { ctx.unload.push(fn); },
      needs(spec) { if (spec) for (const d of ['in', 'out', 'both']) if (spec[d]) noteNeeds(rec, d, spec[d]); return missingNeeds(rec); },
      missingNames: () => missingNeeds(rec),
    };
    const needCtx = () => { if (rec.status !== 'running' || rec.ctx !== ctx) throw new StopError('plugin stopped'); };
    function waitFor(dir, filter, opts = {}, job) {
      needCtx(); noteNeeds(rec, dir, filter);
      if (typeof opts === 'number') opts = { timeout: opts };
      const timeout = opts.timeout == null ? 5000 : +opts.timeout, match = opts.match || null;
      return new Promise((res, rej) => {
        let tm = 0, off = null;
        const w = { cancel(reason) { cleanup(); rej(new StopError(reason || 'cancelled')); } };
        const sub = { dir, filter, fn: v => { let ok = true; if (match) { try { ok = !!match(v); } catch (e) { ok = false; } } if (ok) { cleanup(); res(v); } } };
        function cleanup() { clearTimeout(tm); ctx.subs.delete(sub); ctx.waits.delete(w); if (off) off(); }
        if (job) { if (job.aborted) return rej(new StopError(job.reason)); off = job.onAbort(r => w.cancel(r)); }
        ctx.subs.add(sub); ctx.waits.add(w);
        if (timeout > 0) tm = setTimeout(() => { cleanup(); const e = new Error('timed out waiting for ' + (Array.isArray(filter) ? filter.join('/') : filter)); e.timeout = true; rej(e); }, timeout);
      });
    }
    function sleepFor(ms, job) {
      needCtx();
      return new Promise((res, rej) => {
        let off = null;
        const w = { cancel(reason) { clearTimeout(t); ctx.waits.delete(w); if (off) off(); rej(new StopError(reason || 'cancelled')); } };
        if (job) { if (job.aborted) return rej(new StopError(job.reason)); off = job.onAbort(r => w.cancel(r)); }
        const t = setTimeout(() => { ctx.waits.delete(w); if (off) off(); res(); }, Math.max(0, +ms || 0));
        ctx.waits.add(w);
      });
    }
    function capture(name, read, opts = {}, job) {
      needCtx();
      if (!cmdsAvailable()) return Promise.reject(new Error('chat commands and tile picking are not available on this client build'));
      return new Promise((res, rej) => {
        let tm = 0, off = null;
        const c = { name, read, done: v => { clearTimeout(tm); if (off) off(); res(v); } };
        const w = { cancel(reason) { clearTimeout(tm); ctx.captures.delete(c); ctx.waits.delete(w); if (off) off(); rej(new StopError(reason || 'cancelled')); } };
        if (job) { if (job.aborted) return rej(new StopError(job.reason)); off = job.onAbort(r => w.cancel(r)); }
        ctx.captures.add(c); ctx.waits.add(w);
        const timeout = opts.timeout == null ? 120000 : +opts.timeout;
        if (timeout > 0) tm = setTimeout(() => w.cancel('timed out'), timeout);
      });
    }
    const pickTile = (opts, job) => capture('MoveAvatar', f => Array.isArray(f) && Number.isInteger(f[0]) ? { x: f[0], y: f[1] } : undefined, opts, job);
    const nextLine = (opts, job) => capture('Chat', f => typeof (f && f[0]) === 'string' ? f[0] : undefined, opts, job);
    const sendNow = (job, target, fields) => { needCtx(); return pluginSend(rec, job, target, fields, null); };
    const sendRawNow = (job, target, bytes) => { needCtx(); return pluginSend(rec, job, target, null, bytes); };
    function job(label, opts) {
      needCtx();
      const j = makeJob(rec, label, opts);
      return Object.freeze({
        get aborted() { return j.aborted; }, get reason() { return j.reason; },
        send: (t, ...f) => sendNow(j, t, f), sendRaw: (t, b) => sendRawNow(j, t, b),
        waitFor: (dir, filter, o) => waitFor(dir, filter, o, j), sleep: ms => sleepFor(ms, j),
        pickTile: o => pickTile(o, j), nextLine: o => nextLine(o, j),
        progress(t) { j.progress = t == null ? null : String(t).slice(0, 40); chip(); },
        onAbort: fn => j.onAbort(G('job abort', fn)), check: () => j.check(),
        abort: reason => j.abort(reason), done() { j.abort('done'); },
      });
    }
    function block(dir, list, onBlocked) {
      needCtx();
      if (!['in', 'out'].includes(dir)) throw new Error('block: dir must be "in" or "out"');
      if (!(grants[rec.id] && grants[rec.id].send)) throw new Error('block: needs send permission');
      noteNeeds(rec, dir, list);
      const b = { dir, names: new Set([].concat(list).map(String)), onBlocked: onBlocked ? G('blocked', onBlocked) : null };
      ctx.blocks.add(b); return () => ctx.blocks.delete(b);
    }
    function intercept(dir, list, fn) {
      needCtx();
      if (!['in', 'out'].includes(dir)) throw new Error('intercept: dir must be "in" or "out"');
      if (typeof fn !== 'function') throw new Error('intercept: handler must be a function');
      if (!(grants[rec.id] && grants[rec.id].send)) throw new Error('intercept: needs send permission');
      if (dir === 'out' && !cmdsAvailable()) throw new Error('intercept: the client could not be patched for this (Hook status: Plugin chat commands)');
      noteNeeds(rec, dir, list);
      const ic = { dir, names: new Set([].concat(list).map(x => String(x).toLowerCase())), fn };
      ctx.intercepts.add(ic); INTERCEPTS.n++;
      return () => { if (ctx.intercepts.delete(ic)) INTERCEPTS.n--; };
    }
    function pluginInject(target, fields, bytes) {
      needCtx();
      if (!CAP) throw new Error('inject: not available on this page');
      if (!injectOk()) throw new Error('inject: the client could not be patched for this (Hook status: Inject to client)');
      if (!(grants[rec.id] && grants[rec.id].send)) throw new Error('inject: needs send permission');
      let h, name;
      if (typeof target === 'number') { h = target; const t = tblOf('in', h); name = t && t.n || null; }
      else { name = String(target); h = inHeader(name); if (h == null) { noteNeeds(rec, 'in', [name]); throw new Error('Waiting for header map: ' + name + ' (no incoming header has this name on client build ' + ((H && H.build) || '?') + ')'); } }
      const allow = rec.meta.injects;
      if (allow && allow.length && !(name && allow.some(a => a.toLowerCase() === name.toLowerCase())) && !allow.includes(String(h))) throw new Error(`${name || h} is not in this plugin's @injects list`);
      const now = Date.now(); ctx.injectT = ctx.injectT.filter(t => now - t < 1000);
      if (ctx.injectT.length >= 400) throw new Error('inject: too fast (400 per second)');
      ctx.injectT.push(now);
      const u8 = bytes ? (bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)) : encodeFields(fields || []).u8;
      CAP.inject(h, u8, 'plugin:' + rec.id);
      return true;
    }
    function highlight(key, tiles, opts = {}) {
      needCtx(); key = String(key == null ? 'default' : key);
      const mode = opts.mode === 'area' || opts.mode === 'furni' ? opts.mode : 'auto';
      const style = 'highlight_' + (['brighten', 'blue', 'darken'].includes(opts.style) ? opts.style : 'darken');
      const want = new Map(); let plain = true, needWall = false;
      for (const t of [].concat(tiles || [])) {
        let x, y, o = {};
        if (typeof t === 'string') [x, y] = t.split(',').map(Number); else if (Array.isArray(t)) [x, y] = t; else if (t) { o = t; x = t.x; y = t.y; }
        const wall = o.wall || o.location && /^:w=/.test(String(o.location)) && String(o.location);
        if (wall) {
          plain = false; needWall = true;
          const typeId = o.typeId != null ? o.typeId : opts.typeId;
          const f = { kind: 'wall', loc: String(wall), typeId, state: String(o.state != null ? o.state : (opts.state != null ? opts.state : '')) };
          want.set('w:' + f.loc + (o.layer != null ? '#' + o.layer : ''), f);
          if (want.size > 1500) throw new Error('room.highlight: at most 1500 tiles');
          continue;
        }
        if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
        if (o.layer != null) plain = false;
        const typeId = o.typeId != null ? o.typeId : opts.typeId;
        const rawZ = o.z != null ? o.z : (typeof opts.z === 'function' ? opts.z(x, y) : opts.z);
        const z = rawZ == null || rawZ === '' || Number.isNaN(Number(rawZ)) ? 0 : Number(rawZ);
        const f = { kind: 'floor', x, y, z: Math.round(z * 1000) / 1000, typeId, dir: ((o.dir != null ? o.dir : opts.dir) | 0) & 7, extra: (o.extra != null ? o.extra : opts.extra) | 0, state: String(o.state != null ? o.state : (opts.state != null ? opts.state : '')), stuff: o.stuff || opts.stuff || null };
        want.set(x + ',' + y + (o.layer != null ? '#' + o.layer : ''), f);
        if (want.size > 1500) throw new Error('room.highlight: at most 1500 tiles');
      }
      // 1) area (the client's own highlight), one rectangle at a time
      let area = null; const me = rec.id + '\u0001' + key;
      const multi = mode !== 'furni' && plain && areaOk() ? areaMulti() : null;
      if (multi && want.size) {
        const rects = decompose(new Set(want.keys()));
        const sig = style + '|' + rects.join(';'), prev = ctx.areas.get(key);
        let ok = false;
        if (prev && prev.multi && prev.sig === sig) ok = true;
        else if (rects.length <= MAX_RECTS) { try { ok = multi.__hkAreaAdd(me, rects, style) === true; } catch { ok = false; } }
        if (ok) { const n = want.size; ctx.areas.set(key, { multi: true, sig, rects, style, n, w: n, h: 1 }); area = { rects: rects.map(q => q.slice()), tiles: n }; want.clear(); }
      }
      const canArea = !multi && mode !== 'furni' && plain && areaOk() && (AREA.owner == null || AREA.owner === me);
      if (canArea && want.size) {
        const set = new Set([...want.keys()]);
        let r = null;
        if (mode === 'area') r = bigRect(set);
        else { const xs = [...want.values()].map(f => f.x), ys = [...want.values()].map(f => f.y), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0 + 1, h = Math.max(...ys) - y0 + 1; if (w * h === want.size) r = { x: x0, y: y0, w, h }; }
        if (r) {
          const prev = ctx.areas.get(key);
          if (!prev || prev.x !== r.x || prev.y !== r.y || prev.w !== r.w || prev.h !== r.h || prev.style !== style) {
            let ok = false; try { ok = areaObj().__hkAreaSet(r.x, r.y, r.w, r.h, style) === true; } catch { ok = false; }
            if (ok) { AREA.owner = me; ctx.areas.set(key, { ...r, style }); area = r; }
          } else area = prev;
          if (area) for (let yy = area.y; yy < area.y + area.h; yy++) for (let xx = area.x; xx < area.x + area.w; xx++) want.delete(xx + ',' + yy);
        }
      }
      if (!area) areaDrop(rec, key, 'clear');
      // 2) client-only furni for what is left
      const todo = [...want.values()];
      if (todo.length && !Number.isInteger(todo[0].typeId) && todo.some(f => !Number.isInteger(f.typeId))) {
        if (area) todo.length = 0;   // area-only caller (no typeId): nothing more to draw
        else throw new Error('room.highlight: give a typeId (a furni type id from furnidata) or use the area mode');
      }
      const old = ctx.hl.get(key) || new Map(), next = new Map();
      if (todo.length || old.size) { const why = renderAvailable(needWall || todo.some(f => f.kind === 'wall')); if (why && todo.length) throw new Error('room.highlight: ' + why); }
      const same = (a, b) => a && b && a.kind === b.kind && a.typeId === b.typeId && (a.kind === 'wall' ? a.loc === b.loc && a.state === b.state : a.z === b.z && a.dir === b.dir && a.extra === b.extra && stuffSig(a.stuff, a.state) === stuffSig(b.stuff, b.state));
      for (const [k, f] of old) { const w = want.get(k); if (same(w, f)) { next.set(k, f); want.delete(k); } else hlRemove(rec, f); }
      for (const [k, f] of want) {
        if (!Number.isInteger(f.typeId)) continue;
        f.id = fakeId(); FAKE.set(f.id, rec.id);
        if (f.kind === 'wall') renderSend(rec, 'ItemAdd', [String(f.id), f.typeId, f.loc, String(f.state || ''), -1, 0, 0, '']);
        else renderSend(rec, 'ObjectAdd', [f.id, f.typeId, f.x, f.y, f.dir, String(f.z), '0.0', f.extra | 0, ...stuffFields(f.stuff, f.state), -1, 0, 0, '']);
        next.set(k, f);
      }
      if (next.size) ctx.hl.set(key, next); else ctx.hl.delete(key);
      return { mode: area ? (next.size ? 'mixed' : 'area') : 'furni', tiles: next.size + (area ? (area.rects ? area.tiles : area.w * area.h) : 0), area: area ? (area.rects ? area : { ...area }) : null };
    }
    function pick(fn, opts = {}) {
      needCtx(); if (typeof fn !== 'function') throw new Error('room.pick: handler must be a function');
      const a = globalThis.__hkArea;
      if (!areaOk() || !a || typeof a.__hkAreaPick !== 'function') throw new Error('room.pick: not available (' + (areaWhy() || 'this client build has no drag-select patch') + ')');
      if (PICK.rec && PICK.rec !== rec) throw new Error('room.pick: another plugin is already selecting in the room');
      if (PICK.rec === rec) pickStop(rec, 'restart', true);
      const h = G('room pick', fn), style = 'highlight_' + (['brighten', 'blue', 'darken'].includes(opts.style) ? opts.style : 'darken');
      const end = why => { if (PICK.rec === rec) { PICK.rec = null; PICK.end = null; } if (typeof opts.onEnd === 'function') { try { opts.onEnd(String(why || '')); } catch {} } };
      PICK.rec = rec; PICK.end = end;
      let ok = false;
      try { ok = a.__hkAreaPick((x, y, w, hh) => { h({ x, y, w, h: hh, ctrl: !!(MODS.dctrl || MODS.ctrl), shift: !!(MODS.dshift || MODS.shift), alt: !!(MODS.dalt || MODS.alt), button: MODS.btn | 0 }); }, style, end) === true; } catch { ok = false; }
      if (!ok) { PICK.rec = null; PICK.end = null; throw new Error('room.pick: the game is already using its own area tool; close it and try again'); }
      return () => { pickStop(rec, 'stopped', true); };
    }
    const room = Object.freeze(Object.defineProperties(() => ST ? ST.room() : null, {
      available: { get: () => !renderAvailable() || areaOk(), enumerable: true },
      reason: { get: () => (areaOk() ? '' : renderAvailable()), enumerable: true },
      furniAvailable: { get: () => !renderAvailable(), enumerable: true },
      areaAvailable: { get: () => areaOk(), enumerable: true },
      multiArea: { get: () => areaOk() && !!areaMulti(), enumerable: true },
      keys: { value: () => [...new Set([...ctx.hl.keys(), ...ctx.areas.keys()])], enumerable: true },
      areaReason: { get: () => areaWhy(), enumerable: true },
      highlight: { value: highlight, enumerable: true },
      pick: { value: pick, enumerable: true },
      picking: { get: () => PICK.rec === rec, enumerable: true },
      pickAvailable: { get: () => { try { const a = globalThis.__hkArea; return areaOk() && !!a && typeof a.__hkAreaPick === 'function'; } catch { return false; } }, enumerable: true },
      clear: { value: key => { needCtx(); hlClear(rec, key == null ? null : String(key)); }, enumerable: true },
      count: { value: key => { const ar = k => { const a = ctx.areas.get(k); return a ? a.w * a.h : 0; }; if (key == null) return [...ctx.hl.values()].reduce((a, m) => a + m.size, 0) + [...ctx.areas.keys()].reduce((a, k) => a + ar(k), 0); key = String(key); const m = ctx.hl.get(key); return (m ? m.size : 0) + ar(key); }, enumerable: true },
      isHighlight: { value: id => FAKE.has(+id), enumerable: true },
      onTile: { value: fn => api.commands.watchTiles(fn), enumerable: true },
    }));
    const W = Object.freeze({ short: v => ({ t: 'u', v }), byte: v => ({ t: 'b', v }), long: v => ({ t: 'l', v }), int: v => ({ t: 'i', v }), string: v => ({ t: 's', v }), bool: v => ({ t: 'B', v: !!v }), bytes: v => ({ t: 'X', v }) });
    Object.assign(api, {
      send: (t, ...f) => sendNow(null, t, f),
      sendRaw: (t, b) => sendRawNow(null, t, b),
      waitFor: (dir, filter, o) => waitFor(dir, filter, o, null),
      sleep: ms => sleepFor(ms, null),
      job, block, types: W,
      intercept, room,
      inject: (t, ...f) => pluginInject(t, f, null),
      injectRaw: (t, b) => pluginInject(t, null, b),
      notice: t => notice(rec, t),
      reader, writer,
      encode: fields => encodeFields(fields).u8,
      lastPackets: list => ST && ST.snapshot ? ST.snapshot(list).map(e => packetView(e)) : [],
      headerOf: (dir, name) => dir === 'in' ? inHeader(name) : outHeader(name),
      sending: Object.freeze({
        get allowed() { return !!(grants[rec.id] && grants[rec.id].send); },
        request: () => ensureGrant(rec),
        get stopped() { return stopped; },
        get live() { return !!(CAP && CAP.live()); },
        stopAll: () => abortAll('stopped by ' + rec.meta.name, true),
        get limits() { return { ...limits }; },
      }),
      commands: Object.freeze({
        get available() { return cmdsAvailable(); },
        register(spec, fn, opts = {}) {
          needCtx(); if (typeof fn !== 'function') throw new Error('commands.register: handler must be a function');
          const CC = globalThis.__hkChatCmd;
          let test;
          if (typeof spec === 'function' || spec instanceof RegExp) {
            test = CC && CC.makeTester ? CC.makeTester(spec) : (t => { const a = typeof spec === 'function' ? spec(t) : (spec.exec(t)); return a == null || a === false ? null : { args: a === true ? '' : String(a && a[1] != null ? a[1] : a) }; });
          } else {
            const list = [].concat(spec).map(s => String(s).trim()).filter(s => s[0] === ':');
            if (!list.length) throw new Error('commands.register: commands start with ":"');
            if (list.some(s => CORE_CMDS[s.toLowerCase()])) throw new Error('commands.register: ' + list.filter(s => CORE_CMDS[s.toLowerCase()]).join(', ') + ' are reserved');
            if (CC && CC.HABBO) {
              const stolen = list.filter(s => CC.HABBO.has(s.toLowerCase()));
              if (stolen.length) throw new Error('commands.register: ' + stolen.join(', ') + ' are Habbo commands and cannot be vetoed');
            }
            test = CC && CC.makeTester ? CC.makeTester(list) : (t => {
              const raw = String(t || '').trim(), i = raw.search(/\s/), name = (i < 0 ? raw : raw.slice(0, i)).toLowerCase();
              if (!list.map(s => s.toLowerCase()).includes(name)) return null;
              return { args: i < 0 ? '' : raw.slice(i + 1).trim() };
            });
          }
          const c = { test, fn: G('command', fn), label: String(Array.isArray(spec) ? spec[0] : spec) };
          ctx.cmds.add(c); return () => ctx.cmds.delete(c);
        },
        nextLine: o => nextLine(o, null),
        pickTile: o => pickTile(o, null),
        watchTiles(fn) {
          needCtx(); if (typeof fn !== 'function') throw new Error('commands.watchTiles: handler must be a function');
          if (!cmdsAvailable()) throw new Error('tile picking is not available on this client build');
          const w = G('tile watcher', fn); ctx.tileWatch.add(w); return () => ctx.tileWatch.delete(w);
        },
      }),
    });
    return Object.freeze(api);
  }

  // ---------- lifecycle ----------
  function start(rec) {
    if (rec.status === 'running') return true;
    rec.stoppedReason = ''; rec._burst = [];
    let fn;
    try { fn = compile(rec); } catch (e) { rec.status = 'error'; fail(rec, 'load', e); rec.status = 'error'; renderSoon(); return false; }
    const api = makeApi(rec);
    rec.status = 'running';
    try { const r = rec.preview && rec._console ? fn(api, rec._console) : fn(api); if (r && typeof r.then === 'function') r.catch(e => fail(rec, 'start (async)', e)); }
    catch (e) { fail(rec, 'start', e); stop(rec, 'crashed while starting', 'error'); return false; }
    renderSoon(); return true;
  }
  function stop(rec, reason, status = 'off') {
    const ctx = rec.ctx; rec.status = status; rec.stoppedReason = reason || '';
    if (ctx) {
      for (const f of ctx.unload) { try { f(); } catch (e) { rec.errors.push({ t: Date.now(), where: 'unload', msg: String(e && e.message || e) }); } }
      try { CUI.dropListeners(rec); CUI.restoreOwner(rec); } catch {}
      for (const w of ctx.windows) { try { w.destroy(); } catch {} }
      for (const o of ctx.overlays) { try { o.destroy(); } catch {} }
      for (const off of ctx.shortcuts) { try { off(); } catch {} }
      for (const st of ctx.styles) st.remove();
      for (const id of ctx.timers) clearTimeout(id);
      if (ctx.intervals) for (const id of ctx.intervals) clearInterval(id);
      for (const j of [...ctx.jobs]) j.abort('plugin ' + (reason || 'stopped'));
      for (const w of [...ctx.waits]) { try { w.cancel('plugin stopped'); } catch {} }
      try { hlClear(rec, null, true); } catch {} try { pickStop(rec, "unload", true); } catch {}
      INTERCEPTS.n -= ctx.intercepts.size; ctx.intercepts.clear();
      ctx.captures.clear(); ctx.cmds.clear(); ctx.blocks.clear();
      ctx.subs.clear(); ctx.stateSubs.clear(); ctx.windows.clear(); ctx.overlays.clear(); ctx.shortcuts.clear(); ctx.unload = []; ctx.open = null;
    }
    rec.ctx = null; rec.hasOpen = false;
    if (rec.preview && rec._onStatus) { try { rec._onStatus({ running: false, status, reason: rec.stoppedReason }); } catch {} }
    renderSoon();
  }
  async function setEnabled(id, on) {
    const rec = reg.get(id); if (!rec) throw new Error('no plugin ' + id);
    rec.enabled = !!on;
    if (rec.builtin) { builtinFlags[id] = !!on; await idb.setFlag('builtin', builtinFlags); }
    else { await idb.put(storedOf(rec)); }
    // Enabled = installed/available. Background plugins start now; session plugins wait for Open.
    if (on) { rec.errors = []; rec.errorCount = 0; activate(); if (isBackground(rec)) start(rec); }
    else stop(rec, 'disabled');
    renderSoon(); return rec.status;
  }
  const storedOf = rec => ({ id: rec.id, meta: rec.meta, source: rec.source, enabled: rec.enabled, installedAt: rec.installedAt, file: rec.file });
  async function installText(input, filename) {
    const { source, container } = await toSource(input);
    const p = parsePlugin(source);
    if (container && (container.id !== p.meta.id || container.version !== p.meta.version)) throw new Error('.hook header does not match the plugin');
    const old = reg.get(p.meta.id);
    if (old && old.builtin) throw new Error(`"${p.meta.id}" is the id of a built-in plugin; give your plugin another @id`);
    if (old) stop(old, 'replaced');
    if (container && container.icon && !p.meta.icon) p.meta.icon = safeIcon(container.icon) || undefined;
    const rec = newRec(p.meta, { source: p.source, body: p.body, installedAt: Date.now(), file: filename || null, enabled: true });
    reg.set(rec.id, rec);
    await idb.put(storedOf(rec));
    activate();
    if (isBackground(rec)) start(rec);
    renderSoon();
    return { id: rec.id, status: rec.status, replaced: !!old, error: rec.errors.length ? rec.errors[rec.errors.length - 1].msg : null };
  }
  // import with a Habbo confirm (from the button or drag and drop)
  async function importText(text, filename, { confirm = true, allowSend } = {}) {
    const fail = e => { const m = 'Import failed' + (filename ? ' (' + filename + ')' : '') + ': ' + (e && e.message || e); toast(m); setMsg(m, 'bad'); return e; };
    let p, source; try { ({ source } = await toSource(text)); p = parsePlugin(source); } catch (e) { throw fail(e); }
    const h = host(), old = reg.get(p.meta.id);
    if (old && old.builtin) throw fail(new Error(`"${p.meta.id}" is the id of a built-in plugin (${old.meta.name}). Give your plugin another @id.`));
    let doAllow = !!allowSend;
    if (confirm && h) {
      const same = old && old.meta.version === p.meta.version;
      const wants = (p.meta.permissions || []).includes('send');
      const base = `${p.meta.name} ${p.meta.version} by ${p.meta.author}\n${p.meta.description || ''}\n\n${old ? `Already installed (version ${old.meta.version}${same ? ', same version' : ''}). This replaces it; its saved data stays. ` : ''}Plugins run inside the game page with the same access as this tool. `;
      const sendTxt = wants
        ? `It asks to send packets${p.meta.sends.length ? ' (' + p.meta.sends.join(', ') + ')' : ''}. Choose Install and allow to grant Can send (and its listed packets) now, or Install to decide later. `
        : 'It only reads packets. ';
      const buttons = wants
        ? [{ id: 'allow', label: old ? 'Replace and allow' : 'Install and allow', kind: 'go' }, { id: 'ok', label: old ? 'Replace' : 'Install' }, { id: 'cancel', label: 'Cancel' }]
        : [{ id: 'ok', label: old ? 'Replace' : 'Install', kind: 'go' }, { id: 'cancel', label: 'Cancel' }];
      const r = await h.dialog({ title: old ? 'Replace plugin?' : 'Install plugin', text: base + sendTxt + 'Only install plugins from people you trust.', buttons, enter: 'cancel' });
      if (r === 'cancel' || r == null) { setMsg(`${p.meta.name}: import cancelled`, ''); return { cancelled: true }; }
      if (r !== 'ok' && r !== 'allow') { setMsg(`${p.meta.name}: import cancelled`, ''); return { cancelled: true }; }
      doAllow = r === 'allow';
    }
    let res; try { res = await installText(source, filename); } catch (e) { throw fail(e); }
    if (doAllow && (p.meta.permissions || []).includes('send')) await grantSend(p.meta.id);
    const bg = !!(p.meta.background);
    const m = res.error ? `${p.meta.name} installed but failed to start: ${res.error}`
      : `${p.meta.name} ${p.meta.version} ${res.replaced ? 'updated' : 'installed'}${doAllow ? ' (Can send allowed)' : ''}${bg ? '' : ' - Open to start'}`;
    toast(m); setMsg(m, res.error ? 'bad' : 'ok');
    return res;
  }
  async function importFile(file, opts) {
    if (!file) return null;
    const fail = m => { m = `Import failed (${file.name || 'file'}): ${m}`; toast(m); setMsg(m, 'bad'); return new Error(m); };
    if (!/\.(js|habplugin|hook)$/i.test(file.name || '')) throw fail('choose a .js, .habplugin or .hook file');
    if (file.size > MAX_SIZE) throw fail(`file is ${Math.round(file.size / 1024)} kB, the limit is ${MAX_SIZE / 1024} kB`);
    let text; try { text = await file.text(); } catch (e) { throw fail('could not read the file (' + (e && e.message || e) + ')'); }
    return importText(text, file.name, opts);
  }
  async function remove(id, { confirm = true } = {}) {
    const rec = reg.get(id); if (!rec) return false;
    if (rec.builtin) throw new Error('built-in plugins cannot be removed; turn them off instead');
    const h = host();
    if (confirm && h) { const r = await h.dialog({ title: 'Remove plugin', text: `Remove ${rec.meta.name} ${rec.meta.version}? Its saved data is deleted too.`, buttons: [{ id: 'ok', label: 'Remove', kind: 'danger' }, { id: 'cancel', label: 'Cancel' }], enter: 'cancel' }); if (r !== 'ok') return false; }
    stop(rec, 'removed'); reg.delete(id); if (grants[id]) { delete grants[id]; saveGrants(); }
    await idb.del(id);
    try { for (const k of await idb.kvKeys(id + '\u0001')) await idb.kvDel(k); } catch {}
    toast(`${rec.meta.name} removed`); renderSoon(); return true;
  }
  // A plugin has a window when it registered onOpen, owns a window, or its code creates one / registers onOpen.
  function canOpen(rec) {
    if (!rec) return false;
    if (rec.hasOpen || (rec.ctx && rec.ctx.windows && rec.ctx.windows.size)) return true;
    const src = String(rec.body || rec.source || '');
    return /\bonOpen\s*\(/.test(src) || /\bui\s*\.\s*window\s*\(/.test(src);
  }
  function invokeOpen(rec) {
    if (rec.ctx && typeof rec.ctx.open === 'function') { rec.ctx.open(); return true; }
    if (rec.ctx && rec.ctx.windows && rec.ctx.windows.size) {
      for (const w of rec.ctx.windows) { try { w.show(); } catch {} }
      return true;
    }
    return false;
  }
  function open(id) {
    const rec = reg.get(id); if (!rec || !rec.enabled) return false;
    activate();
    if (rec.status !== 'running') { rec.errors = []; rec.errorCount = 0; if (!start(rec)) return false; }
    if (invokeOpen(rec)) return true;
    // Plugin may register onOpen after an await in start; retry briefly.
    setTimeout(() => { if (rec.status === 'running') invokeOpen(rec); }, 0);
    setTimeout(() => { if (rec.status === 'running') invokeOpen(rec); }, 50);
    return true;
  }

  // ---------- boot ----------
  const whenReady = (async () => {
    try { builtinFlags = (await idb.flag('builtin')) || {}; } catch (e) { console.warn('[habbo-hook] plugin store unavailable', e); }
    try { grants = (await idb.flag('sendGrants')) || {}; } catch {}
    try { allowAll = !!(await idb.flag('sendAllowAll')); } catch {}
    for (const text of (globalThis.__habboBuiltinHooks || [])) {
      try { await registerBuiltinHook(text); }
      catch (e) { console.warn('[habbo-hook] bad built-in .hook', e); }
    }
    for (const def of (globalThis.__habboPluginBuiltins || [])) registerBuiltin(def);
    let stored = []; try { stored = await idb.all(); } catch {}
    for (const s of stored) {
      try { const p = parsePlugin(s.source); if (reg.has(p.meta.id)) continue; reg.set(p.meta.id, newRec(p.meta, { source: s.source, body: p.body, installedAt: s.installedAt, file: s.file, enabled: s.enabled !== false })); }
      catch (e) { console.warn('[habbo-hook] stored plugin unreadable', s && s.id, e); }
    }
    ready.done = true;
    for (const rec of reg.values()) if (rec.builtin) rec.enabled = builtinFlags[rec.id] !== false;
    if (activated) startAll();
  })();
  let activated = false, started = false;
  const PREVIEW_ID = '__studio_preview__';
  function fmtPreviewArgs(args) {
    return args.map(x => {
      if (typeof x === 'string') return x;
      if (x instanceof Error) return x.stack || x.message || String(x);
      try { return JSON.stringify(x); } catch { return String(x); }
    }).join(' ');
  }
  function capturePreviewGeom(rec) {
    if (!rec || !rec.ctx || !rec.ctx.windows || !rec.ctx.windows.size) return null;
    for (const w of rec.ctx.windows) {
      try {
        if (!w.isOpen || !w.el || w.poppedOut) continue;
        const r = w.el.getBoundingClientRect();
        const width = Math.round((r && r.width) || parseInt(w.el.style.width, 10) || 0);
        const height = Math.round((r && r.height) || parseInt(w.el.style.height, 10) || 0);
        const left = (r && r.width > 0) ? Math.round(r.left) : parseInt(w.el.style.left, 10);
        const top = (r && r.height > 0) ? Math.round(r.top) : parseInt(w.el.style.top, 10);
        if (width >= 200 && height >= 120) return { left, top, width, height };
      } catch {}
    }
    return null;
  }
  function stopPreview() {
    const rec = reg.get(PREVIEW_ID);
    if (!rec) return false;
    stop(rec, 'stopped');
    reg.delete(PREVIEW_ID);
    return true;
  }
  function previewStatus() {
    const rec = reg.get(PREVIEW_ID);
    return rec
      ? { running: rec.status === 'running', status: rec.status, name: rec.meta.name, id: rec._origId || rec.id }
      : { running: false, status: 'off', name: null, id: null };
  }
  function runPreview(source, opts = {}) {
    const onLog = typeof opts.onLog === 'function' ? opts.onLog : null;
    const onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : null;
    const onError = typeof opts.onError === 'function' ? opts.onError : null;
    let autoHeader = false;
    let srcText = String(source || '').replace(/^\uFEFF/, '');
    if (!/^[ \t]*\/\/[ \t]*==HabboPlugin==[ \t]*\r?\n/m.test(srcText)) {
      autoHeader = true;
      srcText = '// ==HabboPlugin==\n// @id studio-preview\n// @name Studio Preview\n// @version 0.1.0\n// @api ' + API_VERSION + '\n// ==/HabboPlugin==\n' + srcText;
    }
    let p;
    try { p = parsePlugin(srcText); }
    catch (e) {
      const msg = e && e.message ? e.message : String(e);
      if (onLog) { try { onLog('error', msg); } catch {} }
      if (onError) { try { onError({ where: 'header', message: msg, line: 1, col: 1 }); } catch {} }
      if (onStatus) { try { onStatus({ running: false, status: 'error', error: msg }); } catch {} }
      return { ok: false, error: msg };
    }
    const prev = reg.get(PREVIEW_ID);
    const savedGeom = capturePreviewGeom(prev);
    if (prev) {
      prev._onStatus = null;
      stop(prev, 'reloaded');
      reg.delete(PREVIEW_ID);
    }
    const pConsole = Object.freeze({
      log: (...a) => { if (onLog) { try { onLog('log', fmtPreviewArgs(a)); } catch {} } console.debug('[studio]', ...a); },
      info: (...a) => { if (onLog) { try { onLog('log', fmtPreviewArgs(a)); } catch {} } console.debug('[studio]', ...a); },
      warn: (...a) => { if (onLog) { try { onLog('warn', fmtPreviewArgs(a)); } catch {} } console.warn('[studio]', ...a); },
      error: (...a) => { if (onLog) { try { onLog('error', fmtPreviewArgs(a)); } catch {} } console.error('[studio]', ...a); },
    });
    const rec = newRec({ ...p.meta, id: PREVIEW_ID }, {
      source: p.source, body: p.body, enabled: true, preview: true,
      _onLog: onLog, _onStatus: onStatus, _onError: onError, _headerOffset: autoHeader ? -1 : p.bodyLineOffset, _console: pConsole, _restoreGeom: savedGeom, _origId: p.meta.id,
    });
    reg.set(PREVIEW_ID, rec);
    activate();
    const ok = start(rec);
    if (!ok) {
      const err = rec.errors.length ? rec.errors[rec.errors.length - 1].msg : 'Failed to start';
      if (onStatus) { try { onStatus({ running: false, status: 'error', error: err }); } catch {} }
      return { ok: false, error: err };
    }
    if (rec.ctx && typeof rec.ctx.open === 'function') {
      try { rec.ctx.open(); } catch (e) { fail(rec, 'open', e); }
    }
    const running = rec.status === 'running';
    if (onStatus) { try { onStatus({ running, status: rec.status, name: rec.meta.name, id: p.meta.id }); } catch {} }
    return { ok: running, id: p.meta.id, name: rec.meta.name, status: rec.status };
  }

  function startAll() {
    if (started || !ready.done) return; started = true;
    // Only background plugins auto-start when enabled. Session plugins start on Open.
    const go = () => { for (const rec of reg.values()) if (!rec.preview && rec.enabled && rec.status !== 'running' && isBackground(rec)) start(rec); renderSoon(); };
    if (document.documentElement) go(); else document.addEventListener('DOMContentLoaded', go, { once: true });
  }
  function activate() { if (activated) return; activated = true; startAll(); }

  // ---------- Plugins window ----------
  let win = null, tab = 'installed', renderT = 0, storeView = null;
  const toast = t => { const h = host(); if (h) h.toast(t); };
  function hostNotice(kind, title, text, key) {
    try { const n = H && H.notify; if (typeof n === 'function' && n(title, text, null, { kind, key, fallback: () => toast(title + ': ' + text) })) return; } catch {}
    try { toast(title ? title + ': ' + text : text); } catch {}
  }
  let lastMsg = null;
  function setMsg(text, kind) { lastMsg = { text, kind, t: Date.now() }; if (win) renderMsg(); }
  function renderMsg() { const el = win && win.body.querySelector('#plMsg'); if (!el) return; el.hidden = !lastMsg; if (lastMsg) { el.className = 'plmsg ' + (lastMsg.kind || ''); const fmt = host() ? host().fmtTime(lastMsg.t) : ''; el.textContent = lastMsg.text; el.title = fmt; } }
  function renderSoon() { if (!win || !win.isOpen) return; cancelAnimationFrame(renderT); renderT = requestAnimationFrame(render); }
  const CSS = `
.plw,.plw *{box-sizing:border-box}
.plw .pltabs{display:flex;align-items:flex-end;gap:2px;padding:4px 8px 0;border-bottom:1px solid var(--line);background:var(--bg2);flex:none;flex-wrap:wrap;overflow:visible;min-height:0}.plw .pltabs .sp{flex:1;min-width:0}.plw .pltabs button{flex-shrink:0;margin:0;align-self:center;margin-bottom:3px}
.plw .plmsg{padding:3px 8px;font-size:11px;border-bottom:1px solid var(--line2);overflow-wrap:anywhere;flex:none;color:var(--mut)}.plw .plmsg.ok{color:var(--ok)}.plw .plmsg.bad{color:var(--bad)}.plw .plmsg[hidden]{display:none}
.plw .pltab{padding:3px 10px;border:1px solid var(--line);border-bottom:0;background:var(--bg2);cursor:pointer;margin-bottom:-1px;color:var(--mut);user-select:none}
.plw .pltab.sel{background:var(--bg);color:var(--ink);font-weight:700;padding-bottom:4px}
.plw .pltab.dis{cursor:not-allowed;opacity:.55}
.plw .plbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 8px;border-bottom:1px solid var(--line2);flex:none;overflow:visible}
.plw .plbar .hint{color:var(--mut);font-size:11px;min-width:0;overflow-wrap:anywhere}
.plw .pllist{flex:1;min-height:0;overflow:auto;padding:4px 8px 8px;position:relative}
.plw .plrow{border:1px solid var(--line2);padding:4px 8px;margin:4px 0;display:flex;flex-direction:column;gap:3px;min-width:0;background:var(--bg)}
.plw .plrow.off{opacity:.75}
.plw .plhead{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;min-width:0}
.plw .plname{font-weight:700;overflow-wrap:anywhere}.plw .plver,.plw .plauth{color:var(--mut);font-size:11px}
.plw .plbdg{font-size:10px;padding:0 4px;border:1px solid var(--line2);color:var(--mut)}
.plw .plbdg.run{color:var(--ok);border-color:var(--ok)}.plw .plbdg.err{color:var(--bad);border-color:var(--bad)}
.plw .pldesc{overflow-wrap:anywhere;min-width:0;color:var(--mut);font-size:11px}
.plw .placts{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:2px}
.plw .placts .sp{flex:1}
.plw .plerr{color:var(--bad);font-size:11px;overflow-wrap:anywhere;white-space:pre-wrap}
.plw details.pllog summary{cursor:pointer;color:var(--mut);font-size:11px}.plw details.pllog div{font:11px/14px "IBM Plex Mono","Ubuntu Mono",ui-monospace,monospace;color:var(--mut);white-space:pre-wrap;overflow-wrap:anywhere;max-height:120px;overflow:auto}
.plw .plempty{color:var(--mut);padding:12px 4px}
.plw .pldrop{position:absolute;inset:4px;border:2px dashed var(--acc);background:rgba(255,255,255,.85);display:none;align-items:center;justify-content:center;font-weight:700;color:var(--ink);z-index:2;text-align:center;padding:8px}
.plw.dragging .pldrop{display:flex}.plw.dragging{outline:2px dashed var(--acc);outline-offset:-3px}
.plw .plsend[hidden]{display:none!important}
.plw .plsend{gap:4px 8px;padding:6px 8px;border-bottom:0;border-top:1px solid var(--line2);flex-shrink:0;overflow:visible;align-items:center}.plw .plsend .st{color:var(--mut);font-size:11px}.plw .plsend .sp{flex:1;min-width:0}.plw .plsend details{font-size:11px}.plw .plsend summary{cursor:pointer;color:var(--mut)}
.plw .plsend details[open]{flex-basis:100%;order:9}.plw .plsend details label{display:inline-flex;gap:4px;align-items:center;margin:2px 8px 0 0}.plw .plsend input[type=number]{width:52px;flex-shrink:0}
.plw .plupd{margin-left:4px;padding:0 4px;font-size:10px;color:#fff;background:var(--bad);border-radius:6px}
.plw.store .pldrop{display:none!important}
/* Installed: Habbicons-style banner + master / detail */
.plw .plban{display:flex;align-items:center;gap:8px;flex:none;padding:6px 10px;background:#276484;border-bottom:2px solid #1b4a63;color:#fff}
.plw .plban .plbico{flex:none;display:flex}
.plw .plbtxt{display:flex;flex-direction:column;min-width:0;line-height:1.2}
.plw .plbtxt b{font-size:13px;color:#fff}.plw .plbtxt span{font-size:10px;color:#d4e6f0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.plw .plban .sp{flex:1}
.plw .plpill{display:flex;flex-direction:column;align-items:center;min-width:58px;padding:2px 8px;border:1px solid #173f55;border-radius:6px;background:#2f7597;color:#fff;line-height:1.15}
.plw .plpill i{font-style:normal;font-size:9px;color:#d4e6f0}.plw .plpill b{font-size:12px}
.plw .plsearch{width:110px;min-width:60px;height:20px;margin:0 4px 3px 0;align-self:center;flex:0 1 110px}
.plw .plsort{height:20px;line-height:16px;padding:0 4px;margin:0 4px 3px 0;align-self:center;flex:none;font-size:11px;cursor:pointer}
.plw .pllist.plmd-on{padding:0;overflow:hidden;display:flex;flex-direction:column}
.plw .plmd{display:flex;flex:1;min-height:0;gap:6px;padding:6px}
.plw .plmd-empty{flex-direction:column;align-items:center;justify-content:center;gap:6px}
.plw .plside{flex:0 0 196px;min-width:120px;overflow:auto;padding:4px;border:1px solid #b9b9b0;border-radius:6px;background:#c9c9c9;display:flex;flex-direction:column;gap:4px}
.plw .plc{position:relative;display:flex;align-items:center;gap:5px;padding:4px 6px;border:1px solid #bdb8aa;border-radius:6px;background:#f4efe3;cursor:pointer;min-width:0;flex:none}
.plw .plc:hover{background:#faf6ec}
.plw .plc.sel{background:#efd18b;border-color:#a88438}
.plw .plc-grip{flex:none;display:inline-flex;align-items:center;justify-content:center;width:10px;align-self:stretch;margin:-2px -1px -2px -3px;color:#8c8577;font-size:11px;line-height:1;letter-spacing:-2px;cursor:grab;opacity:.55;user-select:none}
.plw .plc:hover .plc-grip,.plw .plc.sel .plc-grip{opacity:1;color:#5f5a4e}
.plw .plc.dragging-row{opacity:.45;cursor:grabbing}
.plw .plc.dragging-row .plc-grip{cursor:grabbing}
.plw .plc.drop-before::before,.plw .plc.drop-after::after{content:'';position:absolute;left:2px;right:2px;height:2px;background:#276484;border-radius:2px;pointer-events:none;z-index:1}
.plw .plc.drop-before::before{top:-3px}
.plw .plc.drop-after::after{bottom:-3px}
.plw .plc.off .plc-i{opacity:.55}
.plw .plc-i,.pld-i{flex:none;display:flex}.plw .plc-i svg,.plw .pld-i svg{display:block}
.plw .plc-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.plw .plc-n{display:flex;align-items:baseline;gap:4px;min-width:0}
.plw .plc-name{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;color:#1b1d1f}
.plw .plc-v{font-size:9px;color:#5f5a4e;flex:none}
.plw .plbar{display:block;height:7px;border:1px solid #2c3a26;border-radius:4px;background:#52626c;position:relative;overflow:hidden}
.plw .plbar.on{background:#5ab846}
.plw .plbar.err{background:#c0503a;border-color:#5a1e12}
.plw .plbar.big{height:12px;flex:1;background:#52626c}
.plw .plbar.big i{display:block;height:100%;background:#5ab846}
.plw .pldetail{flex:1;min-width:0;overflow:auto;padding:6px;border:1px solid #d8cfb8;border-radius:6px;background:#f3ecdc;display:flex;flex-direction:column;gap:6px}
.plw .pld{display:flex;flex-direction:column;gap:6px;min-width:0}
.plw .pld-h{display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid #cdbf9f;border-radius:6px;background:#e8dcc6;min-width:0}
.plw .pld-i svg{width:36px;height:36px}
.plw .pld-ht{flex:1;min-width:0}
.plw .pld-t{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;min-width:0}
.plw .pld-t .plname{font-size:13px;color:#1b1d1f}
.plw .pld-b{display:flex;gap:4px;flex-wrap:wrap;margin-top:2px}
.plw .pld-h .plbdg{background:rgba(255,255,255,.5);border-radius:3px}
.plw .plpill2{flex:none;padding:1px 8px;border-radius:8px;border:1px solid #2c3a26;background:#5ab846;color:#fff;font-weight:700;font-size:10px}
.plw .plpill2.off{background:#52626c;border-color:#2b363d}
.plw .plpill2.err{background:#c0503a;border-color:#5a1e12}
.plw .plpill2.run{background:#3fbf2c;border-color:#1f6a14}
.plw .plpill2.idle{background:#4f8f86;border-color:#2c5f58}
.plw .plpill2.upd{background:#d99a1e;border-color:#7a5312}
.plw .pld-desc{padding:0 2px;overflow-wrap:anywhere;color:#2b2b28}
.plw .pld-prog{display:flex;align-items:center;gap:8px;padding:0 2px}
.plw .pld-ps{font-size:10px;color:#5f5a4e;flex:none}
.plw .pld-a{padding:6px 8px;border:1px solid #cdbf9f;border-radius:6px;background:#e8dcc6}
.plw .pld-a .placts{margin:0}
.plw .pld-a .sp{flex:1}
.plw button.plopen{background:linear-gradient(#4aa63a,#3d8c30);border:1px solid #1f4d18;color:#fff;font-weight:700;padding:1px 14px;min-height:22px;text-shadow:0 1px 0 rgba(0,0,0,.35)}
.plw button.plopen:hover{filter:brightness(1.08)}
.plw button.plopen:disabled{opacity:.5;filter:none}
.plw .plsrc{font-size:11px;align-self:center}
.plw .pld-info{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;padding:4px 8px;border:1px solid #d8cfb8;border-radius:6px;background:#faf6ec;font-size:11px}
.plw .pld-k{color:#5f5a4e}.plw .pld-v{overflow-wrap:anywhere;min-width:0;color:#1b1d1f}
.plw .pld .plerr{padding:4px 8px;border:1px solid #c0503a;border-radius:6px;background:#fbe9e4}
/* Dark window style */
.plw[data-win-style="dark"] .plban{background:#23272e;border-bottom-color:#101216}
.plw[data-win-style="dark"] .plpill{background:#2f343c;border-color:#101216}
.plw[data-win-style="dark"] .plside{background:#1c1f24;border-color:#3a3f47}
.plw[data-win-style="dark"] .plc{background:#2a2e35;border-color:#3f454e}
.plw[data-win-style="dark"] .plc:hover{background:#32373f}
.plw[data-win-style="dark"] .plc.sel{background:#4a4430;border-color:#c9a24a}
.plw[data-win-style="dark"] .plc-grip{color:#7d828c}
.plw[data-win-style="dark"] .plc:hover .plc-grip,.plw[data-win-style="dark"] .plc.sel .plc-grip{color:#c9c4b8}
.plw[data-win-style="dark"] .plc.drop-before::before,.plw[data-win-style="dark"] .plc.drop-after::after{background:#e0b553}
.plw[data-win-style="dark"] .plsort,.plw[data-win-style="dark"] .plsort option{background:#1f2227;color:#ece9df;border-color:#000}
.plw[data-win-style="dark"] .plc-name{color:#ece9df}.plw[data-win-style="dark"] .plc-v{color:#a9a59b}
.plw[data-win-style="dark"] .pldetail{background:#23211d;border-color:#3f3a30}
.plw[data-win-style="dark"] .pld-h,.plw[data-win-style="dark"] .pld-a{background:#2a2e35;border-color:#43403a}
.plw[data-win-style="dark"] .pld-t .plname,.plw[data-win-style="dark"] .pld-desc,.plw[data-win-style="dark"] .pld-v{color:#ece9df}
.plw[data-win-style="dark"] .pld-h .plbdg{background:rgba(0,0,0,.3)}
.plw[data-win-style="dark"] .pld-info{background:#1f2227;border-color:#3f3a30}
.plw[data-win-style="dark"] .pld-k,.plw[data-win-style="dark"] .pld-ps{color:#a9a59b}
.plw[data-win-style="dark"] .pld .plerr{background:#3a2420}
/* v2: scrolling, buttons, status bars, icons */
.plw .pllist.plmd-on > #plRows{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.plw .pllist.plmd-on .plmd{flex:1 1 auto;min-height:0;overflow:hidden}
.plw .plside,.plw .pldetail{min-height:0;overflow-y:auto;overflow-x:hidden}
.plw.store .pllist{overflow-y:auto;overflow-x:hidden}
.plw.store #plRows{min-height:0}
.plw .plstat{display:block;box-sizing:border-box;height:8px;padding:0;border:1px solid #2c3a26;border-radius:4px;background:#52626c;position:relative;overflow:hidden;flex:none}
.plw .plstat.on{background:#5ab846}
.plw .plstat.err{background:#c0503a;border-color:#5a1e12}
.plw .plstat.big{height:12px;flex:1 1 auto}
.plw button.plopen,.plw button.plopen:hover,.plw button.plopen:active,.plw button.plopen:disabled{border-image:none!important;border-style:solid!important;border-width:1px!important;border-color:#1f4d18!important;border-radius:4px!important;background:#3d8c30!important;background-image:linear-gradient(#4aa63a,#3d8c30)!important;color:#fff!important;font-weight:700;padding:1px 14px;min-height:22px;text-shadow:0 1px 0 rgba(0,0,0,.45);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),inset 0 -2px 0 rgba(0,0,0,.18)}
.plw button.plopen:hover{filter:brightness(1.08)}
.plw button.plopen:disabled{opacity:.55;filter:grayscale(.4);color:#eef5ea!important}
.plw .plpill2{color:#fff}
.plw .plic{position:relative;display:inline-flex;align-items:center;justify-content:center;width:var(--s,32px);height:var(--s,32px);flex:none}
.plw .plic .plic-img,.sto .plic .plic-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;image-rendering:pixelated;image-rendering:crisp-edges}
.plw .plic-l,.sto .plic-l{display:flex;align-items:center;justify-content:center;width:100%;height:100%;box-sizing:border-box;border:1px solid #1d1d1d;border-radius:4px;background:var(--t,#4f86a8);background-image:linear-gradient(rgba(255,255,255,.38),rgba(255,255,255,.06) 48%,rgba(0,0,0,.12) 52%,rgba(0,0,0,.22));box-shadow:inset 1px 1px 0 rgba(255,255,255,.55),inset -1px -1px 0 rgba(0,0,0,.3);color:#fff;font-weight:700;line-height:1;text-shadow:0 1px 0 rgba(0,0,0,.55),1px 0 0 rgba(0,0,0,.25);font-family:HabboVolter,Ubuntu,Verdana,sans-serif;-webkit-font-smoothing:none}
.plw[data-win-style="dark"] .plic-l{border-color:#0b0b0b;filter:brightness(.9)}
/* v3: sharp icons (native 1:1 when it fits, smooth downscale only when larger than the box) + compact status tags */
.plw .plic .plic-img,.sto .plic .plic-img{position:static;inset:auto;width:auto;height:auto;max-width:100%;max-height:100%;object-fit:contain;image-rendering:pixelated;image-rendering:crisp-edges;flex:none}
.plw .plic .plic-img.plic-down,.sto .plic .plic-img.plic-down{image-rendering:auto}
.plw .plic:has(> img.plic-img) > .plic-l,.plw .plic:has(> img.plic-img) > svg{display:none}
.sto .plic:has(> img.plic-img) > .plic-l{display:none}
.plw .plc-i .plic{--s:40px!important}
.plw .pld-i .plic{--s:52px!important}
.plw .pltag{display:inline-flex;align-items:center;gap:4px;align-self:flex-start;height:13px;padding:0 6px 0 4px;border:1px solid #2f6b24;border-radius:7px;background:#e3f2dc;color:#2a5a1f;font-size:9px;font-weight:700;line-height:11px;white-space:nowrap}
.plw .pltag i{width:6px;height:6px;border-radius:50%;background:#5ab846;border:1px solid #2c6b20;box-sizing:border-box}
.plw .pltag.run i{background:#3fd12a;border-color:#1f7a14;box-shadow:0 0 0 2px rgba(63,209,42,.35)}
.plw .pltag.idle{border-color:#4f8f86;background:#e2f1ef;color:#2c5f58}
.plw .pltag.idle i{background:transparent;border:2px solid #3f9a8c}
.plw .pltag.off{border-color:#8c979d;background:#e6e8e8;color:#4d5960}
.plw .pltag.off i{background:#8c979d;border-color:#5b666c}
.plw .pltag.err{border-color:#8a3322;background:#f8dfd9;color:#8a2f1d}
.plw .pltag.err i{background:#c0503a;border-color:#7a2a1a}
.plw[data-win-style="dark"] .pltag{background:#23301f;border-color:#4f8f3f;color:#a9e29a}
.plw[data-win-style="dark"] .pltag.off{background:#2a2d31;border-color:#5b636b;color:#b3b8bd}
.plw[data-win-style="dark"] .pltag.err{background:#3a2420;border-color:#b0553f;color:#f0a08e}
.plw[data-win-style="dark"] .pltag.run i{background:#5cf04a;border-color:#2a9a1c;box-shadow:0 0 0 2px rgba(92,240,74,.3)}
.plw[data-win-style="dark"] .pltag.idle{background:#1f2d2c;border-color:#4f8f86;color:#9fd6cd}
.plw[data-win-style="dark"] .pltag.idle i{background:transparent;border-color:#5fb8aa}
`;
  function ensureWin() {
    if (win) return win;
    const h = host(); if (!h) return null;
    if (!h.root.getElementById('hkPlugCss')) { const st = document.createElement('style'); st.id = 'hkPlugCss'; st.textContent = CSS; h.root.appendChild(st); }
    win = h.makeWindow({ title: 'Plugins', key: 'plugins', width: 640, height: 460, minWidth: 420, minHeight: 260, cls: 'plw', popOut: false });
    win.el.id = 'plwin';
    win.body.innerHTML = `<div class="plban"><span class="plbico plic" style="--s:48px" data-hab="habbo-window-manager-com/icons_toolbar_inventory_normal">${BANNER_ICON}</span><div class="plbtxt"><b>Plugins</b><span>Installed tools &amp; add-ons</span></div><span class="sp"></span><span class="plpill"><i>Installed</i><b id="plNInst">0</b></span><span class="plpill"><i>Enabled</i><b id="plNAct">0</b></span></div>
      <div class="pltabs"><span class="pltab sel" data-tab="installed">Installed</span><span class="pltab" data-tab="store">Store<b class="plupd" hidden></b></span><span class="sp"></span><select id="plSort" class="plsort" title="Sort installed plugins" aria-label="Sort installed plugins"><option value="custom">Custom</option><option value="az">A - Z</option><option value="za">Z - A</option></select><input type="search" id="plSearch" class="plsearch" placeholder="Search"><button type="button" id="plImport" class="go" title="Choose a .js, .habplugin or .hook file, or drop one on this window">+ Import</button><input type="file" id="plFile" accept=".js,.habplugin,.hook,text/javascript" hidden></div>
      <div class="plmsg" id="plMsg" hidden></div>
      <div class="pllist" id="plList"><div class="pldrop">Drop to install the plugin</div><div id="plRows"></div></div>
      <div class="plbar plsend" id="plSend"><span class="st"></span><span class="sp"></span><details><summary title="Rate limits for plugin sending">Limits</summary><label>Per plugin/s <input type="number" min="1" max="50" data-l="perPlugin"></label><label>Burst <input type="number" min="1" max="50" data-l="burst"></label><label>All plugins/s <input type="number" min="1" max="50" data-l="global"></label><label>Min gap ms <input type="number" min="0" max="2000" data-l="floorMs"></label></details><button type="button" class="danger" data-a="stop" title="Stop all plugin sending (:hookstop)">Stop all</button><button type="button" data-a="resume" hidden>Resume</button></div>`;
    fillIcons(win.body);
    renderMsg();
    const $ = sel => win.body.querySelector(sel);
    $('#plImport').onclick = () => $('#plFile').click();
    $('#plSort').value = plSort;
    $('#plSort').onchange = ev => { const v = ev.target.value; if (!VALID_SORTS.has(v)) return; plSort = v; savePlSort(); render(); };
    $('#plSearch').oninput = ev => { plQuery = ev.target.value; render(); };
    $('#plSend').addEventListener('click', ev => { const b = ev.target.closest('button[data-a]'); if (!b) return; if (b.dataset.a === 'stop') { abortAll('stopped by you', true); hostNotice('warn', 'Plugins', 'Sending stopped (Resume on the Stop chip)', 'stop:' + Date.now()); } else resume(); render(); });
    $('#plSend').addEventListener('change', ev => { const i = ev.target.closest('input[data-l]'); if (i) setLimits({ [i.dataset.l]: i.value }); });
    $('#plFile').onchange = async ev => { const f = ev.target.files[0]; ev.target.value = ''; try { await importFile(f); } catch {} render(); };
    win.body.querySelector('.pltabs').addEventListener('click', ev => { const t = ev.target.closest('.pltab'); if (!t || t.classList.contains('dis')) return; tab = t.dataset.tab; render(); });
    // drag and drop anywhere on the window
    let depth = 0;
    const hasFiles = ev => ev.dataTransfer && [...(ev.dataTransfer.types || [])].includes('Files');
    win.el.addEventListener('dragenter', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); depth++; win.el.classList.add('dragging'); });
    win.el.addEventListener('dragover', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; });
    win.el.addEventListener('dragleave', ev => { if (!hasFiles(ev)) return; if (--depth <= 0) { depth = 0; win.el.classList.remove('dragging'); } });
    win.el.addEventListener('drop', async ev => {
      if (!hasFiles(ev)) return; ev.preventDefault(); ev.stopPropagation(); depth = 0; win.el.classList.remove('dragging');
      for (const f of [...ev.dataTransfer.files]) { try { await importFile(f); } catch {} }
      render();
    });
    $('#plRows').addEventListener('click', async ev => {
      const b = ev.target.closest('[data-act]');
      if (!b) { const c = ev.target.closest('[data-sel]'); if (c) { selId = c.dataset.sel; render(); } return; }
      if (b.dataset.act === 'toggle') return;
      const row = b.closest('[data-id]'), id = row ? row.dataset.id : null, act = b.dataset.act;
      if (act === 'src') return;
      if (act === 'gostore') { tab = 'store'; render(); }
      else if (act === 'update') { const se = storeEntry(id); if (se) Promise.resolve(globalThis.__habboStore.install(se.e)).catch(() => {}).then(() => render()); }
      else if (act === 'open') { if (!open(id)) toast('This plugin has no window to open'); }
      else if (act === 'remove') { try { await remove(id); } catch (e) { toast(e.message); } }
      else if (act === 'retry') { await setEnabled(id, true); const r = reg.get(id); if (r && !isBackground(r)) open(id); }
      render();
    });
    let dragPluginId = null, dropTarget = null;
    const clearDrop = () => {
      if (dropTarget && dropTarget.el) dropTarget.el.classList.remove('drop-before', 'drop-after');
      dropTarget = null;
    };
    const clearDrag = () => {
      clearDrop();
      dragPluginId = null;
      for (const el of $('#plRows').querySelectorAll('.plc.dragging-row')) el.classList.remove('dragging-row');
    };
    $('#plRows').addEventListener('dragstart', ev => {
      const card = ev.target && ev.target.closest ? ev.target.closest('.plc[data-id]') : null;
      if (!card) return;
      if (ev.target && ev.target.closest && ev.target.closest('button, input, select, textarea, a, label')) { ev.preventDefault(); return; }
      dragPluginId = card.dataset.id;
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = 'move';
        try { ev.dataTransfer.setData('text/plain', dragPluginId); } catch {}
      }
      requestAnimationFrame(() => { if (dragPluginId === card.dataset.id && card.isConnected) card.classList.add('dragging-row'); });
    });
    $('#plRows').addEventListener('dragover', ev => {
      if (!dragPluginId) return;
      const card = ev.target && ev.target.closest ? ev.target.closest('.plc[data-id]') : null;
      if (!card) {
        if (ev.target && ev.target.closest && ev.target.closest('.plside')) {
          ev.preventDefault();
          if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
        }
        return;
      }
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      if (card.dataset.id === dragPluginId) { clearDrop(); return; }
      const rect = card.getBoundingClientRect();
      const after = ev.clientY >= rect.top + rect.height / 2;
      if (!dropTarget || dropTarget.el !== card || dropTarget.after !== after) {
        clearDrop();
        card.classList.add(after ? 'drop-after' : 'drop-before');
        dropTarget = { el: card, id: card.dataset.id, after };
      }
    });
    $('#plRows').addEventListener('dragleave', ev => {
      if (!dragPluginId) return;
      const side = ev.target && ev.target.classList && ev.target.classList.contains('plside') ? ev.target : null;
      if (side && (!ev.relatedTarget || !side.contains(ev.relatedTarget))) clearDrop();
    });
    $('#plRows').addEventListener('drop', ev => {
      if (!dragPluginId) return;
      ev.preventDefault();
      ev.stopPropagation();
      let targetId = dropTarget ? dropTarget.id : null;
      let after = dropTarget ? dropTarget.after : false;
      if (!targetId) {
        const card = ev.target && ev.target.closest ? ev.target.closest('.plc[data-id]') : null;
        if (card && card.dataset.id !== dragPluginId) {
          targetId = card.dataset.id;
          const rect = card.getBoundingClientRect();
          after = ev.clientY >= rect.top + rect.height / 2;
        }
      }
      const fromId = dragPluginId;
      clearDrag();
      if (targetId && targetId !== fromId) reorderPlugin(fromId, targetId, after);
    });
    $('#plRows').addEventListener('dragend', () => { clearDrag(); });
    $('#plRows').addEventListener('change', async ev => {
      const g = ev.target.closest('input[data-act=send]');
      if (g) { const id = g.closest('[data-id]').dataset.id; if (g.checked) { g.checked = false; const r = reg.get(id); if (r && await ensureGrant(r)) g.checked = true; } else { grants[id] = { ...(grants[id] || {}), send: false }; await saveGrants(); const r = reg.get(id); if (r && r.ctx) for (const j of [...r.ctx.jobs]) j.abort('send permission removed'); } render(); return; }
      const c = ev.target.closest('input[data-act=toggle]'); if (!c) return;
      const id = c.closest('[data-id]').dataset.id; await setEnabled(id, c.checked); render();
    });
    win.onResize = null;
    return win;
  }
  // ---------- plugin icons: custom icon > mapped Habbo bitmap (cut from the client's .hab bundles at runtime) > letter button ----------
  const ICON_MAX = 64 * 1024;
  function safeIcon(v) {
    v = String(v || '').trim(); if (!v) return null;
    const d = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,]/i.exec(v);
    if (d) { const b64 = /;base64,/i.test(v); const n = b64 ? Math.floor((v.length - v.indexOf(',') - 1) * 3 / 4) : v.length; return n <= ICON_MAX && v.length <= ICON_MAX * 1.4 + 64 ? v : null; }
    if (/^https:\/\/[^\s"'<>\\]+$/i.test(v) && v.length <= 2048) return v;
    return null;
  }
  const HAB_ICONS = {
    buildtools: ['habbo-window-manager-com', 'icons_toolbar_builder_normal'],
    chatlog: ['habbo-friend-bar-com', 'icon_messenger_png'],
    floortools: ['habbo-window-manager-com', 'floor_plan_editor_logo'],
    presets: ['habbo-window-manager-com', 'bottom_bar_wired_menu'],
    'click-tool': ['habbo-window-manager-com', 'habbo_cursor_link_png'],
    clicktool: ['habbo-window-manager-com', 'habbo_cursor_link_png'],
    'plant-manager': ['habbo-window-manager-com', 'reward_track_tasks_habboween2026_plant_mnstr'],
    plantmanager: ['habbo-window-manager-com', 'reward_track_tasks_habboween2026_plant_mnstr'],
    'visited-room-tracker': ['habbo-room-object-visualization-lib', 'variablefx_icon_eye'],
    visitedroomtracker: ['habbo-room-object-visualization-lib', 'variablefx_icon_eye'],
    'visited-rooms': ['habbo-room-object-visualization-lib', 'variablefx_icon_eye'],
    'event-sender': ['habbo-friend-list-com', 'room_invite_png'],
    eventsender: ['habbo-friend-list-com', 'room_invite_png'],
    'user-adder': ['habbo-window-manager-com', 'friend_bar_all_friends'],
    useradder: ['habbo-window-manager-com', 'friend_bar_all_friends'],
    'furni-search': ['habbo-window-manager-com', 'bottom_bar_shop'],
    furnisearch: ['habbo-window-manager-com', 'bottom_bar_shop'],
    'furni-finder': ['habbo-window-manager-com', 'bottom_bar_shop'],
    furnifinder: ['habbo-window-manager-com', 'bottom_bar_shop'],
  };
  // Furni icons straight from Habbo's furni image server (loaded at runtime, kept in memory only).
  const FURNI_ICONS = { 'stack-dropper': 'tile_stackmagic', stackdropper: 'tile_stackmagic' };
  const furniImgs = new Map();
  function u8ToDataUrl(u8, mime = 'image/png') {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return 'data:' + mime + ';base64,' + btoa(s);
  }
  function furniIcon(cls) {
    if (furniImgs.has(cls)) return furniImgs.get(cls);
    const p = (async () => {
      const HE = globalThis.__habboHabEdit;
      const fImpl = (HE && typeof HE.realFetch === 'function') ? HE.realFetch : fetch;
      const A = globalThis.__habboHabAssets;
      // Use already-loaded furnidata revision synchronously if available, otherwise try the known revision first
      // so we never block icon display on downloading the entire multi-MB furnidata_json.
      const meta = A && typeof A.furniMeta === 'function' ? A.furniMeta(cls) : null;
      let rev = (meta && meta.revision) || 70084;
      const fetchIcon = r => fImpl('https://images.habbo.com/dcr/hof_furni/' + r + '/' + cls + '_icon.png', { cache: 'force-cache', credentials: 'omit' });
      let res = await fetchIcon(rev);
      if (!res.ok && A && typeof A.ensureFurnidata === 'function') {
        try {
          await A.ensureFurnidata();
          const pk = A.furniPack ? await A.furniPack(cls) : null;
          if (pk && pk.revision && String(pk.revision) !== String(rev)) {
            rev = pk.revision;
            res = await fetchIcon(rev);
          }
        } catch {}
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const url = u8ToDataUrl(new Uint8Array(await res.arrayBuffer()), 'image/png');
      p.url = url;
      return url;
    })().catch(() => { furniImgs.delete(cls); return null; });
    furniImgs.set(cls, p);
    return p;
  }
  const habBundles = new Map(), habImgs = new Map();
  function habBundleUrl(bundle) {
    const H = globalThis.__habboHook || {};
    const base = H.themeHabUrl || (H.launcherUrl ? new URL('../generated/habbo-window-manager-com.hab', H.launcherUrl).toString() : null);
    return base ? base.replace(/[^\/]*$/, bundle + '.hab') : null;
  }
  function habBitmap(bundle, sym) {
    const key = bundle + '/' + sym;
    if (habImgs.has(key)) return habImgs.get(key);
    const p = (async () => {
      const HAB = globalThis.__habboHab; if (!HAB) throw new Error('no hab reader');
      const url = habBundleUrl(bundle); if (!url) throw new Error('client asset address unknown');
      const HE = globalThis.__habboHabEdit;
      let hab;
      if (HE && typeof HE.original === 'function') {
        hab = await HE.original(bundle, url);
      } else {
        if (!habBundles.has(bundle)) habBundles.set(bundle, (async () => {
          const fImpl = (HE && typeof HE.realFetch === 'function') ? HE.realFetch : fetch;
          const res = await fImpl(url, { cache: 'force-cache', credentials: 'omit' }); if (!res.ok) throw new Error('HTTP ' + res.status);
          return HAB.read(new Uint8Array(await res.arrayBuffer()));
        })().catch(e => { habBundles.delete(bundle); throw e; }));
        hab = await habBundles.get(bundle);
      }
      const f = hab.files.get(sym); if (!f) throw new Error('missing ' + key);
      const bytes = await HAB.ensure(f);
      const dataUrl = u8ToDataUrl(bytes, 'image/png');
      p.url = dataUrl;
      return dataUrl;
    })().catch(() => { habImgs.delete(key); return null; });
    habImgs.set(key, p);
    return p;
  }
  const LETTER_TINTS = ['#4f86a8', '#5a9a45', '#c08a2e', '#a8574a', '#7a6aa8', '#3f8f8a', '#b0668a', '#6f7f3f'];
  function letterIcon(name, size) {
    const ch = (String(name || '?').trim().match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();
    const tint = LETTER_TINTS[(ch.codePointAt(0) || 0) % LETTER_TINTS.length];
    return '<span class="plic-l" style="--t:' + tint + ';font-size:' + Math.round(size * 0.56) + 'px">' + esc(ch) + '</span>';
  }
  // opts: { id, name, icon (custom), size }
  function iconHtml(o) {
    const size = o.size || 32, id = String(o.id || '').toLowerCase();
    const custom = safeIcon(o.icon);
    let inner = letterIcon(o.name || id, size), attr = '';
    if (custom) inner += '<img class="plic-img" src="' + esc(custom) + '" alt="" draggable="false">';
    else if (FURNI_ICONS[id]) { const k = FURNI_ICONS[id]; const got = furniImgs.get(k); attr = ' data-furni="' + k + '"'; if (got && got.url) inner += '<img class="plic-img" src="' + got.url + '" alt="" draggable="false">'; }
    else if (HAB_ICONS[id]) { const [b, s] = HAB_ICONS[id]; const k = b + '/' + s; const got = habImgs.get(k); attr = ' data-hab="' + k + '"'; if (got && got.url) inner += '<img class="plic-img" src="' + got.url + '" alt="" draggable="false">'; }
    return '<span class="plic" style="--s:' + size + 'px"' + attr + '>' + inner + '</span>';
  }
  function fitIcon(img) { const box = img.parentElement; if (!box) return; const bw = box.clientWidth || 40, bh = box.clientHeight || 40; img.classList.toggle('plic-down', img.naturalWidth > bw || img.naturalHeight > bh); }
  function watchIcon(im) { const fit = () => fitIcon(im); if (im.complete && im.naturalWidth) fit(); else im.addEventListener('load', fit); }
  function putIcon(y, url) { const im = document.createElement('img'); im.className = 'plic-img'; im.alt = ''; im.draggable = false; im.dataset.w = '1'; im.addEventListener('error', () => im.remove()); watchIcon(im); im.src = url; y.appendChild(im); }
  // Swap in Habbo bitmaps once loaded (non-blocking); re-renders use the cached data URL directly.
  function fillIcons(scope, retry = 0) {
    if (!scope) return;
    for (const img of scope.querySelectorAll('img.plic-img:not([data-w])')) { img.dataset.w = '1'; watchIcon(img); const drop = () => img.remove(); img.addEventListener('error', drop); }
    const habEls = [...scope.querySelectorAll('.plic[data-hab]')].filter(el => !el.querySelector('img.plic-img'));
    if (habEls.length) {
      if (!habBundleUrl('habbo-window-manager-com')) {
        if (retry < 30) setTimeout(() => { if (scope.isConnected) fillIcons(scope, retry + 1); }, 500);
      } else {
        const seen = new Set();
        for (const el of habEls) {
          const k = el.dataset.hab, [b, s] = k.split('/');
          const p = habBitmap(b, s);
          if (el.dataset.habAlt) { const [b2, s2] = el.dataset.habAlt.split('/'); p.then(u => u || habBitmap(b2, s2)).then(u => { if (u && el.isConnected && !el.querySelector('img.plic-img')) putIcon(el, u); }); }
          if (seen.has(k)) continue;
          seen.add(k);
          p.then(url => { if (!url) return;
            for (const y of (scope.getRootNode ? scope.getRootNode() : scope).querySelectorAll('.plic[data-hab="' + k + '"]')) if (!y.querySelector('img.plic-img')) putIcon(y, url);
          });
        }
      }
    }
    const furniSeen = new Set();
    for (const el of scope.querySelectorAll('.plic[data-furni]')) {
      if (el.querySelector('img.plic-img')) continue;
      const k = el.dataset.furni;
      if (furniSeen.has(k)) continue;
      furniSeen.add(k);
      const p = furniIcon(k);
      p.then(url => { if (!url) return;
        for (const y of (scope.getRootNode ? scope.getRootNode() : scope).querySelectorAll('.plic[data-furni="' + k + '"]')) if (!y.querySelector('img.plic-img')) putIcon(y, url);
      });
    }
  }
  globalThis.__habboPluginIcons = { iconHtml, fillIcons, safeIcon, habBitmap, furniIcon, map: HAB_ICONS };

  // ---------- Installed: Habbicons-style master / detail ----------
  let selId = null, plQuery = '';
  const SORT_KEY = 'habboHook.pluginSort', ORDER_KEY = 'habboHook.pluginOrder';
  const VALID_SORTS = new Set(['custom', 'az', 'za']);
  let plSort = (() => { try { const v = JSON.parse(localStorage.getItem(SORT_KEY) || 'null'); return VALID_SORTS.has(v) ? v : 'custom'; } catch { return 'custom'; } })();
  let plOrder = (() => { try { const v = JSON.parse(localStorage.getItem(ORDER_KEY) || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string' && x) : []; } catch { return []; } })();
  const savePlSort = () => { try { localStorage.setItem(SORT_KEY, JSON.stringify(plSort)); } catch {} };
  const savePlOrder = () => { try { localStorage.setItem(ORDER_KEY, JSON.stringify(plOrder)); } catch {} };
  const cmpNameAsc = (a, b) => a.meta.name.localeCompare(b.meta.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
  const cmpNameDesc = (a, b) => b.meta.name.localeCompare(a.meta.name, undefined, { sensitivity: 'base' }) || b.id.localeCompare(a.id);
  const cmpDefault = (a, b) => (b.builtin - a.builtin) || cmpNameAsc(a, b);
  function syncPlOrder(all) {
    const byId = new Map(all.map(r => [r.id, r]));
    const seen = new Set(), next = [];
    for (const id of plOrder) {
      if (byId.has(id) && !seen.has(id)) { seen.add(id); next.push(id); }
    }
    const rest = all.filter(r => !seen.has(r.id)).sort(cmpDefault);
    for (const r of rest) next.push(r.id);
    if (ready.done && (next.length !== plOrder.length || next.some((id, i) => plOrder[i] !== id))) {
      plOrder = next;
      savePlOrder();
    }
    return next.map(id => byId.get(id)).filter(Boolean);
  }
  function sortPlugins(all) {
    if (plSort === 'az') return all.slice().sort(cmpNameAsc);
    if (plSort === 'za') return all.slice().sort(cmpNameDesc);
    return syncPlOrder(all);
  }
  function reorderPlugin(fromId, toId, after) {
    const all = [...reg.values()].filter(r => !r.preview);
    const order = sortPlugins(all).map(r => r.id);
    const fromIdx = order.indexOf(fromId);
    if (fromIdx < 0) return;
    order.splice(fromIdx, 1);
    const toIdx = order.indexOf(toId);
    if (toIdx < 0) return;
    order.splice(after ? toIdx + 1 : toIdx, 0, fromId);
    plOrder = order;
    savePlOrder();
    if (plSort !== 'custom') { plSort = 'custom'; savePlSort(); }
    const side = win && win.body.querySelector('.plside');
    const scrollTop = side ? side.scrollTop : 0;
    render();
    const nextSide = win && win.body.querySelector('.plside');
    if (nextSide) nextSide.scrollTop = scrollTop;
  }
  const plSvg = (inner, fill) => '<svg viewBox="0 0 16 16" width="28" height="28" shape-rendering="crispEdges" aria-hidden="true">' + inner.replace(/F/g, fill) + '</svg>';
  const PL_ICONS = {
    tools: '<path d="M10 1h3l2 2v3l-2-1-2 2 5 5-2 2-5-5-2 2 1 2H5L3 11V8l4-4-1-2z" fill="F"/><path d="M2 14l3-3 1 1-3 3z" fill="F"/>',
    camera: '<path d="M1 4h4l1-2h4l1 2h4v10H1z" fill="F"/><rect x="5" y="6" width="6" height="6" fill="#fff"/><rect x="6" y="7" width="4" height="4" fill="F"/>',
    eye: '<path d="M1 8c2-4 5-5 7-5s5 1 7 5c-2 4-5 5-7 5s-5-1-7-5z" fill="F"/><rect x="6" y="6" width="4" height="4" fill="#fff"/><rect x="7" y="7" width="2" height="2" fill="F"/>',
    tv: '<rect x="1" y="3" width="14" height="10" fill="F"/><rect x="3" y="5" width="7" height="6" fill="#fff"/><rect x="11" y="5" width="2" height="2" fill="#fff"/><rect x="11" y="9" width="2" height="2" fill="#fff"/>',
    palette: '<path d="M8 1a7 7 0 1 0 0 14c2 0 1-2 2-3s4 1 5-2A7 7 0 0 0 8 1z" fill="F"/><rect x="4" y="4" width="2" height="2" fill="#fff"/><rect x="8" y="3" width="2" height="2" fill="#fff"/><rect x="3" y="8" width="2" height="2" fill="#fff"/>',
    box: '<path d="M8 1l7 3v8l-7 3-7-3V4z" fill="F"/><path d="M8 1l7 3-7 3-7-3z" fill="#fff" fill-opacity=".45"/><path d="M7 7h2v8H7z" fill="#fff" fill-opacity=".3"/>',
    chat: '<path d="M1 2h14v9H7l-4 3v-3H1z" fill="F"/><rect x="4" y="5" width="8" height="1" fill="#fff"/><rect x="4" y="7" width="6" height="1" fill="#fff"/>',
    user: '<rect x="5" y="1" width="6" height="6" fill="F"/><path d="M2 15v-3c0-2 3-3 6-3s6 1 6 3v3z" fill="F"/>',
    room: '<path d="M2 6l6-4 6 4v8H2z" fill="F"/><rect x="6" y="9" width="4" height="5" fill="#fff"/>',
    send: '<path d="M1 8l14-6-4 13-3-5z" fill="F"/>',
    puzzle: '<path d="M2 3h4a2 2 0 1 1 4 0h4v4a2 2 0 1 0 0 4v4H2v-4a2 2 0 1 0 0-4z" fill="F"/>',
  };
  const PL_ICON_COLORS = { tools: '#6b7a86', camera: '#3f7fa6', eye: '#4a8f3c', tv: '#7a4fa3', palette: '#c0642c', box: '#a8752c', chat: '#2f7f8f', user: '#b0557a', room: '#5b6fb0', send: '#3d8c30', puzzle: '#6f6a5e' };
  function pluginIcon(r) {
    const s = (r.id + ' ' + (r.meta.name || '')).toLowerCase();
    const k = /tool|build|floor|annot|hook-tools/.test(s) ? 'tools' : /camera|shot|screen|photo/.test(s) ? 'camera' : /radar|track|visit|eye|watch/.test(s) ? 'eye'
      : /doom|tv|game|ception/.test(s) ? 'tv' : /kit|theme|style|preset|palette|colou?r/.test(s) ? 'palette' : /furni|plant|stack|package|inventory|box/.test(s) ? 'box'
      : /chat|log/.test(s) ? 'chat' : /user|friend|adder/.test(s) ? 'user' : /room|click/.test(s) ? 'room' : /send|sender|event|packet/.test(s) ? 'send' : 'puzzle';
    return plSvg(PL_ICONS[k], PL_ICON_COLORS[k]);
  }
  const BANNER_ICON = '<svg viewBox="0 0 32 32" width="34" height="34" shape-rendering="crispEdges" aria-hidden="true"><path d="M16 2l13 6v16l-13 6-13-6V8z" fill="#f2c14e" stroke="#7a5312" stroke-width="1.5"/><path d="M16 2l13 6-13 6-13-6z" fill="#ffe08a"/><path d="M16 14v16" stroke="#7a5312"/><path d="M12 5l13 6v4l-13-6z" fill="#ffffff" fill-opacity=".35"/></svg>';
  function storeEntry(id) {
    try { const S = globalThis.__habboStore, reg = S && S.state && S.state.reg; const e = reg && reg.plugins.find(p => p.id === id); return e ? { e, kind: S.stateOf(e).kind } : null; } catch { return null; }
  }
  const isActive = r => r.enabled && r.status === 'running';
  function iconOf(r) {
    if (r.meta && r.meta.icon) return r.meta.icon;
    try { const S = globalThis.__habboStore, reg = S && S.state && S.state.reg; const e = reg && reg.plugins.find(p => p.id === r.id); return e && e.icon || null; } catch { return null; }
  }
  function installedHtml() {
    const all = sortPlugins([...reg.values()].filter(r => !r.preview));
    const q = plQuery.trim().toLowerCase();
    const recs = q ? all.filter(r => (r.meta.name + ' ' + r.id + ' ' + (r.meta.author || '') + ' ' + (r.meta.description || '')).toLowerCase().includes(q)) : all;
    if (!all.length) return '<div class="plmd plmd-empty"><div class="plempty">No plugins installed.</div><button type="button" data-act="gostore" class="go">Store</button></div>';
    if (!recs.some(r => r.id === selId)) selId = (recs[0] || all[0]).id;
    const fmt = t => { const h = host(); return h ? h.fmtTime(t) : new Date(t).toLocaleTimeString(); };
    const cards = recs.map(r => '<div class="plc' + (r.id === selId ? ' sel' : '') + (r.enabled ? '' : ' off') + '" draggable="true" data-id="' + esc(r.id) + '" data-sel="' + esc(r.id) + '" title="' + esc(r.meta.name) + '">' +
      '<span class="plc-grip" title="Drag to reorder" aria-hidden="true">&#8942;&#8942;</span>' +
      '<span class="plc-i">' + iconHtml({ id: r.id, name: r.meta.name, icon: iconOf(r), size: 40 }) + '</span><span class="plc-t"><span class="plc-n"><span class="plc-name">' + esc(r.meta.name) + '</span><span class="plc-v">v' + esc(r.meta.version) + '</span></span>' +
      (st => '<span class="pltag ' + st[1] + '"><i></i>' + st[0] + '</span>')(r.status === 'error' && r.enabled ? ['Error', 'err'] : !r.enabled ? ['Off', 'off'] : r.status === 'running' ? ['Running', 'run'] : ['Enabled', 'idle']) + '</span></div>').join('') || '<div class="plempty">No matches.</div>';
    const r = reg.get(selId);
    let detail = '';
    if (r) {
      const se = r.builtin ? null : storeEntry(r.id);
      const upd = se && se.kind === 'update';
      const state = r.status === 'error' && r.enabled ? ['Error', 'err'] : !r.enabled ? ['Disabled', 'off'] : upd ? ['Update available', 'upd'] : r.status === 'running' ? ['Running', 'run'] : ['Enabled', 'idle'];
      const last = r.errors[r.errors.length - 1];
      const openTip = isBackground(r) ? "Open this plugin's window" : 'Open and start this plugin (closes = stops)';
      const perms = (r.meta.permissions || []).slice();
      const info = [['ID', r.id], ['File', r.file || (r.builtin ? 'Built-in' : '—')], ['Runs', isBackground(r) ? 'Background' : 'While open'], ['Permissions', perms.length ? perms.join(', ') : 'None']];
      if (r.meta.sends && r.meta.sends.length) info.push(['Sends', r.meta.sends.join(', ')]);
      if (r.installedAt && !r.builtin) info.push(['Installed', new Date(r.installedAt).toLocaleDateString()]);
      detail = '<div class="pld" data-id="' + esc(r.id) + '">' +
        '<div class="pld-h"><span class="pld-i">' + iconHtml({ id: r.id, name: r.meta.name, icon: iconOf(r), size: 52 }) + '</span><div class="pld-ht"><div class="pld-t"><span class="plname">' + esc(r.meta.name) + '</span><span class="plver">v' + esc(r.meta.version) + '</span><span class="plauth">by ' + esc(r.meta.author) + '</span></div>' +
        '<div class="pld-b"><span class="plbdg">API ' + esc(r.meta.api || 1) + '</span>' + (r.builtin ? '<span class="plbdg">built-in</span>' : '') + (r.meta.background ? '<span class="plbdg" title="Runs while Enabled, even with its window closed">background</span>' : '') + '</div></div>' +
        '<span class="plpill2 ' + state[1] + '">' + state[0] + '</span></div>' +
        (r.meta.description ? '<div class="pld-desc">' + esc(r.meta.description) + '</div>' : '') +
        '<div class="pld-a"><div class="placts">' +
          (canOpen(r) ? '<button type="button" class="plopen" data-act="open"' + (r.enabled ? '' : ' disabled') + ' title="' + esc(r.enabled ? openTip : 'Enable the plugin to open it') + '">Open</button>' : '') +
          '<span class="sp"></span><label class="mtd"><input type="checkbox" data-act="toggle"' + (r.enabled ? ' checked' : '') + '>Enabled</label>' +
          (wantsSend(r) ? '<label class="mtd" title="' + esc(sendTitle(r)) + '"><input type="checkbox" data-act="send"' + (grants[r.id] && grants[r.id].send ? ' checked' : '') + '>Can send</label>' + (r.sent ? '<span class="plver" title="Packets sent this session">' + r.sent + ' sent</span>' : '') : '') +
          (r.status === 'error' && r.enabled ? '<button type="button" data-act="retry">Retry</button>' : '') +
          (upd ? '<button type="button" class="go" data-act="update" title="' + esc('Update to ' + se.e.version) + '">Update</button>' : '') +
          (se && se.e.source ? '<a class="plsrc" href="' + esc(se.e.source) + '" target="_blank" rel="noopener noreferrer" data-act="src" title="' + esc(se.e.source) + '">Source</a>' : '') +
          (r.builtin ? '' : '<button type="button" data-act="remove" class="danger">Remove</button>') +
        '</div></div>' +
        (last ? '<div class="plerr" title="' + esc(last.stack || '') + '">' + r.errorCount + ' error' + (r.errorCount === 1 ? '' : 's') + ' · last at ' + esc(fmt(last.t)) + ' in ' + esc(last.where) + ': ' + esc(last.msg) + (r.stoppedReason && r.status === 'error' ? ' (' + esc(r.stoppedReason) + ')' : '') + '</div>' : '') +
        '<div class="pld-info">' + info.map(([k, v]) => '<span class="pld-k">' + esc(k) + '</span><span class="pld-v">' + esc(v) + '</span>').join('') + '</div>' +
        (r.log.length ? '<details class="pllog"><summary>Log (' + r.log.length + ')</summary><div>' + r.log.slice(-20).map(l => esc(fmt(l.t) + '  ' + l.line)).join('\n') + '</div></details>' : '') +
      '</div>';
    }
    return '<div class="plmd"><div class="plside">' + cards + '</div><div class="pldetail">' + detail + '</div></div>';
  }

  const wantsSend = r => (r.meta.permissions || []).includes('send') || !!grants[r.id];
  const sendTitle = r => 'Lets this plugin send packets to the hotel' + (r.meta.sends && r.meta.sends.length ? ': ' + r.meta.sends.join(', ') : ' (any packet)');
  function render() {
    if (!win) return;
    const sb = win.body.querySelector('#plSend');
    if (sb) { sb.querySelector('[data-a=stop]').hidden = stopped || !jobs.size; sb.querySelector('[data-a=resume]').hidden = !stopped; sb.hidden = !(stopped || jobs.size); sb.querySelector('.st').textContent = stopped ? 'Sending stopped' : jobs.size ? jobs.size + ' running' : ''; for (const i of sb.querySelectorAll('input[data-l]')) if (document.activeElement !== i) i.value = limits[i.dataset.l]; }
    for (const t of win.body.querySelectorAll('.pltab')) t.classList.toggle('sel', t.dataset.tab === tab);
    const rows = win.body.querySelector('#plRows');
    win.el.classList.toggle('store', tab === 'store');
    const upd = win.body.querySelector('.plupd'), n = storeView && storeView.updates ? storeView.updates() : 0;
    if (upd) { upd.hidden = !n; upd.textContent = n ? String(n) : ''; }
    const allRecs = [...reg.values()].filter(r => !r.preview);
    const ni = win.body.querySelector('#plNInst'), na = win.body.querySelector('#plNAct');
    if (ni) ni.textContent = String(allRecs.length);
    if (na) na.textContent = String(allRecs.filter(r => r.enabled).length);
    const qs = win.body.querySelector('#plSearch'); if (qs) qs.hidden = tab === 'store';
    const so = win.body.querySelector('#plSort'); if (so) { so.hidden = tab === 'store'; if (so.value !== plSort) so.value = plSort; }
    try { win.el.dataset.winStyle = (JSON.parse(localStorage.getItem('habboHook.settings') || '{}') || {}).windowStyle || 'default'; } catch { win.el.dataset.winStyle = 'default'; }
    const listEl = win.body.querySelector('#plList'); if (listEl) listEl.classList.toggle('plmd-on', tab !== 'store');
    if (tab === 'store') { if (storeView) storeView(rows); else rows.innerHTML = '<div class="plempty">Store unavailable.</div>'; fillIcons(rows); return; }
    rows.innerHTML = installedHtml(); fillIcons(rows); return;
    const recs = [...reg.values()].filter(r => !r.preview).sort((a, b) => (b.builtin - a.builtin) || a.meta.name.localeCompare(b.meta.name));
    if (!recs.length) { rows.innerHTML = '<div class="plempty">No plugins yet.</div>'; return; }
    const fmt = t => { const h = host(); return h ? h.fmtTime(t) : new Date(t).toLocaleTimeString(); };
    rows.innerHTML = recs.map(r => {
      const st = !r.enabled ? '<span class="plbdg">off</span>' : r.status === 'running' ? '<span class="plbdg run">running</span>' : r.status === 'error' ? '<span class="plbdg err">error</span>' : '<span class="plbdg">ready</span>';
      const last = r.errors[r.errors.length - 1];
      const openTip = isBackground(r) ? 'Open this plugin\'s window' : 'Open and start this plugin (closes = stops)';
      return `<div class="plrow${r.enabled ? '' : ' off'}" data-id="${esc(r.id)}">
        <div class="plhead"><span class="plname">${esc(r.meta.name)}</span><span class="plver">v${esc(r.meta.version)}</span><span class="plauth">by ${esc(r.meta.author)}</span>${r.builtin ? '<span class="plbdg">built-in</span>' : ''}${r.meta.background ? '<span class="plbdg" title="Runs while Enabled, even with its window closed">background</span>' : ''}${st}</div>
        ${r.meta.description ? `<div class="pldesc">${esc(r.meta.description)}</div>` : ''}
        ${last ? `<div class="plerr" title="${esc(last.stack || '')}">${r.errorCount} error${r.errorCount === 1 ? '' : 's'} · last at ${esc(fmt(last.t))} in ${esc(last.where)}: ${esc(last.msg)}${r.stoppedReason && r.status === 'error' ? ' (' + esc(r.stoppedReason) + ')' : ''}</div>` : ''}
        ${r.log.length ? `<details class="pllog"><summary>Log (${r.log.length})</summary><div>${r.log.slice(-20).map(l => esc(fmt(l.t) + '  ' + l.line)).join('\n')}</div></details>` : ''}
        <div class="placts"><label class="mtd"><input type="checkbox" data-act="toggle"${r.enabled ? ' checked' : ''}>Enabled</label>${wantsSend(r) ? `<label class="mtd" title="${esc(sendTitle(r))}"><input type="checkbox" data-act="send"${grants[r.id] && grants[r.id].send ? ' checked' : ''}>Can send</label>${r.sent ? `<span class="plver" title="Packets sent this session">${r.sent} sent</span>` : ''}` : ''}<span class="sp"></span>
          ${r.status === 'error' && r.enabled ? '<button type="button" data-act="retry">Retry</button>' : ''}
          ${canOpen(r) ? `<button type="button" data-act="open"${r.enabled ? '' : ' disabled'} title="${esc(r.enabled ? openTip : 'Enable the plugin to open it')}">Open</button>` : ''}
          ${r.builtin ? '' : '<button type="button" data-act="remove" class="danger">Remove</button>'}</div>
      </div>`;
    }).join('');
  }
  async function openWindow(which) {
    const w = ensureWin(); if (!w) return null;
    if (which === 'store' || which === 'installed') tab = which;
    activate(); w.show(); await whenReady; render(); return w;
  }

  const api = {
    stopAll: () => abortAll('stopped by you', true), resume, get stopped() { return stopped; }, get jobs() { return [...jobs].map(j => ({ plugin: j.rec.id, label: j.label, progress: j.progress })); },
    limits: () => ({ ...limits }), setLimits,
    commandsAvailable: cmdsAvailable,
    openWindow, ready: whenReady, parsePlugin, toSource, packHook, runPreview, stopPreview, previewStatus, importText, importFile, installText, grantSend, setEnabled, remove, open, registerBuiltin, _def,
    list: () => [...reg.values()].filter(r => !r.preview).map(r => ({ id: r.id, name: r.meta.name, version: r.meta.version, author: r.meta.author, description: r.meta.description, builtin: r.builtin, enabled: r.enabled, status: r.status, loadedVia: r.loadedVia, errorCount: r.errorCount, errors: r.errors.map(e => ({ ...e })), log: r.log.map(l => ({ ...l })), hasOpen: r.hasOpen, background: isBackground(r), canOpen: canOpen(r), icon: (r.meta && r.meta.icon) || null, stoppedReason: r.stoppedReason, permissions: (r.meta.permissions || []).slice(), sends: (r.meta.sends || []).slice(), canSend: !!(grants[r.id] && grants[r.id].send), sent: r.sent || 0 })),
    get window() { return win; },
    setStoreView(fn) { storeView = typeof fn === 'function' ? fn : null; renderSoon(); },
    rerender: () => renderSoon(),
    get tab() { return tab; },
    hostNotice,
    get active() { return activated; },
    activate,
    API_VERSION,
    clientUI: Object.freeze({ restoreAll: () => CUI.restoreEverything(), get active() { return CUI.count; } }),
  };
  Object.defineProperty(api, '_def', { value: _def, enumerable: false });
  globalThis.__habboPlugins = Object.freeze(api);
})();
