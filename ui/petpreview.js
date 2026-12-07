// Pet / furniture sprite preview from a loaded .hab pack.
(() => {
  const HB = () => globalThis.__habboHab;
  const IE = () => globalThis.__habboImgEdit;
  const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
  const cache = new WeakMap();
  // Habbo client ~12 fps for furniture/pets; frameRepeat is in those ticks.
  const TICK_MS = 80;

  async function loadPackMeta(hab) {
    if (!hab) return null;
    let hit = cache.get(hab);
    if (!hit) {
      const jsonName = [...hab.files.keys()].find(n => /\.json$/i.test(n));
      const pngName = [...hab.files.keys()].find(n => /\.png$/i.test(n));
      if (!jsonName || !pngName || !IE() || !IE().pngDecode) return null;
      const jsonBytes = await HB().ensure(hab.files.get(jsonName));
      const pngBytes = await HB().ensure(hab.files.get(pngName));
      const json = JSON.parse(new TextDecoder().decode(jsonBytes));
      const atlas = await IE().pngDecode(pngBytes);
      hit = { json, atlas, atlasName: pngName };
      cache.set(hab, hit);
    }
    // Palettes stay fresh so edits to palette.bin files show up immediately.
    hit.palettes = await loadPaletteMap(hab, hit.json);
    return hit;
  }

  /** Load binary palette files and map them by tag / source name. */
  async function loadPaletteMap(hab, json) {
    const bySource = {};
    const byTag = {};
    const list = [];
    for (const name of hab.files.keys()) {
      if (!/pal/i.test(name)) continue;
      try {
        const bytes = await HB().ensure(hab.files.get(name));
        if (!bytes || bytes.length < 3) continue;
        bySource[name] = bytes;
      } catch {}
    }
    const meta = (json && json.palettes) || {};
    for (const p of Object.values(meta)) {
      if (!p || !p.source) continue;
      const bytes = bySource[p.source];
      if (!bytes) continue;
      const entry = {
        id: p.id, source: p.source, master: !!p.master, tags: p.tags || [],
        breed: p.breed, color1: p.color1, color2: p.color2, bytes,
      };
      list.push(entry);
      for (const tag of entry.tags) {
        const cur = byTag[tag];
        if (!cur || entry.master) byTag[tag] = entry;
      }
    }
    // Single / untagged packs: expose a default palette.
    if (!Object.keys(byTag).length) {
      const first = list[0] || Object.keys(bySource).map(s => ({ source: s, bytes: bySource[s], tags: [], master: true }))[0];
      if (first) byTag['*'] = first;
    }
    return { bySource, byTag, list };
  }

  function paletteForLayer(palettes, layerTag, opts) {
    const tag = layerTag || '*';
    if (opts.palette) {
      if (opts.paletteSource && palettes) {
        const meta = palettes.list.find(p => p.source === opts.paletteSource);
        const tags = (meta && meta.tags && meta.tags.length)
          ? meta.tags
          : (opts.paletteTag ? [opts.paletteTag] : []);
        // Untagged packs (dragon): the open file replaces the whole remap.
        if (!tags.length) return opts.palette;
        if (tags.includes(tag)) return opts.palette;
      } else if (opts.paletteTag) {
        if (opts.paletteTag === tag || tag === '*') return opts.palette;
      } else if (!palettes || Object.keys(palettes.byTag).length <= 1) {
        return opts.palette;
      }
    }
    if (!palettes) return opts.palette || null;
    const hit = palettes.byTag[tag] || palettes.byTag['*'];
    return (hit && hit.bytes) || null;
  }

  function layerTagOf(vis, layerId) {
    const layer = vis.layers && (vis.layers[layerId] || vis.layers[String(layerId)]);
    return (layer && layer.tag) || null;
  }

  function metaForPaletteFile(palettes, fileName) {
    if (!palettes || !fileName) return null;
    return palettes.list.find(p => p.source === fileName) || null;
  }

  function frameKey(lib, assetName) { return `${lib}_${assetName}`; }
  function assetKey(lib, size, letter, dir, frameId) { return `${lib}_${size}_${letter}_${dir}_${frameId}`; }

  function resolveAsset(assets, name, depth = 0) {
    if (!name || depth > 8) return null;
    const a = assets[name];
    if (!a) return null;
    if (a.source) {
      const src = resolveAsset(assets, a.source, depth + 1);
      if (!src) return { name, asset: a };
      return {
        name: src.name,
        asset: Object.assign({}, src.asset, {
          x: a.x != null ? a.x : src.asset.x,
          y: a.y != null ? a.y : src.asset.y,
          usesPalette: a.usesPalette != null ? a.usesPalette : src.asset.usesPalette,
          // Alias flip flags XOR over the source (Habbo: flip relative to referenced asset).
          flipH: !!(a.flipH) !== !!(src.asset.flipH),
          flipV: !!(a.flipV) !== !!(src.asset.flipV),
        }),
      };
    }
    return { name, asset: a };
  }

  function pickVis(json, prefer = 64) {
    // size 1 is the catalogue icon atlas, not a room preview.
    const list = (json.visualizations || []).filter(v => v && v.size !== 1);
    return list.find(v => v.size === prefer) || list.find(v => v.size === 32) || list[0] || null;
  }

  function isPetPack(json) {
    return json && (json.logicType === 'pet' || /pet/i.test(json.visualizationType || ''));
  }

  /** Habbo asset letters follow visualization layer index (0=a, 1=b, …). Tags are metadata only. */
  function layerLetter(vis, layerId) {
    const layer = vis.layers && (vis.layers[layerId] || vis.layers[String(layerId)]);
    const tag = layer && layer.tag;
    if (tag === 'emoticon') return null;
    return LETTERS[layerId] || null;
  }

  function getAnim(vis, animId) {
    if (!vis || !vis.animations) return null;
    if (animId != null && (vis.animations[animId] || vis.animations[String(animId)])) {
      return vis.animations[animId] || vis.animations[String(animId)];
    }
    return vis.animations[0] || vis.animations['0'] || null;
  }

  function frameList(lay) {
    if (!lay || !lay.frameSequences) return [];
    const seq = lay.frameSequences[0] || lay.frameSequences['0'];
    if (!seq || !seq.frames) return [];
    return Object.keys(seq.frames)
      .map(Number)
      .sort((a, b) => a - b)
      .map(k => seq.frames[k] || seq.frames[String(k)])
      .filter(Boolean);
  }

  function layerFrameAt(anim, layerId, tick) {
    if (!anim || !anim.layers) return { id: 0, x: 0, y: 0, dirOffsets: null, skip: false };
    const lay = anim.layers[layerId] || anim.layers[String(layerId)];
    // Layer omitted from this animation → static asset frame 0.
    if (!lay) return { id: 0, x: 0, y: 0, dirOffsets: null, skip: false };
    const frames = frameList(lay);
    // Explicit empty frameSequences = hide layer for this state (do not invent frame 0).
    if (lay.frameSequences != null && !frames.length) {
      return { id: 0, x: 0, y: 0, dirOffsets: null, skip: true };
    }
    if (!frames.length) return { id: 0, x: 0, y: 0, dirOffsets: null, skip: false };
    const repeat = Math.max(1, lay.frameRepeat || 1);
    const idx = Math.floor(Math.max(0, tick) / repeat) % frames.length;
    const fr = frames[idx];
    return {
      id: fr && fr.id != null ? fr.id : 0,
      x: (fr && fr.x) || 0,
      y: (fr && fr.y) || 0,
      dirOffsets: fr && fr.offsets || null,
      skip: false,
    };
  }

  function animFrameId(vis, layerId, animId, tick) {
    return layerFrameAt(getAnim(vis, animId), layerId, tick || 0).id;
  }

  function layerOffset(vis, layerId, dir, animId, tick) {
    const fr = layerFrameAt(getAnim(vis, animId), layerId, tick || 0);
    const off = fr.dirOffsets && (fr.dirOffsets[dir] || fr.dirOffsets[String(dir)]);
    return {
      x: ((off && off.x) || 0) + (fr.x || 0),
      y: ((off && off.y) || 0) + (fr.y || 0),
    };
  }

  function animTickCount(anim) {
    if (!anim || !anim.layers) return 1;
    let max = 1;
    for (const lay of Object.values(anim.layers)) {
      const n = frameList(lay).length;
      if (!n) continue;
      const repeat = Math.max(1, (lay && lay.frameRepeat) || 1);
      // loopCount 0 / missing = infinite in Habbo; for one play-through use a single cycle.
      const loops = (lay && lay.loopCount > 0) ? lay.loopCount : 1;
      max = Math.max(max, n * repeat * loops);
    }
    return max;
  }

  function isPlayAnim(animId) {
    return animId === 'play' || animId === 'PLAY' || animId === -1;
  }

  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /** Shadow / non-drawable asset suffixes; skip in asset-fallback compositing. */
  function isDrawLetter(letter) {
    return !!letter && letter !== 'sd' && letter !== 'icon';
  }

  /** Build size→dir→letter→frames[] from asset keys when visualizations are missing/broken. */
  function inferAssetIndex(json) {
    const lib = json.name || '';
    const re = new RegExp(`^${escapeRe(lib)}_(\\d+)_([a-z]+)_(\\d+)_(\\d+)$`);
    const by = {};
    for (const k of Object.keys(json.assets || {})) {
      const m = k.match(re); if (!m) continue;
      const size = +m[1], letter = m[2], dir = +m[3], frame = +m[4];
      (((by[size] ||= {})[dir] ||= {})[letter] ||= new Set()).add(frame);
    }
    for (const size of Object.keys(by)) {
      for (const dir of Object.keys(by[size])) {
        for (const letter of Object.keys(by[size][dir])) {
          by[size][dir][letter] = [...by[size][dir][letter]].sort((a, b) => a - b);
        }
      }
    }
    return by;
  }

  function assetDirs(index, preferSize) {
    const sizes = Object.keys(index).map(Number).filter(s => s !== 1).sort((a, b) => b - a);
    const size = preferSize && preferSize !== 1 && index[preferSize]
      ? preferSize
      : (sizes.find(s => s === 64) || sizes.find(s => s === 32) || sizes[0]);
    if (size == null) return { size: 64, dirs: [0, 2] };
    const dirs = Object.keys(index[size] || {}).map(Number).sort((a, b) => a - b);
    return { size, dirs: dirs.length ? dirs : [0] };
  }

  /** logic.model.directions are degrees (0/90/180/270) or already viz dirs (0/2/4/6). */
  function logicDirs(json) {
    const model = json && json.logic && json.logic.model;
    const raw = (model && model.directions) || (json && json.logic && json.logic.directions) || [];
    if (!Array.isArray(raw) || !raw.length) return [];
    const out = [];
    const seen = new Set();
    for (const d of raw) {
      let dir = +d;
      if (!Number.isFinite(dir)) continue;
      if (Math.abs(dir) >= 45) dir = ((Math.round(dir / 90) % 4) + 4) % 4 * 2;
      else dir = ((dir % 8) + 8) % 8;
      if (seen.has(dir)) continue;
      seen.add(dir);
      out.push(dir);
    }
    return out.sort((a, b) => a - b);
  }

  function dirsForPack(json, vis, pet) {
    const inferred = assetDirs(inferAssetIndex(json || {}), (vis && vis.size) || 64);
    const assetD = (inferred.dirs && inferred.dirs.length) ? inferred.dirs : [];
    if (vis && vis.directions) {
      const d = Object.keys(vis.directions).map(Number).filter(n => !isNaN(n)).sort((a, b) => a - b);
      if (d.length) {
        // Prefer viz dirs that exist as assets (incl. flipH aliases); else asset dirs.
        if (assetD.length) {
          const ok = d.filter(x => assetD.includes(x));
          return ok.length ? ok : assetD;
        }
        return d;
      }
    }
    if (assetD.length) return assetD;
    const logic = logicDirs(json || {});
    if (logic.length) return logic;
    return pet ? [2] : [0, 2];
  }

  function defaultDir(pet, dirs) {
    const list = dirs && dirs.length ? dirs : (pet ? [2] : [0]);
    if (pet) return list.includes(2) ? 2 : list[0];
    if (list.includes(0)) return 0;
    if (list.includes(2)) return 2;
    return list[0];
  }

  function sortDrawLetters(letters) {
    return letters.filter(isDrawLetter).sort((a, b) => {
      if (a.length !== b.length) return a.length - b.length;
      return a < b ? -1 : a > b ? 1 : 0;
    });
  }

  function listPostures(vis) {
    const out = [];
    const seen = new Set();
    const add = (id, animId, label) => {
      const key = String(animId);
      if (seen.has(key)) return;
      seen.add(key);
      const anim = getAnim(vis, animId);
      const ticks = animTickCount(anim);
      out.push({ id, animId: +animId || 0, label: label || id, ticks, animated: ticks > 1 });
    };
    const postures = (vis.postures && vis.postures.postures) || vis.postures || [];
    if (Array.isArray(postures)) {
      for (const p of postures) {
        if (!p || p.animationId == null) continue;
        add(p.id, p.animationId, p.id);
      }
    }
    // Prefer std first; ensure at least anim 0 exists.
    if (!seen.has('0')) add('std', 0, 'std');
    out.sort((a, b) => {
      if (a.id === 'std') return -1;
      if (b.id === 'std') return 1;
      return a.animId - b.animId;
    });
    return out;
  }

  /** Infer furni states from multi-frame assets when visualizations are missing/empty. */
  function listStatesFromAssets(json) {
    const index = inferAssetIndex(json || {});
    const { size, dirs } = assetDirs(index, 64);
    const dir = defaultDir(false, dirs);
    const letters = sortDrawLetters(Object.keys((index[size] && index[size][dir]) || {}));
    let maxFrames = 1;
    for (const L of letters) maxFrames = Math.max(maxFrames, ((index[size][dir][L]) || []).length);
    const out = [{ id: '0', animId: 0, label: '0', ticks: 1, animated: false }];
    if (maxFrames > 1) out.push({ id: '1', animId: 1, label: '1', ticks: maxFrames, animated: true });
    return out;
  }

  /** Furniture states (= animation ids). Pets keep posture labels via listPostures. */
  function listStates(vis, json, pet) {
    let modes;
    if (pet) modes = listPostures(vis);
    else if (vis && vis.animations) {
      const ids = Object.keys(vis.animations).map(Number).filter(n => !isNaN(n)).sort((a, b) => a - b);
      if (ids.length) {
        const fromViz = ids.map(id => {
          const anim = getAnim(vis, id);
          const ticks = animTickCount(anim);
          const transitionTo = anim && anim.transitionTo != null ? +anim.transitionTo : null;
          return {
            id: String(id), animId: id, label: String(id), ticks, animated: ticks > 1,
            transitionTo: Number.isFinite(transitionTo) ? transitionTo : null,
          };
        });
        if (fromViz.some(s => s.animated)) modes = fromViz;
        else {
          // Viz lists only static states but assets have frame strips → merge inferred.
          const fromAssets = listStatesFromAssets(json);
          if (fromAssets.some(s => s.animated)) {
            const seen = new Set(fromViz.map(s => s.animId));
            const merged = fromViz.slice();
            for (const s of fromAssets) {
              if (s.animated && !seen.has(s.animId)) merged.push(s);
            }
            modes = merged.sort((a, b) => a.animId - b.animId);
          } else modes = fromViz;
        }
      }
    }
    if (!modes) modes = listStatesFromAssets(json);
    return modes;
  }

  /** States used by the play sequencer: prefer stable states (skip transitionTo-only anims). */
  function listPlayStates(vis, json, pet) {
    const modes = listStates(vis, json, pet);
    const stable = modes.filter(m => m.transitionTo == null);
    return stable.length ? stable : modes;
  }

  /** Dropdown modes: optional leading "play" that sequences every real state at pack timing. */
  function listModes(vis, json, pet) {
    const modes = listStates(vis, json, pet);
    const playSeq = listPlayStates(vis, json, pet);
    if (playSeq.length > 1 || modes.some(m => m.animated)) {
      const total = playSeq.reduce((n, m) => n + Math.max(1, m.ticks || 1), 0);
      return [{ id: 'play', animId: 'play', label: 'play', ticks: Math.max(1, total), animated: true, play: true }, ...modes];
    }
    return modes;
  }

  function pickDefaultAnim(vis, json, pet) {
    const modes = listStates(vis, json, pet);
    if (pet) {
      const std = modes.find(p => p.id === 'std') || modes[0];
      if (std && std.animated) return std;
      const prefer = ['swg', 'wng', 'trn', 'pla', 'grn', 'spk', 'mv'];
      for (const id of prefer) {
        const hit = modes.find(p => p.id === id && p.animated);
        if (hit) return hit;
      }
      return modes.find(p => p.animated) || std || { id: 'std', animId: 0, ticks: 1, animated: false };
    }
    // Furni: prefer an animated on-state when available, else state 0.
    return modes.find(p => p.animated) || modes[0] || { id: '0', animId: 0, ticks: 1, animated: false };
  }

  function extractFrame(atlas, frame) {
    const { x, y, w, h } = frame.frame || frame;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const si = ((y + yy) * atlas.w + (x + xx)) * 4;
        const di = (yy * w + xx) * 4;
        data[di] = atlas.data[si]; data[di + 1] = atlas.data[si + 1]; data[di + 2] = atlas.data[si + 2]; data[di + 3] = atlas.data[si + 3];
      }
    }
    return { w, h, data };
  }

  function multiplyTint(bm, tr, tg, tb) {
    const out = new Uint8ClampedArray(bm.data.length);
    for (let i = 0; i < bm.data.length; i += 4) {
      const a = bm.data[i + 3];
      if (!a) { out[i + 3] = 0; continue; }
      const r = bm.data[i], g = bm.data[i + 1], b = bm.data[i + 2];
      if (r | g | b) {
        out[i] = (r * tr / 255) | 0;
        out[i + 1] = (g * tg / 255) | 0;
        out[i + 2] = (b * tb / 255) | 0;
      }
      out[i + 3] = a;
    }
    return { w: bm.w, h: bm.h, data: out };
  }

  /**
   * Habbo Air .hab sprites encode the palette index in the GREEN channel.
   * (R/B often carry the master-palette colour components; using R as index
   * makes multi-colour pets like gnomes render mostly black.)
   */
  function applyPaletteAndTint(bm, palette, tint) {
    const out = new Uint8ClampedArray(bm.data.length);
    const tr = tint ? tint[0] : 255, tg = tint ? tint[1] : 255, tb = tint ? tint[2] : 255;
    const nCol = palette ? Math.floor(palette.length / 3) : 0;
    for (let i = 0; i < bm.data.length; i += 4) {
      const a = bm.data[i + 3];
      if (!a) { out[i + 3] = 0; continue; }
      let r = bm.data[i], g = bm.data[i + 1], b = bm.data[i + 2];
      if (nCol > 0) {
        const idx = g; // green = palette index
        if (idx >= 0 && idx < nCol) {
          const o = idx * 3;
          r = palette[o]; g = palette[o + 1]; b = palette[o + 2];
        }
      }
      if (r | g | b) {
        out[i] = (r * tr / 255) | 0;
        out[i + 1] = (g * tg / 255) | 0;
        out[i + 2] = (b * tb / 255) | 0;
      } else {
        out[i] = 0; out[i + 1] = 0; out[i + 2] = 0;
      }
      out[i + 3] = a;
    }
    return { w: bm.w, h: bm.h, data: out };
  }

  function parseTint(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || 'ffffff').trim());
    if (!m) return [255, 255, 255];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function hexFromInt(n) {
    return '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);
  }

  function listColors(json) {
    const vis = pickVis(json, 64);
    if (!vis || !vis.colors) return [];
    const out = [];
    for (const [id, def] of Object.entries(vis.colors)) {
      const layers = def && def.layers;
      if (!layers) continue;
      let color = null;
      for (const L of Object.values(layers)) {
        if (L && L.color != null) { color = L.color; break; }
      }
      if (color == null) continue;
      out.push({ id: String(id), hex: hexFromInt(color) });
    }
    out.sort((a, b) => (+a.id) - (+b.id));
    return out;
  }

  function flipH(bm) {
    const flipped = new Uint8ClampedArray(bm.data.length);
    for (let yy = 0; yy < bm.h; yy++) {
      for (let xx = 0; xx < bm.w; xx++) {
        const si = (yy * bm.w + xx) * 4;
        const di = (yy * bm.w + (bm.w - 1 - xx)) * 4;
        flipped[di] = bm.data[si]; flipped[di + 1] = bm.data[si + 1]; flipped[di + 2] = bm.data[si + 2]; flipped[di + 3] = bm.data[si + 3];
      }
    }
    return { w: bm.w, h: bm.h, data: flipped };
  }
  function flipV(bm) {
    const flipped = new Uint8ClampedArray(bm.data.length);
    for (let yy = 0; yy < bm.h; yy++) {
      for (let xx = 0; xx < bm.w; xx++) {
        const si = (yy * bm.w + xx) * 4;
        const di = ((bm.h - 1 - yy) * bm.w + xx) * 4;
        flipped[di] = bm.data[si]; flipped[di + 1] = bm.data[si + 1]; flipped[di + 2] = bm.data[si + 2]; flipped[di + 3] = bm.data[si + 3];
      }
    }
    return { w: bm.w, h: bm.h, data: flipped };
  }

  /**
   * Habbo registration: place so asset (x,y) lands on the origin.
   * After flipping pixel data horizontally, the registration point moves to (w - x).
   * Drawing at (x - w) is the pack-correct offset (same as Nitro furniture).
   */
  function assetDrawXY(asset, bm, off) {
    const ax = asset.x != null ? asset.x : Math.floor(bm.w / 2);
    const ay = asset.y != null ? asset.y : bm.h;
    const ox = (off && off.x) || 0, oy = (off && off.y) || 0;
    const x = asset.flipH ? (ax - bm.w) + ox : -ax + ox;
    const y = asset.flipV ? (ay - bm.h) + oy : -ay + oy;
    return { x, y };
  }

  function layerZ(vis, layerId, dir) {
    const dirInfo = vis && vis.directions && (vis.directions[dir] || vis.directions[String(dir)]);
    const dirLayer = dirInfo && dirInfo.layers && (dirInfo.layers[layerId] || dirInfo.layers[String(layerId)]);
    if (dirLayer && dirLayer.z != null) return dirLayer.z;
    const baseLayer = vis && vis.layers && (vis.layers[layerId] || vis.layers[String(layerId)]);
    if (baseLayer && baseLayer.z != null) return baseLayer.z;
    return layerId;
  }

  function layerInk(vis, layerId, dir) {
    const dirInfo = vis && vis.directions && (vis.directions[dir] || vis.directions[String(dir)]);
    const dirLayer = dirInfo && dirInfo.layers && (dirInfo.layers[layerId] || dirInfo.layers[String(layerId)]);
    if (dirLayer && dirLayer.ink) return dirLayer.ink;
    const baseLayer = vis && vis.layers && (vis.layers[layerId] || vis.layers[String(layerId)]);
    return (baseLayer && baseLayer.ink) || null;
  }

  function composite(parts, canvas, scalePx) {
    // Pack z first; stable by layerId so equal-z layers keep visualization order.
    parts.sort((a, b) => (a.z - b.z) || ((a.layerId || 0) - (b.layerId || 0)));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of parts) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + p.bm.w); maxY = Math.max(maxY, p.y + p.bm.h);
    }
    const w = Math.max(1, Math.ceil(maxX - minX));
    const h = Math.max(1, Math.ceil(maxY - minY));
    const out = new Uint8ClampedArray(w * h * 4);
    for (const p of parts) {
      const ox = p.x - minX, oy = p.y - minY;
      const add = p.ink === 'ADD';
      for (let yy = 0; yy < p.bm.h; yy++) {
        for (let xx = 0; xx < p.bm.w; xx++) {
          const si = (yy * p.bm.w + xx) * 4;
          const a = p.bm.data[si + 3];
          if (!a) continue;
          const di = ((oy + yy) * w + (ox + xx)) * 4;
          if (add) {
            const aa = a / 255;
            out[di] = Math.min(255, out[di] + p.bm.data[si] * aa);
            out[di + 1] = Math.min(255, out[di + 1] + p.bm.data[si + 1] * aa);
            out[di + 2] = Math.min(255, out[di + 2] + p.bm.data[si + 2] * aa);
            out[di + 3] = Math.min(255, Math.max(out[di + 3], a));
          } else if (a === 255) {
            out[di] = p.bm.data[si]; out[di + 1] = p.bm.data[si + 1]; out[di + 2] = p.bm.data[si + 2]; out[di + 3] = 255;
          } else {
            const inv = 1 - a / 255;
            out[di] = (p.bm.data[si] * a + out[di] * inv * 255) / 255 | 0;
            out[di + 1] = (p.bm.data[si + 1] * a + out[di + 1] * inv * 255) / 255 | 0;
            out[di + 2] = (p.bm.data[si + 2] * a + out[di + 2] * inv * 255) / 255 | 0;
            out[di + 3] = Math.min(255, out[di + 3] + a);
          }
        }
      }
    }
    // Native 1:1 pixels (integer scale only when caller asks). No letterbox resample.
    const scale = Math.max(1, Math.round(scalePx != null ? scalePx : 1));
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const tmp = document.createElement('canvas');
    tmp.width = w; tmp.height = h;
    tmp.getContext('2d').putImageData(new ImageData(out, w, h), 0, 0);
    if (scale === 1) ctx.drawImage(tmp, 0, 0);
    else ctx.drawImage(tmp, 0, 0, w * scale, h * scale);
    return { ok: true, w: canvas.width, h: canvas.height, nativeW: w, nativeH: h, scale };
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} hab
   * @param {object} opts { palette, paletteSource, paletteTag, tint, colorId, dir, size, scalePx, animId, tick }
   */
  function pushPart(parts, atlas, frames, lib, assets, ak, z, palettes, tag, opts, useTint, layColor, ink, layerId) {
    const resolved = resolveAsset(assets, ak);
    if (!resolved) return false;
    const fr = frames[frameKey(lib, resolved.name)];
    if (!fr) return false;
    const asset = resolved.asset || {};
    let bm = extractFrame(atlas, fr);
    if (asset.flipH) bm = flipH(bm);
    if (asset.flipV) bm = flipV(bm);
    const palette = asset.usesPalette ? paletteForLayer(palettes, tag, opts) : null;
    if (asset.usesPalette && palette) bm = applyPaletteAndTint(bm, palette, useTint);
    else if (layColor && layColor.color != null) {
      const c = layColor.color >>> 0;
      bm = multiplyTint(bm, (c >> 16) & 255, (c >> 8) & 255, c & 255);
    } else {
      bm = { w: bm.w, h: bm.h, data: new Uint8ClampedArray(bm.data) };
    }
    const pos = assetDrawXY(asset, bm, null);
    parts.push({ bm, z, ink: ink || null, layerId: layerId != null ? layerId : z, x: pos.x, y: pos.y });
    return true;
  }

  function renderFromAssets(canvas, json, atlas, palettes, opts, useTint) {
    const lib = json.name || 'asset';
    const index = inferAssetIndex(json);
    const { size: inferredSize, dirs } = assetDirs(index, opts.size || 64);
    const size = inferredSize;
    let dir = opts.dir != null && index[size] && index[size][opts.dir]
      ? +opts.dir
      : defaultDir(false, dirs);
    let letters = sortDrawLetters(Object.keys((index[size] && index[size][dir]) || {}));
    // Prefer a dir that actually has drawable letters (still resolves flipH via assets[ak].source).
    if (!letters.length && dirs.length) {
      const alt = dirs.find(d => sortDrawLetters(Object.keys((index[size] && index[size][d]) || {})).length);
      if (alt != null) {
        dir = alt;
        letters = sortDrawLetters(Object.keys(index[size][dir]));
      }
    }
    if (!letters.length) return { ok: false, reason: 'no asset layers' };
    const animId = opts.animId != null ? opts.animId : 0;
    const tick = opts.tick != null ? opts.tick : 0;
    const frames = (json.spritesheet && json.spritesheet.frames) || {};
    const assets = json.assets || {};
    const parts = [];
    for (let i = 0; i < letters.length; i++) {
      const letter = letters[i];
      const flist = (index[size][dir] && index[size][dir][letter]) || [0];
      let frameId = flist[0] || 0;
      // State 0 = idle (first frame). Higher states cycle available frames (source+flipH resolved below).
      if (animId > 0 && flist.length > 1) frameId = flist[tick % flist.length];
      let ak = assetKey(lib, size, letter, dir, frameId);
      if (!assets[ak]) {
        const alt = flist.find(f => assets[assetKey(lib, size, letter, dir, f)]);
        if (alt != null) { frameId = alt; ak = assetKey(lib, size, letter, dir, frameId); }
      }
      pushPart(parts, atlas, frames, lib, assets, ak, i, palettes, null, opts, useTint, null);
    }
    if (!parts.length) return { ok: false, reason: 'no layers' };
    const r = composite(parts, canvas, opts.scalePx != null ? opts.scalePx : 1);
    r.animId = animId;
    r.tick = tick;
    r.fallback = true;
    return r;
  }

  async function render(canvas, hab, opts = {}) {
    if (!canvas || !hab) return { ok: false, reason: 'missing' };
    const meta = await loadPackMeta(hab);
    if (!meta || !meta.json || !meta.atlas) return { ok: false, reason: 'no sprites' };
    const { json, atlas, palettes } = meta;
    const lib = json.name || 'asset';
    const pet = isPetPack(json);
    const vis = pickVis(json, opts.size || 64);
    const tint = parseTint(opts.tint);
    const multiPal = !!(palettes && Object.keys(palettes.byTag).length > 1);
    const petTint = (pet && !multiPal) ? tint : [255, 255, 255];
    const tintActive = tint[0] !== 255 || tint[1] !== 255 || tint[2] !== 255;
    const useTint = pet ? (multiPal ? (tintActive ? tint : [255, 255, 255]) : petTint) : [255, 255, 255];

    // Missing / icon-only visualizations → compose from asset keys (source+flipH included).
    if (!vis) return renderFromAssets(canvas, json, atlas, palettes, opts, useTint);

    const dirs = dirsForPack(json, vis, pet);
    const dir = opts.dir != null && dirs.includes(+opts.dir) ? +opts.dir : defaultDir(pet, dirs);
    const size = vis.size || 64;
    const frames = (json.spritesheet && json.spritesheet.frames) || {};
    const assets = json.assets || {};
    const colorId = opts.colorId != null ? String(opts.colorId) : null;
    const colorDef = colorId && vis.colors && (vis.colors[colorId] || vis.colors[+colorId]);
    const animId = isPlayAnim(opts.animId) ? 0 : (opts.animId != null ? opts.animId : 0);
    const tick = opts.tick != null ? opts.tick : 0;
    const anim = getAnim(vis, animId);

    const layerIds = new Set();
    if (vis.layers) Object.keys(vis.layers).forEach(k => layerIds.add(+k));
    const layerCount = vis.layerCount || (layerIds.size ? Math.max(...layerIds) + 1 : 8);
    for (let i = 0; i < layerCount; i++) layerIds.add(i);

    const parts = [];
    for (const layerId of [...layerIds].sort((a, b) => a - b)) {
      const tag = layerTagOf(vis, layerId);
      const letter = layerLetter(vis, layerId);
      if (!letter || !isDrawLetter(letter)) continue;
      const frInfo = layerFrameAt(anim, layerId, tick);
      if (frInfo.skip) continue;
      const frameId = frInfo.id;
      const ak = assetKey(lib, size, letter, dir, frameId);
      const resolved = resolveAsset(assets, ak);
      if (!resolved) continue;
      const fr = frames[frameKey(lib, resolved.name)];
      if (!fr) continue;
      const asset = resolved.asset || {};
      let bm = extractFrame(atlas, fr);
      if (asset.flipH) bm = flipH(bm);
      if (asset.flipV) bm = flipV(bm);

      const layColor = colorDef && colorDef.layers && (colorDef.layers[layerId] || colorDef.layers[String(layerId)]);
      const palette = asset.usesPalette ? paletteForLayer(palettes, tag, opts) : null;
      if (asset.usesPalette && palette) bm = applyPaletteAndTint(bm, palette, useTint);
      else if (layColor && layColor.color != null) {
        const c = layColor.color >>> 0;
        bm = multiplyTint(bm, (c >> 16) & 255, (c >> 8) & 255, c & 255);
      } else {
        bm = { w: bm.w, h: bm.h, data: new Uint8ClampedArray(bm.data) };
      }

      const off = layerOffset(vis, layerId, dir, animId, tick);
      const pos = assetDrawXY(asset, bm, off);
      parts.push({
        bm,
        ink: layerInk(vis, layerId, dir),
        layerId,
        z: layerZ(vis, layerId, dir),
        x: pos.x,
        y: pos.y,
      });
    }
    if (!parts.length) {
      // Visualization present but layers/dirs failed to resolve → raw assets.
      return renderFromAssets(canvas, json, atlas, palettes, Object.assign({}, opts, { dir, size }), useTint);
    }
    const r = composite(parts, canvas, opts.scalePx != null ? opts.scalePx : 1);
    r.animId = animId;
    r.tick = tick;
    return r;
  }

  function canPreview(hab) {
    if (!hab || !hab.files) return false;
    let hasJson = false, hasPng = false;
    for (const n of hab.files.keys()) {
      if (/\.json$/i.test(n)) hasJson = true;
      if (/\.png$/i.test(n)) hasPng = true;
    }
    return hasJson && hasPng;
  }

  async function packInfo(hab) {
    const meta = await loadPackMeta(hab);
    if (!meta || !meta.json) return null;
    const json = meta.json;
    const pet = isPetPack(json);
    const vis = pickVis(json, 64);
    const dirs = dirsForPack(json, vis, pet);
    const states = listStates(vis, json, pet);
    const postures = listModes(vis, json, pet);
    const def = pickDefaultAnim(vis, json, pet);
    const pals = meta.palettes;
    const tags = pals ? Object.keys(pals.byTag) : [];
    return {
      name: json.name || '',
      pet,
      colors: listColors(json),
      dirs: dirs.length ? dirs : (pet ? [2] : [0]),
      defaultDir: defaultDir(pet, dirs),
      hasPalette: [...hab.files.keys()].some(n => /pal/i.test(n)),
      multiPalette: tags.length > 1,
      paletteTags: tags.filter(t => t !== '*'),
      paletteFiles: pals ? pals.list.map(p => ({ source: p.source, tags: p.tags, master: p.master, color1: p.color1 })) : [],
      postures,
      states,
      defaultPosture: def,
      stateLabel: pet ? 'pose' : 'state',
      canAnimate: !!(def && def.animated) || states.some(p => p.animated) || postures.some(p => p.play),
    };
  }

  function paletteMetaFor(habOrMeta, fileName) {
    const pals = habOrMeta && habOrMeta.palettes ? habOrMeta.palettes : null;
    return metaForPaletteFile(pals, fileName);
  }

  /**
   * Continuously render an animation onto canvas. Returns a controller { stop, setOpts, refresh }.
   * When animId is "play", sequences every real state/pose using each state's frameRepeat timing.
   */
  function animate(canvas, hab, opts = {}) {
    let stopped = false;
    let raf = 0;
    let tick = opts.tick || 0;
    let last = 0;
    let cur = Object.assign({}, opts);
    let inflight = null;
    let dirty = true;
    let playStates = null;
    let playIdx = 0;
    let playTick = 0;
    let playReady = null;

    const ensurePlay = () => {
      if (playStates) return playStates;
      if (!playReady) {
        playReady = (async () => {
          const meta = await loadPackMeta(hab);
          if (!meta || !meta.json) { playStates = []; return playStates; }
          const pet = isPetPack(meta.json);
          const vis = pickVis(meta.json, 64);
          playStates = listPlayStates(vis, meta.json, pet);
          if (!playStates.length) playStates = [{ id: '0', animId: 0, ticks: 1, animated: false }];
          playIdx = 0;
          playTick = 0;
          return playStates;
        })().catch(() => { playStates = [{ id: '0', animId: 0, ticks: 1 }]; return playStates; });
      }
      return playReady;
    };

    const paint = async () => {
      if (stopped) return;
      let animId = cur.animId != null ? cur.animId : 0;
      let localTick = tick;
      if (isPlayAnim(animId)) {
        await ensurePlay();
        if (stopped) return;
        const st = playStates[playIdx] || playStates[0];
        animId = st ? st.animId : 0;
        localTick = playTick;
      }
      const my = { ...cur, animId, tick: localTick, play: false };
      inflight = render(canvas, hab, my);
      try {
        const r = await inflight;
        if (stopped) return;
        if (!r || !r.ok) canvas.title = (r && r.reason) || 'preview unavailable';
      } catch (e) {
        if (!stopped) canvas.title = e.message || 'preview failed';
      } finally {
        inflight = null;
      }
    };

    const advancePlay = (steps) => {
      if (!playStates || !playStates.length) return;
      let left = steps;
      while (left > 0) {
        const st = playStates[playIdx] || playStates[0];
        const dur = Math.max(1, (st && st.ticks) || 1);
        const room = dur - playTick;
        if (left < room) {
          playTick += left;
          left = 0;
        } else {
          left -= room;
          playTick = 0;
          // Linear through every real state/pose at pack timing (no classname special cases).
          playIdx = (playIdx + 1) % playStates.length;
        }
      }
    };

    const loop = (now) => {
      if (stopped) return;
      if (!last) last = now;
      // play always advances; otherwise honour animate flag (default on).
      const playing = isPlayAnim(cur.animId) || cur.animate !== false;
      if (playing && now - last >= TICK_MS) {
        const steps = Math.max(1, Math.floor((now - last) / TICK_MS));
        last += steps * TICK_MS;
        if (isPlayAnim(cur.animId)) {
          if (playStates) advancePlay(steps);
          else ensurePlay().then(() => { if (!stopped && playStates) { advancePlay(steps); dirty = true; } });
        } else {
          tick = (tick + steps) >>> 0;
        }
        dirty = true;
      }
      if (dirty && !inflight) {
        dirty = false;
        paint();
      }
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return {
      stop() {
        stopped = true;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      },
      setOpts(next) {
        const prevPlay = isPlayAnim(cur.animId);
        const prevAnimId = cur.animId;
        cur = Object.assign({}, cur, next || {});
        if (isPlayAnim(cur.animId)) cur.animate = true;
        if (next && next.tick != null) tick = next.tick;
        if (next && next.animId != null && String(next.animId) !== String(prevAnimId)) {
          tick = 0; last = 0;
          if (isPlayAnim(next.animId)) {
            playIdx = 0; playTick = 0;
            if (!prevPlay) { playStates = null; playReady = null; }
          }
        }
        dirty = true;
      },
      refresh() { dirty = true; },
      get opts() { return { ...cur, tick, playIdx, playTick }; },
    };
  }

  const api = {
    render, animate, canPreview, loadPackMeta, parseTint, listColors, packInfo, isPetPack,
    listPostures, listStates, listPlayStates, listModes, isPlayAnim, pickDefaultAnim, paletteMetaFor, metaForPaletteFile, TICK_MS,
  };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.__habboPetPreview = api;
})();
