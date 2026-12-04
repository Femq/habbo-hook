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
  const bundleUrl = bundle => { const u = H().themeHabUrl ? new URL(`./${bundle}.hab`, H().themeHabUrl) : H().launcherUrl ? new URL(`../generated/${bundle}.hab`, H().launcherUrl) : null; return u && u.toString(); };
  const cache = new Map();
  async function original(bundle) {
    if (cache.has(bundle)) return cache.get(bundle);
    const url = bundleUrl(bundle); if (!url) throw new Error('client asset URL unknown (open the client first)');
    const p = realFetch(url, { cache: 'force-cache', credentials: 'omit' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }).then(b => HAB.read(new Uint8Array(b)));
    cache.set(bundle, p); p.catch(() => cache.delete(bundle)); return p;
  }
  async function packed(bundle, build, origBytes) {    // original + your edits -> new .hab bytes
    const r = await getEdits(build, bundle);
    const hab = origBytes ? await HAB.read(origBytes) : await original(bundle);
    const copy = { ...hab, files: new Map(hab.files), order: hab.order.slice() };
    for (const [name, bytes] of Object.entries(r.files)) {
      const f = copy.files.get(name);
      if (f) copy.files.set(name, { ...f, bytes }); // only replaces existing assets; never adds new names
    }
    return { bytes: await HAB.write(copy), edited: Object.keys(r.files) };
  }
  // ---- fetch wrapper (only for edited bundles of the current build) ----
  const RX = /\/generated\/([a-z0-9-]+)\.hab(?:\?|$)/i;
  globalThis.fetch = async function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input && input.url;
      const m = url && RX.exec(url), build = H().build;
      if (m && build && H().launch !== 'normal' && H().launch !== 'skip' && H().launch !== 'pending' && !(init && init.__hhRaw)) {
        const r = await getEdits(build, m[1]);
        served.set(m[1], Date.now());
        if (Object.keys(r.files).length) {
          const orig = await realFetch(input, init);
          if (!orig.ok) return orig;
          const { bytes, edited } = await packed(m[1], build, new Uint8Array(await orig.arrayBuffer()));
          console.info(`[habbo-hook] serving edited ${m[1]}.hab (${edited.length} file(s) changed)`);
          return new Response(bytes, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
        }
      }
    } catch (e) { console.debug('[habbo-hook] hab edit failed, loading original:', e); }
    return realFetch(input, init);
  };
  const BUNDLES = ['habbo-air', 'habbo-avatar-editor-com', 'habbo-avatar-render-lib', 'habbo-catalog-com', 'habbo-communication-demo-com', 'habbo-configuration-com', 'habbo-free-flow-chat-com', 'habbo-friend-bar-com', 'habbo-friend-list-com', 'habbo-games-com', 'habbo-groups-com', 'habbo-help-com', 'habbo-inventory-com', 'habbo-loader-ui', 'habbo-localization-com', 'habbo-messenger-com', 'habbo-moderation-com', 'habbo-navigator-com', 'habbo-new-navigator', 'habbo-notifications-com', 'habbo-quest-engine-com', 'habbo-room-content', 'habbo-room-object-visualization-lib', 'habbo-room-ui-com', 'habbo-sound-manager-flash10-com', 'habbo-toolbar-com', 'habbo-user-defined-room-events-com', 'habbo-window-manager-com'];
  // copy every .hab edit saved under one build to another (used after a client update)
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
  globalThis.__habboHabEdit = { carryOver, BUNDLES, original, packed, getEdits, setFile, revert, undo, resetAll, listDetailed, pendingCount, served, session, HIST, listEdited, exportEdits, importEdits, bundleUrl, realFetch };
})();
