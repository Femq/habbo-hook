// Packet helpers: hex dump, packet strings / expressions, structure decode and prediction.
// Wire (after the 2-byte header): int32 BE, uint16-prefixed string, bool/byte 1, short 2 BE, long 8 BE, float32/64 BE.
// Structure letters: i int, s string, B bool, b byte, u short, l long, d double, f float, X int32 length + raw bytes;
// (..) repeats by the previous int (or a u / b read right before it) at that level.
(() => {
  const tdUtf8 = new TextDecoder('utf-8', { fatal: true });
  const tdLatin = new TextDecoder('latin1');
  const hex2 = b => b.toString(16).padStart(2, '0');

  function hexDump(u8) {
    const out = [];
    for (let o = 0; o < u8.length; o += 16) {
      const row = u8.subarray(o, o + 16);
      const hx = Array.from(row, hex2).join(' ').padEnd(16 * 3 - 1, ' ');
      const as = Array.from(row, b => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
      out.push(o.toString(16).padStart(4, '0') + '  ' + hx + '  ' + as);
    }
    return out.join('\n') || '(empty payload)';
  }
  const hexLine = u8 => Array.from(u8, hex2).join(' ');
  const asciiOf = u8 => Array.from(u8, b => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');

  // full EVA_WIRE packet bytes: [int32 len][int16 header][payload]
  function packetBytes(h, payload) {
    const u = new Uint8Array(6 + payload.length), dv = new DataView(u.buffer);
    dv.setInt32(0, 2 + payload.length); dv.setInt16(4, h); u.set(payload, 6); return u;
  }
  function rawString(u8) {
    let s = '';
    for (const ub of u8) {
      const x = ub > 127 ? ub - 256 : ub;   // Java signed byte
      if ((x < 32 && x >= 0) || x < -96 || x === 93 || x === 91 || x === 125 || x === 123 || x === 127) s += '[' + ub + ']';
      else s += String.fromCharCode(ub);
    }
    return s;
  }

  class Reader {
    constructor(u8) { this.u8 = u8; this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); this.p = 0; }
    get left() { return this.u8.length - this.p; }
    need(n) { if (this.left < n) { const e = new Error('eof'); e.eof = true; throw e; } }
    i() { this.need(4); const v = this.dv.getInt32(this.p); this.p += 4; return v; }
    u() { this.need(2); const v = this.dv.getInt16(this.p); this.p += 2; return v; }
    b() { this.need(1); return this.u8[this.p++]; }
    B() { this.need(1); const v = this.u8[this.p++]; if (v > 1) throw new Error('not a boolean'); return v === 1; }
    f() { this.need(4); const v = this.dv.getFloat32(this.p); this.p += 4; return v; }
    d() { this.need(8); const v = this.dv.getFloat64(this.p); this.p += 8; return v; }
    l() { this.need(8); const v = this.dv.getBigInt64(this.p); this.p += 8; return v.toString(); }
    s(lenient) {
      this.need(2); const n = this.dv.getUint16(this.p); this.need(2 + n);
      const raw = this.u8.subarray(this.p + 2, this.p + 2 + n); let v;
      try { v = tdUtf8.decode(raw); } catch (e) { if (!lenient) throw new Error('bad utf-8'); v = tdLatin.decode(raw); }
      this.p += 2 + n; return v;
    }
    X() { const n = this.i(); if (n < 0) throw new Error('neg'); this.need(n); const v = this.u8.slice(this.p, this.p + n); this.p += n; return v; }
  }

  // token reader for hand-written parsers (ports of specific client parse() bodies)
  function tokenReader(u8) {
    const r = new Reader(u8), toks = [];
    const rd = (t, label, depth = 0) => { const o = r.p; const v = t === 's' ? r.s(true) : r[t](); toks.push({ t, v, o, n: r.p - o, k: -1, label, depth }); return v; };
    return { r, toks, rd };
  }
  const PARSERS = {};   // 'in:Users' -> fn(u8) => { tokens, note }
  const registerParser = (key, fn) => { PARSERS[key] = fn; };

  // structure string -> node tree; each letter gets its ordinal k (index into a labels array)
  function parseSig(sig) {
    let p = 0, k = 0;
    const rec = () => {
      const out = [];
      while (p < sig.length) {
        const c = sig[p++];
        if (c === '(') out.push({ loop: rec() });
        else if (c === ')') return out;
        else out.push({ t: c, k: k++ });
      }
      return out;
    };
    return rec();
  }
  const LETTERS = 'isBbuldfX';

  function decodeBySig(u8, sig, opts = {}) {
    const r = new Reader(u8), tokens = [];
    const run = (nodes, depth) => {
      let prevInt = 0;
      for (const n of nodes) {
        if (n.loop) {
          if (prevInt < 0 || prevInt > r.left + 1) throw new Error('bad loop count ' + prevInt);
          for (let c = 0; c < prevInt; c++) run(n.loop, depth + 1);
          continue;
        }
        if (!LETTERS.includes(n.t)) throw new Error('bad structure char ' + n.t);
        const o = r.p, v = n.t === 's' ? r.s(opts.lenient) : r[n.t]();
        tokens.push({ t: n.t, v, k: n.k, o, n: r.p - o, depth });
        if (n.t === 'i' || n.t === 'u' || n.t === 'b') prevInt = typeof v === 'number' ? v : 0;
        if (tokens.length > 5000) throw new Error('too many tokens');
      }
    };
    try { run(parseSig(sig), 0); }
    catch (e) { return { ok: false, tokens, leftover: r.left, error: e.message, eofAtEnd: !!e.eof && r.left === 0, stop: r.p }; }
    return { ok: r.left === 0, tokens, leftover: r.left, stop: r.p };
  }

  function predict(payload) { const C = makeCheckers(payload); return C.predict(); }
  function structScore(payload, tokens) {
    const C = makeCheckers(payload); let sc = 0;
    for (const k of tokens) {
      const c = C.checkers.find(x => x.code === k.t);
      if (!c) { sc += Math.log(0.5); continue; }
      const idx = k.o + 6;
      sc += c.can(idx) ? Math.log(Math.max(c.score(idx), 1e-9)) : Math.log(1e-9);
    }
    return sc;
  }
  function makeCheckers(payload) {
    const pkt = payload, L = pkt.length + 6;
    const at = i => pkt[i - 6];
    const ushort = i => (at(i) << 8) | at(i + 1);
    const int32 = i => ((at(i) << 24) | (at(i + 1) << 16) | (at(i + 2) << 8) | at(i + 3)) | 0;
    const isCommon = b => (b === 10 || b === 13 || b === 9) ? 1 : (b >= 32 && b <= 126 ? 2 : 0);
    const canReadString = i => i >= 6 && !(i + 2 > L || ushort(i) + 2 + i > L);
    const strBytes = i => pkt.subarray(i - 6 + 2, i - 6 + 2 + ushort(i));
    function scoreString(bytes) {
      const len = bytes.length;
      if (len === 0) return 0.8;
      let score = 1;
      const pen = [-1 / (len * 0.3 + 2) + 0.5, -1 / (len + 2) + 1, len === 1 ? 0.9 : (len === 2 ? 0.98 : 1.0)];
      for (let i = 0; i < len; i++) {
        const b = bytes[i], c1 = bytes[i + 1], c2 = bytes[i + 2], c3 = bytes[i + 3];
        const cont = x => x !== undefined && (x & 0xC0) === 0x80;
        if ((b & 0xE0) === 0xC0 && i < len - 1 && cont(c1)) { i += 1; score *= pen[2] ** 2; }
        else if ((b & 0xF0) === 0xE0 && i < len - 2 && cont(c1) && cont(c2)) { i += 2; score *= pen[2] ** 3; }
        else if ((b & 0xF8) === 0xF0 && i < len - 3 && cont(c1) && cont(c2) && cont(c3)) { i += 3; score *= pen[2] ** 4; }
        else { score *= pen[isCommon(b)]; if (score < 0.001) return 0; }
      }
      return score;
    }
    const checkers = [
      { code: 'B', can: i => i >= 6 && i < L && (at(i) === 1 || at(i) === 0), score: i => at(i) === 1 ? 0.6 : 0.5, next: i => i + 1 },
      { code: 'b', can: i => i >= 6 && i < L, score: () => 0.4, next: i => i + 1 },
      { code: 'i', can: i => i >= 6 && !(i + 4 > L), next: i => i + 4, score: i => {
          const value = int32(i), u1 = ushort(i), u2 = ushort(i + 2);
          if (u1 !== 0 && (u2 === 0 || u2 === 256 || u2 === 1 || u2 === 257)) return 0.05;
          if (value === 256) return 0.04;
          if (u1 === 2 && canReadString(i)) return 1 - scoreString(strBytes(i));
          let count = 0; for (let k = 0; k < 4; k++) if (isCommon(at(i + k)) === 2) count++;
          if (count === 4) return 0.2;
          if (canReadString(i - 1)) {
            const s = strBytes(i - 1);
            if (s.length > 2 && s.length < 10) { const sc = scoreString(s); if (sc > 0.5) return 1 - sc; }
          }
          const off = i / 1e9;
          if (value === -1) return 1 - off;
          if (value === 0) return 0.99 - off;
          if (value % 256 === 0) return 0.06 - off;
          if (value !== 1 && value % 256 === 1) return 0.06 - off;   // Java % keeps the sign, as JS does
          if (value >= -1) return 0.92 - off;
          return 0.8 - off;
        } },
      { code: 's', can: canReadString, next: i => i + ushort(i) + 2, score: i => Math.max(scoreString(strBytes(i)) - i / 1e12, 0) },
    ];
    return { checkers, predict: () => {
    const dyn = new Array(L - 6 + 1).fill(null);
    dyn[0] = { prev: -1, type: '', log: 0 };
    for (let index = 6; index < L; index++) {
      const cur = dyn[index - 6]; if (!cur) continue;
      for (const c of checkers) {
        if (!c.can(index)) continue;
        const ns = cur.log + Math.log(c.score(index)), ni = c.next(index) - 6;
        if (dyn[ni] === null || ns > dyn[ni].log) dyn[ni] = { prev: index - 6, type: c.code, log: ns };
      }
    }
    let out = '', cur = dyn[dyn.length - 1];
    if (!cur) return null;
    while (cur.prev !== -1) { out = cur.type + out; cur = dyn[cur.prev]; }
    return out;
    } };
  }

  const escS = s => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r');
  const fmtD = v => (Number.isFinite(v) && Number.isInteger(v) ? v.toFixed(1) : String(v));
  function tokenExpr(k) {
    switch (k.t) {
      case 'i': return `{i:${k.v}}`;
      case 's': return `{s:"${escS(k.v)}"}`;
      case 'B': return `{b:${k.v}}`;
      case 'b': return `{b:${k.v}}`;
      case 'u': return `{u:${k.v}}`;
      case 'l': return `{l:${k.v}}`;
      case 'd': return `{d:${fmtD(k.v)}}`;
      case 'f': return `{f:${k.v}}`;
      case 'X': return `{i:${k.v.length}}` + rawString(k.v);
      default: return '';
    }
  }
  const tokensToExpr = tokens => tokens.map(tokenExpr).join('');
  // structure actually walked (loops unrolled) e.g. for copy/compare
  const tokensToStructure = tokens => tokens.map(k => k.t).join('');

  function fromExpression(expr) {
    const bytes = []; let headerSeen = false, ident = null, i = 0;
    const m = /^\{(in|out):([^:{}]*)\}/.exec(expr);
    if (m) { ident = { dir: m[1], name: m[2] }; i = m[0].length; bytes.push(255, 255); headerSeen = true; }
    const pushN = (n, w, fn) => { const b = new Uint8Array(w), dv = new DataView(b.buffer); fn(dv, n); bytes.push(...b); };
    const enc = new TextEncoder();
    while (i < expr.length) {
      const rest = expr.slice(i); let mm;
      if ((mm = /^\{h:(-?\d+)\}/.exec(rest))) { if (i === 0) headerSeen = true; pushN(+mm[1], 2, (d, n) => d.setInt16(0, n)); }
      else if ((mm = /^\{i:(-?\d+)\}/.exec(rest))) pushN(+mm[1], 4, (d, n) => d.setInt32(0, n));
      else if ((mm = /^\{l:(-?\d+)\}/.exec(rest))) pushN(BigInt(mm[1]), 8, (d, n) => d.setBigInt64(0, n));
      else if ((mm = /^\{d:(-?\d*\.\d*)\}/.exec(rest))) pushN(parseFloat(mm[1]), 8, (d, n) => d.setFloat64(0, n));
      else if ((mm = /^\{f:(-?[\d.eE+-]+)\}/.exec(rest))) pushN(parseFloat(mm[1]), 4, (d, n) => d.setFloat32(0, n));   // extension
      else if ((mm = /^\{u:(\d+)\}/.exec(rest))) bytes.push(Math.floor(+mm[1] / 256) & 255, +mm[1] % 256);
      else if ((mm = /^\{b:([Ff]alse|[Tt]rue)\}/.exec(rest))) bytes.push(/^t/i.test(mm[1]) ? 1 : 0);
      else if ((mm = /^\{b:(\d{1,3})\}/.exec(rest))) { const v = +mm[1]; if (v > 255) throw new Error('byte out of range'); bytes.push(v); }
      else if (rest.startsWith('{s:"')) {
        let end = -1, valid = false;
        do {
          end = rest.indexOf('"}', end + 1); valid = false;
          if (end !== -1) { let bs = 0, p = end - 1; while (p >= 4 && rest[p] === '\\') { bs++; p--; } valid = bs % 2 === 0; }
        } while (end !== -1 && !valid);
        if (end === -1) throw new Error('unterminated string');
        let s = rest.slice(4, end), out = '';
        while (s.includes('\\')) {
          const k = s.indexOf('\\'), c = s[k + 1]; out += s.slice(0, k);
          if (c === '"') out += '"'; else if (c === 'r') out += '\r'; else if (c === '\\') out += '\\'; else throw new Error('bad escape \\' + c);
          s = s.slice(k + 2);
        }
        out += s; const b = enc.encode(out); bytes.push(b.length >> 8 & 255, b.length & 255, ...b);
        mm = [rest.slice(0, end + 2)];
      }
      else if ((mm = /^\[(\d{1,3})\]/.exec(rest))) { const v = +mm[1]; if (v > 255) throw new Error('byte out of range'); bytes.push(v); }
      else if (rest[0] === '{' || rest[0] === '}') throw new Error('invalid token at ' + i);
      else { const c = rest.charCodeAt(0); if (c > 255) throw new Error('non-latin1 raw char'); bytes.push(c); mm = [rest[0]]; }
      i += mm[0].length;
    }
    let u8 = Uint8Array.from(bytes);
    if (headerSeen) { const full = new Uint8Array(4 + u8.length); new DataView(full.buffer).setInt32(0, u8.length); full.set(u8, 4); u8 = full; }
    if (u8.length < 6) throw new Error('packet too short');
    const dv = new DataView(u8.buffer);
    return { bytes: u8, header: dv.getInt16(4), payload: u8.subarray(6), ident };
  }

  function decode(entry, tbl, custom) {
    const head = `{h:${entry.h}}`, u8 = entry.data, L = (tbl && tbl.L) || null;
    const done = (r, source, note, structure) => ({ expr: head + tokensToExpr(r.tokens), source, note, tokens: r.tokens, structure, labels: source.startsWith('parser') ? L : null });
    if (custom) {
      const r = decodeBySig(u8, custom, { lenient: true });
      if (r.ok) return done(r, 'manual', 'your structure "' + custom + '" consumed all bytes', custom);
      return { ...done(r, 'manual', 'your structure "' + custom + '" does not fit: ' + (r.error || r.leftover + ' bytes left over'), custom), bad: true };
    }
    const hp = tbl && tbl.n && PARSERS[entry.dir + ':' + tbl.n];
    if (hp) {
      try {
        const res = hp(u8);
        if (res && res.ok) return { expr: head + tokensToExpr(res.tokens), source: 'parser', tokens: res.tokens, structure: tokensToStructure(res.tokens), labels: null,
          note: 'decoded by a hand port of the client\'s own parse() for ' + tbl.n + (res.note ? ' (' + res.note + ')' : '') + '; consumed all bytes' };
      } catch (err) { /* fall through to the generic paths */ }
    }
    if (entry.dir === 'out' && entry.sig != null) {
      const r = decodeBySig(u8, entry.sig);
      if (r.ok) return { ...done(r, 'composer', 'types taken from the values the client passed to its composer; bytes verified', entry.sig), labels: L };
    }
    if (entry.dir === 'in' && tbl && typeof tbl.p === 'string') {
      const r = decodeBySig(u8, tbl.p);
      if (r.ok || r.eofAtEnd) {
        const tail = r.ok ? '' : ' (optional trailing fields absent)';
        return done(r, tbl.x === 2 ? 'parser-partial' : 'parser',
          (tbl.x === 0 ? 'structure read from the client\'s parser code; consumed all bytes' :
           tbl.x === 1 ? 'structure from parser code with loops; consumed all bytes' :
           'structure from parser code (parser has branches/helpers): it consumed all bytes, still verify') + tail, tbl.p);
      }
      const keep = r.tokens.filter(k => k.depth === 0);
      if (keep.length && r.error !== 'too many tokens') {
        let stop = 0; for (const k of r.tokens) stop = Math.max(stop, k.o + k.n);
        // stop at the end of the last fully decoded top-level token
        const lastTop = keep[keep.length - 1]; const cut = r.tokens.filter(k => k.o + k.n <= lastTop.o + lastTop.n);
        const end = lastTop.o + lastTop.n, rest = u8.subarray(end), ps = predict(rest);
        const full = predict(u8);
        const rf = full != null ? decodeBySig(u8, full, { lenient: true }) : null;
        const r2 = ps != null ? decodeBySig(rest, ps, { lenient: true }) : null;
        const tail = r2 ? r2.tokens.map(k => ({ ...k, o: k.o + end, k: -1, guessed: true })) : [];
        if (r2 && !(rf && structScore(u8, rf.tokens) > structScore(u8, cut.concat(tail)) + 1)) {
          return { expr: head + tokensToExpr(cut) + tokensToExpr(tail), source: 'parser+guess', tokens: cut.concat(tail), labels: L,
            structure: tokensToStructure(cut) + ps,
            note: `parser structure "${tbl.p}" stopped at byte ${end} (${r.error || 'leftover bytes'}); the rest (${rest.length} bytes) is a structure prediction` };
        }
      }
    }
    const ps = predict(u8) ?? '';
    const r = decodeBySig(u8, ps, { lenient: true });
    return { ...done(r, 'guess', 'GUESS from the structure predictor (scores ints/strings/booleans/bytes; cannot see shorts, longs or loops). ' +
      (tbl && tbl.p != null ? 'Parser structure "' + tbl.p + '" did not fit these bytes.' : entry.dir === 'out' ? 'No composer types were captured.' : 'No parser structure known.'), ps), labels: null };
  }

  const api = { tokenReader, registerParser, PARSERS, hexDump, hexLine, asciiOf, packetBytes, rawString, decode, decodeBySig, predict, tokenExpr, tokensToExpr, tokensToStructure, parseSig, fromExpression };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboDecode = api;
})();
