(() => {
  const HAB = globalThis.__habboHab;
  const td = new TextDecoder();
  const xml = u8 => new DOMParser().parseFromString(td.decode(u8), 'text/xml');
  const BUNDLE = 'habbo-window-manager-com';

  function habUrl(H) {
    if (H.themeHabUrl) return H.themeHabUrl;                    // test/override
    if (H.launcherUrl) return new URL(`../generated/${BUNDLE}.hab`, H.launcherUrl).toString();   // same rule the launcher uses
    return null;
  }

  function skin(doc) {
    const vars = {}; for (const v of doc.querySelectorAll('variables > variable')) vars[v.getAttribute('key')] = v.getAttribute('value');
    const num = s => { s = String(s); return s.startsWith('$') ? Number(vars[s.slice(1)]) : Number(s); };
    const rect = el => { const r = el.querySelector('Rectangle'); return r ? { x: num(r.getAttribute('x')), y: num(r.getAttribute('y')), w: num(r.getAttribute('width')), h: num(r.getAttribute('height')) } : null; };
    const templates = {}, layouts = {};
    for (const t of doc.querySelectorAll('templates > template')) {
      const ents = {}; for (const e of t.querySelectorAll('entity')) { const r = rect(e); if (r) ents[e.getAttribute('name')] = r; }
      templates[t.getAttribute('name')] = ents;
    }
    for (const l of doc.querySelectorAll('layouts > layout')) {
      const ents = []; for (const e of l.querySelectorAll('entities > entity')) {
        const sc = e.querySelector('scale'); const r = rect(e); if (!r) continue;
        ents.push({ name: e.getAttribute('name'), r, h: sc ? sc.getAttribute('horizontal') : 'fixed', v: sc ? sc.getAttribute('vertical') : 'fixed', tint: e.getAttribute('colorize') !== 'false' });
      }
      layouts[l.getAttribute('name')] = ents;
    }
    return { vars, templates, layouts };
  }
  function piece(img, sk, template, name) {
    const r = sk.templates[template] && sk.templates[template][name]; if (!r || !r.w || !r.h) throw new Error(`skin piece ${template}/${name} missing`);
    const c = document.createElement('canvas'); c.width = r.w; c.height = r.h; const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    return { url: c.toDataURL('image/png'), w: r.w, h: r.h };
  }
  const bounds = ents => ({ w: Math.max(...ents.map(e => e.r.x + e.r.w)), h: Math.max(...ents.map(e => e.r.y + e.r.h)) });
  function draw(img, sk, layout, template, W, H, color) {
    const ents = sk.layouts[layout], src = sk.templates[template]; if (!ents || !src) throw new Error(`skin ${layout}/${template} missing`);
    const B = bounds(ents); W = W || B.w; H = H || B.h;
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    for (const e of ents) {
      const s = src[e.name]; if (!s || !s.w || !s.h) continue;
      const ax = (m, p, sz, d) => m === 'move' ? [p + d, sz] : (m === 'strech' || m === 'tiled') ? [p, sz + d] : [p, sz];
      const [x, w] = ax(e.h, e.r.x, e.r.w, W - B.w), [y, h] = ax(e.v, e.r.y, e.r.h, H - B.h);
      const t = document.createElement('canvas'); t.width = s.w; t.height = s.h; const tg = t.getContext('2d');
      tg.drawImage(img, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h);
      if (color != null && e.tint) {
        const d = tg.getImageData(0, 0, s.w, s.h), p = d.data, cr = (color >> 16) & 255, cg = (color >> 8) & 255, cb = color & 255;
        for (let i = 0; i < p.length; i += 4) { p[i] = p[i] * cr / 255; p[i + 1] = p[i + 1] * cg / 255; p[i + 2] = p[i + 2] * cb / 255; }
        tg.putImageData(d, 0, 0);
      }
      if (e.h === 'tiled' || e.v === 'tiled') { g.save(); g.fillStyle = g.createPattern(t, 'repeat'); g.translate(x, y); g.fillRect(0, 0, w, h); g.restore(); }
      else g.drawImage(t, 0, 0, s.w, s.h, x, y, w, h);
    }
    return { url: c.toDataURL('image/png'), w: W, h: H, B, ents };
  }
  // Border slices come from the fixed (corner) and moving (far side) parts of the layout; stretch parts only
  // tell which axes stretch. Shine / glow / curve overlays and the empty "null" part never move the slice lines.
  const STRETCH = /^(strech|stretch|tiled)$/;
  function slices(ents, B) {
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
  }
  const bimg = (d, s) => `border-style:solid;border-width:${s.t}px ${s.r}px ${s.b}px ${s.l}px;border-image:url(${d.url}) ${s.t} ${s.r} ${s.b} ${s.l} fill stretch;`;

  const yieldMain = () => new Promise(r => setTimeout(r, 0));
  async function load(H, fetchImpl = fetch) {
    const url = habUrl(H); if (!url) throw new Error('client asset URL unknown (launcher not seen yet)');
    const HE = globalThis.__habboHabEdit;
    let hab;
    if (fetchImpl === fetch && HE && typeof HE.original === 'function') {
      hab = await HE.original(BUNDLE, url);
    } else {
      const fImpl = (fetchImpl === fetch && HE && typeof HE.realFetch === 'function') ? HE.realFetch : fetchImpl;
      const res = await fImpl(url, { cache: 'force-cache', credentials: 'omit' });
      if (!res.ok) throw new Error(`asset bundle HTTP ${res.status}`);
      hab = await HAB.read(new Uint8Array(await res.arrayBuffer()));
    }
    await yieldMain();
    const f = async n => { const x = hab.files.get(n); if (!x) throw new Error('missing asset ' + n); return HAB.ensure(x); };
    const [elemB, textCssB, sheetB, frameB, headerB, closeB, buttonB, scrollB, tabB, checkB, wlB] = await Promise.all([
      f('habbo_element_description_xml'),
      f('text_styles_css'),
      f('habbo_blue_skin_png'),
      f('habbo_skin_frame_xml'),
      f('habbo_skin_header_xml'),
      f('habbo_skin_button_close_xml'),
      f('habbo_skin_button_default_xml'),
      f('habbo_skin_scrollbar_xml'),
      f('habbo_skin_button_tab_xml'),
      f('habbo_skin_button_checkbox_xml'),
      f('habbo_window_layout_frame_xml'),
    ]);
    const elem = xml(elemB);
    const colorOf = (type, style) => { const w = elem.querySelector(`window[type="${type}"][style="${style}"]`); const c = w && w.getAttribute('color'); return c ? parseInt(c, 16) & 0xffffff : null; };
    const ORIG_FRAME = 0x418db0;
    const frameColor = ORIG_FRAME, headerColor = ORIG_FRAME;
    const titleStyle = /frame_title\s*\{([^}]*)\}/.exec(td.decode(textCssB));
    const titleColor = titleStyle && (/color:\s*(#[0-9a-f]{6})/i.exec(titleStyle[1]) || [])[1] || '#ffffff';
    const sheet = await createImageBitmap(new Blob([sheetB], { type: 'image/png' }));
    await yieldMain();
    const frame = skin(xml(frameB)), header = skin(xml(headerB)), close = skin(xml(closeB));
    const button = skin(xml(buttonB)), scroll = skin(xml(scrollB)), tab = skin(xml(tabB)), check = skin(xml(checkB));
    const firstLayout = s => Object.keys(s.layouts).find(k => k !== 'null');
    // window geometry from the frame's window layout (title bar and content area rectangles)
    const wl = xml(wlB), wroot = wl.querySelector('layout');
    const at = (el, k) => Number(el.getAttribute(k));
    const tbar = wl.querySelector('header[name="titlebar"]'), carea = wl.querySelector('container[name="content_area"]');
    const G = { W: at(wroot, 'width'), H: at(wroot, 'height'), tx: at(tbar, 'x'), ty: at(tbar, 'y'), th: at(tbar, 'height'), cx: at(carea, 'x'), cy: at(carea, 'y'), cw: at(carea, 'width'), ch: at(carea, 'height') };
    G.cr = G.W - G.cx - G.cw; G.cb = G.H - G.cy - G.ch;   // content insets right/bottom
    const fr = draw(sheet, frame, 'frame', 'default_frame', 0, 0, frameColor), frS = slices(fr.ents, fr.B);
    await yieldMain();
    const hd = draw(sheet, header, 'header', 'default_header_mode', 48, 15, headerColor);
    const cl = ['default_button_mode', 'hovering_button_mode', 'pressed_button_mode'].map(t => draw(sheet, close, firstLayout(close), t));
    const bl = firstLayout(button), bt = ['default_button', 'hovering_button', 'pressed_button', 'disabled_button'].map(t => draw(sheet, button, bl, t)), btS = slices(bt[0].ents, bt[0].B);
    await yieldMain();
    const tl = firstLayout(tab), tb = ['default_button', 'hovering_button', 'selected_button'].map(t => draw(sheet, tab, tl, t)), tbS = slices(tb[0].ents, tb[0].B);
    const ck = ['default_btn_mode', 'pressed_btn_mode'].map(t => draw(sheet, check, firstLayout(check), t));
    const SB = {};
    for (const [st, tpl] of [['n', 'default'], ['p', 'pressed']]) {
      SB['vtop' + st] = piece(sheet, scroll, `lift_vertical_${tpl}`, 'top'); SB['vmid' + st] = piece(sheet, scroll, `lift_vertical_${tpl}`, 'mid'); SB['vbtm' + st] = piece(sheet, scroll, `lift_vertical_${tpl}`, 'btm'); SB['vgrd' + st] = piece(sheet, scroll, `lift_vertical_${tpl}`, 'grd');
      SB['hlft' + st] = piece(sheet, scroll, `lift_horizontal_${tpl}`, 'lft'); SB['hcnt' + st] = piece(sheet, scroll, `lift_horizontal_${tpl}`, 'cnt'); SB['hrgt' + st] = piece(sheet, scroll, `lift_horizontal_${tpl}`, 'rgt'); SB['hgrd' + st] = piece(sheet, scroll, `lift_horizontal_${tpl}`, 'grd');
      for (const d of ['up', 'down', 'left', 'right']) SB['b' + d + st] = piece(sheet, scroll, `button_${d}_${st === 'n' ? 'default' : 'pressed'}`, 'button');
      await yieldMain();
    }
    SB.tv = piece(sheet, scroll, 'track_ver_default', 'track'); SB.th = piece(sheet, scroll, 'track_hor_default', 'track');
    const SBW = SB.tv.w, u = x => x.url;
    const fonts = [], fontBytes = {};
    for (const [fam, name, weight] of [['HabboVolter', 'volter', 'normal'], ['HabboVolter', 'volterb', 'bold']]) {
      try { const b = f(name); const ff = new FontFace(fam, b, { weight }); await ff.load(); document.fonts.add(ff); fonts.push(name); fontBytes[name] = b; } catch (e) { /* optional */ }
    }
    await yieldMain();
    const hex = c => '#' + ((c >>> 0) & 0xffffff).toString(16).padStart(6, '0');
    const css = `
.panel.habbo{border-style:solid;border-width:${G.ty}px ${G.cr}px ${Math.min(G.cb, G.tx)}px ${G.tx}px;border-image:url(${fr.url}) ${frS.t} ${frS.r} ${frS.b} ${frS.l} fill / ${frS.t}px ${frS.r}px ${frS.b}px ${frS.l}px stretch;background:none;box-shadow:4px 4px 6px rgba(0,0,0,.35);padding:0;border-radius:0}
.panel.habbo .hd{margin:0;height:${G.th}px;padding:0 0 0 2px;background:url(${hd.url}) repeat-x;border:0;gap:6px}
.panel.habbo .hd{min-width:0}
.panel.habbo .hd .t{flex:1 1 auto;min-width:0;overflow:hidden;text-align:center;color:${titleColor};font:bold 9px HabboVolter,Ubuntu,Verdana,sans-serif;letter-spacing:0;line-height:15px}
.panel.habbo .hd .t > span{background:${hex(headerColor)};padding:0 8px;display:inline-block;max-width:100%;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:${G.th}px}
.panel.habbo .hd .pill,.panel.habbo .hd .sp{display:none}
.panel.habbo.min,.panel.habbo.cpt{border-width:${G.ty}px ${G.cr}px ${G.ty}px ${G.tx}px}
.panel.habbo.min .body,.panel.habbo.cpt .body{display:none;margin:0}
.panel.habbo.min .hd .t,.panel.habbo.cpt .hd .t{flex:0 1 auto;text-align:left}

.panel.habbo .x{width:15px;height:15px;padding:0;font-size:0;background:url(${cl[0].url})}.panel.habbo .x:hover{background:url(${cl[1].url})}.panel.habbo .x:active{background:url(${cl[2].url})}
.panel.habbo .body{margin:${G.cy - G.ty - G.th}px 0 ${Math.max(0, G.cb - Math.min(G.cb, G.tx))}px 0;background:#fff;border:1px solid #000;border-radius:2px;overflow:clip}
.panel.habbo,.panel.habbo button,.panel.habbo label,.panel.habbo .tabs,.panel.habbo .pltabs,.panel.habbo .hdr,.panel.habbo .ft{font-family:HabboVolter,Ubuntu,Verdana,sans-serif;font-size:9px;-webkit-font-smoothing:none}
.panel.habbo button{${bimg(bt[0], btS)}background:none;box-shadow:none;padding:0 6px;min-height:${bt[0].h}px;line-height:${bt[0].h - btS.t - btS.b}px;color:#000;font-weight:bold}
.panel.habbo button:hover{border-image-source:url(${bt[1].url})}.panel.habbo button:active,.panel.habbo button.on{border-image-source:url(${bt[2].url})}.panel.habbo button:disabled{border-image-source:url(${bt[3].url});color:#888}
.panel.habbo .tabs,.panel.habbo .pltabs{background:#fff;border-bottom:1px solid #000}
.panel.habbo .tab,.panel.habbo .pltab{${bimg(tb[0], tbS)}background:none;border-bottom-width:0;padding:0 8px;height:${tb[0].h - 1}px;line-height:${tb[0].h - tbS.t - 2}px;color:#000;margin-right:1px}
.panel.habbo .tab:hover,.panel.habbo .pltab:hover{border-image-source:url(${tb[1].url})}.panel.habbo .tab.sel,.panel.habbo .pltab.sel{border-image-source:url(${tb[2].url});font-weight:bold;padding-bottom:0}
.panel.habbo input[type=checkbox]{appearance:none;-webkit-appearance:none;width:${ck[0].w}px;height:${ck[0].h}px;margin:0;background:url(${ck[0].url})}.panel.habbo input[type=checkbox]:checked{background:url(${ck[1].url})}
.panel.habbo input[type=text],.panel.habbo input[type=search],.panel.habbo input[type=number],.panel.habbo input[type=password],.panel.habbo textarea,.panel.habbo select{background:#fff;border:1px solid #000;border-radius:2px;color:#000;box-sizing:border-box;height:22px;line-height:16px;padding:0 6px}
.panel.habbo input[type=search]{-webkit-appearance:none;appearance:none}
.panel.habbo textarea{height:auto;min-height:44px;padding:4px 6px;line-height:1.35}
.panel.habbo.plw .body,.panel.habbo[class*="plug-"] .body{overflow:auto;padding:0 1px 3px}

.panel.habbo *{scrollbar-width:auto}
.panel.habbo ::-webkit-scrollbar{width:${SBW}px;height:${SBW}px;background:transparent}
.panel.habbo ::-webkit-scrollbar-track:vertical{background:url(${u(SB.tv)}) repeat-y;image-rendering:pixelated}
.panel.habbo ::-webkit-scrollbar-track:horizontal{background:url(${u(SB.th)}) repeat-x;image-rendering:pixelated}
.panel.habbo ::-webkit-scrollbar-thumb:vertical{box-sizing:border-box;border-top:7px solid transparent;border-bottom:${7}px solid transparent;min-height:24px;image-rendering:pixelated;
  background:url(${u(SB.vgrdn)}) 5px 0/${SB.vgrdn.w}px ${SB.vgrdn.h}px repeat-y padding-box padding-box,url(${u(SB.vtopn)}) 0 0/${SB.vtopn.w}px ${SB.vtopn.h}px no-repeat border-box border-box,url(${u(SB.vbtmn)}) 0 100%/${SB.vbtmn.w}px ${SB.vbtmn.h}px no-repeat border-box border-box,url(${u(SB.vmidn)}) 0 0/${SB.vmidn.w}px ${SB.vmidn.h}px repeat-y border-box border-box}
.panel.habbo ::-webkit-scrollbar-thumb:vertical:active{background:url(${u(SB.vgrdp)}) 5px 0/${SB.vgrdp.w}px ${SB.vgrdp.h}px repeat-y padding-box padding-box,url(${u(SB.vtopp)}) 0 0/${SB.vtopp.w}px ${SB.vtopp.h}px no-repeat border-box border-box,url(${u(SB.vbtmp)}) 0 100%/${SB.vbtmp.w}px ${SB.vbtmp.h}px no-repeat border-box border-box,url(${u(SB.vmidp)}) 0 0/${SB.vmidp.w}px ${SB.vmidp.h}px repeat-y border-box border-box}
.panel.habbo ::-webkit-scrollbar-thumb:horizontal{box-sizing:border-box;border-left:8px solid transparent;border-right:6px solid transparent;min-width:24px;image-rendering:pixelated;
  background:url(${u(SB.hgrdn)}) 0 5px/${SB.hgrdn.w}px ${SB.hgrdn.h}px repeat-x padding-box padding-box,url(${u(SB.hlftn)}) 0 0/${SB.hlftn.w}px ${SB.hlftn.h}px no-repeat border-box border-box,url(${u(SB.hrgtn)}) 100% 0/${SB.hrgtn.w}px ${SB.hrgtn.h}px no-repeat border-box border-box,url(${u(SB.hcntn)}) 0 0/${SB.hcntn.w}px ${SB.hcntn.h}px repeat-x border-box border-box}
.panel.habbo ::-webkit-scrollbar-thumb:horizontal:active{background:url(${u(SB.hgrdp)}) 0 5px/${SB.hgrdp.w}px ${SB.hgrdp.h}px repeat-x padding-box padding-box,url(${u(SB.hlftp)}) 0 0/${SB.hlftp.w}px ${SB.hlftp.h}px no-repeat border-box border-box,url(${u(SB.hrgtp)}) 100% 0/${SB.hrgtp.w}px ${SB.hrgtp.h}px no-repeat border-box border-box,url(${u(SB.hcntp)}) 0 0/${SB.hcntp.w}px ${SB.hcntp.h}px repeat-x border-box border-box}
.panel.habbo ::-webkit-scrollbar-button{display:block;image-rendering:pixelated}
.panel.habbo ::-webkit-scrollbar-button:vertical:start:decrement{width:${SBW}px;height:${SB.bupn.h}px;background:url(${u(SB.bupn)})}.panel.habbo ::-webkit-scrollbar-button:vertical:start:decrement:active{background:url(${u(SB.bupp)})}
.panel.habbo ::-webkit-scrollbar-button:vertical:end:increment{width:${SBW}px;height:${SB.bdownn.h}px;background:url(${u(SB.bdownn)})}.panel.habbo ::-webkit-scrollbar-button:vertical:end:increment:active{background:url(${u(SB.bdownp)})}
.panel.habbo ::-webkit-scrollbar-button:horizontal:start:decrement{height:${SBW}px;width:${SB.bleftn.w}px;background:url(${u(SB.bleftn)})}.panel.habbo ::-webkit-scrollbar-button:horizontal:start:decrement:active{background:url(${u(SB.bleftp)})}
.panel.habbo ::-webkit-scrollbar-button:horizontal:end:increment{height:${SBW}px;width:${SB.brightn.w}px;background:url(${u(SB.brightn)})}.panel.habbo ::-webkit-scrollbar-button:horizontal:end:increment:active{background:url(${u(SB.brightp)})}
.panel.habbo ::-webkit-scrollbar-button:vertical:start:increment,.panel.habbo ::-webkit-scrollbar-button:vertical:end:decrement,.panel.habbo ::-webkit-scrollbar-button:horizontal:start:increment,.panel.habbo ::-webkit-scrollbar-button:horizontal:end:decrement{display:none}
.panel.habbo ::-webkit-scrollbar-corner{background:#fff}`;
    const out = { css, url, fonts, colors: { frame: hex(frameColor), header: hex(headerColor), title: titleColor }, metrics: { window: G, frameSlices: frS, buttonSlices: btS, tabSlices: tbS } };
    saveCache({ v: CV, build: H.build || null, url, t: Date.now(), css, fonts, fontBytes, colors: out.colors, metrics: out.metrics }).catch(() => {});
    return out;
  }
  const CV = 2; let tdb = null;
  const idb = () => tdb || (tdb = new Promise((res, rej) => { const r = indexedDB.open('habboHookTheme', 1); r.onupgradeneeded = () => r.result.createObjectStore('skin'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  async function saveCache(rec) { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('skin', 'readwrite'); t.objectStore('skin').put(rec, 'last'); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  async function cached() {
    const d = await idb(); const rec = await new Promise((res, rej) => { const q = d.transaction('skin').objectStore('skin').get('last'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    if (!rec || rec.v !== CV) return null;
    for (const [name, b] of Object.entries(rec.fontBytes || {})) { try { const ff = new FontFace('HabboVolter', b, { weight: name === 'volterb' ? 'bold' : 'normal' }); await ff.load(); document.fonts.add(ff); } catch {} }
    return { css: rec.css, url: rec.url, fonts: rec.fonts, colors: rec.colors, metrics: rec.metrics, build: rec.build, fromCache: true, t: rec.t };
  }
  async function clearCache() { const d = await idb(); return new Promise(res => { const t = d.transaction('skin', 'readwrite'); t.objectStore('skin').delete('last'); t.oncomplete = res; t.onerror = res; }); }
  // Recolour the blue (chromatic) pixels of every skin PNG in the derived CSS. Greys, black
  function parseHex(s) {
    if (!s) return null; s = String(s).replace('#', '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    let r, g, b;
    if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0]; else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c]; else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function hueDist(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
  function tintImageData(data, refH, tgtH, tgtS) {
    const p = data.data, dH = tgtH - refH;
    for (let i = 0; i < p.length; i += 4) {
      if (p[i + 3] < 10) continue;
      const [h, s, l] = rgbToHsl(p[i], p[i + 1], p[i + 2]);
      if (s < 0.12 || l < 0.06 || l > 0.97) continue;          // leave greys / ink / paper
      if (hueDist(h, refH) > 55) continue;                     // only the skin's blue family
      const ns = tgtS == null ? s : Math.max(0, Math.min(1, s * 0.35 + tgtS * 0.65));
      const [r, g, b] = hslToRgb(h + dH, ns, l);
      p[i] = r; p[i + 1] = g; p[i + 2] = b;
    }
  }
  function loadDataUrl(url) {
    return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
  }
  async function tintDataUrl(url, refH, tgtH, tgtS) {
    const im = await loadDataUrl(url);
    const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height); tintImageData(d, refH, tgtH, tgtS); g.putImageData(d, 0, 0);
    return c.toDataURL('image/png');
  }
  async function recolour(css, hud, baseColors) {
    if (!css) return css;
    const ref = parseHex(baseColors && baseColors.frame || '#418db0') || [65, 141, 176];
    const tgt = parseHex(hud && hud.frame) || ref;
    const [refH] = rgbToHsl(...ref), [tgtH, tgtS] = rgbToHsl(...tgt);
    if (refH === tgtH && Math.abs((rgbToHsl(...ref)[1]) - tgtS) < 0.04 && (!hud || !hud.frame || (baseColors && hud.frame.toLowerCase() === (baseColors.frame || '').toLowerCase()))) return css;
    const urls = [...new Set(css.match(/data:image\/png;base64,[A-Za-z0-9+/=]+/g) || [])];
    const map = {};
    await Promise.all(urls.map(async u => { map[u] = await tintDataUrl(u, refH, tgtH, tgtS); }));
    let out = css;
    for (const [a, b] of Object.entries(map)) out = out.split(a).join(b);
    if (baseColors && baseColors.frame && hud && hud.frame) {
      const re = new RegExp(baseColors.frame.replace(/[.#]/g, '\\$&'), 'gi');
      out = out.replace(re, hud.frame);
    }
    if (baseColors && baseColors.header && hud && hud.frame && baseColors.header.toLowerCase() !== (baseColors.frame || '').toLowerCase()) {
      const re = new RegExp(baseColors.header.replace(/[.#]/g, '\\$&'), 'gi');
      out = out.replace(re, hud.frame);
    }
    return out;
  }
  const api = { piece, load, habUrl, BUNDLE, cached, clearCache, recolour, parseHex };
  globalThis.__habboTheme = api;
})();
