// Window styles for Hook's own windows (Settings > Appearance > Window style).
// Each style is cut at runtime from the window art and layouts of the client loaded in this browser,
// read with the extension's asset reader (globalThis.__habboHab) from the loader address
// (globalThis.__habboHook). Nothing from the client is stored in the extension.
(() => {
  'use strict';
  const SPEC = {
    plain: { label: 'Plain', plain: true, native: '#418db0' },
    // Modern is the catalog window: frame style 3 with colour 0x418db0 and the layout's own drop shadow.
    // Its dark band (border 0x376275, body 0x0e3f52) comes from the catalog layout's header background.
    modern: { label: 'Modern', ts: 'u_frame_title', frame: 'habbo_skin_frame_3_xml', win: 'habbo_window_layout_frame_3_xml', tint: 0x418db0, band: ['#376275', '#0e3f52'], close: 'habbo_skin_button_close_3_xml', button: 'habbo_skin_button_shiny_default_xml', tab: 'habbo_skin_button_tab_3_xml', check: 'habbo_skin_button_checkbox_xml' },
    // Clean is the light Illumina frame (style 100); the client has no Illumina tab art, so tabs use the Modern art.
    clean: { label: 'Clean', ts: 'il_frame_title', frame: 'illumina_light_skin_frame_xml', win: 'illumina_light_frame_xml', close: 'illumina_light_skin_button_frame_close_xml', button: 'illumina_light_skin_button_xml', tab: 'habbo_skin_button_tab_3_xml', check: 'illumina_light_skin_checkbox_basic_xml', bodyR: 3 },
    // Dark is the dark Illumina frame (style 200): its own frame, button and scrollbar art; the close
    // button is the one its layout names (style 100). No dark tab or checkbox art exists, so those use Modern / Clean art.
    dark: { label: 'Dark', ts: 'id_frame_title', frame: 'illumina_dark_skin_frame_xml', win: 'illumina_dark_frame_xml', close: 'illumina_light_skin_button_frame_close_xml', button: 'illumina_dark_skin_button_xml', tab: 'habbo_skin_button_tab_3_xml', check: 'illumina_light_skin_checkbox_basic_xml', bodyR: 3, dark: true,
      scroll: { skin: 'illumina_dark_skin_scrollbar_xml', liftV: 'illumina_dark_scrollbar_lift_vertical', trackV: 'illumina_dark_scrollbar_track_vertical', liftH: 'illumina_dark_scrollbar_lift_horizontal', trackH: 'illumina_dark_scrollbar_track_horizontal' } },
    // Leaderboard is the badge leaderboard frame (style 10000): a fixed 96px crest on each side, so windows keep a minimum width.
    leaderboard: { label: 'Leaderboard', ts: 'u_frame_title', title: '#ffffff', titleShadow: '0 1px 0 #333, 0 0 2px rgba(0,0,0,.55)', frame: 'habbo_skin_frame_leaderboard_all_xml', win: 'habbo_window_layout_frame_leaderboard_xml', close: 'habbo_skin_button_close_leaderboard_xml', button: 'habbo_skin_button_shiny_default_xml', tab: 'habbo_skin_button_tab_3_xml', check: 'habbo_skin_button_checkbox_xml', minW: 260, crest: true, mnFace: true },
  };
  const STRETCH = /^(strech|stretch|tiled)$/;

  function engine() {
    const td = new TextDecoder();
    const memo = {};
    const once = (k, fn) => (memo[k] || (memo[k] = fn().catch(e => { delete memo[k]; throw e; })));
    const HAB = () => globalThis.__habboHab;
    const habUrl = () => {
      const H = globalThis.__habboHook || {};
      return H.themeHabUrl || (H.launcherUrl ? new URL('../generated/habbo-window-manager-com.hab', H.launcherUrl).toString() : null);
    };
    const open = () => once('hab', async () => {
      if (!HAB() || !globalThis.__habboHook) throw new Error('extension loader not found');
      const url = habUrl(); if (!url) throw new Error('client asset address unknown');
      const HE = globalThis.__habboHabEdit;
      if (HE && typeof HE.original === 'function') return HE.original('habbo-window-manager-com', url);
      const fImpl = (HE && typeof HE.realFetch === 'function') ? HE.realFetch : fetch;
      const res = await fImpl(url, { cache: 'force-cache', credentials: 'omit' });
      if (!res.ok) throw new Error('asset bundle HTTP ' + res.status);
      return HAB().read(new Uint8Array(await res.arrayBuffer()));
    });
    const file = async n => { const hab = await open(); const x = hab.files.get(n); if (!x) throw new Error('missing asset ' + n); return HAB().ensure(x); };
    const xml = n => once('x:' + n, async () => new DOMParser().parseFromString(td.decode(await file(n)), 'text/xml'));
    const sheet = a => once('s:' + a, async () => createImageBitmap(new Blob([await file(a)], { type: 'image/png' })));

    const skin = n => once('k:' + n, async () => {
      const d = await xml(n), vars = {};
      d.querySelectorAll('variables > variable').forEach(v => { vars[v.getAttribute('key')] = v.getAttribute('value'); });
      const res = s => (String(s || '').startsWith('$') ? vars[String(s).slice(1)] : s);
      const num = s => { const x = Number(res(s)); return Number.isFinite(x) ? x : 0; };
      const rect = e => { const r = e.querySelector('Rectangle'); return r ? { x: num(r.getAttribute('x')), y: num(r.getAttribute('y')), w: num(r.getAttribute('width')), h: num(r.getAttribute('height')) } : null; };
      const states = {}, templates = {}, layouts = {};
      d.querySelectorAll('states > state').forEach(s => { states[s.getAttribute('name')] = { layout: s.getAttribute('layout'), template: s.getAttribute('template') }; });
      d.querySelectorAll('templates > template').forEach(t => {
        const ents = {}; t.querySelectorAll('entity').forEach(e => { const r = rect(e); if (r) ents[e.getAttribute('name')] = r; });
        templates[t.getAttribute('name')] = { asset: res(t.getAttribute('asset')), ents };
      });
      d.querySelectorAll('layouts > layout').forEach(l => {
        const ents = [];
        l.querySelectorAll('entities > entity').forEach(e => {
          const sc = e.querySelector('scale'), r = rect(e); if (!r) return;
          ents.push({ name: e.getAttribute('name'), r, h: sc ? sc.getAttribute('horizontal') : 'fixed', v: sc ? sc.getAttribute('vertical') : 'fixed', tint: e.getAttribute('colorize') !== 'false' });
        });
        layouts[l.getAttribute('name')] = ents;
      });
      return { states, templates, layouts };
    });
    const stateOf = (sk, want) => {
      const names = Array.isArray(want) ? want : [want];
      for (const n of names) if (sk.states[n]) return sk.states[n];
      const first = Object.values(sk.states)[0];
      return names.includes('default') && first ? first : null;
    };
    const bounds = ents => ({ w: Math.max(...ents.map(e => e.r.x + e.r.w)), h: Math.max(...ents.map(e => e.r.y + e.r.h)) });

    async function draw(sk, st, W, H, color) {
      const ents = sk.layouts[st.layout], tp = sk.templates[st.template];
      if (!ents || !ents.length || !tp) throw new Error('skin part missing');
      const img = await sheet(tp.asset), B = bounds(ents);
      W = W || B.w; H = H || B.h;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
      for (const e of ents) {
        const s = tp.ents[e.name]; if (!s || !s.w || !s.h) continue;
        const ax = (m, p, sz, d) => (STRETCH.test(m) ? [p, sz + d] : m === 'move' ? [p + d, sz] : m === 'center' ? [p + Math.round(d / 2), sz] : [p, sz]);
        const [x, w] = ax(e.h, e.r.x, e.r.w, W - B.w), [y, h] = ax(e.v, e.r.y, e.r.h, H - B.h);
        const t = document.createElement('canvas'); t.width = s.w; t.height = s.h;
        const tg = t.getContext('2d'); tg.drawImage(img, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h);
        if (color != null && e.tint) {
          const d = tg.getImageData(0, 0, s.w, s.h), p = d.data, r = (color >> 16) & 255, gg = (color >> 8) & 255, b = color & 255;
          for (let i = 0; i < p.length; i += 4) { p[i] = p[i] * r / 255; p[i + 1] = p[i + 1] * gg / 255; p[i + 2] = p[i + 2] * b / 255; }
          tg.putImageData(d, 0, 0);
        }
        if (e.h === 'tiled' || e.v === 'tiled') { g.save(); g.fillStyle = g.createPattern(t, 'repeat'); g.translate(x, y); g.fillRect(0, 0, w, h); g.restore(); }
        else g.drawImage(t, 0, 0, s.w, s.h, x, y, w, h);
      }
      return { c, url: c.toDataURL('image/png'), w: W, h: H, B, ents, px: (x, y) => Array.from(g.getImageData(x, y, 1, 1).data) };
    }
    // Border slices come from the fixed (corner) and moving (far side) parts of the layout; stretch parts only
    // tell which axes stretch. Shine / glow / curve overlays and the empty "null" part never move the slice lines.
    const slices = (ents, B) => {
      const real = ents.filter(e => e.r.w && e.r.h && !/^shine|^glow|curve|^null$/.test(e.name));
      const axis = (pos, size, key, total) => {
        const S = real.filter(e => STRETCH.test(e[key]));
        if (!S.length) return [0, 0];
        const fx = real.filter(e => e[key] === 'fixed'), mv = real.filter(e => e[key] === 'move');
        const lo = fx.length ? Math.max(...fx.map(e => e.r[pos] + e.r[size])) : Math.min(...S.map(e => e.r[pos]));
        const hi = mv.length ? total - Math.min(...mv.map(e => e.r[pos])) : total - Math.max(...S.map(e => e.r[pos] + e.r[size]));
        return lo + hi < total ? [lo, hi] : [0, 0];
      };
      const [l, r] = axis('x', 'w', 'h', B.w), [t, b] = axis('y', 'h', 'v', B.h);
      return { t, r, b, l };
    };
    const bimg = (d, s) => (s.t + s.r + s.b + s.l ? `border-style:solid;border-width:${s.t}px ${s.r}px ${s.b}px ${s.l}px;border-image:url(${d.url}) ${s.t} ${s.r} ${s.b} ${s.l} fill stretch;` : '');

    // Some skins (Illumina buttons) leave a margin around the button for a hover glow; cut to the button itself.
    const trim = d => {
      const core = d.ents.filter(e => !/^glow/.test(e.name) && e.r.w && e.r.h);
      const x0 = Math.min(...core.map(e => e.r.x)), y0 = Math.min(...core.map(e => e.r.y));
      const w = Math.max(...core.map(e => e.r.x + e.r.w)) - x0, h = Math.max(...core.map(e => e.r.y + e.r.h)) - y0;
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(d.c, x0, y0, w, h, 0, 0, w, h);
      return { c, url: c.toDataURL('image/png'), w, h, B: { w, h }, ents: core.map(e => Object.assign({}, e, { r: { x: e.r.x - x0, y: e.r.y - y0, w: e.r.w, h: e.r.h } })) };
    };

    const part = (name, states, W, H, tint) => {
      if (!name) return Promise.resolve(null);
      const key = 'p:' + name + ':' + states.join(',') + ':' + (W || 0) + ':' + (H || 0) + ':' + (tint == null ? '' : tint);
      return once(key, async () => {
        try {
          const sk = await skin(name);
          const resolved = []; let last = null;
          for (const want of states) {
            const st = stateOf(sk, want) || last; if (!st) return null;
            resolved.push(st); last = st;
          }
          return await Promise.all(resolved.map(async st => {
            let d = await draw(sk, st, W, H, tint);
            if (d.ents.some(e => /^glow/.test(e.name))) d = trim(d);
            d.slices = slices(d.ents, d.B);
            return d;
          }));
        } catch (e) { return null; }
      });
    };

    const geometry = winName => once('g:' + winName, async () => {
      const d = await xml(winName), root = d.querySelector('layout'), at = (e, k) => Number(e.getAttribute(k));
      const tb = d.querySelector('[name="titlebar"]'), ca = d.querySelector('[name="content_area"]'), cl = d.querySelector('[name="header_button_close"]');
      if (!root || !tb || !ca) throw new Error('window layout missing');
      const G = { W: at(root, 'width'), H: at(root, 'height'), tx: at(tb, 'x'), ty: at(tb, 'y'), tw: at(tb, 'width'), th: at(tb, 'height'), cx: at(ca, 'x'), cy: at(ca, 'y'), cw: at(ca, 'width'), ch: at(ca, 'height') };
      const sh = d.querySelector('DropShadowFilter');
      if (sh) { const a = at(sh, 'angle') * Math.PI / 180, dist = at(sh, 'distance'); G.shadow = `drop-shadow(${Math.round(Math.cos(a) * dist)}px ${Math.round(Math.sin(a) * dist)}px ${Math.round(at(sh, 'blurX') / 2)}px rgba(0,0,0,${at(sh, 'alpha')}))`; }
      if (cl && tb.tagName === 'container') G.close = { x: at(cl, 'x'), y: at(cl, 'y'), w: at(cl, 'width'), h: at(cl, 'height') };
      return G;
    });

    const titleColor = ts => once('tc:' + ts, async () => {
      try {
        const css = td.decode(await file('text_styles_css'));
        const m = new RegExp('(?:^|\\n)' + ts + '\\s*\\{([^}]*)\\}').exec(css);
        const c = m && /(?:^|[;\s])color:\s*(#[0-9a-f]{6})\b/i.exec(m[1]);
        return c ? c[1] : '#000000';
      } catch (e) { return '#000000'; }
    });

    // The close button art is one bitmap with its symbol baked in. For the minimize / pop-out buttons the
    // same bitmap is reused with only the symbol removed (each symbol pixel takes the colour of its row
    // beside it), and Hook's own glyph is drawn on top in the symbol's colour.
    function blank(d) {
      if (d._blank) return d._blank;
      const W = d.w, H = d.h;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d'); g.drawImage(d.c, 0, 0);
      const im = g.getImageData(0, 0, W, H), p = im.data, ins = 2;
      const L = i => p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11, at = (x, y) => (y * W + x) * 4;
      const mask = new Uint8Array(W * H); let n = 0, cr = 0, cg = 0, cb = 0;
      for (let y = ins; y < H - ins; y++) {
        const a = L(at(ins, y)), b = L(at(W - 1 - ins, y));
        for (let x = ins; x < W - ins; x++) {
          const i = at(x, y), l = L(i);
          if (p[i + 3] > 200 && Math.abs(l - a) > 45 && Math.abs(l - b) > 45) { mask[y * W + x] = 1; n++; cr += p[i]; cg += p[i + 1]; cb += p[i + 2]; }
        }
      }
      const grown = new Uint8Array(W * H);
      for (let y = ins; y < H - ins; y++) for (let x = ins; x < W - ins; x++) {
        let m = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m |= mask[(y + dy) * W + x + dx];
        grown[y * W + x] = m;
      }
      const src = new Uint8ClampedArray(p);
      for (let y = ins; y < H - ins; y++) for (let x = ins; x < W - ins; x++) {
        if (!grown[y * W + x]) continue;
        let sx = x; while (sx >= ins && grown[y * W + sx]) sx--;
        if (sx < ins) { sx = x; while (sx < W - ins && grown[y * W + sx]) sx++; }
        if (sx < ins || sx >= W - ins) continue;
        const si = at(sx, y), di = at(x, y);
        p[di] = src[si]; p[di + 1] = src[si + 1]; p[di + 2] = src[si + 2]; p[di + 3] = src[si + 3];
      }
      g.putImageData(im, 0, 0);
      d._blank = { url: c.toDataURL('image/png'), w: W, h: H, ink: n ? hex6(((cr / n | 0) << 16) | ((cg / n | 0) << 8) | (cb / n | 0)) : '#ffffff' };
      return d._blank;
    }

    // Builds the override CSS for Hook's windows from one client style. Selectors mirror the ones
    // Hook's own skin uses for style 0, so every Hook window (.panel.habbo) follows the chosen style.
    const P = '.panel.habbo:not(#ws)';
    const hex6 = c => '#' + ((c >>> 0) & 0xffffff).toString(16).padStart(6, '0');

    // Plain: flat window, no client art. Colours are the ones the Modern/catalog style uses.
    const plainCss = () => {
      const body = '#e9e9e1', red = 'linear-gradient(#f06a5c 0 2px,#dd4537 2px 50%,#bc3b2f 50%)', btn = 'linear-gradient(#fff 0 50%,#ececea 50%)';
      const xs = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 11 11' shape-rendering='crispEdges'%3E%3Cpath d='M1 1h2v1h1v1h1v1h1V3h1V2h1V1h2v2H9v1H8v1H7v1h1v1h1v1h1v2H8V9H7V8H6V7H5v1H4v1H3v2H1V9h1V8h1V7h1V6h1V5H4V4H3V3H2V2H1z' fill='%23fff'/%3E%3C/svg%3E\")";
      return `
  ${P}{border:1px solid #000;border-image:none;border-radius:6px;background:${body};box-shadow:0 6px 18px rgba(0,0,0,.35);padding:0;--bg:${body};--bg3:${body}}
  ${P}.min,${P}.cpt{border-width:1px}
  ${P} .hd,${P}.min .hd,${P}.cpt .hd{height:27px;margin:0;padding:0 4px 0 6px;background:#418db0;box-shadow:inset 0 2px 0 rgba(255,255,255,.2);border:0;border-bottom:1px solid #000;border-radius:5px 5px 0 0}
  ${P}.min .hd,${P}.cpt .hd{border-bottom:0;border-radius:5px}
  ${P} .hd .t{color:#fff;line-height:27px}${P} .hd .t > span{background:none;line-height:27px}
  ${P} .x,${P} .mn{width:19px;height:19px;padding:0;margin:0;border:1px solid #000;border-radius:4px;box-sizing:border-box;background:${red};box-shadow:inset 0 0 0 1px rgba(255,255,255,.2);color:#fff;text-align:center;font:bold 11px/17px HabboVolter,Ubuntu,sans-serif;text-shadow:none}
  ${P} .x{background:${xs} center/11px 11px no-repeat,${red}}
  ${P} .x:hover,${P} .mn:hover{filter:brightness(1.1);color:#fff}${P} .x:active,${P} .mn:active{filter:brightness(.88)}
  ${P} .body{margin:0;background:${body};border:0;border-radius:0 0 5px 5px}
  ${P} button{border:1px solid #000;border-image:none;border-radius:4px;background:${btn};box-shadow:inset 0 0 0 1px rgba(255,255,255,.7);min-height:22px;line-height:18px;padding:0 8px}
  ${P} button:hover{border-image:none;filter:brightness(1.04)}${P} button:active,${P} button.on{border-image:none;filter:brightness(.88)}${P} button:disabled{border-image:none;filter:none;color:#9a9a94}
  ${P} .tabs,${P} .pltabs{background:${body};border-bottom:1px solid #000}
  ${P} .tab,${P} .pltab{border:1px solid #8f8f88;border-image:none;border-bottom:0;border-radius:5px 5px 0 0;background:#d1d0ca;height:auto;line-height:normal;padding:3px 12px;color:#6f6f6e;margin-bottom:-1px}
  ${P} .tab:hover,${P} .pltab:hover{border-image:none;background:#dcdcd4}
  ${P} .tab.sel,${P} .pltab.sel{border-image:none;border-color:#000;border-bottom:1px solid ${body};background:${body};color:#1b1d1f;padding-bottom:4px}
  ${P} input[type=checkbox]{width:15px;height:15px;background:#fff;border:1px solid #000;border-radius:3px;box-sizing:border-box}
  ${P} input[type=checkbox]:checked{background:#fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9' shape-rendering='crispEdges'%3E%3Cpath d='M1 4h2v1h1v1h1V5h1V4h1V3h1V2h1v2H8v1H7v1H6v1H5v1H4V7H3V6H2V5H1z' fill='%23000'/%3E%3C/svg%3E") center/11px no-repeat}
  `;
    };

    // Dark styles: Hook's colour variables are set inline per window, so the dark values need !important.
    const darkCss = bg => {
      const ink = '#e6e4dc', field = '#171512';
      return `
  ${P}{--bg:${bg}!important;--bg2:#2e2b25!important;--bg3:#2a2722!important;--ink:${ink}!important;--mut:#a9a59b!important;--line:#000!important;--line2:#4a463d!important;--hov:#36322b!important;--sel:#4a4436!important;--field:${field}!important;--in:#7ccf7c!important;--out:#ff9f73!important;--ok:#7ccf7c!important;--bad:#ff8a73!important;color:${ink}}
  ${P} .body{color:${ink}}
  ${P} button{color:#f2f0e8}${P} button:disabled{color:#77736a}
  ${P} button:hover{filter:brightness(1.3)}${P} button:active,${P} button.on{filter:brightness(.8)}
  ${P} .tab,${P} .pltab{color:#000}
  ${P} input[type=text],${P} input[type=search],${P} input[type=number],${P} input[type=password],${P} textarea,${P} select{background:${field};color:${ink};border:1px solid #000}
  ${P} input::placeholder,${P} textarea::placeholder{color:#8a867c}
  `;
    };

    // Scrollbars from a style's own scrollbar skin (lift = thumb, track = groove; no arrow buttons).
    const scrollParts = sc => once('sc:' + sc.skin, async () => {
      const sk = await skin(sc.skin);
      const get = async (layout, template) => { const d = await draw(sk, { layout, template }); d.slices = slices(d.ents, d.B); return d; };
      return Promise.all([get(sc.liftV, 'lift_vertical_default'), get(sc.trackV, 'track_vertical_default'), get(sc.liftH, 'lift_horizontal_default'), get(sc.trackH, 'track_horizontal_default')]);
    });
    function scrollCssFrom([lv, tv, lh, th], bg) {
      const PX = 'image-rendering:pixelated;', W = lv.w;
      return `
  ${P} ::-webkit-scrollbar{width:${W}px;height:${W}px;background:${bg}}
  ${P} ::-webkit-scrollbar-button,${P} ::-webkit-scrollbar-button:vertical:start:decrement,${P} ::-webkit-scrollbar-button:vertical:end:increment,${P} ::-webkit-scrollbar-button:horizontal:start:decrement,${P} ::-webkit-scrollbar-button:horizontal:end:increment{display:none!important;width:0;height:0}
  ${P} ::-webkit-scrollbar-track:vertical{background:none;${PX}${bimg(tv, tv.slices)}}
  ${P} ::-webkit-scrollbar-track:horizontal{background:none;${PX}${bimg(th, th.slices)}}
  ${P} ::-webkit-scrollbar-thumb:vertical{background:none;min-height:${lv.h}px;${PX}${bimg(lv, lv.slices)}}
  ${P} ::-webkit-scrollbar-thumb:horizontal{background:none;min-width:${lh.w}px;${PX}${bimg(lh, lh.slices)}}
  ${P} ::-webkit-scrollbar-corner{background:${bg}}
  `;
    }

    // Leaderboard frame variants (badge leaderboard themes); each has its own skin with the same layout.
    const LB = { all: 'habbo_skin_frame_leaderboard_all_xml', ach: 'habbo_skin_frame_leaderboard_ach_xml', uncommon: 'habbo_skin_frame_leaderboard_rarity_uncommon_xml', rare: 'habbo_skin_frame_leaderboard_rarity_1_xml', epic: 'habbo_skin_frame_leaderboard_rarity_2_xml', mythical: 'habbo_skin_frame_leaderboard_rarity_3_xml', legendary: 'habbo_skin_frame_leaderboard_rarity_4_xml', unique: 'habbo_skin_frame_leaderboard_rarity_5_xml' };
    const lbSkin = async v => {
      const want = LB[v] || LB.all;
      try {
        const hab = await open();
        if (hab.files.has(want)) return want;
        if (v === 'uncommon') for (const n of hab.files.keys()) if (/^habbo_skin_frame_leaderboard_rarity_uncom/i.test(n)) return n;
      } catch (e) {}
      return want;
    };
    const build = (id, variant) => once('b:' + id + (id === 'leaderboard' ? ':' + (LB[variant] ? variant : 'all') : ''), async () => {
      const S0 = SPEC[id]; if (!S0) throw new Error('unknown style');
      if (S0.plain) return { css: plainCss(), native: S0.native };
      const [fr, G, close, btn, tab, chk, title, scParts] = await Promise.all([
        (id === 'leaderboard' ? lbSkin(variant).then(skin) : skin(S0.frame)).then(fsk => draw(fsk, stateOf(fsk, 'default'), 0, 0, S0.tint)),
        geometry(S0.win),
        part(S0.close, ['default', 'hovering', 'pressed']),
        part(S0.button, ['default', 'hovering', 'pressed', 'disabled']),
        part(S0.tab, ['default', 'hovering', 'selected']),
        part(S0.check, ['default', 'selected']),
        S0.title ? Promise.resolve(S0.title) : titleColor(S0.ts),
        S0.scroll ? scrollParts(S0.scroll) : Promise.resolve(null),
      ]);
      const frS = slices(fr.ents, fr.B);
      const gone = [['close', close], ['button', btn], ['tab', tab], ['checkbox', chk]].filter(x => !x[1]).map(x => x[0]);
      if (gone.length) throw new Error('this client has no ' + gone.join(', ') + ' art for ' + S0.label);
      const btS = btn[0].slices, tbS = tab[0].slices;
      const mn = close.map(blank);
      const bb = Math.min(G.H - G.cy - G.ch, G.tx);
      let br = G.W - G.tx - G.tw, bl = G.tx, hdM = '';
      // Crest frames (title bar narrower than the content): the border follows the content edge and the
      // title bar is inset instead, so content is not clipped by the window's own border.
      if (S0.crest) { const l2 = Math.min(G.tx, G.cx), r2 = Math.min(br, G.W - G.cx - G.cw); hdM = `margin:0 ${br - r2}px 0 ${G.tx - l2}px;`; bl = l2; br = r2; }
      const mt = G.cy - G.ty - G.th, ml = G.cx - bl, mr = (G.W - G.cx - G.cw) - br, mb = (G.H - G.cy - G.ch) - bb;
      // Content colour: the frame art's own centre pixel (the colour the game paints inside this window style).
      const mid = fr.ents.find(e => STRETCH.test(e.h) && STRETCH.test(e.v) && e.r.w && e.r.h) || { r: { x: fr.w >> 1, y: fr.h >> 1, w: 0, h: 0 } }, cp = fr.px(mid.r.x + (mid.r.w >> 1), mid.r.y + (mid.r.h >> 1)), content = cp[3] > 200 ? hex6((cp[0] << 16) | (cp[1] << 8) | cp[2]) : '#e9e9e1';
      const TH = tab[0].h, band = S0.band, R = S0.bodyR || 0, PX = 'image-rendering:pixelated;';
      const dy = G.close ? G.close.y - G.ty - Math.round((G.th - close[0].h) / 2) : 0, hdPad = G.close ? `padding:0 ${Math.max(0, G.W - G.close.x - G.close.w - br)}px 0 ${Math.max(0, 8 - G.tx)}px;` : '';
      const bg = u => `background:url(${u}) 0 0 no-repeat;`, nudge = dy ? `position:relative;top:${dy}px;` : '';
      const css = `
  ${P}{border-width:${G.ty}px ${br}px ${bb}px ${bl}px;border-image:url(${fr.url}) ${frS.t} ${frS.r} ${frS.b} ${frS.l} fill / ${frS.t}px ${frS.r}px ${frS.b}px ${frS.l}px stretch;${G.shadow ? `box-shadow:none;filter:${G.shadow};` : ''}--bg:${content};--bg3:${content};${PX}}
  ${P}.min,${P}.cpt{border-width:${G.ty}px ${br}px ${G.ty}px ${bl}px}
  ${P} .hd,${P}.min .hd,${P}.cpt .hd{height:${G.th}px;background:none;${hdPad}${hdM}}
  ${P} .hd .t{color:${title};line-height:${G.th}px}
  ${P} .hd .t > span{background:none;line-height:${G.th}px}
  ${P} .x{width:${close[0].w}px;height:${close[0].h}px;padding:0;border:0;font-size:0;${nudge}${PX}${bg(close[0].url)}}${P} .x:hover{${bg(close[1].url)}}${P} .x:active{${bg(close[2].url)}}
  ${P} .mn{width:${mn[0].w}px;height:${mn[0].h}px;padding:0;margin:0;border:0;border-radius:0;box-sizing:border-box;${nudge}${PX}${bg(mn[0].url)}color:${mn[0].ink};text-align:center;font:bold 11px/${mn[0].h - 3}px HabboVolter,Ubuntu,sans-serif;text-shadow:none}
  ${P} .mn:hover{${bg(mn[1].url)}color:${mn[1].ink}}${P} .mn:active{${bg(mn[2].url)}color:${mn[2].ink}}
  ${P} .body{margin:${mt}px ${mr}px ${mb}px ${ml}px;background:${content};border:0;border-radius:0 0 ${R}px ${R}px}
  ${P} button{${PX}${bimg(btn[0], btS)}min-height:${btn[0].h}px;line-height:${Math.max(1, btn[0].h - btS.t - btS.b)}px}
  ${P} button:hover{border-image-source:url(${btn[1].url})}${P} button:active,${P} button.on{border-image-source:url(${btn[2].url})}${P} button:disabled{border-image-source:url(${btn[3].url})}
  ${P} .tabs,${P} .pltabs{background:${band ? band[1] : content};border:${band ? `2px solid ${band[0]};border-bottom:0` : '0'}}
  ${P} .tab,${P} .pltab{${PX}${bimg(tab[0], tbS)}height:${TH - 1}px;line-height:${TH - tbS.t - 2}px}
  ${P} .tab:hover,${P} .pltab:hover{border-image-source:url(${tab[1].url})}${P} .tab.sel,${P} .pltab.sel{border-image-source:url(${tab[2].url})}
  ${P} input[type=checkbox]{width:${chk[0].w}px;height:${chk[0].h}px;${PX}${bg(chk[0].url)}}${P} input[type=checkbox]:checked{${bg(chk[1].url)}}
  `;
      let extra = '';
      if (S0.minW) extra += `${P}{min-width:${S0.minW}px!important}\n`;
      // Close art that is a bare X with no button face: the minimize / pop-out buttons get a plain
      // silver button face instead, so no X shows under their own glyph.
      if (S0.mnFace) extra += '\n' + [
        P + ' .mn{background-image:none;background:linear-gradient(#f4f5f7 0 45%,#dfe3e9 45% 100%);border:1px solid #3c4046;border-radius:3px;box-shadow:inset 0 0 0 1px #fff;color:#2b2e33}',
        P + ' .mn:hover{background-image:none;background:linear-gradient(#fff 0 45%,#eaecf0 45% 100%);color:#2b2e33}',
        P + ' .mn:active{background-image:none;background:linear-gradient(#cfd4dc 0 45%,#dde1e7 45% 100%);color:#2b2e33}',
      ].join('\n') + '\n';
      if (S0.titleShadow) extra += `${P} .hd .t{text-shadow:${S0.titleShadow}}\n`;
      if (S0.dark) extra += darkCss(content);
      if (scParts) extra += scrollCssFrom(scParts, content);
      return { css: css + extra, native: S0.tint ? hex6(S0.tint) : null, content };
    });

    return { build, open };
  }

  const eng = engine();
  const ready = () => { const H = globalThis.__habboHook || {}; return !!(globalThis.__habboHab && (H.themeHabUrl || H.launcherUrl)); };
  globalThis.__habboWinStyle = Object.freeze({
    styles: Object.freeze([['default', 'Default'], ...Object.entries(SPEC).map(([id, s]) => [id, s.label])]),
    has: id => id === 'default' || Object.prototype.hasOwnProperty.call(SPEC, id),
    ready,
    warm: () => (ready() ? eng.open().catch(() => null) : Promise.resolve(null)),
    build: (id, variant) => eng.build(id, variant),
    leaderboardVariants: Object.freeze(['all', 'ach', 'uncommon', 'rare', 'epic', 'mythical', 'legendary', 'unique']),
  });
})();
