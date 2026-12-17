(() => {
  const D = globalThis.__habboDecode || (typeof require !== 'undefined' ? require('./decode.js') : null);
  const T2L = { i: 'i', s: 's', B: 'B', b: 'b', u: 'u', l: 'l', d: 'd', f: 'f', r: 'r' };
  // tokenise -> [{t,v,src}] ; t: h i s B b u l d f r(raw byte)
  function tokens(expr) {
    const out = []; let i = 0; expr = expr.trim();
    while (i < expr.length) {
      const rest = expr.slice(i); let m;
      if (/^\s/.test(rest)) { i++; continue; }
      if ((m = /^\{(in|out):([A-Za-z_]\w*)\}/.exec(rest))) out.push({ t: 'n', dir: m[1], v: m[2] });
      else if ((m = /^\{h:(-?\d+)\}/.exec(rest))) out.push({ t: 'h', v: +m[1] });
      else if ((m = /^\{i:(-?\d+)\}/.exec(rest))) out.push({ t: 'i', v: +m[1] });
      else if ((m = /^\{l:(-?\d+)\}/.exec(rest))) out.push({ t: 'l', v: m[1] });
      else if ((m = /^\{d:(-?\d*\.?\d*)\}/.exec(rest))) out.push({ t: 'd', v: +m[1] });
      else if ((m = /^\{f:(-?[\d.eE+-]+)\}/.exec(rest))) out.push({ t: 'f', v: +m[1] });
      else if ((m = /^\{u:(\d+)\}/.exec(rest))) out.push({ t: 'u', v: +m[1] });
      else if ((m = /^\{b:([Ff]alse|[Tt]rue)\}/.exec(rest))) out.push({ t: 'B', v: /^t/i.test(m[1]) });
      else if ((m = /^\{b:(\d{1,3})\}/.exec(rest))) out.push({ t: 'b', v: +m[1] });
      else if (rest.startsWith('{s:"')) {
        let end = -1, ok = false;
        do { end = rest.indexOf('"}', end + 1); ok = false; if (end !== -1) { let bs = 0, p = end - 1; while (p >= 4 && rest[p] === '\\') { bs++; p--; } ok = bs % 2 === 0; } } while (end !== -1 && !ok);
        if (end === -1) throw new Error('unterminated string at ' + i);
        const v = rest.slice(4, end).replace(/\\(["\\r])/g, (_, c) => (c === 'r' ? '\r' : c));
        out.push({ t: 's', v }); m = [rest.slice(0, end + 2)];
      }
      else if ((m = /^\[(\d{1,3})\]/.exec(rest))) out.push({ t: 'r', v: +m[1] });
      else throw new Error(`can't read "${rest.slice(0, 12)}" at position ${i}`);
      i += m[0].length;
    }
    return out;
  }
  function range(t, v) {
    const R = { i: [-2147483648, 2147483647], u: [0, 65535], b: [0, 255], r: [0, 255] }[t];
    if (R && !(Number.isInteger(v) && v >= R[0] && v <= R[1])) throw new Error(`${t} value ${v} out of range ${R[0]}..${R[1]}`);
  }
  function encode(fields) {
    const parts = [], te = new TextEncoder();
    for (const f of fields) {
      range(f.t, f.v);
      let b;
      if (f.t === 'i') { b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, f.v); }
      else if (f.t === 's') { const s = te.encode(f.v); if (s.length > 65535) throw new Error('string too long'); b = new Uint8Array(2 + s.length); new DataView(b.buffer).setUint16(0, s.length); b.set(s, 2); }
      else if (f.t === 'B') b = Uint8Array.of(f.v ? 1 : 0);
      else if (f.t === 'b' || f.t === 'r') b = Uint8Array.of(f.v);
      else if (f.t === 'u') { b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, f.v); }
      else if (f.t === 'l') { b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(f.v)); }
      else if (f.t === 'd') { b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, f.v); }
      else if (f.t === 'f') { b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, f.v); }
      parts.push(b);
    }
    const out = new Uint8Array(parts.reduce((a, b) => a + b.length, 0)); let p = 0; for (const b of parts) { out.set(b, p); p += b.length; }
    return out;
  }
  // parse an expression; names = __HABBO_NAMES (for {out:Name}); dir defaults to out
  function parse(expr, names, dir = 'out') {
    const tk = tokens(expr); if (!tk.length) throw new Error('empty');
    let h;
    const first = tk.shift();
    if (first.t === 'h') h = first.v;
    else if (first.t === 'n') {
      dir = first.dir;
      const hit = Object.entries((names && names[dir]) || {}).filter(([, o]) => o.n === first.v);
      if (hit.length !== 1) throw new Error(hit.length ? `name ${first.v} is ambiguous` : `no ${dir} header named ${first.v} in the table`);
      h = +hit[0][0];
    } else throw new Error('start with {h:N} or {out:Name}');
    if (tk.some(t => t.t === 'h' || t.t === 'n')) throw new Error('only one header per packet');
    if (!(h >= 0 && h <= 32767)) throw new Error('header out of range');
    const payload = encode(tk);
    return { dir, h, fields: tk, sig: tk.map(t => T2L[t.t]).join(''), payload };
  }
  function expected(h, names, log) {
    const t = names && names.out && names.out[h];
    let obs = null; if (log) for (let i = log.length - 1; i >= 0; i--) { const e = log[i]; if (e.dir === 'out' && e.h === h && e.sig != null && !e.by) { obs = e.sig; break; } }
    if (obs != null) return { sig: obs, src: 'observed', t };
    if (t && t.w) return { sig: t.w, src: t.w.includes('?') ? 'static-partial' : 'static', t };
    return { sig: null, src: t ? 'unknown-structure' : 'unknown-header', t };
  }
  // ok=false means send is blocked unless the user ticks the explicit override
  function validate(p, exp) {
    const errors = [], warnings = [];
    if (p.dir !== 'out') errors.push('this is an incoming header; use "inject to client" for those, not send');
    if (exp.src === 'unknown-header') errors.push(`header ${p.h} is not an outgoing header in the bundled table for this build`);
    else if (exp.src === 'unknown-structure') errors.push(`no known structure for out ${p.h}${exp.t && exp.t.n ? ' (' + exp.t.n + ')' : ''}: its message array is built in code. Send it once from the game first (its live signature is then used), or tick override`);
    if (exp.sig != null && !/\*/.test(exp.sig)) {
      const want = exp.sig, got = p.sig;
      if (got.length !== want.length) errors.push(`field count: expected ${want.length} (${want}), got ${got.length} (${got || '∅'})`);
      for (let i = 0; i < Math.min(got.length, want.length); i++) if (want[i] !== '?' && want[i] !== got[i]) errors.push(`field ${i + 1}: expected ${TN[want[i]] || want[i]}, got ${TN[got[i]] || got[i]}`);
      if (want.includes('?')) warnings.push('some field types are not provable from the code (shown as ?); any type accepted there');
    }
    if (p.sig.includes('r')) warnings.push('raw [n] bytes are not typed; validation can\'t check them');
    if (exp.t && exp.t.cf && exp.t.cf !== 'h' && exp.t.cf !== 'c' && exp.t.cf !== 'k') warnings.push(`the name ${exp.t.n} is only ${({ m: 'medium', l: 'low' })[exp.t.cf] || exp.t.cf} confidence`);
    return { ok: !errors.length, errors, warnings };
  }
  const TN = { i: 'int', s: 'string', B: 'bool', b: 'byte', u: 'short', l: 'long', d: 'double', f: 'float', r: 'raw byte', X: 'bytes' };
  // fields -> expression text (for the editable copy / form builder)
  const tokExpr = f => f.t === 's' ? `{s:"${String(f.v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r')}"}` : f.t === 'B' ? `{b:${f.v ? 'true' : 'false'}}` : f.t === 'r' ? `[${f.v}]` : `{${f.t}:${f.v}}`;
  const expr = (h, fields) => `{h:${h}}` + fields.map(tokExpr).join('');
  const api = { tokens, parse, encode, expected, validate, expr, TN };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboComposer = api;
})();
