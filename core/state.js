(() => {
  if (globalThis.__habboState) return;
  const H = globalThis.__habboHook, D = globalThis.__habboDecode || (typeof require !== 'undefined' ? require('../data/decode.js') : null);
  const SUM = globalThis.__habboSummary || null;
  const listeners = new Set();
  const room = { id: null, name: null, ownerId: null, ownerName: null, visit: 0, enteredAt: null, objectsLoaded: false, users: new Map() };
  const self = { id: null, name: null, figure: null, index: null, gender: null, respectTotal: null, respectLeft: null, petRespectLeft: null };
  const friends = new Map();
  const roomInfo = new Map();
  const floorItems = new Map();
  const wallItems = new Map();
  const roomOwners = new Map();
  const variableFx = { furni: new Map(), user: new Map() };
  const variableFxConfigs = new Map();
  let pendingWhisperTo = [];

  // Fallback furnidata cache used only when ui/habassets.js is not present (e.g. standalone/tests).
  let fdP = null;
  const fdFloorById = new Map(), fdWallById = new Map(), fdById = new Map(), fdByClass = new Map();
  function furniMeta(typeIdOrClass, wall) {
    if (typeIdOrClass == null) return null;
    const HA = globalThis.__habboHabAssets;
    if (HA && typeof HA.furniMeta === 'function') return HA.furniMeta(typeIdOrClass, wall);
    let rec = null;
    if (typeof typeIdOrClass === 'number' || /^\d+$/.test(String(typeIdOrClass))) {
      const id = +typeIdOrClass;
      rec = wall === true
        ? (fdWallById.get(id) || fdFloorById.get(id) || fdById.get(id))
        : (fdFloorById.get(id) || fdWallById.get(id) || fdById.get(id));
    } else {
      const raw = String(typeIdOrClass).replace(/^f:/, '');
      const base = raw.split('*')[0];
      rec = fdByClass.get(raw) || fdByClass.get(base) || null;
      if (!rec && base) {
        const low = raw.toLowerCase(), lowBase = base.toLowerCase();
        for (const r of fdByClass.values()) {
          const cn = r.classname.toLowerCase();
          if (cn === low || cn.split('*')[0] === lowBase) { rec = r; break; }
        }
      }
    }
    return rec ? { ...rec } : null;
  }
  function ensureFurnidata() {
    const HA = globalThis.__habboHabAssets;
    if (HA && typeof HA.ensureFurnidata === 'function') return HA.ensureFurnidata();
    if (fdById.size) return Promise.resolve({ byId: fdById, byClass: fdByClass });
    if (fdP) return fdP;
    if (typeof fetch !== 'function') return Promise.resolve({ byId: fdById, byClass: fdByClass });
    const origin = (typeof location !== 'undefined' && location && location.origin && location.origin !== 'null') ? location.origin : 'https://www.habbo.com';
    fdP = (async () => {
      const r = await fetch(origin + '/gamedata/furnidata_json/1', { credentials: 'omit', cache: 'force-cache' });
      if (!r.ok) throw new Error('furnidata HTTP ' + r.status);
      const j = await r.json();
      const ingest = (arr, wallish) => {
        if (!arr) return;
        for (const it of arr) {
          if (!it || it.id == null || !it.classname) continue;
          const rec = {
            id: +it.id,
            classname: String(it.classname),
            name: it.name || it.classname,
            revision: it.revision != null ? String(it.revision) : null,
            xdim: +it.xdim || 1,
            ydim: +it.ydim || 1,
            bcOfferId: it.bcofferid != null ? +it.bcofferid : -1,
            wall: !!wallish,
          };
          (wallish ? fdWallById : fdFloorById).set(rec.id, rec);
          if (!fdById.has(rec.id)) fdById.set(rec.id, rec);
          fdByClass.set(rec.classname, rec);
        }
      };
      ingest(j.roomitemtypes && j.roomitemtypes.furnitype, false);
      ingest(j.wallitemtypes && j.wallitemtypes.furnitype, true);
      return { byId: fdById, byClass: fdByClass };
    })();
    return fdP.catch(e => { fdP = null; throw e; });
  }

  // ---- Habbo wire parsers (build 140) ----
  function readNumId(r) {
    const p = r.p;
    try {
      const raw = r.s(true);
      const n = Number.parseInt(String(raw).split('\t')[0], 10);
      if (Number.isSafeInteger(n) && n !== 0) return n;
    } catch {}
    r.p = p;
    try {
      const n = r.i();
      if (Number.isSafeInteger(n) && n !== 0) return n;
    } catch {}
    r.p = p;
    return null;
  }

  function readStuff(r) {
    const cat = r.i();
    const type = cat & 255;
    const flags = cat & 0xff00;
    const st = { type, flags, state: '' };
    const count = (max = 5000) => {
      const n = r.i();
      if (n < 0 || n > max) throw new Error('bad stuff count ' + n);
      return n;
    };
    switch (type) {
      case 0:
        st.state = r.s(true);
        break;
      case 1: {
        const n = count();
        const map = {};
        for (let k = 0; k < n; k++) { const key = r.s(true); map[key] = r.s(true); }
        st.map = map;
        st.state = map.state != null ? String(map.state) : '';
        break;
      }
      case 2: {
        const n = count();
        const arr = [];
        for (let k = 0; k < n; k++) arr.push(r.s(true));
        st.arr = arr;
        st.state = arr.length ? String(arr[0]) : '';
        break;
      }
      case 3:
        st.state = r.s(true);
        st.result = r.i();
        break;
      case 4:
        st.state = '';
        break;
      case 5: {
        const n = count();
        const ints = [];
        for (let k = 0; k < n; k++) ints.push(r.i());
        st.ints = ints;
        st.state = ints.length ? String(ints[0]) : '';
        break;
      }
      case 6: {
        st.state = r.s(true);
        st.scoreType = r.i();
        st.clearType = r.i();
        const n = count();
        const entries = [];
        for (let k = 0; k < n; k++) {
          const score = r.i();
          const m = count(1000);
          const users = [];
          for (let j = 0; j < m; j++) users.push(r.s(true));
          entries.push({ score, users });
        }
        st.entries = entries;
        break;
      }
      case 7:
        st.state = r.s(true);
        st.hits = r.i();
        st.target = r.i();
        break;
      default:
        throw new Error('unknown stuff type ' + type);
    }
    if (flags & 256) {
      st.uniqueSerial = r.i();
      st.uniqueSize = r.i();
    }
    st.state = st.state == null ? '' : String(st.state);
    return st;
  }

  function cloneStuff(st) {
    if (!st) return null;
    const out = { ...st };
    if (st.map) out.map = { ...st.map };
    if (st.arr) out.arr = st.arr.slice();
    if (st.ints) out.ints = st.ints.slice();
    if (st.entries) out.entries = st.entries.map(e => ({ score: e.score, users: e.users.slice() }));
    return out;
  }

  function readFloorItem(r, owners) {
    const id = r.i();
    const typeId = r.i();
    const x = r.i();
    const y = r.i();
    const dir = ((r.i() % 8) + 8) % 8;
    const zRaw = parseFloat(r.s(true));
    const z = Number.isFinite(zRaw) ? zRaw : 0;
    const hRaw = parseFloat(r.s(true));
    const h = Number.isFinite(hRaw) ? hRaw : 0;
    const extra = r.i();
    const stuff = readStuff(r);
    const expires = r.i();
    const usage = r.i();
    const ownerId = r.i();
    let staticClass = null;
    if (typeId < 0) staticClass = r.s(true);
    const ownerName = (owners && owners.get(ownerId)) || roomOwners.get(ownerId) || null;
    return { id, typeId, x, y, dir, z, h, extra, state: stuff.state, stuff, expires, usage, ownerId, ownerName, staticClass };
  }

  function wallParse(loc) {
    const m = /:w=(-?\d+),(-?\d+)\s+l=(-?\d+),(-?\d+)\s+([lr])/i.exec(String(loc || ''));
    return m ? { wx: +m[1], wy: +m[2], lx: +m[3], ly: +m[4], side: m[5].toLowerCase() } : null;
  }

  function readWallItem(r, owners) {
    const id = readNumId(r);
    const typeId = r.i();
    const loc = r.s(true);
    const state = r.s(true);
    const expires = r.i();
    const usage = r.i();
    const ownerId = r.i();
    const ownerName = (owners && owners.get(ownerId)) || roomOwners.get(ownerId) || null;
    return { id, typeId, loc, pos: wallParse(loc), state, expires, usage, ownerId, ownerName };
  }

  function cloneFloorItem(it) {
    const meta = furniMeta(it.typeId, false) || (it.staticClass ? furniMeta(it.staticClass, false) : null);
    const out = {
      id: it.id, typeId: it.typeId, x: it.x, y: it.y, dir: it.dir, z: it.z, h: it.h,
      extra: it.extra, state: it.state, stuff: cloneStuff(it.stuff),
      expires: it.expires, usage: it.usage, ownerId: it.ownerId, ownerName: it.ownerName,
    };
    if (it.staticClass != null) out.staticClass = it.staticClass;
    if (meta) { out.classname = meta.classname; out.name = meta.name; }
    return out;
  }

  function cloneWallItem(it) {
    const meta = furniMeta(it.typeId, true);
    const out = {
      id: it.id, typeId: it.typeId, loc: it.loc, pos: it.pos ? { ...it.pos } : null,
      state: it.state, expires: it.expires, usage: it.usage, ownerId: it.ownerId, ownerName: it.ownerName,
    };
    if (meta) { out.classname = meta.classname; out.name = meta.name; }
    return out;
  }

  function cloneFxEntry(e) {
    return {
      key: e.key, kind: e.kind, entityId: e.entityId, configId: e.configId, variableId: e.variableId,
      value: e.value, minVal: e.minVal, maxVal: e.maxVal,
      extra: e.extra ? { ...e.extra } : {}, updatedAt: e.updatedAt,
    };
  }

  function parseVariableFxStatusWithMode(r, conditionalBounds) {
    const pktInit = r.B();
    const count = r.i();
    if (count < 0 || count > 20000) throw new RangeError('bad VariableFxStatus count ' + count);
    const entries = [];
    for (let k = 0; k < count; k++) {
      const key = r.s(true);
      const isInit = r.B();
      const isUser = r.B();
      const entityId = r.i();
      const value = Number(r.l());
      const hasBounds = r.B();
      let minVal = null, maxVal = null;
      if (!conditionalBounds || hasBounds) {
        minVal = Number(r.l());
        maxVal = Number(r.l());
      }
      const extraCount = r.i();
      if (extraCount < 0 || extraCount > 1000) throw new RangeError('bad extraCount ' + extraCount);
      const extra = {};
      for (let j = 0; j < extraCount; j++) {
        const ek = r.s(true);
        const ev = r.s(true);
        extra[ek] = ev;
      }
      const sep = key.indexOf('|');
      const configId = sep >= 0 ? Number.parseInt(key.slice(0, sep), 10) : 0;
      const variableId = sep >= 0 ? key.slice(sep + 1) : key;
      entries.push({ key, configId, variableId, isInit: pktInit || isInit, isUser, entityId, value, minVal, maxVal, extra });
    }
    return { entries, left: r.left };
  }

  function clearRoomData() {
    room.users.clear();
    floorItems.clear();
    wallItems.clear();
    roomOwners.clear();
    variableFx.furni.clear();
    variableFx.user.clear();
    variableFxConfigs.clear();
    room.objectsLoaded = false;
  }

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
  function snapshotRoom() { return { id: room.id, name: room.name, ownerId: room.ownerId, ownerName: room.ownerName, visit: room.visit, enteredAt: room.enteredAt, objectsLoaded: !!room.objectsLoaded, userCount: room.users.size }; }
  // ---- per-visit packet buffer (C6) ----
  const BOOT = new Set([
    'OpenConnection', 'RoomReady', 'RoomEntryInfo', 'FloorHeightMap', 'HeightMap',
    'RoomEntryTile', 'RoomVisualizationSettings', 'Objects', 'Items',
    'YouAreController', 'YouAreNotController', 'YouAreOwner', 'WiredPermissions', 'GetGuestRoomResult',
  ]);
  const SESSION_BOOT = new Set(['BuildersClubSubscriptionStatus', 'UserObject']);
  const SNAP = new Set([
    'HeightMapUpdate', 'ObjectAdd', 'ObjectRemove', 'ObjectRemoveMultiple',
    'ObjectUpdate', 'ObjectDataUpdate', 'ObjectsDataUpdate', 'SlideObjectBundle', 'WiredMovements', 'FurniRecolorUpdate',
    'ItemAdd', 'ItemRemove', 'ItemUpdate', 'ItemDataUpdate',
    'VariableFxStatus', 'VariableFxStatusRemoved', 'VariableFxConfigs', 'VariableFxConfigsRemoved',
    'Users', 'UserRemove',
  ]);
  const INV = new Set(['FurniList', 'FurniListAddOrUpdate', 'FurniListRemove', 'FurniListRemoveMultiple', 'FurniListInvalidate']);
  const SNAP_CAP = 30000, INV_CAP = 400;
  let snap = [], inv = [];
  const boot = new Map();
  const sessionBoot = new Map();
  function packetRoomId(name, data) {
    try {
      const { rd } = rdr(data);
      if (name === 'OpenConnection') return rd('i');
      if (name === 'RoomReady') { rd('s'); return rd('i'); }
    } catch {}
    return null;
  }
  function keep(e, n) {
    const r = { seq: e.seq, t: e.t, dir: e.dir, h: e.h, name: n, data: e.data };
    if (SESSION_BOOT.has(n)) {
      sessionBoot.set(n, r);
    } else if (BOOT.has(n)) {
      if (n === 'OpenConnection') {
        snap = []; boot.clear();
      } else if (n === 'RoomReady') {
        const oc = boot.get('OpenConnection');
        const ocId = oc ? packetRoomId('OpenConnection', oc.data) : null;
        const rrId = packetRoomId('RoomReady', e.data);
        if (boot.has('RoomReady') || boot.has('FloorHeightMap') || boot.has('Objects') || (oc && ocId != null && rrId != null && ocId !== rrId)) {
          snap = []; boot.clear();
        }
      } else if (n === 'YouAreController') {
        boot.delete('YouAreNotController');
      } else if (n === 'YouAreNotController') {
        boot.delete('YouAreController');
      }
      boot.set(n, r);
    } else if (SNAP.has(n)) {
      snap.push(r); if (snap.length > SNAP_CAP) snap.splice(0, snap.length - SNAP_CAP);
    } else if (INV.has(n)) {
      if (n === 'FurniList') { try { if (new DataView(e.data.buffer, e.data.byteOffset, e.data.byteLength).getInt32(4) === 0) inv = []; } catch {} }
      inv.push(r); if (inv.length > INV_CAP) inv.splice(0, inv.length - INV_CAP);
    }
  }
  function snapshot(names) {
    const want = names ? new Set([].concat(names)) : null;
    const seen = new Set();
    const out = [];
    for (const r of [...sessionBoot.values(), ...boot.values(), ...snap, ...inv]) {
      if (seen.has(r.seq)) continue;
      seen.add(r.seq);
      if (want && !want.has(r.name)) continue;
      out.push(r);
    }
    return out.sort((a, b) => a.seq - b.seq).map(r => ({ ...r, data: r.data.slice() }));
  }
  function enter(id, force) {
    id = Number(id);
    if (!force && room.id === id) return;
    clearRoomData(); self.index = null;
    room.id = id; room.visit++; room.enteredAt = Date.now();
    const c = roomInfo.get(id) || {}; room.name = c.name || null; room.ownerId = c.ownerId ?? null; room.ownerName = c.ownerName || null;
    emit('room', snapshotRoom());
  }
  function leave() {
    if (room.id == null) return;
    clearRoomData(); self.index = null; room.id = null; room.name = null; room.ownerId = null; room.ownerName = null; room.enteredAt = null;
    emit('room', snapshotRoom());
  }

  const IN = {
    OpenConnection(u8) { enter(rdr(u8).rd('i'), true); },
    RoomReady(u8) { const { rd } = rdr(u8); rd('s'); const id = rd('i'); enter(id, room.id !== id || room.objectsLoaded); },
    RoomEntryInfo(u8) { const id = rdr(u8).rd('i'); if (room.id !== id) enter(id, false); },
    RoomForward() {},
    CloseConnection() { leave(); snap = []; boot.clear(); },
    GetGuestRoomResult(u8) {
      const { rd } = rdr(u8); rd('B'); const id = rd('i'), name = rd('s'), ownerId = rd('i'), ownerName = rd('s');
      roomInfo.set(id, { name, ownerId, ownerName }); if (roomInfo.size > 300) roomInfo.delete(roomInfo.keys().next().value);
      if (room.id === id) {
        const changed = room.name !== name || room.ownerId !== ownerId || room.ownerName !== ownerName;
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
    Objects(u8) {
      const r = rdr(u8).r;
      const no = r.i();
      if (no < 0 || no > 20000) return;
      const owners = new Map();
      for (let k = 0; k < no; k++) {
        const oid = r.i(), oname = r.s(true);
        owners.set(oid, oname);
        roomOwners.set(oid, oname);
      }
      const n = r.i();
      if (n < 0 || n > 30000) return;
      floorItems.clear();
      for (let k = 0; k < n; k++) {
        const it = readFloorItem(r, owners);
        floorItems.set(it.id, it);
      }
      room.objectsLoaded = true;
      emit('floorItem', { action: 'reset', count: floorItems.size });
    },
    ObjectAdd(u8) {
      const r = rdr(u8).r;
      const it = readFloorItem(r);
      if (r.left >= 2) {
        try {
          const oname = r.s(true);
          if (oname) { it.ownerName = oname; roomOwners.set(it.ownerId, oname); }
        } catch {}
      }
      floorItems.set(it.id, it);
      emit('floorItem', { action: 'add', items: [cloneFloorItem(it)] });
    },
    ObjectUpdate(u8) {
      const r = rdr(u8).r;
      const it = readFloorItem(r);
      const prev = floorItems.get(it.id);
      if (!it.ownerName && prev && prev.ownerName && prev.ownerId === it.ownerId) it.ownerName = prev.ownerName;
      floorItems.set(it.id, it);
      emit('floorItem', { action: 'update', items: [cloneFloorItem(it)] });
      if (prev) {
        const prevState = prev.state;
        const stuffChanged = prevState !== it.state || JSON.stringify(prev.stuff) !== JSON.stringify(it.stuff);
        if (stuffChanged) {
          emit('floorItemData', { items: [{ id: it.id, typeId: it.typeId, state: it.state, stuff: cloneStuff(it.stuff), prevState }] });
        }
      }
    },
    ObjectDataUpdate(u8) {
      const r = rdr(u8).r;
      const id = readNumId(r);
      if (id == null) return;
      const stuff = readStuff(r);
      const it = floorItems.get(id);
      const prevState = it ? it.state : null;
      if (it) { it.stuff = stuff; it.state = stuff.state; }
      emit('floorItemData', { items: [{ id, typeId: it ? it.typeId : null, state: stuff.state, stuff: cloneStuff(stuff), prevState }] });
    },
    ObjectsDataUpdate(u8) {
      const r = rdr(u8).r;
      const n = r.i();
      if (n < 0 || n > 30000) return;
      const updated = [];
      for (let k = 0; k < n; k++) {
        const id = r.i();
        const stuff = readStuff(r);
        const it = floorItems.get(id);
        const prevState = it ? it.state : null;
        if (it) { it.stuff = stuff; it.state = stuff.state; }
        updated.push({ id, typeId: it ? it.typeId : null, state: stuff.state, stuff: cloneStuff(stuff), prevState });
      }
      if (updated.length) emit('floorItemData', { items: updated });
    },
    ObjectRemove(u8) {
      const r = rdr(u8).r;
      const id = readNumId(r);
      if (id == null) return;
      const prev = floorItems.get(id);
      floorItems.delete(id);
      emit('floorItem', { action: 'remove', items: [prev ? cloneFloorItem(prev) : { id }] });
    },
    ObjectRemoveMultiple(u8) {
      const r = rdr(u8).r;
      const n = r.i();
      if (n < 0 || n > 30000) return;
      const removed = [];
      for (let k = 0; k < n; k++) {
        const id = r.i();
        const prev = floorItems.get(id);
        floorItems.delete(id);
        removed.push(prev ? cloneFloorItem(prev) : { id });
      }
      if (removed.length) emit('floorItem', { action: 'remove', items: removed });
    },
    SlideObjectBundle(u8) {
      const r = rdr(u8).r;
      const ox = r.i(), oy = r.i(), nx = r.i(), ny = r.i(), n = r.i();
      if (n < 0 || n > 2000) return;
      const moved = [];
      for (let k = 0; k < n; k++) {
        const id = r.i();
        r.s(true); // oldZ
        const z = parseFloat(r.s(true));
        const it = floorItems.get(id);
        if (it) {
          it.x = nx; it.y = ny;
          if (Number.isFinite(z)) it.z = z;
          moved.push(cloneFloorItem(it));
        }
      }
      if (r.left >= 4) {
        r.i(); // rollerId
        if (r.left >= 4) {
          const moveType = r.i();
          if ((moveType === 1 || moveType === 2) && r.left >= 8) {
            const uIdx = r.i();
            r.s(true); // oldZ
            const uz = parseFloat(r.s(true));
            const u = room.users.get(uIdx);
            if (u) {
              u.x = nx; u.y = ny;
              if (Number.isFinite(uz)) u.z = uz;
              emit('move', [{ ...u }]);
            }
          }
        }
      }
      if (moved.length) emit('floorItem', { action: 'move', items: moved });
    },
    WiredMovements(u8) {
      const r = rdr(u8).r;
      const count = r.i();
      if (count <= 0 || count > 5000) return;
      const movedUsers = [], movedFloor = [], movedWall = [];
      for (let k = 0; k < count; k++) {
        const t = r.i();
        if (t === 0) {
          r.i(); r.i();
          const tx = r.i(), ty = r.i();
          r.s(true);
          const tz = parseFloat(r.s(true));
          const uIdx = r.i();
          r.i(); // moveType
          const bodyDir = r.i(), headDir = r.i();
          r.i(); // duration
          if (r.left >= 1 && r.B()) r.i();
          const u = room.users.get(uIdx);
          if (u) {
            u.x = tx; u.y = ty;
            if (Number.isFinite(tz)) u.z = tz;
            u.dir = ((bodyDir % 8) + 8) % 8;
            u.headDir = ((headDir % 8) + 8) % 8;
            movedUsers.push({ ...u });
          }
        } else if (t === 1) {
          r.i(); r.i();
          const tx = r.i(), ty = r.i();
          r.s(true);
          const tz = parseFloat(r.s(true));
          const id = r.i();
          const dir = ((r.i() % 8) + 8) % 8;
          r.i(); // duration
          if (r.left >= 1 && r.B()) r.i();
          if (r.left >= 1 && r.B()) r.i();
          const it = floorItems.get(id);
          if (it) {
            it.x = tx; it.y = ty; it.dir = dir;
            if (Number.isFinite(tz)) it.z = tz;
            movedFloor.push(cloneFloorItem(it));
          }
        } else if (t === 2) {
          const id = r.i();
          const isRight = r.B();
          r.i(); r.i(); r.i(); r.i();
          const wx = r.i(), wy = r.i(), lx = r.i(), ly = r.i();
          r.i(); // duration
          const it = wallItems.get(id);
          if (it) {
            const side = isRight ? 'r' : 'l';
            it.loc = `:w=${wx},${wy} l=${lx},${ly} ${side}`;
            it.pos = { wx, wy, lx, ly, side };
            movedWall.push(cloneWallItem(it));
          }
        } else if (t === 3) {
          const uIdx = r.i(), headDir = r.i(), bodyDir = r.i();
          const u = room.users.get(uIdx);
          if (u) {
            u.headDir = ((headDir % 8) + 8) % 8;
            u.dir = ((bodyDir % 8) + 8) % 8;
            movedUsers.push({ ...u });
          }
        } else {
          break;
        }
      }
      if (movedUsers.length) emit('move', movedUsers);
      if (movedFloor.length) emit('floorItem', { action: 'move', items: movedFloor });
      if (movedWall.length) emit('wallItem', { action: 'move', items: movedWall });
    },
    Items(u8) {
      const r = rdr(u8).r;
      const no = r.i();
      if (no < 0 || no > 20000) return;
      const owners = new Map();
      for (let k = 0; k < no; k++) {
        const oid = r.i(), oname = r.s(true);
        owners.set(oid, oname);
        roomOwners.set(oid, oname);
      }
      const n = r.i();
      if (n < 0 || n > 30000) return;
      wallItems.clear();
      for (let k = 0; k < n; k++) {
        const it = readWallItem(r, owners);
        if (it.id != null) wallItems.set(it.id, it);
      }
      emit('wallItem', { action: 'reset', count: wallItems.size });
    },
    ItemAdd(u8) {
      const r = rdr(u8).r;
      const it = readWallItem(r);
      if (it.id == null) return;
      if (r.left >= 2) {
        try {
          const oname = r.s(true);
          if (oname) { it.ownerName = oname; roomOwners.set(it.ownerId, oname); }
        } catch {}
      }
      wallItems.set(it.id, it);
      emit('wallItem', { action: 'add', items: [cloneWallItem(it)] });
    },
    ItemUpdate(u8) {
      const r = rdr(u8).r;
      const it = readWallItem(r);
      if (it.id == null) return;
      const prev = wallItems.get(it.id);
      if (!it.ownerName && prev && prev.ownerName && prev.ownerId === it.ownerId) it.ownerName = prev.ownerName;
      wallItems.set(it.id, it);
      emit('wallItem', { action: 'update', items: [cloneWallItem(it)] });
    },
    ItemDataUpdate(u8) {
      const r = rdr(u8).r;
      const id = readNumId(r);
      if (id == null) return;
      const state = r.s(true);
      const it = wallItems.get(id);
      if (it) it.state = state;
      emit('wallItem', { action: 'data', items: [it ? cloneWallItem(it) : { id, state }] });
    },
    ItemRemove(u8) {
      const r = rdr(u8).r;
      const id = readNumId(r);
      if (id == null) return;
      const prev = wallItems.get(id);
      wallItems.delete(id);
      emit('wallItem', { action: 'remove', items: [prev ? cloneWallItem(prev) : { id }] });
    },
    VariableFxStatus(u8) {
      const r = rdr(u8).r;
      const startPos = r.p;
      let parsed = null;
      try {
        const a = parseVariableFxStatusWithMode(r, true);
        if (a.left === 0) parsed = a.entries;
        else {
          r.p = startPos;
          try {
            const b = parseVariableFxStatusWithMode(r, false);
            parsed = b.left === 0 ? b.entries : a.entries;
          } catch {
            parsed = a.entries;
          }
        }
      } catch {
        r.p = startPos;
        const b = parseVariableFxStatusWithMode(r, false);
        parsed = b.entries;
      }
      if (!parsed || !parsed.length) return;
      const now = Date.now(), stored = [];
      for (const e of parsed) {
        const kind = e.isUser ? 'user' : 'furni';
        const bucket = variableFx[kind];
        let slotMap = bucket.get(e.entityId);
        if (!slotMap) { slotMap = new Map(); bucket.set(e.entityId, slotMap); }
        const entry = {
          key: e.key, kind, entityId: e.entityId, configId: e.configId, variableId: e.variableId,
          value: e.value, minVal: e.minVal, maxVal: e.maxVal, extra: e.extra, updatedAt: now,
        };
        slotMap.set(e.key, entry);
        stored.push(cloneFxEntry(entry));
      }
      emit('variableFx', { action: 'set', entries: stored });
    },
    VariableFxStatusRemoved(u8) {
      const r = rdr(u8).r;
      const count = r.i();
      if (count < 0 || count > 20000) return;
      const removed = [];
      for (let k = 0; k < count; k++) {
        const raw = r.s(true);
        const lastSep = raw.lastIndexOf('|');
        if (lastSep < 0) continue;
        const prevSep = raw.lastIndexOf('|', lastSep - 1);
        if (prevSep < 0) continue;
        const entityId = Number.parseInt(raw.slice(lastSep + 1), 10);
        const kindChar = raw.slice(prevSep + 1, lastSep);
        const slotKey = raw.slice(0, prevSep);
        if (!Number.isSafeInteger(entityId) || (kindChar !== 'f' && kindChar !== 'u')) continue;
        const kind = kindChar === 'u' ? 'user' : 'furni';
        const bucket = variableFx[kind];
        const slotMap = bucket.get(entityId);
        if (slotMap) {
          slotMap.delete(slotKey);
          if (slotMap.size === 0) bucket.delete(entityId);
        }
        const sep = slotKey.indexOf('|');
        const configId = sep >= 0 ? Number.parseInt(slotKey.slice(0, sep), 10) : 0;
        const variableId = sep >= 0 ? slotKey.slice(sep + 1) : slotKey;
        removed.push({ key: slotKey, kind, entityId, configId, variableId });
      }
      if (removed.length) emit('variableFx', { action: 'remove', entries: removed });
    },
    VariableFxConfigs(u8) {
      const r = rdr(u8).r;
      const count = r.i();
      if (count < 0 || count > 5000) return;
      for (let k = 0; k < count; k++) {
        const configId = r.i();
        const isUserFx = r.B();
        r.i(); r.i();
        r.B();
        r.i(); r.i(); r.i(); r.i(); r.i(); r.i();
        r.l(); r.l();
        const extraCount = r.i();
        const extra = {};
        if (extraCount >= 0 && extraCount <= 1000) {
          for (let j = 0; j < extraCount; j++) { const ek = r.s(true); extra[ek] = r.s(true); }
        }
        variableFxConfigs.set(configId, { configId, isUserFx, icon: extra.icon || null, extra });
      }
    },
    VariableFxConfigsRemoved(u8) {
      const r = rdr(u8).r;
      const count = r.i();
      if (count < 0 || count > 5000) return;
      for (let k = 0; k < count; k++) variableFxConfigs.delete(r.i());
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
    try { fn(e.data); } catch (err) {
      const msg = '[habbo-hook] state: could not read ' + e.dir + ' ' + n;
      if (n === 'Objects' || n === 'Items') console.warn(msg, err && err.message);
      else console.debug(msg, err && err.message);
    }
  }
  if (H && H.subscribe) H.subscribe(onEntry);

  function getVariableFx(itemOrId, opts) {
    if (itemOrId == null) {
      const furni = [], userList = [];
      for (const slotMap of variableFx.furni.values()) for (const e of slotMap.values()) furni.push(cloneFxEntry(e));
      for (const slotMap of variableFx.user.values()) for (const e of slotMap.values()) userList.push(cloneFxEntry(e));
      return { furni, user: userList };
    }
    const id = typeof itemOrId === 'object' ? Number(itemOrId.id) : Number(itemOrId);
    if (!Number.isFinite(id)) return [];
    const kind = opts && opts.kind === 'user' ? 'user' : 'furni';
    const slotMap = variableFx[kind].get(id);
    return slotMap ? [...slotMap.values()].map(cloneFxEntry) : [];
  }

  const api = {
    room: () => snapshotRoom(),
    users: () => [...room.users.values()].map(u => ({ ...u })),
    user: idx => { const u = user(idx); return u ? { ...u } : null; },
    userName, self: () => ({ ...self }), isSelf: idx => self.index != null && Number(idx) === self.index,
    roomInfo: id => roomInfo.get(Number(id)) || null,
    friends: () => [...friends.values()].map(f => ({ ...f })), friend: id => { const f = friends.get(Number(id)); return f ? { ...f } : null; },
    floorItems: () => [...floorItems.values()].map(cloneFloorItem),
    floorItem: id => { const it = floorItems.get(Number(id)); return it ? cloneFloorItem(it) : null; },
    wallItems: () => [...wallItems.values()].map(cloneWallItem),
    wallItem: id => { const it = wallItems.get(Number(id)); return it ? cloneWallItem(it) : null; },
    furniMeta,
    ensureFurnidata,
    variableFx: getVariableFx,
    isRoomReady: () => room.id != null && !!room.objectsLoaded,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    nameOf, parseChat, classifyChat, WIRED_STYLE, BOT_STYLE, takeWhisperTarget, snapshot,
    _feed: onEntry,
    _reset() {
      snap = []; inv = []; boot.clear(); sessionBoot.clear();
      clearRoomData();
      room.id = null; room.name = null; room.ownerId = null; room.ownerName = null; room.visit = 0; room.enteredAt = null;
      roomInfo.clear(); self.id = self.name = self.index = null; friends.clear();
    },
  };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboState = api;
})();
