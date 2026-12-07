(() => {
  if (globalThis.__habboHabEdit) return;
  const HAB = globalThis.__habboHab;
  const H = () => globalThis.__habboHook || {};
  const realFetch = globalThis.fetch.bind(globalThis);
  const DB = 'habboHookHab', ST = 'edits';
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(ST, mode), s = t.objectStore(ST); const out = fn(s); t.oncomplete = () => res(out && 'result' in out ? out.result : out); t.onerror = () => rej(t.error); }); };
  const key = (build, bundle) => `${build}|${bundle}`;
  async function getEdits(build, bundle) { return (await tx('readonly', s => s.get(key(build, bundle)))) || { files: {} }; }
  async function putEdits(build, bundle, rec) { rec.ts = Date.now(); return tx('readwrite', s => Object.keys(rec.files).length ? s.put(rec, key(build, bundle)) : s.delete(key(build, bundle))); }
  const HIST = 10;
  const session = new Map();
  const served = new Map();
  const mark = (bundle, name) => session.set(bundle + '|' + name, Date.now());
  async function setFile(build, bundle, name, bytes) {
    const r = await getEdits(build, bundle); r.meta = r.meta || {};
    const m = r.meta[name] || { hist: [] }; m.hist = (m.hist || []).concat([r.files[name] || null]).slice(-HIST); m.t = Date.now();
    r.files[name] = bytes; r.meta[name] = m; await putEdits(build, bundle, r); mark(bundle, name);
  }
  async function revert(build, bundle, name) {
    const r = await getEdits(build, bundle); r.meta = r.meta || {};
    for (const n of name ? [name] : Object.keys(r.files)) { delete r.files[n]; delete r.meta[n]; mark(bundle, n); }
    if (!name) r.meta = {};
    await putEdits(build, bundle, r);
  }
  async function undo(build, bundle, name) {
    const r = await getEdits(build, bundle); r.meta = r.meta || {}; const m = r.meta[name];
    if (!r.files[name]) return { ok: false, reason: 'not edited' };
    const prev = m && m.hist && m.hist.length ? m.hist.pop() : null;
    if (prev) { r.files[name] = prev; m.t = Date.now(); } else { delete r.files[name]; delete r.meta[name]; }
    await putEdits(build, bundle, r); mark(bundle, name);
    return { ok: true, toOriginal: !prev, left: prev ? m.hist.length : 0 };
  }
  async function resetAll(build) { for (const e of await listEdited(build)) await revert(e.build, e.bundle); }
  async function listDetailed(build) {
    const out = [];
    for (const e of await listEdited(build)) {
      const r = await getEdits(e.build, e.bundle);
      for (const n of Object.keys(r.files)) {
        const m = (r.meta || {})[n] || {}, ch = session.get(e.bundle + '|' + n), sv = served.get(e.bundle);
        out.push({ bundle: e.bundle, name: n, bytes: r.files[n], t: m.t || r.ts || 0, undo: (m.hist || []).length, state: sv && (!ch || ch <= sv) ? 'applied' : 'pending' });
      }
    }
    for (const [k, t] of session) {
      const [b, n] = k.split('|'); if (out.some(x => x.bundle === b && x.name === n)) continue;
      const sv = served.get(b); if (sv && t > sv) out.push({ bundle: b, name: n, bytes: null, t, undo: 0, state: 'reset-pending' });
    }
    return out.sort((a, b) => b.t - a.t);
  }
  const pendingCount = async build => (await listDetailed(build)).filter(x => x.state !== 'applied').length;
  async function listEdited(build) {
    const all = await tx('readonly', s => s.getAll()), keys = await tx('readonly', s => s.getAllKeys());
    return keys.map((k, i) => ({ key: k, build: k.split('|')[0], bundle: k.split('|')[1], files: Object.keys(all[i].files) })).filter(x => !build || x.build === build);
  }
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function exportEdits(build) {
    const out = { format: 'habbo-hook-hab-edits', version: 1, build, bundles: {} };
    for (const e of await listEdited(build)) { const r = await getEdits(e.build, e.bundle); out.bundles[e.bundle] = Object.fromEntries(Object.entries(r.files).map(([n, b]) => [n, b64(b)])); }
    return out;
  }
  async function importEdits(j, build) {
    if (!j || j.format !== 'habbo-hook-hab-edits') throw new Error('not a hab-edits export');
    let n = 0; for (const [bundle, files] of Object.entries(j.bundles || {})) for (const [name, s] of Object.entries(files)) { await setFile(build, bundle, name, unb64(s)); n++; }
    return { files: n, fromBuild: j.build };
  }

  // ---- pack identity (UI / gordon figure libs / hof_furni) ----
  const BUNDLES = ['habbo-air', 'habbo-avatar-editor-com', 'habbo-avatar-render-lib', 'habbo-catalog-com', 'habbo-communication-demo-com', 'habbo-configuration-com', 'habbo-free-flow-chat-com', 'habbo-friend-bar-com', 'habbo-friend-list-com', 'habbo-games-com', 'habbo-groups-com', 'habbo-help-com', 'habbo-inventory-com', 'habbo-loader-ui', 'habbo-localization-com', 'habbo-messenger-com', 'habbo-moderation-com', 'habbo-navigator-com', 'habbo-new-navigator', 'habbo-notifications-com', 'habbo-quest-engine-com', 'habbo-room-content', 'habbo-room-object-visualization-lib', 'habbo-room-ui-com', 'habbo-sound-manager-flash10-com', 'habbo-toolbar-com', 'habbo-user-defined-room-events-com', 'habbo-window-manager-com'];
  const OPENED_CAP = 40; // only packs the user actually opened in the editor
  const opened = []; // newest first - this is what "Recent" shows
  const byId = new Map(); // pack id -> last known pack record (incl. CDN sightings for URL lookup)
  const bases = { gordon: null, furni: null }; // trailing slash
  const packUrls = new Map(); // id -> last full url

  function parseHabUrl(url) {
    if (!url || typeof url !== 'string') return null;
    try {
      const u = new URL(url, location.href);
      const path = u.pathname;
      let m;
      if ((m = /\/generated\/([a-z0-9-]+)\.hab$/i.exec(path))) {
        return { kind: 'ui', id: m[1], name: m[1], label: m[1], url: u.href };
      }
      if ((m = /\/gordon\/([^/]+)\/([^/]+)\.hab$/i.exec(path))) {
        const name = m[2];
        const base = u.origin + path.slice(0, path.lastIndexOf('/') + 1);
        return { kind: 'gordon', id: 'g:' + name, name, label: name, url: u.href, base, flash: m[1] };
      }
      if ((m = /\/(?:dcr\/)?hof_furni\/(\d+)\/([^/]+)\.hab$/i.exec(path))) {
        const rev = m[1], name = m[2];
        const root = u.href.replace(/\/\d+\/[^/]+\.hab$/i, '/');
        return { kind: 'furni', id: 'f:' + name, name, label: name, url: u.href, revision: rev, furniRoot: root };
      }
      if (/\.hab$/i.test(path)) {
        const name = decodeURIComponent(path.split('/').pop()).replace(/\.hab$/i, '');
        return { kind: 'other', id: 'o:' + name, name, label: name, url: u.href };
      }
    } catch {}
    return null;
  }
  // Sight a CDN/UI pack (from fetch or resolve) - updates URL cache only; does NOT appear in Recent
  function remember(pack) {
    if (!pack || !pack.id) return pack;
    if (pack.kind === 'gordon' && pack.base) bases.gordon = pack.base;
    if (pack.kind === 'furni' && pack.furniRoot) bases.furni = pack.furniRoot;
    if (pack.url) packUrls.set(pack.id, pack.url);
    const prev = byId.get(pack.id);
    const rec = { ...(prev || {}), ...pack, t: Date.now(), hits: (prev && prev.hits || 0) + 1 };
    byId.set(pack.id, rec);
    return rec;
  }
  // User opened this pack in the editor - only these show under Recent / Opened
  function markOpened(packOrId) {
    let pack = typeof packOrId === 'string' ? byId.get(packOrId) || packOf(packOrId) : packOrId;
    if (!pack && typeof packOrId === 'string' && packOrId) {
      const kind = kindOfId(packOrId);
      pack = { kind, id: packOrId, name: displayName(packOrId), label: displayName(packOrId), url: bundleUrl(packOrId) };
    }
    if (!pack || !pack.id) return null;
    const rec = remember(pack);
    rec.openedAt = Date.now();
    const i = opened.findIndex(x => x.id === rec.id);
    if (i >= 0) opened.splice(i, 1);
    opened.unshift(rec);
    while (opened.length > OPENED_CAP) opened.pop();
    try { for (const fn of listeners) fn(rec); } catch {}
    return rec;
  }
  const listeners = new Set();
  const onRecent = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  function listRecent(opts = {}) {
    const kind = opts.kind || null, q = (opts.q || '').toLowerCase(), limit = opts.limit || OPENED_CAP;
    return opened.filter(p => (!kind || p.kind === kind) && (!q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q))).slice(0, limit);
  }
  function packOf(idOrUrl) {
    if (!idOrUrl) return null;
    if (byId.has(idOrUrl)) return byId.get(idOrUrl);
    const p = parseHabUrl(idOrUrl);
    return p ? (byId.get(p.id) || p) : null;
  }
  function displayName(id) {
    const p = byId.get(id);
    if (p) return p.label || p.name;
    if (id.startsWith('g:')) return id.slice(2);
    if (id.startsWith('f:')) return id.slice(2);
    if (id.startsWith('o:')) return id.slice(2);
    return id;
  }
  function kindOfId(id) {
    if (!id) return 'ui';
    if (id.startsWith('g:')) return 'gordon';
    if (id.startsWith('f:')) return 'furni';
    if (id.startsWith('o:')) return 'other';
    return 'ui';
  }

  const bundleUrl = bundle => {
    if (!bundle) return null;
    if (bundle.startsWith('g:') && bases.gordon) return bases.gordon + bundle.slice(2) + '.hab';
    if (bundle.startsWith('f:')) {
      const base = bundle.slice(2).split('*')[0];
      const id = 'f:' + base;
      const p = byId.get(id) || byId.get(bundle);
      if (p && p.url) return p.url.replace(/\/[^/]+\.hab$/i, '/' + base + '.hab');
      if (p && p.revision && bases.furni) return bases.furni + p.revision + '/' + base + '.hab';
      return packUrls.get(id) || packUrls.get(bundle) || null;
    }
    if (bundle.startsWith('o:')) return packUrls.get(bundle) || null;
    const u = H().themeHabUrl ? new URL(`./${bundle}.hab`, H().themeHabUrl) : H().launcherUrl ? new URL(`../generated/${bundle}.hab`, H().launcherUrl) : null;
    return u && u.toString();
  };
  function gordonUrl(lib) {
    if (!lib) return null;
    const id = lib.startsWith('g:') ? lib : 'g:' + lib;
    if (packUrls.has(id)) return packUrls.get(id);
    if (bases.gordon) return bases.gordon + (lib.startsWith('g:') ? lib.slice(2) : lib) + '.hab';
    return null;
  }
  function furniUrl(classname, revision) {
    if (!classname) return null;
    // Strip color-variant suffix (classname*N) - CDN files use the base name only.
    const raw = classname.startsWith('f:') ? classname.slice(2) : classname;
    const name = String(raw).split('*')[0];
    const id = 'f:' + name;
    if (revision && bases.furni) return bases.furni + revision + '/' + name + '.hab';
    if (packUrls.has(id)) return packUrls.get(id);
    const p = byId.get(id);
    if (p && p.url) return p.url;
    if (p && p.revision && bases.furni) return bases.furni + p.revision + '/' + name + '.hab';
    return null;
  }

  const cache = new Map();
  async function original(bundle, urlHint) {
    if (cache.has(bundle)) return cache.get(bundle);
    let url = urlHint || packUrls.get(bundle) || bundleUrl(bundle);
    if (!url && /^https?:\/\//i.test(bundle)) {
      const p = parseHabUrl(bundle);
      if (p) { remember(p); bundle = p.id; url = p.url; }
    }
    if (!url) throw new Error('asset URL unknown (open the client / wait for it to load, or paste a .hab URL)');
    const p = parseHabUrl(url); if (p) remember(p);
    const p0 = realFetch(url, { cache: 'force-cache', credentials: 'omit' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }).then(b => HAB.read(new Uint8Array(b)));
    cache.set(bundle, p0); p0.catch(() => cache.delete(bundle)); return p0;
  }
  async function packed(bundle, build, origBytes) {
    const r = await getEdits(build, bundle);
    const hab = origBytes ? await HAB.read(origBytes) : await original(bundle);
    const copy = { ...hab, files: new Map(hab.files), order: hab.order.slice() };
    for (const [name, bytes] of Object.entries(r.files)) {
      const f = copy.files.get(name);
      if (f) copy.files.set(name, HAB.fromBytes(f, bytes));
    }
    // only unpack files we need to rewrite (edits already ready; originals inflate on write)
    return { bytes: await HAB.write(copy), edited: Object.keys(r.files) };
  }

  // ---- fetch wrapper: track all .hab + serve edits for UI / gordon / furni ----
  const HAB_RX = /\.hab(?:\?|$)/i;
  globalThis.fetch = async function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input && input.url;
      const pack = url && HAB_RX.test(url) ? parseHabUrl(url) : null;
      if (pack) remember(pack); // URL cache only - not Recent until markOpened
      const build = H().build;
      if (pack && build && H().launch !== 'normal' && H().launch !== 'skip' && H().launch !== 'pending' && !(init && init.__hhRaw)) {
        const r = await getEdits(build, pack.id);
        served.set(pack.id, Date.now());
        if (Object.keys(r.files).length) {
          const orig = await realFetch(input, init);
          if (!orig.ok) return orig;
          const { bytes, edited } = await packed(pack.id, build, new Uint8Array(await orig.arrayBuffer()));
          console.info(`[habbo-hook] serving edited ${pack.label}.hab (${edited.length} file(s) changed)`);
          return new Response(bytes, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
        }
      }
    } catch (e) { console.debug('[habbo-hook] hab edit failed, loading original:', e); }
    return realFetch(input, init);
  };

  async function carryOver(fromBuild, toBuild) {
    let files = 0;
    for (const e of await listEdited(fromBuild)) {
      const r = await getEdits(fromBuild, e.bundle), cur = await getEdits(toBuild, e.bundle);
      cur.meta = cur.meta || {};
      for (const [n, b] of Object.entries(r.files)) { if (cur.files[n]) continue; cur.files[n] = b; cur.meta[n] = { ...(r.meta && r.meta[n] || {}), carriedFrom: fromBuild }; files++; }
      await putEdits(toBuild, e.bundle, cur);
    }
    return { files };
  }

  globalThis.__habboHabEdit = {
    carryOver, BUNDLES, original, packed, getEdits, setFile, revert, undo, resetAll, listDetailed, pendingCount, served, session, HIST,
    listEdited, exportEdits, importEdits, bundleUrl, realFetch,
    parseHabUrl, remember, markOpened, listRecent, packOf, onRecent, bases, packUrls, gordonUrl, furniUrl, displayName, kindOfId, byId, opened,
  };
})();
