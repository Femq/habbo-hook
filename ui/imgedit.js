// Pixel-art PNG editor for the .hab editor tab.
(() => {
  const HAB = globalThis.__habboHab || (typeof require !== 'undefined' ? require('../data/hab.js') : null);

  // ================= PNG =================
  const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (...parts) => { let c = 0xffffffff; for (const b of parts) for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  const isPng = u8 => u8 && u8.length > 8 && SIG.every((v, i) => u8[i] === v);
  const concat = arrs => { const o = new Uint8Array(arrs.reduce((a, b) => a + b.length, 0)); let p = 0; for (const a of arrs) { o.set(a, p); p += a.length; } return o; };

  async function pngDecode(u8) {
    if (!isPng(u8)) throw new Error('not a PNG');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let p = 8, ih = null, plte = null, trns = null; const idat = [];
    while (p + 12 <= u8.length) {
      const len = dv.getUint32(p), type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]), d = u8.subarray(p + 8, p + 8 + len);
      p += 12 + len;
      if (type === 'IHDR') ih = { w: dv.getUint32(p - 12 - len + 8), h: dv.getUint32(p - 12 - len + 12), bd: d[8], ct: d[9], il: d[12] };
      else if (type === 'PLTE') plte = d; else if (type === 'tRNS') trns = d; else if (type === 'IDAT') idat.push(d); else if (type === 'IEND') break;
    }
    if (!ih || !idat.length) throw new Error('This file is not a valid PNG.');
    const { w, h, bd, ct, il } = ih;
    if (il) throw new Error('This PNG format cannot be edited exactly. Export it again as a standard PNG and retry.');
    const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct]; if (!ch) throw new Error('This PNG uses a color format the editor cannot edit.');
    const bpp = Math.max(1, (ch * bd) >> 3), stride = Math.ceil((w * ch * bd) / 8);
    const raw = await HAB.inflate(concat(idat));
    if (raw.length < (stride + 1) * h) throw new Error('The PNG image data is incomplete.');
    const px = new Uint8Array(stride * h);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride, up = dst - stride;
      for (let i = 0; i < stride; i++) {
        const x = raw[src + i], a = i >= bpp ? px[dst + i - bpp] : 0, b = y ? px[up + i] : 0, c = (y && i >= bpp) ? px[up + i - bpp] : 0;
        let v;
        switch (f) {
          case 0: v = x; break; case 1: v = x + a; break; case 2: v = x + b; break; case 3: v = x + ((a + b) >> 1); break;
          case 4: { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); break; }
          default: throw new Error('This PNG uses an unsupported image filter.');
        }
        px[dst + i] = v & 255;
      }
    }
    const out = new Uint8ClampedArray(w * h * 4); let approx = bd === 16;
    const maxv = (1 << Math.min(bd, 8)) - 1;
    const sample = (row, idx) => { // idx-th sample in row
      if (bd === 8) return px[row + idx]; if (bd === 16) return px[row + idx * 2];
      const bit = idx * bd, byte = px[row + (bit >> 3)]; return (byte >> (8 - bd - (bit & 7))) & maxv;
    };
    const key = trns && (ct === 0 || ct === 2) && bd <= 8 ? (ct === 0 ? [trns[1]] : [trns[1], trns[3], trns[5]]) : null;
    for (let y = 0; y < h; y++) {
      const row = y * stride;
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4; let r, g, b, a = 255;
        if (ct === 3) { const i = sample(row, x); r = plte[i * 3]; g = plte[i * 3 + 1]; b = plte[i * 3 + 2]; a = trns && i < trns.length ? trns[i] : 255; }
        else if (ct === 0) { const v = sample(row, x); r = g = b = bd < 8 ? Math.round(v * 255 / maxv) : v; if (key && v === key[0]) a = 0; }
        else if (ct === 4) { const v = sample(row, x * 2); r = g = b = bd < 8 ? Math.round(v * 255 / maxv) : v; a = sample(row, x * 2 + 1); }
        else if (ct === 2) { r = sample(row, x * 3); g = sample(row, x * 3 + 1); b = sample(row, x * 3 + 2); if (key && r === key[0] && g === key[1] && b === key[2]) a = 0; }
        else { r = sample(row, x * 4); g = sample(row, x * 4 + 1); b = sample(row, x * 4 + 2); a = sample(row, x * 4 + 3); }
        out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
      }
    }
    return { w, h, data: out, approx };
  }

  async function pngEncode(bm) {
    const { w, h, data } = bm, stride = w * 4, rows = [];
    let prev = new Uint8Array(stride);
    for (let y = 0; y < h; y++) {
      const cur = data.subarray(y * stride, (y + 1) * stride), cands = [];
      for (let f = 0; f < 5; f++) {
        const o = new Uint8Array(stride + 1); o[0] = f; let sum = 0;
        for (let i = 0; i < stride; i++) {
          const x = cur[i], a = i >= 4 ? cur[i - 4] : 0, b = prev[i], c = i >= 4 ? prev[i - 4] : 0; let v;
          if (f === 0) v = x; else if (f === 1) v = x - a; else if (f === 2) v = x - b; else if (f === 3) v = x - ((a + b) >> 1);
          else { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v = x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
          v &= 255; o[i + 1] = v; sum += v < 128 ? v : 256 - v;
        }
        cands.push([sum, o]);
      }
      cands.sort((p, q) => p[0] - q[0]); rows.push(cands[0][1]); prev = cur;
    }
    const z = await HAB.deflate(concat(rows));
    const chunk = (type, d) => { const t = new Uint8Array([...type].map(c => c.charCodeAt(0))), o = new Uint8Array(12 + d.length), dv = new DataView(o.buffer); dv.setUint32(0, d.length); o.set(t, 4); o.set(d, 8); dv.setUint32(8 + d.length, crc32(t, d)); return o; };
    const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer); dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6;
    return concat([new Uint8Array(SIG), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))]);
  }

  const mk = (w, h) => ({ w, h, data: new Uint8ClampedArray(w * h * 4) });
  const clone = b => (b.sel !== undefined ? { w: b.w, h: b.h, data: b.data.slice(), sel: b.sel } : { w: b.w, h: b.h, data: b.data.slice() });
  const same = (a, b) => { if (a.w !== b.w || a.h !== b.h) return false; const x = a.data, y = b.data; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true; };
  const inb = (b, x, y) => x >= 0 && y >= 0 && x < b.w && y < b.h;
  const getPx = (b, x, y) => { const i = (y * b.w + x) * 4, d = b.data; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const setPx = (b, x, y, c) => { if (!inb(b, x, y)) return; const i = (y * b.w + x) * 4, d = b.data; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3]; };
  const stamp = (b, x, y, size, c) => { const o = Math.floor((size - 1) / 2); for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) setPx(b, x - o + dx, y - o + dy, c); };
  function line(x0, y0, x1, y1, plot) { // Bresenham
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1; let err = dx + dy;
    for (;;) { plot(x0, y0); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
  }
  function rect(x0, y0, x1, y1, plot, filled) {
    const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) if (filled || x === ax || x === bx || y === ay || y === by) plot(x, y);
  }
  const eq4 = (d, i, c) => d[i] === c[0] && d[i + 1] === c[1] && d[i + 2] === c[2] && d[i + 3] === c[3];
  function floodFill(b, x, y, c) {
    if (!inb(b, x, y)) return 0; const d = b.data, t = getPx(b, x, y);
    if (t[0] === c[0] && t[1] === c[1] && t[2] === c[2] && t[3] === c[3]) return 0;
    const st = [[x, y]]; let n = 0;
    while (st.length) {
      let [px, py] = st.pop(); if (!eq4(d, (py * b.w + px) * 4, t)) continue;
      let l = px, r = px; while (l > 0 && eq4(d, (py * b.w + l - 1) * 4, t)) l--; while (r < b.w - 1 && eq4(d, (py * b.w + r + 1) * 4, t)) r++;
      for (let i = l; i <= r; i++) { const o = (py * b.w + i) * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = c[3]; n++; }
      for (const ny of [py - 1, py + 1]) if (ny >= 0 && ny < b.h) { let inRun = false; for (let i = l; i <= r; i++) { const m = eq4(d, (ny * b.w + i) * 4, t); if (m && !inRun) { st.push([i, ny]); inRun = true; } else if (!m) inRun = false; } }
    }
    return n;
  }
  const clipRect = (b, r) => { const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y), x1 = Math.min(b.w, r.x + r.w), y1 = Math.min(b.h, r.y + r.h); return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null; };
  function getRegion(b, r) { r = clipRect(b, r); if (!r) return null; const o = mk(r.w, r.h); for (let y = 0; y < r.h; y++) o.data.set(b.data.subarray(((r.y + y) * b.w + r.x) * 4, ((r.y + y) * b.w + r.x + r.w) * 4), y * r.w * 4); return o; }
  function clearRegion(b, r) { r = clipRect(b, r); if (!r) return; for (let y = 0; y < r.h; y++) b.data.fill(0, ((r.y + y) * b.w + r.x) * 4, ((r.y + y) * b.w + r.x + r.w) * 4); }
  function stampRegion(b, src, x, y, skipTransparent = true) {
    for (let sy = 0; sy < src.h; sy++) for (let sx = 0; sx < src.w; sx++) { const tx = x + sx, ty = y + sy; if (!inb(b, tx, ty)) continue; const i = (sy * src.w + sx) * 4; if (skipTransparent && src.data[i + 3] === 0) continue; const o = (ty * b.w + tx) * 4; b.data[o] = src.data[i]; b.data[o + 1] = src.data[i + 1]; b.data[o + 2] = src.data[i + 2]; b.data[o + 3] = src.data[i + 3]; }
  }
  function flip(b, r, axis) { // r null = whole image; axis 'h' | 'v'
    r = clipRect(b, r || { x: 0, y: 0, w: b.w, h: b.h }); if (!r) return; const src = getRegion(b, r);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { const sx = axis === 'h' ? r.w - 1 - x : x, sy = axis === 'v' ? r.h - 1 - y : y, i = (sy * r.w + sx) * 4, o = ((r.y + y) * b.w + r.x + x) * 4; b.data[o] = src.data[i]; b.data[o + 1] = src.data[i + 1]; b.data[o + 2] = src.data[i + 2]; b.data[o + 3] = src.data[i + 3]; }
  }
  const ANCH = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'];
  function resize(b, w, h, anchor = 'tl') {
    if (!(w >= 1 && h >= 1 && w <= 4096 && h <= 4096)) throw new Error('Canvas width and height must each be between 1 and 4,096 pixels.');
    const o = mk(w, h), ox = /l/.test(anchor) ? 0 : /r/.test(anchor) ? w - b.w : Math.floor((w - b.w) / 2), oy = /t/.test(anchor) ? 0 : /b/.test(anchor) ? h - b.h : Math.floor((h - b.h) / 2);
    stampRegion(o, b, ox, oy, false); return o;
  }
  const u32 = (d, i) => ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;
  function palette(b, max = 64) {
    const m = new Map(); for (let i = 0; i < b.data.length; i += 4) { if (!b.data[i + 3]) continue; const k = u32(b.data, i); m.set(k, (m.get(k) || 0) + 1); }
    return [...m].sort((p, q) => q[1] - p[1] || p[0] - q[0]).slice(0, max).map(([k]) => [k >>> 24, (k >> 16) & 255, (k >> 8) & 255, k & 255]);
  }
  const hex2 = n => n.toString(16).padStart(2, '0');
  const toHex = (c, withA) => '#' + hex2(c[0]) + hex2(c[1]) + hex2(c[2]) + (withA ? hex2(c[3]) : '');
  function parseHex(s) { s = String(s).trim().replace(/^#/, ''); if (/^[0-9a-f]{3}$/i.test(s)) s = s.replace(/./g, '$&$&'); if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return null; return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16)).concat([s.length === 8 ? parseInt(s.slice(6, 8), 16) : 255]); }

  class History { // snapshots of the bitmap BEFORE each change
    constructor(cap = 100, maxBytes = 48e6) { this.cap = cap; this.maxBytes = maxBytes; this.u = []; this.r = []; }
    _trim(a) { const bytes = () => a.reduce((s, b) => s + b.data.length, 0); while (a.length > this.cap || (a.length > 1 && bytes() > this.maxBytes)) a.shift(); }
    push(before) { this.u.push(before); this.r.length = 0; this._trim(this.u); }
    undo(cur) { const p = this.u.pop(); if (!p) return null; this.r.push(clone(cur)); this._trim(this.r); return p; }
    redo(cur) { const p = this.r.pop(); if (!p) return null; this.u.push(clone(cur)); this._trim(this.u); return p; }
    get canUndo() { return this.u.length > 0; } get canRedo() { return this.r.length > 0; }
  }

  const core = { isPng, pngDecode, pngEncode, crc32, mk, clone, same, getPx, setPx, stamp, line, rect, floodFill, getRegion, clearRegion, stampRegion, flip, resize, palette, toHex, parseHex, clipRect, History, ANCH };

  // ================= UI =================
  async function decodeAny(u8) {
    try { return await pngDecode(u8); } catch (e) {
      if (typeof createImageBitmap === 'undefined') throw e;
      const bmp = await createImageBitmap(new Blob([u8], { type: 'image/png' })), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0); const id = g.getImageData(0, 0, c.width, c.height);
      return { w: c.width, h: c.height, data: id.data, approx: true, why: e.message };
    }
  }
  const TOOLS = [['pencil', 'Pencil', 'P'], ['eraser', 'Eraser', 'E'], ['picker', 'Eyedropper', 'I'], ['fill', 'Fill', 'F'], ['line', 'Line', 'L'], ['rect', 'Rectangle', 'R'], ['select', 'Select', 'M']];
  const ZOOMS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32];

  async function mount(host, o) {
    const doc = host.ownerDocument, lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
    const toast = o.toast || (() => {});
    let bm = await decodeAny(o.bytes); bm = { w: bm.w, h: bm.h, data: bm.data instanceof Uint8ClampedArray ? bm.data : new Uint8ClampedArray(bm.data), approx: bm.approx, why: bm.why };
    const approx = bm.approx; delete bm.approx; delete bm.why;
    let orig = null; try { const d = await decodeAny(o.original || o.bytes); orig = { w: d.w, h: d.h, data: new Uint8ClampedArray(d.data) }; } catch {}
    const S = { tool: 'pencil', size: 1, filled: false, zoom: 1, grid: true, col: lsGet('habboHook.img.col', [0, 0, 0, 255]), recent: lsGet('habboHook.img.recent', []), sel: null, clip: null, hist: new History(), dirty: false, saved: clone(bm), drag: null };
    S.zoom = Math.max(1, Math.min(32, ZOOMS.filter(z => z * Math.max(bm.w, bm.h) <= 520).pop() || 1));
    host.innerHTML = `
<div class="ie" tabindex="0">
  <div class="cp ie-top"><b class="ie-name"></b><span class="out ie-ed"></span><span class="legend ie-info"></span><span class="sp"></span>
    <button data-a="save" class="go" title="Save this image; changes take effect after reloading the client.">Save to edits</button><button data-a="revert" title="Discard this edit and restore the original image.">Revert to original</button>
    <button data-a="replace" title="Replace this image with a PNG file.">Replace PNG…</button><button data-a="export">Export PNG</button><button data-a="import" title="Load a PNG file into the editor.">Import PNG to editor</button>
    <input type="file" class="ie-f1" accept="image/png" style="display:none"><input type="file" class="ie-f2" accept="image/png" style="display:none"></div>
  <div class="cp ie-tools">${TOOLS.map(([k, n, h]) => `<button data-t="${k}" title="${n} (${h})">${n}</button>`).join('')}
    <span class="legend">size</span>${[1, 2, 3].map(n => `<button data-s="${n}" title="Brush size ${n} (${n})">${n}</button>`).join('')}
    <label class="c"><input type="checkbox" class="ie-fill">filled</label><span class="ie-sep"></span>
    <button data-a="fliph" title="Flip horizontally (selection, or whole image)">Flip H</button><button data-a="flipv" title="Flip vertically">Flip V</button>
    <button data-a="copy" title="Copy selection (Ctrl+C)">Copy</button><button data-a="cut" title="Cut (Ctrl+X)">Cut</button><button data-a="paste" title="Paste (Ctrl+V)">Paste</button><button data-a="del" title="Delete selection to transparent (Del)">Delete</button><button data-a="desel" title="Deselect (Esc)">Deselect</button><span class="ie-sep"></span>
    <button data-a="undo" title="Undo (Ctrl+Z)">Undo</button><button data-a="redo" title="Redo (Ctrl+Y)">Redo</button><button data-a="resz" title="Resize / crop canvas">Resize…</button><span class="ie-sep"></span>
    <label class="c">zoom <select class="ie-zoom">${ZOOMS.map(z => `<option value="${z}">${z}x</option>`).join('')}</select></label><label class="c"><input type="checkbox" class="ie-grid-t">grid</label></div>
  <div class="cp ie-rs" style="display:none"><span>canvas</span><input type="text" class="ie-rw" size="4"><span>×</span><input type="text" class="ie-rh" size="4"><span>anchor</span><select class="ie-ra">${ANCH.map(a => `<option${a === 'tl' ? ' selected' : ''}>${a}</option>`).join('')}</select><button data-a="rsok">Apply</button><button data-a="rscancel">Cancel</button><span class="legend">Larger sizes add transparent space; smaller sizes crop. Avoid resizing Habbo skin sheets.</span></div>
  <div class="ie-main">
    <div class="ie-view"><div class="ie-wrap"><canvas class="ie-cv"></canvas><div class="ie-gridov"></div><div class="ie-selov"></div></div></div>
    <div class="ie-side">
      <div class="sec">colour</div>
      <div class="cp"><span class="ie-sw"><i class="ie-swi"></i></span><input type="color" class="ie-cc"><input type="text" class="ie-hex" size="9" title="#rrggbb or #rrggbbaa"></div>
      <div class="cp"><span class="legend">alpha</span><input type="range" class="ie-a" min="0" max="255"><input type="text" class="ie-an" size="3"></div>
      <div class="sec">palette (from image)</div><div class="ie-pal ie-sws"></div>
      <div class="sec">recent</div><div class="ie-rec ie-sws"></div>
      <div class="sec">original · current (1x)</div>
      <div class="ie-prevs"><div class="ie-pv"><canvas class="ie-oc"></canvas></div><div class="ie-pv"><canvas class="ie-cc1"></canvas></div></div>
    </div>
  </div>
  <div class="note ie-status"></div>
</div>`;
    const q = s => host.querySelector(s), qa = s => [...host.querySelectorAll(s)];
    const rootEl = q('.ie'), cv = q('.ie-cv'), wrap = q('.ie-wrap'), view = q('.ie-view'), selov = q('.ie-selov'), gridov = q('.ie-gridov'), st = q('.ie-status');
    q('.ie-name').textContent = o.name; const setEdited = v => { q('.ie-ed').textContent = v ? 'edited' : ''; }; setEdited(!!o.edited);
    // events must never reach the game
    for (const ev of ['keydown', 'keyup', 'keypress']) rootEl.addEventListener(ev, e => e.stopPropagation());

    const rgbaStr = c => `rgba(${c[0]},${c[1]},${c[2]},${(c[3] / 255).toFixed(3)})`, CHK = 'repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/8px 8px', bgOf = c => `linear-gradient(${rgbaStr(c)},${rgbaStr(c)}),${CHK}`;
    function drawTo(canvas, b) { canvas.width = b.w; canvas.height = b.h; canvas.getContext('2d').putImageData(new ImageData(b.data, b.w, b.h), 0, 0); }
    function layout() {
      cv.style.width = bm.w * S.zoom + 'px'; cv.style.height = bm.h * S.zoom + 'px'; wrap.style.width = bm.w * S.zoom + 'px'; wrap.style.height = bm.h * S.zoom + 'px';
      const g = S.grid && S.zoom >= 4; gridov.style.display = g ? 'block' : 'none'; gridov.style.backgroundSize = `${S.zoom}px ${S.zoom}px`;
      q('.ie-zoom').value = S.zoom; q('.ie-grid-t').checked = S.grid; q('.ie-grid-t').disabled = false;
      q('.ie-info').textContent = `${bm.w}×${bm.h}px · RGBA${approx ? ' · approximate preview; some colors or transparency may shift' : ''}`;
    }
    function paintSel() {
      const s = S.sel; if (!s) { selov.style.display = 'none'; return; }
      selov.style.display = 'block'; Object.assign(selov.style, { left: s.x * S.zoom + 'px', top: s.y * S.zoom + 'px', width: s.w * S.zoom + 'px', height: s.h * S.zoom + 'px' });
    }
    let palT = 0;
    function refreshPalette() {
      const sw = (c, i, k) => `<i class="ie-s" data-${k}="${i}" title="${toHex(c, true)}" style="background:${bgOf(c)}"></i>`;
      q('.ie-pal').innerHTML = palette(bm, 48).map((c, i, a) => sw(c, i, 'p')).join('') || '<span class="legend">(empty)</span>';
      q('.ie-rec').innerHTML = S.recent.map((c, i) => sw(c, i, 'r')).join('') || '<span class="legend">(none yet)</span>';
    }
    function refresh(full = true) {
      drawTo(cv, bm); drawTo(q('.ie-cc1'), bm); if (full) { layout(); }
      paintSel(); S.dirty = !same(bm, S.saved);
      q('[data-a=undo]').disabled = !S.hist.canUndo; q('[data-a=redo]').disabled = !S.hist.canRedo;
      for (const b of qa('[data-t]')) b.classList.toggle('on', b.dataset.t === S.tool);
      for (const b of qa('[data-s]')) b.classList.toggle('on', +b.dataset.s === S.size);
      q('.ie-fill').checked = S.filled; q('.ie-fill').disabled = !(S.tool === 'rect');
      clearTimeout(palT); palT = setTimeout(refreshPalette, 60); status();
    }
    function status(extra = '') {
      st.textContent = `${S.tool}${S.tool === 'pencil' || S.tool === 'eraser' || S.tool === 'line' || S.tool === 'rect' ? ' ' + S.size + 'px' : ''} · ${S.sel ? `selection ${S.sel.w}×${S.sel.h} at ${S.sel.x},${S.sel.y}` : 'no selection'} · ${S.dirty ? 'UNSAVED changes' : 'saved'}${approx ? ' · preview may be approximate' : ''}${extra ? ' · ' + extra : ''}`;
    }
    function setColour(c, remember) {
      S.col = [c[0], c[1], c[2], c[3]]; const h = toHex(S.col);
      q('.ie-hex').value = toHex(S.col, S.col[3] !== 255); q('.ie-cc').value = h; q('.ie-a').value = S.col[3]; q('.ie-an').value = S.col[3]; q('.ie-swi').style.background = bgOf(S.col);
      try { localStorage.setItem('habboHook.img.col', JSON.stringify(S.col)); } catch {}
      if (remember) { const k = toHex(S.col, true); S.recent = [S.col.slice(), ...S.recent.filter(r => toHex(r, true) !== k)].slice(0, 14); try { localStorage.setItem('habboHook.img.recent', JSON.stringify(S.recent)); } catch {} refreshPalette(); }
    }
    // ----- history -----
    const begin = () => { const b = clone(bm); b.sel = S.sel ? { ...S.sel } : null; return b; };
    function commit(before, remember) { if (same(before, bm)) { refresh(false); return false; } S.hist.push(before); if (remember) setColour(S.col, true); refresh(bm.w !== before.w); return true; }
    function swap(p) { bm = { w: p.w, h: p.h, data: p.data }; S.sel = p.sel ? clipRect(bm, p.sel) : null; refresh(); }
    function undo() { bm.sel = S.sel ? { ...S.sel } : null; const p = S.hist.undo(bm); delete bm.sel; if (!p) return; swap(p); }
    function redo() { bm.sel = S.sel ? { ...S.sel } : null; const p = S.hist.redo(bm); delete bm.sel; if (!p) return; swap(p); }
    // ----- operations (all undoable) -----
    const op = (fn, remember) => { const b = begin(); fn(); return commit(b, remember); };
    const desel = () => { S.sel = null; paintSel(); status(); };
    function doCopy() { if (!S.sel) return toast('Select an area first'); S.clip = getRegion(bm, S.sel); toast(`Copied ${S.clip.w}×${S.clip.h}`); }
    function doDelete() { if (!S.sel) return; op(() => clearRegion(bm, S.sel)); }
    function doPaste() {
      if (!S.clip) return toast('Nothing copied yet');
      const x = S.sel ? S.sel.x : Math.min(bm.w - 1, Math.floor(view.scrollLeft / S.zoom)), y = S.sel ? S.sel.y : Math.min(bm.h - 1, Math.floor(view.scrollTop / S.zoom));
      op(() => stampRegion(bm, S.clip, x, y)); S.sel = clipRect(bm, { x, y, w: S.clip.w, h: S.clip.h }); S.tool = 'select'; refresh(false);
    }
    function doFlip(axis) { op(() => flip(bm, S.sel, axis)); }
    function showResize(on) { q('.ie-rs').style.display = on ? 'flex' : 'none'; if (on) { q('.ie-rw').value = bm.w; q('.ie-rh').value = bm.h; } }
    function doResize() {
      const w = parseInt(q('.ie-rw').value, 10), h = parseInt(q('.ie-rh').value, 10);
      try { const b = begin(); bm = resize(bm, w, h, q('.ie-ra').value); S.hist.push(b); S.sel = null; showResize(false); refresh(); } catch (e) { toast('Resize: ' + e.message); }
    }
    async function loadPng(u8, why) {
      const d = await decodeAny(u8); const b = begin(); bm = { w: d.w, h: d.h, data: new Uint8ClampedArray(d.data) }; S.hist.push(b); S.sel = null;
      S.zoom = ZOOMS.filter(z => z * Math.max(bm.w, bm.h) <= 520).pop() || 1; refresh(); toast(`${why}: ${bm.w}×${bm.h}${d.approx ? ' (preview may be approximate)' : ''}`);
    }
    async function save() { const png = await pngEncode(bm); await o.onSave(png); S.saved = clone(bm); S.dirty = false; status('Saved'); return png; }

    // ----- pointer -----
    const pos = e => { const r = cv.getBoundingClientRect(); return [Math.floor((e.clientX - r.left) / S.zoom), Math.floor((e.clientY - r.top) / S.zoom)]; };
    const inSel = (x, y) => S.sel && x >= S.sel.x && y >= S.sel.y && x < S.sel.x + S.sel.w && y < S.sel.y + S.sel.h;
    const painter = () => S.tool === 'eraser' ? (x, y) => stamp(bm, x, y, S.size, [0, 0, 0, 0]) : (x, y) => stamp(bm, x, y, S.size, S.col);
    wrap.addEventListener('contextmenu', e => e.preventDefault());
    wrap.addEventListener('pointerdown', e => {
      if (e.button !== 0) return; rootEl.focus({ preventScroll: true }); wrap.setPointerCapture(e.pointerId);
      const [x, y] = pos(e), t = S.tool; if (!inb(bm, x, y) && t !== 'select') return;
      const before = begin();
      if (t === 'pencil' || t === 'eraser') { S.drag = { t, before, last: [x, y] }; painter()(x, y); refresh(false); }
      else if (t === 'picker') { if (inb(bm, x, y)) { setColour(getPx(bm, x, y), false); status(`picked ${toHex(S.col, true)}`); } }
      else if (t === 'fill') { const n = floodFill(bm, x, y, S.col); if (n) { S.hist.push(before); setColour(S.col, true); refresh(false); status(`filled ${n}px`); } }
      else if (t === 'line' || t === 'rect') { S.drag = { t, before, start: [x, y] }; }
      else if (t === 'select') {
        if (inSel(x, y)) {
          const copy = e.ctrlKey || e.altKey, fl = getRegion(bm, S.sel); if (!copy) clearRegion(bm, S.sel);
          S.drag = { t: 'move', before, fl, base: bm.data.slice(), grab: [x - S.sel.x, y - S.sel.y], orig: { ...S.sel } };
        } else S.drag = { t: 'sel', start: [Math.max(0, Math.min(bm.w - 1, x)), Math.max(0, Math.min(bm.h - 1, y))] };
      }
    });
    wrap.addEventListener('pointermove', e => {
      const [x, y] = pos(e), d = S.drag;
      if (inb(bm, x, y)) status(`${x},${y} ${toHex(getPx(bm, x, y), true)}`);
      if (!d) return;
      if (d.t === 'pencil' || d.t === 'eraser') { const p = painter(); line(d.last[0], d.last[1], x, y, p); d.last = [x, y]; refresh(false); }
      else if (d.t === 'line' || d.t === 'rect') {
        bm.data.set(d.before.data); const p = (d.t === 'line') ? painter() : painter(), pl = (px, py) => stamp(bm, px, py, S.size, S.tool === 'eraser' ? [0, 0, 0, 0] : S.col);
        if (d.t === 'line') line(d.start[0], d.start[1], x, y, pl); else rect(d.start[0], d.start[1], x, y, pl, S.filled); refresh(false);
      } else if (d.t === 'sel') {
        const cx = Math.max(0, Math.min(bm.w - 1, x)), cy = Math.max(0, Math.min(bm.h - 1, y)); S.sel = { x: Math.min(d.start[0], cx), y: Math.min(d.start[1], cy), w: Math.abs(cx - d.start[0]) + 1, h: Math.abs(cy - d.start[1]) + 1 }; d.moved = true; paintSel(); status();
      } else if (d.t === 'move') {
        const nx = x - d.grab[0], ny = y - d.grab[1]; bm.data.set(d.base); stampRegion(bm, d.fl, nx, ny); S.sel = { x: nx, y: ny, w: d.fl.w, h: d.fl.h }; d.moved = true; refresh(false);
      }
    });
    const up = () => {
      const d = S.drag; if (!d) return; S.drag = null;
      if (d.t === 'sel') { if (!d.moved) S.sel = null; paintSel(); status(); return; }
      if (d.t === 'move') { if (!d.moved) { bm.data.set(d.before.data); } commit(d.before, false); if (S.sel) S.sel = clipRect(bm, S.sel) || null; refresh(false); return; }
      commit(d.before, true);
    };
    wrap.addEventListener('pointerup', up); wrap.addEventListener('pointercancel', up);

    // ----- keyboard (scoped to this editor; never reaches the game) -----
    const KEYT = { p: 'pencil', e: 'eraser', i: 'picker', f: 'fill', l: 'line', r: 'rect', m: 'select' };
    rootEl.addEventListener('keydown', e => {
      const tg = e.target; if (tg && /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName) && tg.type !== 'checkbox' && tg.type !== 'range') return;
      const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey; let used = true;
      if (c && k === 'z' && !e.shiftKey) undo(); else if (c && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
      else if (c && k === 'c') doCopy(); else if (c && k === 'x') { doCopy(); doDelete(); } else if (c && k === 'v') doPaste(); else if (c && k === 's') save().catch(err => toast('Save failed: ' + err.message)); else if (c && k === 'a') { S.sel = { x: 0, y: 0, w: bm.w, h: bm.h }; S.tool = 'select'; refresh(false); }
      else if (c || e.altKey) used = false;
      else if (k === 'delete' || k === 'backspace') doDelete(); else if (k === 'escape') desel();
      else if (KEYT[k]) { S.tool = KEYT[k]; refresh(false); } else if (k === '1' || k === '2' || k === '3') { S.size = +k; refresh(false); }
      else if (k === 'g') { S.grid = !S.grid; layout(); } else if (k === '+' || k === '=') zoomBy(1); else if (k === '-' || k === '_') zoomBy(-1);
      else used = false;
      if (used) e.preventDefault();
    });
    function zoomBy(d) { const i = ZOOMS.indexOf(S.zoom), z = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + d))]; S.zoom = z; layout(); paintSel(); }

    // ----- controls -----
    rootEl.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || !rootEl.contains(b)) return;
      if (b.dataset.t) { S.tool = b.dataset.t; refresh(false); return; } if (b.dataset.s) { S.size = +b.dataset.s; refresh(false); return; }
      const a = b.dataset.a; if (!a) return;
      try {
        if (a === 'save') { await save(); toast(`Saved ${o.name} to your edits (applies on next client load)`); }
        else if (a === 'revert') await o.onRevert();
        else if (a === 'replace') q('.ie-f1').click(); else if (a === 'import') q('.ie-f2').click();
        else if (a === 'export') (o.download || (() => {}))(o.name.replace(/[^\w.-]+/g, '_') + '.png', await pngEncode(bm));
        else if (a === 'undo') undo(); else if (a === 'redo') redo(); else if (a === 'fliph') doFlip('h'); else if (a === 'flipv') doFlip('v');
        else if (a === 'copy') doCopy(); else if (a === 'cut') { doCopy(); doDelete(); } else if (a === 'paste') doPaste(); else if (a === 'del') doDelete(); else if (a === 'desel') desel();
        else if (a === 'resz') showResize(q('.ie-rs').style.display === 'none'); else if (a === 'rsok') doResize(); else if (a === 'rscancel') showResize(false);
      } catch (err) { toast(`${a} failed: ${err.message}`); }
      rootEl.focus({ preventScroll: true });
    });
    q('.ie-f1').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const u8 = new Uint8Array(await f.arrayBuffer()); if (!isPng(u8)) return toast('not a PNG'); try { await o.onReplace(u8); } catch (err) { toast('Replace failed: ' + err.message); } };
    q('.ie-f2').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const u8 = new Uint8Array(await f.arrayBuffer()); if (!isPng(u8)) return toast('not a PNG'); try { await loadPng(u8, 'Imported'); } catch (err) { toast('Import failed: ' + err.message); } };
    q('.ie-zoom').onchange = e => { S.zoom = +e.target.value; layout(); paintSel(); };
    q('.ie-grid-t').onchange = e => { S.grid = e.target.checked; layout(); };
    q('.ie-fill').onchange = e => { S.filled = e.target.checked; };
    q('.ie-hex').onchange = e => { const c = parseHex(e.target.value); if (c) setColour(c, true); else setColour(S.col, false); };
    q('.ie-cc').oninput = e => { const c = parseHex(e.target.value); if (c) setColour([c[0], c[1], c[2], S.col[3]], false); };
    q('.ie-cc').onchange = () => setColour(S.col, true);
    q('.ie-a').oninput = e => setColour([S.col[0], S.col[1], S.col[2], +e.target.value], false);
    q('.ie-a').onchange = () => setColour(S.col, true);
    q('.ie-an').onchange = e => { const v = Math.max(0, Math.min(255, parseInt(e.target.value, 10) || 0)); setColour([S.col[0], S.col[1], S.col[2], v], true); };
    rootEl.addEventListener('click', e => { const s = e.target.closest('.ie-s'); if (!s) return; const c = s.dataset.p != null ? palette(bm, 48)[+s.dataset.p] : S.recent[+s.dataset.r]; if (c) setColour(c, false); });

    if (orig) drawTo(q('.ie-oc'), orig);
    setColour(S.col, false); layout(); refresh(true); refreshPalette();
    const api = {
      get bitmap() { return bm; }, get state() { return S; }, dirty: () => !same(bm, S.saved), undo, redo, save, setTool: t => { S.tool = t; refresh(false); }, setColour, doCopy, doPaste, doDelete, flip: doFlip, loadPng,
      select: r => { S.sel = r && clipRect(bm, r); S.tool = 'select'; refresh(false); }, resize: (w, h, a) => { const b = begin(); bm = resize(bm, w, h, a || 'tl'); S.hist.push(b); S.sel = null; refresh(); },
      encode: () => pngEncode(bm), setEdited, destroy() { clearTimeout(palT); host.innerHTML = ''; }, root: rootEl,
    };
    return api;
  }

  const api = { ...core, mount, decodeAny };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboImgEdit = api;
})();
