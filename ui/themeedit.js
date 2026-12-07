// Theme editor: recolour Habbo window chrome by editing layout XML color attributes
(() => {
  const DEFAULT = '#418db0';
  const PRESETS = [
    { id: 'habbo', name: 'Classic blue', hex: '#418db0' },
    { id: 'pink', name: 'Pink', hex: '#c45a8c' },
    { id: 'purple', name: 'Purple', hex: '#7a5ea8' },
    { id: 'green', name: 'Green', hex: '#4a8f62' },
    { id: 'red', name: 'Red', hex: '#b04545' },
    { id: 'orange', name: 'Orange', hex: '#c47a3a' },
    { id: 'teal', name: 'Teal', hex: '#2a8a8a' },
    { id: 'grey', name: 'Grey', hex: '#6a6a6a' }
  ];
  const FEATURED = [
    { id: 'friends', label: 'Friends list', files: [['habbo-friend-list-com', 'main_window_xml']] },
    { id: 'navigator', label: 'Navigator', files: [['habbo-new-navigator', 'navigator_frame_2_xml'], ['habbo-navigator-com', 'grs_main_window_xml'], ['habbo-navigator-com', 'grs_main_window_new_xml']] },
    { id: 'catalog', label: 'Catalog', files: [['habbo-catalog-com', 'catalog_ubuntu'], ['habbo-catalog-com', 'catalog_ubuntu_with_tabs']] },
    { id: 'inventory', label: 'Inventory', files: [['habbo-inventory-com', 'inventory_xml']] },
    { id: 'avatar', label: 'Avatar editor', files: [['habbo-avatar-editor-com', 'AvatarEditorFrame']] },
    { id: 'alerts', label: 'Alerts', files: [['habbo-window-manager-com', 'habbo_window_alert_xml']] },
    { id: 'quests', label: 'Daily tasks', files: [['habbo-quest-engine-com', 'daily_tasks_xml']] }
  ];
  const STYLE_BUNDLE = 'habbo-window-manager-com';
  const STYLE_FILE = 'habbo_element_description_xml';
  const HE = () => globalThis.__habboHabEdit;
  const TL = () => globalThis.__habboThemeLive;
  const td = new TextDecoder();
  const te = new TextEncoder();
  const keyOf = (b, n) => b + '|' + n;

  function toHab(css) {
    const h = String(css || '').replace(/^#/, '').toLowerCase();
    if (!/^[0-9a-f]{6}$/.test(h)) throw new Error('colour must be #rrggbb');
    return '0xff' + h;
  }
  function toCss(hab) {
    if (!hab) return null;
    const h = String(hab).trim().toLowerCase().replace(/^0x/, '');
    if (/^[0-9a-f]{8}$/.test(h)) return '#' + h.slice(2);
    if (/^[0-9a-f]{6}$/.test(h)) return '#' + h;
    if (/^0[0-9a-f]{6}$/.test(h)) return '#' + h.slice(1); // official typo 0x0418db0
    return null;
  }
  function pickerValue(css) {
    const fromHab = toCss(css);
    if (fromHab) return fromHab;
    const s = String(css || '').trim().toLowerCase().replace(/^#/, '');
    if (/^[0-9a-f]{6}$/.test(s)) return '#' + s;
    if (/^[0-9a-f]{8}$/.test(s)) return '#' + s.slice(2);
    return DEFAULT;
  }
  function isDefaultBlue(css) { return !!(css && css.toLowerCase() === DEFAULT); }
  function attr(tag, name) {
    const m = new RegExp('\\s' + name + '="([^"]*)"', 'i').exec(tag);
    return m ? m[1] : '';
  }
  function firstFrameTag(xml) {
    const m = /<frame\b[^>]*>/i.exec(xml || '');
    return m ? m[0] : null;
  }
  function parseFirstFrameColor(xml) {
    const tag = firstFrameTag(xml);
    if (!tag) return null;
    const c = attr(tag, 'color');
    return c ? toCss(c) : null;
  }
  function setFirstFrameColor(xml, css) {
    const hab = toHab(css);
    const tag = firstFrameTag(xml);
    if (!tag) throw new Error('no <frame> in layout');
    if (!/\scolor="/i.test(tag)) throw new Error('frame has no color attribute');
    const next = tag.replace(/\scolor="0x[0-9a-fA-F]+"/i, ' color="' + hab + '"');
    return xml.replace(tag, next);
  }
  function setElementFrameColors(xml, css, opts) {
    const frames = (opts && opts.frames) || ['0', '3'];
    const headers = (opts && opts.headers) || ['0'];
    const hab = toHab(css);
    return xml.replace(/<window\b[^>]*>/g, tag => {
      const type = attr(tag, 'type'), style = attr(tag, 'style');
      const hit = (type === 'frame' && frames.includes(style)) || (type === 'header' && headers.includes(style));
      if (!hit || !/\scolor="/i.test(tag)) return tag;
      return tag.replace(/\scolor="0x[0-9a-fA-F]+"/i, ' color="' + hab + '"');
    });
  }
  function isLayout(text) {
    return /<layout[\s>]/.test(text) && /<frame\b/i.test(text);
  }
  function looksText(bytes) {
    if (!bytes || !bytes.length) return false;
    const n = Math.min(bytes.length, 80);
    for (let i = 0; i < n; i++) if (bytes[i] === 0) return false;
    return true;
  }
  async function originalText(bundle, name) {
    const HAB = globalThis.__habboHab;
    const hab = await HE().original(bundle);
    const f = hab.files.get(name);
    if (!f) return null;
    const bytes = HAB && HAB.ensure ? await HAB.ensure(f) : f.bytes;
    return bytes ? td.decode(bytes) : null;
  }
  async function currentText(build, bundle, name) {
    const ed = await HE().getEdits(build, bundle);
    if (ed.files && ed.files[name]) return td.decode(ed.files[name]);
    return originalText(bundle, name);
  }
  async function writeText(build, bundle, name, text) {
    await HE().setFile(build, bundle, name, te.encode(text));
  }

  const discCache = new Map(); // build -> [{bundle,name,label,orig,cur,caption}]
  async function discover(build, force) {
    if (!force && discCache.has(build)) return discCache.get(build);
    const out = [];
    const bundles = HE().BUNDLES || [];
    for (const bundle of bundles) {
      let hab;
      try { hab = await HE().original(bundle); } catch { continue; }
      const ed = await HE().getEdits(build, bundle);
      const HAB = globalThis.__habboHab;
      for (const [name, f] of hab.files) {
        if (!f || !HAB.isText(f)) continue;
        // skip non-layout names before unpacking
        if (!/layout|_xml$/i.test(name)) continue;
        let bytes;
        try { bytes = HAB.ensure ? await HAB.ensure(f) : f.bytes; } catch { continue; }
        if (!looksText(bytes)) continue;
        const orig = td.decode(bytes);
        if (!isLayout(orig)) continue;
        const oc = parseFirstFrameColor(orig);
        if (!oc) continue;
        const curText = ed.files && ed.files[name] ? td.decode(ed.files[name]) : orig;
        const tag = firstFrameTag(orig);
        const caption = (tag && (attr(tag, 'name') || attr(tag, 'caption'))) || name;
        const layout = layoutNameOf(orig);
        const frame = frameNameOf(orig);
        const feat = FEATURED.find(x => x.files.some(([b, n]) => b === bundle && n === name));
        const L = TL();
        const stored = L && L.colorForMeta && L.colorForMeta({ layout, frame, id: feat && feat.id });
        const parsed = parseFirstFrameColor(curText) || oc;
        const kind = (L && L.classify && L.classify(bundle, name)) || 'live';
        const cur = (kind === 'live' && stored) ? stored : parsed;
        out.push({ bundle, name, orig: oc, cur, caption, layout, frame, kind, id: feat && feat.id, label: labelOf(bundle, name, caption) });
      }
    }
    discCache.set(build, out);
    return out;
  }
  function labelOf(bundle, name, caption) {
    const feat = FEATURED.find(t => t.files.some(([b, n]) => b === bundle && n === name));
    if (feat) return feat.label;
    const cap = String(caption || '').replace(/^%24%7B/, '').replace(/%7D$/, '');
    return cap && cap !== name ? (name + ' - ' + cap) : name;
  }
  function invalidate(build) { discCache.delete(build); }

  function registerFile(bundle, name, xml, css, id) {
    const L = TL();
    const meta = { layout: (L && L.layoutNameOf(xml)) || layoutNameOf(xml), frame: (L && L.frameNameOf(xml)) || frameNameOf(xml), id };
    if (L && L.registerOverride) L.registerOverride(meta, css);
    else registerOverride(meta, css);
    return meta;
  }
  async function applyFiles(build, files, css, opts) {
    const id = opts && opts.id;
    const L = TL();
    for (const [bundle, name] of files) {
      let text;
      try { text = await originalText(bundle, name); } catch { try { text = await currentText(build, bundle, name); } catch { continue; } }
      if (!text || !parseFirstFrameColor(text)) continue;
      registerFile(bundle, name, text, css, id);
      const live = !(L && L.isReloadFile) || !L.isReloadFile(bundle, name);
      if (live) continue; // LIVE: store + hook only, no .hab client edit
      const cur = await currentText(build, bundle, name);
      if (!cur) continue;
      const next = setFirstFrameColor(cur, css);
      if (next !== cur) await writeText(build, bundle, name, next);
    }
    if (L && L.setBuild) L.setBuild(build);
    if (L && L.saveStore) L.saveStore();
    invalidate(build);
  }
  async function applyAll(build, css) {
    const all = await discover(build);
    const files = [];
    for (const row of all) {
      // Recolour every layout whose original colour was the default classic blue.
      if (isDefaultBlue(row.orig)) files.push([row.bundle, row.name]);
    }
    await applyFiles(build, files, css);
    const L = TL();
    if (L && L.setAllColor) L.setAllColor(css);
    try {
      const text = await currentText(build, STYLE_BUNDLE, STYLE_FILE);
      if (text) await writeText(build, STYLE_BUNDLE, STYLE_FILE, setElementFrameColors(text, css));
    } catch {}
    invalidate(build);
  }
  async function applyFeatured(build, id, css) {
    const t = FEATURED.find(x => x.id === id);
    if (!t) throw new Error('unknown window ' + id);
    await applyFiles(build, t.files, css, { id: t.id });
  }
  async function resetAll(build) {
    const all = await discover(build);
    for (const row of all) {
      const text = await currentText(build, row.bundle, row.name);
      if (!text) continue;
      if (row.orig && parseFirstFrameColor(text) !== row.orig) {
        await writeText(build, row.bundle, row.name, setFirstFrameColor(text, row.orig));
      }
    }
    try {
      const orig = await originalText(STYLE_BUNDLE, STYLE_FILE);
      const cur = await currentText(build, STYLE_BUNDLE, STYLE_FILE);
      if (orig && cur && orig !== cur) {
        // Restore only the style-0/3 frame and style-0 header colours from the original.
        const o0 = colourOfStyle(orig, 'frame', '0') || DEFAULT;
        let next = cur;
        if (colourOfStyle(cur, 'frame', '0') !== colourOfStyle(orig, 'frame', '0')
          || colourOfStyle(cur, 'frame', '3') !== colourOfStyle(orig, 'frame', '3')
          || colourOfStyle(cur, 'header', '0') !== colourOfStyle(orig, 'header', '0')) {
          next = setElementFrameColors(cur, o0);
          if (next !== orig && colourOfStyle(orig, 'frame', '0') === colourOfStyle(orig, 'frame', '3')) await writeText(build, STYLE_BUNDLE, STYLE_FILE, next);
          else await writeText(build, STYLE_BUNDLE, STYLE_FILE, orig);
        }
      }
    } catch {}
    const L = TL();
    if (L) {
      try {
        if (L.clearOverrides) L.clearOverrides();
        for (const row of all) {
          if (row.orig && L.registerOverride) L.registerOverride({ layout: row.layout, frame: row.frame, id: row.id }, row.orig);
        }
        if (L.setAllColor) L.setAllColor(null);
        if (L.setBuild) L.setBuild(build);
        if (L.saveStore) L.saveStore();
        if (L.migrateHabEdits) await L.migrateHabEdits(build);
      } catch {}
    }
    invalidate(build);
  }
  function colourOfStyle(xml, type, style) {
    const re = new RegExp('<window\\b[^>]*type="' + type + '"[^>]*>', 'g');
    let m;
    while ((m = re.exec(xml))) {
      if (attr(m[0], 'style') === style) return toCss(attr(m[0], 'color'));
    }
    return null;
  }

  function layoutNameOf(xml) {
    const m = /<layout\b[^>]*\sname="([^"]+)"/i.exec(xml || '');
    return m ? m[1] : '';
  }
  function frameNameOf(xml) {
    const tag = firstFrameTag(xml);
    return tag ? attr(tag, 'name') : '';
  }

  // ---- live preview (same-session; hab edits still persist for reload) ----
  const overrides = new Map();
  const lastStatus = new Map(); // row key or featured id -> { id, label, note, tinted, seen }
  const DEBOUNCE_MS = 120;

  function hookReady() {
    const L = TL();
    if (L && L.hookReady) return L.hookReady();
    try {
      const h = globalThis.__habboHook;
      if (!h) return false;
      if (h.layoutXmlReady) return true;
      const r = h.patchReport;
      return Array.isArray(r) && r.indexOf('theme-layout-xml') >= 0;
    } catch { return false; }
  }
  function toDom(e) {
    if (!e) return null;
    try {
      if (typeof Element !== 'undefined' && e instanceof Element) return e;
      if (typeof e.toDomElement === 'function') return e.toDomElement();
      if (e.documentElement) return e.documentElement;
    } catch {}
    return null;
  }
  function firstFrameEl(el) {
    if (!el) return null;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'frame') return el;
    try { return (el.querySelector && el.querySelector('frame')) || null; } catch { return null; }
  }
  function layoutEl(el) {
    if (!el) return null;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'layout') return el;
    try { return (el.querySelector && el.querySelector('layout')) || el; } catch { return el; }
  }
  function registerOverride(meta, css) {
    const L = TL();
    if (L && L.registerOverride) {
      const hab = L.registerOverride(meta, css);
      if (L.saveStore) L.saveStore();
      return hab;
    }
    const hab = toHab(css);
    const m = meta || {};
    if (m.layout) overrides.set('layout:' + m.layout, hab);
    if (m.frame) overrides.set('frame:' + m.frame, hab);
    if (m.id) overrides.set('id:' + m.id, hab);
    if (m.layout === 'catalog_ubuntu' || m.layout === 'catalog_ubuntu_with_tabs' || m.frame === 'catalog_main_container') overrides.set('id:catalog', hab);
    return hab;
  }
  function registerFromXml(xml, css) {
    return registerOverride({ layout: layoutNameOf(xml), frame: frameNameOf(xml) }, css);
  }
  function clearOverrides() { const L = TL(); if (L && L.clearOverrides) L.clearOverrides(); else overrides.clear(); }

  function layoutXml(e) {
    const L = TL();
    if (L && L.layoutXml) return L.layoutXml(e);
    try {
      const el = toDom(e);
      if (!el || !overrides.size) return e;
      const layout = layoutEl(el);
      const lname = layout && layout.getAttribute && layout.getAttribute('name');
      const frame = firstFrameEl(el);
      const fname = frame && frame.getAttribute && frame.getAttribute('name');
      const hab = (lname && overrides.get('layout:' + lname)) || (fname && overrides.get('frame:' + fname));
      if (!hab || !frame || typeof frame.setAttribute !== 'function') return e;
      if (frame.getAttribute('color') !== hab) frame.setAttribute('color', hab);
    } catch {}
    return e;
  }
  function layoutColor(id) {
    const L = TL();
    if (L && L.layoutColor) return L.layoutColor(id);
    try {
      if (!overrides.size) return null;
      const keys = [];
      if (id === 'catalog') keys.push('id:catalog', 'layout:catalog_ubuntu', 'layout:catalog_ubuntu_with_tabs', 'frame:catalog_main_container');
      else if (id) keys.push('id:' + id, 'layout:' + id, 'frame:' + id);
      for (const k of keys) {
        const hab = overrides.get(k);
        if (!hab) continue;
        const n = parseInt(String(hab).replace(/^0x/i, ''), 16) >>> 0;
        if (n) return n;
      }
    } catch {}
    return null;
  }
  function installLayoutHook() {
    try {
      const L = TL();
      if (L && L.install) L.install();
      const h = globalThis.__habboHook;
      if (h) {
        if (h.layoutXml !== layoutXml) h.layoutXml = layoutXml;
        if (h.layoutColor !== layoutColor) h.layoutColor = layoutColor;
      }
    } catch {}
  }
  installLayoutHook();

  function desktops(wm) {
    const out = [];
    if (!wm || typeof wm.getDesktop !== 'function') return out;
    for (let i = 0; i < 8; i++) {
      let d = null;
      try { d = wm.getDesktop(i); } catch { continue; }
      if (d && out.indexOf(d) < 0) out.push(d);
    }
    return out;
  }
  function walkWin(w, fn, depth, n) {
    if (!w || depth > 40 || n.count > 4000) return;
    n.count++;
    try { fn(w, depth); } catch {}
    let kids = null;
    try { kids = w.children; } catch {}
    if (kids && kids.length) {
      for (let i = 0; i < kids.length; i++) walkWin(kids[i], fn, depth + 1, n);
      return;
    }
    let num = 0;
    try { num = w.numChildren || 0; } catch { return; }
    for (let i = 0; i < num; i++) {
      let c = null;
      try { c = w.getChildAt(i); } catch { continue; }
      walkWin(c, fn, depth + 1, n);
    }
  }
  // Match open windows by frame name, layout tags, or a distinctive child
  function matchersFromRow(r) {
    const names = [], tags = [], children = [];
    if (!r) return { names, tags, children };
    if (typeof r === 'string') { if (r && r !== 'all') names.push(r); return { names, tags, children }; }
    if (r.frame) names.push(r.frame);
    if (r.names) names.push(...r.names);
    if (r.tags) tags.push(...r.tags);
    if (r.children) children.push(...r.children);
    const layout = r.layout || '', name = r.name || '', frame = r.frame || '';
    if (layout === 'navigator_frame_2' || name === 'navigator_frame_2_xml') children.push('navigator_entry_row_container');
    if (layout === 'catalog_ubuntu' || layout === 'catalog_ubuntu_with_tabs' || frame === 'catalog_main_container') {
      names.push('catalog_main_container');
      tags.push('habbo_catalog');
    }
    return { names, tags, children };
  }
  function mergeMatchers(targets) {
    const names = new Set(), tags = new Set(), children = new Set();
    const list = Array.isArray(targets) ? targets : (targets ? [targets] : []);
    for (const r of list) {
      const m = matchersFromRow(r);
      for (const x of (m.names || [])) if (x) names.add(x);
      for (const x of (m.tags || [])) if (x) tags.add(x);
      for (const x of (m.children || [])) if (x) children.add(x);
    }
    return { names, tags, children };
  }
  function winHasTag(w, tag) {
    try {
      const t = w.tags;
      if (Array.isArray(t) && t.indexOf(tag) >= 0) return true;
    } catch {}
    return false;
  }
  function winHasChild(w, name) {
    try { if (typeof w.findChildByName === 'function') return !!w.findChildByName(name); } catch {}
    return false;
  }
  function windowMatches(w, depth, m) {
    let name = '';
    try { name = w.name || ''; } catch {}
    if (name && m.names.has(name)) return true;
    if (m.tags.size) { for (const tag of m.tags) if (winHasTag(w, tag)) return true; }
    // Distinctive children only on likely top-level frames, not every descendant.
    if (m.children.size && depth >= 1 && depth <= 2) {
      for (const c of m.children) if (winHasChild(w, c)) return true;
    }
    return false;
  }
  function retint(targets, hab, opts) {
    const L = TL();
    if (L && L.retint) return L.retint(targets, hab, opts);
    const m = mergeMatchers(targets);
    const out = { seen: 0, tinted: 0, ready: hookReady() };
    if (!m.names.size && !m.tags.size && !m.children.size) return out;
    const dry = !!(opts && opts.dry);
    let num = 0;
    if (!dry) {
      try { num = parseInt(String(hab).replace(/^0x/i, ''), 16) >>> 0; } catch { return out; }
      if (!num) return out;
    }
    let wm = null;
    try { wm = globalThis.__habboHook && globalThis.__habboHook.wm; } catch {}
    if (!wm) return out;
    const n = { count: 0 };
    for (const desk of desktops(wm)) {
      walkWin(desk, (w, depth) => {
        if (depth < 1) return; // skip the desktop itself
        if (!windowMatches(w, depth, m)) return;
        out.seen++;
        if (dry) return;
        try {
          w.color = num;
          if (typeof w.invalidate === 'function') w.invalidate();
          out.tinted++;
        } catch {}
      }, 0, n);
    }
    return out;
  }
  function findOpen(targets) { const L = TL(); if (L && L.findOpen) return L.findOpen(targets); return retint(targets, null, { dry: true }); }
  function previewStatus(targets, hab, opts) {
    const o = opts || {};
    const note = o.note || (o.stylesReload ? 'Style defaults need reload' : '');
    if (!hookReady() && !o.assumeHook) return { id: 'reload', label: 'Reload needed', tinted: 0, seen: 0, note };
    const t = o.dry || hab == null ? findOpen(targets) : retint(targets, hab);
    if (t.seen > 0 && (o.dry || hab == null || t.tinted > 0)) return { id: 'live', label: 'Live', tinted: t.tinted, seen: t.seen, note };
    return { id: 'reopen', label: 'Reopen', tinted: t.tinted, seen: t.seen, note };
  }
  function maybeSyncHud(css) {
    try {
      const ui = globalThis.__habboHookUI;
      if (ui && typeof ui.syncHudFromGame === 'function') ui.syncHudFromGame(css);
    } catch {}
  }

  function badge(st) {
    if (!st) return '';
    const extra = st.note ? ` title="${esc(st.note)}"` : '';
    const dot = st.open ? '<i class="teopen" title="Currently open"></i>' : '';
    return `<span class="testat ${esc(st.id)}"${extra}>${esc(st.label)}${dot}</span>`;
  }
  function setRowStatus(host, sel, st) {
    if (!host || !st) return;
    const row = host.querySelector(sel);
    if (!row) return;
    let b = row.querySelector('.testat');
    if (!b) { b = document.createElement('span'); row.appendChild(b); }
    b.className = 'testat ' + st.id;
    b.textContent = st.label;
    if (st.open) {
      let d = b.querySelector('.teopen');
      if (!d) { d = document.createElement('i'); d.className = 'teopen'; d.title = 'Currently open'; b.appendChild(d); }
    }
    if (st.note) b.title = st.note; else if (!st.open) b.removeAttribute('title');
  }
  function updatePreviewColor(host, title, hex) {
    if (!host) return;
    const w = [...host.querySelectorAll('.teprevw')].find(e => e.dataset.title === title);
    const hd = w && w.querySelector('.teprevhd');
    if (hd) hd.style.background = hex;
  }

  function preview(hex, title) {
    const c = hex || DEFAULT;
    return `<div class="teprevw" data-title="${esc(title)}"><div class="teprevhd" style="background:${esc(c)}">${esc(title)}</div><div class="teprevbd">preview</div></div>`;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function uniqueColor(vals) {
    const u = [...new Set(vals.filter(Boolean).map(v => v.toLowerCase()))];
    return u.length === 1 ? u[0] : null;
  }

  async function state(build) {
    const rows = await discover(build);
    const by = new Map(rows.map(r => [keyOf(r.bundle, r.name), r]));
    const featured = [];
    for (const t of FEATURED) {
      const present = t.files.map(([b, n]) => by.get(keyOf(b, n))).filter(Boolean);
      if (!present.length) continue;
      featured.push({ id: t.id, label: t.label, color: uniqueColor(present.map(r => r.cur)) || DEFAULT, mixed: !uniqueColor(present.map(r => r.cur)), files: present });
    }
    const used = new Set(FEATURED.flatMap(t => t.files.map(([b, n]) => keyOf(b, n))));
    const others = rows.filter(r => !used.has(keyOf(r.bundle, r.name)));
    const allBlue = rows.filter(r => isDefaultBlue(r.orig));
    const allColor = uniqueColor(allBlue.map(r => r.cur)) || DEFAULT;
    return { featured, others, allBlue, allColor, allMixed: !uniqueColor(allBlue.map(r => r.cur)), nBlue: allBlue.length };
  }

  function render(st) {
    const presets = PRESETS.map(p => `<button type="button" class="tepre" data-hex="${p.hex}" title="${esc(p.name)}"><i style="background:${p.hex}"></i>${esc(p.name)}</button>`).join('');
    const feat = st.featured.map(t => `<div class="terow" data-id="${esc(t.id)}"><label>${esc(t.label)}${t.mixed ? ' <span class="legend">(mixed)</span>' : ''}<input type="color" data-feat="${esc(t.id)}" value="${esc(pickerValue(t.color))}"></label>${badge(lastStatus.get(t.id))}</div>`).join('');
    const prev = st.featured.map(t => preview(t.color, t.label)).join('');
    const other = st.others.map(r => `<div class="terow" data-okey="${esc(keyOf(r.bundle, r.name))}"><label title="${esc(r.bundle + '/' + r.name)}">${esc(r.label)} <span class="legend">${esc(r.bundle)}</span><input type="color" data-b="${esc(r.bundle)}" data-n="${esc(r.name)}" value="${esc(pickerValue(r.cur))}"></label>${badge(lastStatus.get(keyOf(r.bundle, r.name)))}</div>`).join('');
    const allSt = lastStatus.get('all');
    return `<div class="thed">
      <div class="cp"><b>Theme editor</b><span class="legend">Recolours Habbo window chrome (frames and title bars). Live windows are stored in this extension and applied on the next open (and to already-open windows) with no reload and no client .hab edit. Style defaults still need Apply &amp; reload.</span></div>
      <div class="note">Classic windows each have their own layout <code>color</code>, so the friends list can be one colour and the navigator another. “All classic windows” also updates the shared style 0 / 3 defaults (those style defaults need a reload). The toolbar, friend bar and Illumina (light/purple) windows use other skins and are not changed here. This editor only edits XML colours (not skin PNGs), so colours stay pixel-exact and are not double-tinted. Status: <b>Live</b> = colour is applied as the window is built or shown (no reload, and no client .hab edit). <b>Reload</b> = needs Apply &amp; reload (style defaults parsed once at start). A green dot means that window is currently open.</div>
      <div class="sec">Presets</div>
      <div class="setrow wrap tepresets">${presets}</div>
      <div class="setrow"><button type="button" id="teReset">Reset window colours to original</button></div>
      <div class="sec">All classic windows</div>
      <div class="terow" data-id="all"><label>Default-blue frames (${st.nBlue}) ${st.allMixed ? '<span class="legend">(mixed)</span>' : ''}<input type="color" id="teAll" value="${esc(pickerValue(st.allColor))}"></label><button type="button" id="teAllGo">Apply to all</button>${badge(allSt)}</div>
      <div class="sec">Per window</div>
      <div class="teprev">${prev}</div>
      <div class="terows">${feat}</div>
      <details class="teother"${st.others.length ? '' : ' hidden'}><summary>Other colourable windows (${st.others.length})</summary>${other}</details>
    </div>`;
  }

  async function mount(host, opts) {
    const build = opts.build, toast = opts.toast || (m => {}), onEdited = opts.onEdited || (() => {});
    host.innerHTML = '<div class="thwait">Loading window colours…</div>';
    host.classList.add('themeed');
    let st;
    try {
      const L = TL();
      if (L && L.setBuild) L.setBuild(build);
      if (L && L.migrateHabEdits) await L.migrateHabEdits(build);
    } catch {}
    try { st = await state(build); }
    catch (e) {
      host.innerHTML = `<div class="empty">Could not read window layouts: ${esc(e.message || e)}. Open the client first so bundles can be fetched.</div>`;
      return;
    }
    let debounceT = 0;
    const cancelDebounce = () => { if (debounceT) { clearTimeout(debounceT); debounceT = 0; } };
    const refresh = async () => { cancelDebounce(); st = await state(build); host.innerHTML = render(st); bind(); };
    const liveForRows = (rows, css, key, opts) => {
      for (const r of (rows || [])) {
        if (!r) continue;
        registerOverride({ layout: r.layout, frame: r.frame, id: r.id || (key && key.indexOf('|') < 0 && key !== 'all' ? key : undefined) }, css);
      }
      const L = TL();
      if (L && L.saveStore) L.saveStore();
      try { retint(rows, toHab(css)); } catch {}
      if (L && L.retintAll) L.retintAll();
      const kind = (opts && (opts.kind || (opts.stylesReload ? 'reload' : null))) || (key === 'all' ? 'reload' : 'live');
      const open = hookReady() ? !!(findOpen(rows).seen) : false;
      const stt = (L && L.badgeFor) ? L.badgeFor(kind, open) : { id: (kind === 'reload' || !hookReady()) ? 'reload' : 'live', label: (kind === 'reload' || !hookReady()) ? 'Reload' : 'Live', open };
      if (opts && opts.note) stt.note = opts.note;
      lastStatus.set(key, stt);
      return stt;
    };
    const paint = (key, label, css, stt) => {
      if (key === 'all') setRowStatus(host, '.terow[data-id=all]', stt);
      else if (key.indexOf('|') >= 0) setRowStatus(host, `.terow[data-okey="${CSS.escape ? CSS.escape(key) : key}"]`, stt);
      else setRowStatus(host, `.terow[data-id="${key}"]`, stt);
      if (label) updatePreviewColor(host, label, css);
    };
    const bind = () => {
      installLayoutHook();
      const runAll = async (hex, remount) => {
        try {
          await applyAll(build, hex);
          const rows = (st.allBlue || (await state(build)).nBlue != null) ? (await (async () => {
            // use freshly discovered default-blue rows
            const now = await state(build); st = now;
            const disc = await discover(build);
            return disc.filter(r => isDefaultBlue(r.orig));
          })()) : [];
          const stt = liveForRows(rows, hex, 'all', { stylesReload: true, note: 'Style defaults need reload' });
          maybeSyncHud(hex);
          onEdited();
          if (remount) await refresh();
          else paint('all', null, hex, stt);
        } catch (e) { toast(e.message || String(e)); }
      };
      const runFeat = async (id, hex, remount) => {
        try {
          await applyFeatured(build, id, hex);
          const t = FEATURED.find(x => x.id === id);
          const now = await discover(build);
          const rows = t ? t.files.map(([b, n]) => now.find(r => r.bundle === b && r.name === n)).filter(Boolean) : [];
          const stt = liveForRows(rows, hex, id);
          lastStatus.set(id, stt);
          onEdited();
          if (remount) await refresh();
          else paint(id, t && t.label, hex, stt);
        } catch (e) { toast(e.message || String(e)); }
      };
      const runOther = async (bundle, name, hex, remount) => {
        try {
          await applyFiles(build, [[bundle, name]], hex);
          const now = await discover(build);
          const row = now.find(r => r.bundle === bundle && r.name === name);
          const key = keyOf(bundle, name);
          const stt = liveForRows(row ? [row] : [], hex, key);
          onEdited();
          if (remount) await refresh();
          else paint(key, row && row.label, hex, stt);
        } catch (e) { toast(e.message || String(e)); }
      };
      const deb = (fn) => (ev) => {
        const arg = ev && ev.target;
        cancelDebounce();
        debounceT = setTimeout(() => { debounceT = 0; fn(arg); }, DEBOUNCE_MS);
      };
      host.querySelectorAll('.tepre').forEach(b => b.addEventListener('click', async () => {
        try { await runAll(b.dataset.hex, true); toast('Applied ' + b.textContent.trim() + ' to classic windows'); }
        catch (e) { toast(e.message || String(e)); }
      }));
      const allBtn = host.querySelector('#teAllGo');
      const allIn = host.querySelector('#teAll');
      if (allBtn) allBtn.addEventListener('click', () => runAll(allIn.value, true));
      if (allIn) {
        allIn.addEventListener('input', deb(el => runAll(el.value, false)));
        allIn.addEventListener('change', ev => { cancelDebounce(); runAll(ev.target.value, true); });
      }
      host.querySelectorAll('input[data-feat]').forEach(inp => {
        inp.addEventListener('input', deb(el => runFeat(el.dataset.feat, el.value, false)));
        inp.addEventListener('change', ev => { cancelDebounce(); runFeat(ev.target.dataset.feat, ev.target.value, true); });
      });
      host.querySelectorAll('input[data-b]').forEach(inp => {
        inp.addEventListener('input', deb(el => runOther(el.dataset.b, el.dataset.n, el.value, false)));
        inp.addEventListener('change', ev => { cancelDebounce(); runOther(ev.target.dataset.b, ev.target.dataset.n, ev.target.value, true); });
      });
      const rst = host.querySelector('#teReset');
      if (rst) rst.addEventListener('click', async () => {
        try {
          const disc = await discover(build);
          await resetAll(build);
          // Restore in-memory overrides to the original colours so already-mutated layout DOMs
          for (const r of disc) {
            if (r.orig) {
              registerOverride({ layout: r.layout, frame: r.frame }, r.orig);
              retint([r], toHab(r.orig));
            }
          }
          maybeSyncHud(DEFAULT);
          try { const L = TL(); if (L && L.retintAll) L.retintAll(); } catch {}
          lastStatus.clear();
          toast('Window colours reset to original'); onEdited(); await refresh();
        } catch (e) { toast(e.message || String(e)); }
      });
    };
    host._teCancel = cancelDebounce;
    const capStatus = (rows, opts) => {
      const o = opts || {};
      const kind = o.kind || (o.stylesReload ? 'reload' : ((rows || []).some(r => r && r.kind === 'reload') ? 'reload' : 'live'));
      const open = hookReady() ? !!(findOpen(rows).seen) : false;
      const L = TL();
      const st = (L && L.badgeFor) ? L.badgeFor(kind, open) : { id: (kind === 'reload' || !hookReady()) ? 'reload' : 'live', label: (kind === 'reload' || !hookReady()) ? 'Reload' : 'Live', open };
      if (o.note) st.note = o.note;
      return st;
    };
    const seedStatuses = now => {
      for (const t of now.featured || []) lastStatus.set(t.id, capStatus(t.files || []));
      for (const r of now.others || []) lastStatus.set(keyOf(r.bundle, r.name), capStatus([r]));
      lastStatus.set('all', capStatus(now.allBlue || [], { kind: 'reload', stylesReload: true, note: 'Style defaults need Apply & reload. Live windows already update without a reload.' }));
    };
    seedStatuses(st);
    host.innerHTML = render(st);
    bind();
    try { const L = TL(); if (L && L.retintAll) L.retintAll(); } catch {}
  }

  globalThis.__habboThemeEdit = {
    DEFAULT, PRESETS, FEATURED, toHab, toCss, parseFirstFrameColor, setFirstFrameColor,
    setElementFrameColors, isDefaultBlue, discover, applyAll, applyFeatured, applyFiles, resetAll, state, mount, invalidate,
    layoutXml, layoutColor, hookReady, retint, findOpen, previewStatus, registerOverride, registerFromXml, clearOverrides, get overrides() { const L = TL(); return (L && L.overrides) || overrides; }, lastStatus,
    layoutNameOf, frameNameOf, matchersFromRow, maybeSyncHud, pickerValue, DEBOUNCE_MS,
    classify: (b, n) => (TL() && TL().classify && TL().classify(b, n)) || 'live', isReloadFile: (b, n) => !!(TL() && TL().isReloadFile && TL().isReloadFile(b, n)),
    migrateHabEdits: (b) => TL() && TL().migrateHabEdits ? TL().migrateHabEdits(b) : Promise.resolve({ moved: 0, kept: 0 })
  };
})();
