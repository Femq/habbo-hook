(() => {
  if (globalThis.__habboHabIndex) return;
  const DB = 'habboHookIdx', ST = 'idx', V = 1, MAXTXT = 400000;
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const get = async k => { const d = await db(); return new Promise((res, rej) => { const q = d.transaction(ST).objectStore(ST).get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
  const put = async (k, v) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(ST, 'readwrite'); t.objectStore(ST).put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); };
  const mem = new Map();
  const kindOf = (n, m, isText) => /layout/.test(n) && /_xml$|^habbo_window_layout/.test(n) ? 'layout' : /png|jpe?g|gif/.test(m || '') ? 'img' : /xml/.test(m || '') || /_xml$/.test(n) ? 'xml' : isText ? 'text' : 'bin';
  async function bundle(build, b) {
    const k = build + '|' + b; if (mem.has(k)) return mem.get(k);
    let rec = null; try { rec = await get(k); } catch {}
    if (!rec || rec.v !== V) {
      const HE = globalThis.__habboHabEdit, HB = globalThis.__habboHab, hab = await HE.original(b), td = new TextDecoder();
      rec = { v: V, files: [], text: {} };
      for (const n of hab.order) {
        const f = hab.files.get(n), t = HB.isText(f), kind = kindOf(n, f.mimeType, t);
        const len = HB.fileLen ? HB.fileLen(f) : (f.length || 0);
        rec.files.push({ n, m: f.mimeType || '', len, k: kind });
        // only unpack text-ish files needed for content search
        if (kind !== 'img' && kind !== 'bin' && len <= MAXTXT) {
          try { rec.text[n] = td.decode(await HB.ensure(f)); } catch {}
        }
      }
      try { await put(k, rec); } catch {}
    }
    mem.set(k, rec); return rec;
  }
  // load all bundles (cached ones are instant); onProgress(done, total, bundleName)
  const loading = new Map();
  function ensure(build, onProgress) {
    if (loading.has(build)) { const p = loading.get(build); if (onProgress) p.listeners.push(onProgress); return p; }
    const listeners = onProgress ? [onProgress] : [], B = globalThis.__habboHabEdit.BUNDLES; let done = 0; const errors = {};
    const yieldMain = () => new Promise(r => setTimeout(r, 0));
    const p = (async () => {
      // Two workers (was four): indexing all UI .habs is optional layout search work; keep the game smoother.
      const q = B.slice(), work = async () => {
        while (q.length) {
          const b = q.shift();
          try { await bundle(build, b); } catch (e) { errors[b] = e.message; }
          done++;
          for (const f of listeners) try { f(done, B.length, b); } catch {}
          await yieldMain();
        }
      };
      await Promise.all([work(), work()]);
      return { errors };
    })();
    p.listeners = listeners; loading.set(build, p); p.catch(() => loading.delete(build)); return p;
  }
  const ready = build => globalThis.__habboHabEdit.BUNDLES.every(b => mem.has(build + '|' + b));
  function search(build, q, { content = false, kind = '', limit = 2000 } = {}) {
    q = (q || '').toLowerCase(); const out = []; let total = 0;
    for (const b of globalThis.__habboHabEdit.BUNDLES) {
      const rec = mem.get(build + '|' + b); if (!rec) continue; const hits = [];
      for (const f of rec.files) {
        if (kind && !(f.k === kind || (kind === 'xml' && f.k === 'layout'))) continue;
        if (f.n.toLowerCase().includes(q)) { hits.push({ ...f }); continue; }
        if (content && q && rec.text[f.n]) {
          const tx = rec.text[f.n], i = tx.toLowerCase().indexOf(q);
          if (i >= 0) { const line = tx.slice(0, i).split(/\r\n|\r|\n/).length; hits.push({ ...f, line, snip: tx.slice(Math.max(0, i - 30), i + q.length + 40).replace(/\s+/g, ' ') }); }
        }
        if (total + hits.length >= limit) break;
      }
      if (hits.length) { out.push({ bundle: b, hits }); total += hits.length; }
      if (total >= limit) break;
    }
    return { groups: out, total, capped: total >= limit };
  }
  const STRUCTURAL_NAMES = new Set([
    'master_container', 'desktop', 'root', 'window', 'container', 'content_container', 'wrapper',
  ]);
  const GENERIC_NAMES = new Set([
    'label', 'text', 'title', 'caption', 'name', 'value', 'icon', 'image', 'bitmap', 'bg', 'background',
    'border', 'frame', 'header', 'footer', 'body', 'content', 'content_area', 'close', 'close_button',
    'ok', 'cancel', 'button', 'btn', 'item', 'list', 'grid', 'scroll', 'scrollbar', 'region', 'preview',
    'avatar', 'badge', 'spacer', 'divider', 'line', 'box', 'panel', 'tab', 'tabs', 'input', 'search',
    'info', 'status', 'count', 'counter', 'bar', 'top', 'bottom', 'left', 'right', 'center', 'main',
    'inner', 'outer', 'overlay', 'mask', 'shadow', 'highlight', 'selected', 'hover', 'disabled',
    'enabled', 'active', 'arrow', 'up', 'down', 'prev', 'next', 'back', 'help', 'settings', 'menu',
    'popup', 'tooltip', 'hint', 'note', 'desc', 'description', 'message', 'msg', 'error', 'warning',
    'loading', 'empty', 'placeholder',
  ]);
  const isStructuralName = n => !n || n.length <= 1 || n.startsWith('_') || STRUCTURAL_NAMES.has(n.toLowerCase());
  const isDistinctiveName = n => !isStructuralName(n) && n.length > 2 && !GENERIC_NAMES.has(n.toLowerCase());
  const lineAt = (tx, at) => tx.slice(0, at).split(/\r\n|\r|\n/).length;
  const fileNameBonus = (fileName, distHits) => {
    if (!distHits.length) return 0;
    const base = fileName.toLowerCase().replace(/_xml$/, '');
    let bonus = 0;
    for (const h of distHits) {
      const low = h.toLowerCase();
      if (base === low) bonus = Math.max(bonus, 5);
      else if (base.includes(low) || low.includes(base)) bonus = Math.max(bonus, 2);
    }
    return bonus;
  };
  function parsePathNames(names) {
    const out = [], seen = new Set();
    for (let idx = 0; idx < (names ? names.length : 0); idx++) {
      const n = names[idx];
      if (!n || seen.has(n) || isStructuralName(n)) continue;
      seen.add(n);
      out.push({ n, idx, distinctive: isDistinctiveName(n) });
    }
    return out;
  }
  function layoutFor(build, names) {
    const entries = parsePathNames(names); if (!entries.length) return [];
    const hasDistinctive = entries.some(e => e.distinctive);
    const res = [];
    for (const b of globalThis.__habboHabEdit.BUNDLES) {
      const rec = mem.get(build + '|' + b); if (!rec) continue;
      for (const f of rec.files) {
        if (f.k !== 'layout' && f.k !== 'xml') continue; const tx = rec.text[f.n]; if (!tx) continue;
        let score = 0, distHits = [], genHits = [], line = 0, lineOf = null, closestDepth = 999;
        for (const e of entries) {
          const at = tx.indexOf(`name="${e.n}"`);
          if (at < 0) continue;
          if (e.distinctive) {
            score += e.idx === 0 ? 12 : Math.max(4, 10 - e.idx);
            distHits.push(e.n);
            if (e.idx < closestDepth) closestDepth = e.idx;
            if (lineOf == null || (e.idx === 0)) { lineOf = e.n; line = lineAt(tx, at); }
          } else {
            score += e.idx === 0 ? 1.5 : 0.5;
            genHits.push(e.n);
            if (lineOf == null) { lineOf = e.n; line = lineAt(tx, at); }
          }
        }
        if (!score) continue;
        if (hasDistinctive && !distHits.length) continue;
        score += fileNameBonus(f.n, distHits);
        const matched = distHits.concat(genHits);
        res.push({ bundle: b, name: f.n, score, matched, distinctive: distHits, of: entries.length, line, lineOf, closestDepth });
      }
    }
    return res.sort((a, b) => b.score - a.score || b.distinctive.length - a.distinctive.length || a.closestDepth - b.closestDepth).slice(0, 5);
  }
  function layoutTreeFor(build, names) {
    const entries = parsePathNames(names);
    if (!entries.length) return { selected: [], ancestors: [] };
    const leaf = names && names[0] ? names[0] : '';
    const leafEntry = entries.find(e => e.idx === 0) || null;
    const leafDist = !!(leafEntry && leafEntry.distinctive);
    const nearAnchor = leafDist ? leafEntry : (entries.find(e => e.distinctive && e.idx >= 1 && e.idx <= 2) || null);
    const distAncestors = entries.filter(e => e.distinctive && e.idx >= 1);
    const hasAnyDist = entries.some(e => e.distinctive);
    const selected = [], ancestors = [];

    for (const b of globalThis.__habboHabEdit.BUNDLES) {
      const rec = mem.get(build + '|' + b); if (!rec) continue;
      for (const f of rec.files) {
        if (f.k !== 'layout' && f.k !== 'xml') continue; const tx = rec.text[f.n]; if (!tx) continue;

        // 1. Selected node match (requires leaf if distinctive, else nearest distinctive parent within 2 steps)
        let selHit = false;
        if (nearAnchor) {
          const anchorAt = tx.indexOf(`name="${nearAnchor.n}"`);
          if (anchorAt >= 0) {
            selHit = true;
            let score = nearAnchor.idx === 0 ? 12 : 10;
            const distHits = [nearAnchor.n], genHits = [];
            let lineOf = nearAnchor.n, line = lineAt(tx, anchorAt);
            if (!leafDist && leaf && !isStructuralName(leaf)) {
              const leafAt = tx.indexOf(`name="${leaf}"`);
              if (leafAt >= 0) { score += 6; genHits.push(leaf); lineOf = leaf; line = lineAt(tx, leafAt); }
            }
            for (const e of entries) {
              if (e.n === nearAnchor.n || e.n === leaf) continue;
              if (tx.indexOf(`name="${e.n}"`) >= 0) {
                if (e.distinctive) { score += Math.max(3, 8 - e.idx); distHits.push(e.n); }
                else { score += 0.5; genHits.push(e.n); }
              }
            }
            score += fileNameBonus(f.n, distHits);
            selected.push({ bundle: b, name: f.n, score, matched: distHits.concat(genHits), distinctive: distHits, of: entries.length, line, lineOf });
          }
        } else if (!hasAnyDist && leafEntry) {
          const leafAt = tx.indexOf(`name="${leafEntry.n}"`);
          if (leafAt >= 0) {
            selHit = true;
            selected.push({ bundle: b, name: f.n, score: 1, matched: [leafEntry.n], distinctive: [], of: entries.length, line: lineAt(tx, leafAt), lineOf: leafEntry.n });
          }
        }

        // 2. Ancestor / container matches along the rest of the path
        if (!selHit && distAncestors.length) {
          const via = [];
          let closest = null, closestAt = -1;
          for (const a of distAncestors) {
            const at = tx.indexOf(`name="${a.n}"`);
            if (at >= 0) {
              via.push(a.n);
              if (!closest || a.idx < closest.idx) { closest = a; closestAt = at; }
            }
          }
          if (closest) {
            const score = via.length * 8 + Math.max(1, 10 - closest.idx) + fileNameBonus(f.n, via);
            ancestors.push({
              bundle: b, name: f.n, score, via, matched: via,
              line: lineAt(tx, closestAt), lineOf: closest.n,
              closestDepth: closest.idx, pathIndex: closest.idx - 1,
            });
          }
        }
      }
    }

    selected.sort((a, b) => b.score - a.score || b.distinctive.length - a.distinctive.length);
    ancestors.sort((a, b) => b.score - a.score || a.closestDepth - b.closestDepth);
    return { selected: selected.slice(0, 3), ancestors: ancestors.slice(0, 5) };
  }
  const api = { ensure, ready, search, layoutFor, layoutTreeFor, bundle, kindOf, mem };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboHabIndex = api;
})();
