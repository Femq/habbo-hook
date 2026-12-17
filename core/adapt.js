// Auto-adapt + cache per client build.
(() => {
  if (globalThis.__habboAdapt) return;
  const P = () => globalThis.__habboPatcher;
  const DB = 'habboHookAdapt', ST = 'builds';
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(ST, mode), s = t.objectStore(ST); const q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
  const get = build => tx('readonly', s => s.get(build)).catch(() => null);
  const put = (build, rec) => tx('readwrite', s => s.put(rec, build)).catch(() => null);
  const del = build => tx('readwrite', s => s.delete(build)).catch(() => null);
  const list = () => tx('readonly', s => s.getAll()).catch(() => []);

  async function sha256(text) {
    try {
      const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
    } catch { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); } return 'fnv-' + (h >>> 0).toString(16) + '-' + text.length; }
  }

  function validate(src) {
    try { new Function(src); return { ok: true, how: 'parsed' }; }
    catch (e) { if (e instanceof SyntaxError) return { ok: false, how: 'syntax error: ' + e.message }; return { ok: true, how: 'skipped (' + (e && e.name || 'error') + ')' }; }
  }

  const AUTO_VERSION = 4; // 4: 140 baseline, field-count gap matching
  function bundledNames(build) {
    const by = globalThis.__HABBO_NAMES_BY_BUILD || {};
    if (by[build]) return by[build];
    const n = globalThis.__HABBO_NAMES; return n && n.build === build ? n : null;
  }
  function namesFor(src, build) {
    const b = bundledNames(build);
    if (b) return { table: null, info: { source: 'built-in', build, mapped: Object.keys(b.in).length + Object.keys(b.out).length, total: Object.keys(b.in).length + Object.keys(b.out).length } };
    const A = globalThis.__habboNamesAuto, S = globalThis.__HABBO_SHAPES, ref = S && bundledNames(S.build);
    if (!A || !S || !ref) return { table: null, info: { source: 'none', build, mapped: 0, total: 0 } };
    const t = A.automap(src, build, S, ref);
    if (!t.total.in && !t.total.out) return { table: null, info: { source: 'none', build, mapped: 0, total: 0 } };
    return { table: t, info: { source: 'auto', from: ref.build, build, mapped: t.mapped.in + t.mapped.out, total: t.total.in + t.total.out } };
  }

  const strip = anchors => anchors.map(a => ({ name: a.name, required: a.required, feature: a.feature, ok: a.ok, strategy: a.strategy }));

  async function prepare(src, url, opts = {}) {
    const p = P(); const info = p.launcherInfo(url);
    const hash = await sha256(src);
    const build = info.build || ('unknown-' + hash.slice(0, 12));
    const t0 = performance.now();
    let rec = opts.force ? null : await get(build);
    if (rec && rec.version === p.PATCH_VERSION && rec.srcHash === hash) {
      try {
        const out = p.applyEdits(src, rec.edits);
        rec.lastUsed = Date.now();
        if (bundledNames(build) ? rec.names != null : rec.namesAuto !== AUTO_VERSION) {
          const nm = namesFor(src, build); rec.names = nm.table; rec.namesInfo = nm.info; rec.namesAuto = AUTO_VERSION;
        }
        put(build, rec);
        return { src: out, build, mode: rec.mode, reason: rec.reason, anchors: rec.anchors, fromCache: true, isNew: false, names: rec.names, namesInfo: rec.namesInfo, validated: rec.validated, ms: Math.round(performance.now() - t0), record: rec };
      } catch (e) { rec = null; }                       // stale spec: rediscover
    }
    const known = (await list()).length > 0 || !!bundledNames(build);
    const prev = await get(build);
    const d = p.discoverLauncher(src);
    let mode = d.ok ? 'patched' : 'fallback';
    const keep = d.ok ? d.edits : d.edits.filter(e => !p.PACKET_ANCHORS.includes(e.a));
    let edits = p.withExpect(src, keep), out = p.applyEdits(src, edits);
    let v = validate(p.finalizeSource(out, url)), reason = d.ok ? null : 'required anchors missing: ' + d.requiredMissing.join(', ');
    if (!v.ok) {
      const o = validate(p.finalizeSource(src, url));
      if (!o.ok) v = { ok: true, how: 'skipped (the original does not parse as a script either: module syntax)' };
      else {                                                // our edits broke the source: run the original + fallback
        const bad = v.how; edits = []; out = src; mode = 'fallback';
        reason = 'patched source did not parse (' + bad + '); using the original client';
        v = { ok: true, how: reason };
      }
    }
    const anchors = strip(d.anchors);
    if (mode === 'fallback') for (const a of anchors) if (p.PACKET_ANCHORS.includes(a.name)) { a.viaFallback = true; a.ok = false; }
    const nm = namesFor(src, build);
    rec = { build, version: p.PATCH_VERSION, ext: (globalThis.__habboHook && globalThis.__habboHook.extVersion) || null, srcHash: hash, srcLen: src.length,
      at: Date.now(), lastUsed: Date.now(), mode, anchors, edits, requiredMissing: d.requiredMissing, reason, names: nm.table, namesInfo: nm.info, namesAuto: AUTO_VERSION, validated: v.how,
      discoveryMs: Math.round(performance.now() - t0) };
    await put(build, rec);
    return { src: out, build, mode, reason, anchors, fromCache: false, isNew: !prev, firstEver: !known, names: nm.table, namesInfo: nm.info, validated: v.how, ms: rec.discoveryMs, record: rec };
  }

  globalThis.__habboAdapt = { prepare, get, del, list, sha256, validate, bundledNames };
})();
