// Sprite sheet editor: splits any pet / furni sheet into parts using the pack's own asset + visualization data.
(() => {
  const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
  const getK = (o, k) => (o ? (o[k] !== undefined ? o[k] : o[String(k)]) : undefined);

  // ================= Parser (pure; no DOM) =================
  /** `<lib>_<size>_<layer>_<dir>_<frame>[_<part>][@variant]` or `<lib>_icon_<layer>`. Returns null when it does not fit. */
  function parseAssetName(lib, name) {
    let rest = null;
    if (lib && name.startsWith(lib + '_')) rest = name.slice(lib.length + 1);
    else {
      const m = /^(.+?)_(\d+|icon)_([a-z]+)(?:_|@|$)/.exec(name);
      if (!m) return null;
      rest = name.slice(m[1].length + 1);
    }
    let variant = null;
    const at = rest.indexOf('@');
    if (at >= 0) { variant = rest.slice(at + 1); rest = rest.slice(0, at); }
    const t = rest.split('_');
    const size = t[0] === 'icon' ? 1 : (/^\d+$/.test(t[0]) ? +t[0] : null);
    if (size == null || !/^[a-z]+$/.test(t[1] || '')) return null;
    const nums = t.slice(2);
    if (nums.some(n => !/^\d+$/.test(n)) || nums.length > 3) return null;
    if (nums[0] != null && +nums[0] > 15) return null; // directions are 0-7 (or a few extras); anything bigger is not a direction
    return {
      size, letter: t[1],
      dir: nums[0] != null ? +nums[0] : null,
      frame: nums[1] != null ? +nums[1] : null,
      part: nums[2] != null ? +nums[2] : null,
      variant,
    };
  }

  function listOf(v) { return Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []); }

  /** Animation lookup for one visualization: which animations use (layer, frame), plus posture / gesture names. */
  function animIndex(vis) {
    const use = new Map();
    const anims = (vis && vis.animations) || {};
    for (const [aid, anim] of Object.entries(anims)) {
      for (const [lid, lay] of Object.entries((anim && anim.layers) || {})) {
        for (const seq of listOf(lay && lay.frameSequences)) {
          for (const fr of listOf(seq && seq.frames)) {
            if (!fr) continue;
            const key = lid + ':' + (fr.id != null ? +fr.id : 0);
            const arr = use.get(key) || [];
            if (!arr.includes(+aid)) arr.push(+aid);
            use.set(key, arr);
          }
        }
      }
    }
    const names = new Map(), order = new Map();
    let n = 0;
    const add = (list, kind) => {
      for (const p of listOf(list)) {
        if (!p || p.animationId == null || p.id == null) continue;
        const aid = +p.animationId;
        if (!names.has(aid)) { names.set(aid, { kind, id: String(p.id) }); order.set(aid, n++); }
      }
    };
    const post = vis && vis.postures, gest = vis && vis.gestures;
    add(post && (post.postures || post), 'posture');
    add(gest && (gest.gestures || gest), 'gesture');
    for (const aid of Object.keys(anims).map(Number).sort((a, b) => a - b)) if (!order.has(aid)) order.set(aid, 1000 + aid);
    return { use, names, order, has: aid => Object.prototype.hasOwnProperty.call(anims, aid) || Object.prototype.hasOwnProperty.call(anims, String(aid)) };
  }

  function animLabel(ix, aid) {
    const nm = ix.names.get(aid);
    if (!nm) return 'anim ' + aid;
    return nm.kind === 'gesture' ? 'gesture ' + nm.id : nm.id;
  }

  function layerInfo(vis, json, letter, flags) {
    if (letter === 'sd') return { id: 'sd', layerId: null, label: 'shadow', tag: null, palette: false, tint: false, ink: null };
    const layerId = letter.length === 1 ? LETTERS.indexOf(letter) : null;
    const L = (layerId != null && getK(vis && vis.layers, layerId)) || {};
    let tint = false;
    for (const c of Object.values((vis && vis.colors) || {})) if (c && c.layers && getK(c.layers, layerId)) { tint = true; break; }
    const palette = !!(flags && flags.palette);
    const tag = L.tag || null, ink = L.ink || null;
    const bits = ['layer ' + letter];
    if (tag) bits.push(tag);
    if (palette) bits.push('palette');
    if (tint) bits.push('tint');
    if (ink) bits.push(String(ink).toLowerCase());
    return { id: letter, layerId, label: bits.join(' · '), tag, palette, tint, ink };
  }

  const sizeLabel = s => (s === 1 ? 'icon' : String(s));

  /**
   * Build Size → Layer → Direction → Animation groups. Each piece is one real rect on the sheet;
   * alias assets (source / flipH) are listed on their source piece and as pointer rows in their own slot.
   */
  function buildTree(json) {
    const lib = (json && json.name) || '';
    const assets = (json && json.assets) || {};
    const frames = (json && json.spritesheet && json.spritesheet.frames) || {};
    const frameOf = name => frames[lib + '_' + name] || frames[name] || null;
    const frameKeyOf = name => (frames[lib + '_' + name] ? lib + '_' + name : (frames[name] ? name : null));
    // Follow source links to the asset that owns an image. A self-link or a loop means the asset owns its own image.
    const resolveRoot = name => {
      let cur = name, flipH = false, flipV = false;
      const seen = new Set([name]);
      for (let i = 0; i < 32; i++) {
        const a = assets[cur];
        if (!a || !a.source || !assets[a.source] || seen.has(a.source)) break;
        flipH = flipH !== !!a.flipH; flipV = flipV !== !!a.flipV;
        cur = a.source; seen.add(cur);
      }
      return { name: cur, flipH, flipV };
    };
    const pieces = new Map(), aliases = [], other = [];
    const byRect = new Map();
    let missing = 0;
    for (const name of Object.keys(assets)) {
      const a = assets[name] || {};
      if (resolveRoot(name).name !== name) { aliases.push(name); continue; }
      const fk = frameKeyOf(name);
      const fr = fk && frames[fk];
      if (!fr) { missing++; continue; }
      const f = fr.frame || fr;
      const rect = { x: f.x | 0, y: f.y | 0, w: f.w | 0, h: f.h | 0 };
      const rk = `${rect.x},${rect.y},${rect.w},${rect.h}`;
      const p = { name, frameKey: fk, rect, rotated: !!fr.rotated, parsed: parseAssetName(lib, name), usesPalette: !!a.usesPalette, aliases: [], twins: [] };
      if (byRect.has(rk)) { byRect.get(rk).twins.push(name); continue; }
      byRect.set(rk, p);
      pieces.set(name, p);
    }
    for (const name of aliases) {
      const root = resolveRoot(name);
      const src = pieces.get(root.name) || (byRect.size && [...pieces.values()].find(p => p.twins.includes(root.name)));
      if (!src) { missing++; continue; }
      src.aliases.push({ name, flipH: root.flipH, flipV: root.flipV, parsed: parseAssetName(lib, name) });
      if (assets[name].usesPalette) src.usesPalette = true;
    }
    // Sheet frames no asset points at.
    const used = new Set([...pieces.values()].map(p => p.frameKey));
    for (const p of pieces.values()) for (const t of p.twins) { const k = frameKeyOf(t); if (k) used.add(k); }
    for (const [fk, fr] of Object.entries(frames)) {
      if (used.has(fk)) continue;
      const f = fr.frame || fr;
      const bare = lib && fk.startsWith(lib + '_') ? fk.slice(lib.length + 1) : fk;
      const p = { name: fk, frameKey: fk, rect: { x: f.x | 0, y: f.y | 0, w: f.w | 0, h: f.h | 0 }, rotated: !!fr.rotated, parsed: parseAssetName(lib, bare), usesPalette: false, aliases: [], twins: [], unreferenced: true };
      pieces.set(fk, p);
    }

    // Palette flags per size+letter.
    const palFlag = new Map();
    for (const p of pieces.values()) if (p.parsed && p.usesPalette) palFlag.set(p.parsed.size + '|' + p.parsed.letter, true);

    const visBySize = new Map();
    for (const v of listOf(json && json.visualizations)) if (v && v.size != null) visBySize.set(+v.size, v);
    const ixBySize = new Map();
    const ixFor = size => { if (!ixBySize.has(size)) ixBySize.set(size, animIndex(visBySize.get(size))); return ixBySize.get(size); };

    const root = { kind: 'root', key: 'root', label: lib, children: new Map() };
    const otherNode = { kind: 'group', key: 'other', label: 'Other', children: null, items: [] };
    const child = (node, key, make) => { let c = node.children.get(key); if (!c) { c = make(); c.children = c.children === null ? null : new Map(); c.items = []; node.children.set(key, c); } return c; };

    const place = (p, parsed, isAlias, aliasInfo) => {
      const { size, letter } = parsed;
      const vis = visBySize.get(size);
      const sNode = child(root, 's' + size, () => ({ kind: 'size', key: 's' + size, size, label: sizeLabel(size), order: size === 1 ? 9999 : -size }));
      const li = layerInfo(vis, json, letter, { palette: palFlag.get(size + '|' + letter) });
      const lNode = child(sNode, 'l' + letter, () => ({ kind: 'layer', key: sNode.key + '|l' + letter, letter, info: li, label: li.label, order: letter === 'sd' ? 999 : (li.layerId != null ? li.layerId : 500) }));
      if (size === 1 || parsed.dir == null) { lNode.items.push(isAlias ? { alias: aliasInfo, of: p } : { piece: p }); return; }
      const dNode = child(lNode, 'd' + parsed.dir, () => ({ kind: 'dir', key: lNode.key + '|d' + parsed.dir, dir: parsed.dir, label: 'dir ' + parsed.dir, order: parsed.dir }));
      const ix = ixFor(size);
      const frame = parsed.frame != null ? parsed.frame : 0;
      let anims = (li.layerId != null && ix.use.get(li.layerId + ':' + frame)) || [];
      if (!anims.length) {
        const guess = Math.floor(frame / 100);
        if (frame >= 100 && (ix.names.has(guess) || ix.has(guess))) anims = [guess];
      }
      anims = anims.slice().sort((a, b) => (ix.order.get(a) ?? 1e6 + a) - (ix.order.get(b) ?? 1e6 + b));
      let gKey, gLabel, gOrder;
      if (anims.length) { gKey = 'a' + anims[0]; gLabel = animLabel(ix, anims[0]); gOrder = ix.order.get(anims[0]) ?? 1e6 + anims[0]; }
      else if (frame === 0) { gKey = 'base'; gLabel = 'base'; gOrder = -1; }
      else { gKey = 'unused'; gLabel = 'not in an animation'; gOrder = 1e9; }
      const gNode = child(dNode, gKey, () => ({ kind: 'anim', key: dNode.key + '|' + gKey, animId: anims.length ? anims[0] : (frame === 0 ? 0 : null), label: gLabel, order: gOrder, children: null }));
      const also = anims.slice(1).map(a => animLabel(ix, a));
      if (isAlias) gNode.items.push({ alias: aliasInfo, of: p });
      else { if (also.length) p.alsoIn = also; gNode.items.push({ piece: p }); }
    };

    for (const p of pieces.values()) {
      if (p.parsed) place(p, p.parsed, false);
      else otherNode.items.push({ piece: p });
      for (const al of p.aliases) if (al.parsed) place(p, al.parsed, true, al);
    }
    if (otherNode.items.length) root.children.set('other', Object.assign(otherNode, { order: 1e9 }));

    // Maps → sorted arrays; each node gets a flat piece list.
    const finish = node => {
      if (node.children) {
        node.kids = [...node.children.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.label).localeCompare(String(b.label)));
        node.kids.forEach(finish);
      } else node.kids = [];
      const seen = new Set(), list = [];
      const take = p => { if (!seen.has(p.name)) { seen.add(p.name); list.push(p); } };
      for (const it of node.items || []) if (it.piece) take(it.piece);
      for (const k of node.kids) for (const p of k.pieces) take(p);
      node.pieces = list;
      node.aliasCount = (node.items || []).filter(it => it.alias).length + node.kids.reduce((a, k) => a + k.aliasCount, 0);
      (node.items || []).sort((a, b) => {
        const pa = a.piece ? a.piece.parsed : a.alias.parsed, pb = b.piece ? b.piece.parsed : b.alias.parsed;
        return ((pa && pa.frame) || 0) - ((pb && pb.frame) || 0) || ((pa && pa.part) || 0) - ((pb && pb.part) || 0) || (a.alias ? 1 : 0) - (b.alias ? 1 : 0);
      });
      delete node.children;
    };
    finish(root);
    return {
      lib, root, pieces, missing,
      counts: {
        pieces: pieces.size,
        aliases: aliases.length,
        other: otherNode.items.length,
        sizes: root.kids.filter(k => k.kind === 'size').map(s => ({ size: s.label, layers: s.kids.length, pieces: s.pieces.length })),
      },
    };
  }

  function pieceLabel(p, alias) {
    const pr = alias ? alias.parsed : p.parsed;
    if (!pr) return p.name;
    const bits = [];
    if (pr.frame != null) bits.push('frame ' + pr.frame);
    else if (pr.size === 1) bits.push('icon');
    if (pr.part != null) bits.push('part ' + pr.part);
    if (pr.variant) bits.push('@' + pr.variant);
    if (p.unreferenced) bits.push('no asset entry');
    return bits.join(' · ') || p.name;
  }

  const parser = { parseAssetName, animIndex, buildTree, pieceLabel };
  if (typeof document === 'undefined') { if (typeof module !== 'undefined') module.exports = parser; return; }

  // ================= UI =================
  const CSS = `
.se{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;width:100%;overflow:hidden;outline:none}
.se-main{display:flex;flex:1;min-height:0;gap:6px;overflow:hidden}
.se-tree{flex:0 0 230px;width:230px;overflow:auto;border:1px solid var(--line);background:var(--bg2);font-size:11px}
.se-row{display:flex;align-items:center;gap:4px;padding:1px 4px;cursor:pointer;white-space:nowrap;min-height:18px}
.se-row:hover{background:var(--hov)}.se-row.sel{background:var(--sel)}
.se-row .cr{width:10px;flex:0 0 10px;color:var(--mut);text-align:center}
.se-row .n{color:var(--mut);margin-left:auto;padding-left:6px;font-size:10px}
.se-row.al{color:var(--mut);font-style:italic}
.se-th{width:28px;height:28px;flex:0 0 28px;object-fit:contain;image-rendering:pixelated;background:repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/8px 8px}
.se-center{flex:1 1 0;min-width:0;display:flex;flex-direction:column;min-height:0}
.se-view{flex:1;overflow:auto;border:1px solid var(--line);background:var(--bg3);min-height:120px}
.se-wrap{position:relative;margin:6px;display:inline-block;background:repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/16px 16px;box-shadow:0 0 0 1px var(--line2)}
.se-cv{display:block;image-rendering:pixelated;cursor:crosshair}
.se-grid{display:flex;flex-wrap:wrap;gap:4px;padding:6px}
.se-cell{display:flex;flex-direction:column;align-items:center;gap:2px;padding:3px;border:1px solid var(--line);cursor:pointer;font-size:10px;max-width:92px}
.se-cell:hover{background:var(--hov)}.se-cell .se-th{width:64px;height:64px;flex-basis:64px}
.se-side{flex:0 0 176px;width:176px;overflow-y:auto;overflow-x:hidden}
.se-side canvas.pv{width:170px;height:150px;display:block;border:1px solid var(--line)}
.se-sws{display:flex;flex-wrap:wrap;gap:2px}
.se-sw{width:14px;height:14px;border:1px solid var(--line2);cursor:pointer;box-sizing:border-box}
.se-sw.on{outline:2px solid var(--acc)}
.se button.on{background:var(--sel)}
.se-xg{display:inline-flex}.se-xg button+button{margin-left:-1px}
.se-ft{display:flex;gap:4px;flex-wrap:wrap;padding:3px;border-bottom:1px solid var(--line)}
.se-ft select{max-width:100%}
`;
  const TOOLS = [['pencil', 'Pencil', 'P'], ['eraser', 'Eraser', 'E'], ['picker', 'Picker', 'I'], ['fill', 'Fill', 'F']];
  const ZOOMS = [1, 2, 3, 4, 6, 8, 12, 16, 24];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hex2 = n => n.toString(16).padStart(2, '0');
  const toHex = c => '#' + hex2(c[0]) + hex2(c[1]) + hex2(c[2]);
  const parseHex = s => { const m = /^#?([0-9a-f]{6})$/i.exec(String(s || '').trim()); if (!m) return null; const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

  async function mount(host, o) {
    const HB = globalThis.__habboHab, IE = globalThis.__habboImgEdit, SP = globalThis.__habboSpritePreview;
    const PP = globalThis.__habboPetPreview, IP = globalThis.__habboItemPreview;
    if (!HB || !IE || !SP) throw new Error('editor modules missing');
    const toast = o.toast || (() => {});
    const ask = o.ask || (async (t, m) => confirm(m));
    const hab = o.hab, edits = o.edits || {};
    const names = [...hab.files.keys()];
    const jsonName = names.find(n => /\.json$/i.test(n));
    if (!jsonName) throw new Error('no JSON in this pack');
    const bytesOf = async n => edits[n] || await HB.ensure(hab.files.get(n));
    const json = JSON.parse(new TextDecoder().decode(await bytesOf(jsonName)));
    const metaImg = json.spritesheet && json.spritesheet.meta && json.spritesheet.meta.image;
    const pngName = (metaImg && names.find(n => n === metaImg)) || names.find(n => /\.png$/i.test(n));
    if (!pngName) throw new Error('no sprite sheet in this pack');
    const dec = await IE.decodeAny(await bytesOf(pngName));
    if (dec.approx) toast('Sheet decoded approximately; colours may shift on save');
    const atlas = { w: dec.w, h: dec.h, data: dec.data instanceof Uint8ClampedArray ? dec.data : new Uint8ClampedArray(dec.data) };
    const tree = buildTree(json);
    const isPet = !!(SP.isPetPack && SP.isPetPack(json));

    // Preview pack: same files, edited palettes, live sheet.
    const pvFiles = new Map();
    for (const n of names) pvFiles.set(n, edits[n] ? HB.fromBytes(hab.files.get(n), edits[n]) : hab.files.get(n));
    const pvHab = { files: pvFiles, order: names.slice(), meta: hab.meta };
    if (SP.primePackMeta) SP.primePackMeta(pvHab, json, atlas, pngName);
    let palettes = null;
    try { const m = await SP.loadPackMeta(pvHab); palettes = m && m.palettes; } catch {}

    // Selected palette file (from the Hab tab). One sheet is drawn by many palettes: pixels hold a palette index in green.
    const readFile = o.readFile || (async n => edits[n] || await HB.ensure(hab.files.get(n)));
    async function loadSel(name) {
      if (!name || !hab.files.has(name)) return null;
      const bytes = await readFile(name);
      pvFiles.set(name, HB.fromBytes(hab.files.get(name), bytes));
      if (palettes) { for (const e of palettes.list) if (e.source === name) e.bytes = bytes; palettes.bySource[name] = bytes; }
      return { name, bytes, meta: (palettes && palettes.list.find(p => p.source === name)) || null };
    }
    const S = {
      tint: [255, 255, 255],
      sel: await loadSel(o.palette),
      tool: 'pencil', zoom: 8, col: [0, 0, 0, 255], view: 'colour', piece: null, node: null, open: new Set(['root']),
      undo: [], redo: [], seq: 0, savedSeq: 0, curSeq: 0, filt: { size: '', layer: '', dir: '', q: '' }, from: null,
    };
    try { const c = JSON.parse(localStorage.getItem('habboHook.sprite.col') || 'null'); if (Array.isArray(c) && c.length === 4) S.col = c; } catch {}
    const firstSize = tree.root.kids.find(k => k.kind === 'size');
    if (firstSize) { S.open.add(firstSize.key); }

    host.innerHTML = `<style>${CSS}</style>
<div class="se" tabindex="0">
  <div class="cp"><b>${esc(tree.lib || 'pack')}</b><span class="legend se-sum"></span><span class="se-sel legend"></span><span class="out se-dirty"></span><span class="sp"></span>
    <button class="go" data-a="save" disabled>Save to edits</button><button data-a="undo" disabled>Undo</button><button data-a="redo" disabled>Redo</button></div>
  <div class="se-main">
    <div class="se-tree"><div class="se-ft">
      <select class="se-fs" title="Size"><option value="">all sizes</option></select>
      <select class="se-fl" title="Layer"><option value="">all layers</option></select>
      <select class="se-fd" title="Direction"><option value="">all dirs</option></select>
      <input type="text" class="se-fq" placeholder="Filter names" size="12">
    </div><div class="se-list"></div></div>
    <div class="se-center"><div class="cp se-bar"></div><div class="se-view"></div><div class="note se-st"></div></div>
    <div class="se-side">
      <div class="sec">preview</div><canvas class="pv" width="170" height="150"></canvas>
      <div class="cp"><label>dir <select class="se-pd"></select></label><label>pose <select class="se-pp"></select></label><label class="c"><input type="checkbox" class="se-pa">anim</label></div>
      <div class="cp"><label class="c"><input type="checkbox" class="se-pf" checked>follow</label><label>tint <input type="color" class="se-pt" value="#ffffff" title="Preview colour (pets)"></label><span class="legend">zoom</span><select class="se-pz">${[1, 1.5, 2, 3, 4].map(z => `<option value="${z}">${z * 100}%</option>`).join('')}</select></div>
      <div class="sec">colour</div>
      <div class="cp"><input type="color" class="se-cc"><input type="text" class="se-hex" size="7"></div>
      <div class="cp"><span class="legend">alpha</span><input type="number" class="se-ca" min="0" max="255" style="width:52px"></div>
      <div class="se-palsec" style="display:none"><div class="sec">palette</div><div class="se-sws se-pal"></div></div>
      <div class="sec se-pcl">colours</div><div class="se-sws se-pcs"></div>
    </div>
  </div>
</div>`;
    const q = s => host.querySelector(s);
    const rootEl = q('.se'), list = q('.se-list'), view = q('.se-view'), bar = q('.se-bar'), st = q('.se-st');
    for (const ev of ['keydown', 'keyup', 'keypress']) rootEl.addEventListener(ev, e => e.stopPropagation());
    q('.se-sum').textContent = `${tree.counts.pieces} pieces · ${tree.counts.aliases} mirrored/shared` + (tree.counts.other ? ` · ${tree.counts.other} other` : '');

    // ---------- pixels ----------
    const cut = r => { const out = new Uint8ClampedArray(r.w * r.h * 4); for (let y = 0; y < r.h; y++) { const s = ((r.y + y) * atlas.w + r.x) * 4; out.set(atlas.data.subarray(s, s + r.w * 4), y * r.w * 4); } return out; };
    const paste = (r, data) => { for (let y = 0; y < r.h; y++) { const d = ((r.y + y) * atlas.w + r.x) * 4; atlas.data.set(data.subarray(y * r.w * 4, (y + 1) * r.w * 4), d); } };
    const inSheet = r => r.w > 0 && r.h > 0 && r.x >= 0 && r.y >= 0 && r.x + r.w <= atlas.w && r.y + r.h <= atlas.h;
    const tagOf = p => { const pr = p.parsed; if (!pr || pr.letter === 'sd') return null; const vis = (json.visualizations || []).find(v => v && +v.size === pr.size); const L = vis && getK(vis.layers, LETTERS.indexOf(pr.letter)); return (L && L.tag) || null; };
    // Same rule as the client preview: the selected file covers its own tags (or everything if it has none); other tags use their master palette.
    const palLookup = tag => {
      const t = tag || '*';
      if (S.sel) { const tags = (S.sel.meta && S.sel.meta.tags) || []; if (!tags.length || tags.includes(t)) return S.sel.bytes; }
      if (!palettes) return null;
      const hit = palettes.byTag[t] || palettes.byTag['*']; return (hit && hit.bytes) || null;
    };
    const paletteFor = p => (p.usesPalette ? palLookup(tagOf(p)) : null);
    const tintOn = () => S.tint[0] !== 255 || S.tint[1] !== 255 || S.tint[2] !== 255;
    const multiPal = () => !!(palettes && Object.keys(palettes.byTag).length > 1);
    /** Preview tint rules: pets only; shadow never; multi-palette pets only tint palette layers. */
    const tinted = p => {
      if (!tintOn() || !isPet) return false;
      if (p.parsed && p.parsed.letter === 'sd') return false;
      return multiPal() ? p.usesPalette : true;
    };
    const applyTint = out => {
      for (let i = 0; i < out.length; i += 4) {
        if (!out[i + 3]) continue;
        const r = out[i], g = out[i + 1], b = out[i + 2];
        if (r | g | b) { out[i] = (r * S.tint[0] / 255) | 0; out[i + 1] = (g * S.tint[1] / 255) | 0; out[i + 2] = (b * S.tint[2] / 255) | 0; }
      }
      return out;
    };
    /** Pixels as the screen shows them: colour view maps palette layers through the selected palette; the tint goes on top. */
    function shown(p, data) {
      const pal = S.view === 'colour' ? paletteFor(p) : null;
      const t = tinted(p);
      if (!pal && !t) return data;
      let out = new Uint8ClampedArray(data.length);
      if (pal) {
        const n = Math.floor(pal.length / 3);
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3]; if (!a) continue; const g = data[i + 1];
          if (g < n) { out[i] = pal[g * 3]; out[i + 1] = pal[g * 3 + 1]; out[i + 2] = pal[g * 3 + 2]; } else { out[i] = data[i]; out[i + 1] = data[i + 1]; out[i + 2] = data[i + 2]; }
          out[i + 3] = a;
        }
      } else out.set(data);
      return t ? applyTint(out) : out;
    }
    function repaintThumbs() {
      for (const [n, set] of thumbs) for (const c of set) { if (!c.isConnected) { set.delete(c); continue; } if (c.dataset.done) { const p = tree.pieces.get(n); if (p) paintThumb(c, p); } }
      if (S.piece) drawPiece();
    }
    const scratch = host.ownerDocument.createElement('canvas');
    function paintThumb(cv, p) {
      const r = p.rect; if (!inSheet(r)) return;
      cv.width = r.w; cv.height = r.h;
      cv.getContext('2d').putImageData(new ImageData(shown(p, cut(r)), r.w, r.h), 0, 0);
    }

    // ---------- lazy thumbnails ----------
    const thumbs = new Map(); // piece name -> Set<canvas>
    const io = new (host.ownerDocument.defaultView || globalThis).IntersectionObserver(ents => {
      for (const e of ents) {
        if (!e.isIntersecting) continue;
        const cv = e.target; io.unobserve(cv);
        const p = tree.pieces.get(cv.dataset.p); if (p) { paintThumb(cv, p); cv.dataset.done = '1'; }
      }
    }, { root: null, rootMargin: '120px' });
    const thumbHtml = p => `<canvas class="se-th" data-p="${esc(p.name)}" width="1" height="1"></canvas>`;
    function hookThumbs(el) {
      for (const cv of el.querySelectorAll('canvas.se-th[data-p]')) {
        const n = cv.dataset.p; if (!thumbs.has(n)) thumbs.set(n, new Set()); thumbs.get(n).add(cv); io.observe(cv);
      }
    }
    function refreshThumbs(namesSet) {
      for (const n of namesSet) {
        const set = thumbs.get(n); if (!set) continue;
        for (const cv of set) { if (!cv.isConnected) { set.delete(cv); continue; } if (cv.dataset.done) paintThumb(cv, tree.pieces.get(n)); }
      }
    }

    // ---------- filters ----------
    const sizes = tree.root.kids.filter(k => k.kind === 'size');
    const letters = new Map(), dirsAll = new Set();
    for (const s of sizes) for (const l of s.kids) { if (!letters.has(l.letter)) letters.set(l.letter, l.info.label); for (const d of l.kids) dirsAll.add(d.dir); }
    q('.se-fs').innerHTML += sizes.map(s => `<option value="${esc(s.key)}">${esc(s.label)}</option>`).join('');
    q('.se-fl').innerHTML += [...letters].sort((a, b) => (a[0] === 'sd') - (b[0] === 'sd') || a[0].length - b[0].length || a[0].localeCompare(b[0])).map(([l, lab]) => `<option value="${esc(l)}">${esc(lab)}</option>`).join('');
    q('.se-fd').innerHTML += [...dirsAll].sort((a, b) => a - b).map(d => `<option value="${d}">dir ${d}</option>`).join('');
    const pieceOk = p => {
      const f = S.filt, pr = p.parsed;
      if (f.q && !p.name.toLowerCase().includes(f.q) && !p.aliases.some(a => a.name.toLowerCase().includes(f.q))) return false;
      if (f.size && (!pr || 's' + pr.size !== f.size)) return false;
      if (f.layer && (!pr || pr.letter !== f.layer)) return false;
      if (f.dir !== '' && (!pr || String(pr.dir) !== f.dir)) return false;
      return true;
    };
    const filtering = () => !!(S.filt.q || S.filt.size || S.filt.layer || S.filt.dir !== '');
    const nodeCount = n => (filtering() ? n.pieces.filter(pieceOk).length : n.pieces.length);

    // ---------- tree ----------
    const nodesByKey = new Map();
    (function walk(n) { nodesByKey.set(n.key, n); for (const k of n.kids) walk(k); })(tree.root);
    function rowsFor(node, depth) {
      let h = '';
      const pad = d => `style="padding-left:${4 + d * 12}px"`;
      for (const k of node.kids) {
        const c = nodeCount(k); if (!c && (filtering() || !k.aliasCount)) continue;
        const open = S.open.has(k.key) || (filtering() && c <= 300);
        h += `<div class="se-row${S.node === k ? ' sel' : ''}" data-k="${esc(k.key)}" ${pad(depth)}><span class="cr">${open ? '▾' : '▸'}</span><span>${esc(k.label)}</span><span class="n"${c ? '' : ' title="Mirrored / shared parts only"'}>${c || '↔'}</span></div>`;
        if (open) h += rowsFor(k, depth + 1);
      }
      for (const it of node.items || []) {
        if (it.piece) {
          if (!pieceOk(it.piece)) continue;
          const p = it.piece;
          h += `<div class="se-row${S.piece === p ? ' sel' : ''}" data-p="${esc(p.name)}" ${pad(depth)} title="${esc(p.name)}">${thumbHtml(p)}<span>${esc(pieceLabel(p))}</span>${p.aliases.length ? `<span class="n" title="${esc(p.aliases.map(a => a.name).join('\n'))}">+${p.aliases.length}</span>` : ''}</div>`;
        } else if (!filtering() || pieceOk(it.of)) {
          h += `<div class="se-row al" data-p="${esc(it.of.name)}" ${pad(depth)} title="${esc(it.alias.name + ' uses ' + it.of.name)}"><span class="cr">${it.alias.flipH ? '↔' : '='}</span><span>${esc(pieceLabel(it.of, it.alias))} → ${esc(shortName(it.of))}</span></div>`;
        }
      }
      return h;
    }
    const shortName = p => { const pr = p.parsed; return pr ? (pr.size === 1 ? 'icon ' + pr.letter : `${pr.letter} d${pr.dir} f${pr.frame}${pr.part != null ? ' p' + pr.part : ''}`) : p.name; };
    function renderTree() {
      const top = list.scrollTop;
      list.innerHTML = rowsFor(tree.root, 0) || '<div class="empty">No parts match.</div>';
      hookThumbs(list); list.scrollTop = top;
    }
    list.addEventListener('click', ev => {
      const r = ev.target.closest('.se-row'); if (!r) return;
      if (r.dataset.k) {
        const n = nodesByKey.get(r.dataset.k); if (!n) return;
        const onCaret = ev.target.classList.contains('cr');
        if (S.open.has(n.key) && (onCaret || S.node === n)) S.open.delete(n.key); else S.open.add(n.key);
        if (!onCaret) selectNode(n); else renderTree();
      } else if (r.dataset.p) selectPiece(tree.pieces.get(r.dataset.p));
    });
    const setFilt = () => { S.filt = { size: q('.se-fs').value, layer: q('.se-fl').value, dir: q('.se-fd').value, q: q('.se-fq').value.trim().toLowerCase() }; renderTree(); };
    q('.se-fs').onchange = setFilt; q('.se-fl').onchange = setFilt; q('.se-fd').onchange = setFilt;
    let fqT = 0; q('.se-fq').oninput = () => { clearTimeout(fqT); fqT = setTimeout(setFilt, 150); };

    // ---------- history ----------
    function commit(patch, label) {
      if (!patch.rects.length) return;
      patch.seq = ++S.seq; patch.label = label;
      S.undo.push(patch); S.redo.length = 0;
      let bytes = 0; for (const p of S.undo) for (const r of p.rects) bytes += r.before.length * 2;
      while (S.undo.length > 1 && (S.undo.length > 200 || bytes > 64e6)) { const x = S.undo.shift(); for (const r of x.rects) bytes -= r.before.length * 2; }
      S.curSeq = patch.seq; changed(patch);
    }
    function applyPatch(patch, which) { for (const r of patch.rects) paste(r, r[which]); }
    function undo() { const p = S.undo.pop(); if (!p) return; applyPatch(p, 'before'); S.redo.push(p); S.curSeq = S.undo.length ? S.undo[S.undo.length - 1].seq : 0; changed(p); }
    function redo() { const p = S.redo.pop(); if (!p) return; applyPatch(p, 'after'); S.undo.push(p); S.curSeq = p.seq; changed(p); }
    const dirty = () => S.curSeq !== S.savedSeq;
    function changed(patch) {
      const hit = new Set();
      for (const r of patch.rects) for (const n of r.names || []) hit.add(n);
      refreshThumbs(hit);
      if (S.piece) drawPiece();
      if (S.node && !S.piece) for (const cv of view.querySelectorAll('canvas.se-th[data-p]')) if (hit.has(cv.dataset.p) && cv.dataset.done) paintThumb(cv, tree.pieces.get(cv.dataset.p));
      pvRefresh(); syncTop();
    }
    function syncTop() {
      q('[data-a=undo]').disabled = !S.undo.length; q('[data-a=redo]').disabled = !S.redo.length;
      q('[data-a=save]').disabled = !dirty(); q('.se-dirty').textContent = dirty() ? 'unsaved' : '';
    }
    const rectPatch = (p, before) => ({ x: p.rect.x, y: p.rect.y, w: p.rect.w, h: p.rect.h, before, after: cut(p.rect), names: [p.name] });

    // ---------- colour ----------
    function setColour(c) {
      S.col = [c[0] | 0, c[1] | 0, c[2] | 0, c[3] == null ? 255 : c[3] | 0];
      q('.se-cc').value = toHex(S.col); q('.se-hex').value = toHex(S.col); q('.se-ca').value = S.col[3];
      try { localStorage.setItem('habboHook.sprite.col', JSON.stringify(S.col)); } catch {}
      for (const sw of host.querySelectorAll('.se-sw[data-c]')) sw.classList.toggle('on', sw.dataset.c === S.col.join(','));
    }
    q('.se-cc').oninput = () => { const c = parseHex(q('.se-cc').value); if (c) setColour([...c, S.col[3]]); };
    q('.se-hex').onchange = () => { const c = parseHex(q('.se-hex').value); if (c) setColour([...c, S.col[3]]); else toast('Use #rrggbb'); };
    q('.se-ca').onchange = () => setColour([S.col[0], S.col[1], S.col[2], Math.max(0, Math.min(255, +q('.se-ca').value || 0))]);
    function coloursIn(ps, max = 40) {
      const m = new Map();
      for (const p of ps) { if (!inSheet(p.rect)) continue; const d = cut(p.rect); for (let i = 0; i < d.length; i += 4) { if (!d[i + 3]) continue; const k = d[i] + ',' + d[i + 1] + ',' + d[i + 2] + ',' + d[i + 3]; m.set(k, (m.get(k) || 0) + 1); } }
      return [...m].sort((a, b) => b[1] - a[1]).slice(0, max).map(x => x[0].split(',').map(Number));
    }
    const swHtml = (c, extra = '') => `<i class="se-sw" data-c="${c.join(',')}" ${extra} style="background:rgba(${c[0]},${c[1]},${c[2]},${(c[3] / 255).toFixed(2)})" title="${toHex(c)}${c[3] !== 255 ? ' a' + c[3] : ''}"></i>`;
    function sideSwatches() {
      const ps = S.piece ? [S.piece] : (S.node ? S.node.pieces.slice(0, 400) : []);
      q('.se-pcl').textContent = S.piece ? 'colours in part' : 'colours in group';
      q('.se-pcs').innerHTML = coloursIn(ps).map(c => swHtml(c)).join('') || '<span class="legend">-</span>';
      const p = S.piece || (S.node && S.node.pieces.find(x => x.usesPalette));
      const pal = p && p.usesPalette ? paletteFor(p) : null;
      q('.se-palsec').style.display = pal ? '' : 'none';
      if (pal) {
        const n = Math.min(256, Math.floor(pal.length / 3)); let h = '';
        // only the indices these pixels use (green channel); fall back to the whole palette
        const used = new Set();
        for (const x of (S.piece ? [S.piece] : S.node.pieces.filter(y => y.usesPalette).slice(0, 200))) { if (!inSheet(x.rect)) continue; const d = cut(x.rect); for (let k = 0; k < d.length; k += 4) if (d[k + 3]) used.add(d[k + 1]); }
        for (let i = 0; i < n; i++) if (!used.size || used.has(i)) h += `<i class="se-sw" data-pi="${i}" style="background:rgb(${pal[i * 3]},${pal[i * 3 + 1]},${pal[i * 3 + 2]})" title="index ${i}"></i>`;
        q('.se-pal').innerHTML = h;
      }
      setColour(S.col);
    }
    host.querySelector('.se-side').addEventListener('click', ev => {
      const sw = ev.target.closest('.se-sw'); if (!sw) return;
      if (sw.dataset.c) { setColour(sw.dataset.c.split(',').map(Number)); if (S.node && !S.piece && q('.se-rf')) { S.from = S.col.slice(); q('.se-rf').style.background = toHex(S.from); } return; }
      if (sw.dataset.pi != null) {
        // Palette sprites store the colour index in green; keep red/blue from a pixel that already uses it.
        const i = +sw.dataset.pi; let rb = null;
        const ps = S.piece ? [S.piece] : (S.node ? S.node.pieces : []);
        for (const p of ps.concat([...tree.pieces.values()].filter(x => x.usesPalette))) {
          if (!inSheet(p.rect)) continue; const d = cut(p.rect);
          for (let k = 0; k < d.length; k += 4) if (d[k + 3] && d[k + 1] === i) { rb = [d[k], d[k + 2]]; break; }
          if (rb) break;
        }
        const pal = paletteFor(S.piece || ps[0] || {}) || [];
        if (!rb) rb = [pal[i * 3] || 0, pal[i * 3 + 2] || 0];
        setColour([rb[0], i, rb[1], 255]);
      }
    });

    // ---------- preview ----------
    const pvApi = isPet ? PP : IP;
    const pvCanvas = q('canvas.pv');
    let pvCtrl = null, pvInfo = null;
    try { pvInfo = pvApi && await pvApi.packInfo(pvHab); } catch {}
    if (pvInfo) {
      q('.se-pd').innerHTML = pvInfo.dirs.map(d => `<option value="${d}"${d === pvInfo.defaultDir ? ' selected' : ''}>${d}</option>`).join('');
      const poses = (pvInfo.postures || []).filter(p => !p.play);
      q('.se-pp').innerHTML = poses.map(p => `<option value="${esc(String(p.animId))}">${esc(p.label || p.id)}</option>`).join('');
      const def = pvInfo.defaultPosture; if (def && !def.play) q('.se-pp').value = String(def.animId);
    } else { q('.se-pd').disabled = true; q('.se-pp').disabled = true; }
    const pvOpts = () => ({ dir: +q('.se-pd').value || 0, animId: +q('.se-pp').value || 0, animate: q('.se-pa').checked, scalePx: 1, previewZoom: +q('.se-pz').value || 1, tint: (q('.se-pt') && q('.se-pt').value) || '#ffffff', palette: S.sel ? S.sel.bytes : undefined, paletteSource: S.sel ? S.sel.name : undefined, paletteTag: (S.sel && S.sel.meta && S.sel.meta.tags && S.sel.meta.tags[0]) || null });
    if (pvApi && pvInfo) pvCtrl = pvApi.animate(pvCanvas, pvHab, pvOpts());
    let pvT = 0;
    function pvRefresh() { if (!pvCtrl) return; cancelAnimationFrame(pvT); pvT = requestAnimationFrame(() => { try { pvCtrl.refresh(); } catch {} }); }
    const pvBump = () => { if (pvCtrl) pvCtrl.setOpts(pvOpts()); };
    for (const s of ['.se-pd', '.se-pp', '.se-pa', '.se-pz']) q(s).onchange = pvBump;
    if (q('.se-pt')) q('.se-pt').oninput = () => { S.tint = parseHex(q('.se-pt').value) || [255, 255, 255]; pvBump(); repaintThumbs(); };
    function pvFollow(p, node) {
      if (!pvCtrl || !q('.se-pf').checked) return;
      const pr = p && p.parsed;
      if (pr && pr.dir != null && [...q('.se-pd').options].some(o => +o.value === pr.dir)) q('.se-pd').value = String(pr.dir);
      let n = node; if (!n && p) n = [...nodesByKey.values()].find(x => x.kind === 'anim' && x.items.some(it => it.piece === p));
      if (n && n.kind === 'anim' && n.animId != null && [...q('.se-pp').options].some(o => +o.value === n.animId)) q('.se-pp').value = String(n.animId);
      if (n && n.kind === 'dir' && [...q('.se-pd').options].some(o => +o.value === n.dir)) q('.se-pd').value = String(n.dir);
      pvBump();
    }

    // ---------- piece editor ----------
    let cv = null, drag = null;
    function drawPiece() {
      const p = S.piece; if (!p || !cv) return;
      const r = p.rect;
      scratch.width = r.w; scratch.height = r.h;
      scratch.getContext('2d').putImageData(new ImageData(shown(p, cut(r)), r.w, r.h), 0, 0);
      cv.width = r.w * S.zoom; cv.height = r.h * S.zoom;
      const g = cv.getContext('2d'); g.imageSmoothingEnabled = false; g.clearRect(0, 0, cv.width, cv.height);
      g.drawImage(scratch, 0, 0, cv.width, cv.height);
      if (S.zoom >= 6) { g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 1; g.beginPath(); for (let x = 1; x < r.w; x++) { g.moveTo(x * S.zoom + .5, 0); g.lineTo(x * S.zoom + .5, cv.height); } for (let y = 1; y < r.h; y++) { g.moveTo(0, y * S.zoom + .5); g.lineTo(cv.width, y * S.zoom + .5); } g.stroke(); }
    }
    const setPx = (x, y, c) => { const p = S.piece, r = p.rect; if (x < 0 || y < 0 || x >= r.w || y >= r.h) return; const i = ((r.y + y) * atlas.w + r.x + x) * 4; atlas.data[i] = c[0]; atlas.data[i + 1] = c[1]; atlas.data[i + 2] = c[2]; atlas.data[i + 3] = c[3]; };
    const getPx = (x, y) => { const r = S.piece.rect, i = ((r.y + y) * atlas.w + r.x + x) * 4; return [atlas.data[i], atlas.data[i + 1], atlas.data[i + 2], atlas.data[i + 3]]; };
    function fill(x, y, c) {
      const r = S.piece.rect, t = getPx(x, y); if (t.join() === c.join()) return;
      const stack = [[x, y]], seen = new Uint8Array(r.w * r.h);
      while (stack.length) { const [a, b] = stack.pop(); if (a < 0 || b < 0 || a >= r.w || b >= r.h || seen[b * r.w + a]) continue; seen[b * r.w + a] = 1; const v = getPx(a, b); if (v[0] !== t[0] || v[1] !== t[1] || v[2] !== t[2] || v[3] !== t[3]) continue; setPx(a, b, c); stack.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]); }
    }
    const ptOf = ev => { const b = cv.getBoundingClientRect(); return [Math.floor((ev.clientX - b.left) / S.zoom), Math.floor((ev.clientY - b.top) / S.zoom)]; };
    function strokeTo(x, y) {
      const c = S.tool === 'eraser' ? [0, 0, 0, 0] : S.col;
      let [x0, y0] = drag.last; const dx = Math.abs(x - x0), dy = -Math.abs(y - y0), sx = x0 < x ? 1 : -1, sy = y0 < y ? 1 : -1; let err = dx + dy;
      for (;;) { setPx(x0, y0, c); if (x0 === x && y0 === y) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
      drag.last = [x, y]; drawPiece();
    }
    function bindCanvas() {
      cv.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || !S.piece) return; ev.preventDefault(); rootEl.focus({ preventScroll: true });
        const [x, y] = ptOf(ev), p = S.piece;
        if (S.tool === 'picker') { if (x >= 0 && y >= 0 && x < p.rect.w && y < p.rect.h) setColour(getPx(x, y)); return; }
        const before = cut(p.rect);
        if (S.tool === 'fill') { if (x >= 0 && y >= 0 && x < p.rect.w && y < p.rect.h) { fill(x, y, S.col); commit({ rects: [rectPatch(p, before)] }, 'fill'); } return; }
        drag = { before, last: [x, y] }; cv.setPointerCapture(ev.pointerId); strokeTo(x, y);
      });
      cv.addEventListener('pointermove', ev => { if (!drag) return; const [x, y] = ptOf(ev); strokeTo(x, y); });
      const end = () => { if (!drag) return; const p = S.piece, d = drag; drag = null; const patch = rectPatch(p, d.before); if (patch.after.some((v, i) => v !== d.before[i])) commit({ rects: [patch] }, S.tool); };
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    }
    function selectPiece(p) {
      if (!p) return;
      S.piece = p; S.node = null;
      const pr = p.parsed, r = p.rect;
      S.zoom = ZOOMS.filter(z => z * Math.max(r.w, r.h) <= 420).pop() || 1;
      bar.innerHTML = TOOLS.map(([k, n, h]) => `<button data-t="${k}" title="${n} (${h})"${S.tool === k ? ' class="on"' : ''}>${n}</button>`).join('')
        + `<label class="c">zoom <select class="se-z">${ZOOMS.map(z => `<option value="${z}"${z === S.zoom ? ' selected' : ''}>${z}x</option>`).join('')}</select></label>`
        + (p.usesPalette && palettes ? `<label class="c" title="Show palette colours">view <select class="se-v"><option value="raw">raw</option><option value="colour"${S.view === 'colour' ? ' selected' : ''}>colour</option></select></label>` : '')
        + `<span class="sp"></span><button data-a="rep">Replace PNG…</button><span class="se-xg"><button data-a="expraw" title="Sheet pixels as stored">Export raw</button><button data-a="expshow" title="As shown: palette, tint and colour view applied">Export as shown</button></span>`;
      const info = [`${r.w}×${r.h} at ${r.x},${r.y}`];
      if (pr && pr.dir != null) info.push('dir ' + pr.dir);
      if (p.usesPalette) info.push('palette');
      if (p.alsoIn) info.push('also in ' + p.alsoIn.join(', '));
      if (p.aliases.length) info.push(`used by ${p.aliases.length} more: ` + p.aliases.slice(0, 6).map(a => a.name + (a.flipH ? ' (mirrored)' : '')).join(', ') + (p.aliases.length > 6 ? '…' : ''));
      if (p.rotated) info.push('rotated on sheet; edits may look turned');
      view.innerHTML = `<div class="se-wrap"><canvas class="se-cv"></canvas></div>`;
      cv = view.querySelector('.se-cv'); bindCanvas(); drawPiece();
      st.textContent = p.name + ' · ' + info.join(' · ');
      renderTree(); sideSwatches(); pvFollow(p, null);
    }
    function selectNode(n) {
      S.node = n; S.piece = null; cv = null;
      const ps = n.pieces.filter(pieceOk);
      bar.innerHTML = `<b>${esc(n.label)}</b><span class="legend">${ps.length} parts</span><span class="sp"></span>`
        + `<span class="se-xg"><button data-a="sraw" title="Sheet pixels as stored">Strip raw</button><button data-a="sshow" title="As shown: palette, tint and colour view applied">Strip as shown</button></span><span class="se-xg"><button data-a="eraw" title="Export one PNG per part, as stored">Export raw</button><button data-a="eshow" title="Export one PNG per part, as shown">Export as shown</button></span><button data-a="gimp">Import strip…</button>`
        + `<span class="legend">recolour</span><i class="se-sw se-rf" title="From: click a colour on the right"></i><span>→</span><input type="color" class="se-rt" value="${toHex(S.col)}"><button data-a="grec">Swap</button>`;
      if (S.from) q('.se-rf').style.background = toHex(S.from);
      const cap = 600;
      if (!ps.length && !filtering()) {
        const src = new Map();
        (function walk(x) { for (const it of x.items || []) if (it.alias) src.set(it.of.name, it.of); for (const k of x.kids) walk(k); })(n);
        bar.innerHTML = `<b>${esc(n.label)}</b><span class="legend">mirrored / shared from ${src.size} parts</span>`;
        view.innerHTML = `<div class="se-grid">${[...src.values()].slice(0, cap).map(p => `<div class="se-cell" data-p="${esc(p.name)}" title="${esc(p.name)}">${thumbHtml(p)}<span>↔ ${esc(shortName(p))}</span></div>`).join('')}</div>`;
        hookThumbs(view); st.textContent = 'Edit the source part; mirrored copies follow.';
        renderTree(); sideSwatches(); pvFollow(null, n); return;
      }
      view.innerHTML = `<div class="se-grid">${ps.slice(0, cap).map(p => `<div class="se-cell" data-p="${esc(p.name)}" title="${esc(p.name)}">${thumbHtml(p)}<span>${esc(shortName(p))}</span></div>`).join('')}</div>` + (ps.length > cap ? `<div class="note">Showing ${cap} of ${ps.length}. Narrow the filter to see the rest.</div>` : '');
      hookThumbs(view);
      st.textContent = n.kind === 'layer' && n.info ? n.info.label : n.label;
      renderTree(); sideSwatches(); pvFollow(null, n);
    }
    view.addEventListener('click', ev => { const c = ev.target.closest('.se-cell'); if (c) selectPiece(tree.pieces.get(c.dataset.p)); });

    // ---------- import / export ----------
    const fileIn = host.ownerDocument.createElement('input'); fileIn.type = 'file'; fileIn.accept = 'image/png'; fileIn.style.display = 'none'; rootEl.appendChild(fileIn);
    const pickPng = () => new Promise(res => { fileIn.value = ''; fileIn.onchange = async () => { const f = fileIn.files[0]; if (!f) return res(null); try { const u8 = new Uint8Array(await f.arrayBuffer()); const b = await IE.decodeAny(u8); res({ w: b.w, h: b.h, data: new Uint8ClampedArray(b.data) }); } catch (e) { toast('Not a usable PNG: ' + e.message); res(null); } }; fileIn.click(); });
    const fitTo = (img, w, h) => { const out = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < Math.min(h, img.h); y++) out.set(img.data.subarray(y * img.w * 4, (y * img.w + Math.min(w, img.w)) * 4), y * w * 4); return out; };
    const safe = s => String(s).replace(/[^\w.-]+/g, '_');
    const dl = async (name, bm) => (o.download || (() => {}))(name, await IE.pngEncode(bm));
    const stripLayout = ps => { let x = 0, h = 0; const at = ps.map(p => { const a = x; x += p.rect.w; h = Math.max(h, p.rect.h); return a; }); return { w: Math.max(1, x), h: Math.max(1, h), at }; };
    const pieceData = (p, mode) => (mode === 'shown' ? shown(p, cut(p.rect)) : cut(p.rect));
    const modeTag = mode => (mode === 'shown' ? '_asshown' : '_raw');
    async function exportStrip(ps, mode) {
      const L = stripLayout(ps), out = { w: L.w, h: L.h, data: new Uint8ClampedArray(L.w * L.h * 4) };
      ps.forEach((p, i) => { const d = pieceData(p, mode); for (let y = 0; y < p.rect.h; y++) out.data.set(d.subarray(y * p.rect.w * 4, (y + 1) * p.rect.w * 4), (y * L.w + L.at[i]) * 4); });
      await dl(safe(`${tree.lib}_${S.node.label}_strip${modeTag(mode)}.png`), out);
      toast(`Exported ${ps.length} parts, left to right`);
    }
    const rgbKey = (d, i) => (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
    const cellOf = (img, L, i, p) => { const d = new Uint8ClampedArray(p.rect.w * p.rect.h * 4); for (let y = 0; y < p.rect.h; y++) d.set(img.data.subarray((y * img.w + L.at[i]) * 4, (y * img.w + L.at[i] + p.rect.w) * 4), y * p.rect.w * 4); return d; };
    const samePx = (a, b, k) => a[k + 3] === b[k + 3] && (!a[k + 3] || rgbKey(a, k) === rgbKey(b, k));
    const groupKey = p => (p.parsed ? p.parsed.size + '_' + p.parsed.letter : 'other');
    /** raw = equals stored pixels; shown = equals the "as shown" version exactly; edited = differs from both. */
    function importKind(ps, img, L) {
      let diffRaw = false, diffShown = false;
      ps.forEach((p, i) => {
        if (!inSheet(p.rect)) return;
        const c = cellOf(img, L, i, p), raw = cut(p.rect), sh = shown(p, raw);
        for (let k = 0; k < c.length; k += 4) { if (!samePx(c, raw, k)) diffRaw = true; if (!samePx(c, sh, k)) diffShown = true; }
      });
      return !diffRaw ? 'raw' : (!diffShown ? 'shown' : 'edited');
    }
    /** Shown colour -> stored pixel per size+layer. Several stored pixels can share one shown colour; the most common stored pixel wins (counted as ambiguous). */
    function buildMaps(ps) {
      const maps = new Map();
      for (const p of ps) {
        if (!inSheet(p.rect)) continue;
        const gk = groupKey(p);
        if (!maps.has(gk)) maps.set(gk, new Map());
        const m = maps.get(gk), raw = cut(p.rect), sh = shown(p, raw);
        for (let k = 0; k < raw.length; k += 4) {
          if (!raw[k + 3]) continue;
          const sk = rgbKey(sh, k), rk = rgbKey(raw, k);
          const e = m.get(sk) || new Map();
          e.set(rk, (e.get(rk) || 0) + 1);
          m.set(sk, e);
        }
      }
      const out = new Map();
      for (const [gk, m] of maps) {
        const best = new Map();
        for (const [sk, e] of m) {
          let top = null, n = 0;
          for (const [rk, cnt] of e) if (cnt > n) { n = cnt; top = rk; }
          best.set(sk, { rgb: [(top >> 16) & 255, (top >> 8) & 255, top & 255], variants: e.size });
        }
        out.set(gk, best);
      }
      return out;
    }
    /** Convert one "as shown" cell to stored pixels. Pixels still equal to the current shown pixel keep their stored value. */
    function unshowCell(p, c, maps, stats) {
      const raw = cut(p.rect), sh = shown(p, raw), out = new Uint8ClampedArray(c.length);
      const m = maps.get(groupKey(p)) || new Map();
      for (let k = 0; k < c.length; k += 4) {
        if (!c[k + 3]) continue; // erased in the strip: stays transparent
        if (samePx(c, sh, k)) { out[k] = raw[k]; out[k + 1] = raw[k + 1]; out[k + 2] = raw[k + 2]; out[k + 3] = c[k + 3]; continue; }
        const hit = m.get(rgbKey(c, k));
        if (hit) {
          out[k] = hit.rgb[0]; out[k + 1] = hit.rgb[1]; out[k + 2] = hit.rgb[2]; out[k + 3] = c[k + 3];
          if (hit.variants > 1) stats.ambiguous++;
          continue;
        }
        let best = null, bd = Infinity;
        for (const [sk, v] of m) {
          const d = (((sk >> 16) & 255) - c[k]) ** 2 + (((sk >> 8) & 255) - c[k + 1]) ** 2 + ((sk & 255) - c[k + 2]) ** 2;
          if (d < bd) { bd = d; best = v; }
        }
        if (best) { out[k] = best.rgb[0]; out[k + 1] = best.rgb[1]; out[k + 2] = best.rgb[2]; stats.approx++; }
        else { out[k] = c[k]; out[k + 1] = c[k + 1]; out[k + 2] = c[k + 2]; }
        out[k + 3] = c[k + 3];
      }
      return out;
    }
    async function importStrip(ps) {
      const img = await pickPng(); if (!img) return;
      const L = stripLayout(ps);
      if (img.w !== L.w || img.h !== L.h) {
        if (!await ask('Size differs', `Strip is ${img.w}×${img.h}, this group needs ${L.w}×${L.h}. Crop/pad to fit?`, 'Fit')) return;
        img.data = fitTo(img, L.w, L.h); img.w = L.w; img.h = L.h;
      }
      const kind = importKind(ps, img, L);
      const pal = ps.some(p => p.usesPalette);
      let convert = false;
      if (kind === 'shown') convert = true;
      else if (kind === 'edited' && pal && (S.view === 'colour' || tintOn())) {
        convert = await ask('Strip type', 'This strip does not match the stored pixels. If it was edited from an "as shown" export, convert its colours back to sheet pixels. If it is raw art, import it as-is.', 'Convert');
      }
      const maps = convert ? buildMaps([...tree.pieces.values()]) : null;
      const rects = [], stats = { ambiguous: 0, approx: 0 };
      ps.forEach((p, i) => {
        const before = cut(p.rect); let d = cellOf(img, L, i, p);
        if (convert) d = unshowCell(p, d, maps, stats);
        paste(p.rect, d); rects.push(rectPatch(p, before));
      });
      commit({ rects }, 'import strip');
      const notes = [];
      if (convert) notes.push('converted from as shown');
      if (stats.ambiguous) notes.push(`${stats.ambiguous} px ambiguous`);
      if (stats.approx) notes.push(`${stats.approx} px nearest colour`);
      toast(`Imported ${ps.length} parts` + (notes.length ? ` (${notes.join(', ')})` : ''));
    }
    async function recolour(ps) {
      if (!S.from) return toast('Pick the colour to replace from the list on the right');
      const to = parseHex(q('.se-rt').value), f = S.from, rects = []; let n = 0;
      for (const p of ps) {
        if (!inSheet(p.rect)) continue;
        const before = cut(p.rect), d = before.slice(); let hit = false;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i] === f[0] && d[i + 1] === f[1] && d[i + 2] === f[2]) { d[i] = to[0]; d[i + 1] = to[1]; d[i + 2] = to[2]; hit = true; n++; }
        if (hit) { paste(p.rect, d); rects.push(rectPatch(p, before)); }
      }
      if (!rects.length) return toast('That colour is not in this group');
      commit({ rects }, 'recolour'); toast(`Recoloured ${n} px in ${rects.length} parts`);
      S.from = to.concat(255); q('.se-rf').style.background = toHex(S.from); sideSwatches();
    }
    bar.addEventListener('click', async ev => {
      const t = ev.target.closest('[data-t]'); if (t) { S.tool = t.dataset.t; for (const b of bar.querySelectorAll('[data-t]')) b.classList.toggle('on', b === t); return; }
      const a = ev.target.closest('[data-a]'); if (!a) return;
      const p = S.piece, ps = S.node ? S.node.pieces.filter(pieceOk) : [];
      try {
        if ((a.dataset.a === 'expraw' || a.dataset.a === 'expshow') && p) { const m = a.dataset.a === 'expshow' ? 'shown' : 'raw'; await dl(safe(p.name) + modeTag(m) + '.png', { w: p.rect.w, h: p.rect.h, data: pieceData(p, m) }); }
        else if (a.dataset.a === 'rep' && p) {
          const img = await pickPng(); if (!img) return;
          if (img.w !== p.rect.w || img.h !== p.rect.h) {
            if (!await ask('Size differs', `PNG is ${img.w}×${img.h}, this part is ${p.rect.w}×${p.rect.h}. Crop/pad to fit (top-left)?`, 'Fit')) return;
          }
          const before = cut(p.rect); let d = (img.w === p.rect.w && img.h === p.rect.h) ? img.data : fitTo(img, p.rect.w, p.rect.h);
          const L1 = { w: p.rect.w, h: p.rect.h, at: [0] }, kind = importKind([p], { w: L1.w, h: L1.h, data: d }, L1);
          let conv = false, note = '';
          if (kind === 'shown' && p.usesPalette) conv = true;
          else if (kind === 'edited' && p.usesPalette && (S.view === 'colour' || tintOn())) conv = await ask('PNG type', 'This PNG does not match the stored pixels. If it was edited from an "as shown" export, convert its colours back to sheet pixels. If it is raw art, import it as-is.', 'Convert');
          if (conv) { const st = { ambiguous: 0, approx: 0 }; d = unshowCell(p, d, buildMaps([...tree.pieces.values()]), st); note = ' (converted from as shown' + (st.ambiguous ? `, ${st.ambiguous} px ambiguous` : '') + (st.approx ? `, ${st.approx} px nearest colour` : '') + ')'; }
          paste(p.rect, d);
          commit({ rects: [rectPatch(p, before)] }, 'replace');
          if (note) toast('Replaced' + note);
        } else if ((a.dataset.a === 'sraw' || a.dataset.a === 'sshow') && ps.length) await exportStrip(ps, a.dataset.a === 'sshow' ? 'shown' : 'raw');
        else if ((a.dataset.a === 'eraw' || a.dataset.a === 'eshow') && ps.length) {
          const m = a.dataset.a === 'eshow' ? 'shown' : 'raw';
          if (ps.length > 12 && !await ask('Export each', `Download ${ps.length} PNG files?`, 'Download')) return;
          for (const x of ps) { await dl(safe(x.name) + modeTag(m) + '.png', { w: x.rect.w, h: x.rect.h, data: pieceData(x, m) }); await new Promise(r => setTimeout(r, 120)); }
        } else if (a.dataset.a === 'gimp' && ps.length) await importStrip(ps);
        else if (a.dataset.a === 'grec' && ps.length) await recolour(ps);
      } catch (e) { toast(e.message || String(e)); }
    });
    bar.addEventListener('change', ev => {
      if (ev.target.classList.contains('se-z')) { S.zoom = +ev.target.value || 1; drawPiece(); }
      if (ev.target.classList.contains('se-v')) { S.view = ev.target.value; drawPiece(); for (const set of thumbs.values()) for (const c of set) if (c.dataset.done && c.isConnected) paintThumb(c, tree.pieces.get(c.dataset.p)); }
    });

    // ---------- save ----------
    async function save() {
      if (!dirty()) return;
      q('[data-a=save]').disabled = true;
      try {
        const png = await IE.pngEncode(atlas);
        await o.onSave(pngName, png);
        S.savedSeq = S.curSeq; syncTop(); toast(`Saved ${pngName} (applies on next client load)`);
      } catch (e) { toast('Save failed: ' + (e.message || e)); syncTop(); }
    }
    q('[data-a=save]').onclick = save; q('[data-a=undo]').onclick = undo; q('[data-a=redo]').onclick = redo;
    rootEl.addEventListener('keydown', ev => {
      if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'SELECT') return;
      const k = ev.key.toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && k === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
      if ((ev.ctrlKey || ev.metaKey) && k === 'y') { ev.preventDefault(); redo(); return; }
      if ((ev.ctrlKey || ev.metaKey) && k === 's') { ev.preventDefault(); save(); return; }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const tool = TOOLS.find(t => t[2].toLowerCase() === k); if (tool && S.piece) { S.tool = tool[0]; for (const b of bar.querySelectorAll('[data-t]')) b.classList.toggle('on', b.dataset.t === S.tool); }
    });

    function selLabel() {
      const el = q('.se-sel'); if (!el) return;
      if (!S.sel) { el.textContent = 'palette: default'; el.title = 'Pick a palette file on the left to colour the sheet with it.'; return; }
      const m = S.sel.meta, bits = [S.sel.name];
      if (m && m.tags && m.tags.length) bits.push(m.tags.join('/'));
      if (m && m.breed != null) bits.push('breed ' + m.breed);
      el.textContent = 'palette: ' + bits.join(' · ');
      el.title = 'Pick another palette file on the left to switch.';
    }
    function repaintAll() {
      for (const [n, set] of thumbs) for (const c of set) { if (!c.isConnected) { set.delete(c); continue; } if (c.dataset.done) { const p = tree.pieces.get(n); if (p) paintThumb(c, p); } }
      if (S.piece) drawPiece();
      sideSwatches(); selLabel(); pvBump(); pvRefresh();
    }
    async function setPalette(name) {
      const sel = await loadSel(name);
      if (!sel) return false;
      S.sel = sel; repaintAll(); return true;
    }
    selLabel();
    setColour(S.col); syncTop(); renderTree();
    view.innerHTML = `<div class="empty">Pick a group or part on the left.</div>`;
    st.textContent = `${tree.counts.sizes.map(s => `${s.size}: ${s.layers} layers, ${s.pieces} parts`).join(' · ')}` + (tree.missing ? ` · ${tree.missing} without image` : '');

    return {
      dirty, root: rootEl, tree, isSprites: true, setPalette, get palette() { return S.sel && S.sel.name; },
      async save() { await save(); return !dirty(); },
      destroy() { try { if (pvCtrl) pvCtrl.stop(); } catch {} try { io.disconnect(); } catch {} host.innerHTML = ''; },
    };
  }

  const api = { ...parser, mount };
  globalThis.__habboSpriteEditor = api;
})();
