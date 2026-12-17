(() => {
  const KEEP = new Set(('this new return let const var for of in if else while do break continue typeof instanceof get set static class extends super ' +
    'constructor function switch case default try catch finally throw void delete async await yield null true false undefined ' +
    'Math Array String Number Object Boolean Map Set Date JSON Error Uint8Array BigInt parseInt parseFloat isNaN Infinity NaN ' +
    'readBoolean readShort readByte readFloat readDouble bytesAvailable push length parse flush dispose').split(' '));
  const HASHED = /^#?_[ri][0-9a-f]{14}$/;

  function hash(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + ':' + s.length.toString(36); }

  function index(src) {
    const defs = new Map(); const re = /(?:^|[,;\s(])([\w$]+)=class\b/g; let m;
    while ((m = re.exec(src))) if (!defs.has(m[1])) defs.set(m[1], m.index + m[0].length - 5);
    return defs;
  }
  // class body by brace matching (skips string / template contents); capped
  function body(src, defs, sym) {
    const at = defs.get(sym); if (at == null) return null;
    let i = src.indexOf('{', at), depth = 0; const cap = Math.min(src.length, at + 30000);
    for (; i < cap; i++) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') { if (--depth === 0) return src.slice(at, i + 1); }
      else if (c === '"' || c === "'" || c === '`') { const q = c; for (i++; i < cap && src[i] !== q; i++) if (src[i] === '\\') i++; }
    }
    return src.slice(at, cap);
  }

  function registry(src) {
    const out = { in: [], out: [] };
    // ids may be minified to exponent form: composers[4e3], composers[1e3]
    for (const m of src.matchAll(/this\.(events|composers)\[(\d+(?:e\d+)?)\]=([\w$]+)/g)) out[m[1] === 'events' ? 'in' : 'out'].push([Number(m[2]), m[3]]);
    return out.in.length + out.out.length > 50 ? out : null;
  }
  const parserOf = (b) => { const p = b && /super\([\w$]+,([\w$]+)\)/.exec(b); return p ? p[1] : null; };

  function readers(src, defs, reg) {
    const cnt = new Map();
    for (const [, sym] of reg.in) {
      const p = parserOf(body(src, defs, sym)); const pb = p && body(src, defs, p); const pm = pb && /parse\(([\w$]+)\)\{/.exec(pb); if (!pm) continue;
      const v = pm[1].replace(/\$/g, '\\$');
      for (const m of pb.matchAll(new RegExp('(?:^|[^\\w$])' + v + '\\.(_r[0-9a-f]{14})\\(\\)', 'g'))) cnt.set(m[1], (cnt.get(m[1]) || 0) + 1);
    }
    const r = {}; [...cnt].sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([k], i) => { r[k] = 'R' + i; }); return r;
  }

  function skeleton(b, rd) {
    b = b.replace(/static\{[\w$]+\(this,"_i[0-9a-f]+"\)\}/g, '');
    return b.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#?[A-Za-z_$][\w$]*/g, (w, off) => {
      if (w[0] === '"' || w[0] === "'") return /^["']_[ri][0-9a-f]{14}["']$/.test(w) ? '"H"' : /^["']\d+_classic-js-[0-9a-f]+["']$/.test(w) ? '"BUILD"' : (w.length > 40 ? '"…"' : w);
      if (off > 0 && /[\w$]/.test(b[off - 1])) return w; // inside a number like 1e3
      if (rd[w] && b[off - 1] === '.') return rd[w];
      if (KEEP.has(w)) return w;
      return '§';
    });
  }
  function expand(src, defs, sym, depth, seen, rd) {
    const b = body(src, defs, sym); if (b == null) return '?';
    let k = skeleton(b, rd);
    if (depth > 0) for (const m of b.matchAll(/new ([\w$]+)\(/g)) {
      if (seen.has(m[1]) || !defs.has(m[1]) || seen.size > 8) continue; seen.add(m[1]);
      k += '|' + expand(src, defs, m[1], depth - 1, seen, rd);
    }
    return k;
  }

  // field-count signature: survives small code edits (renamed members, extra statements) that change the full key
  function coarse(b, rd, dir) {
    b = b || '';
    if (dir === 'in') {
      const c = {}; for (const m of b.matchAll(/\.(_r[0-9a-f]{14})\(\)/g)) { const k = rd[m[1]]; if (k) c[k] = (c[k] || 0) + 1; }
      const loops = (b.match(/for\(/g) || []).length, bools = (b.match(/readBoolean\(\)/g) || []).length, subs = (b.match(/new [\w$]+\(/g) || []).length;
      return hash('c' + Object.keys(c).sort().map(k => k + c[k]).join(',') + '|' + loops + '|' + bools + '|' + subs);
    }
    const ctor = /constructor\(([^)]*)\)/.exec(b), args = ctor && ctor[1].trim() ? ctor[1].split(',').length : 0;
    return hash('c' + args + '|' + (b.match(/\|0/g) || []).length + '|' + (b.match(/for\(|\.map\(|\.\.\./g) || []).length);
  }

  // ordered fingerprints of every message class: { in: [[id, key, sym, coarse]], out: [...] }
  function fingerprints(src) {
    const reg = registry(src); if (!reg) return null;
    const defs = index(src), rd = readers(src, defs, reg), fp = { in: [], out: [] };
    for (const [id, sym] of reg.in) {
      const b = body(src, defs, sym); const p = parserOf(b); const pb = p ? body(src, defs, p) : b;
      fp.in.push([id, hash('I' + (p ? expand(src, defs, p, 2, new Set([p]), rd) : skeleton(b || '', rd))), sym, coarse(pb, rd, 'in')]);
    }
    for (const [id, sym] of reg.out) fp.out.push([id, hash('O' + expand(src, defs, sym, 1, new Set([sym]), rd)), sym, coarse(body(src, defs, sym), rd, 'out')]);
    return fp;
  }

  // LCS alignment of two key sequences -> array of [i, j]
  function lcs(a, b) {
    const n = a.length, m = b.length, w = m + 1, T = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      T[i * w + j] = a[i] === b[j] ? T[(i + 1) * w + j + 1] + 1 : Math.max(T[(i + 1) * w + j], T[i * w + j + 1]);
    const out = []; let i = 0, j = 0;
    while (i < n && j < m) { if (a[i] === b[j]) { out.push([i, j]); i++; j++; } else if (T[(i + 1) * w + j] >= T[i * w + j + 1]) i++; else j++; }
    return out;
  }
  const count = arr => { const c = new Map(); for (const k of arr) c.set(k, (c.get(k) || 0) + 1); return c; };

  // ref: [[id, key, coarse?]], cur: [[id, key, sym, coarse]]
  function align(ref, cur) {
    const res = new Map(); const rk = ref.map(x => x[1]), ck = cur.map(x => x[1]);
    const pairs = lcs(rk, ck); const usedR = new Set(), usedC = new Set();
    for (const [i, j] of pairs) { res.set(cur[j][0], { ref: ref[i][0], how: 'shape+order' }); usedR.add(i); usedC.add(j); }
    // equal gaps between anchors: same slot, changed shape
    const anchors = [[-1, -1], ...pairs, [ref.length, cur.length]];
    for (let a = 0; a + 1 < anchors.length; a++) {
      const [i0, j0] = anchors[a], [i1, j1] = anchors[a + 1];
      if (i1 - i0 === j1 - j0 && i1 - i0 > 1 && i1 - i0 - 1 <= 3)
        for (let d = 1; d < i1 - i0; d++) { res.set(cur[j0 + d][0], { ref: ref[i0 + d][0], how: 'slot' }); usedR.add(i0 + d); usedC.add(j0 + d); }
    }
    // moved: unique key in both builds
    const cr = count(rk), cc = count(ck); const byKey = new Map(ref.map((x, i) => [x[1], i]));
    cur.forEach((x, j) => {
      if (usedC.has(j) || cc.get(x[1]) !== 1 || cr.get(x[1]) !== 1) return; const i = byKey.get(x[1]); if (usedR.has(i)) return;
      res.set(x[0], { ref: ref[i][0], how: 'shape' }); usedR.add(i); usedC.add(j);
    });
    // uneven gaps (packets added or removed): pair the leftovers between matched neighbours by field-count signature, in order
    const rc = ref.map(x => x[2]), ccs = cur.map(x => x[3]);
    if (rc.every(Boolean) && ccs.every(Boolean)) {
      const done = []; cur.forEach((x, j) => { if (usedC.has(j)) { const m = res.get(x[0]); done.push([ref.findIndex(r => r[0] === m.ref), j]); } });
      const mono = [[-1, -1]]; for (const [i, j] of done) if (i > mono[mono.length - 1][0]) mono.push([i, j]); mono.push([ref.length, cur.length]);
      for (let a = 0; a + 1 < mono.length; a++) {
        const [i0, j0] = mono[a], [i1, j1] = mono[a + 1];
        const ri = [], cj = []; for (let i = i0 + 1; i < i1; i++) if (!usedR.has(i)) ri.push(i); for (let j = j0 + 1; j < j1; j++) if (!usedC.has(j)) cj.push(j);
        if (!ri.length || !cj.length || ri.length > 40 || cj.length > 40) continue;
        for (const [x, y] of lcs(ri.map(i => rc[i]), cj.map(j => ccs[j]))) {
          const i = ri[x], j = cj[y]; res.set(cur[j][0], { ref: ref[i][0], how: 'fields' }); usedR.add(i); usedC.add(j);
        }
      }
    }
    return res;
  }

  function automap(src, build, shapes, names, fp) {
    fp = fp || fingerprints(src);
    const table = { build, auto: true, source: `Auto-mapped from build ${names && names.build} by code shape and registration order (no table for ${build})`, in: {}, out: {}, mapped: { in: 0, out: 0 }, total: { in: 0, out: 0 } };
    if (!fp || !shapes || !names || (shapes.v !== 2 && shapes.v !== 3)) return table;
    for (const dir of ['in', 'out']) {
      table.total[dir] = fp[dir].length;
      for (const [id, m] of align(shapes[dir], fp[dir])) {
        const t = names[dir][m.ref]; if (!t || !t.n) continue;
        const { c, ...rest } = t; // class hashes are re-salted every build: drop
        const how = m.how === 'shape+order' ? 'same code shape, same place in the registry' : m.how === 'slot' ? 'same place in the registry, code shape changed - check' : m.how === 'fields' ? 'same field counts between matched neighbours - check' : 'same unique code shape, moved in the registry';
        table[dir][id] = { ...rest, cf: m.how === 'slot' || m.how === 'fields' ? 'l' : 'a', s: `auto-mapped from ${names.build} header ${m.ref} (${how})` };
        table.mapped[dir]++;
      }
    }
    return table;
  }
  // used by tools/build_shapes: ordered fingerprints of a reference build
  function shapesOf(src, build) {
    const fp = fingerprints(src); return { v: 3, build, in: fp.in.map(x => [x[0], x[1], x[3]]), out: fp.out.map(x => [x[0], x[1], x[3]]) };
  }
  const api = { skeleton, fingerprints, automap, shapesOf, registry, align, coarse };
  globalThis.__habboNamesAuto = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
