(() => {
  if (globalThis.__habboState) return;
  const H = globalThis.__habboHook, D = globalThis.__habboDecode || (typeof require !== 'undefined' ? require('../data/decode.js') : null);
  const SUM = globalThis.__habboSummary || null;
  const listeners = new Set();
  const room = { id: null, name: null, ownerId: null, ownerName: null, visit: 0, enteredAt: null, users: new Map() };
  const self = { id: null, name: null, figure: null, index: null, gender: null, respectTotal: null, respectLeft: null, petRespectLeft: null };
  const friends = new Map();
  const roomInfo = new Map();
  let pendingWhisperTo = [];

  const emit = (type, data) => { for (const f of [...listeners]) { try { f(type, data); } catch (e) { console.debug('[habbo-hook] state listener error', e); } } };
  const names = () => (H && H.names) || globalThis.__HABBO_NAMES || { in: {}, out: {} };
  const nameOf = (dir, h) => { const t = (names()[dir] || {})[h]; return t && t.n || null; };
  const rdr = u8 => D.tokenReader(u8);

  // ---- exact port of the client chat parser (128/beautified ~line 94803) ----
  function parseChat(u8) {
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let o = 0;
    const left = () => u8.length - o;
    const I = () => { if (left() < 4) throw new Error('eof'); const x = v.getInt32(o); o += 4; return x; };
    const B = () => { if (left() < 1) throw new Error('eof'); return u8[o++] !== 0; };
    const S = () => { if (left() < 2) throw new Error('eof'); const n = v.getUint16(o); o += 2; if (left() < n) throw new Error('eof'); const s = new TextDecoder().decode(u8.subarray(o, o + n)); o += n; return s; };
    const m = { index: I(), text: S(), gesture: I(), styleId: I(), links: [], trackingId: -1, receiverIndex: -1, bubbleWidth: -1, hideUsername: false, location: null };
    const n = I(); if (n < 0 || n > 100) throw new Error('bad link count');
    for (let k = 0; k < n; k++) m.links.push([S(), S(), B()]);
    m.trackingId = I();
    if (left()) m.receiverIndex = I();
    if (left()) m.bubbleWidth = I();
    if (left()) m.hideUsername = B();
    if (left() >= 8) { const x = I(), y = I(), more = left() >= 4; if (more) I(); if (!more || x !== -1 || y !== -1) m.location = { x, y }; }
    return m;
  }
  const WIRED_STYLE = s => s === 34 || s === 253 || (s >= 200 && s <= 252) || (s >= 130 && s <= 133);
  const BOT_STYLE = s => s === 2 || s === 30 || s === 31 || s === 33;
  function classifyChat(m) {
    if (WIRED_STYLE(m.styleId)) return { wired: true, why: 'style ' + m.styleId };
    if (m.index < 0) return { wired: true, why: 'no speaker (index ' + m.index + ')' };
    if (m.hideUsername) return { wired: true, why: 'hidden name' };
    if (m.location) return { wired: true, why: 'fixed bubble position' };
    return { wired: false, why: '' };
  }

  function user(index) { return room.users.get(Number(index)) || null; }
  function userName(index) {
    const u = user(index); if (u) return u.name;
    if (self.index != null && Number(index) === self.index) return self.name;
    return null;
  }
  function snapshotRoom() { return { id: room.id, name: room.name, ownerId: room.ownerId, ownerName: room.ownerName, visit: room.visit, enteredAt: room.enteredAt, userCount: room.users.size }; }
  // ---- per-visit packet buffer (C6) ----
  const SNAP = new Set(['OpenConnection', 'RoomReady', 'RoomEntryInfo', 'HeightMap', 'FloorHeightMap', 'HeightMapUpdate', 'Objects', 'ObjectAdd', 'ObjectRemove',
    'ObjectUpdate', 'ObjectDataUpdate', 'ObjectsDataUpdate', 'SlideObjectBundle', 'WiredMovements', 'FurniRecolorUpdate', 'Items', 'ItemAdd',
    'ItemRemove', 'ItemUpdate', 'ItemDataUpdate', 'WiredPermissions', 'YouAreController', 'YouAreNotController', 'YouAreOwner', 'Users', 'UserRemove', 'GetGuestRoomResult']);
  const INV = new Set(['FurniList', 'FurniListAddOrUpdate', 'FurniListRemove', 'FurniListRemoveMultiple', 'FurniListInvalidate']);
  const SNAP_CAP = 30000, INV_CAP = 400;
  let snap = [], inv = [];
  function keep(e, n) {
    const r = { seq: e.seq, t: e.t, dir: e.dir, h: e.h, name: n, data: e.data };
    if (SNAP.has(n)) {
      if (n === 'OpenConnection' || n === 'RoomReady') { if (!snap.length || snap[0].name !== 'OpenConnection' || n === 'OpenConnection') snap = []; }
      snap.push(r); if (snap.length > SNAP_CAP) snap.splice(1, snap.length - SNAP_CAP);
    } else if (INV.has(n)) {
      if (n === 'FurniList') { try { if (new DataView(e.data.buffer, e.data.byteOffset, e.data.byteLength).getInt32(4) === 0) inv = []; } catch {} }
      inv.push(r); if (inv.length > INV_CAP) inv.splice(0, inv.length - INV_CAP);
    }
  }
  function snapshot(names) {
    const want = names ? new Set([].concat(names)) : null;
    return [...snap, ...inv].filter(r => !want || want.has(r.name)).sort((a, b) => a.seq - b.seq).map(r => ({ ...r, data: r.data.slice() }));
  }
  function enter(id) {
    id = Number(id);
    if (room.id === id && room.enteredAt && Date.now() - room.enteredAt < 4000) return;
    room.users.clear(); self.index = null;
    room.id = id; room.visit++; room.enteredAt = Date.now();
    const c = roomInfo.get(id) || {}; room.name = c.name || null; room.ownerId = c.ownerId ?? null; room.ownerName = c.ownerName || null;
    emit('room', snapshotRoom());
  }
  function leave() {
    if (room.id == null) return;
    room.users.clear(); self.index = null; room.id = null; room.name = null; room.ownerId = null; room.ownerName = null; room.enteredAt = null;
    emit('room', snapshotRoom());
  }

  const IN = {
    OpenConnection(u8) { enter(rdr(u8).rd('i')); },
    RoomReady(u8) { const { rd } = rdr(u8); rd('s'); enter(rd('i')); },
    RoomEntryInfo(u8) { enter(rdr(u8).rd('i')); },
    RoomForward() {},
    CloseConnection() { leave(); snap = []; },
    GetGuestRoomResult(u8) {
      const { rd } = rdr(u8); const enterRoom = rd('B'), id = rd('i'), name = rd('s'), ownerId = rd('i'), ownerName = rd('s');
      roomInfo.set(id, { name, ownerId, ownerName }); if (roomInfo.size > 300) roomInfo.delete(roomInfo.keys().next().value);
      if (room.id === id || (enterRoom && room.id == null)) {
        if (room.id == null) enter(id);
        const changed = room.name !== name || room.ownerName !== ownerName;
        room.name = name; room.ownerId = ownerId; room.ownerName = ownerName;
        if (changed) emit('room', snapshotRoom());
      }
    },
    Users(u8) {
      if (!SUM || !SUM.parseUsers) return;
      const res = SUM.parseUsers(u8), added = [];
      for (const u of res.users) {
        const r = { index: u.index, id: u.id, name: u.name, figure: u.figure, motto: u.motto, type: u.type, kind: u.type === 2 ? 'pet' : (u.type === 3 || u.type === 4) ? 'bot' : 'user',
          gender: u.gender ? String(u.gender).toUpperCase() : null, petTypeId: u.petTypeId != null ? u.petTypeId : null, ownerId: u.ownerId != null ? u.ownerId : null, ownerName: u.ownerName || null, x: u.x, y: u.y, z: Number(u.z), dir: u.dir, headDir: u.dir, idle: false };
        room.users.set(u.index, r); added.push(r);
        if (u.type === 1 && self.id != null && u.id === self.id) self.index = u.index;
        if (u.type === 1 && self.id == null && self.name && u.name === self.name) { self.index = u.index; self.id = u.id; }
      }
      if (added.length) emit('users', { added, removed: [] });
    },
    UserRemove(u8) { const idx = Number.parseInt(rdr(u8).rd('s'), 10); const u = room.users.get(idx); if (u) { room.users.delete(idx); emit('users', { added: [], removed: [u] }); } },
    UserChange(u8) {
      const { rd } = rdr(u8); const idx = rd('i'), figure = rd('s'), gender = String(rd('s') || '').toUpperCase(); const motto = rd('s');
      const u = idx === -1 ? (self.index != null ? room.users.get(self.index) : null) : room.users.get(idx);
      if (idx === -1) { self.figure = figure; if (gender) self.gender = gender; }
      if (u) { u.figure = figure; u.motto = motto; if (gender) u.gender = gender; emit('users', { added: [], removed: [], changed: [u] }); }
    },
    UserObject(u8) {
      const { rd } = rdr(u8); self.id = rd('i'); self.name = rd('s'); self.figure = rd('s');
      try { self.gender = String(rd('s') || '').toUpperCase() || null; rd('s'); rd('s'); rd('B'); self.respectTotal = rd('i'); self.respectLeft = rd('i'); self.petRespectLeft = rd('i'); } catch {}
      emit('self', { ...self });
    },
    FigureUpdate(u8) { const { rd } = rdr(u8); self.figure = rd('s'); self.gender = String(rd('s') || '').toUpperCase() || self.gender; const u = self.index != null && room.users.get(self.index); if (u) { u.figure = self.figure; u.gender = self.gender; } emit('self', { ...self }); },
    RespectNotification(u8) { const { rd } = rdr(u8); const id = rd('i'), total = rd('i'); if (self.id != null && id === self.id) { self.respectTotal = total; emit('self', { ...self }); } },
    UserUpdate(u8) {
      const { rd } = rdr(u8); const n = rd('i'), moved = [];
      for (let k = 0; k < n; k++) {
        const idx = rd('i'), x = rd('i'), y = rd('i'), z = Number(rd('s')), headDir = rd('i'), dir = rd('i'); rd('i'); const status = rd('s'); rd('i');
        const u = room.users.get(idx); if (!u) continue;
        const mv = /(?:^|\/)mv (-?\d+),(-?\d+),([-\d.]+)/.exec(status);
        u.x = x; u.y = y; u.z = z; u.dir = dir; u.headDir = headDir; u.status = status; u.to = mv ? { x: +mv[1], y: +mv[2], z: +mv[3] } : null;
        moved.push({ ...u });
      }
      if (moved.length) emit('move', moved);
    },
    Sleep(u8) { const { rd } = rdr(u8); const idx = rd('i'), idle = rd('B'); const u = room.users.get(idx); if (u && u.idle !== idle) { u.idle = idle; emit('users', { added: [], removed: [], changed: [{ ...u }] }); } },
    FriendListFragment(u8) {
      const { rd } = rdr(u8); rd('i'); const frag = rd('i'), n = rd('i'); if (frag === 0) friends.clear();
      for (let k = 0; k < n; k++) { const f = readFriend(rd); friends.set(f.id, f); }
      emit('friends', { all: true });
    },
    FriendListUpdate(u8) {
      const { rd } = rdr(u8); const nc = rd('i'); for (let k = 0; k < nc; k++) { rd('i'); rd('s'); }
      const n = rd('i'), changed = [], removed = [];
      for (let k = 0; k < n; k++) { const type = rd('i'); if (type === -1) { const id = rd('i'); const f = friends.get(id); if (f) { friends.delete(id); removed.push({ ...f }); } } else { const f = readFriend(rd); friends.set(f.id, f); changed.push({ ...f }); } }
      if (changed.length || removed.length) emit('friends', { changed, removed });
    },
  };
  function readFriend(rd) {
    const f = { id: rd('i'), name: rd('s'), gender: rd('i') === 1 ? 'F' : 'M', online: rd('B'), followingAllowed: rd('B'), figure: rd('s'), categoryId: rd('i'), motto: rd('s') };
    rd('s'); rd('s'); rd('B'); rd('B'); rd('B'); f.relationship = rd('u');
    return f;
  }
  let ownTexts = [];
  const rememberOwn = text => { ownTexts.push({ text, t: Date.now() }); if (ownTexts.length > 10) ownTexts.shift(); };
  function learnSelf(u8) {
    if (self.index != null || !ownTexts.length) return;
    try {
      const m = parseChat(u8), now = Date.now(); ownTexts = ownTexts.filter(o => now - o.t < 10000);
      const i = ownTexts.findIndex(o => o.text === m.text); if (i < 0 || m.index < 0) return;
      ownTexts.splice(i, 1); self.index = m.index;
      const u = room.users.get(m.index); if (u && u.kind === 'user') { if (self.id == null) self.id = u.id; if (!self.name) self.name = u.name; }
      emit('self', { ...self });
    } catch {}
  }
  IN.Chat = IN.Shout = IN.Whisper = learnSelf;
  const OUT = {
    Chat(u8) { try { rememberOwn(rdr(u8).rd('s')); } catch {} },
    Shout(u8) { try { rememberOwn(rdr(u8).rd('s')); } catch {} },
    Whisper(u8) { try { const s = rdr(u8).rd('s'); const sp = s.indexOf(' '); if (sp > 0) { rememberOwn(s.slice(sp + 1)); pendingWhisperTo.push({ to: s.slice(0, sp), text: s.slice(sp + 1), t: Date.now() }); if (pendingWhisperTo.length > 20) pendingWhisperTo.shift(); } } catch {} },
  };
  function takeWhisperTarget(text) {
    const now = Date.now(); pendingWhisperTo = pendingWhisperTo.filter(p => now - p.t < 15000);
    const i = pendingWhisperTo.findIndex(p => p.text === text); if (i < 0) return null;
    return pendingWhisperTo.splice(i, 1)[0].to;
  }

  function onEntry(e) {
    const n = nameOf(e.dir, e.h); if (!n) return;
    if (e.dir === 'in' && e.by && e.by !== 'server') return;   // injected packets change only the client's view, not the tracked state
    if (e.dir === 'in') keep(e, n);
    const fn = (e.dir === 'in' ? IN : OUT)[n]; if (!fn) return;
    try { fn(e.data); } catch (err) { console.debug('[habbo-hook] state: could not read ' + e.dir + ' ' + n, err && err.message); }
  }
  if (H && H.subscribe) H.subscribe(onEntry);

  const api = {
    room: () => snapshotRoom(),
    users: () => [...room.users.values()].map(u => ({ ...u })),
    user: idx => { const u = user(idx); return u ? { ...u } : null; },
    userName, self: () => ({ ...self }), isSelf: idx => self.index != null && Number(idx) === self.index,
    roomInfo: id => roomInfo.get(Number(id)) || null,
    friends: () => [...friends.values()].map(f => ({ ...f })), friend: id => { const f = friends.get(Number(id)); return f ? { ...f } : null; },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    nameOf, parseChat, classifyChat, WIRED_STYLE, BOT_STYLE, takeWhisperTarget, snapshot,
    _feed: onEntry, _reset() { snap = []; inv = []; room.users.clear(); room.id = null; room.name = null; room.visit = 0; roomInfo.clear(); self.id = self.name = self.index = null; friends.clear(); },
  };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboState = api;
})();
