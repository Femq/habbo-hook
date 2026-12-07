// Always-on live theme runtime. Loads colour overrides from localStorage
(() => {
  const DEFAULT = '#418db0';
  const STORE_KEY = 'habboHook.liveTheme';
  const STYLE_BUNDLE = 'habbo-window-manager-com';
  const STYLE_FILE = 'habbo_element_description_xml';

  // Classification of colourable windows (build 128). LIVE = colour is applied
  const KIND_LIVE = 'live';
  const KIND_RELOAD = 'reload';

  // Featured windows: when they are first built, and whether the instance is kept.
  const FEATURED_META = {
    friends:    { kind: KIND_LIVE, created: 'first-open', persist: 'show-hide', note: 'prepare() → buildFromXML(main_window_xml); later opens set visible=true' },
    navigator:  { kind: KIND_LIVE, created: 'first-show', persist: 'show-hide', note: 'New nav createMainWindow on first set visible; shell has no frame name (match navigator_entry_row_container)' },
    catalog:    { kind: KIND_LIVE, created: 'catalog-init', persist: 'show-hide-detach', note: 'createMainWindow(catalog_ubuntu/_with_tabs) at catalog init; post-build colour overwrite hooked; often removed from desktop while hidden' },
    inventory:  { kind: KIND_LIVE, created: 'first-open', persist: 'show-hide', note: 'buildFromXML(inventory_xml) on first open, then hidden' },
    avatar:     { kind: KIND_LIVE, created: 'on-demand', persist: 'typically-rebuilt-or-first-open', note: 'buildFromXML(AvatarEditorFrame)' },
    alerts:     { kind: KIND_LIVE, created: 'on-demand', persist: 'per-alert', note: 'habbo_window_alert_xml via window manager alert()' },
    quests:     { kind: KIND_LIVE, created: 'on-construct', persist: 'show-hide-detach', note: 'daily_tasks_xml built in constructor; show() addChild, hide() removeChild' }
  };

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
    if (/^0[0-9a-f]{6}$/.test(h)) return '#' + h.slice(1);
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
  function habToNum(hab) {
    try { return parseInt(String(hab).replace(/^0x/i, ''), 16) >>> 0; } catch { return 0; }
  }

  function classify(bundle, name) {
    if (bundle === STYLE_BUNDLE && name === STYLE_FILE) return KIND_RELOAD;
    return KIND_LIVE;
  }
  function isReloadFile(bundle, name) { return classify(bundle, name) === KIND_RELOAD; }

  const overrides = new Map(); // layout:|frame:|id: -> 0xffrrggbb
  let featuredColors = {}; // id -> #rrggbb
  let allColor = null;
  let storeBuild = null;

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || data.v !== 1 || typeof data.overrides !== 'object') return;
      storeBuild = data.build || null;
      allColor = data.all || null;
      featuredColors = data.featured && typeof data.featured === 'object' ? Object.assign({}, data.featured) : {};
      overrides.clear();
      for (const [k, css] of Object.entries(data.overrides)) {
        try { overrides.set(k, toHab(pickerValue(css))); } catch {}
      }
    } catch {}
  }
  function saveStore() {
    try {
      const out = { v: 1, build: storeBuild, all: allColor, featured: featuredColors, overrides: {} };
      for (const [k, hab] of overrides) out.overrides[k] = pickerValue(hab);
      localStorage.setItem(STORE_KEY, JSON.stringify(out));
    } catch {}
  }
  function setBuild(build) { if (build) storeBuild = build; }

  function registerOverride(meta, css) {
    const hab = toHab(pickerValue(css));
    const m = meta || {};
    if (m.layout) overrides.set('layout:' + m.layout, hab);
    if (m.frame) overrides.set('frame:' + m.frame, hab);
    if (m.id) {
      overrides.set('id:' + m.id, hab);
      featuredColors[m.id] = pickerValue(css);
    }
    if (m.layout === 'catalog_ubuntu' || m.layout === 'catalog_ubuntu_with_tabs' || m.frame === 'catalog_main_container') overrides.set('id:catalog', hab);
    if (m.layout === 'navigator_frame_2' || m.layout === 'grs_main_window' || m.layout === 'grs_main_window_new') overrides.set('id:navigator', hab);
    return hab;
  }
  function clearOverrides() {
    overrides.clear();
    featuredColors = {};
    allColor = null;
    saveStore();
  }
  function colorForMeta(meta) {
    const m = meta || {};
    const keys = [];
    if (m.id) keys.push('id:' + m.id);
    if (m.layout) keys.push('layout:' + m.layout);
    if (m.frame) keys.push('frame:' + m.frame);
    for (const k of keys) {
      const hab = overrides.get(k);
      if (hab) return pickerValue(hab);
    }
    return null;
  }

  function attr(tag, name) {
    const mm = new RegExp('\\s' + name + '="([^"]*)"', 'i').exec(tag);
    return mm ? mm[1] : '';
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
    const hab = toHab(pickerValue(css));
    const tag = firstFrameTag(xml);
    if (!tag) throw new Error('no <frame> in layout');
    if (!/\scolor="/i.test(tag)) throw new Error('frame has no color attribute');
    const next = tag.replace(/\scolor="0x[0-9a-fA-F]+"/i, ' color="' + hab + '"');
    return xml.replace(tag, next);
  }
  function layoutNameOf(xml) {
    const m = /<layout\b[^>]*\sname="([^"]+)"/i.exec(xml || '');
    return m ? m[1] : '';
  }
  function frameNameOf(xml) {
    const tag = firstFrameTag(xml);
    return tag ? attr(tag, 'name') : '';
  }
  function isLayout(text) {
    return /<layout[\s>]/.test(text) && /<frame\b/i.test(text);
  }
  function isColorOnlyEdit(orig, edit) {
    if (!orig || !edit || orig === edit) return false;
    const oc = parseFirstFrameColor(orig), ec = parseFirstFrameColor(edit);
    if (!oc || !ec || oc === ec) return false;
    try { return setFirstFrameColor(orig, '#000000') === setFirstFrameColor(edit, '#000000'); }
    catch { return false; }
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
  function registerFromXml(xml, css) {
    return registerOverride({ layout: layoutNameOf(xml), frame: frameNameOf(xml) }, css);
  }

  function layoutXml(e) {
    try {
      const el = toDom(e);
      if (!el || !overrides.size) return e;
      const layout = layoutEl(el);
      const lname = layout && layout.getAttribute && layout.getAttribute('name');
      const frame = firstFrameEl(el);
      const fname = frame && frame.getAttribute && frame.getAttribute('name');
      const hab = (lname && overrides.get('layout:' + lname)) || (fname && overrides.get('frame:' + fname))
        || (lname === 'navigator_frame_2' && overrides.get('id:navigator'))
        || ((lname === 'catalog_ubuntu' || lname === 'catalog_ubuntu_with_tabs') && overrides.get('id:catalog'));
      if (!hab || !frame || typeof frame.setAttribute !== 'function') return e;
      if (frame.getAttribute('color') !== hab) frame.setAttribute('color', hab);
    } catch {}
    return e;
  }
  function layoutColor(id) {
    try {
      if (!overrides.size) return null;
      const keys = [];
      if (id === 'catalog') keys.push('id:catalog', 'layout:catalog_ubuntu', 'layout:catalog_ubuntu_with_tabs', 'frame:catalog_main_container');
      else if (id) keys.push('id:' + id, 'layout:' + id, 'frame:' + id);
      for (const k of keys) {
        const hab = overrides.get(k);
        if (!hab) continue;
        const n = habToNum(hab);
        if (n) return n;
      }
    } catch {}
    return null;
  }

  function hookReady() {
    try {
      const h = globalThis.__habboHook;
      if (!h) return false;
      if (h.layoutXmlReady) return true;
      const r = h.patchReport;
      return Array.isArray(r) && r.indexOf('theme-layout-xml') >= 0;
    } catch { return false; }
  }

  function matchersFromRow(r) {
    const names = [], tags = [], children = [];
    if (!r) return { names, tags, children };
    if (typeof r === 'string') { if (r && r !== 'all') names.push(r); return { names, tags, children }; }
    if (r.frame) names.push(r.frame);
    if (r.names) names.push(...r.names);
    if (r.tags) tags.push(...r.tags);
    if (r.children) children.push(...r.children);
    const layout = r.layout || '', name = r.name || '', frame = r.frame || '', id = r.id || '';
    if (layout === 'navigator_frame_2' || name === 'navigator_frame_2_xml' || id === 'navigator') children.push('navigator_entry_row_container');
    if (layout === 'catalog_ubuntu' || layout === 'catalog_ubuntu_with_tabs' || frame === 'catalog_main_container' || id === 'catalog') {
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
    try { const t = w.tags; if (Array.isArray(t) && t.indexOf(tag) >= 0) return true; } catch {}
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
    if (m.children.size && depth >= 1 && depth <= 2) {
      for (const c of m.children) if (winHasChild(w, c)) return true;
    }
    return false;
  }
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
  function retint(targets, hab, opts) {
    const m = mergeMatchers(targets);
    const out = { seen: 0, tinted: 0, ready: hookReady() };
    if (!m.names.size && !m.tags.size && !m.children.size) return out;
    const dry = !!(opts && opts.dry);
    let num = 0;
    if (!dry) {
      num = habToNum(hab);
      if (!num) return out;
    }
    let wm = null;
    try { wm = globalThis.__habboHook && globalThis.__habboHook.wm; } catch {}
    if (!wm) return out;
    const n = { count: 0 };
    for (const desk of desktops(wm)) {
      walkWin(desk, (w, depth) => {
        if (depth < 1) return;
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
  function findOpen(targets) { return retint(targets, null, { dry: true }); }

  function colorForWindow(w) {
    if (!w || !overrides.size) return null;
    let name = '';
    try { name = w.name || ''; } catch {}
    if (name && overrides.has('frame:' + name)) return overrides.get('frame:' + name);
    if (winHasTag(w, 'habbo_catalog')) {
      return overrides.get('id:catalog') || overrides.get('frame:catalog_main_container')
        || overrides.get('layout:catalog_ubuntu_with_tabs') || overrides.get('layout:catalog_ubuntu');
    }
    if (winHasChild(w, 'navigator_entry_row_container')) {
      return overrides.get('id:navigator') || overrides.get('layout:navigator_frame_2')
        || overrides.get('layout:grs_main_window') || overrides.get('layout:grs_main_window_new');
    }
    return null;
  }
  function applyHabToWindow(w, hab) {
    const num = habToNum(hab);
    if (!num || !w) return false;
    try {
      const cur = (w.color >>> 0) & 0xffffff;
      if (cur === (num & 0xffffff)) return false;
      w.color = num;
      if (typeof w.invalidate === 'function') w.invalidate();
      return true;
    } catch { return false; }
  }
  function themeOnShow(w) {
    try {
      if (!w || !overrides.size) return;
      const hab = colorForWindow(w);
      if (hab) applyHabToWindow(w, hab);
    } catch {}
  }
  function isDesktopParent(p) {
    if (!p) return false;
    let name = '';
    try { name = p.name || ''; } catch {}
    return name.indexOf('_CONTEXT_DESKTOP_') === 0 || name.indexOf('layer_') === 0 || name === 'desktop';
  }
  function themeOnAdd(child, parent) {
    try {
      if (!child || !overrides.size) return;
      if (parent && !isDesktopParent(parent)) return;
      themeOnShow(child);
    } catch {}
  }

  function retintAll() {
    if (!overrides.size) return { seen: 0, tinted: 0 };
    // Walk desktops once and tint any matching window from the store.
    const out = { seen: 0, tinted: 0 };
    let wm = null;
    try { wm = globalThis.__habboHook && globalThis.__habboHook.wm; } catch {}
    if (!wm) return out;
    const n = { count: 0 };
    for (const desk of desktops(wm)) {
      walkWin(desk, (w, depth) => {
        if (depth < 1 || depth > 2) return;
        const hab = colorForWindow(w);
        if (!hab) return;
        out.seen++;
        if (applyHabToWindow(w, hab)) out.tinted++;
      }, 0, n);
    }
    return out;
  }

  function badgeFor(kind, open) {
    const hook = hookReady();
    if (kind === KIND_RELOAD || !hook) return { id: 'reload', label: 'Reload', open: !!open };
    return { id: 'live', label: 'Live', open: !!open };
  }

  const td = new TextDecoder();
  let migrating = null;
  function looksText(bytes) {
    if (!bytes || !bytes.length) return false;
    const n = Math.min(bytes.length, 80);
    let i = 0;
    if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) i = 3;
    for (; i < n; i++) if (bytes[i] === 0) return false;
    return true;
  }
  async function migrateHabEdits(build) {
    if (migrating) return migrating;
    migrating = (async () => {
      const HE = globalThis.__habboHabEdit;
      const out = { moved: 0, kept: 0, files: [] };
      if (!HE || !build) return out;
      setBuild(build);
      let listed = [];
      try { listed = await HE.listEdited(build); } catch { return out; }
      for (const e of listed) {
        let rec, origHab;
        try { rec = await HE.getEdits(e.build, e.bundle); origHab = await HE.original(e.bundle); } catch { continue; }
        for (const name of Object.keys(rec.files || {})) {
          if (isReloadFile(e.bundle, name)) { out.kept++; continue; }
          const edited = rec.files[name];
          const origF = origHab && origHab.files && origHab.files.get(name);
          const HAB = globalThis.__habboHab;
          let origBytes = null;
          try { origBytes = origF && HAB && HAB.ensure ? await HAB.ensure(origF) : (origF && origF.bytes); } catch { origBytes = null; }
          if (!edited || !origBytes || !looksText(origBytes) || !looksText(edited)) { out.kept++; continue; }
          const origText = td.decode(origBytes), editText = td.decode(edited);
          if (!isLayout(origText) || !isColorOnlyEdit(origText, editText)) { out.kept++; continue; }
          const css = parseFirstFrameColor(editText);
          if (!css) { out.kept++; continue; }
          registerOverride({ layout: layoutNameOf(origText), frame: frameNameOf(origText) }, css);
          try { await HE.revert(build, e.bundle, name); out.moved++; out.files.push(e.bundle + '|' + name); }
          catch { out.kept++; }
        }
      }
      saveStore();
      return out;
    })();
    try { return await migrating; }
    finally { migrating = null; }
  }

  function exportState() {
    const overridesCss = {};
    for (const [k, hab] of overrides) overridesCss[k] = pickerValue(hab);
    return { all: allColor, featured: Object.assign({}, featuredColors), overrides: overridesCss };
  }
  function importState(th) {
    if (!th || typeof th !== 'object') return;
    if (th.all) allColor = pickerValue(th.all);
    if (th.featured && typeof th.featured === 'object') featuredColors = Object.assign({}, th.featured);
    if (th.overrides && typeof th.overrides === 'object') {
      for (const [k, css] of Object.entries(th.overrides)) {
        try { overrides.set(k, toHab(pickerValue(css))); } catch {}
      }
    } else if (th.windows && typeof th.windows === 'object') {
      for (const [id, css] of Object.entries(th.windows)) {
        try { registerOverride({ id }, css); } catch {}
      }
    }
    saveStore();
    install();
    retintAll();
  }

  function install() {
    try {
      const h = globalThis.__habboHook;
      if (!h) return;
      h.layoutXml = layoutXml;
      h.layoutColor = layoutColor;
      h.themeOnShow = themeOnShow;
      h.themeOnAdd = themeOnAdd;
    } catch {}
  }

  loadStore();
  install();
  (function watchMigrate() {
    try {
      const H = globalThis.__habboHook, HE = globalThis.__habboHabEdit;
      if (H && H.build && HE && typeof HE.listEdited === 'function') { migrateHabEdits(H.build); return; }
    } catch {}
    setTimeout(watchMigrate, 400);
  })();

  globalThis.__habboThemeLive = {
    DEFAULT, STORE_KEY, STYLE_BUNDLE, STYLE_FILE, KIND_LIVE, KIND_RELOAD, FEATURED_META,
    classify, isReloadFile, toHab, toCss, pickerValue, habToNum,
    parseFirstFrameColor, setFirstFrameColor, layoutNameOf, frameNameOf, firstFrameTag, attr, isLayout, isColorOnlyEdit,
    overrides, registerOverride, registerFromXml, clearOverrides, colorForMeta, colorForWindow,
    layoutXml, layoutColor, hookReady, install, loadStore, saveStore, setBuild, setAllColor(c) { allColor = c ? pickerValue(c) : null; saveStore(); },
    get allColor() { return allColor; }, get featuredColors() { return featuredColors; },
    matchersFromRow, retint, findOpen, retintAll, themeOnShow, themeOnAdd, badgeFor,
    migrateHabEdits, exportState, importState
  };
})();
