(() => {
  if (globalThis.__habboDebug) return;
  const HK = () => globalThis.__habboHook || {};
  const CAT = { '-2': 'minimum', 0: 'room', 10: 'floor furni', 20: 'wall furni', 100: 'unit', 200: 'cursor', 201: 'snowball', 202: 'snow splash' };
  const UTYPE = { 1: 'avatar', 2: 'pet', 3: 'bot', 4: 'rentable bot' };
  const safe = (f, d = null) => { try { const v = f(); return v === undefined ? d : v; } catch { return d; } };

  // ---------- room objects (events from the client) ----------
  const room = { over: null, selected: null, events: 0 };
  let refreshRoomHud = null;
  const sameRoomObject = (a, id, category) => a && String(a.id) === String(id) &&
    (category == null || Number(a.category) === Number(category));
  function roomEv(type, id, category, roomId) {
    room.events++;
    const o = { id, category, roomId, t: Date.now() };
    if (type === 'RWROUE_OBJECT_ROLL_OVER') room.over = o;
    else if (type === 'RWROUE_OBJECT_ROLL_OUT') { if (sameRoomObject(room.over, id, category)) room.over = null; }
    else if (type === 'RWROUE_OBJECT_SELECTED') room.selected = o;
    else if (type === 'RWROUE_OBJECT_DESELECTED') { if (id == null || sameRoomObject(room.selected, id, category)) room.selected = null; }
  }
  function roomObjectRemoved(id, category) {
    const wasOver = sameRoomObject(room.over, id, category);
    if (wasOver) room.over = null;
    if (sameRoomObject(room.selected, id, category)) room.selected = null;
    if (wasOver && refreshRoomHud) refreshRoomHud();
  }
  function installRoomHook() { const h = HK(); if (h && h.roomEv !== roomEv) h.roomEv = roomEv; }
  installRoomHook();
  function roomInfo(o) {
    if (!o) return null;
    // Client events sometimes pass category as a string; coerce so === checks and CAT lookup stay reliable.
    const category = Number(o.category);
    const cat = Number.isFinite(category) ? category : o.category;
    const r = { id: o.id, category: cat, kind: CAT[cat] != null ? CAT[cat] : 'category ' + cat, roomId: o.roomId };
    if (cat === 100) {
      const St = globalThis.__habboState, S = globalThis.__habboSummary;
      const u = (St && St.user && St.user(o.id)) || (S && S.room && S.room.users.get(Number(o.id)));
      if (u) Object.assign(r, { kind: UTYPE[u.type] || 'unit', name: u.name, userId: u.id, x: u.x, y: u.y, z: u.z, dir: u.dir, motto: u.motto, figure: u.figure || null, petTypeId: u.petTypeId != null ? u.petTypeId : null, unitType: u.type });
      else r.note = 'unit not in the room list seen by the tool (enter the room with the tool loaded)';
      r.idLabel = 'room index';
    } else if (cat === 10 || cat === 20) {
      r.idLabel = 'furni id';
      try {
        const A = globalThis.__habboHabAssets, f = A && A.roomFurni && A.roomFurni(o.id, cat);
        if (f) {
          if (f.typeId != null) r.typeId = f.typeId;
          if (f.classname) r.classname = f.classname;
          if (f.x != null) r.x = f.x;
          if (f.y != null) r.y = f.y;
          if (f.dir != null) r.dir = f.dir;
        }
      } catch {}
    }
    return r;
  }
  function roomTarget() {
    return roomInfo(room.over);
  }

  // ---------- window tree ----------
  let typeMap = null;
  const typeName = t => { if (!typeMap) { typeMap = safe(() => HK().winTypes && HK().winTypes(), null) || {}; } return typeMap[t] || (t == null ? '?' : 'type ' + t); };
  const rectOf = w => { const r = { x: 0, y: 0, width: 0, height: 0 }; try { w.getGlobalRectangle(r); } catch {} return r; };
  function desktops(wm = HK().wm) {
    const out = []; if (!wm) return out;
    for (let i = 0; i < 8; i++) { const d = safe(() => wm.getDesktop(i)); if (d && !out.includes(d)) out.push(d); }
    return out;
  }
  function deepest(w, x, y, depth) {
    if (depth > 80) return null;
    const kids = safe(() => w.children, []) || [];
    for (let i = kids.length - 1; i >= 0; i--) {
      const k = kids[i]; if (!k || !safe(() => k.visible, false)) continue;
      const r = rectOf(k); if (!(x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height)) continue;
      return deepest(k, x, y, depth + 1) || k;
    }
    return null;
  }
  function hit(x, y, wm) {
    const ds = desktops(wm);
    for (let i = ds.length - 1; i >= 0; i--) { const w = deepest(ds[i], x, y, 0); if (w) return { win: w, layer: i, desktop: ds[i] }; }
    return null;
  }
  function describe(w) {
    const path = []; let p = safe(() => w.parent);
    while (p && path.length < 40) { path.push({ win: p, name: safe(() => p.name, ''), type: typeName(safe(() => p.type)), id: safe(() => p.id) }); p = safe(() => p.parent); }
    return {
      win: w, name: safe(() => w.name, ''), type: typeName(safe(() => w.type)), typeId: safe(() => w.type), id: safe(() => w.id),
      caption: safe(() => w.caption, ''), hasCaption: safe(() => typeof w.caption === 'string', false),
      tags: safe(() => (w.tags || []).slice(0, 10), []), visible: safe(() => w.visible, null),
      children: safe(() => w.numChildren, 0), rect: rectOf(w),
      local: { x: safe(() => w.x, 0), y: safe(() => w.y, 0), width: safe(() => w.width, 0), height: safe(() => w.height, 0) },
      str: safe(() => String(w.toString()).slice(0, 200), ''), path,
    };
  }
  const names = d => [d.name].concat(d.path.map(p => p.name)).filter(Boolean);

  // ---------- stage <-> page mapping ----------
  function canvas() {
    let best = null, area = 0;
    for (const c of document.querySelectorAll('canvas')) { const r = c.getBoundingClientRect(), a = r.width * r.height; if (a > area) { area = a; best = c; } }
    return best;
  }
  function mapping(wm = HK().wm) {
    const c = canvas(), d = desktops(wm)[0]; if (!c) return null;
    const cr = c.getBoundingClientRect(), dr = d ? rectOf(d) : null;
    const sw = dr && dr.width ? dr.width : cr.width, sh = dr && dr.height ? dr.height : cr.height;
    return { left: cr.left, top: cr.top, sx: cr.width / sw, sy: cr.height / sh, stageW: sw, stageH: sh };
  }

  // ---------- overlay (mounted into the tool's shadow root) ----------
  function mount(root, host, { onInspect, onChange, layout } = {}) {
    const box = document.createElement('div'), tip = document.createElement('div'), bar = document.createElement('div'), pin = document.createElement('div');
    box.className = 'dbgbox'; tip.className = 'dbgtip'; bar.className = 'dbgbar'; pin.className = 'dbgbox pin';
    bar.textContent = 'Debug mode - Esc to exit'; bar.title = 'Hover to see what it is, click to inspect (the game does not get the click). Esc to exit.';
    root.append(box, pin, tip, bar);
    let active = false, cur = null, mx = -1, my = -1, raf = 0, pinT = 0, pinWin = null, tipAt = 0;
    const ours = e => safe(() => e.composedPath().includes(host), false);
    const place = (el, r, m) => { el.style.left = m.left + r.x * m.sx + 'px'; el.style.top = m.top + r.y * m.sy + 'px'; el.style.width = Math.max(1, r.width * m.sx) + 'px'; el.style.height = Math.max(1, r.height * m.sy) + 'px'; el.style.display = 'block'; };
    function pick(clientX, clientY, opts = {}) {
      const m = mapping(); if (!m) return null;
      const x = (clientX - m.left) / m.sx, y = (clientY - m.top) / m.sy;
      const h = hit(x, y); const ro = roomTarget();
      const big = h && (h.win === null || (rectOf(h.win).width * rectOf(h.win).height) >= 0.3 * m.stageW * m.stageH);
      // Hover tip hides room under small chrome; clicks should still keep the hovered room object.
      const keepRoom = opts.forceRoom || !h || big;
      return { m, x, y, h, d: h ? describe(h.win) : null, room: ro && keepRoom ? ro : null };
    }
    function inspectPick(clientX, clientY) {
      // Prefer the last tip target so click matches what the user is looking at.
      // Fresh pick alone can drop room.over (or hit a different window) on the same click.
      const fresh = pick(clientX, clientY, { forceRoom: true });
      const tipFresh = cur && (cur.d || cur.room) && (Date.now() - tipAt) < 800;
      let c = tipFresh ? { d: cur.d || null, h: cur.h || null, room: cur.room || null, m: (fresh && fresh.m) || cur.m, x: fresh ? fresh.x : cur.x, y: fresh ? fresh.y : cur.y } : fresh;
      if (!c) c = fresh;
      const ro = roomTarget();
      if (ro && (!c || !c.room)) c = Object.assign({}, c || {}, { room: ro });
      else if (ro && c && c.room && (c.room.id !== ro.id || c.room.category !== ro.category || c.room.typeId == null && ro.typeId != null))
        c = Object.assign({}, c, { room: ro });
      return c && (c.d || c.room) ? c : null;
    }
    function render() {
      raf = 0; if (!active) return;
      cur = pick(mx, my);
      tipAt = Date.now();
      if (!cur || (!cur.d && !cur.room)) { box.style.display = 'none'; tip.style.display = 'none'; return; }
      const { d, m } = cur;
      if (d) place(box, d.rect, m); else box.style.display = 'none';
      const L = [];
      if (cur.room) { const r = cur.room; L.push(`<b>${esc(r.kind)}</b>${r.name ? ' ' + esc(r.name) : ''}`, `${esc(r.idLabel || 'id')} ${esc(r.id)}${r.userId != null ? ' · user id ' + esc(r.userId) : ''}${r.x != null ? ` · at ${r.x},${r.y}` : ''}`); }
      if (d) {
        if (cur.room) L.push('<i>in window</i>');
        L.push(`<b>${esc(d.type)}</b> ${d.name ? '“' + esc(d.name) + '”' : '<i>(no name)</i>'}${d.id ? ' #' + esc(d.id) : ''}`);
        L.push(`${Math.round(d.rect.x)},${Math.round(d.rect.y)} ${Math.round(d.rect.width)}×${Math.round(d.rect.height)} · layer ${cur.h.layer}`);
        const nm = names(d); if (nm.length > 1) L.push('in ' + esc(nm.slice(1, 4).join(' › ')));
        const lay = layout ? layout(d) : null;
        if (lay) L.push(lay);
      }
      tip.innerHTML = L.map(l => `<div>${l}</div>`).join('');
      tip.style.display = 'block';
      const tr = tip.getBoundingClientRect(); let tx = mx + 14, ty = my + 16;
      if (tx + tr.width > innerWidth - 4) tx = mx - tr.width - 10; if (ty + tr.height > innerHeight - 4) ty = my - tr.height - 10;
      tip.style.left = Math.max(2, tx) + 'px'; tip.style.top = Math.max(2, ty) + 'px';
    }
    refreshRoomHud = () => { if (active && !raf) raf = requestAnimationFrame(render); };
    const move = e => { if (!active) return; mx = e.clientX; my = e.clientY; if (ours(e)) { box.style.display = 'none'; tip.style.display = 'none'; return; } if (!raf) raf = requestAnimationFrame(render); };
    const block = e => {
      if (!active || ours(e)) return;
      e.preventDefault(); e.stopImmediatePropagation(); e.stopPropagation();
      if (e.type === 'pointerdown' && e.button === 0) {
        mx = e.clientX; my = e.clientY;
        const c = inspectPick(mx, my);
        if (c && onInspect) onInspect(c);
      }
    };
    const key = e => { if (active && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); set(false); } };
    addEventListener('pointermove', move, { capture: true, passive: true });
    addEventListener('mousemove', move, { capture: true, passive: true });
    for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'touchstart', 'touchend']) addEventListener(t, block, { capture: true });
    addEventListener('keydown', key, true);
    function set(v) {
      v = !!v; if (v === active) return; active = v; installRoomHook();
      if (!v && refreshRoomHud) refreshRoomHud = null;
      bar.style.display = v ? 'block' : 'none'; if (!v) { box.style.display = 'none'; tip.style.display = 'none'; }
      root.host && root.host.classList.toggle('dbg', v);
      if (onChange) onChange(v);
    }
    function flash(w, ms = 2500) { const m = mapping(); if (!m || !w) return; pinWin = w; place(pin, rectOf(w), m); clearTimeout(pinT); pinT = setTimeout(() => { pin.style.display = 'none'; pinWin = null; }, ms); }
    function updatePin(w) { if (!pinWin || pin.style.display === 'none') return; if (w && pinWin !== w) return; const m = mapping(); if (m) place(pin, rectOf(pinWin), m); }
    return { set, get active() { return active; }, flash, updatePin, pick, get current() { return cur; } };
  }

  // ---------- inspector export (full tree, layout XML, related model) ----------
  const layouts = { byName: new Map(), byWin: typeof WeakMap !== 'undefined' ? new WeakMap() : null, last: null };
  function serializeLayoutXml(e) {
    if (e == null) return null;
    if (typeof e === 'string') return e;
    try { if (typeof e.toXMLString === 'function') { const s = e.toXMLString(); if (s) return String(s); } } catch {}
    try { if (e.content && typeof e.content === 'string') return e.content; } catch {}
    try {
      const L = globalThis.__habboThemeLive;
      const el = L && L.toDom ? L.toDom(e) : (e.nodeType ? e : (e.documentElement || (e.toDomElement && e.toDomElement())));
      if (el && typeof XMLSerializer !== 'undefined') return new XMLSerializer().serializeToString(el);
      if (el && el.outerHTML) return el.outerHTML;
    } catch {}
    try { const s = String(e); if (s && s.includes('<') && s.length < 2e6) return s; } catch {}
    return null;
  }
  function layoutNameOf(xml) {
    if (!xml) return '';
    try { const L = globalThis.__habboThemeLive; if (L && L.layoutNameOf) { const n = L.layoutNameOf(xml); if (n) return n; } } catch {}
    const s = typeof xml === 'string' ? xml : (serializeLayoutXml(xml) || '');
    const m = s.match(/\bname\s*=\s*["']([^"']+)["']/);
    return m ? m[1] : '';
  }
  function layoutXmlCap(e) {
    const xml = serializeLayoutXml(e);
    if (!xml) return;
    const name = layoutNameOf(xml) || '';
    const rec = { name, xml, at: Date.now() };
    if (name) layouts.byName.set(name, rec);
    layouts.last = rec;
  }
  function layoutXmlBind(win, e) {
    if (!win) return;
    const xml = e != null ? serializeLayoutXml(e) : null;
    const name = layoutNameOf(xml) || '';
    const rec = (name && layouts.byName.get(name)) || (xml ? { name, xml, at: Date.now() } : layouts.last);
    if (rec && layouts.byWin) try { layouts.byWin.set(win, rec); } catch {}
  }
  function layoutXmlOf(w) {
    if (!w) return null;
    let cur = w;
    for (let i = 0; i < 40 && cur; i++) {
      let rec = null;
      try { rec = layouts.byWin && layouts.byWin.get(cur); } catch {}
      if (rec) return rec;
      const nm = safe(() => cur.name, '');
      if (nm && layouts.byName.has(nm)) return layouts.byName.get(nm);
      cur = safe(() => cur.parent);
    }
    return null;
  }
  function colorOf(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return n == null ? null : n;
    const a = (n >>> 24) & 255, r = (n >>> 16) & 255, g = (n >>> 8) & 255, b = n & 255;
    const hex = '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
    return a ? { value: n >>> 0, hex, alpha: a } : { value: n >>> 0, hex };
  }
  function fnName(v) {
    if (v == null) return null;
    if (typeof v === 'string') return v.length < 160 ? v : v.slice(0, 160);
    if (typeof v !== 'function') return null;
    return v.name || v.displayName || null;
  }
  function assetName(v, depth) {
    if (v == null || (depth || 0) > 3) return null;
    if (typeof v === 'string') {
      if (!v || v.length > 240 || /^(data:|blob:)/i.test(v) || v.indexOf('\0') >= 0) return null;
      return v;
    }
    if (typeof v !== 'object') return null;
    if (typeof ArrayBuffer !== 'undefined' && (ArrayBuffer.isView(v) || v instanceof ArrayBuffer)) return null;
    for (const k of ['name', 'assetName', 'assetNameOrId', 'libraryName', 'id', 'url', 'src']) {
      try {
        const n = v[k];
        if (typeof n === 'string' && n && n.length < 240 && !/^(data:|blob:)/i.test(n)) return n;
      } catch {}
    }
    return null;
  }
  function collectAssets(w) {
    const out = [], seen = new Set();
    const add = (from, v) => { const n = assetName(v); if (n && !seen.has(from + ':' + n)) { seen.add(from + ':' + n); out.push({ from, name: n }); } };
    for (const k of ['bitmap', 'asset', 'icon', 'backgroundAsset', 'bitmapAsset', 'graphic', 'texture', 'styleAsset']) add(k, safe(() => w[k]));
    const st = safe(() => w.style);
    if (st && typeof st === 'object') add('style.asset', safe(() => st.asset || st.bitmap || st.name));
    return out.length ? out : undefined;
  }
  function limitsOf(l) {
    if (!l || typeof l !== 'object') return null;
    const o = {};
    for (const k of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
      const v = safe(() => l[k]);
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      if (k.startsWith('min') && v <= Number.MIN_SAFE_INTEGER + 1) continue;
      if (k.startsWith('max') && v >= Number.MAX_SAFE_INTEGER - 1) continue;
      o[k] = v;
    }
    return Object.keys(o).length ? o : null;
  }
  function propsOf(w) {
    const raw = safe(() => w.properties);
    if (!raw) return undefined;
    if (Array.isArray(raw)) {
      if (!raw.length) return undefined;
      return raw.slice(0, 80).map(p => {
        if (p == null || typeof p !== 'object') return p;
        const o = {};
        for (const k of Object.keys(p).slice(0, 20)) {
          const v = p[k];
          if (typeof v === 'function') continue;
          if (v && typeof v === 'object' && typeof ArrayBuffer !== 'undefined' && (ArrayBuffer.isView(v) || v.buffer instanceof ArrayBuffer)) continue;
          if (typeof v === 'string' && (v.length > 240 || /^(data:|blob:)/i.test(v))) { o[k] = v.slice(0, 40) + '…'; continue; }
          o[k] = (v && typeof v === 'object') ? (assetName(v) || String(v).slice(0, 80)) : v;
        }
        return o;
      });
    }
    return undefined;
  }
  function floorModel(w) {
    const ed = globalThis.__hkFloor;
    if (!ed) return null;
    let fp = null;
    try { fp = typeof ed.__hkFP === 'function' ? ed.__hkFP() : (typeof globalThis.__hkFP === 'function' ? globalThis.__hkFP() : null); } catch { fp = null; }
    if (!fp) return null;
    const root = safe(() => (typeof fp.win === 'function' ? fp.win() : fp.win)) || ed;
    let cur = w, ok = w === ed || w === root;
    for (let i = 0; i < 48 && cur && !ok; i++) { if (cur === root || cur === ed) ok = true; else cur = safe(() => cur.parent); }
    if (!ok) return null;
    const door = safe(() => {
      const m = fp.model;
      const p = m && (m.entryPoint || m.door || m.entry);
      if (!p) return null;
      const o = { x: p.x, y: p.y };
      if (p.dir != null) o.dir = p.dir;
      else if (m && m.dir != null) o.dir = m.dir;
      return o;
    });
    const size = safe(() => {
      const sz = typeof fp.size === 'function' ? fp.size() : fp.size;
      if (!sz) return null;
      if (Array.isArray(sz)) return { w: sz[0], h: sz[1] };
      if (sz.width != null) return { w: sz.width, h: sz.height };
      return sz;
    });
    const heightmap = safe(() => {
      if (typeof fp.heightmap === 'function') return fp.heightmap();
      if (typeof fp.heightmap === 'string') return fp.heightmap;
      const m = fp.model;
      if (m && typeof m.getData === 'function') return m.getData();
      return (m && (m.data || m.heightmap)) || null;
    });
    return {
      kind: 'floor-editor',
      heightmap: heightmap || undefined,
      door: door || undefined,
      size: size || undefined,
      height: safe(() => (typeof fp.height === 'function' ? fp.height() : fp.height)),
      maxHeight: safe(() => (typeof fp.maxHeight === 'function' ? fp.maxHeight() : fp.maxHeight)),
      fits: safe(() => { if (typeof fp.fits !== 'function' || !size) return null; return fp.fits(size.w, size.h); }),
    };
  }
  function dumpNode(w, depth, acc) {
    if (!w || depth > 24 || acc.n > 2000) return null;
    acc.n++;
    const r = rectOf(w);
    const typ = safe(() => w.type);
    const ctor = safe(() => w.constructor && w.constructor.name, '') || '';
    const node = {
      class: (ctor && ctor.length > 1 && ctor !== 'Object') ? ctor : undefined,
      type: typeName(typ),
      typeId: typ,
      name: safe(() => w.name, '') || '',
      id: safe(() => w.id, 0),
      tags: safe(() => { const t = w.tags; return Array.isArray(t) ? t.slice(0, 20) : (t != null ? [String(t)] : []); }, []),
      visible: safe(() => w.visible, null),
      color: colorOf(safe(() => w.color)),
      background: safe(() => w.background, null),
      caption: safe(() => w.caption, '') || '',
      style: safe(() => { const st = w.style; return (st && typeof st === 'object') ? (assetName(st) || st.id || undefined) : st; }, null),
      param: safe(() => w.param, null),
      state: safe(() => w.state, null),
      alpha: safe(() => w.alpha, null),
      blend: safe(() => w.blend, null),
      clipping: safe(() => w.clipping, null),
      ignoreMouseEvents: safe(() => w.ignoreMouseEvents, null),
      immediateClickMode: safe(() => w.immediateClickMode, null),
      mouseThreshold: safe(() => w.mouseThreshold, null),
      dynamicStyle: safe(() => w.dynamicStyle, null),
      dynamicStyleColor: colorOf(safe(() => w.dynamicStyleColor)),
      procedure: fnName(safe(() => w.procedure)),
      limits: limitsOf(safe(() => w.limits)),
      properties: propsOf(w),
      assets: collectAssets(w),
    };
    node.rect = { x: r.x, y: r.y, w: r.width, h: r.height };
    const kids = safe(() => w.children, []) || [];
    node.children = kids.map(k => dumpNode(k, depth + 1, acc)).filter(Boolean);
    return node;
  }
  function dumpWin(w, opts) {
    opts = opts || {};
    installDump();
    const acc = { n: 0 };
    const tree = dumpNode(w, 0, acc);
    const lay = layoutXmlOf(w);
    const model = floorModel(w);
    const h = HK();
    return {
      app: 'Habbo Hook',
      version: (h && h.extVersion) || undefined,
      build: opts.build || (h && h.build) || undefined,
      exportedAt: new Date().toISOString(),
      nodes: acc.n,
      selected: tree,
      layout: lay ? { name: lay.name || '', xml: lay.xml } : null,
      model: model || null,
    };
  }
  function dumpAll(opts) {
    opts = opts || {};
    installDump();
    const ds = desktops(opts.wm);
    const windows = [];
    for (const d of ds) {
      const kids = safe(() => d.children, []) || [];
      for (const k of kids) windows.push(dumpWin(k, opts));
    }
    const h = HK();
    return { app: 'Habbo Hook', version: (h && h.extVersion) || undefined, build: opts.build || undefined, exportedAt: new Date().toISOString(), windows };
  }
  function installDump() {
    const h = globalThis.__habboHook;
    if (!h) return;
    h.dumpWin = dumpWin;
    h.dumpAll = dumpAll;
    h.layoutXmlCap = layoutXmlCap;
    h.layoutXmlBind = layoutXmlBind;
    h.layoutXmlOf = layoutXmlOf;
  }
  installDump();

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const status = () => ({ wm: !!HK().wm, types: !!HK().winTypes, roomEvents: room.events, desktops: desktops().length });
  const api = { mount, hit, deepest, describe, desktops, rectOf, typeName, names, roomEv, installRoomHook, roomObjectRemoved, roomInfo, roomTarget, room, mapping, status, CAT, UTYPE, resetTypes: () => (typeMap = null), dumpWin, dumpAll, layoutXmlCap, layoutXmlBind, layoutXmlOf, serializeLayoutXml, layoutNameOf };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboDebug = api;
})();
