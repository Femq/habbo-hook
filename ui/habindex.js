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
  function layoutFor(build, names) {
    const want = [...new Set(names.filter(n => n && n.length > 1))]; if (!want.length) return [];
    const res = [];
    for (const b of globalThis.__habboHabEdit.BUNDLES) {
      const rec = mem.get(build + '|' + b); if (!rec) continue;
      for (const f of rec.files) {
        if (f.k !== 'layout' && f.k !== 'xml') continue; const tx = rec.text[f.n]; if (!tx) continue;
        let score = 0, hit = [], line = 0, lineOf = null;
        want.forEach((n, i) => { const at = tx.indexOf(`name="${n}"`); if (at >= 0) { score += n === names[0] ? 3 : 1; hit.push(n); if (lineOf == null) { lineOf = n; line = tx.slice(0, at).split(/\r\n|\r|\n/).length; } } });
        if (score) res.push({ bundle: b, name: f.n, score, matched: hit, of: want.length, line, lineOf });
      }
    }
    return res.sort((a, b) => b.score - a.score || b.matched.length - a.matched.length).slice(0, 5);
  }
  const api = { ensure, ready, search, layoutFor, bundle, kindOf, mem };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboHabIndex = api;
})();
