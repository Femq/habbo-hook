// Admin mode: extra detail lines in the client's own info panels (furni, user, pet, bot).
// Data comes from room packets the tool already sees; nothing is sent. Off by default; toggled in Settings.
(() => {
  if (globalThis.__habboAdmin) return;
  const G = globalThis;
  const HK = () => G.__habboHook || {};
  const D = () => G.__habboDecode;
  const safe = (f, d = null) => { try { const v = f(); return v === undefined ? d : v; } catch { return d; } };

  let on = false, timer = 0, mode = 'off', lastErr = null;

  // ---------- room data from packets ----------
  const floor = new Map(), wall = new Map();
  const NAMES = new Set(['OpenConnection', 'CloseConnection', 'RoomReady', 'Objects', 'ObjectAdd', 'ObjectUpdate', 'ObjectRemove', 'ObjectDataUpdate', 'ObjectsDataUpdate',
    'SlideObjectBundle', 'Items', 'ItemAdd', 'ItemUpdate', 'ItemRemove', 'ItemDataUpdate']);

  function readStuff(r) {
    const t = r.i(), kind = t & 255, flags = t & 0xff00;
    let state = '';
    const count = () => { const n = r.i(); if (n < 0 || n > 5000) throw new Error('bad count'); return n; };
    switch (kind) {
      case 0: state = r.s(true); break;
      case 1: { const n = count(); const m = {}; for (let k = 0; k < n; k++) { const a = r.s(true); m[a] = r.s(true); } state = m.state != null ? m.state : ''; break; }
      case 2: { const n = count(); const a = []; for (let k = 0; k < n; k++) a.push(r.s(true)); state = a[0] != null ? a[0] : ''; break; }
      case 3: state = r.s(true); r.i(); break;
      case 4: break;
      case 5: { const n = count(); const a = []; for (let k = 0; k < n; k++) a.push(r.i()); state = a.length ? String(a[0]) : ''; break; }
      case 6: { state = r.s(true); r.i(); r.i(); const n = count(); for (let k = 0; k < n; k++) { r.i(); const m = count(); for (let j = 0; j < m; j++) r.s(true); } break; }
      case 7: state = r.s(true); r.i(); r.i(); break;
      default: throw new Error('unknown stuff data ' + kind);
    }
    if (flags & 256) { r.i(); r.i(); }
    return state;
  }
  function readFloor(r) {
    const id = r.i(), typeId = r.i(), x = r.i(), y = r.i(), dir = r.i();
    const z = r.s(true), height = r.s(true), extra = r.i();
    const state = readStuff(r);
    const expires = r.i(), usage = r.i(), ownerId = r.i();
    if (typeId < 0) r.s(true);
    return { id, typeId, x, y, dir, z: Number(z), height: Number(height), extra, state, ownerId, ownerName: null };
  }
  function readWall(r) {
    const id = Number.parseInt(r.s(true), 10), typeId = r.i(), loc = r.s(true), state = r.s(true);
    const expires = r.i(), usage = r.i(), ownerId = r.i();
    return { id, typeId, loc, state, ownerId, ownerName: null };
  }
  function owners(r) {
    const n = r.i(); if (n < 0 || n > 5000) throw new Error('bad owners');
    const m = new Map(); for (let k = 0; k < n; k++) { const id = r.i(); m.set(id, r.s(true)); }
    return m;
  }
  const keepOwner = (map, o) => { const p = map.get(o.id); if (p && !o.ownerName && p.ownerId === o.ownerId) o.ownerName = p.ownerName; return o; };
  function numId(r) {
    let id = null;
    const p = r.p;
    try { const n = Number.parseInt(String(r.s(true)).split('\t')[0], 10); if (Number.isSafeInteger(n) && n !== 0) id = n; } catch {}
    if (id == null) { r.p = p; try { const n = r.i(); if (Number.isSafeInteger(n) && n !== 0) id = n; } catch {} }
    return id;
  }

  const IN = {
    OpenConnection() { floor.clear(); wall.clear(); resetViewState(); },
    CloseConnection() { floor.clear(); wall.clear(); resetViewState(); },
    RoomReady() { resetViewState(); },
    Objects(r) {
      const own = owners(r), n = r.i(); if (n < 0 || n > 30000) throw new Error('bad count');
      const next = new Map();
      try { for (let k = 0; k < n; k++) { const o = readFloor(r); o.ownerName = own.get(o.ownerId) || null; next.set(o.id, o); } } catch {}
      if (next.size) { floor.clear(); for (const [k, v] of next) floor.set(k, v); }
    },
    ObjectAdd(r) { const o = readFloor(r); o.ownerName = r.s(true) || null; floor.set(o.id, o); },
    ObjectUpdate(r) { const o = readFloor(r); floor.set(o.id, keepOwner(floor, o)); },
    ObjectRemove(r) { const id = numId(r); if (id != null) floor.delete(id); },
    ObjectDataUpdate(r) { const id = numId(r); const o = floor.get(id); if (o) o.state = readStuff(r); },
    ObjectsDataUpdate(r) {
      const n = r.i(); if (n < 0 || n > 30000) return;
      for (let k = 0; k < n; k++) { const id = r.i(), s = readStuff(r), o = floor.get(id); if (o) o.state = s; }
    },
    SlideObjectBundle(r) {
      const ox = r.i(), oy = r.i(), nx = r.i(), ny = r.i(), n = r.i();
      if (n < 0 || n > 2000 || ox < -1 || oy < -1) return;
      const mv = [];
      for (let k = 0; k < n; k++) { const id = r.i(); r.s(true); const z = r.s(true); mv.push([id, Number(z)]); }
      for (const [id, z] of mv) { const o = floor.get(id); if (o && o.x === ox && o.y === oy) { o.x = nx; o.y = ny; if (Number.isFinite(z)) o.z = z; } }
    },
    Items(r) {
      const own = owners(r), n = r.i(); if (n < 0 || n > 30000) throw new Error('bad count');
      const next = new Map();
      try { for (let k = 0; k < n; k++) { const o = readWall(r); o.ownerName = own.get(o.ownerId) || null; if (Number.isFinite(o.id)) next.set(o.id, o); } } catch {}
      wall.clear(); for (const [k, v] of next) wall.set(k, v);
    },
    ItemAdd(r) { const o = readWall(r); try { o.ownerName = r.s(true) || null; } catch {} if (Number.isFinite(o.id)) wall.set(o.id, keepOwner(wall, o)); },
    ItemUpdate(r) { IN.ItemAdd(r); },
    ItemRemove(r) { const id = numId(r); if (id != null) wall.delete(id); },
    ItemDataUpdate(r) { const id = numId(r); const o = wall.get(id); if (o) o.state = r.s(true); },
  };
  function pktName(h) {
    const St = G.__habboState;
    if (St && St.nameOf) return St.nameOf('in', h);
    const t = HK().names && HK().names.in && HK().names.in[h];
    return (t && t.n) || null;
  }
  function feed(name, u8) {
    const fn = IN[name]; if (!fn || !D()) return;
    try { fn(D().tokenReader(u8).r); } catch (e) { console.debug('[habbo-hook] admin', name, e && e.message); }
  }
  function onEntry(e) {
    if (e.dir !== 'in' || (e.by && e.by !== 'server')) return;
    const n = pktName(e.h);
    if (n && NAMES.has(n)) feed(n, e.data);
  }
  safe(() => HK().subscribe && HK().subscribe(onEntry));
  safe(() => G.__habboState && G.__habboState.subscribe && G.__habboState.subscribe((ev) => { if (ev === 'room') { resetViewState(); if (on) tick(); } }));
  function backfill() {
    const St = G.__habboState; if (!St || !St.snapshot) return;
    try { for (const row of St.snapshot([...NAMES])) feed(row.name, row.data); } catch {}
  }

  // ---------- class names (furnidata, loaded by the existing .hab tools) ----------
  const cls = new Map(); let clsFetch = false, epoch = 0;
  function className(typeId, isWall) {
    const key = (isWall ? 'w' : 'f') + typeId;
    if (cls.has(key)) return cls.get(key);
    const A = G.__habboHabAssets;
    if (A && A.furniRecord) {
      const rec = safe(() => A.furniRecord(typeId, isWall));
      if (rec) { cls.set(key, rec.classname); return rec.classname; }
      if (!clsFetch && A.ensureFurnidata) { clsFetch = true; Promise.resolve(A.ensureFurnidata()).then(() => { clsFetch = false; epoch++; }, () => { setTimeout(() => (clsFetch = false), 20000); }); }
    }
    return null;
  }

  // ---------- what to show ----------
  const f2 = v => (Number.isFinite(v) ? (Math.round(v * 100) / 100).toString() : '?');
  const q = v => (v == null ? '?' : v);
  // owner name Habbo itself shows in the infostand (owner_region > owner_name)
  function panelOwnerName(view) {
    const w = safe(() => view && view.findChildByName('owner_name'));
    const region = safe(() => view && view.findChildByName('owner_region'));
    if (!w || !safe(() => w.visible, true) || (region && !safe(() => region.visible, true))) return '';
    const t = String(safe(() => w.text, safe(() => w.caption, '')) || '').trim();
    return t.startsWith('${') ? '' : t;
  }
  function furniLines(o, isWall, view) {
    const c = className(o.typeId, isWall);
    const L = ['ID ' + o.id, 'Class ' + (c || '(loading)')];
    if (isWall) L.push('Wall ' + q(o.loc));
    else {
      L.push('X ' + q(o.x) + '  Y ' + q(o.y) + '  Z ' + f2(o.z));
      L.push('Rot ' + q(o.dir) + (o.dir != null ? ' (' + (o.dir % 8) * 45 + '\u00b0)' : '') + (o.height != null ? '  H ' + f2(o.height) : ''));
    }
    // items recovered without their stuff data have no state: leave the line out instead of 'State ?'
    if (o.state != null) L.push('State ' + (o.state === '' ? '-' : o.state));
    let ownerName = o.ownerName || '';
    if (!ownerName) ownerName = panelOwnerName(view);
    if (ownerName || o.ownerId != null) L.push('Owner ' + (ownerName ? ownerName + ' ' : '') + (o.ownerId != null ? '(' + o.ownerId + ')' : ''));
    else L.push('Owner -');
    return L.map(s => s.trimEnd());
  }
  function unitLines(index) {
    const St = G.__habboState, u = St && St.user && St.user(index);
    if (!u) return ['Index ' + index, 'Not tracked'];
    const L = [(u.kind === 'pet' ? 'Pet ID ' : u.kind === 'bot' ? 'Bot ID ' : 'User ID ') + u.id, 'Index ' + u.index];
    L.push('X ' + u.x + '  Y ' + u.y + '  Z ' + f2(u.z));
    L.push('Rot ' + u.dir + (u.dir != null ? ' (' + (u.dir % 8) * 45 + '\u00b0)' : ''));
    if (u.kind === 'pet' && u.petTypeId != null) L.push('Pet type ' + u.petTypeId);
    if ((u.kind === 'pet' || u.kind === 'bot') && u.ownerId != null) L.push('Owner ' + (u.ownerName ? u.ownerName + ' ' : '') + '(' + u.ownerId + ')');
    return L;
  }
  const FURNI_VIEW = /^infostand_(furni|crackable_furni|jukebox|songdisk)_view$/, UNIT_VIEW = /^infostand_(user|pet|bot|rentable_bot|monsterplant)_view$/;
  let lastFurni = null;
  const NAME_NODES = ['name_text', 'info_name_text', 'user_name', 'pet_name', 'bot_name', 'name'];
  function viewTitle(view) {
    if (!view) return '';
    for (const n of NAME_NODES) {
      const w = safe(() => view.findChildByName(n));
      if (w && safe(() => w.visible, true)) {
        const t = String(safe(() => w.text, safe(() => w.caption, '')) || '').trim();
        if (t) return t;
      }
    }
    return '';
  }
  function findUnitByName(name) {
    if (!name) return null;
    const St = G.__habboState;
    if (!St || !St.users) return null;
    const low = name.toLowerCase();
    for (const u of St.users()) {
      if (u && u.name && String(u.name).trim().toLowerCase() === low) return u;
    }
    return null;
  }
  function linesFor(viewName, view) {
    const dbg = G.__habboDebug, sel = dbg && dbg.room && dbg.room.selected;
    const cat = sel ? Number(sel.category) : NaN, id = sel ? Number(sel.id) : NaN;
    if (sel && (cat === 10 || cat === 20) && Number.isFinite(id)) lastFurni = { id, category: cat };
    if (FURNI_VIEW.test(viewName)) {
      const src = (cat === 10 || cat === 20) && Number.isFinite(id) ? { id, category: cat } : lastFurni;
      if (src) {
        const w = src.category === 20, map = w ? wall : floor;
        let o = map.get(src.id);
        if (!o) { backfill(); o = map.get(src.id); }
        if (!o) o = safe(() => G.__habboHabAssets.roomFurni(src.id, src.category));
        return o ? furniLines(o, w, view) : ['ID ' + src.id, 'Not tracked'];
      }
    } else if (UNIT_VIEW.test(viewName)) {
      const title = viewTitle(view);
      if (cat === 100 && Number.isFinite(id)) {
        const St = G.__habboState, u = St && St.user && St.user(id);
        if (!title || !u || !u.name || String(u.name).trim().toLowerCase() === title.toLowerCase()) return unitLines(id);
        const byName = findUnitByName(title);
        return byName ? unitLines(byName.index) : unitLines(id);
      }
      const byName = findUnitByName(title);
      if (byName) return unitLines(byName.index);
    }
    return null;
  }

  // ---------- native injection into the client's info panel ----------
  const PFX = 'hook_admin_';
  const TPL = ['furni_details_text', 'chest_item_count', 'description_text', 'owner_text', 'age_text', 'handitem_txt', 'handitem_text', 'hits_remaining', 'now_playing_text', 'score_text', 'breed_text'];
  const desktops = () => { const w = HK().wm, out = []; if (!w) return out; for (let i = 0; i < 8; i++) { const d = safe(() => w.getDesktop(i)); if (d && !out.includes(d)) out.push(d); } return out; };
  let box = null;
  function resetViewState() { box = null; lastFurni = null; epoch++; hidePanel(); }
  function isAttached(w) {
    if (!w || safe(() => w.disposed, false)) return false;
    const ds = desktops();
    if (!ds.length) return false;
    let cur = w;
    for (let i = 0; i < 24 && cur; i++) {
      if (ds.includes(cur)) return true;
      cur = safe(() => cur.parent, null);
    }
    return false;
  }
  function container() {
    if (box && isAttached(box)) return box;
    box = null;
    const ds = desktops();
    for (const d of ds) {
      const c = safe(() => d.findChildByName('infostand_main_container'));
      if (c && !safe(() => c.disposed, false)) { box = c; return box; }
    }
    for (const d of ds) {
      const w = safe(() => d.findChildByTag('room_widget_infostand'));
      if (w && !safe(() => w.disposed, false)) {
        const inner = safe(() => w.findChildByName('infostand_main_container'));
        box = (inner && !safe(() => inner.disposed, false)) ? inner : w;
        return box;
      }
    }
    return box;
  }
  const bottomOf = w => { const b = safe(() => w.bottom); return typeof b === 'number' ? b : (safe(() => w.y, 0) + safe(() => w.height, 0)); };
  function parts(view) {
    const border = safe(() => view.getListItemByName('info_border')) || safe(() => view.findChildByName('info_border'));
    const list = border && safe(() => border.findChildByName('infostand_element_list'));
    return list ? { view, border, list } : null;
  }
  function mine(list) {
    const out = [], n = safe(() => list.numListItems, 0);
    for (let i = 0; i < n; i++) { const it = safe(() => list.getListItemAt(i)); if (it && String(safe(() => it.name, '')).startsWith(PFX)) out.push(it); }
    return out;
  }
  // ---------- sizing: never narrower than Habbo's own panel, grow for long admin lines, stay on screen ----------
  const fits = new WeakMap(); // view -> native geometry captured before we changed anything
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const setIfDiff = (w, k, v) => { if (w && isNum(v) && Math.round(safe(() => w[k], NaN)) !== Math.round(v)) { try { w[k] = Math.round(v); } catch {} } };
  const isMine = it => String(safe(() => it.name, '')).startsWith(PFX);
  function wrapper() {
    const c = box; if (!c) return null;
    const p = safe(() => c.parent);
    return p && safe(() => p.tags, []).includes('room_widget_infostand') ? p : c;
  }
  function kids(w) {
    const out = [], n = safe(() => w.numChildren, 0);
    for (let i = 0; i < n; i++) { const ch = safe(() => w.getChildAt(i)); if (ch) out.push(ch); }
    return out;
  }
  function closeOf(border) {
    for (const ch of kids(border)) if (safe(() => ch.type) === 72 || safe(() => ch.tags, []).includes('close')) return ch;
    return null;
  }
  function listItems(list) {
    const out = [], n = safe(() => list.numListItems, 0);
    for (let i = 0; i < n; i++) { const it = safe(() => list.getListItemAt(i)); if (it) out.push(it); }
    return out;
  }
  // right edge (relative to the list) of Habbo's own visible content in the element list
  function listContentRight(list) {
    let r = 0; const lx = safe(() => list.x, 0);
    const see = (w, base) => { const cw = safe(() => w.width, 0); if (safe(() => w.visible, false) && cw > 0 && cw < 1000) r = Math.max(r, base + cw); };
    for (const it of listItems(list)) {
      if (!safe(() => it.visible, false) || isMine(it)) continue;
      see(it, safe(() => it.x, lx) - lx);
      for (const ch of kids(it)) see(ch, safe(() => ch.x, lx) - lx);
    }
    return r;
  }
  // width the visible action buttons (Move / Rotate / Pick up / ...) need, relative to the view
  function buttonsRight(view) {
    const bl = safe(() => view.getListItemByName('button_list')) || safe(() => view.findChildByName('button_list'));
    if (!bl || !safe(() => bl.visible, false)) return 0;
    let r = 0; const off = safe(() => bl.x, 0) - safe(() => view.x, 0);
    const scan = (w, base, depth) => {
      for (const ch of kids(w)) {
        if (!safe(() => ch.visible, false) || String(safe(() => ch.name, '')) === '_CONTAINER') { if (depth < 2 && String(safe(() => ch.name, '')) === '_CONTAINER') scan(ch, base, depth + 1); continue; }
        const cw = safe(() => ch.width, 0);
        if (cw > 0 && cw < 1000) r = Math.max(r, base + safe(() => ch.x, 0) + cw);
        if (depth < 2) scan(ch, base + safe(() => ch.x, 0), depth + 1);
      }
    };
    scan(bl, off, 0);
    return r;
  }
  // full (unwrapped) text width of one of our lines
  function lineWidth(it) {
    const w0 = safe(() => it.width, 0);
    let tw = 0;
    try { it.width = 2000; tw = safe(() => it.textWidth, 0) || 0; } catch {}
    try { if (isNum(w0)) it.width = w0; } catch {}
    if (!tw) { const s = String(safe(() => it.text, safe(() => it.caption, '')) || ''); tw = Math.ceil(s.length * 6.2); }
    return Math.ceil(tw);
  }
  // bottom edge of the wrapper in desktop coordinates
  function wrapperBottom(wr) {
    const r = { x: 0, y: 0, width: 0, height: 0 };
    try { wr.getGlobalRectangle(r); if (isNum(r.y) && isNum(r.height) && r.height > 0) return r.y + r.height; } catch {}
    return safe(() => wr.y, 0) + safe(() => wr.height, 0);
  }
  function capture(p) {
    const { view, border, list } = p;
    let st = fits.get(view);
    if (st && st.applied && Math.round(safe(() => border.width, 0)) !== Math.round(st.borderW + st.grew)) { fits.delete(view); st = null; }
    if (st) return st;
    if (!settled(p)) return null;
    const c = box, wr = wrapper(), close = closeOf(border), tpl = template(list);
    const tplW = safe(() => tpl && tpl.width, list.width);
    st = {
      view, border, list, c, wr, close,
      viewW: view.width, borderW: border.width, listW: list.width,
      cW: c ? c.width : view.width,
      wrW: wr ? wr.width : view.width, wrH: wr ? wr.height : view.height, wrX: wr ? wr.x : 0, wrY: wr ? wr.y : 0,
      closeX: close ? close.x : 0,
      pinB: null, pinBottom: wr ? wrapperBottom(wr) : null,
      listPad: Math.max(0, border.width - list.width),
      textPad: isNum(tplW) ? Math.max(0, list.width - tplW) : 0,
      items: listItems(list).filter(it => !isMine(it)).map(it => ({ it, w: it.width })),
      lineW: new Map(), grew: 0, applied: false,
    };
    fits.set(view, st);
    return st;
  }
  function place(st) {
    const wr = st.wr; if (!wr) return;
    const desk = safe(() => wr.desktop) || safe(() => wr.parent);
    const dh = safe(() => desk.height, 0) || 900;
    const newH = wr.height;
    // keep Habbo's native bottom edge, then clamp inside the desktop; x is never touched
    let y = st.wrY + st.wrH - newH;
    y = Math.max(8, Math.min(y, dh - newH - 8));
    setIfDiff(wr, 'y', y);
    // remember where we put it and the bottom edge we pinned, to notice later moves by Habbo or by wrapped rows
    st.pinB = wr.y; st.pinBottom = wrapperBottom(wr);
  }
  // Every tick: keep the pinned bottom edge. Habbo re-anchors the infostand when it updates a newly selected
  // item, and a row that wraps after our layout grows the panel downward; both move the bottom edge.
  function repin(p) {
    const st = fits.get(p.view);
    if (!st || !st.applied || !st.wr || !isNum(st.pinB) || !settled(p)) return;
    const wr = st.wr;
    const d = wrapperBottom(wr) - st.pinBottom;
    if (Math.abs(d) >= 1) {
      const desk = safe(() => wr.desktop) || safe(() => wr.parent);
      const dh = safe(() => desk.height, 0) || 900;
      const y = Math.max(8, Math.min(wr.y - d, dh - wr.height - 8));
      setIfDiff(wr, 'y', y);
    }
    st.pinB = wr.y;
  }
  // Habbo's panel is laid out (not collapsed or mid-rebuild while switching selection)
  function settled(p) {
    const bw = safe(() => p.border.width, 0), lw = safe(() => p.list.width, 0), vw = safe(() => p.view.width, 0);
    return isNum(bw) && isNum(lw) && isNum(vw) && bw >= 80 && lw >= 60 && vw >= 80;
  }
  // name_text stretches with the list and keeps a fixed right margin (XML: list 170, name 159).
  // If it was left narrow (e.g. by an earlier collapsed capture) the title wraps one letter per line: put it back.
  const namePads = new WeakMap(); // view -> native list.width - name_text.width
  function fixName(p) {
    const list = p.list, lw = safe(() => list.width, 0);
    if (!isNum(lw) || lw < 60) return false;
    let fixed = false;
    for (const nm of ['name_text', 'name_extra_text']) {
      const t = safe(() => list.getListItemByName(nm));
      if (!t) continue;
      const tw = safe(() => t.width, 0);
      if (!isNum(tw)) continue;
      let pads = namePads.get(p.view); if (!pads) namePads.set(p.view, pads = {});
      if (tw >= lw * 0.6 && tw <= lw) pads[nm] = lw - tw;
      const pad = pads[nm] != null ? pads[nm] : (nm === 'name_text' ? 11 : 11);
      if (tw < lw * 0.6 || tw > lw) {
        setIfDiff(t, 'width', lw - pad);
        if (safe(() => t.visible, false)) { const h = Math.ceil((safe(() => t.textHeight, 12) || 12) + 5); if (h > 0) setIfDiff(t, 'height', h); }
        fixed = true;
      }
    }
    return fixed;
  }
  function fit(p) {
    const { view, border, list } = p;
    const st = capture(p);
    if (!st) return;
    // keep Habbo's native width: our rows wrap inside the native list width
    const tplW = st.listW - st.textPad;
    for (const it of listItems(list)) {
      if (!safe(() => it.visible, false)) continue;
      if (isMine(it) && it.name !== PFX + 'spacer') { setIfDiff(it, 'width', tplW); setIfDiff(it, 'height', Math.max(12, (safe(() => it.textHeight, 12) || 12) + 3)); }
    }
    if (st.wr && st.c && st.wr !== st.c) setIfDiff(st.wr, 'height', st.c.height);
    st.grew = 0; st.applied = true;
    place(st);
  }
  function restore(p) {
    const st = fits.get(p.view); if (!st) return;
    fits.delete(p.view);
    if (st.wr && st.c && st.wr !== st.c) setIfDiff(st.wr, 'height', st.c.height);
    // keep Habbo's native bottom edge for whatever height the panel has now; x stays Habbo's
    if (st.wr) setIfDiff(st.wr, 'y', st.wrY + st.wrH - st.wr.height);
  }
  function relayout(p, grow = true) {
    const { view, border, list } = p;
    if (grow && !settled(p)) return; // panel mid-layout: next tick retries
    if (grow) capture(p); // remember Habbo's native size/position before anything changes
    const nameFixed = fixName(p);
    for (const it of mine(list)) if (it.name !== PFX + 'spacer') setIfDiff(it, 'height', Math.max(12, (safe(() => it.textHeight, 12) || 12) + 3));
    list.arrangeListItems();
    let b = 0; const n = list.numListItems;
    for (let i = 0; i < n; i++) { const it = list.getListItemAt(i); if (it && it.visible) b = Math.max(b, bottomOf(it)); }
    list.height = b;
    border.height = b + 20;
    if (typeof view.arrangeListItems === 'function') view.arrangeListItems();
    let vb = 0; const m = safe(() => view.numListItems, 0);
    for (let i = 0; i < m; i++) { const it = view.getListItemAt(i); if (it && it.visible) vb = Math.max(vb, bottomOf(it)); }
    if (vb > 0) view.height = vb;
    const c = box; if (c) { c.height = view.height; }
    if (grow) {
      fit(p);
      // line heights changed after widening: redo the vertical layout once
      list.arrangeListItems();
      let b2 = 0; const n2 = list.numListItems;
      for (let i = 0; i < n2; i++) { const it = list.getListItemAt(i); if (it && it.visible) b2 = Math.max(b2, bottomOf(it)); }
      if (b2 !== b || nameFixed) {
        list.height = b2;
        border.height = b2 + 20;
        if (typeof view.arrangeListItems === 'function') view.arrangeListItems();
        let vb2 = 0; const m2 = safe(() => view.numListItems, 0);
        for (let i = 0; i < m2; i++) { const it = view.getListItemAt(i); if (it && it.visible) vb2 = Math.max(vb2, bottomOf(it)); }
        if (vb2 > 0) view.height = vb2;
        if (c) c.height = view.height;
        fit(p);
      }
    } else { restore(p); if (fixName(p)) { list.arrangeListItems(); } }
  }
  function template(list) {
    for (const n of TPL) { const t = safe(() => list.getListItemByName(n)); if (t && typeof t.clone === 'function') return t; }
    const n = safe(() => list.numListItems, 0);
    for (let i = 0; i < n; i++) { const t = safe(() => list.getListItemAt(i)); if (t && typeof t.clone === 'function' && typeof t.textHeight === 'number' && !/^name/.test(String(t.name))) return t; }
    return null;
  }
  function spacerTemplate(list) {
    const n = safe(() => list.numListItems, 0);
    for (let i = 0; i < n; i++) { const t = safe(() => list.getListItemAt(i)); if (t && typeof t.clone === 'function' && /_spacer$/.test(String(t.name))) return t; }
    return null;
  }
  function setText(it, s) { try { it.text = s; } catch { it.caption = s; } it.height = Math.max(12, (safe(() => it.textHeight, 12) || 12) + 3); }
  const sigs = new WeakMap();
  function inject(p, lines) {
    const mineNow = mine(p.list), sig = epoch + '|' + lines.join('\n');
    if (!settled(p) && mineNow.length) return true; // wait until Habbo finished laying the panel out
    if (mineNow.length === lines.length + 1 && lines.every((_, k) => mineNow.some(m => safe(() => m.name, '') === PFX + k))) {
      // our rows are already at the bottom: update only those whose text changed, never touch Habbo's own rows
      let changed = false;
      for (let k = 0; k < lines.length; k++) {
        const it = mineNow.find(m => safe(() => m.name, '') === PFX + k);
        if (String(safe(() => it.text, safe(() => it.caption, ''))) !== lines[k]) { setText(it, lines[k]); changed = true; }
      }
      if (changed || sigs.get(p.view) !== sig) {
        const st = fits.get(p.view); if (st) st.lineW = new Map(); // text changed: measure our rows again
        relayout(p);
        sigs.set(p.view, sig);
        return true;
      }
      let maxB = 0; const n = safe(() => p.list.numListItems, 0);
      for (let i = 0; i < n; i++) { const it = safe(() => p.list.getListItemAt(i)); if (it && safe(() => it.visible, false)) maxB = Math.max(maxB, bottomOf(it)); }
      const nameBad = ['name_text', 'name_extra_text'].some(nm => { const t = safe(() => p.list.getListItemByName(nm)); return t && safe(() => t.width, 999) < safe(() => p.list.width, 0) * 0.6; });
      const grown = mineNow.some(it => it.name !== PFX + 'spacer' && safe(() => it.visible, false) && Math.round(safe(() => it.height, 0)) !== Math.round(Math.max(12, (safe(() => it.textHeight, 12) || 12) + 3)));
      const c = box;
      const unsynced = c && Math.round(safe(() => c.height, 0)) !== Math.round(safe(() => p.view.height, 0));
      if (grown || unsynced || nameBad || maxB > safe(() => p.list.height, 0) + 1 || safe(() => p.border.height, 0) < maxB + 18 || safe(() => p.view.height, 0) < safe(() => p.border.height, 0)) relayout(p);
      repin(p);
      return true;
    }
    for (const it of mineNow) { safe(() => p.list.removeListItem(it)); safe(() => (it.dispose ? it.dispose() : it.destroy())); }
    const t = template(p.list);
    if (!t) throw new Error('no text item to copy in this panel');
    const sp = spacerTemplate(p.list), s = (sp || t).clone();
    s.name = PFX + 'spacer'; s.visible = true; if (!sp) setText(s, ' ');
    p.list.addListItem(s);
    let k = 0;
    for (const line of lines) {
      const it = t.clone(); it.name = PFX + (k++); it.visible = true; setText(it, line);
      p.list.addListItem(it);
    }
    relayout(p);
    sigs.set(p.view, sig);
    return true;
  }
  function strip(p) {
    const items = mine(p.list); if (!items.length) return;
    for (const it of items) { safe(() => p.list.removeListItem(it)); safe(() => (it.dispose ? it.dispose() : it.destroy())); }
    sigs.delete(p.view);
    relayout(p, false);
  }

  // ---------- fallback: small panel beside the info panel ----------
  let panel = null;
  function panelEl() {
    if (panel) return panel;
    const d = document.createElement('div');
    d.id = 'habboAdminPanel';
    d.style.cssText = 'position:fixed;z-index:2147483000;pointer-events:none;display:none;box-sizing:border-box;padding:6px 8px;background:#1c1c1c;color:#fff;border:2px solid #3d3d3d;border-radius:4px;font:11px/14px Ubuntu,Verdana,Arial,sans-serif;white-space:pre;box-shadow:0 1px 3px rgba(0,0,0,.5)';
    (document.body || document.documentElement).appendChild(d);
    return (panel = d);
  }
  function showPanel(view, lines) {
    const cv = document.querySelector('canvas'), ds = desktops()[0];
    if (!cv || !ds) return false;
    const r = { x: 0, y: 0, width: 0, height: 0 }, dr = { x: 0, y: 0, width: 0, height: 0 };
    try { view.getGlobalRectangle(r); ds.getGlobalRectangle(dr); } catch { return false; }
    const cr = cv.getBoundingClientRect(), k = dr.width ? cr.width / dr.width : 1;
    const el = panelEl();
    el.textContent = lines.join('\n');
    el.style.display = 'block';
    el.style.left = Math.round(cr.left + (r.x + r.width + 6) * k) + 'px';
    el.style.top = Math.round(cr.top + r.y * k) + 'px';
    return true;
  }
  function hidePanel() { if (panel) panel.style.display = 'none'; }
  function dropPanel() { if (panel) { try { panel.remove(); } catch {} panel = null; } }

  // ---------- loop ----------
  function views() {
    const c = container(); if (!c) return [];
    const out = [];
    const collect = (w, depth) => {
      const n = safe(() => w.numChildren, 0);
      for (let i = 0; i < n; i++) {
        const v = safe(() => w.getChildAt(i)); if (!v) continue;
        const name = String(safe(() => v.name, ''));
        if (/^infostand_.*_view$/.test(name)) out.push(v);
        else if (depth < 2 && safe(() => v.numChildren, 0) > 0) collect(v, depth + 1);
      }
    };
    collect(c, 0);
    return out;
  }
  function tick() {
    if (!on) return;
    try {
      let panelShown = false, native = 0;
      for (const v of views()) {
        const name = String(safe(() => v.name, ''));
        const p = parts(v); if (!p) continue;
        const vis = safe(() => v.visible, false);
        if (!vis) {
          sigs.delete(v);
          if (mine(p.list).length) strip(p);
          continue;
        }
        const lines = linesFor(name, v);
        if (!lines) { if (mine(p.list).length) strip(p); continue; }
        try { inject(p, lines); native++; if (!panelShown) hidePanel(); }
        catch (e) { lastErr = String(e && e.message || e); panelShown = showPanel(v, lines) || panelShown; if (panelShown) mode = 'panel'; }
      }
      if (native) mode = 'native';
      if (!panelShown) hidePanel();
    } catch (e) { lastErr = String(e && e.message || e); }
  }
  function stripAll() {
    for (const v of views()) { const p = parts(v); if (p) safe(() => strip(p)); }
    hidePanel();
  }
  function set(v) {
    v = !!v;
    if (v === on) {
      if (on) { box = null; epoch++; tick(); }
      return on;
    }
    on = v;
    if (timer) { clearInterval(timer); timer = 0; }
    if (on) {
      box = null; lastErr = null;
      if (floor.size === 0 && wall.size === 0) backfill();
      safe(() => G.__habboHabAssets && G.__habboHabAssets.ensureFurnidata && G.__habboHabAssets.ensureFurnidata());
      safe(() => G.__habboDebug && G.__habboDebug.installRoomHook && G.__habboDebug.installRoomHook());
      mode = 'native'; epoch++;
      timer = setInterval(tick, 120);
      tick();
      setTimeout(() => { if (on) tick(); }, 60);
    } else {
      stripAll(); dropPanel(); mode = 'off';
    }
    return on;
  }
  G.__habboAdmin = {
    set, get: () => on, status: () => ({ on, mode, error: lastErr, floor: floor.size, wall: wall.size }),
    _feed: feed, _floor: floor, _wall: wall, _lines: linesFor, _tick: tick,
  };
})();
