(() => {
  if (!location.pathname.startsWith('/client/')) return;
  if (/conversion-tracking/i.test(location.pathname)) return;
  if (globalThis.__habboHookUI) return;
  const H = globalThis.__habboHook, D = globalThis.__habboDecode, SUM = globalThis.__habboSummary || null;
  let MANUAL = null; try { MANUAL = H.claimManual ? H.claimManual() : null; } catch (e) { console.warn('[habbo-hook] manual send capability unavailable:', e.message); }
  const NOT_TRUSTED = 'Not sent: sending needs a real click on Send (scripts and plugins cannot send)';
  let NAMES = globalThis.__HABBO_NAMES || { build: '?', in: {}, out: {} };
  if (!H || !D) { console.debug('[habbo-hook] ui: hook/decode missing'); return; }

  let ROW = 20; const CAP = 5000;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  const fmtFull = t => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
  let h24 = false;
  const fmtTime = t => { const d = new Date(t), m = pad(d.getMinutes()); if (h24) return `${pad(d.getHours())}:${m}`; const h = d.getHours(); return `${h % 12 || 12}:${m}${h < 12 ? 'am' : 'pm'}`; };
  const plugNames = { t: 0, m: new Map() };
  function byLabel(e) {
    if (!e.by) return '';
    if (e.by === 'you') return 'sent by you';
    if (e.by === 'you (injected)') return 'injected by you';
    const m = /^plugin:(.+)$/.exec(e.by);
    if (m) {
      if (Date.now() - plugNames.t > 2000) { plugNames.t = Date.now(); plugNames.m = new Map(); try { for (const p of globalThis.__habboPlugins.list()) plugNames.m.set(p.id, p.name); } catch {} }
      return (e.dir === 'in' ? 'shown by ' : 'sent by ') + (plugNames.m.get(m[1]) || m[1]);
    }
    return String(e.by);
  }
  const byHtml = e => { const l = byLabel(e); return l ? `<span class="by${/^plugin:/.test(e.by) ? ' plg' : ''}">${esc(l)}</span>` : ''; };
  const fmtSize = n => n < 1024 ? n + ' B' : (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' kB';

  // ---------- state ----------
  const ui = lsGet('habboHook.ui', {});
  const S = {
    entries: [], filtered: [], pausedQ: [], paused: false, follow: ui.follow !== false,
    showIn: ui.showIn !== false, showOut: ui.showOut !== false,
    inc: ui.inc || '', exc: ui.exc || '', q: '', useBundled: null, selected: null, visible: !!ui.visible,
    pend: [], dirty: false, total: 0, compact: !!ui.compact, min: !!ui.min, tab: ui.tab || 'log',
  };
  h24 = !!ui.h24; S.q = ui.q || ''; if (S.compact) ROW = 16;
  const buildKey = () => H.build || 'unknown';
  let names = lsGet('habboHook.names.' + buildKey(), {});
  let namesBuild = buildKey();
  const reloadNames = () => { if (namesBuild !== buildKey()) { namesBuild = buildKey(); names = lsGet('habboHook.names.' + namesBuild, {}); } };
  const saveNames = () => lsSet('habboHook.names.' + namesBuild, names);
  const buildMatches = () => H.build && H.build === NAMES.build;
  const bundledOn = () => (S.useBundled == null ? !!buildMatches() : S.useBundled);
  const tbl = (dir, h) => (bundledOn() ? (NAMES[dir] || {})[h] || null : null);

  function label(dir, h) {
    const u = names[dir + ':' + h];
    if (u && u.n) return { text: u.n, kind: 'user' };
    const t = tbl(dir, h);
    if (t) {
      if (t.n) return { text: t.n + (t.cf === 'l' ? '?' : ''), kind: 'cf-' + (t.cf === 'a' ? 'm' : (t.cf || 'l')), cf: t.cf || 'l' };
      if (dir === 'in' && t.g && t.g.length) return { text: '(' + t.g.join(', ') + ')', kind: 'hint' };
      if (dir === 'out' && t.f) { const m = [...t.f.matchAll(/this\._([a-zA-Z]\w*)/g)].map(x => x[1]); if (m.length) return { text: '(' + m.join(', ') + ')', kind: 'hint' }; }
      return { text: t.c.replace(/^_i/, '#'), kind: 'class' };
    }
    return { text: '', kind: '' };
  }

  // ---------- DOM ----------
  const host = document.createElement('div');
  host.id = 'habbo-hook-host';
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
<style>
:host{all:initial}
*{box-sizing:border-box}
.panel{--bg:#ffffff;--bg2:#eeeeee;--bg3:#f7f7f7;--ink:#000;--mut:#555;--line:#000;--line2:#d0d0d0;--hov:#f3f3f3;--sel:#e8e8e8;--in:#2c6e2c;--out:#a03c1c;--acc:#000;--ok:#2c6e2c;--bad:#8a2f1c;--field:#fff}
.panel.habbo{--bg:#ffffff;--bg2:#eeeeee;--bg3:#ffffff;--ink:#000;--mut:#666;--line:#000;--line2:#d9d9d9;--hov:#eef4f7;--sel:#cfe3ee;--in:#2c6e2c;--out:#a03c1c;--acc:var(--frame,#418db0);--field:#fff}
.panel,.dbgtip{font-family:Verdana,Ubuntu,Arial,sans-serif;font-variant-ligatures:none}
.panel{position:fixed;pointer-events:auto;display:none;flex-direction:column;min-width:min(420px,100vw);min-height:min(320px,100vh);width:980px;height:720px;max-width:100vw;max-height:100vh;background:var(--bg);color:var(--ink);border:1px solid #000;box-shadow:3px 3px 0 rgba(0,0,0,.2);font-size:12px;line-height:1.35;resize:both;overflow:hidden;z-index:2}
.panel.show{display:flex}
.panel,.panel *{user-select:none;-webkit-user-select:none}
.panel input,.panel textarea,.panel [contenteditable],.panel [contenteditable] *,
.panel pre,.panel .detail,.panel .detail *,.panel .hex,.panel .payload,
.panel .clm,.panel .clm *{user-select:text;-webkit-user-select:text}

.hd{display:flex;align-items:center;gap:8px;padding:5px 8px;background:var(--bg2);border-bottom:1px solid var(--line);cursor:move;user-select:none;flex:none;min-width:0}
.hd .t{font-weight:700;flex:1 1 auto;min-width:0;overflow:hidden}
.hd .t > span{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}
.body{flex:1;display:flex;flex-direction:column;min-height:0;min-width:0}
.pill{font-size:10px;padding:1px 6px;background:var(--bg);color:var(--mut);border:1px solid var(--line)}
.pill.ok{color:var(--ok)}.pill.bad{color:var(--bad)}
.sp{flex:1 1 0;min-width:0}
.x,.mn,.pill{flex:none}
.x{cursor:pointer;color:var(--mut);padding:0 4px;font-size:14px;font-weight:700}.x:hover{color:var(--ink)}
.tabs{display:flex;align-items:flex-end;flex-wrap:wrap;gap:2px;padding:4px 8px 0;border-bottom:1px solid var(--line);flex:none;background:var(--bg2);min-width:0}
.tab{padding:3px 10px;border:1px solid var(--line);border-bottom:0;background:var(--bg2);cursor:pointer;user-select:none;margin-bottom:-1px;color:var(--mut)}
.tab.sel{background:var(--bg);color:var(--ink);font-weight:700;padding-bottom:4px}
.tabs .opt{align-self:center;margin-bottom:3px}
.pane{display:none;flex:1;flex-direction:column;min-height:0;min-width:0}.pane.show{display:flex}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:5px 8px;border-bottom:1px solid var(--line);flex:none;min-width:0}
.bar input[type=text]{flex:1 1 8em;min-width:0;max-width:100%}
.bar.more{display:none;background:var(--bg3)}.bar.more.show{display:flex}
button{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);padding:2px 8px;cursor:pointer;box-shadow:none;white-space:nowrap;box-sizing:border-box;min-height:22px;line-height:16px;flex-shrink:0}
button:hover{background:var(--bg2)}button:active,button.on{background:var(--sel)}button:disabled{opacity:.5;cursor:default}button.danger{color:var(--bad)}
button.go{font-weight:700}
input[type=text],input[type=search],input[type=number],input[type=password],textarea,select{font:inherit;color:var(--ink);background:var(--field);border:1px solid var(--line);padding:2px 6px;min-width:0;box-sizing:border-box;height:22px;line-height:16px;vertical-align:middle}
input[type=search]{-webkit-appearance:none;appearance:none}
input[type=search]::-webkit-search-decoration{display:none}
textarea{height:auto;min-height:44px;line-height:1.35;padding:4px 6px}
input[type=text]:focus,input[type=search]:focus,input[type=number]:focus,input[type=password]:focus,textarea:focus,select:focus{outline:1px solid var(--acc);outline-offset:0}
input[type=checkbox]{accent-color:var(--acc);margin:0}
label.c{display:inline-flex;align-items:flex-start;gap:4px;cursor:pointer;color:var(--mut);min-width:0;max-width:100%;white-space:normal}
label.c input{flex:none;margin-top:.2em}
.in{color:var(--in)}.out{color:var(--out)}
.warn{background:#ead3a0;color:#3b2f22;padding:4px 8px;border-bottom:1px solid #b8954a;flex:none;display:none;overflow-wrap:anywhere;min-width:0}.warn.show{display:block}
.warn.err{background:#e8b0b0;border-color:#a44;color:#3a0000}
.hab:has(#hEd.themeed) .fl2{display:none}
#hEd.themeed{padding:0;overflow:auto;min-width:0;min-height:0}
.thed{padding:8px 10px 12px;overflow:auto;flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;gap:6px}
.thed .sec{font-weight:700;margin-top:6px}
.terow{display:flex;align-items:flex-start;gap:8px;flex-wrap:wrap;min-width:0}
.terow label{display:flex;align-items:flex-start;gap:8px;flex:1 1 12em;min-width:0;white-space:normal;overflow-wrap:anywhere}
.terow input[type=color]{width:36px;height:22px;padding:0;border:1px solid #000;background:#fff;cursor:pointer}
.tepresets{display:flex;flex-wrap:wrap;gap:6px}
.tepre{display:inline-flex;align-items:center;gap:6px}
.tepre i{display:inline-block;width:12px;height:12px;border:1px solid #000}
.teprev{display:flex;flex-wrap:wrap;gap:10px;margin:4px 0 8px}
.teprevw{width:160px;border:1px solid #000;box-shadow:2px 2px 0 rgba(0,0,0,.2);background:#fff;font:11px/1.3 Verdana,sans-serif}
.teprevhd{color:#fff;font-weight:700;padding:2px 8px;border-bottom:1px solid #000}
.teprevbd{padding:10px 8px;color:#555;min-height:42px;background:#f7f7f7}
.teother{margin-top:8px}
.thwait{padding:12px;color:#555}
.testat{display:inline-block;font:10px/16px Verdana,sans-serif;padding:0 6px;border:1px solid #000;margin-left:6px;vertical-align:middle;white-space:nowrap}
.testat.live{background:#d4edd4;color:#163}
.testat.reopen{background:#f3e3b8;color:#543}
.testat.reload{background:#edd4d4;color:#611}
.testat .teopen{display:inline-block;width:6px;height:6px;border-radius:50%;background:#163;margin-left:5px;vertical-align:middle;border:1px solid #000}
.main{flex:1;display:flex;flex-direction:column;min-height:0}
.hdr,.row{display:grid;grid-template-columns:54px 34px 42px minmax(0,140px) 44px minmax(0,1fr);gap:6px;padding:0 8px;min-width:0}
.hdr{padding-top:2px;padding-bottom:2px;color:var(--mut);background:var(--bg2);border-bottom:1px solid var(--line);flex:none}
.list{position:relative;overflow:auto;flex:1 1 55%;min-height:90px}
.spacer{width:1px}.rows{position:absolute;left:0;right:0;top:0}
.row{height:var(--row,20px);line-height:var(--row,20px);cursor:pointer;white-space:nowrap;overflow:hidden}
.row:nth-child(even){background:rgba(0,0,0,.025)}
.row:hover{background:var(--hov)}.row.sel{background:var(--sel);outline:1px solid var(--line);outline-offset:-1px}
.row .nm,.row .sm{overflow:hidden;text-overflow:ellipsis}
.row .nm{font-weight:700;color:var(--ink)}
.row .sm{color:#3a4a3a;font-weight:500}
.sm.fb{color:var(--mut);font-weight:400}
.dirb{display:inline-block;min-width:30px;text-align:center;font:bold 10px/16px Verdana,sans-serif;padding:0 5px;border:1px solid;border-radius:2px}
.dirb.in{background:#e6f2e6;border-color:#2c6e2c;color:#1f5a1f}
.dirb.out{background:#f6ebe6;border-color:#a03c1c;color:#8a3014}
.by{font-size:10px;padding:0 4px;margin-right:4px;border:1px solid var(--acc);color:var(--acc)}.by.plg{border-color:#8a6a14;color:#8a6a14}
.nm.user{color:var(--out);font-weight:700}.nm.hint,.nm.class{color:var(--mut);font-style:italic}
.nm.cf-m::after{content:' ~';color:#b07a14}.nm.cf-l{color:var(--mut);font-style:italic}
.cfb{font-size:10px;padding:0 5px;margin-left:6px;font-weight:700;border:1px solid}
.cfb.c{background:#c9d9a8;color:#2f3b18;border-color:#6f8048}.cfb.h{background:#d5e0b8;color:#3f4d22;border-color:#8a9a62}.cfb.m{background:#ead3a0;color:#6b4e14;border-color:#b8954a}.cfb.l{background:#ddd0b8;color:#5c4a36;border-color:#b8a078}.cfb.u{background:#e8cbb8;color:#6e3826;border-color:#b08068}
table.fl{border-collapse:collapse;margin:2px 0 6px;width:100%}
table.fl thead td{padding:2px 6px;color:var(--mut);font-size:10px;border-bottom:1px solid var(--line);background:var(--bg2);white-space:nowrap}
table.fl td{padding:2px 6px;border-bottom:1px solid var(--line2);vertical-align:top;white-space:pre-wrap;word-break:break-all}
table.fl td.k,table.fl td.ty,table.fl td.of{white-space:nowrap;word-break:normal;width:1%}table.fl td.k{color:var(--out);font-weight:700}table.fl td.ty,table.fl td.of{color:var(--mut)}table.fl td.of{text-align:right}
table.fl td.val{font-family:"IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace;font-size:11px}
table.fl td.val pre.pval{margin:2px 0;padding:6px 8px;max-height:220px;overflow:auto;white-space:pre;background:var(--bg2);border:1px solid var(--line2);font:11px/1.4 "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace;user-select:text}
table.fl tr.gs td{color:var(--mut);font-style:italic}
.st{display:flex;gap:6px;align-items:flex-start;margin:4px 0;flex-wrap:wrap;min-width:0}.st input{width:170px;max-width:100%;min-width:0;flex:1 1 8em}
.legend{color:var(--mut);font-size:10px}
.num{text-align:right}.tm{color:var(--mut)}.sz{text-align:right;color:var(--mut);font-size:10px}
.panel.compact{--row:16px;font-size:11px}.panel.compact .row{font-size:11px}
.detail{flex:1 1 45%;min-height:110px;overflow:auto;border-top:1px solid var(--line);background:var(--bg3);padding:6px 8px}
.detail .dtop{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline;margin:0 0 8px;padding:8px 10px;background:var(--bg);border:1px solid var(--line);border-left:4px solid var(--out)}
.detail .dname{font-size:15px;font-weight:700;line-height:1.25;min-width:0;color:var(--ink)}
.detail .dmeta{color:var(--mut);font-size:11px;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center}
.detail .dsum{margin:0 0 10px;padding:0;background:transparent;border:0;font-size:12px;line-height:1.4}
.detail .dsum-box{padding:8px 10px;background:#f7faf4;border:1px solid #c5d4b8;border-left:4px solid #4a7a3a;font-size:13px;line-height:1.45}
.detail .dsum-lab{display:block;font-size:10px;font-weight:700;color:#4a7a3a;text-transform:uppercase;letter-spacing:.04em;margin:0 0 4px}
.detail .dsum-box b{font-weight:700;color:#1d2a1a}
.detail h4{margin:0 0 4px;font-size:12px}
.sec{margin:6px 0 2px;color:var(--mut);font-size:10px;text-transform:uppercase;letter-spacing:.04em}
.detail .sec-fields{margin-top:10px}
.rn{display:flex;gap:6px;align-items:center;margin:4px 0;flex-wrap:wrap}.rn input{flex:1;min-width:110px}
pre{margin:2px 0 6px;padding:5px;background:var(--bg);border:1px solid var(--line);white-space:pre-wrap;word-break:break-all;user-select:text;max-height:200px;overflow:auto}
.src{font-size:10px;padding:0 5px;margin-left:6px;border:1px solid}
.src.g{background:#d5e0b8;color:#3f4d22;border-color:#8a9a62}.src.a{background:#ead3a0;color:#6b4e14;border-color:#b8954a}.src.m{background:#e8cbb8;color:#6e3826;border-color:#b08068}
.note,.legend,.empty,.dlg-text{overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%}
.note{color:var(--mut);font-size:11px;margin:1px 0 4px;white-space:normal}
.hkst{font-size:11px;min-width:0;overflow-wrap:anywhere}.hkst .kv{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:8px;row-gap:1px}.hkst .kv b{font-weight:700}
.hkst ul{list-style:none;margin:3px 0 4px;padding:0}.hkst li{display:grid;grid-template-columns:12px minmax(0,1fr);column-gap:4px;min-width:0}
.hkst .ok{color:var(--ok)}.hkst .bad{color:var(--bad)}.hkst .fb{color:#b07a14}.hkst .hkm{color:var(--mut)}
.hkbar{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-width:0;font-size:11px;line-height:1.35}
.hkbar .hkbuild,.hkbar .hkhotel{font-weight:700;min-width:0;overflow-wrap:anywhere}
.hkbar .hkfeat{color:var(--mut);min-width:0;overflow-wrap:anywhere}
.hkchip{font:bold 10px/16px Verdana,sans-serif;padding:0 6px;border:1px solid;flex:none;max-width:100%;white-space:normal;overflow-wrap:anywhere}
.hkchip.hk-ok{background:#c9d9a8;color:#2f3b18;border-color:#6f8048}
.hkchip.hk-ad{background:#b7ddd4;color:#134e45;border-color:#3d8f80}
.hkchip.hk-fb{background:#ead3a0;color:#6b4e14;border-color:#b8954a}
.hkchip.hk-orig{background:#e4e4e4;color:#555;border-color:#aaa}
.setsec{margin:0;padding:0;border:0;border-bottom:1px solid var(--line2);min-width:0}
.setsec:last-child{border-bottom:0}
.setsum{list-style:none;cursor:pointer;font:bold 10px/18px Verdana,sans-serif;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);display:flex;align-items:center;gap:6px;padding:5px 0;min-width:0;max-width:100%;overflow-wrap:anywhere;white-space:normal;user-select:none}
.setsum::-webkit-details-marker,.setsum::marker{display:none;content:''}
.setsum::before{content:'▶';font-size:8px;line-height:1;color:var(--mut);flex:none}
.setsec[open]>.setsum::before{transform:rotate(90deg)}
.setsum:focus,.setsum:focus-visible{outline:2px solid var(--acc);outline-offset:1px}
.setsec-body{padding:0 0 8px;min-width:0;overflow-wrap:anywhere}
.setreset{font-size:10px;color:var(--mut);margin-top:4px}
.cp{display:flex;gap:4px;flex-wrap:wrap;margin:3px 0;align-items:flex-start;min-width:0}
.cp input[type=text]{flex:1 1 10em;min-width:0;max-width:100%}
.ft{display:flex;gap:10px;padding:3px 8px;color:var(--mut);border-top:1px solid var(--line);background:var(--bg2);flex:none;flex-wrap:wrap;min-width:0}
.toast{color:var(--out);min-width:0;overflow-wrap:anywhere}
.empty{color:var(--mut);padding:14px}
.cbox{padding:8px;overflow:auto;flex:1;display:flex;flex-direction:column;gap:6px;min-width:0;min-height:0}
.cbox textarea{width:100%;min-height:64px;resize:vertical;font-family:"IBM Plex Mono","Ubuntu Mono",ui-monospace,monospace}
.frm{display:grid;grid-template-columns:auto minmax(0,70px) minmax(0,1fr);gap:3px 6px;align-items:start;min-width:0}
.val{padding:4px 6px;border:1px solid var(--line);background:var(--bg3);min-height:22px}
.val .e{color:var(--bad)}.val .w{color:#8a6a14}.val .ok{color:var(--ok);font-weight:700}
.hab{display:flex;flex:1;min-height:0;min-width:0}
.hab .fl2{flex:0 1 240px;width:240px;min-width:160px;max-width:42%;border-right:1px solid var(--line);display:flex;flex-direction:column;min-height:0;background:var(--bg3)}
.hab.searching .fl2{flex:1 1 100%;width:100%;max-width:100%;border-right:0}
.hab.searching .ed2{display:none}
.hab .flhd{flex:none;padding:4px 8px;border-bottom:1px solid var(--line2);background:var(--bg2);min-width:0}
.hab .flhd .pkname{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hab .flhd .pkmeta{color:var(--mut);font-size:10px;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hab .files{flex:1;overflow:auto;background:var(--bg)}
.hab .fi{padding:2px 8px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hab .fi:hover{background:var(--hov)}.hab .fi.sel{background:var(--sel)}.hab .fi.ed{color:var(--out);font-weight:700}
.hab .fi .pk{display:inline-block;min-width:3.2em;color:var(--mut);font-size:10px;margin-right:6px}
.hab .pks{display:flex;flex-direction:column;flex:1;min-height:0;background:var(--bg)}
.hab .pks-bar{flex:none;display:flex;gap:6px;align-items:center;padding:8px;border-bottom:1px solid var(--line2);background:var(--bg2)}
.hab .pks-bar input[type=search]{flex:1;min-width:0;height:26px}
.hab .pks-grid{flex:1;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:8px;padding:8px;align-content:start}
.hab .pks-card{border:1px solid var(--line2);background:var(--bg3);padding:8px 6px 6px;cursor:pointer;text-align:center;min-width:0;border-radius:2px}
.hab .pks-card:hover{background:var(--hov);border-color:var(--line)}
.hab .pks-card:focus{outline:2px solid var(--acc);outline-offset:1px}
.hab .pks-ico{width:48px;height:48px;object-fit:contain;image-rendering:pixelated;display:block;margin:0 auto 6px;background:repeating-conic-gradient(#ececec 0 25%,#fff 0 50%) 0 0/8px 8px;border:1px solid var(--line2)}
.hab .pks-ph{width:48px;height:48px;margin:0 auto 6px;display:flex;align-items:center;justify-content:center;font:bold 11px/1 Verdana,sans-serif;color:var(--mut);background:var(--bg2);border:1px solid var(--line2);text-transform:uppercase}
.hab .pks-nm{font-size:11px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hab .pks-sub{font-size:10px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px}
.hab .pks-empty{padding:18px 12px;color:var(--mut);text-align:center}
.hab .ed2{flex:1 1 220px;display:flex;flex-direction:column;min-width:0;min-height:0;padding:6px 8px;gap:6px;overflow:auto}
.hab .ed2>#hPrevSlot{flex:none}.hab .ed2>#hCeHost{flex:1;min-height:0}
.hab .ed2 textarea{flex:1;width:100%;resize:none;font-family:"IBM Plex Mono","Ubuntu Mono",ui-monospace,monospace;font-size:11px;white-space:pre}
.hab .img{flex:1;overflow:auto;background:repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/16px 16px;border:1px solid var(--line)}
.hab .img img{image-rendering:pixelated;transform-origin:0 0}
.hab .palwrap{display:flex;flex-direction:column;gap:6px;min-width:0;flex:1 1 auto;min-height:0;overflow:auto}
.hab .palgrid{display:flex;flex-wrap:wrap;gap:6px;align-content:flex-start;max-width:100%;padding:2px 0}
.hab .palsw{width:36px;height:36px;border:1px solid #000;padding:0;margin:0;cursor:pointer;display:block;box-sizing:border-box;flex:none;border-radius:2px;box-shadow:none;appearance:none;-webkit-appearance:none}
.hab .palsw.sel{outline:2px solid #000;outline-offset:2px;position:relative;z-index:1}
.hab .palcell{display:flex;flex-direction:column;align-items:center;gap:2px;width:40px}
.hab .palcell .palix{font-size:9px;color:var(--mut);line-height:1;font-variant-numeric:tabular-nums}
.hab .palprev{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap;min-width:0;flex:none;position:sticky;top:0;z-index:2;background:var(--bg3);padding:4px 0 6px}
.hab .palprev-view{flex:none;width:160px;height:160px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;overflow:hidden;background:repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/12px 12px;border:1px solid var(--line);padding:4px}
.hab .palprev-view canvas{image-rendering:pixelated;image-rendering:crisp-edges;display:block;width:150px;height:150px;max-width:100%;max-height:100%;flex:none}
.hab .palprev-side{flex:1;min-width:180px;display:flex;flex-direction:column;gap:6px}
.hab .palprev-side .cp{order:-1}
.hab .binhex{margin:0;padding:6px 8px;max-height:min(280px,40vh);overflow:auto;white-space:pre;font:11px/1.35 "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace;background:var(--bg2);border:1px solid var(--line2);user-select:text;flex:none}
.hab.imgmode .fl2{flex:0 1 200px;width:200px;min-width:140px;max-width:100%}
.hab.imgmode .ed2{padding:4px 6px;overflow:auto;min-width:0;min-height:0}
#p-hab .hbar1 select#hBundle{flex:1 1 14em;min-width:10em;max-width:28em}
#p-hab .hbar2{background:var(--bg3)}
.insp .asset{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:4px 0;border-bottom:1px solid var(--line2);line-height:1.35}
.insp .asset:last-child{border-bottom:0}
.insp .asset .legend{margin:0}
.ie{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;width:100%;overflow:hidden;outline:none}
.ie-main{display:flex;flex:1;min-height:0;min-width:0;gap:6px;overflow:hidden}
.ie-view{flex:1 1 0;min-width:0;overflow:auto;border:1px solid var(--line);background:var(--bg3);min-height:120px}
.ie-wrap{position:relative;margin:6px;background:repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/16px 16px;box-shadow:0 0 0 1px var(--line2)}
.ie-cv{display:block;image-rendering:pixelated;touch-action:none;cursor:crosshair}
.ie-gridov{position:absolute;inset:0;pointer-events:none;background-image:linear-gradient(to right,rgba(0,0,0,.28) 1px,transparent 1px),linear-gradient(to bottom,rgba(0,0,0,.28) 1px,transparent 1px)}
.ie-selov{position:absolute;pointer-events:none;box-sizing:border-box;outline:1px dashed #000;box-shadow:inset 0 0 0 1px #fff;display:none}
.ie-side{flex:0 0 168px;width:168px;min-width:168px;max-width:168px;overflow-x:hidden;overflow-y:auto;box-sizing:border-box}
.ie-sws{display:flex;flex-wrap:wrap;gap:2px}
.ie-s{width:14px;height:14px;border:1px solid var(--line2);cursor:pointer;display:inline-block;box-sizing:border-box}
.ie-sw{display:inline-block;width:26px;height:20px;border:1px solid var(--line2);box-sizing:border-box}.ie-swi{display:block;width:100%;height:100%}
.ie-prevs{display:flex;gap:6px;flex-wrap:wrap;max-width:100%}
.ie-pv{border:1px solid var(--line);background:repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/8px 8px;display:block;line-height:0;max-width:100%;width:100%;overflow:hidden;box-sizing:border-box}
.ie-pv canvas{image-rendering:pixelated;display:block;max-width:100%;height:auto}
.ie-sep{width:8px}.ie button.on{background:var(--sel);font-weight:700;outline:2px solid var(--acc);outline-offset:-2px}
.ie button:disabled{opacity:.5}
.ie input[type=color]{width:30px;height:22px;padding:0}
.lempty{position:absolute;inset:0;display:none;align-items:center;justify-content:center;text-align:center;color:var(--mut);padding:16px;pointer-events:none;line-height:1.7}.lempty.show{display:flex}.lempty button{pointer-events:auto}
.list:focus{outline:1px solid var(--acc);outline-offset:-1px}
.ctx{position:fixed;z-index:10000;min-width:190px;background:#fff;color:#000;border:1px solid #000;box-shadow:3px 3px 0 rgba(0,0,0,.25);padding:2px 0;pointer-events:auto;font-size:12px;font-family:Verdana,Ubuntu,Arial,sans-serif}
.ctx.habbo{background:#fff;color:#000;border-color:#000;font:9px HabboVolter,Ubuntu,Verdana,sans-serif;-webkit-font-smoothing:none;border-radius:2px}.ctx.habbo div:hover{background:var(--frame,#418db0);color:#fff}
.ctx div{padding:2px 14px;cursor:pointer;white-space:nowrap}.ctx div:hover{background:#eee}.ctx hr{border:0;border-top:1px solid #d0d0d0;margin:2px 0}.ctx .dis{color:#888;cursor:default}
details.why{display:inline-block;vertical-align:baseline;margin-left:6px}details.why summary{cursor:pointer;color:var(--mut);font-size:10px;display:inline;list-style:none}details.why summary::-webkit-details-marker{display:none}details.why[open]{display:block;margin:2px 0}details.why>div{color:var(--mut);font-size:11px;padding:2px 0}
.cfm{font-size:10px;margin-left:4px;color:var(--mut)}.cfm.m{color:#8a6a14}.cfm.l{color:var(--bad)}
.tab .bdg{display:none;margin-left:4px;padding:0 4px;background:var(--acc);color:#fff;font-size:10px}.tab .bdg.show{display:inline-block}
button.prom{font-weight:700;outline:2px solid var(--acc);outline-offset:-2px}button.prom:disabled{outline-color:transparent}
.cpi{display:inline-block;width:9px;height:6px;border:1px solid currentColor;border-top-width:3px;vertical-align:middle;box-sizing:border-box}
/* compact pill */
.panel.min,.panel.cpt{width:max-content!important;max-width:min(160px,100vw)!important;min-width:0!important;height:auto!important;min-height:0!important;max-height:none!important;resize:none}
.panel.min .body,.panel.cpt .body,.panel.cpt .pwbody,.panel.min .pwbody{display:none;margin:0}
.panel.min .pwpo,.panel.cpt .pwpo,.panel.min [data-win],.panel.cpt [data-win],
.panel.min .pill,.panel.cpt .pill,.panel.min .pwst,.panel.cpt .pwst,
.panel.min .hd .sp,.panel.cpt .hd .sp{display:none!important}
.panel.min .hd,.panel.cpt .hd{cursor:pointer;padding:1px 3px 1px 6px;gap:3px;min-height:20px;height:20px;overflow:hidden;flex-wrap:nowrap}
.panel.min .hd .t,.panel.cpt .hd .t{flex:1 1 0;min-width:0;max-width:none}
.panel.min .hd .x,.panel.cpt .hd .x,.panel.min .hd .pwdk,.panel.cpt .hd .pwdk,.panel.min .hd .cpb,.panel.cpt .hd .cpb{flex:0 0 auto;position:relative;z-index:2}
.panel.mir{left:-30000px!important;top:0!important;visibility:hidden;pointer-events:none}
.pwst{font-size:10px;padding:0 5px;margin-left:6px;border:1px solid currentColor;color:var(--mut);white-space:nowrap;line-height:14px;font-family:inherit}.pwst.on{color:#2a7a1f}.pwst:empty{display:none}
.panel.habbo .pwst{color:#fff;border-color:#fff;background:rgba(0,0,0,.25)}.panel.habbo .pwst.on{background:#3fae2a}
.mn{cursor:pointer;color:var(--mut);padding:0 4px;font-size:14px;font-weight:700;line-height:1}.mn:hover{color:var(--ink)}
.panel.habbo .mn{width:15px;height:15px;padding:0;text-align:center;line-height:13px;color:#fff;background:var(--frame,#418db0);border:1px solid #fff;font:bold 10px HabboVolter,sans-serif}
.panel.mt{z-index:2;min-width:min(160px,100vw);min-height:0;width:230px;max-width:min(90vw,320px);height:auto;resize:none}
.mt .body,.panel.habbo.mt .body{padding:6px 8px 8px;gap:4px;min-width:0;overflow:auto}.mtg{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:2px 0}.mt .note{margin:2px 0}
.mtg2{display:flex;flex-direction:column;gap:5px;margin:2px 0}.mtg2 button{width:100%;text-align:left;white-space:normal;overflow-wrap:anywhere}
/* Habbo-style start panel: small reopen dock when Mod Tools is closed (uses .min chrome).
   Default top sits mid hotel-top strip (~100px; below yellow H/expand, above hotel_top bottom ~138); JS places once then locks. */
.panel.mtDock{z-index:2;left:8px;top:100px;cursor:pointer}
.panel.mtDock .hd{cursor:pointer}
.mtd{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;column-gap:6px;cursor:pointer;min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere}
.mtd input{margin:.2em 0 0;flex:none;justify-self:start}
.dbgbox{position:fixed;display:none;pointer-events:none;outline:2px solid #ff2fbf;background:rgba(255,47,191,.08);z-index:4}
.dbgbox.pin{outline:2px dashed #12a4ff;background:rgba(18,164,255,.12)}
.dbgtip{position:fixed;display:none;pointer-events:none;z-index:6;max-width:420px;background:#fffbe8;color:#1d1a14;border:1px solid #000;box-shadow:2px 2px 0 rgba(0,0,0,.3);padding:3px 6px;font:11px/14px "IBM Plex Mono","Ubuntu Mono",ui-monospace,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dbgtip i{color:#6b5744}.dbgtip div{overflow:hidden;text-overflow:ellipsis}
.dbgbar{position:fixed;display:none;left:50%;top:6px;transform:translateX(-50%);pointer-events:none;z-index:6;background:#ff2fbf;color:#fff;padding:3px 10px;font:bold 11px/15px Verdana,sans-serif;border:1px solid #000}
.insp{padding:6px 8px;overflow:auto;flex:1;min-height:0;min-width:0}.insp table{border-collapse:collapse;margin:4px 0;max-width:100%}.insp td{padding:1px 8px 1px 0;vertical-align:top;overflow-wrap:anywhere}.insp td:first-child{color:var(--mut)}
.insp .path span{cursor:pointer;text-decoration:underline dotted}.insp .acts{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}
.files .grp{position:sticky;top:0;background:var(--bg2);padding:1px 6px;font-weight:700;border-bottom:1px solid var(--line2);z-index:1}
.files .fi .snip{color:var(--mut);margin-left:6px;font-size:10px}.files .fi .bn{color:var(--mut);font-size:10px}
.files:focus{outline:1px solid var(--acc);outline-offset:-1px}
.myed{padding:6px 8px;overflow:auto;flex:1;min-height:0;min-width:0}.myed table{border-collapse:collapse;width:100%;table-layout:fixed}.myed td,.myed th{padding:2px 6px;border-bottom:1px solid var(--line2);text-align:left;vertical-align:middle;white-space:normal;overflow-wrap:anywhere;word-break:break-word}
.myed img.th{max-width:40px;max-height:28px;image-rendering:pixelated;vertical-align:middle;background:repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/8px 8px}
.st-applied{color:var(--ok)}.st-pending{color:#a05a00;font-weight:700}.st-reset-pending{color:var(--bad)}
.keyb{min-width:min(110px,100%)}.keyb.rec{outline:2px solid var(--acc)}
.dlgmask{position:fixed;inset:0;z-index:20000;display:none;pointer-events:auto;background:rgba(0,0,0,.4);align-items:center;justify-content:center}
.dlgmask.show{display:flex}
.panel.dlg{display:flex;position:relative;left:auto;top:auto;right:auto;bottom:auto;width:380px;height:auto;min-width:min(280px,calc(100vw - 24px));min-height:0;max-width:min(480px,calc(100vw - 24px));max-height:min(86vh,640px);resize:none;z-index:20001}
.panel.dlg .body,.panel.habbo.dlg .body{padding:10px 12px 12px;gap:10px;overflow:auto;min-height:0;min-width:0}
.dlg-text{white-space:pre-wrap;line-height:1.45;overflow-wrap:anywhere}
.dlg-acts{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap;margin-top:4px;min-width:0}
.dlg-acts button{max-width:100%;white-space:normal}
.tab{position:relative;padding-right:20px}
.panel.set{z-index:8;min-width:min(260px,100vw);min-height:min(180px,100vh);width:420px;height:auto;max-width:min(100vw,560px);max-height:min(86vh,640px);resize:both}
.setbody, .panel.set .body.setbody, .panel.habbo.set .body{padding:8px 10px 12px;overflow:auto;gap:4px;display:flex;flex-direction:column;flex:1;min-height:0;min-width:0}
.setrow{display:flex;align-items:flex-start;gap:8px;margin:2px 0;flex-wrap:wrap;min-width:0}
.setrow.wrap{flex-wrap:wrap}
.setrow>span{min-width:0;flex:0 1 auto;overflow-wrap:anywhere}
.setrow button,.setrow .keyb{flex:0 1 auto;min-width:0;max-width:100%}
.setgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:6px 10px;margin:4px 0;min-width:0}
.setgrid label{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;color:var(--ink);min-width:0;white-space:normal;overflow-wrap:anywhere}
.setgrid input[type=color]{width:42px;height:22px;padding:0;border:1px solid var(--line);background:transparent;cursor:pointer;flex:none}
#setPresets button{min-width:0}
#setPresets button.on{outline:2px solid var(--acc);outline-offset:-2px}
.panel.pop{z-index:3;min-width:min(280px,100vw);min-height:min(180px,100vh);width:640px;height:480px;max-width:100vw;max-height:100vh}
.panel.pop .body{padding:0;overflow:hidden;min-width:0;min-height:0}
.panel.pw{z-index:6;min-width:min(240px,100vw);min-height:min(140px,100vh)}.panel.pw .pwbody{display:flex;flex-direction:column;overflow:hidden;min-width:0;min-height:0;flex:1}
.panel.pw .pwpo,.panel.pw .pwdk,.panel.pop .pwdk{font-size:11px}
.popph{display:none;flex:1;align-items:center;justify-content:center;min-height:80px}
.popph.show{display:flex}
.list,.hdr,.ce-wrap,.detail pre{font-family:"IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace}
.ce{display:flex;flex-direction:column;flex:1;min-height:0}
.ce-wrap{flex:1;display:flex;min-height:0;border:1px solid var(--line);background:var(--field);font:11px/16px "IBM Plex Mono","Ubuntu Mono",ui-monospace,monospace}
.ce-gut{margin:0;padding:4px 6px 4px 4px;border:0;border-right:1px solid var(--line2);background:var(--bg2);color:var(--mut);text-align:right;overflow:hidden;min-width:34px;user-select:none;white-space:pre;max-height:none;font:inherit;word-break:normal}
.ce-gut b{color:var(--bad);font-weight:700}
.ce-box{position:relative;flex:1;overflow:hidden;min-width:0}.ce-gut{flex:none}
.ce-wrap{overflow:hidden}.ce-wrap>.ce-gut{height:max-content;align-self:flex-start}
.ce-layer{position:absolute;left:0;top:0;min-width:100%;will-change:transform}
.ce-hl{margin:0;padding:4px;border:0;background:none;white-space:pre;word-break:normal;max-height:none;overflow:visible;font:inherit;color:var(--ink);tab-size:2;user-select:none}
.ce-ta{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:4px;border:0;outline:0;resize:none;background:transparent;color:transparent;caret-color:var(--ink);font:inherit;white-space:pre;overflow:auto;tab-size:2}
.ce-ta:focus{outline:0}.ce-ta::selection{background:rgba(65,141,176,.35);color:transparent}
.ce-errbar{position:absolute;left:0;right:0;height:16px;background:rgba(190,50,30,.18);display:none}
.ce-hl .xt{color:#9a3412}.ce-hl .xa{color:#3f7a14}.ce-hl .xv{color:#1d5fb4}.ce-hl .xc{color:#8a8a7a;font-style:italic}.ce-hl .xp,.ce-hl .xd{color:#8a5a8a}
.panel.habbo .ce-hl .xt{color:#b03000}.panel.habbo .ce-hl .xa{color:#16801a}.panel.habbo .ce-hl .xv{color:#0a50d0}
.ce-bad{color:var(--bad);font-weight:700}.ce-good{color:var(--ok)}.ce-find{padding:2px 0}
.panel.welc{resize:both}.panel.welc .pwbody{overflow:hidden;padding:10px 12px 12px;gap:10px}
.welc-scroll{flex:1;min-height:0;overflow:auto;line-height:1.45;user-select:text;-webkit-user-select:text}
.welc-scroll h1{margin:0 0 8px;font-size:14px}.welc-scroll h2{margin:12px 0 4px;font-size:12px}
.welc-scroll p{margin:0 0 8px}.welc-scroll .bullet{margin:0 0 3px}
.welc-acts{display:flex;justify-content:flex-end;flex:none;gap:6px;flex-wrap:wrap}
</style>
<div class="panel mt" id="mt">
  <div class="hd" id="mthd"><span class="t"><span>Mod Tools</span></span><span class="sp"></span><span class="mn cpb" id="mtcpt" title="Compact: shrink to a short pill (click the pill or this button to restore)"><i class="cpi"></i></span><span class="x" id="mtx" title="Close">x</span></div>
  <div class="body"><div class="mtg2"><button id="mtExp" title="Packets, Composer, .hab editor, Inspector">Explorer</button>
    <button id="mtPlug" title="Installed plugins: enable, import, open">Plugins</button>
    <button id="mtSet" title="Launch default, keybinds, colours, tools">Settings</button>
    <label class="mtd" id="mtDbgL" title="Hover the game to see what each window / object is; click to inspect. Esc exits."><input type="checkbox" id="mtDbg">Debug mode</label></div></div>
</div>
<div class="panel mtDock min" id="mtDock" title="Open Mod Tools">
  <div class="hd" id="mtDockHd"><span class="t"><span>Mod Tools</span></span><span class="sp"></span></div>
</div>
<div class="panel set" id="setwin">
  <div class="hd" id="sethd"><span class="t"><span>Settings</span></span><span class="sp"></span><span class="mn cpb" id="setcpt" title="Compact: shrink to a short pill (click the pill or this button to restore)"><i class="cpi"></i></span><span class="x" id="setx" title="Close">x</span></div>
  <div class="body setbody" id="setbody">
    <div class="hkbar" id="hkBar" title="Hook status for this client"><span class="hkbuild" id="hkBuild">…</span><span class="hkhotel" id="hkHotel"></span><span class="hkchip hk-orig" id="hkChip">…</span><span class="hkfeat" id="hkFeat"></span></div>
    <details class="setsec" data-sec="hook" id="hkDetails">
      <summary class="setsum">Details</summary>
      <div class="setsec-body">
        <div class="hkst" id="hkStatus"><div class="note">Waiting for the client…</div></div>
        <div class="setrow wrap"><button type="button" id="hkReadapt" title="Forget the saved adaptation for this build and run discovery again on the next load">Re-adapt this build</button><button type="button" id="hkCarry" title="Copy your .hab edits from an earlier build to this one" hidden>Carry over .hab edits</button></div>
      </div>
    </details>
    <details class="setsec" data-sec="launch">
      <summary class="setsum">Launch</summary>
      <div class="setsec-body">
        <label class="mtd" title="Ask once each time the page loads"><input type="radio" name="setLaunch" value="ask">Ask each time</label>
        <label class="mtd" title="Always start the patched client with tools"><input type="radio" name="setLaunch" value="scripter">Always Scripter</label>
        <div class="setrow"><button type="button" class="setreset" data-reset="launch" title="Set launch to Ask each time">Reset section</button></div>
      </div>
    </details>
    <details class="setsec" data-sec="keys">
      <summary class="setsum">Keybinds</summary>
      <div class="setsec-body">
        <div class="setrow"><span>Mod Tools</span><button class="keyb" id="kMt" title="Click, then press the new key combination (Esc cancels)"></button></div>
        <div class="setrow"><span>Explorer</span><button class="keyb" id="kEx" title="Click, then press the new key combination (Esc cancels)"></button></div>
        <div class="setrow"><button type="button" class="setreset" data-reset="keys" title="Restore Ctrl+Shift+M and Ctrl+Shift+H">Reset section</button></div>
      </div>
    </details>
    <details class="setsec" data-sec="appearance">
      <summary class="setsum">Appearance</summary>
      <div class="setsec-body">
        <div class="setrow wrap" id="setPresets" title="Recolours title bars, tabs and buttons. Greys and borders stay as they are."></div>
        <div class="setgrid">
          <label title="Title bars and buttons">Title bars <input type="color" id="setColFrame"></label>
          <label>Accent <input type="color" id="setColAcc"></label>
          <label>Selection <input type="color" id="setColSel"></label>
          <label>Text <input type="color" id="setColInk"></label>
        </div>
        <label class="mtd" title="When on, “Apply to all” in the Theme editor also recolours Explorer and Mod Tools. Off: those windows keep their own colours."><input type="checkbox" id="setSyncTheme">Sync tools to game theme</label>
        <div class="setrow"><button type="button" id="setColReset" title="Reset HUD colours to Habbo blue">Reset colours</button><button type="button" class="setreset" data-reset="appearance" title="Reset colours and theme sync to default">Reset section</button></div>
      </div>
    </details>
    <details class="setsec" data-sec="tools">
      <summary class="setsum">Mod Tools</summary>
      <div class="setsec-body">
        <label class="mtd"><input type="checkbox" id="setToolExp">Show Explorer</label>
        <label class="mtd"><input type="checkbox" id="setToolPlug">Show Plugins</label>
        <label class="mtd"><input type="checkbox" id="setToolDbg">Show Debug mode</label>
        <label class="mtd" title="When Mod Tools is closed, show a small Habbo-style dock (top-left) to reopen it without the keybind."><input type="checkbox" id="setMtDock">Show reopen dock</label>
        <label class="mtd" title="Show the Floor Tools panel beside the Floor Plan Editor when :floor opens. Off: the editor stays as Habbo shipped it."><input type="checkbox" id="setFloorPanel">Floor Tools panel</label>
        <div class="setrow"><button type="button" class="setreset" data-reset="tools" title="Show Explorer, Plugins and Debug mode in Mod Tools, turn the reopen dock back on, and turn Floor editor buttons back on">Reset section</button></div>
      </div>
    </details>
    <details class="setsec" data-sec="advanced">
      <summary class="setsum">Advanced</summary>
      <div class="setsec-body">
        <label class="mtd" title="11:22pm"><input type="radio" name="setTime" value="12">12-hour</label>
        <label class="mtd" title="23:22"><input type="radio" name="setTime" value="24">24-hour</label>
        <div class="setrow"><button type="button" class="setreset" data-reset="advanced" title="Set the clock to 12-hour">Reset section</button><button type="button" class="setreset" data-reset="all" title="Reset launch, keys, colours, tools and time. Does not clear .hab edits or the hook cache.">Reset all settings</button></div>
      </div>
    </details>
  </div>
</div>
<div class="panel" id="panel">
  <div class="hd" id="hd"><span class="t"><span id="title">Explorer</span></span><span class="pill" id="bpill">build ?</span><span class="sp"></span><span class="mn cpb" id="cptb" title="Compact: shrink to a short pill (click the pill or this button to restore)"><i class="cpi"></i></span><span class="x" id="close" title="Hide">x</span></div>
  <div class="body">
  <div class="tabs" id="tabs"><span class="tab sel" data-tab="log">Packets</span><span class="tab" data-tab="comp">Composer</span><span class="tab" data-tab="hab">.hab editor<span class="bdg" id="habBdg"></span></span><span class="tab" data-tab="insp">Inspector</span><span class="sp"></span></div>
  <div class="warn" id="warn"></div>
  <div class="pane show" id="p-log">
    <div class="bar">
      <button id="pause">Pause</button><button id="clear">Clear</button>
      <label class="c"><input type="checkbox" id="fin"><span class="in">in</span></label>
      <label class="c"><input type="checkbox" id="fout"><span class="out">out</span></label>
      <label class="c"><input type="checkbox" id="follow">follow</label>
      <input type="text" id="q" size="22" placeholder="search name, id, text, summary">
      <span class="sp"></span><button id="moreB" title="Filters, tables, export/import">More…</button>
    </div>
    <div class="bar more" id="more">
      <input type="text" id="inc" size="18" placeholder="only ids 2103,600-610" title="Only these header ids (comma list, ranges ok)">
      <input type="text" id="exc" size="14" placeholder="hide ids" title="Hide these header ids">
      <label class="c" title="Use the built-in names and structures for build 128"><input type="checkbox" id="bund">built-in names</label>
      <label class="c" title="Smaller rows"><input type="checkbox" id="compact">compact</label><label class="c" title="Show times as 23:22 instead of 11:22pm"><input type="checkbox" id="h24">24h</label>
      <label class="c"><input type="checkbox" id="clog">console</label>
      <span class="sp"></span>
      <button id="expLog" title="Export packets currently shown, with decoded expressions">Export log</button>
      <button id="expNames">Export names</button><button id="impNames">Import names</button>
      <input type="file" id="file" accept="application/json,.json" style="display:none">
    </div>
    <div class="main">
      <div class="hdr"><span>time</span><span>dir</span><span style="text-align:right">id</span><span>name</span><span style="text-align:right" title="payload size in bytes">size</span><span>summary</span></div>
      <div class="list" id="list" tabindex="0" title="Up/Down to move, double-click or Enter to open in the composer, right-click for more"><div class="spacer" id="spacer"></div><div class="rows" id="rows"></div><div class="lempty" id="lempty"></div></div>
      <div class="detail" id="detail"><div class="empty">Select a packet.</div></div>
    </div>
  </div>
  <div class="pane" id="p-comp">
    <div class="cbox">
      <div class="cp"><span>header</span><input type="text" id="cHead" list="cHeads" size="30" placeholder="out header: id or name, e.g. 2482 or MoveAvatar"><datalist id="cHeads"></datalist><button id="cForm">Fill fields</button><span class="legend" id="cHeadInfo"></span></div>
      <div class="frm" id="cFields"></div>
      <div class="sec">expression</div>
      <textarea id="cExpr" spellcheck="false" placeholder='{h:2482}{i:8}{i:10}   or   {out:MoveAvatar}{i:8}{i:10}'></textarea>
      <div class="cp"><label class="c">direction <select id="cDir"><option value="out">to server (send)</option><option value="in">to client (inject)</option></select></label><label class="c" title="Send even if the packet does not match the client's composer structure"><input type="checkbox" id="cOv">override validation</label><span class="sp"></span><button class="go" id="cSend">Send to server</button><button id="cInj" title="Experimental: hands the packet to the client's own parser and handlers, as if the server sent it">Inject to client</button></div>
      <div class="val" id="cVal"></div>
      <div class="note" id="cBytes"></div>
      <div class="note" title="One packet per click. There is no repeat, timer or script. Login and handshake packets can't be sent from here.">One packet per click.</div>
    </div>
  </div>
  <div class="pane" id="p-hab">
    <div class="bar hbar1">
      <select id="hBundle" title="UI bundle or CDN pack"></select>
      <button id="hLoad" title="Open the selected pack">Open</button>
      <button id="hSearchPack" title="Search clothing, pets, furni or UI packs by name">Search packs</button>
      <button id="hUrl" title="Paste a .hab URL (gordon / hof_furni / generated)">URL…</button>
      <button id="hRecent" title="Packs you opened in the editor this session">Opened</button>
      <span class="sp"></span>
      <button id="hMine" title="Every edit you made, across packs">My edits <span class="bdg show" id="hMineN">0</span></button>
      <button class="go prom" id="hApply" title="Reload the client so it loads your edited packs">Apply &amp; reload</button>
    </div>
    <div class="bar hbar2">
      <input type="text" id="hQ" size="18" placeholder="Search files (↓ results)" title="Filter files in this pack, or search all UI bundles">
      <select id="hKind" title="Filter by file kind"><option value="">all kinds</option><option value="layout">layouts</option><option value="xml">xml</option><option value="img">images</option><option value="text">texts</option></select>
      <label class="c" title="Search every UI bundle of this build (indexed once, cached)"><input type="checkbox" id="hAll">all UI</label>
      <label class="c" title="Also search inside XML / text files"><input type="checkbox" id="hCont">in text</label>
      <span class="sp"></span>
      <button id="hTheme" title="Recolour Habbo window chrome via .hab edits">Theme</button>
      <button id="hExp" title="Export your .hab edits as JSON">Export</button>
      <button id="hImp" title="Import a .hab edits JSON">Import</button>
      <input type="file" id="hFile" accept="application/json,.json" style="display:none">
    </div>
    <div class="hab">
      <div class="fl2">
        <div class="flhd" id="hPackMeta"><div class="pkname">No pack open</div><div class="pkmeta">Search packs, open a UI bundle, or paste a URL…</div></div>
        <div class="files" id="hFiles" tabindex="0" title="Up/Down/PageUp/PageDown/Home/End to move and open"><div class="empty">Pick a pack.</div></div>
      </div>
      <div class="ed2" id="hEd"><div class="empty">Select a file from the list.</div></div>
    </div>
  </div>
  <div class="pane" id="p-insp"><div class="insp" id="insp"><div class="empty" title="Turn on Debug mode in Mod Tools, hover the game, then click a window or room object.">Turn on Debug mode, then click a window or room object.</div></div></div>
  <div class="ft"><span id="stat"></span><span class="sp"></span><span class="toast" id="toast"></span></div>
  </div>
</div>`;
  const $ = id => root.getElementById(id);
  const panel = $('panel'), list = $('list'), rowsEl = $('rows'), spacer = $('spacer'), detail = $('detail');
  const mount = () => { if (!host.isConnected && document.documentElement) { document.documentElement.appendChild(host); return true; } return host.isConnected; };
  if (!mount()) { const mo = new MutationObserver(() => { if (mount()) mo.disconnect(); }); mo.observe(document, { childList: true }); document.addEventListener('DOMContentLoaded', mount); }

  // keep game from seeing events aimed at the panel
  for (const ev of ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick', 'wheel', 'contextmenu', 'touchstart'])
    { panel.addEventListener(ev, e => e.stopPropagation(), { passive: true }); $('mt').addEventListener(ev, e => e.stopPropagation(), { passive: true }); }
  const DBG = globalThis.__habboDebug, HX = globalThis.__habboHabIndex;

  // ---------- filters ----------
  function parseIds(str) {
    const set = new Set(), ranges = [];
    for (const part of str.split(/[\s,;]+/).filter(Boolean)) {
      const m = part.match(/^(\d+)-(\d+)$/);
      if (m) ranges.push([+m[1], +m[2]]); else if (/^\d+$/.test(part)) set.add(+part);
    }
    return { set, ranges, empty: !set.size && !ranges.length, has(h) { return set.has(h) || ranges.some(r => h >= r[0] && h <= r[1]); } };
  }
  let fInc = parseIds(S.inc), fExc = parseIds(S.exc);
  function match(e) {
    if (e.dir === 'in' ? !S.showIn : !S.showOut) return false;
    if (!fInc.empty && !fInc.has(e.h)) return false;
    if (!fExc.empty && fExc.has(e.h)) return false;
    if (S.q) {
      const q = S.q.toLowerCase();
      const iq = /^int:(-?\d+)$/.exec(q);
      if (iq) return hasInt(e.data, +iq[1]);
      if (String(e.h) === q) return true;
      const l = label(e.dir, e.h).text.toLowerCase();
      if (l.includes(q)) return true;
      const tq = tbl(e.dir, e.h); if (tq && tq.a && tq.a.toLowerCase().includes(q)) return true;
      if (sumOf(e).toLowerCase().includes(q)) return true;
      if (e._a == null) e._a = D.asciiOf(e.data).toLowerCase();
      if (!e._a.includes(q)) return false;
    }
    return true;
  }
  function hasInt(u8, v) {
    if (!u8 || u8.length < 4) return false; const a = (v >>> 24) & 255, b = (v >>> 16) & 255, c = (v >>> 8) & 255, d = v & 255;
    for (let i = 0; i + 3 < u8.length; i++) if (u8[i] === a && u8[i + 1] === b && u8[i + 2] === c && u8[i + 3] === d) return true;
    return false;
  }
  function refilter() { S.filtered = S.entries.filter(match); S.dirty = true; schedule(); }

  // ---------- data flow ----------
  function ingest(e) {
    if (S.paused) { S.pausedQ.push(e); if (S.pausedQ.length > CAP) S.pausedQ.splice(0, S.pausedQ.length - CAP); return; }
    S.pend.push(e); S.total++; schedule();
  }
  function applyPending() {
    if (!S.pend.length) return;
    for (const e of S.pend) { summarise(e); S.entries.push(e); if (match(e)) S.filtered.push(e); }
    S.pend.length = 0;
    if (S.entries.length > CAP + 250) {
      S.entries.splice(0, S.entries.length - CAP);
      const first = S.entries[0].seq;
      let k = 0; while (k < S.filtered.length && S.filtered[k].seq < first) k++;
      if (k) S.filtered.splice(0, k);
    }
  }
  let raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(flush); }
  const logViewLive = () => S.visible || !!(root.getElementById('pop-log') && root.getElementById('pop-log').classList.contains('show'));
  function flush() {
    raf = 0;
    applyPending(); reloadNames();           // always keep the packet buffer, even with Explorer closed
    if (logViewLive()) {
      const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - ROW * 2;
      renderList();
      if (S.follow && (atBottom || S.dirtyFollow)) { list.scrollTop = list.scrollHeight; renderList(); }
      S.dirtyFollow = false;
    }
    if (S.visible) renderStatus();
  }

  function summarise(e) { e._sum = SUM ? SUM.process(e, tbl(e.dir, e.h)) : null; e._fb = undefined; }
  function sumOf(e) {
    if (e._sum != null) return e._sum;
    if (e._fb === undefined) { try { const t = tbl(e.dir, e.h); e._fb = SUM ? SUM.fallback(e, t, D.decode(e, t)) : ''; } catch { e._fb = ''; } }
    return e._fb;
  }
  function resummarise() { if (SUM) SUM.reset(); for (const e of S.entries) summarise(e); }
  function renderList() {
    const total = S.filtered.length;
    spacer.style.height = total * ROW + 'px';
    const st = list.scrollTop, vh = list.clientHeight || 300;
    const start = Math.max(0, Math.floor(st / ROW) - 4), end = Math.min(total, Math.ceil((st + vh) / ROW) + 4);
    rowsEl.style.transform = `translateY(${start * ROW}px)`;
    let html = '';
    for (let i = start; i < end; i++) {
      const e = S.filtered[i], l = label(e.dir, e.h);
      html += `<div class="row${e.seq === S.selected ? ' sel' : ''}" data-i="${i}"><span class="tm" title="${fmtFull(e.t)}">${fmtTime(e.t)}</span><span class="dirb ${e.dir}">${e.dir === 'in' ? 'IN' : 'OUT'}</span><span class="num">${e.h}</span><span class="nm ${l.kind}" title="${l.cf ? esc(CFT[l.cf]) : ''}">${esc(l.text)}</span><span class="sz" title="${e.data.length} payload bytes">${fmtSize(e.data.length)}</span><span class="sm${e._sum == null ? ' fb' : ''}">${byHtml(e)}${esc(sumOf(e))}</span></div>`;
    }
    rowsEl.innerHTML = html;
    const le = $('lempty');
    if (total) le.className = 'lempty';
    else if (!S.entries.length && !S.pend.length) { le.className = 'lempty show'; le.innerHTML = S.paused ? 'Paused.' : 'Waiting for packets…'; }
    else { le.className = 'lempty show'; le.innerHTML = `${S.entries.length} packets are hidden by your filters.<br><button id="clrf">Clear filters</button>`; const b = le.querySelector('#clrf'); if (b) b.onclick = clearFilters; }
  }
  function clearFilters() {
    S.q = ''; S.inc = ''; S.exc = ''; S.showIn = S.showOut = true; fInc = parseIds(''); fExc = parseIds('');
    $('q').value = ''; $('inc').value = ''; $('exc').value = ''; $('fin').checked = $('fout').checked = true; persist(); refilter();
  }
  function renderStatus() {
    $('stat').textContent = `${S.filtered.length} shown / ${S.entries.length} buffered (cap ${CAP})${S.paused ? ` · PAUSED (${S.pausedQ.length} waiting)` : ''}`;
  }
  list.addEventListener('scroll', () => { if (logViewLive()) { cancelAnimationFrame(S.sraf); S.sraf = requestAnimationFrame(renderList); } });
  rowsEl.addEventListener('click', ev => {
    const r = ev.target.closest('.row'); if (!r) return;
    const e = S.filtered[+r.dataset.i]; if (!e) return;
    S.selected = e.seq; const prev = rowsEl.querySelector('.row.sel'); if (prev) prev.classList.remove('sel'); r.classList.add('sel'); renderDetail(e); list.focus({ preventScroll: true });
  });
  rowsEl.addEventListener('dblclick', ev => { const r = ev.target.closest('.row'); const e = r && S.filtered[+r.dataset.i]; if (e) openInComposer(e.dir, entryDecode(e).expr); });
  function selIndex() { return S.filtered.findIndex(x => x.seq === S.selected); }
  function selectIdx(i) {
    if (!S.filtered.length) return; i = Math.max(0, Math.min(S.filtered.length - 1, i)); const e = S.filtered[i];
    S.selected = e.seq; S.follow = false; $('follow').checked = false;
    if (i * ROW < list.scrollTop) list.scrollTop = i * ROW; else if ((i + 1) * ROW > list.scrollTop + list.clientHeight) list.scrollTop = (i + 1) * ROW - list.clientHeight;
    renderList(); renderDetail(e);
  }
  list.addEventListener('keydown', ev => {
    const i = selIndex(), page = Math.max(1, Math.floor(list.clientHeight / ROW) - 1); let used = true;
    if (ev.key === 'ArrowDown') selectIdx(i < 0 ? 0 : i + 1); else if (ev.key === 'ArrowUp') selectIdx(i < 0 ? 0 : i - 1);
    else if (ev.key === 'PageDown') selectIdx(i + page); else if (ev.key === 'PageUp') selectIdx(i - page);
    else if (ev.key === 'Home') selectIdx(0); else if (ev.key === 'End') selectIdx(S.filtered.length - 1);
    else if (ev.key === 'Enter' && i >= 0) { const e = S.filtered[i]; openInComposer(e.dir, entryDecode(e).expr); }
    else used = false;
    if (used) ev.preventDefault();
  });
  // ----- context menu -----
  let ctxEl = null;
  function closeMenu() { if (ctxEl) { ctxEl.remove(); ctxEl = null; } }
  function showMenu(items, x, y, parent) {
    closeMenu(); const pd = parent ? parent.ownerDocument : doc0, pw = pd.defaultView || window;
    const m = pd.createElement('div'); m.className = 'ctx' + (panel.classList.contains('habbo') ? ' habbo' : '');
    { const fr = getComputedStyle(panel).getPropertyValue('--frame'); if (fr) m.style.setProperty('--frame', fr.trim()); }
    for (const it of items) { if (it === '-') { m.appendChild(pd.createElement('hr')); continue; } const d = pd.createElement('div'); d.textContent = it[0]; if (it[2]) d.className = 'dis'; else d.onclick = ev => { closeMenu(); it[1](ev); }; m.appendChild(d); }
    (parent || root).appendChild(m); const r = m.getBoundingClientRect(); m.style.left = Math.max(0, Math.min(x, pw.innerWidth - r.width - 2)) + 'px'; m.style.top = Math.max(0, Math.min(y, pw.innerHeight - r.height - 2)) + 'px'; ctxEl = m;
    for (const ev of ['keydown', 'keyup', 'mousedown', 'pointerdown', 'click', 'contextmenu']) m.addEventListener(ev, e => e.stopPropagation());
  }
  const doc0 = document;
  addEventListener('pointerdown', e => { if (ctxEl && !e.composedPath().includes(ctxEl)) closeMenu(); }, true);
  addEventListener('keydown', e => { if (ctxEl && e.key === 'Escape') closeMenu(); }, true);
  addEventListener('blur', closeMenu); addEventListener('resize', closeMenu);
  function entryDecode(e) { const t = tbl(e.dir, e.h), u = names[e.dir + ':' + e.h] || {}; return D.decode(e, t, u.st || null); }
  const hdrExc = h => { const set = new Set(); for (const p of S.exc.split(/[\s,;]+/).filter(Boolean)) set.add(p); set.add(String(h)); S.exc = [...set].join(','); $('exc').value = S.exc; fExc = parseIds(S.exc); persist(); refilter(); toast(`Hiding header ${h}`); };
  function menuItems(e, tokIdx) {
    const dec = entryDecode(e), items = [], wire = D.packetBytes(e.h, e.data), tk = tokIdx != null ? dec.tokens[tokIdx] : null;
    if (tk) items.push(['Copy value', () => copy(tk.t === 'X' ? D.hexLine(tk.v) : String(tk.v), 'value')], ['Copy field expression', () => copy(D.tokenExpr(tk), 'field expression')], '-');
    items.push(['Copy expression', () => copy(dec.expr, 'expression')], ['Copy summary', () => copy(sumOf(e) || '', 'summary')], ['Copy hex', () => copy(D.hexLine(e.data), 'hex')], ['Copy packet string', () => copy(D.rawString(wire), 'packet string')], ['Copy wire packet (hex)', () => copy(D.hexLine(wire), 'wire packet')], '-');
    if (e.dir === 'out') items.push(['Resend (send now)', ev => { openInComposer('out', dec.expr); doSend(ev); }]);
    items.push(['Open in composer', () => openInComposer(e.dir, dec.expr)], '-',
      ['Filter to this header', () => { S.inc = String(e.h); $('inc').value = S.inc; fInc = parseIds(S.inc); persist(); refilter(); toast(`Showing only header ${e.h}`); }],
      ['Hide this header', () => hdrExc(e.h)],
      ['Rename header…', () => { S.selected = e.seq; renderList(); renderDetail(e); const i = detail.querySelector('#rnName'); if (i) { i.focus(); i.select(); } }]);
    return items;
  }
  rowsEl.addEventListener('contextmenu', ev => { const r = ev.target.closest('.row'); const e = r && S.filtered[+r.dataset.i]; if (!e) return; ev.preventDefault(); S.selected = e.seq; renderList(); renderDetail(e); showMenu(menuItems(e), ev.clientX, ev.clientY); });
  detail.addEventListener('contextmenu', ev => {
    const e = S.entries.find(x => x.seq === S.selected); if (!e) return; if (ev.target.closest('input,textarea')) return; ev.preventDefault();
    const tr = ev.target.closest('table.fl tr[data-t]'); showMenu(menuItems(e, tr ? +tr.dataset.t : null), ev.clientX, ev.clientY);
  });

  // ---------- detail ----------
  function copy(text, what) {
    const done = () => toast('Copied ' + what);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px';
    root.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch { toast('Copy failed'); } ta.remove();
  }
  let toastT = 0;
  function toast(msg) { $('toast').textContent = msg; clearTimeout(toastT); toastT = setTimeout(() => ($('toast').textContent = ''), 3500); }

  // confidence marks are only shown when a name is NOT confirmed from live traffic
  const CFT = { c: 'confirmed in live traffic', k: 'from the complete name list for this build', h: 'matched from the game code (likely)', m: 'probably right, verify', l: 'a guess' };
  const CFL = { c: '', k: '', h: 'likely', m: 'unsure', l: 'guess' };
  const WHY = { c: 'Seen in live traffic with the expected shape.', k: 'Named in the complete header list for this build.', h: 'Matched against the game code with strong agreement. Not yet seen in your traffic.', m: 'Matched against the game code, but only partly. Verify before relying on it.', l: 'A weak match, treat it as a guess.' };
  const TYN = { i: 'int', s: 'string', B: 'bool', b: 'byte', u: 'short', l: 'long', d: 'double', f: 'float', X: 'bytes' };
  function prettyXmlLite(xml) {
    const s = String(xml).replace(/>\s*</g, '>\n<').trim();
    let ind = 0; const out = [];
    for (const line of s.split('\n')) {
      const t = line.trim(); if (!t) continue;
      if (/^<\//.test(t)) ind = Math.max(0, ind - 1);
      out.push('  '.repeat(ind) + t);
      if (/^<[^!?/][^>]*>$/.test(t) && !/\/>$/.test(t) && !/^<.+\/>$/.test(t) && !/^<[^>]+>.*<\/[^>]+>$/.test(t)) ind++;
    }
    return out.join('\n');
  }
  function tryPretty(s) {
    if (typeof s !== 'string') return null;
    const t = s.trim();
    if (!t || t.length < 2) return null;
    if ((t[0] === '{' && t.endsWith('}')) || (t[0] === '[' && t.endsWith(']'))) {
      try {
        const pretty = JSON.stringify(JSON.parse(t), null, 2);
        if (pretty.includes('\n') || pretty.length !== t.length) return pretty;
      } catch {}
    }
    if (t[0] === '<' && /<\/?[A-Za-z_][\w:.-]*/.test(t) && t.includes('>')) {
      try {
        const pretty = prettyXmlLite(t);
        if (pretty.includes('\n')) return pretty;
      } catch {}
    }
    return null;
  }
  function fmtValHtml(k) {
    if (k.t === 'X') return esc('[' + k.v.length + ' bytes] ' + D.hexLine(k.v));
    if (k.t !== 's') return esc(String(k.v));
    const raw = String(k.v);
    const pretty = tryPretty(raw);
    if (pretty) return `<pre class="pval" title="pretty-printed for reading">${esc(pretty)}</pre>`;
    return esc('"' + raw + '"');
  }
  function fieldRows(dec) {
    const L = dec.labels || [];
    return dec.tokens.slice(0, 400).map(k => {
      const lb = k.label || (k.k >= 0 && L[k.k] ? L[k.k] : '');
      return `<tr data-t="${dec.tokens.indexOf(k)}" class="${k.guessed ? 'gs' : ''}"><td class="of">${k.o}</td><td class="k">${esc(lb || '-')}</td><td class="ty">${TYN[k.t] || k.t}</td><td class="val">${fmtValHtml(k)}</td></tr>`;
    }).join('') + (dec.tokens.length > 400 ? `<tr><td></td><td colspan="3">… ${dec.tokens.length - 400} more</td></tr>` : '');
  }
  function renderDetail(e) {
    const l = label(e.dir, e.h), t = tbl(e.dir, e.h), k = e.dir + ':' + e.h, u = names[k] || {};
    const custom = S.tryStruct && S.tryStruct.k === k ? S.tryStruct.s : (u.st || null);
    const dec = D.decode(e, t, custom);
    const srcCls = { guess: 'a', 'parser+guess': 'a', manual: 'm' }[dec.source] || 'g';
    const srcTxt = { composer: 'exact', parser: 'known structure', 'parser-partial': 'known structure (partial)', 'parser+guess': 'partly guessed', guess: 'guessed structure', manual: 'your structure' }[dec.source];
    const hexd = D.hexDump(e.data);
    const wire = D.packetBytes(e.h, e.data);
    let nameHtml, why = '';
    if (u.n) { nameHtml = `<b>${esc(u.n)}</b><span class="cfm">your name</span>`; why = `You named this header.${t && t.n ? ' Built-in name: ' + esc(t.n) + '.' : ''}`; }
    else if (t && t.n) { nameHtml = `<b style="${t.cf === 'l' ? 'font-style:italic' : ''}">${esc(t.n)}${t.cf === 'l' ? '?' : ''}</b>${CFL[t.cf] ? `<span class="cfm ${t.cf}" title="${esc(CFT[t.cf])}">${CFL[t.cf]}</span>` : ''}${t.alias ? `<span class="legend"> (also ${esc(t.alias)})</span>` : ''}`; why = (WHY[t.cf] || '') + (t.alias ? ' The complete list also has this as ' + t.alias + '.' : ''); }
    else nameHtml = `<span class="legend">${esc(l.text || 'unnamed')}</span>`;
    const whyHtml = why ? `<details class="why"><summary>why?</summary><div>${why}</div></details>` : '';
    const sumTxt = sumOf(e) || '-';
    detail.innerHTML = `
      <div class="dtop">
        ${byHtml(e)}<span class="dirb ${e.dir}">${e.dir === 'in' ? 'IN' : 'OUT'}</span>
        <span class="dname">${nameHtml}</span>
        <span class="dmeta"><span>header <b>${e.h}</b></span><span>${e.data.length} bytes</span><span title="local time">${fmtFull(e.t)}</span>${whyHtml}</span>
      </div>
      <div class="dsum"><div class="dsum-box"><span class="dsum-lab">Payload</span><b>${esc(sumTxt)}</b>${e._sum == null ? ' <span class="legend">(first fields only)</span>' : ''}</div></div>
      <div class="rn"><span>name</span><input type="text" id="rnName" value="${esc(u.n || '')}" placeholder="your name for ${e.dir} ${e.h}"><span>note</span><input type="text" id="rnNote" value="${esc(u.note || '')}" placeholder="note"><button id="rnSave">Save</button><button id="rnDel">Clear</button></div>
      <div class="sec sec-fields">Fields <span class="src ${srcCls}">${srcTxt}</span></div>
      <table class="fl"><thead><tr><td class="of">off</td><td class="k">field</td><td class="ty">type</td><td>value</td></tr></thead><tbody>${fieldRows(dec) || '<tr><td colspan="4" class="legend">no fields</td></tr>'}</tbody></table>
      <div class="st"><span>structure</span><input type="text" id="stIn" value="${esc(custom || dec.structure || '')}" placeholder="e.g. isiB(i)" title="structure letters: i int, s string, B bool, b byte, u short, l long, d double, f float, (..) loop"><button id="stTry">Try</button><button id="stSave">Save for ${esc(k)}</button><button id="stReset">Auto</button><span class="legend">i s B b u l d f (..)</span></div>
      <div class="sec">Expression</div>
      <pre id="pExpr">${esc(dec.expr)}</pre>
      <div class="cp"><button id="cpExpr">Copy expression</button><button id="cpRaw">Copy packet string</button><button id="cpHex">Copy hex</button><span class="sp"></span>${e.dir === 'out' ? '<button id="reSend" title="Send these exact bytes again (validated like the composer)">Resend</button>' : ''}<button id="toComp" title="Open an editable copy in the Composer">Open in composer</button></div>
      <div class="sec">Hex dump <span class="legend">(payload)</span></div><pre id="pHex">${esc(hexd)}</pre>`;
    detail.scrollTop = 0;
    const sel = detail.querySelector.bind(detail);
    sel('#cpExpr').onclick = () => copy(dec.expr, 'expression');
    sel('#cpRaw').onclick = () => copy(D.rawString(wire), 'packet string');
    sel('#cpHex').onclick = () => copy(D.hexLine(e.data), 'hex bytes');
    sel('#toComp').onclick = () => { openInComposer(e.dir, dec.expr); };
    if (sel('#reSend')) sel('#reSend').onclick = ev => { openInComposer('out', dec.expr); doSend(ev); };
    const stv = () => sel('#stIn').value.replace(/\s+/g, '');
    sel('#stTry').onclick = () => { const v = stv(); S.tryStruct = v ? { k, s: v } : null; renderDetail(e); };
    sel('#stIn').addEventListener('keydown', x => { if (x.key === 'Enter') sel('#stTry').click(); });
    sel('#stSave').onclick = () => { const v = stv(); const c = names[k] || { n: '', note: '' }; if (v) c.st = v; else delete c.st; if (c.n || c.note || c.st) names[k] = c; else delete names[k]; saveNames(); S.tryStruct = null; toast(`Saved structure for ${k}`); renderDetail(e); };
    sel('#stReset').onclick = () => { S.tryStruct = null; const c = names[k]; if (c && c.st) { delete c.st; if (!c.n && !c.note) delete names[k]; saveNames(); } renderDetail(e); };
    const save = () => {
      const n = sel('#rnName').value.trim(), note = sel('#rnNote').value.trim(), st = (names[k] || {}).st;
      if (n || note || st) names[k] = { n, note, ...(st ? { st } : {}) }; else delete names[k];
      saveNames(); renderList(); toast(`Saved ${k}`); if (S.q) refilter();
    };
    sel('#rnSave').onclick = save;
    sel('#rnDel').onclick = () => { delete names[k]; saveNames(); renderDetail(e); renderList(); };
    sel('#rnName').addEventListener('keydown', x => { if (x.key === 'Enter') save(); });
  }

  // ---------- export / import ----------
  function download(name, text, mime = 'application/json') {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name;
    root.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  $('expNames').onclick = () => { download(`habbo-names-${buildKey()}.json`, JSON.stringify({ format: 'habbo-hook-names', version: 1, build: buildKey(), names }, null, 1)); toast(`Exported ${Object.keys(names).length} names`); };
  $('impNames').onclick = () => $('file').click();
  $('file').onchange = async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    try {
      const j = JSON.parse(await f.text()); const n = j.names || j;
      if (!n || typeof n !== 'object') throw new Error('no names object');
      let c = 0; for (const [k, v] of Object.entries(n)) if (/^(in|out):\d+$/.test(k)) { names[k] = typeof v === 'string' ? { n: v, note: '' } : { n: v.n || '', note: v.note || '', ...(v.st ? { st: String(v.st) } : {}) }; c++; }
      saveNames(); renderList(); toast(`Imported ${c} names${j.build && j.build !== buildKey() ? ` (file is for build ${j.build}!)` : ''}`);
    } catch (err) { toast('Import failed: ' + err.message); }
  };
  $('expLog').onclick = () => {
    const pk = S.filtered.map(e => {
      const t = tbl(e.dir, e.h), u = names[e.dir + ':' + e.h] || {}, d = D.decode(e, t, u.st || null), L = d.labels || [];
      return { seq: e.seq, t: e.t, time: fmtFull(e.t), dir: e.dir, h: e.h, name: label(e.dir, e.h).text || undefined,
        nameConfidence: u.n ? 'user' : t && t.n ? { c: 'confirmed', h: 'high', m: 'medium', l: 'low' }[t.cf] : undefined, flashName: t && t.a || undefined,
        summary: sumOf(e) || undefined, len: e.data.length, hex: D.hexLine(e.data), expr: d.expr, exprSource: d.source, structure: d.structure,
        fields: d.tokens.slice(0, 200).map(k => ({ o: k.o, t: k.t, v: k.t === 'X' ? D.hexLine(k.v) : k.v, label: (k.k >= 0 && L[k.k]) || undefined, guessed: k.guessed || undefined })) };
    });
    download(`habbo-packets-${buildKey()}-${Date.now()}.json`, JSON.stringify({ build: buildKey(), bundledTableBuild: NAMES.build, exportedAt: new Date().toISOString(), count: pk.length, packets: pk }));
    toast(`Exported ${pk.length} packets`);
  };

  // ---------- controls ----------
  function setPaused(p) {
    S.paused = p; $('pause').textContent = p ? 'Resume' : 'Pause'; $('pause').classList.toggle('on', p);
    if (!p && S.pausedQ.length) { for (const e of S.pausedQ) { S.pend.push(e); S.total++; } S.pausedQ.length = 0; }
    S.dirty = true; schedule(); renderStatus();
  }
  $('pause').onclick = () => setPaused(!S.paused);
  $('clear').onclick = () => { S.entries.length = 0; S.filtered.length = 0; S.pend.length = 0; S.pausedQ.length = 0; S.selected = null; H.clear(); detail.innerHTML = '<div class="empty">Cleared.</div>'; renderList(); renderStatus(); };
  $('follow').checked = S.follow; $('follow').onchange = e => { S.follow = e.target.checked; S.dirtyFollow = true; persist(); schedule(); };
  $('fin').checked = S.showIn; $('fin').onchange = e => { S.showIn = e.target.checked; persist(); refilter(); };
  $('fout').checked = S.showOut; $('fout').onchange = e => { S.showOut = e.target.checked; persist(); refilter(); };
  $('inc').value = S.inc; $('inc').oninput = e => { S.inc = e.target.value; fInc = parseIds(S.inc); persist(); refilter(); };
  $('exc').value = S.exc; $('exc').oninput = e => { S.exc = e.target.value; fExc = parseIds(S.exc); persist(); refilter(); };
  $('q').value = S.q; $('q').oninput = e => { S.q = e.target.value.trim(); persist(); refilter(); };
  panel.classList.toggle('compact', S.compact); $('compact').checked = S.compact; $('h24').checked = h24;
  $('compact').onchange = e => { S.compact = e.target.checked; ROW = S.compact ? 16 : 20; panel.classList.toggle('compact', S.compact); persist(); renderList(); };
  $('h24').onchange = e => { h24 = e.target.checked; SETTINGS.h24 = h24; saveSettings(); persist(); renderList(); const r = root.querySelector('input[name=setTime][value="24"]'); const r2 = root.querySelector('input[name=setTime][value="12"]'); if (r) r.checked = h24; if (r2) r2.checked = !h24; };
  $('clog').checked = H.consoleLog; $('clog').onchange = e => { H.consoleLog = e.target.checked; lsSet('habboHook.consoleLog', H.consoleLog); };
  $('bund').onchange = e => { S.useBundled = e.target.checked; refreshBuild(); resummarise(); renderList(); if (S.selected != null) { const e2 = S.entries.find(x => x.seq === S.selected); if (e2) renderDetail(e2); } if (S.q) refilter(); };
  $('close').onclick = () => setVisible(false);

  function persist() {
    const r = panel.getBoundingClientRect();
    lsSet('habboHook.ui', { x: panel.style.left ? parseInt(panel.style.left) : undefined, y: panel.style.top ? parseInt(panel.style.top) : undefined,
      w: S.min && S.full ? S.full.w : Math.round(r.width) || ui.w, h: S.min && S.full ? S.full.h : Math.round(r.height) || ui.h, visible: S.visible, follow: S.follow, showIn: S.showIn, showOut: S.showOut, inc: S.inc, exc: S.exc, q: S.q, compact: S.compact, h24, min: S.min, tab: curTab });
  }
  function clampPanel() {
    const vw = innerWidth, vh = innerHeight, r = panel.getBoundingClientRect();
    let x = parseInt(panel.style.left || 0), y = parseInt(panel.style.top || 0);
    x = Math.min(Math.max(0, x), Math.max(0, vw - 120)); y = Math.min(Math.max(0, y), Math.max(0, vh - 60));
    panel.style.left = x + 'px'; panel.style.top = y + 'px';
    panel.style.maxWidth = vw + 'px'; panel.style.maxHeight = vh + 'px';
  }
  function setVisible(v) {
    S.visible = v; panel.classList.toggle('show', v); persist();
    if (v) { clampPanel(); S.dirtyFollow = true; flush(); renderStatus(); refreshBuild(); applyTheme(); refreshPending(); }
    else { const a = root.activeElement; if (a && a.blur) a.blur(); try { document.activeElement && document.activeElement === host && host.blur(); } catch {} }
  }
  const KEYDEF = { mt: 'Ctrl+Shift+KeyM', ex: 'Ctrl+Shift+KeyH' };
  const keys = Object.assign({}, KEYDEF, lsGet('habboHook.keys', {}));
  const comboOf = e => { if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null; return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean).concat(e.code || e.key).join('+'); };
  const keyLabel = k => k.replace(/Key([A-Z])/, '$1').replace(/Digit(\d)/, '$1');
  let keyRec = null;
  function showKeys() {
    $('kMt').textContent = keyLabel(keys.mt); $('kEx').textContent = keyLabel(keys.ex);
    $('mtExp').title = `Packets, Composer, .hab editor, Inspector (${keyLabel(keys.ex)})`;
    $('mthd').title = `Mod Tools (${keyLabel(keys.mt)})`;
    const dock = $('mtDock'); if (dock) dock.title = `Open Mod Tools (${keyLabel(keys.mt)})`;
  }
  function recordKey(which) { keyRec = which; const b = which === 'mt' ? $('kMt') : $('kEx'); b.textContent = 'press keys…'; b.classList.add('rec'); }
  $('kMt').onclick = () => recordKey('mt'); $('kEx').onclick = () => recordKey('ex');
  addEventListener('keydown', e => {
    if (keyRec) {
      if (e.key === 'Escape') { keyRec = null; root.querySelectorAll('.keyb').forEach(b => b.classList.remove('rec')); showKeys(); e.preventDefault(); e.stopImmediatePropagation(); return; }
      const c = comboOf(e); if (!c) return; e.preventDefault(); e.stopImmediatePropagation();
      if (!/^(Ctrl|Alt|Meta)\+/.test(c) && !/^F\d+$/.test(c)) { toast('Use Ctrl, Alt or Meta with a key (or an F-key), so typing in the game is never caught'); return; }
      const other = keyRec === 'mt' ? 'ex' : 'mt'; if (keys[other] === c) { toast('Already used for ' + (other === 'mt' ? 'Mod Tools' : 'Explorer')); return; }
      keys[keyRec] = c; lsSet('habboHook.keys', keys); keyRec = null; root.querySelectorAll('.keyb').forEach(b => b.classList.remove('rec')); showKeys(); toast('Saved key ' + keyLabel(c)); return;
    }
    const c = comboOf(e); if (!c) return;
    if (H.launch === 'pending' || H.launch === 'normal' || H.launch === 'skip') return;
    if (c === keys.mt) { e.preventDefault(); setMt(!mtShown); }
    else if (c === keys.ex) { e.preventDefault(); setVisible(!S.visible); }
  }, true);

  const CPT = Object.assign({ by: {} }, lsGet('habboHook.compact', {}) || {});
  if (!CPT.by || typeof CPT.by !== 'object') CPT.by = {};
  const cptSave = () => lsSet('habboHook.compact', { by: CPT.by });
  function wireCompact(hd, isOn, set) {
    const btn = hd.querySelector('.cpb');
    if (btn) btn.onclick = ev => { ev.stopPropagation(); set(!isOn()); };
    hd.addEventListener('dblclick', e => { if (!e.target.closest('.x,.mn')) set(!isOn()); });
    let down = null;
    hd.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
    hd.addEventListener('pointerup', e => {
      if (isOn() && down && !e.target.closest('.x,.mn') && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) set(false);
      down = null;
    });
  }
  function dragPageLock(on) {
    try {
      const r = document.documentElement;
      if (on) { r.style.setProperty('user-select', 'none', 'important'); r.style.setProperty('-webkit-user-select', 'none', 'important'); }
      else { r.style.removeProperty('user-select'); r.style.removeProperty('-webkit-user-select'); }
    } catch {}
  }
  function makeDraggable(handle, el, onEnd, ignore) {
    let dx = 0, dy = 0, drag = false, sx = 0, sy = 0;
    handle.addEventListener('pointerdown', e => {
      if (ignore && e.target.closest(ignore)) return; if (e.button !== 0) return;
      e.preventDefault();
      drag = true; dragPageLock(true); sx = e.clientX; sy = e.clientY;
      const r = el.getBoundingClientRect(); dx = e.clientX - r.left; dy = e.clientY - r.top;
      try { handle.setPointerCapture(e.pointerId); } catch {}
    });
    handle.addEventListener('pointermove', e => { if (!drag) return; el.style.left = (e.clientX - dx) + 'px'; el.style.top = (e.clientY - dy) + 'px'; });
    const end = e => { if (!drag) return; drag = false; dragPageLock(false); onEnd({ x: e.clientX, y: e.clientY, moved: Math.hypot(e.clientX - sx, e.clientY - sy) >= 4 }); };
    handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
  }
  makeDraggable($('hd'), panel, () => { clampPanel(); persist(); }, '.x,.mn');
  new ResizeObserver(() => { if (S.visible && !S.min) { renderList(); persist(); } }).observe(panel);
  addEventListener('resize', () => {
    if (S.visible) clampPanel();
    if (mtShown) clampBox($('mt'));
    // mtDock stays locked after first place - no resize re-place / clamp (avoids jitter)
    const sw = $('setwin'); if (sw && sw.classList.contains('show')) clampBox(sw);
    for (const el of root.querySelectorAll('.panel.pop')) clampBox(el);
  });

  // ----- minimise to a title-bar stub (restores at the same place and size) -----
  function setMin(v) {
    if (v && !S.min) { const r = panel.getBoundingClientRect(); S.full = { w: Math.round(r.width), h: Math.round(r.height) }; }
    S.min = !!v; panel.classList.toggle('min', S.min);
    $('cptb').title = S.min ? 'Expand' : 'Compact: shrink to a short pill (click the pill or this button to restore)';
    CPT.by.explorer = S.min; cptSave();
    persist(); if (!S.min) { S.dirtyFollow = true; schedule(); renderList(); }
  }
  wireCompact($('hd'), () => S.min, setMin);

  function clampBox(el, snap) {
    const r = el.getBoundingClientRect(), M = 6, S2 = 14; let x = r.left, y = r.top;
    x = Math.min(Math.max(M, x), Math.max(M, innerWidth - r.width - M)); y = Math.min(Math.max(M, y), Math.max(M, innerHeight - r.height - M));
    if (snap) { if (x - M < S2) x = M; if (innerWidth - r.width - M - x < S2) x = innerWidth - r.width - M; if (y - M < S2) y = M; if (innerHeight - r.height - M - y < S2) y = innerHeight - r.height - M; }
    el.style.left = Math.round(x) + 'px'; el.style.top = Math.round(y) + 'px'; el.style.bottom = 'auto'; el.style.right = 'auto';
  }

  const mt = $('mt');
  const mtDock = $('mtDock');
  const mtGeom = lsGet('habboHook.mt', {});
  // First launch: show Mod Tools so new users can find Settings / keybinds
  let mtShown = mtGeom.visible != null ? !!mtGeom.visible : true;
  let mtDockArmed = true; // flipped off for Original / pending launch until Scripter starts
  let mtDockPref = true;  // mirrors SETTINGS.mtDock (default on); updated when settings load/change
  const MT_DOCK_LEFT = 8;
  // Negative: nest into background_hotel_top so the dock sits on the mid-strip red-line target (~100px),
  // still below yellow hotel H / expand (~ends ~55px). Hotel rect ~0,0 123×138 stage px.
  const MT_DOCK_MARGIN = -38;
  const MT_DOCK_MIN_TOP = 60;  // never cover yellow hotel-top buttons
  // Stable CSS fallback when hotel top cannot be measured - never in-room top:8 under chrome.
  const MT_DOCK_FALLBACK_TOP = 100;
  function placeMt() {
    const r = mt.getBoundingClientRect(); mt.style.left = '8px'; mt.style.top = Math.max(6, innerHeight - r.height - 64) + 'px';
  }
  function mtDockStageMap() {
    const D = DBG || globalThis.__habboDebug;
    if (D && typeof D.mapping === 'function') {
      try { const m = D.mapping(); if (m) return m; } catch {}
    }
    let best = null, area = 0;
    for (const c of document.querySelectorAll('canvas')) {
      const r = c.getBoundingClientRect(), a = r.width * r.height;
      if (a > area) { area = a; best = c; }
    }
    if (!best) return null;
    const cr = best.getBoundingClientRect();
    let sw = cr.width, sh = cr.height;
    try {
      const wm = globalThis.__habboHook && globalThis.__habboHook.wm;
      const d = wm && typeof wm.getDesktop === 'function' && wm.getDesktop(0);
      if (d) {
        const r = { x: 0, y: 0, width: 0, height: 0 };
        if (D && typeof D.rectOf === 'function') Object.assign(r, D.rectOf(d));
        else d.getGlobalRectangle(r);
        if (r.width > 0 && r.height > 0) { sw = r.width; sh = r.height; }
      }
    } catch {}
    return { left: cr.left, top: cr.top, sx: cr.width / sw, sy: cr.height / sh };
  }
  function findHotelTopWin() {
    const D = DBG || globalThis.__habboDebug;
    const wm = globalThis.__habboHook && globalThis.__habboHook.wm;
    let desks = [];
    try { if (D && typeof D.desktops === 'function') desks = D.desktops(wm) || []; } catch { desks = []; }
    if (!desks.length && wm && typeof wm.getDesktop === 'function') {
      for (let i = 0; i < 8; i++) {
        try { const d = wm.getDesktop(i); if (d && desks.indexOf(d) < 0) desks.push(d); } catch {}
      }
    }
    for (const d of desks) {
      try {
        if (typeof d.findChildByName === 'function') {
          const w = d.findChildByName('background_hotel_top');
          if (w) return w;
        }
      } catch {}
    }
    const walk = (node, depth, n) => {
      if (!node || depth > 40 || n.count > 4000) return null;
      n.count++;
      try { if (node.name === 'background_hotel_top') return node; } catch {}
      let kids = null;
      try { kids = node.children; } catch {}
      if (kids && kids.length) {
        for (let i = 0; i < kids.length; i++) { const f = walk(kids[i], depth + 1, n); if (f) return f; }
        return null;
      }
      let num = 0;
      try { num = node.numChildren || 0; } catch { return null; }
      for (let i = 0; i < num; i++) {
        let c = null;
        try { c = node.getChildAt(i); } catch { continue; }
        const f = walk(c, depth + 1, n); if (f) return f;
      }
      return null;
    };
    const n = { count: 0 };
    for (const d of desks) { const f = walk(d, 0, n); if (f) return f; }
    return null;
  }
  // Top-left Habbo-style dock: place once below hotel top, then reuse locked left/top (no drag / hide-show drift)
  let mtDockPlaced = false;
  let mtDockLockedLeft = null;
  let mtDockLockedTop = null;
  function applyMtDockLocked() {
    if (!mtDock || mtDockLockedTop == null) return false;
    mtDock.style.left = (mtDockLockedLeft != null ? mtDockLockedLeft : MT_DOCK_LEFT) + 'px';
    mtDock.style.top = mtDockLockedTop + 'px';
    mtDockPlaced = true;
    return true;
  }
  function placeMtDock(force) {
    if (!mtDock) return;
    // Once locked, always re-apply that CSS - never remeasure into top:8 under hotel chrome
    if (mtDockLockedTop != null) { applyMtDockLocked(); return; }
    if (mtDockPlaced && !force) return;
    let top = MT_DOCK_FALLBACK_TOP;
    let fromHotel = false;
    try {
      const win = findHotelTopWin();
      if (win) {
        let vis = true;
        try { vis = win.visible !== false; } catch {}
        const D = DBG || globalThis.__habboDebug;
        let r = null;
        try {
          if (D && typeof D.rectOf === 'function') r = D.rectOf(win);
          else { r = { x: 0, y: 0, width: 0, height: 0 }; win.getGlobalRectangle(r); }
        } catch { r = null; }
        if (vis && r && r.height > 0) {
          const m = mtDockStageMap();
          if (m) {
            top = Math.round(m.top + (r.y + r.height) * m.sy + MT_DOCK_MARGIN);
            fromHotel = true;
          }
        }
      }
    } catch { top = MT_DOCK_FALLBACK_TOP; fromHotel = false; }
    // Mid hotel-top strip when measured (~100px); otherwise stable fallback - never in-room top:8
    top = fromHotel ? Math.max(MT_DOCK_MIN_TOP, top) : MT_DOCK_FALLBACK_TOP;
    mtDockLockedLeft = MT_DOCK_LEFT;
    mtDockLockedTop = top;
    applyMtDockLocked();
  }
  function syncMtDock() {
    if (!mtDock) return;
    const on = mtDockArmed && !mtShown && mtDockPref;
    const was = mtDock.classList.contains('show');
    mtDock.classList.toggle('show', on);
    if (on) {
      if (!was) placeMtDock(true);
      applyTheme();
    }
    // Keep locked left/top across hide → show so reopen never snaps under hotel chrome
  }
  function setMt(v) {
    mtShown = v; mt.classList.toggle('show', v); const g = lsGet('habboHook.mt', {});
    if (v) {
      if (g.x == null) placeMt(); else { mt.style.left = g.x + 'px'; mt.style.top = g.y + 'px'; }
      applyTheme(); clampBox(mt);
    }
    lsSet('habboHook.mt', { visible: v, x: g.x, y: g.y });   // position is only stored once you move the window yourself
    syncMtDock();
  }
  makeDraggable($('mthd'), mt, () => { clampBox(mt); const r = mt.getBoundingClientRect(); lsSet('habboHook.mt', { visible: mtShown, x: Math.round(r.left), y: Math.round(r.top) }); }, '.x,.mn');
  const setMtCpt = v => { v = !!v; mt.classList.toggle('min', v); $('mtcpt').title = v ? 'Expand' : 'Compact: shrink to a short pill (click the pill or this button to restore)'; CPT.by.modtools = v; cptSave(); };
  wireCompact($('mthd'), () => mt.classList.contains('min'), setMtCpt);
  if (CPT.by.modtools) setMtCpt(true);
  $('mtx').onclick = () => setMt(false);
  if (mtDock) mtDock.onclick = () => setMt(true);
  $('mtExp').onclick = () => { if (!S.visible) setVisible(true); if (S.min) setMin(false); };
  async function openTool(w) {   // kept for scripts/tests: opens Explorer on a tab
    if (!S.visible) setVisible(true); if (S.min) setMin(false);
    if (w === 'img') { setTab('hab'); if (!habS.hab) await habOpen(); $('hKind').value = 'img'; habList(); }
    else setTab(w === 'log' ? 'log' : w);
  }
  // initial geometry
  panel.style.width = (ui.w || 980) + 'px'; panel.style.height = (ui.h || 720) + 'px';
  panel.style.left = (ui.x != null ? ui.x : Math.max(8, innerWidth - (ui.w || 980) - 16)) + 'px';
  panel.style.top = (ui.y != null ? ui.y : 40) + 'px';

  // ---------- build detection / warning ----------
  const noteFell = {};
  function viaHabbo(key, kind, title, text) {
    if (noteFell[key]) return false;
    const N = H.notify; if (typeof N !== 'function') return false;
    try { return !!N(title, text, null, { kind, key, fallback: () => { noteFell[key] = true; refreshBuild(); } }); } catch { return false; }
  }
  function refreshBuild() {
    if (H.names && H.names !== NAMES) { NAMES = H.names; S.useBundled = null; }
    reloadNames();
    const b = H.build, pill = $('bpill'), warn = $('warn');
    pill.textContent = b ? 'build ' + b : 'build: detecting…';
    pill.className = 'pill ' + (b ? (buildMatches() ? 'ok' : 'bad') : '');
    $('bund').checked = bundledOn();
    warn.className = 'warn'; warn.textContent = '';
    if (b && buildMatches() && NAMES.auto) {
      const from = esc(String(NAMES.source || '').replace(/^.*from build (\S+).*$/, '$1')), n = NAMES.mapped.in + NAMES.mapped.out, tot = NAMES.total.in + NAMES.total.out;
      if (!viaHabbo('names:' + b, 'warn', 'New build ' + b, `${n} of ${tot} packet names auto-mapped from ${from}. Others show as numbers.`)) {
        warn.className = 'warn show';
        warn.innerHTML = `New client build <b>${esc(b)}</b>: ${n} of ${tot} packet names were auto-mapped from build ${from} by code shape (marked ~). Other headers show as numbers.`;
      }
    }
    else if (b && !buildMatches()) {
      if (!viaHabbo('names:' + b + ':' + NAMES.build, 'warn', 'Build ' + b, `Built-in names are for ${NAMES.build}; header names may be wrong.`)) {
        warn.className = 'warn show';
        warn.innerHTML = `This is build <b>${esc(b)}</b>, but the built-in names are for <b>${esc(NAMES.build)}</b>, so header ids and names may be wrong. ${bundledOn() ? 'They are <b>still in use</b> because “built-in names” is ticked.' : 'They are switched off (your own saved names still work; decoding falls back to guesses).'}`;
      }
    }
    if (H.patchError) {
      if (!viaHabbo('patch:' + String(H.patchError).slice(0, 40), 'error', 'Habbo Hook', String(H.patchError))) {
        const prev = warn.innerHTML;
        warn.className = 'warn show err';
        warn.innerHTML = esc(String(H.patchError)) + (prev ? '<br>' + prev : '');
      }
    }
  }
  let bTries = 0;
  const bt = setInterval(() => { const old = namesBuild; refreshBuild(); if ((H.build && bTries++ > 2) || bTries > 600) clearInterval(bt); if (old !== namesBuild) { resummarise(); renderList(); } if (themeState.want && !themeState.fresh && !themeState.error) applyTheme(); }, 500);

  // ---------- tabs / more ----------
  let curTab = 'log';
  const POP_TABS = ['log', 'comp', 'hab', 'insp'];
  const POP_TITLE = { log: 'Packets', comp: 'Composer', hab: '.hab editor', insp: 'Inspector' };
  let popGeom = lsGet('habboHook.pop', {}) || {};
  const popWin = {};
  let zTop = 5;
  const bringFront = el => { el.style.zIndex = ++zTop; };
  const isPopped = t => !!(popWin[t] && popWin[t].classList.contains('show'));
  function savePop() {
    const o = Object.assign({}, popGeom);
    for (const t of POP_TABS) {
      const prev = o[t] || {}, on = isPopped(t), w = popWin[t];
      if (on && w) { const r = w.getBoundingClientRect(), compact = w.classList.contains('min'); o[t] = { on: true, x: Math.round(r.left), y: Math.round(r.top), w: compact && prev.w ? prev.w : Math.round(r.width), h: compact && prev.h ? prev.h : Math.round(r.height) }; }
      else o[t] = { on: false, x: prev.x, y: prev.y, w: prev.w, h: prev.h };
    }
    popGeom = o; lsSet('habboHook.pop', o);
  }
  function slotForPanes() { return $('stat').parentElement; }  // .ft - panes (and placeholders) sit just above the footer
  function placeholder(t) {
    let ph = $('ph-' + t);
    if (!ph) {
      ph = document.createElement('div'); ph.id = 'ph-' + t; ph.className = 'popph';
      ph.innerHTML = `<div class="empty">${POP_TITLE[t]} is popped out. <button type="button" data-dock="${t}">Click to dock</button></div>`;
      ph.querySelector('button').onclick = ev => { ev.stopPropagation(); dock(t); };
      panel.querySelector('.body').insertBefore(ph, slotForPanes());
    }
    return ph;
  }
  function makePop(t) {
    const el = document.createElement('div'); el.className = 'panel pop'; el.id = 'pop-' + t;
    el.innerHTML = `<div class="hd pophd"><span class="t"><span>${POP_TITLE[t]}</span></span><span class="sp"></span><span class="mn" data-win title="Open in its own window (no tabs or address bar)">^</span><span class="mn pwdk" data-dock title="Snap back into Explorer">v</span><span class="mn cpb" title="Compact: shrink to a short pill (click the pill or this button to restore)"><i class="cpi"></i></span><span class="x" title="Close">x</span></div><div class="body popbody"></div>`;
    root.appendChild(el);
    for (const ev of ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick', 'wheel', 'contextmenu', 'touchstart'])
      el.addEventListener(ev, e => e.stopPropagation(), { passive: ev === 'wheel' });
    el.addEventListener('pointerdown', () => bringFront(el));
    makeDraggable(el.querySelector('.pophd'), el, d => { // clamp + persist, or dock when dropped on Explorer's title bar
      if (dropOnHeader(d, panel)) { dock(t); return; }
      const r = el.getBoundingClientRect(), M = 6;
      let x = Math.min(Math.max(M, r.left), Math.max(M, innerWidth - 120)), y = Math.min(Math.max(M, r.top), Math.max(M, innerHeight - 40));
      el.style.left = x + 'px'; el.style.top = y + 'px'; savePop();
    }, '.x,.mn');
    const setPopCpt = v => { v = !!v; if (v === el.classList.contains('min')) return; el.classList.toggle('min', v); CPT.by['tab:' + t] = v; cptSave(); if (!v) clampBox(el); savePop(); };
    wireCompact(el.querySelector('.pophd'), () => el.classList.contains('min'), setPopCpt);
    if (CPT.by['tab:' + t]) el.classList.add('min');
    new ResizeObserver(() => { if (isPopped(t) && !el.classList.contains('min')) { if (t === 'log') renderList(); savePop(); } }).observe(el);
    el.querySelector('[data-dock]').onclick = ev => { ev.stopPropagation(); dock(t); };
    el.querySelector('.x').onclick = ev => { ev.stopPropagation(); dismissPop(t); };
    el.querySelector('[data-win]').onclick = ev => {
      ev.stopPropagation(); const PM = globalThis.__habboPopMirror;
      if (!PM || !PM.available()) { toast('Own-window pop-out needs the extension bridge: reload the game page'); return; }
      const r = el.getBoundingClientRect();
      PM.open({ el, styleRoot: root, key: 'tab-' + t, title: POP_TITLE[t], w: r.width, h: r.height, onClosed: (from, reason) => {
        el.classList.remove('mir');
        if (reason === 'dock') clampBox(el);
        else dismissPop(t);
      } })
        .then(() => el.classList.add('mir'), () => toast('The browser did not open the window'));
    };
    const g = popGeom[t] || {};
    el.style.width = (g.w || 640) + 'px'; el.style.height = (g.h || 480) + 'px';
    el.style.left = (g.x != null ? g.x : 80 + POP_TABS.indexOf(t) * 28) + 'px';
    el.style.top = (g.y != null ? g.y : 60 + POP_TABS.indexOf(t) * 28) + 'px';
    if (themeState.applied) { el.classList.add('habbo'); if (themeState.info) el.style.setProperty('--frame', themeState.info.colors.frame); }
    return el;
  }
  function popOut(t) {
    if (isPopped(t)) { bringFront(popWin[t]); return; }
    const w = popWin[t] || (popWin[t] = makePop(t));
    w.querySelector('.popbody').appendChild($('p-' + t));
    $('p-' + t).classList.add('show');
    w.classList.add('show');
    if (themeState.applied) { w.classList.add('habbo'); if (themeState.info) w.style.setProperty('--frame', themeState.info.colors.frame); }
    const ph = placeholder(t); ph.classList.toggle('show', curTab === t);
    if (t === 'log') { S.dirtyFollow = true; schedule(); }
    if (t === 'comp') refreshHeads();
    if (t === 'hab') habInit();
    savePop(); bringFront(w);
  }
  function dock(t) {
    if (!isPopped(t) && !(popWin[t] && popWin[t].classList.contains('dismissed'))) return;
    settlePop(t);
    if (!S.visible) setVisible(true);
    if (S.min) setMin(false);
    setTab(t);
    bringFront(panel);
    if (t === 'log') { S.dirtyFollow = true; schedule(); }
  }
  // close/hide a popped tab without opening or un-minimising Explorer; content returns quietly
  function dismissPop(t) {
    if (!popWin[t] || (!isPopped(t) && !popWin[t].classList.contains('mir'))) return;
    settlePop(t);
  }
  function settlePop(t) {
    if (!popWin[t] || !popWin[t].querySelector('.popbody').contains($('p-' + t))) return;
    panel.querySelector('.body').insertBefore($('p-' + t), slotForPanes());
    $('p-' + t).classList.toggle('show', curTab === t);
    popWin[t].classList.remove('show', 'mir', 'dismissed');
    const ph = $('ph-' + t); if (ph) ph.classList.remove('show');
    savePop();
  }
  // a popped window only docks when it was really dragged and the pointer is let go over the parent's title bar;
  // merely overlapping the parent (the usual case while Explorer is open) no longer snaps it back
  function dropOnHeader(d, parent) {
    if (!d || !d.moved || !parent || !parent.isConnected) return false;
    const hd = (parent.querySelector && parent.querySelector(':scope > .hd')) || parent, r = hd.getBoundingClientRect();
    return r.width > 0 && d.x >= r.left && d.x <= r.right && d.y >= r.top && d.y <= r.bottom;
  }
  panel.addEventListener('pointerdown', () => bringFront(panel));
  function setTab(t) {
    curTab = t; if (S.inited) persist();
    for (const el of root.querySelectorAll('#tabs .tab')) el.classList.toggle('sel', el.dataset.tab === t);
    for (const id of POP_TABS) {
      const popped = isPopped(id);
      $('p-' + id).classList.toggle('show', popped || id === t);  // a popped pane stays visible in its own window
      const ph = $('ph-' + id); if (ph) ph.classList.toggle('show', popped && id === t);
    }
    if (t === 'log' && !isPopped('log')) { S.dirtyFollow = true; schedule(); }
    if (t === 'comp') refreshHeads();
    if (t === 'hab') habInit();
    if (isPopped(t) && popWin[t]) bringFront(popWin[t]);
  }
  $('tabs').addEventListener('click', ev => {
    const tab = ev.target.closest('.tab'); if (tab) setTab(tab.dataset.tab);
  });
  $('tabs').addEventListener('dblclick', ev => {
    const tab = ev.target.closest('.tab'); if (!tab) return;
    ev.preventDefault(); popOut(tab.dataset.tab);
  });
  $('moreB').onclick = () => { $('more').classList.toggle('show'); $('moreB').classList.toggle('on'); };

  const winGeom = () => lsGet('habboHook.win', {}) || {};
  function makeWindow(opts = {}) {
    const key = String(opts.key || opts.title || 'win').slice(0, 80);
    const el = document.createElement('div'); el.className = 'panel pop pw' + (opts.cls ? ' ' + opts.cls : '');
    el.dataset.win = key;
    el.innerHTML = `<div class="hd pophd"><span class="t"><span class="pwt"></span></span><span class="pwst"></span><span class="sp"></span>${opts.popOut === false ? '' : '<span class="mn pwpo" title="Pop out into its own window (no tabs or address bar)">^</span>'}<span class="mn pwdk" hidden title="Snap back into the main window">v</span><span class="mn cpb pwc" title="Compact: shrink to a short pill (click the pill or this button to restore)"><i class="cpi"></i></span><span class="x pwx" title="Close">x</span></div><div class="body popbody pwbody"></div>`;
    const tEl = el.querySelector('.pwt'), body = el.querySelector('.pwbody');
    tEl.textContent = opts.title || '';
    root.appendChild(el);
    for (const ev of ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick', 'wheel', 'contextmenu', 'touchstart'])
      el.addEventListener(ev, e => e.stopPropagation(), { passive: ev === 'wheel' });
    el.addEventListener('pointerdown', () => bringFront(el));
    const save = () => { if (!el.classList.contains('show') || h.mirrored) return; const r = el.getBoundingClientRect(); const g = winGeom(), old = g[key] || {}, cp = el.classList.contains('cpt'); g[key] = { x: Math.round(r.left), y: Math.round(r.top), w: cp && old.w ? old.w : Math.round(r.width), h: cp && old.h ? old.h : Math.round(r.height) }; lsSet('habboHook.win', g); };
    makeDraggable(el.querySelector('.pophd'), el, d => { if (h.parentEl && h.snapsBack && dropOnHeader(d, h.parentEl)) { h.snapBack(); return; } clampBox(el, true); save(); }, '.x,.mn');
    let rsT = 0; new ResizeObserver(() => { clearTimeout(rsT); rsT = setTimeout(save, 150); if (h.onResize) try { h.onResize(); } catch {} }).observe(el);
    const g = winGeom()[key] || {};
    el.style.width = Math.max(200, g.w || opts.width || 420) + 'px'; el.style.height = Math.max(120, g.h || opts.height || 360) + 'px';
    if (opts.minWidth) el.style.minWidth = `min(${opts.minWidth}px,100vw)`;
    if (opts.minHeight) el.style.minHeight = `min(${opts.minHeight}px,100vh)`;
    const n = root.querySelectorAll('.panel.pw').length;
    el.style.left = (g.x != null ? g.x : 120 + n * 24) + 'px'; el.style.top = (g.y != null ? g.y : 80 + n * 24) + 'px';
    let closeCbs = [], popWinRef = null, popTimer = 0, mirror = null, mirrorBusy = false, status = { text: '', on: null }, cptCbs = [];
    const stEl = el.querySelector('.pwst');
    const drawStatus = () => { stEl.textContent = status.text || ''; stEl.classList.toggle('on', !!status.on); if (mirror) mirror.status(status); };
    const h = {
      el, body, key,
      get isOpen() { return el.classList.contains('show') || !!popWinRef || !!mirror; },
      get compact() { return el.classList.contains('cpt'); },
      setCompact(v) { v = !!v; if (v === el.classList.contains('cpt')) return h; el.classList.toggle('cpt', v); CPT.by[key] = v; cptSave(); if (!v) clampBox(el); for (const f of cptCbs) { try { f(v); } catch {} } return h; },
      onCompact(f) { cptCbs.push(f); return () => { cptCbs = cptCbs.filter(x => x !== f); }; },
      setStatus(text, on) { status = { text: String(text == null ? '' : text).slice(0, 14), on: on == null ? null : !!on }; drawStatus(); return h; },
      get status() { return { ...status }; },
      get poppedOut() { return !!popWinRef || !!mirror; },
      get document() { return popWinRef ? popWinRef.document : document; },
      setTitle(t) { tEl.textContent = String(t); if (popWinRef) popWinRef.document.title = String(t); if (mirror) mirror.title(String(t)); },
      show() {
        if (popWinRef) { try { popWinRef.focus(); } catch {} return h; }
        if (mirror) { try { mirror.focus(); } catch {} return h; }
        el.classList.add('show'); if (themeState.applied) el.classList.add('habbo'); applyHud(); clampBox(el); bringFront(el); return h;
      },
      hide() { dropPopouts(false); return h; },
      close() { const was = h.isOpen; h.hide(); if (was) for (const f of closeCbs) { try { f(); } catch (e) { console.debug(e); } } return h; },
      destroy() { h.hide(); el.remove(); closeCbs = []; },
      onClose(f) { closeCbs.push(f); return () => { closeCbs = closeCbs.filter(x => x !== f); }; },
      onResize: null,
      mirrored: false,
      popOut() {
        if (popWinRef) { popWinRef.focus(); return true; }
        if (mirror) { try { mirror.focus(); } catch {} return true; }
        const PM = globalThis.__habboPopMirror;
        if (PM && PM.available()) {
          const r0 = el.getBoundingClientRect(); let ctl = null;
          mirrorBusy = true;
          PM.open({ el, styleRoot: root, key, title: tEl.textContent, w: r0.width, h: r0.height, status: () => status, onClosed: (from, reason) => {
            if (mirror !== ctl && ctl !== null) return;
            if (reason === 'dock') dockMirror();
            else {
              const was = !!(mirror || popWinRef || el.classList.contains('show'));
              dropPopouts(false);
              if (was) for (const f of closeCbs) { try { f(); } catch (e) { console.debug(e); } }
            }
          } })
            .then(c => { ctl = mirror = c; h.mirrored = true; mirrorBusy = false; el.classList.add('mir'); if (h.onPop) try { h.onPop(true); } catch {} })
            .catch(() => { mirrorBusy = false; legacyPop(); });
          return true;
        }
        return legacyPop();
      },
      legacyPop() {
        const r = el.getBoundingClientRect();
        const w = window.open('', 'habbohook_' + key.replace(/\W+/g, '_'), `popup=yes,width=${Math.round(r.width)},height=${Math.round(r.height)}`);
        if (!w) { toast('Pop-out was blocked by the browser'); return false; }
        const d = w.document; d.open(); d.write('<!doctype html><html><head><meta charset="utf-8"><title></title></head><body></body></html>'); d.close();
        d.title = tEl.textContent;
        for (const st of root.querySelectorAll('style')) { const c = d.createElement('style'); c.textContent = st.textContent; d.head.appendChild(c); }
        const base = d.createElement('style'); base.textContent = 'html,body{margin:0;height:100%;overflow:hidden}.panel.pw.popped{position:fixed;inset:0;width:auto!important;height:auto!important;max-width:none;max-height:none;resize:none;display:flex;border:0;box-shadow:none}.panel.pw.popped .pophd{cursor:default}';
        d.head.appendChild(base);
        const shell = d.createElement('div'); shell.className = el.className + ' show popped'; shell.style.cssText = el.getAttribute('style') || ''; shell.style.left = shell.style.top = '0'; shell.style.width = shell.style.height = '';
        shell.innerHTML = `<div class="hd pophd"><span class="t"><span></span></span><span class="sp"></span><span class="mn pwdk" title="Dock back into the game page">v</span><span class="x" title="Close">x</span></div>`;
        shell.querySelector('.t span').textContent = tEl.textContent;
        shell.appendChild(body); d.body.appendChild(shell);
        shell.querySelector('.pwdk').onclick = () => h.dock();
        shell.querySelector('.x').onclick = () => h.close();
        popWinRef = w; el.classList.remove('show');
        const back = () => { if (popWinRef === w) h.close(); };
        w.addEventListener('pagehide', back); w.addEventListener('beforeunload', back);
        popTimer = setInterval(() => { if (w.closed) back(); }, 500);
        w.addEventListener('pointerdown', e => { if (ctxEl && !e.composedPath().includes(ctxEl)) closeMenu(); }, true);
        if (h.onPop) try { h.onPop(true); } catch {}
        return true;
      },
      dock(closed) {
        if (mirror) { dockMirror(); return; }
        if (!popWinRef) return; const w = popWinRef; popWinRef = null; clearInterval(popTimer);
        el.appendChild(body); el.classList.add('show'); clampBox(el); bringFront(el);
        if (!closed) { try { w.close(); } catch {} }
        if (h.onPop) try { h.onPop(false); } catch {}
      },
      onPop: null,
    };
    const legacyPop = () => h.legacyPop();
    function dockMirror() {
      const c = mirror; mirror = null; if (!c) return; h.mirrored = false; el.classList.remove('mir');
      try { c.close(); } catch {}
      if (h.snapsBack && !h._closing) { h.close(); return; }   // a section window snaps all the way into its parent
      el.classList.add('show'); clampBox(el); bringFront(el);
      if (h.onPop) try { h.onPop(false); } catch {}
    }
    function dropPopouts(show) {
      const had = !!(mirror || popWinRef);
      if (mirror) {
        const c = mirror; mirror = null; h.mirrored = false; el.classList.remove('mir');
        try { c.close(); } catch {}
      }
      if (popWinRef) {
        const w = popWinRef; popWinRef = null; clearInterval(popTimer);
        try { el.appendChild(body); } catch {}
        try { if (!w.closed) w.close(); } catch {}
      }
      if (show) { el.classList.add('show'); clampBox(el); bringFront(el); }
      else el.classList.remove('show');
      if (had && h.onPop) try { h.onPop(false); } catch {}
    }
    h.parentEl = null; h.snapsBack = false; h._closing = false;
    h.setDock = (parent, onDock) => {
      h.parentEl = parent && (parent.element || parent.el || parent);
      if (typeof onDock === 'function') h.onDock = onDock;
      h.snapsBack = !!(h.parentEl || h.onDock);
      const b = el.querySelector('.pwdk'); if (b) b.hidden = !h.snapsBack;
      return h;
    };
    h.reveal = () => { h.setCompact(false); if (h.poppedOut) h.dock(); h.show(); return h; };
    h.snapBack = () => {
      if (h._closing) return h;
      if (h.snapsBack) h.close();
      else if (h.poppedOut) h.dock();
      return h;
    };
    const _close = h.close;
    h.close = () => { if (h._closing) return h; h._closing = true; try { return _close(); } finally { h._closing = false; } };
    if (opts.parent || opts.onDock) h.setDock(opts.parent, opts.onDock);
    el.querySelector('.pwx').onclick = ev => { ev.stopPropagation(); h.close(); };
    const dk = el.querySelector('.pwdk'); if (dk) dk.onclick = ev => { ev.stopPropagation(); h.snapBack(); };
    wireCompact(el.querySelector('.pophd'), () => h.compact, v => h.setCompact(v));
    if (CPT.by[key]) el.classList.add('cpt');
    const po = el.querySelector('.pwpo'); if (po) po.onclick = ev => { ev.stopPropagation(); h.popOut(); };
    return h;
  }
  addEventListener('resize', () => { for (const el of root.querySelectorAll('.panel.pw.show')) clampBox(el); });

  const TH = globalThis.__habboTheme;
  const themeState = { want: true, applied: false, fresh: false, error: null, loading: null, rebuildTimer: 0 };
  const whenIdle = (fn, timeout = 2500) => {
    if (typeof requestIdleCallback === 'function') return requestIdleCallback(() => fn(), { timeout });
    return setTimeout(fn, Math.min(timeout, 800));
  };
  function themedWindows() { return [panel, $('mt'), $('mtDock'), $('setwin'), ...root.querySelectorAll('.panel.pop, .panel.dlg')].filter(Boolean); }
  function setThemed(on) {
    for (const el of themedWindows()) {
      el.classList.toggle('habbo', !!on);
      if (on && themeState.info) el.style.setProperty('--frame', themeState.info.colors.frame);
    }
    const ctx = root.querySelector('.ctx'); if (ctx) ctx.classList.toggle('habbo', !!on);
  }
  function setSkin(r) {
    themeState.base = r;
    let st = root.getElementById('habTheme'); if (!st) { st = document.createElement('style'); st.id = 'habTheme'; root.appendChild(st); }
    st.textContent = r.css; themeState.applied = true; themeState.info = r; themeState.error = null;
    setThemed(true);
    if (mtShown && lsGet('habboHook.mt', {}).x == null) requestAnimationFrame(placeMt);
    applyHud();
  }
  function startThemeRebuild() {
    if ((themeState.applied && themeState.fresh) || themeState.loading || themeState.error) return;
    if (!TH) { themeState.error = 'theme module missing'; setThemed(false); panel.classList.remove('skinwait'); return; }
    if (!TH.habUrl(H)) return;                                   // not known yet; retried by the build timer
    // Heavy: fetch window-manager .hab, inflate, many canvas/getImageData passes. Keep off the boot path.
    themeState.loading = TH.load(H).then(r => { themeState.fresh = true; setSkin(r); panel.classList.remove('skinwait'); })
      .catch(err => {
        if (themeState.applied) return;                          // keep the cached skin
        themeState.error = String(err && err.message || err); setThemed(false); panel.classList.remove('skinwait'); toast('Habbo skin unavailable (' + themeState.error + '); using the plain look');
      })
      .finally(() => { themeState.loading = null; });
  }
  function applyTheme() {
    panel.classList.toggle('skinwait', !themeState.applied && !themeState.error);
    if (themeState.applied) setThemed(true);
    if ((themeState.applied && themeState.fresh) || themeState.loading || themeState.error) return;
    if (!TH) { themeState.error = 'theme module missing'; setThemed(false); panel.classList.remove('skinwait'); return; }
    if (!TH.habUrl(H)) return;                                   // not known yet; retried by the build timer
    // Cached CSS is applied immediately elsewhere; defer the rebuild so HabboAir boot stays smooth.
    if (themeState.rebuildTimer) return;
    const delay = themeState.applied ? 1500 : 500;
    themeState.rebuildTimer = whenIdle(() => {
      themeState.rebuildTimer = 0;
      setTimeout(startThemeRebuild, delay);
    }, themeState.applied ? 6000 : 2500);
  }
  if (TH && TH.cached) TH.cached().then(r => { if (r && !themeState.fresh) { setSkin(r); applyTheme(); } }).catch(() => {});

  // ---------- settings (Mod Tools > Settings; persisted as habboHook.settings) ----------
  const HUD_PRESETS = {
    default: { label: 'Default', frame: null, accent: null, sel: null, ink: null },
    sunset:  { label: 'Sunset',  frame: '#c45c2c', accent: '#c45c2c', sel: '#f3d5c8', ink: '#000000' },
    pink:    { label: 'Pink',    frame: '#c44b8a', accent: '#c44b8a', sel: '#f3cde0', ink: '#000000' },
    green:   { label: 'Green',   frame: '#3d8f4a', accent: '#3d8f4a', sel: '#d5eed8', ink: '#000000' },
    gold:    { label: 'Gold',    frame: '#b8860b', accent: '#b8860b', sel: '#f3e6c0', ink: '#000000' },
    purple:  { label: 'Purple',  frame: '#6b4ea3', accent: '#6b4ea3', sel: '#ddd0f0', ink: '#000000' },
    mono:    { label: 'Mono',    frame: '#555555', accent: '#444444', sel: '#dddddd', ink: '#000000' },
  };
  const HABBO_BLUE = '#418db0';
  const defaultHud = () => ({ preset: 'default', frame: null, accent: null, sel: null, ink: null });
  function pickerHex(v, fallback) {
    const s = String(v || '').trim().toLowerCase().replace(/^#/, '').replace(/^0x/, '');
    if (/^[0-9a-f]{8}$/.test(s)) return '#' + s.slice(2);
    if (/^[0-9a-f]{6}$/.test(s)) return '#' + s;
    return fallback || HABBO_BLUE;
  }
  function loadSettings() {
    const raw = lsGet('habboHook.settings', {}) || {};
    const launch = (raw.launch === 'scripter' || raw.launch === 'ask') ? raw.launch : 'ask';
    const tools = { explorer: !(raw.tools && raw.tools.explorer === false), plugins: !(raw.tools && raw.tools.plugins === false), debug: !(raw.tools && raw.tools.debug === false) };
    const hud = Object.assign(defaultHud(), raw.hud || {});
    return { launch, tools, hud, h24: raw.h24 != null ? !!raw.h24 : h24, syncToolsToTheme: !!raw.syncToolsToTheme, gameTheme: raw.gameTheme || null, floorPanel: raw.floorPanel !== false, mtDock: raw.mtDock !== false };
  }
  let SETTINGS = loadSettings();
  mtDockPref = SETTINGS.mtDock !== false;
  if (SETTINGS.h24 !== h24) { h24 = SETTINGS.h24; $('h24').checked = h24; }
  function applyFloorPanel() { try { if (H) { H.floorPanelOn = SETTINGS.floorPanel !== false; } } catch {} }
  applyFloorPanel();
  function saveSettings() { lsSet('habboHook.settings', SETTINGS); applyFloorPanel(); mtDockPref = SETTINGS.mtDock !== false; }
  function tintHex(hex, light) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return light ? '#e8e8e8' : '#418db0';
    const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const mix = (c, t) => Math.round(c + (t - c) * 0.82);
    return light ? '#' + [mix(r, 255), mix(g, 255), mix(b, 255)].map(x => x.toString(16).padStart(2, '0')).join('') : hex;
  }
  function applyToolVis() {
    $('mtExp').style.display = SETTINGS.tools.explorer ? '' : 'none';
    $('mtPlug').style.display = SETTINGS.tools.plugins ? '' : 'none';
    $('mtDbgL').style.display = SETTINGS.tools.debug ? '' : 'none';
  }
  async function applyHud() {
    const hud = SETTINGS.hud || defaultHud();
    const base = themeState.base || themeState.info;
    if (base && !themeState.base) themeState.base = base;
    const synced = SETTINGS.syncToolsToTheme && SETTINGS.gameTheme;
    const frame = pickerHex(synced ? SETTINGS.gameTheme : hud.frame, HABBO_BLUE);
    const accent = pickerHex(hud.accent, frame);
    const sel = pickerHex(hud.sel, tintHex(frame, true));
    const ink = pickerHex(hud.ink, '#000000');
    if (base && TH && typeof TH.recolour === 'function' && ((synced && SETTINGS.gameTheme) || (hud.preset !== 'default' && hud.frame))) {
      try {
        const css = await TH.recolour(base.css, hud, base.colors);
        let st = root.getElementById('habTheme'); if (!st) { st = document.createElement('style'); st.id = 'habTheme'; root.appendChild(st); }
        st.textContent = css;
        themeState.info = Object.assign({}, base, { css, colors: Object.assign({}, base.colors, { frame, header: frame }) });
      } catch (e) { console.debug('[habbo-hook] recolour failed', e); }
    } else if (base) {
      let st = root.getElementById('habTheme'); if (st) st.textContent = base.css;
      themeState.info = base;
    }
    for (const el of themedWindows()) {
      el.style.setProperty('--frame', frame);
      el.style.setProperty('--acc', accent);
      el.style.setProperty('--sel', sel);
      el.style.setProperty('--ink', ink);
    }
    const ctx = root.querySelector('.ctx'); if (ctx) { ctx.style.setProperty('--frame', frame); ctx.style.setProperty('--acc', accent); }
  }
  function fillSettings() {
    for (const el of root.querySelectorAll('input[name=setLaunch]')) el.checked = el.value === SETTINGS.launch;
    $('setToolExp').checked = SETTINGS.tools.explorer;
    $('setToolDbg').checked = SETTINGS.tools.debug;
    $('setToolPlug').checked = SETTINGS.tools.plugins;
    if ($('setMtDock')) $('setMtDock').checked = SETTINGS.mtDock !== false;
    if ($('setFloorPanel')) $('setFloorPanel').checked = SETTINGS.floorPanel !== false;
    for (const el of root.querySelectorAll('input[name=setTime]')) el.checked = el.value === (h24 ? '24' : '12');
    const hud = SETTINGS.hud || defaultHud();
    const synced = SETTINGS.syncToolsToTheme && SETTINGS.gameTheme;
    const frame = pickerHex(synced ? SETTINGS.gameTheme : hud.frame, HABBO_BLUE);
    $('setColFrame').value = frame;
    $('setColAcc').value = pickerHex(hud.accent, frame);
    $('setColSel').value = pickerHex(hud.sel, tintHex(frame, true));
    $('setColInk').value = pickerHex(hud.ink, '#000000');
    if ($('setSyncTheme')) $('setSyncTheme').checked = !!SETTINGS.syncToolsToTheme;
    const box = $('setPresets'); box.innerHTML = '';
    for (const [id, pr] of Object.entries(HUD_PRESETS)) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.pr = id; b.textContent = pr.label;
      b.className = id === (hud.preset || 'default') ? 'on' : '';
      b.onclick = () => pickPreset(id);
      box.appendChild(b);
    }
  }
  function pickPreset(id) {
    const pr = HUD_PRESETS[id] || HUD_PRESETS.default;
    SETTINGS.hud = { preset: id, frame: pr.frame, accent: pr.accent, sel: pr.sel, ink: pr.ink };
    saveSettings(); fillSettings(); applyHud();
  }
  const SETUI_DEF = { open: { hook: false, launch: true, keys: true, appearance: false, tools: false, advanced: false }, scroll: 0 };
  function loadSetUi() {
    const raw = lsGet('habboHook.settingsUI', {}) || {};
    return { open: Object.assign({}, SETUI_DEF.open, raw.open || {}), scroll: Math.max(0, +raw.scroll || 0) };
  }
  let SETUI = loadSetUi();
  function saveSetUi() { lsSet('habboHook.settingsUI', SETUI); }
  function applySetUi() {
    for (const el of root.querySelectorAll('#setwin details.setsec[data-sec]')) {
      const id = el.dataset.sec;
      el.open = !!(SETUI.open[id] ?? SETUI_DEF.open[id]);
    }
    const body = $('setbody');
    if (body) body.scrollTop = SETUI.scroll || 0;
  }
  function rememberSetUi() {
    for (const el of root.querySelectorAll('#setwin details.setsec[data-sec]')) SETUI.open[el.dataset.sec] = !!el.open;
    const body = $('setbody'); if (body) SETUI.scroll = body.scrollTop;
    saveSetUi();
  }
  function setSettingsOpen(v) {
    const el = $('setwin'); el.classList.toggle('show', v);
    if (v) { fillSettings(); renderHookStatus(); applyTheme(); applySetUi(); clampBox(el); el.style.zIndex = 8; }
    else rememberSetUi();
  }
  { // Settings compact (same chrome as every other window)
    const setEl = $('setwin');
    const setCp = v => { v = !!v; setEl.classList.toggle('min', v); $('setcpt').title = v ? 'Expand' : 'Compact: shrink to a short pill (click the pill or this button to restore)'; CPT.by.settings = v; cptSave(); };
    wireCompact($('sethd'), () => setEl.classList.contains('min'), setCp);
    if (CPT.by.settings) setCp(true);
  }
  const setBody = $('setbody');
  if (setBody) {
    setBody.addEventListener('scroll', () => { SETUI.scroll = setBody.scrollTop; saveSetUi(); }, { passive: true });
    setBody.addEventListener('toggle', e => { if (e.target && e.target.matches && e.target.matches('details.setsec')) rememberSetUi(); }, true);
  }
  // ---------- hook status (compact bar + Details expander) ----------
  let carryFrom = null;
  function hookChip(st) {
    const mode = st.mode || H.mode;
    if (mode === 'original' || mode === 'skip') return { label: 'Original', cls: 'hk-orig' };
    if (mode === 'fallback') return { label: 'Fallback', cls: 'hk-fb' };
    if (mode === 'patched') {
      const adapted = (st.namesInfo && st.namesInfo.source === 'auto') || (st.anchors && st.anchors.some(a => !a.ok));
      return adapted ? { label: 'Adapted', cls: 'hk-ad' } : { label: 'Patched', cls: 'hk-ok' };
    }
    return { label: '…', cls: 'hk-orig' };
  }
  function hookFeatCount(st, fb) {
    const anchors = st.anchors || [];
    if (!anchors.length) return null;
    const on = a => {
      if (a.ok) return true;
      if (!a.viaFallback || a.name === 'inject' || a.name === 'field-types') return false;
      if (!fb) return true;
      if (/packet-/.test(a.name)) return !!fb.codec;
      if (a.name === 'manual-send') return !!fb.sendReady;
      if (a.name === 'connection') return !!(fb.connection || fb.sendReady);
      return true;
    };
    return { ok: anchors.filter(on).length, total: anchors.length };
  }
  function hookBuildLabel(st) {
    const b = H.build || st.build || '';
    if (H.buildNum) return String(H.buildNum);
    const m = /^(\d+)_classic-js-/.exec(b); return m ? m[1] : (b || '…');
  }
  async function renderHookStatus() {
    const el = $('hkStatus'); if (!el) return;
    const st = H.status || {};
    const mode = st.mode || H.mode;
    const modeTxt = mode === 'patched' ? 'Patched' : mode === 'fallback' ? 'Fallback (runtime hook)' : mode === 'original' ? 'Original (no tools)' : 'starting…';
    const fb = typeof st.fallback === 'function' ? st.fallback() : null;
    const ni = st.namesInfo;
    const namesTxt = !ni ? '–' : ni.source === 'built-in' ? `built-in table (${ni.mapped})` : ni.source === 'auto' ? `auto-mapped from ${esc(ni.from)}: ${ni.mapped} of ${ni.total}` : 'none (unknown build: numeric headers)';
    const when = st.adaptedAt ? new Date(st.adaptedAt).toLocaleString() : '';
    const chip = hookChip(st);
    const feat = hookFeatCount(st, fb);
    const hotel = H.hotel || (location.hostname === 'localhost' ? 'localhost' : location.hostname.replace(/^www\./, ''));
    const buildFull = H.build || st.build || '';
    const buildShort = hookBuildLabel(st);
    const bar = $('hkBar'), bEl = $('hkBuild'), hEl = $('hkHotel'), cEl = $('hkChip'), fEl = $('hkFeat');
    if (bEl) { bEl.textContent = buildShort; bEl.title = buildFull || 'Build not detected yet'; }
    if (hEl) { hEl.textContent = hotel; hEl.title = hotel; }
    if (cEl) { cEl.textContent = chip.label; cEl.className = 'hkchip ' + chip.cls; }
    if (fEl) fEl.textContent = feat ? (feat.ok + '/' + feat.total + ' features') : '';
    if (bar) bar.title = [buildFull || 'detecting…', hotel, chip.label, feat ? feat.ok + '/' + feat.total + ' features' : ''].filter(Boolean).join(' · ');

    let html = `<div class="kv"><span>Build</span><b>${esc(buildFull || '?')}</b><span>Hotel</span><b>${esc(hotel)}</b>` +
      `<span>Mode</span><b class="${chip.cls === 'hk-ok' ? 'ok' : chip.cls === 'hk-ad' ? 'ok' : chip.cls === 'hk-fb' ? 'fb' : 'hkm'}">${esc(chip.label === '…' ? modeTxt : chip.label)}</b>` +
      (mode && mode !== 'original' && mode !== 'skip' ? `<span>Adaptation</span><span>${st.fromCache ? 'saved for this build' : 'discovered this load'}${st.ms != null ? ' (' + st.ms + ' ms)' : ''}${when ? ', ' + esc(when) : ''}</span>` : '') +
      `<span>Names</span><span>${namesTxt}</span></div>`;
    if (st.reason && mode !== 'patched') html += `<div class="note">${esc(st.reason)}</div>`;
    if (fb && fb.armed) html += `<div class="note">Fallback: ${esc(fb.summary)}</div>`;
    if (st.anchors && st.anchors.length) {
      html += '<ul>' + st.anchors.map(a => {
        const fbOff = a.viaFallback && (a.name === 'inject' || a.name === 'field-types');
        const cls = a.ok ? 'ok' : a.viaFallback && !fbOff ? 'fb' : 'bad';
        const mark = a.ok ? '✓' : a.viaFallback && !fbOff ? '~' : '✗';
        let how = a.ok ? (a.strategy ? 'patched (' + a.strategy + ')' : 'patched') : a.viaFallback ? 'runtime hook' : 'off on this build';
        if (a.viaFallback && fb) { if (fbOff) how = a.name === 'inject' ? 'off in fallback' : 'plain values only in fallback'; else if (/packet-/.test(a.name) && !fb.codec) how = 'waiting / encrypted only'; else if (a.name === 'manual-send' && !fb.sendReady) how = 'waiting for the connection'; }
        return `<li><span class="${cls}">${mark}</span><span>${esc(a.feature || a.name)} <span class="hkm">- ${esc(how)}</span></span></li>`;
      }).join('') + '</ul>';
    }
    el.innerHTML = html;
    carryFrom = null;
    try {
      const HE = globalThis.__habboHabEdit, b = H.build;
      if (HE && b) {
        const all = await HE.listEdited(); const mine = all.filter(x => x.build === b).length;
        const others = [...new Set(all.filter(x => x.build !== b).map(x => x.build))];
        if (others.length && !mine) carryFrom = others[others.length - 1];
      }
    } catch {}
    const cb = $('hkCarry'); if (cb) { cb.hidden = !carryFrom; if (carryFrom) cb.textContent = 'Carry over .hab edits from ' + carryFrom.replace(/_classic-js-.*/, ''); }
    const rb = $('hkReadapt'); if (rb) rb.disabled = !(H.build && mode && mode !== 'original' && mode !== 'skip');
  }
  (H._statusSubs = H._statusSubs || []).push(() => { if ($('setwin').classList.contains('show')) renderHookStatus(); });
  $('hkReadapt').onclick = async () => {
    if (!(await ask('Re-adapt this build', 'Forget the saved patch adaptation for this client build and run discovery again? The page reloads.', 'Re-adapt'))) return;
    try { await globalThis.__habboAdapt.del(H.build); } catch {}
    location.reload();
  };
  $('hkCarry').onclick = async () => {
    const HE = globalThis.__habboHabEdit; if (!HE || !carryFrom || !H.build) return;
    if (!(await ask('Carry over .hab edits', `Copy your .hab edits from build ${carryFrom} to this build (${H.build})? Bundles or files this build no longer has are skipped when the client loads. Apply & reload to see them.`, 'Copy'))) return;
    try { const r = await HE.carryOver(carryFrom, H.build); toast(`Copied ${r.files} file edit(s) from ${carryFrom}`); } catch (e) { toast(e.message); }
    renderHookStatus();
  };
  $('mtSet').onclick = () => setSettingsOpen(!$('setwin').classList.contains('show'));
  $('setx').onclick = () => setSettingsOpen(false);
  makeDraggable($('sethd'), $('setwin'), () => clampBox($('setwin')), '.x,.mn');
  for (const el of root.querySelectorAll('input[name=setLaunch]')) el.onchange = () => { if (el.checked) { SETTINGS.launch = el.value; saveSettings(); if (H.setLaunchPref) H.setLaunchPref(el.value); toast(el.value === 'ask' ? 'Will ask each time the game loads' : 'Next load: always Scripter'); } };
  $('setToolExp').onchange = e => { SETTINGS.tools.explorer = e.target.checked; saveSettings(); applyToolVis(); };
  $('setToolDbg').onchange = e => { SETTINGS.tools.debug = e.target.checked; saveSettings(); applyToolVis(); };
  $('setToolPlug').onchange = e => { SETTINGS.tools.plugins = e.target.checked; saveSettings(); applyToolVis(); };
  if ($('setMtDock')) $('setMtDock').onchange = e => {
    SETTINGS.mtDock = e.target.checked; mtDockPref = !!e.target.checked; saveSettings(); syncMtDock();
    toast(e.target.checked ? 'Reopen dock on' : 'Reopen dock off');
  };
  if ($('setFloorPanel')) $('setFloorPanel').onchange = e => { SETTINGS.floorPanel = e.target.checked; saveSettings(); toast(e.target.checked ? 'Floor Tools panel on' : 'Floor Tools panel off'); };
  $('mtPlug').onclick = () => { const P = globalThis.__habboPlugins; if (P && P.openWindow) P.openWindow(); else toast('Plugins are not available on this page'); };
  for (const el of root.querySelectorAll('input[name=setTime]')) el.onchange = () => { if (!el.checked) return; h24 = el.value === '24'; SETTINGS.h24 = h24; $('h24').checked = h24; saveSettings(); persist(); renderList(); };
  const hudFromPickers = () => ({ preset: 'custom', frame: $('setColFrame').value, accent: $('setColAcc').value, sel: $('setColSel').value, ink: $('setColInk').value });
  for (const id of ['setColFrame', 'setColAcc', 'setColSel', 'setColInk']) $(id).oninput = () => { SETTINGS.hud = hudFromPickers(); saveSettings(); applyHud(); fillSettings(); };
  $('setColReset').onclick = () => pickPreset('default');
  if ($('setSyncTheme')) $('setSyncTheme').onchange = () => {
    SETTINGS.syncToolsToTheme = $('setSyncTheme').checked;
    saveSettings(); fillSettings(); applyHud();
  };
  function resetLaunch() { SETTINGS.launch = 'ask'; saveSettings(); if (H.setLaunchPref) H.setLaunchPref('ask'); fillSettings(); toast('Launch reset to Ask each time'); }
  function resetKeys() { keys.mt = KEYDEF.mt; keys.ex = KEYDEF.ex; lsSet('habboHook.keys', keys); showKeys(); toast('Keys reset to ' + keyLabel(keys.mt) + ' / ' + keyLabel(keys.ex)); }
  function resetAppearance() { SETTINGS.syncToolsToTheme = false; pickPreset('default'); toast('Appearance reset to default'); }
  function resetTools() { SETTINGS.tools = { explorer: true, plugins: true, debug: true }; SETTINGS.floorPanel = true; SETTINGS.mtDock = true; saveSettings(); fillSettings(); applyToolVis(); syncMtDock(); toast('Mod Tools items reset'); }
  function resetAdvanced() { h24 = false; SETTINGS.h24 = false; $('h24').checked = false; saveSettings(); persist(); fillSettings(); renderList(); toast('Time format reset to 12-hour'); }
  function resetAllSettings() {
    resetLaunch(); resetKeys();
    SETTINGS.syncToolsToTheme = false; SETTINGS.tools = { explorer: true, plugins: true, debug: true }; SETTINGS.floorPanel = true; SETTINGS.mtDock = true;
    h24 = false; SETTINGS.h24 = false; $('h24').checked = false; saveSettings(); persist();
    pickPreset('default'); applyToolVis(); syncMtDock(); fillSettings(); renderList();
    toast('All settings reset');
  }
  for (const b of root.querySelectorAll('#setwin [data-reset]')) b.onclick = () => {
    const id = b.dataset.reset;
    if (id === 'launch') resetLaunch();
    else if (id === 'keys') resetKeys();
    else if (id === 'appearance') resetAppearance();
    else if (id === 'tools') resetTools();
    else if (id === 'advanced') resetAdvanced();
    else if (id === 'all') resetAllSettings();
  };
  function syncHudFromGame(css) {
    const hex = pickerHex(css, HABBO_BLUE);
    SETTINGS.gameTheme = hex;
    saveSettings();
    if (!SETTINGS.syncToolsToTheme) return;
    fillSettings(); applyHud();
  }
  applyToolVis();

  // ---------- composer (manual send / inject; one packet per click) ----------
  const C = globalThis.__habboComposer;
  const NO_SEND = /^(ClientHello|InitDiffieHandshake|CompleteDiffieHandshake|SSOTicket|UniqueID|VersionCheck|Login.*|Disconnect)$/;
  let lastParsed = null;
  function refreshHeads() {
    const dl = $('cHeads'); if (dl.childElementCount) return;
    const opts = []; for (const [h, t] of Object.entries((bundledOn() && NAMES.out) || {})) if (t.n) opts.push(`<option value="${h} ${esc(t.n)}">`);
    for (const [k, u] of Object.entries(names)) if (k.startsWith('out:') && u.n) opts.push(`<option value="${k.slice(4)} ${esc(u.n)}">`);
    dl.innerHTML = opts.join('');
  }
  function headOf(v) {
    v = v.trim(); const m = /^(\d+)/.exec(v); if (m) return +m[1];
    const hit = Object.entries(NAMES.out || {}).filter(([, t]) => t.n && t.n.toLowerCase() === v.toLowerCase());
    return hit.length === 1 ? +hit[0][0] : null;
  }
  function fillForm() {
    const h = headOf($('cHead').value); const box = $('cFields'); box.innerHTML = '';
    if (h == null) { $('cHeadInfo').textContent = 'unknown header'; return; }
    const ex = C.expected(h, bundledOn() ? NAMES : { out: {} }, S.entries), t = ex.t;
    $('cHeadInfo').textContent = `${t && t.n ? t.n : 'unnamed'} · structure ${ex.sig == null ? 'unknown' : ex.sig || '(no fields)'} (${({ observed: 'seen in your traffic', static: 'from the composer code', 'static-partial': 'from code, some types unknown', 'unknown-structure': 'built in code; unknown', 'unknown-header': 'not in table' })[ex.src]})`;
    const sig = ex.sig || '', L = (t && t.L) || [];
    if (!sig) { $('cExpr').value = `{h:${h}}`; $('cDir').value = 'out'; validateNow(); return; }
    [...sig].forEach((ty, i) => {
      if (ty === '*') return;
      const opts = ['i', 's', 'B', 'b', 'u', 'l', 'd'].map(x => `<option value="${x}"${x === (ty === '?' ? 'i' : ty) ? ' selected' : ''}>${C.TN[x]}</option>`).join('');
      box.insertAdjacentHTML('beforeend', `<span>${esc(L[i] || 'field ' + (i + 1))}</span><select data-i="${i}" class="fty"${ty !== '?' ? ' disabled' : ''}>${opts}</select><input type="text" class="fv" data-i="${i}" value="${ty === 's' ? '' : ty === 'B' ? 'false' : '0'}">`);
    });
    const sync = () => {
      const fields = [...box.querySelectorAll('.fv')].map(inp => { const ty = box.querySelector(`.fty[data-i="${inp.dataset.i}"]`).value; const v = inp.value; return { t: ty, v: ty === 's' ? v : ty === 'B' ? /^(1|true|yes)$/i.test(v.trim()) : ty === 'l' ? v.trim() || '0' : Number(v) }; });
      $('cExpr').value = C.expr(h, fields); $('cDir').value = 'out'; validateNow();
    };
    box.oninput = ev => { if (ev.target.classList.contains('fv')) sync(); }; box.onchange = ev => { if (ev.target.tagName === 'SELECT') sync(); }; sync();
  }
  $('cForm').onclick = fillForm;
  $('cHead').addEventListener('keydown', x => { if (x.key === 'Enter') fillForm(); });
  function validateNow() {
    const out = $('cVal'), dir = $('cDir').value; lastParsed = null;
    let p; try { p = C.parse($('cExpr').value, NAMES, dir); } catch (err) { out.innerHTML = `<span class="e">${esc(err.message)}</span>`; $('cBytes').textContent = ''; setBtns(); return; }
    if (/^\{(in|out):/.test($('cExpr').value.trim())) $('cDir').value = p.dir;
    lastParsed = p;
    const tblN = bundledOn() ? NAMES : { in: {}, out: {} };
    let v;
    if (p.dir === 'out') {
      v = C.validate(p, C.expected(p.h, tblN, S.entries));
      const t = buildMatches() ? NAMES.out[p.h] : tblN.out[p.h]; if (t && t.n && NO_SEND.test(t.n)) v = { ok: false, hard: true, errors: [`${t.n} is a login/handshake packet; sending it by hand is blocked`], warnings: [] };
    } else {
      const t = tblN.in[p.h]; v = { ok: true, errors: [], warnings: ['inject is experimental: a packet the client cannot parse makes the client show its crash screen'] };
      if (!t) { v.ok = false; v.errors.push(`${p.h} is not an incoming header in the table`); }
      else if (t.p != null) { const r = D.decode({ dir: 'in', h: p.h, data: p.payload }, t); if (r.source !== 'parser' && r.source !== 'parser-partial') { v.ok = false; v.errors.push(`payload does not match the client's parser structure ${t.p}`); } else if (t.x === 2) v.warnings.push('the parser branches or calls helpers, so this check is approximate'); }
      else v.warnings.push('no parser structure known for this header; not checked');
    }
    p.v = v;
    const nm = (tblN[p.dir][p.h] || {}).n;
    out.innerHTML = (v.ok ? `<span class="ok">OK</span> ${p.dir} ${p.h}${nm ? ' ' + esc(nm) : ''} · fields ${esc(p.sig || '∅')}` : v.errors.map(e => `<div class="e">✗ ${esc(e)}</div>`).join('')) + v.warnings.map(w => `<div class="w">! ${esc(w)}</div>`).join('');
    $('cBytes').textContent = `${p.payload.length} payload bytes: ${D.hexLine(p.payload).slice(0, 300)}`;
    setBtns();
  }
  function connState() { try { return MANUAL ? MANUAL.live() : false; } catch { return false; } }
  function setBtns() {
    const p = lastParsed, ov = $('cOv').checked;
    const can = p && (p.v.ok || (ov && !p.v.hard));
    $('cSend').disabled = !(can && p.dir === 'out');
    $('cInj').disabled = !(can && p.dir === 'in');
    $('cSend').title = connState() ? 'Send to the server through the client\'s own connection and cipher' : 'Not connected yet: the send will fail until the client has finished its handshake';
  }
  $('cExpr').addEventListener('input', validateNow); $('cDir').onchange = validateNow; $('cOv').onchange = setBtns;
  function doSend(ev) {
    if (!ev || !ev.isTrusted) { toast(NOT_TRUSTED); return false; }
    if (!MANUAL) { toast('Not sent: manual send is unavailable on this page'); return false; }
    validateNow(); const p = lastParsed;
    if (!p || p.dir !== 'out' || $('cSend').disabled) { toast(p ? 'Not sent: fix the errors or tick override' : 'Not sent'); return false; }
    try { MANUAL.send(p.h, p.payload, p.sig.replace(/r/g, 'b')); toast(`Sent out ${p.h} (${p.payload.length} bytes)`); return true; }
    catch (err) { toast('Send failed: ' + err.message); return false; }
  }
  $('cSend').onclick = doSend;
  $('cInj').onclick = ev => {
    if (!ev || !ev.isTrusted) { toast(NOT_TRUSTED.replace('sent', 'injected').replace('Send', 'Inject')); return; }
    validateNow(); const p = lastParsed; if (!p || p.dir !== 'in' || $('cInj').disabled || !MANUAL) return;
    try { MANUAL.inject(p.h, p.payload); toast(`Injected in ${p.h} to the client`); } catch (err) { toast('Inject failed: ' + err.message); }
  };
  function openInComposer(dir, expr) { setTab('comp'); $('cDir').value = dir; $('cExpr').value = expr; $('cOv').checked = false; validateNow(); }

  // ---------- dialogs (Habbo-styled; never window.confirm / alert / prompt) ----------
  const dlgApi = globalThis.__habboDialog && globalThis.__habboDialog.mount(root, { themed: () => themeState.applied, frame: () => themeState.info && themeState.info.colors.frame });
  function dialog(opts) { return dlgApi ? dlgApi.show(opts) : Promise.resolve('cancel'); }
  const UNSAVED = [{ id: 'save', label: 'Save', kind: 'go' }, { id: 'discard', label: 'Discard' }, { id: 'cancel', label: 'Cancel' }];
  async function askUnsaved(text) {
    const r = await dialog({ title: 'Unsaved changes', text, buttons: UNSAVED, enter: 'save', esc: 'cancel' });
    if (r === 'save') {
      const ed = habS.ed || habS.ce;
      if (!ed || !ed.save) return false;
      try { return !!(await ed.save()); } catch (e) { toast(e.message); return false; }
    }
    return r === 'discard';
  }
  async function ask(title, text, okLabel = 'OK', kind = 'go') {
    const r = await dialog({ title, text, buttons: [{ id: 'ok', label: okLabel, kind }, { id: 'cancel', label: 'Cancel' }], enter: 'ok', esc: 'cancel' });
    return r === 'ok';
  }

  // ---------- .hab editor ----------
  const HE = globalThis.__habboHabEdit, HB = globalThis.__habboHab, HA = globalThis.__habboHabAssets;
  const habS = { bundle: null, hab: null, edits: { files: {} }, file: null, inited: false, ed: null, items: [], idxMsg: '', mode: 'files' };
  const packKindLabel = k => k === 'gordon' ? 'figure' : k === 'furni' ? 'furni' : k === 'ui' ? 'UI' : k === 'pet' ? 'pet' : k || 'pack';
  const packLabel = id => {
    if (!HE) return id;
    const k = HE.kindOfId ? HE.kindOfId(id) : 'ui';
    const n = HE.displayName ? HE.displayName(id) : id;
    return k === 'ui' ? n : `${packKindLabel(k)} · ${n}`;
  };
  function habMeta(title, sub) {
    const el = $('hPackMeta'); if (!el) return;
    el.innerHTML = `<div class="pkname">${esc(title || 'No pack open')}</div><div class="pkmeta">${esc(sub || '')}</div>`;
  }
  function habFillBundles(sel) {
    if (!HE) return;
    const cur = sel || (habS.bundle || 'habbo-window-manager-com');
    // Only packs the user opened - keep this small (not every CDN fetch)
    const recent = (HE.listRecent ? HE.listRecent({ limit: 12 }) : []).filter(p => p.kind !== 'ui');
    let h = `<optgroup label="UI bundles">` + HE.BUNDLES.map(b => `<option value="${esc(b)}"${b === cur ? ' selected' : ''}>${esc(b)}</option>`).join('') + `</optgroup>`;
    if (recent.length) {
      h += `<optgroup label="Opened">` + recent.map(p => `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc((p.kind === 'gordon' ? 'figure' : p.kind) + ' · ' + p.name)}</option>`).join('') + `</optgroup>`;
    }
    if (cur && !HE.BUNDLES.includes(cur) && !recent.some(p => p.id === cur)) {
      h = `<option value="${esc(cur)}" selected>${esc(packLabel(cur))}</option>` + h;
    }
    $('hBundle').innerHTML = h;
    try { $('hBundle').value = cur; } catch {}
  }
  function habInit() {
    if (!HE) { $('hFiles').innerHTML = '<div class="empty">hab editor module missing</div>'; return; }
    if (!habS.inited) {
      habS.inited = true;
      const hs = lsGet('habboHook.habSearch', {}); $('hAll').checked = hs.all !== false; $('hCont').checked = !!hs.content;
      if (HE.onRecent) HE.onRecent(() => { if (habS.mode === 'recent') habRecentList(); else if (habS.inited) habFillBundles($('hBundle').value); });
    }
    habFillBundles($('hBundle').value || habS.bundle || 'habbo-window-manager-com');
    if (!habS.hab && habS.mode !== 'recent') habList();
  }
  const habPrefs = () => lsSet('habboHook.habSearch', { all: $('hAll').checked, content: $('hCont').checked });
  const kindOf = f => {
    if (/^habbo_window_layout|_layout_xml$|_xml$/.test(f.name) && /layout/.test(f.name)) return 'layout';
    if (/png|jpe?g|gif/.test(f.mimeType || '')) return 'img';
    if (/xml/.test(f.mimeType || '') || /_xml$/.test(f.name)) return 'xml';
    if (HB.isText(f)) return 'text';
    if (looksLikePalette(f.name, HB.fileLen ? HB.fileLen(f) : f.length)) return 'bin'; // palette - still binary, but viewer knows
    return 'bin';
  };
  async function habOpen() {
    if (!await habLeave()) return; habEdClose();
    const b = $('hBundle').value; habS.mode = 'files'; $('hFiles').innerHTML = '<div class="empty">Loading ' + esc(packLabel(b)) + '…</div>';
    try { await habLoad(b); habList(); }
    catch (err) { $('hFiles').innerHTML = `<div class="empty">Could not open ${esc(packLabel(b))}: ${esc(err.message)}</div>`; }
  }
  async function habLoad(b, urlHint) {
    if (habS.bundle === b && habS.hab && !urlHint) return;
    habS.hab = await HE.original(b, urlHint); habS.bundle = b; habS.edits = await HE.getEdits(buildKey(), b); habS.mode = 'files';
    if (HE.markOpened) HE.markOpened(b);
    habFillBundles(b);
    const k = HE.kindOfId ? HE.kindOfId(b) : 'ui';
    const edited = Object.keys(habS.edits.files || {}).length;
    habMeta(HE.displayName ? HE.displayName(b) : b, `${packKindLabel(k)} · ${habS.hab.files.size} files${edited ? ` · ${edited} edited` : ''}`);
  }
  async function habOpenPack(id, urlHint) {
    if (!HE) return false;
    // Normalize furni color-variant ids (f:jukebox*1 → f:jukebox) and refresh URL from assets when needed.
    let openId = id, openUrl = urlHint;
    if (typeof openId === 'string' && openId.startsWith('f:')) {
      const base = openId.slice(2).split('*')[0];
      openId = 'f:' + base;
      if (openUrl && /\*/.test(openUrl)) openUrl = openUrl.replace(/\/[^/]*\*.*?\.hab$/i, '/' + base + '.hab');
      if ((!openUrl || /\*/.test(String(openUrl))) && HA && HA.furniPack) {
        try {
          const pack = await HA.furniPack(base);
          if (pack && pack.url) openUrl = pack.url;
          if (pack && pack.id) openId = pack.id;
        } catch {}
      }
    }
    const popped = !!(root.getElementById('pop-hab') && root.getElementById('pop-hab').classList.contains('show'));
    if (!popped) { if (!S.visible) setVisible(true); if (S.min) setMin(false); setTab('hab'); }
    else if (popWin.hab) bringFront(popWin.hab);
    habInit();
    if (!await habLeave()) return false;
    habEdClose(); habS.file = null;
    habBox().classList.remove('searching');
    habS.mode = 'files';
    $('hFiles').innerHTML = '<div class="empty">Loading ' + esc(packLabel(openId)) + '…</div>';
    habMeta(packLabel(openId), 'Reading pack index…');
    try {
      await habLoad(openId, openUrl);
      habList();
      toast('Opened ' + packLabel(openId));
      return true;
    } catch (err) {
      $('hFiles').innerHTML = `<div class="empty">Could not open ${esc(packLabel(openId))}: ${esc(err.message)}</div>`;
      toast(err.message);
      return false;
    }
  }
  async function habOpenUrl(url) {
    if (!HE) return false;
    const p = HE.parseHabUrl(url);
    if (!p) { toast('Not a .hab URL'); return false; }
    HE.remember(p);
    return habOpenPack(p.id, p.url);
  }
  function habRecentList() {
    habS.mode = 'recent'; habS.items = [];
    const q = $('hQ').value.trim().toLowerCase();
    const list = HE.listRecent({ q, limit: 40 });
    const box = $('hFiles');
    habMeta('Opened packs', list.length ? `${list.length} opened this session` : 'None opened yet');
    if (!list.length) { box.innerHTML = '<div class="empty">Only packs you open appear here. Use Search packs, Inspector, or URL…</div>'; return; }
    habS.items = list.map(p => ({ b: p.id, n: '', pack: true, url: p.url }));
    let h = '';
    for (const p of list) {
      const kind = packKindLabel(p.kind);
      const when = p.openedAt || p.t ? fmtTime(p.openedAt || p.t) : '';
      h += `<div class="fi${habS.bundle === p.id ? ' sel' : ''}" data-pack="${esc(p.id)}" data-url="${esc(p.url || '')}" title="${esc(p.url || p.id)}"><span class="pk">${esc(kind)}</span>${esc(p.name)}${p.revision ? ` <span class="legend">r${esc(p.revision)}</span>` : ''}${when ? ` <span class="legend">${esc(when)}</span>` : ''}</div>`;
    }
    box.innerHTML = h;
  }
  async function habRecent() {
    if (!await habLeave()) return; habEdClose(); habS.file = null; habRecentList();
  }
  async function habAskUrl() {
    const url = prompt('Paste a .hab URL (gordon / hof_furni / generated)');
    if (url == null || !String(url).trim()) return;
    await habOpenUrl(String(url).trim());
  }
  function habSearchShell(q) {
    habBox().classList.add('searching');
    habMeta('Search packs', 'Furni, clothing, pets, UI - type to filter');
    $('hFiles').innerHTML = `<div class="pks"><div class="pks-bar"><input type="search" id="hPackQ" placeholder="e.g. Throne, rare_dragonlamp, hd…" value="${esc(q || '')}" autocomplete="off" spellcheck="false"><button type="button" id="hPackClose" title="Close search">Close</button></div><div class="pks-grid" id="hPackResults"><div class="pks-empty">Type at least 2 characters.</div></div></div>`;
    const inp = $('hPackQ');
    if (inp) { inp.focus(); inp.select(); }
    const close = $('hPackClose');
    if (close) close.onclick = () => { habBox().classList.remove('searching'); habS.mode = 'files'; habS.items = []; habMeta(habS.bundle ? (HE.displayName ? HE.displayName(habS.bundle) : habS.bundle) : 'No pack open', habS.hab ? 'Select a file' : 'Open a pack or search again'); $('hFiles').innerHTML = habS.hab ? '' : '<div class="empty">Pick a pack.</div>'; if (habS.hab) habList(); };
  }
  function habRenderPackResults(list, q) {
    const grid = $('hPackResults'); if (!grid) return;
    habS.items = list.map(p => ({ b: p.id, n: '', pack: true, url: p.url }));
    habMeta('Search packs', list.length ? `${list.length} result${list.length === 1 ? '' : 's'} for “${q}”` : `No matches for “${q}”`);
    if (!list.length) {
      grid.innerHTML = `<div class="pks-empty">No packs matched. Try a furni name, classname, or typeId.</div>`;
      return;
    }
    let h = '';
    for (const p of list) {
      const kind = packKindLabel(p.kind === 'gordon' && p.race ? 'pet' : p.kind);
      const title = p.furniName || p.name;
      const sub = p.kind === 'furni'
        ? `${p.name}${p.typeId != null ? ' · #' + p.typeId : ''}`
        : `${kind}${p.revision ? ' · r' + p.revision : ''}`;
      const ico = p.icon
        ? `<img class="pks-ico" loading="lazy" decoding="async" alt="" src="${esc(p.icon)}" onerror="this.style.display='none';this.nextElementSibling&&(this.nextElementSibling.style.display='flex')">`
          + `<div class="pks-ph" style="display:none">${esc((p.name || '?').slice(0, 2))}</div>`
        : `<div class="pks-ph">${esc((kind || '?').slice(0, 2))}</div>`;
      h += `<button type="button" class="pks-card" data-pack="${esc(p.id)}" data-url="${esc(p.url || '')}" title="${esc(p.url || p.id)}">${ico}<div class="pks-nm">${esc(title)}</div><div class="pks-sub">${esc(sub)}</div></button>`;
    }
    grid.innerHTML = h;
  }
  let habPackSearchT = 0, habPackSearchTok = 0;
  async function habRunPackSearch(q) {
    q = String(q || '').trim();
    const grid = $('hPackResults'); if (!grid) return;
    if (q.length < 2 && !/^\d+$/.test(q)) {
      habS.items = [];
      grid.innerHTML = `<div class="pks-empty">Type at least 2 characters.</div>`;
      habMeta('Search packs', 'Furni, clothing, pets, UI - type to filter');
      return;
    }
    const tok = ++habPackSearchTok;
    grid.innerHTML = `<div class="pks-empty">Searching…</div>`;
    try {
      const list = await HA.searchPacks(q, { limit: 80 });
      if (tok !== habPackSearchTok) return;
      habRenderPackResults(list, q);
    } catch (e) {
      if (tok !== habPackSearchTok) return;
      grid.innerHTML = `<div class="pks-empty">${esc(e.message || e)}</div>`;
      toast(e.message || String(e));
    }
  }
  async function habSearchPacks(seed) {
    if (!HA || !HA.searchPacks) return toast('Asset search unavailable');
    if (!await habLeave()) return;
    habEdClose(); habS.file = null; habS.mode = 'search';
    const q0 = seed != null ? String(seed) : '';
    habSearchShell(q0);
    const inp = $('hPackQ');
    if (inp) {
      inp.oninput = () => {
        clearTimeout(habPackSearchT);
        const v = inp.value;
        habPackSearchT = setTimeout(() => habRunPackSearch(v), 180);
      };
      inp.onkeydown = e => {
        if (e.key === 'Escape') { e.preventDefault(); const c = $('hPackClose'); if (c) c.click(); }
        else if (e.key === 'Enter') { e.preventDefault(); clearTimeout(habPackSearchT); habRunPackSearch(inp.value); }
      };
    }
    if (q0.trim()) await habRunPackSearch(q0);
  }
  let habIdxRun = 0;
  function habList() {
    if (habS.mode === 'recent') return habRecentList();
    if (habS.mode === 'search') return; // pack search UI owns the left pane
    const q = $('hQ').value.trim().toLowerCase(), k = $('hKind').value, all = $('hAll').checked, cont = $('hCont').checked, box = $('hFiles');
    const row = (b, f, extra = '') => `<div class="fi${habS.bundle === b && habS.edits.files[f.n] ? ' ed' : ''}${habS.bundle === b && habS.file === f.n ? ' sel' : ''}" data-b="${esc(b)}" data-n="${esc(f.n)}"${f.line ? ` data-l="${f.line}"` : ''} title="${esc(b + ' · ' + (f.m || ''))}">${esc(f.n)}${extra}</div>`;
    if (all && q && HX) {
      if (!HX.ready(buildKey())) {
        const run = ++habIdxRun;
        box.innerHTML = `<div class="empty">Indexing bundles for search… ${esc(habS.idxMsg)}</div>`;
        HX.ensure(buildKey(), (d, t) => { habS.idxMsg = `${d}/${t}`; if (run === habIdxRun) { const e = box.querySelector('.empty'); if (e) e.textContent = `Indexing bundles for search… ${d}/${t}`; } })
          .then(r => { const bad = Object.keys(r.errors); if (bad.length) toast(`Could not index ${bad.length} bundle(s): ${bad.slice(0, 3).join(', ')}`); if (run === habIdxRun) habList(); })
          .catch(err => { box.innerHTML = `<div class="empty">Indexing failed: ${esc(err.message)}</div>`; });
        habS.items = []; return;
      }
      const r = HX.search(buildKey(), q, { content: cont, kind: k });
      habS.items = [];
      habMeta('Search all UI', `${r.total}${r.capped ? '+' : ''} match${r.total === 1 ? '' : 'es'} in ${r.groups.length} bundle${r.groups.length === 1 ? '' : 's'}${cont ? ' · names + text' : ''}`);
      let h = '';
      for (const g of r.groups) {
        h += `<div class="grp">${esc(g.bundle)} <span class="legend">(${g.hits.length})</span></div>`;
        for (const f of g.hits) { habS.items.push({ b: g.bundle, n: f.n, line: f.line || 0 }); h += row(g.bundle, f, f.snip ? `<span class="snip">l.${f.line}: ${esc(f.snip)}</span>` : ''); }
      }
      box.innerHTML = r.total ? h : '<div class="empty">No matches.</div>';
      markSel(); return;
    }
    if (!habS.hab) {
      habS.items = [];
      habMeta('No pack open', all ? 'Type to search UI bundles, or Open a pack' : 'Open a pack above');
      box.innerHTML = `<div class="empty">${all ? 'Type to search UI bundles.' : 'Open a pack.'}</div>`;
      return;
    }
    const items = habS.hab.order.map(n => habS.hab.files.get(n)).filter(f => (!q || f.name.toLowerCase().includes(q)) && (!k || kindOf(f) === k || (k === 'xml' && kindOf(f) === 'layout'))).slice(0, 3000);
    habS.items = items.map(f => ({ b: habS.bundle, n: f.name, line: 0 }));
    const edited = Object.keys(habS.edits.files).length;
    const kind = HE.kindOfId ? HE.kindOfId(habS.bundle) : 'ui';
    habMeta(HE.displayName ? HE.displayName(habS.bundle) : habS.bundle, `${packKindLabel(kind)} · showing ${items.length}/${habS.hab.files.size}${edited ? ` · ${edited} edited` : ''}${q ? ` · “${q}”` : ''}`);
    box.innerHTML = items.map(f => row(habS.bundle, { n: f.name, m: f.mimeType })).join('') || '<div class="empty">No files match.</div>';
    markSel();
  }
  function markSel() {
    let el = null;
    for (const r of $('hFiles').querySelectorAll('.fi')) { const on = r.dataset.b === habS.bundle && r.dataset.n === habS.file; r.classList.toggle('sel', on); if (on && !el) el = r; }
    if (el) el.scrollIntoView({ block: 'nearest' });
    return el;
  }
  const curIdx = () => habS.items.findIndex(x => x.b === habS.bundle && x.n === habS.file);
  let habNavTok = 0;
  async function habGo(i, keepFocus) {
    if (!habS.items.length) return; i = Math.max(0, Math.min(habS.items.length - 1, i));
    const it = habS.items[i], tok = ++habNavTok;
    if (it.pack) await habOpenPack(it.b, it.url);
    else await habOpenFile(it.b, it.n, it.line);
    if (keepFocus && tok === habNavTok) $('hFiles').focus({ preventScroll: true });
  }
  async function habOpenFile(b, n, line) {
    if (habS.bundle !== b || !habS.hab) { if (!await habLeave()) return false; habEdClose(); try { await habLoad(b); } catch (err) { toast(`Could not open ${b}: ${err.message}`); return false; } }
    if (!habS.hab.files.has(n)) { toast(`${n} is not in ${b}`); return false; }
    const ok = await habShow(n, false); if (ok === false) return false;
    if (line && habS.ce) { habS.ce.goto(line); }
    return true;
  }
  $('hFiles').addEventListener('keydown', e => {
    const page = Math.max(1, Math.floor($('hFiles').clientHeight / 18) - 1), i = curIdx();
    const to = { ArrowDown: i + 1, ArrowUp: i < 0 ? 0 : i - 1, PageDown: i + page, PageUp: i - page, Home: 0, End: habS.items.length - 1 }[e.key];
    if (to == null) { if (e.key === 'Enter' && i >= 0) { e.preventDefault(); const t = habS.ce || habS.ed; if (habS.ce) habS.ce.root.querySelector('textarea').focus(); } return; }
    e.preventDefault(); habGo(to, true);
  });
  $('hQ').addEventListener('keydown', e => { if ((e.key === 'ArrowDown' || e.key === 'Enter') && habS.items.length) { e.preventDefault(); $('hFiles').focus({ preventScroll: true }); habGo(Math.max(0, curIdx()), true); } });
  const IE = globalThis.__habboImgEdit, CE = globalThis.__habboCodeEdit;
  const SP = globalThis.__habboSpritePreview, PP = globalThis.__habboPetPreview, IP = globalThis.__habboItemPreview;
  async function getPackPreview(hab) {
    if (!SP || !SP.canPreview || !SP.canPreview(hab)) return null;
    for (const api of [PP, IP]) {
      if (!api || !api.packInfo) continue;
      const info = await api.packInfo(hab);
      if (info) return { api, info };
    }
    return null;
  }
  let habPending = 0;
  async function refreshPending() {
    if (!HE) return;
    let total = 0;
    try { const l = await HE.listDetailed(buildKey()); habPending = l.filter(x => x.state !== 'applied').length; total = l.filter(x => x.bytes).length; } catch { habPending = 0; }
    $('hMineN').textContent = total;
    const a = $('hApply'); a.textContent = habPending ? `Apply & reload client (${habPending})` : 'Apply & reload client'; a.disabled = !habPending;
    const g = $('habBdg'); g.textContent = habPending; g.classList.toggle('show', habPending > 0);
  }
  refreshPending();
  const habBox = () => $('hEd').parentElement;
  const habDirty = () => !!((habS.ed && habS.ed.dirty && habS.ed.dirty()) || (habS.ce && habS.ce.dirty()) || (habS.bin && habS.bin.dirty && habS.bin.dirty()));
  const habLeave = async () => !habDirty() || await askUnsaved('You have unsaved changes in the editor.');
  function habEdClose() { for (const k of ['ed', 'ce', 'bin']) if (habS[k]) { try { habS[k].destroy && habS[k].destroy(); } catch {} habS[k] = null; } habBox().classList.remove('imgmode'); $('hEd').classList.remove('mine', 'themeed'); }
  function habHexDump(u8) {
    if (D && D.hexDump) return D.hexDump(u8);
    const hex2 = b => b.toString(16).padStart(2, '0');
    const out = [];
    for (let o = 0; o < u8.length; o += 16) {
      const row = u8.subarray(o, o + 16);
      out.push(o.toString(16).padStart(4, '0') + '  ' + Array.from(row, hex2).join(' ').padEnd(47, ' ') + '  ' + Array.from(row, b => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join(''));
    }
    return out.join('\n') || '(empty)';
  }
  function looksLikePalette(name, bytesOrLen) {
    const len = typeof bytesOrLen === 'number' ? bytesOrLen : (bytesOrLen && bytesOrLen.length) || 0;
    if (!len || len % 3) return false;
    if (len > 3072) return false; // cap ~1024 colours
    return /pal/i.test(name) || len === 768;
  }
  async function habAttachPreview(parent) {
    if (!parent) return null;
    let preview;
    try { preview = await getPackPreview(habS.hab); } catch { return null; }
    if (!preview) return null;
    const { api: previewApi, info } = preview;
    // Pets need a palette file for meaningful remap; furni colors live in the JSON.
    if (info.pet && !info.hasPalette && !info.colors.length) return null;
    if (!info.pet && !info.colors.length && !info.hasPalette) {
      // still allow a plain furni pose preview
    }
    let colorId = info.colors.length ? info.colors[0].id : null;
    let tintHex = '#ffffff';
    const dirs = info.dirs && info.dirs.length ? info.dirs : (info.pet ? [2] : [0]);
    const postures = info.postures || [];
    const def = info.defaultPosture || postures.find(p => !p.play) || postures[0] || { id: info.pet ? 'std' : '0', animId: 0, animated: false };
    let animId = def.animId;
    const canAnim = !!info.canAnimate;
    const stateLab = info.stateLabel || (info.pet ? 'pose' : 'state');
    const defDir = info.defaultDir != null ? info.defaultDir
      : (info.pet ? (dirs.includes(2) ? 2 : dirs[0]) : (dirs.includes(0) ? 0 : (dirs.includes(2) ? 2 : dirs[0])));
    const parseAnimId = (raw) => {
      if (raw == null || raw === '') return 0;
      if (SP.isPlayAnim && SP.isPlayAnim(raw)) return 'play';
      if (String(raw) === 'play') return 'play';
      const n = +raw;
      return Number.isFinite(n) ? n : 0;
    };
    const bar = parent.ownerDocument.createElement('div');
    bar.className = 'palwrap';
    bar.innerHTML = `<div class="palprev"><div class="palprev-view"><canvas id="hPackPrev" width="150" height="150"></canvas></div>`
      + `<div class="palprev-side"><div class="cp"><label>dir <select id="hPackDir">${dirs.map(d => `<option value="${d}"${d === defDir ? ' selected' : ''}>${d}</option>`).join('')}</select></label>`
      + (postures.length ? `<label>${esc(stateLab)} <select id="hPackPose">${postures.map(p => {
          const val = (p.play || p.id === 'play') ? 'play' : String(p.animId);
          const sel = (animId === 'play' ? val === 'play' : String(p.animId) === String(animId) && !p.play);
          return `<option value="${esc(val)}"${sel ? ' selected' : ''}>${esc(p.label || p.id)}</option>`;
        }).join('')}</select></label>` : '')
      + (canAnim ? `<label class="c" title="Loop the selected ${esc(stateLab)}"><input type="checkbox" id="hPackAnim"${def.animated ? ' checked' : ''}>anim</label>` : '')
      + (info.pet ? `<label>tint <input type="color" id="hPackTint" value="${tintHex}"></label>` : '')
      + `</div>`
      + (info.colors.length ? `<div class="palgrid" id="hPackCols">${info.colors.map(c => `<div class="palcell"><span class="palsw${c.id === colorId ? ' sel' : ''}" data-cid="${esc(c.id)}" style="background-color:${c.hex}" title="${esc(c.id)}"></span><span class="palix">${esc(c.id)}</span></div>`).join('')}</div>` : '')
      + `</div></div>`;
    parent.insertBefore(bar, parent.firstChild);
    const canvas = bar.querySelector('#hPackPrev');
    let ctrl = null;
    const optsFromUi = () => {
      const dirRaw = +(bar.querySelector('#hPackDir') && bar.querySelector('#hPackDir').value);
      const dir = Number.isFinite(dirRaw) ? dirRaw : defDir;
      const tint = (bar.querySelector('#hPackTint') && bar.querySelector('#hPackTint').value) || tintHex;
      const poseEl = bar.querySelector('#hPackPose');
      if (poseEl) animId = parseAnimId(poseEl.value);
      const animEl = bar.querySelector('#hPackAnim');
      const playing = animId === 'play' || (SP.isPlayAnim && SP.isPlayAnim(animId));
      if (playing && animEl) animEl.checked = true;
      const animate = playing || !!(animEl && animEl.checked);
      return { tint, dir, colorId, animId: playing ? 'play' : animId, animate, scalePx: 1 };
    };
    if (previewApi.animate && canvas) {
      ctrl = previewApi.animate(canvas, habS.hab, optsFromUi());
    } else {
      const paint = async () => {
        try {
          const r = await previewApi.render(canvas, habS.hab, optsFromUi());
          if (!r || !r.ok) canvas.title = (r && r.reason) || 'preview unavailable';
        } catch (e) { canvas.title = e.message || 'preview failed'; }
      };
      ctrl = { stop() {}, setOpts() { paint(); }, refresh: paint };
      paint();
    }
    const bump = () => { if (ctrl) ctrl.setOpts(optsFromUi()); };
    const dirEl = bar.querySelector('#hPackDir'); if (dirEl) dirEl.onchange = bump;
    const poseEl = bar.querySelector('#hPackPose'); if (poseEl) poseEl.onchange = bump;
    const animEl = bar.querySelector('#hPackAnim'); if (animEl) animEl.onchange = bump;
    const tintEl = bar.querySelector('#hPackTint'); if (tintEl) tintEl.oninput = bump;
    const cols = bar.querySelector('#hPackCols');
    if (cols) cols.onclick = ev => {
      const b = ev.target.closest('.palsw[data-cid]'); if (!b) return;
      colorId = b.dataset.cid;
      for (const s of cols.querySelectorAll('.palsw')) s.classList.toggle('sel', s.dataset.cid === colorId);
      bump();
    };
    return { destroy() { try { if (ctrl) ctrl.stop(); } catch {} try { bar.remove(); } catch {} } };
  }
  async function habShow(name, force) {
    if (!force && !await habLeave()) return false;
    habEdClose(); habS.file = name; markSel();
    const f = habS.hab.files.get(name), ed = habS.edits.files[name], kind = kindOf(f);
    $('hEd').innerHTML = `<div class="empty">Unpacking ${esc(name)}…</div>`;
    let origBytes;
    try { origBytes = await HB.ensure(f); } catch (err) { $('hEd').innerHTML = `<div class="empty">Could not unpack ${esc(name)}: ${esc(err.message || err)}</div>`; return false; }
    const bytes = ed || origBytes;
    const head = `<div class="cp"><b>${esc(name)}</b><span class="legend">${esc(f.mimeType || '')} · ${bytes.length} bytes${ed ? ' · <span class="out">edited</span>' : ''}</span><span class="sp"></span>`;
    if (kind === 'img') {
      const png = /png/.test(f.mimeType || '') || (bytes[0] === 0x89 && bytes[1] === 0x50);
      let ok = false;
      if (IE && png) {
        habBox().classList.add('imgmode');
        try {
          habS.ed = await IE.mount($('hEd'), {
            name, bytes, original: origBytes, edited: !!ed, toast, download: (n, b) => download(n, b, 'image/png'),
            onSave: async png2 => { await HE.setFile(buildKey(), habS.bundle, name, png2); habS.edits = await HE.getEdits(buildKey(), habS.bundle); habList(); habS.ed && habS.ed.setEdited(true); refreshPending(); },
            onReplace: async nb => { await HE.setFile(buildKey(), habS.bundle, name, nb); habS.edits = await HE.getEdits(buildKey(), habS.bundle); refreshPending(); await habShow(name, true); toast(`Replaced ${name} (applies on next client load)`); },
            onRevert: async () => {
              if (!habS.edits.files[name] && !habDirty()) return toast('Already the original');
              if (habDirty() && !await ask('Revert', 'Discard unsaved changes and go back to the original image?', 'Revert')) return;
              await HE.revert(buildKey(), habS.bundle, name); habS.edits = await HE.getEdits(buildKey(), habS.bundle); refreshPending(); await habShow(name, true); toast('Reverted ' + name);
            },
          });
          ok = true;
        } catch (err) { habEdClose(); toast('Image editor unavailable for this file (' + err.message + '); showing the simple viewer'); }
      }
      if (!ok) {
        const url = URL.createObjectURL(new Blob([bytes], { type: f.mimeType || 'image/png' }));
        $('hEd').innerHTML = head + `<button id="hRep">Replace PNG…</button><input type="file" id="hPng" accept="image/png" style="display:none"><button id="hRev"${ed ? '' : ' disabled'}>Revert</button></div><div class="img"><img id="hImg" src="${url}" style="transform:scale(2)"></div>`;
        $('hRep').onclick = () => $('hPng').click();
        $('hPng').onchange = async ev => { const file = ev.target.files[0]; if (!file) return; const nb = new Uint8Array(await file.arrayBuffer()); if (!(nb[0] === 0x89 && nb[1] === 0x50)) return toast('not a PNG'); await habSave(name, nb); };
      }
    } else if (kind === 'bin') {
      habBox().classList.add('imgmode');
      const work = new Uint8Array(bytes);
      const isPal = looksLikePalette(name, work);
      const nCol = isPal ? work.length / 3 : 0;
      const rgbAt = i => { const o = i * 3; return [work[o], work[o + 1], work[o + 2]]; };
      const hexOf = (r, g, b) => '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
      let dirty = false, sel = 0;
      const markDirty = v => { dirty = !!v; const s = $('hSave'); if (s) s.disabled = !dirty; const m = $('hMsg'); if (m && dirty) m.textContent = 'Unsaved - Save, then Apply & reload.'; };
      let palHtml = '';
      const usedIdx = [];
      const showPreview = isPal && SP && SP.canPreview && SP.canPreview(habS.hab);
      let tintHex = '#ffffff', colorId = null, packColors = [], packDirs = [2], isPetPrev = true;
      let prevCtrl = null, previewApi = null;
      if (isPal) {
        for (let i = 0; i < nCol; i++) { const [r, g, b] = rgbAt(i); if (r | g | b) usedIdx.push(i); }
        sel = usedIdx.length ? usedIdx[0] : 0;
        palHtml = `<div class="palwrap">`
          + (showPreview ? `<div class="palprev"><div class="palprev-view"><canvas id="hPalPrev" width="150" height="150"></canvas></div><div class="palprev-side">`
            + `<div class="cp" id="hPrevOpts"></div>`
            + `<div class="cp"><span class="legend" id="hPalSlotLab">slot ${sel}</span>`
            + `<input type="color" id="hPalCol" value="${hexOf(...rgbAt(sel))}" title="Colour for the selected palette slot">`
            + `<span class="legend" id="hPalHex">${hexOf(...rgbAt(sel))}</span>`
            + `<span class="legend" id="hPalPart"></span></div>`
            + `<div class="palgrid" id="hPal">${usedIdx.map(i => {
              const [r, g, b] = rgbAt(i);
              const hx = hexOf(r, g, b);
              return `<div class="palcell"><span class="palsw${i === sel ? ' sel' : ''}" data-i="${i}" style="background-color:${hx}" title="slot ${i} · ${hx}"></span><span class="palix">${i}</span></div>`;
            }).join('') || '<div class="legend">Empty palette.</div>'}</div>`
            + `<div class="legend" id="hPalHint">Click a slot to recolour that index on this part.</div>`
            + `</div></div>`
            : `<div class="palgrid" id="hPal">${usedIdx.map(i => {
              const [r, g, b] = rgbAt(i);
              const hx = hexOf(r, g, b);
              return `<div class="palcell"><span class="palsw${i === sel ? ' sel' : ''}" data-i="${i}" style="background-color:${hx}" title="slot ${i} · ${hx}"></span><span class="palix">${i}</span></div>`;
            }).join('') || '<div class="legend">Empty palette.</div>'}</div>`
            + `<div class="cp"><span class="legend" id="hPalSlotLab">slot ${sel}</span>`
            + `<input type="color" id="hPalCol" value="${hexOf(...rgbAt(sel))}" title="Colour for the selected palette slot">`
            + `<span class="legend" id="hPalHex">${hexOf(...rgbAt(sel))}</span>`
            + `<span class="legend" id="hPalPart"></span></div>`
            + `<div class="legend" id="hPalHint">Click a slot to recolour that index on this part.</div>`)
          + `</div>`;
      }
      $('hEd').innerHTML = head
        + `<button class="go" id="hSave"${isPal ? ' disabled' : ' disabled style="display:none"'}>Save edit</button>`
        + `<button id="hRep" title="Replace this file with another binary">Replace…</button>`
        + `<input type="file" id="hBinFile" style="display:none">`
        + `<button id="hDl" title="Download raw bytes">Download</button>`
        + `<button id="hRev"${ed ? '' : ' disabled'}>Revert</button></div>`
        + palHtml
        + `<div class="sec">Hex</div><pre class="binhex" id="hBinHex">${esc(habHexDump(work))}</pre>`
        + `<div class="note" id="hMsg"></div>`;
      const refreshHex = () => { const el = $('hBinHex'); if (el) el.textContent = habHexDump(work); };
      let paletteSource = name, paletteTag = null, multiPal = false;
      const parseAnimId = (raw) => {
        if (raw == null || raw === '') return 0;
        if (SP && SP.isPlayAnim && SP.isPlayAnim(raw)) return 'play';
        if (String(raw) === 'play') return 'play';
        const n = +raw;
        return Number.isFinite(n) ? n : 0;
      };
      const previewOpts = () => {
        const tint = ($('hPalTint') && $('hPalTint').value) || tintHex;
        const dir = ($('hPalDir') && +$('hPalDir').value) || packDirs[0] || 2;
        const cid = ($('hPalColorId') && $('hPalColorId').value) || colorId;
        const poseEl = $('hPalPose');
        const animId = poseEl ? parseAnimId(poseEl.value) : 0;
        const animEl = $('hPalAnim');
        if (animId === 'play' && animEl) animEl.checked = true;
        const animate = animId === 'play' || !!(animEl && animEl.checked);
        return {
          palette: work, paletteSource, paletteTag,
          tint, dir, colorId: cid, animId, animate, scalePx: 1,
        };
      };
      const refreshPreview = async () => {
        if (!showPreview) return;
        const canvas = $('hPalPrev'); if (!canvas || !previewApi) return;
        if (prevCtrl) { prevCtrl.setOpts(previewOpts()); prevCtrl.refresh(); return; }
        if (!previewApi.render) return;
        try {
          const r = await previewApi.render(canvas, habS.hab, previewOpts());
          if (!r || !r.ok) canvas.title = (r && r.reason) || 'preview unavailable';
        } catch (err) { canvas.title = err.message || 'preview failed'; }
      };
      const paintSel = () => {
        const grid = $('hPal'); if (!grid) return;
        for (const b of grid.querySelectorAll('.palsw')) b.classList.toggle('sel', +b.dataset.i === sel);
        const [r, g, b] = rgbAt(sel);
        const hx = hexOf(r, g, b);
        const col = $('hPalCol'), lab = $('hPalHex'), slot = $('hPalSlotLab');
        if (col) col.value = hx;
        if (lab) lab.textContent = hx;
        if (slot) slot.textContent = `slot ${sel}`;
      };
      const paintSwatch = (i) => {
        const el = $('hPal') && $('hPal').querySelector(`.palsw[data-i="${i}"]`);
        if (!el) return;
        const [r, g, b] = rgbAt(i);
        const hx = hexOf(r, g, b);
        el.style.backgroundColor = hx;
        el.title = `${i} · ${hx}`;
      };
      const setColour = (i, hex) => {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
        if (!m) return;
        const n = parseInt(m[1], 16);
        const o = i * 3;
        work[o] = (n >> 16) & 255; work[o + 1] = (n >> 8) & 255; work[o + 2] = n & 255;
        const grid = $('hPal');
        if (grid && !grid.querySelector(`.palsw[data-i="${i}"]`) && (work[o] | work[o + 1] | work[o + 2])) {
          const hx = hexOf(work[o], work[o + 1], work[o + 2]);
          const cell = grid.ownerDocument.createElement('div');
          cell.className = 'palcell';
          cell.innerHTML = `<span class="palsw" data-i="${i}" style="background-color:${hx}" title="${i} · ${hx}"></span><span class="palix">${i}</span>`;
          grid.appendChild(cell);
        } else paintSwatch(i);
        markDirty(true); refreshHex(); paintSel(); refreshPreview();
      };
      if (isPal) {
        $('hPal').onclick = ev => {
          const b = ev.target.closest('.palsw[data-i]'); if (!b) return;
          sel = +b.dataset.i; paintSel();
        };
        $('hPalCol').oninput = () => setColour(sel, $('hPalCol').value);
        (async () => {
          if (!showPreview) { refreshPreview(); return; }
          try {
            const preview = await getPackPreview(habS.hab);
            if (preview) {
              const { api, info } = preview;
              previewApi = api;
              isPetPrev = !!info.pet;
              multiPal = !!info.multiPalette;
              packColors = info.colors || [];
              packDirs = (info.dirs && info.dirs.length) ? info.dirs : (info.pet ? [2] : [0]);
              if (!isPetPrev && packColors.length) colorId = packColors[0].id;
              const fileMeta = (info.paletteFiles || []).find(p => p.source === name);
              if (fileMeta) {
                paletteSource = fileMeta.source;
                paletteTag = (fileMeta.tags && fileMeta.tags[0]) || null;
                const part = $('hPalPart');
                if (part) part.textContent = paletteTag ? `· ${paletteTag}` : '';
                const hint = $('hPalHint');
                if (hint) {
                  hint.textContent = multiPal
                    ? `Editing ${paletteTag || 'this'} palette - other parts use their own files.`
                    : 'Click a slot to recolour that index. Tint multiplies on top for single-palette pets.';
                }
              }
              try {
                if (isPetPrev && !multiPal && HA && habS.bundle && HA.pets) {
                  const race = String(habS.bundle).replace(/\.hab$/i, '');
                  const races = HA.petRaces ? HA.petRaces() : [];
                  const typeId = races.indexOf(race);
                  for (const p of HA.pets.values()) {
                    if (typeId >= 0 && p.typeId === typeId && p.color && /^[0-9a-fA-F]{6}$/.test(String(p.color).replace(/^#/, ''))) {
                      tintHex = '#' + String(p.color).replace(/^#/, '').toLowerCase();
                      break;
                    }
                  }
                }
              } catch {}
              const postures = info.postures || [];
              const def = info.defaultPosture || postures.find(p => !p.play) || postures[0] || { animId: 0, animated: false };
              const stateLab = info.stateLabel || (isPetPrev ? 'pose' : 'state');
              const defDir = info.defaultDir != null ? info.defaultDir
                : (isPetPrev ? (packDirs.includes(2) ? 2 : packDirs[0]) : (packDirs.includes(0) ? 0 : (packDirs.includes(2) ? 2 : packDirs[0])));
              const opts = $('hPrevOpts');
              if (opts) {
                let h = `<label>dir <select id="hPalDir">${packDirs.map(d => `<option value="${d}"${d === defDir ? ' selected' : ''}>${d}</option>`).join('')}</select></label>`;
                if (postures.length) {
                  h += `<label>${esc(stateLab)} <select id="hPalPose">${postures.map(p => {
                    const val = (p.play || p.id === 'play') ? 'play' : String(p.animId);
                    const sel = String(p.animId) === String(def.animId) && !p.play;
                    return `<option value="${esc(val)}"${sel ? ' selected' : ''}>${esc(p.label || p.id)}</option>`;
                  }).join('')}</select></label>`;
                }
                if (info.canAnimate) h += `<label class="c" title="Loop the selected ${esc(stateLab)}"><input type="checkbox" id="hPalAnim"${def.animated ? ' checked' : ''}>anim</label>`;
                if (isPetPrev && !multiPal) h += `<label>tint <input type="color" id="hPalTint" value="${tintHex}"></label>`;
                if (packColors.length) {
                  h += `<span class="palgrid" id="hFurniCols">${packColors.map(c => `<div class="palcell"><span class="palsw${c.id === colorId ? ' sel' : ''}" data-cid="${esc(c.id)}" style="background-color:${c.hex}" title="colour ${esc(c.id)}"></span><span class="palix">${esc(c.id)}</span></div>`).join('')}</span>`;
                  h += `<input type="hidden" id="hPalColorId" value="${esc(colorId || '')}">`;
                }
                opts.innerHTML = h;
                if ($('hPalTint')) $('hPalTint').oninput = () => refreshPreview();
                if ($('hPalDir')) $('hPalDir').onchange = () => refreshPreview();
                if ($('hPalPose')) $('hPalPose').onchange = () => refreshPreview();
                if ($('hPalAnim')) $('hPalAnim').onchange = () => refreshPreview();
                if ($('hFurniCols')) $('hFurniCols').onclick = ev => {
                  const b = ev.target.closest('.palsw[data-cid]'); if (!b) return;
                  colorId = b.dataset.cid;
                  const hid = $('hPalColorId'); if (hid) hid.value = colorId;
                  for (const s of $('hFurniCols').querySelectorAll('.palsw')) s.classList.toggle('sel', s.dataset.cid === colorId);
                  refreshPreview();
                };
              }
              const canvas = $('hPalPrev');
              if (canvas && previewApi.animate) {
                try { if (prevCtrl) prevCtrl.stop(); } catch {}
                prevCtrl = previewApi.animate(canvas, habS.hab, previewOpts());
              }
            }
          } catch {}
          refreshPreview();
        })();
        $('hSave').onclick = async () => {
          await HE.setFile(buildKey(), habS.bundle, name, new Uint8Array(work));
          habS.edits = await HE.getEdits(buildKey(), habS.bundle);
          markDirty(false); habList(); refreshPending();
          toast(`Saved ${name}`);
          $('hRev').disabled = false;
          $('hMsg').textContent = 'Saved - Apply & reload to use in-game.';
        };
      }
      $('hDl').onclick = () => download(name, work, f.mimeType || 'application/octet-stream');
      $('hRep').onclick = () => $('hBinFile').click();
      $('hBinFile').onchange = async ev => {
        const file = ev.target.files[0]; ev.target.value = ''; if (!file) return;
        const nb = new Uint8Array(await file.arrayBuffer());
        if (isPal && (nb.length !== work.length || nb.length % 3)) {
          if (!await ask('Replace palette', `This file is ${nb.length} bytes; current palette is ${work.length} bytes (${nCol} colours). Replace anyway?`, 'Replace')) return;
        }
        await habSave(name, nb);
      };
      habS.bin = { dirty: () => dirty, destroy() { try { if (prevCtrl) prevCtrl.stop(); } catch {} prevCtrl = null; habS.bin = null; } };
    } else if (CE) {
      const rawTxt = new TextDecoder().decode(bytes);
      const lang = kind === 'xml' || kind === 'layout' ? 'xml' : /\.json$/i.test(name) || /^\s*[\[{]/.test(rawTxt) ? 'json' : 'text';
      habBox().classList.add('imgmode');
      $('hEd').innerHTML = `<div id="hPrevSlot"></div><div id="hCeHost" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>`;
      const prev = await habAttachPreview($('hPrevSlot'));
      if (!prev) { const slot = $('hPrevSlot'); if (slot) slot.remove(); }
      habS.ce = CE.mount($('hCeHost'), {
        name, text: rawTxt, lang, edited: !!ed, toast,
        onSave: async txt => { await HE.setFile(buildKey(), habS.bundle, name, new TextEncoder().encode(txt)); habS.edits = await HE.getEdits(buildKey(), habS.bundle); habList(); refreshPending(); toast(`Saved ${name}`); },
        onRevert: async () => {
          if (!habS.edits.files[name] && !habDirty()) return toast('Already the original');
          if (habDirty() && !await ask('Revert', 'Discard unsaved changes and go back to the original?', 'Revert')) return;
          await HE.revert(buildKey(), habS.bundle, name); habS.edits = await HE.getEdits(buildKey(), habS.bundle); refreshPending(); await habShow(name, true); toast('Reverted ' + name);
        },
      });
      if (prev && habS.ce) {
        const oldDestroy = habS.ce.destroy;
        habS.ce.destroy = () => { try { prev.destroy(); } catch {} if (oldDestroy) oldDestroy.call(habS.ce); };
      }
    } else {
      $('hEd').innerHTML = head + `<button class="go" id="hSave">Save edit</button><button id="hRev"${ed ? '' : ' disabled'}>Revert</button></div><textarea id="hTxt" spellcheck="false"></textarea><div class="note" id="hMsg"></div>`;
      $('hTxt').value = new TextDecoder().decode(bytes);
      $('hSave').onclick = async () => {
        const txt = $('hTxt').value;
        if (kind === 'xml' || kind === 'layout') { const doc = new DOMParser().parseFromString(txt, 'text/xml'); if (doc.querySelector('parsererror')) { $('hMsg').innerHTML = '<span class="e" style="color:var(--bad)">XML is not well-formed; not saved.</span>'; return; } }
        await habSave(name, new TextEncoder().encode(txt));
      };
    }
    const rv = $('hRev'); if (rv) rv.onclick = async () => { await HE.revert(buildKey(), habS.bundle, name); habS.edits = await HE.getEdits(buildKey(), habS.bundle); refreshPending(); habShow(name, true); toast('Reverted ' + name); };
  }
  async function habSave(name, bytes) {
    await HE.setFile(buildKey(), habS.bundle, name, bytes); habS.edits = await HE.getEdits(buildKey(), habS.bundle); refreshPending(); habShow(name, true); toast(`Saved edit to ${name} (applies on next client load)`);
  }
  $('hLoad').onclick = habOpen;
  $('hSearchPack').onclick = () => habSearchPacks().catch(e => toast(e.message));
  $('hRecent').onclick = () => habRecent().catch(e => toast(e.message));
  $('hUrl').onclick = () => habAskUrl().catch(e => toast(e.message));
  $('hQ').oninput = habList; $('hKind').onchange = habList;
  $('hAll').onchange = () => { habPrefs(); habList(); }; $('hCont').onchange = () => { habPrefs(); habList(); };
  $('hFiles').addEventListener('click', ev => {
    const card = ev.target.closest('.pks-card');
    if (card && card.dataset.pack) {
      habOpenPack(card.dataset.pack, card.dataset.url || undefined).catch(e => toast(e.message));
      return;
    }
    const r = ev.target.closest('.fi'); if (!r) return;
    if (r.dataset.pack) { habOpenPack(r.dataset.pack, r.dataset.url || undefined).catch(e => toast(e.message)); return; }
    habOpenFile(r.dataset.b, r.dataset.n, +r.dataset.l || 0);
  });
  function themeExport() {
    const out = { hud: Object.assign({}, SETTINGS.hud || defaultHud()), syncToolsToTheme: !!SETTINGS.syncToolsToTheme, gameTheme: SETTINGS.gameTheme || null };
    try { const L = globalThis.__habboThemeLive; if (L && L.exportState) Object.assign(out, L.exportState()); } catch {}
    return out;
  }
  function themeImport(th) {
    if (!th || typeof th !== 'object') return;
    if (th.hud) SETTINGS.hud = Object.assign(defaultHud(), th.hud);
    if (th.syncToolsToTheme != null) SETTINGS.syncToolsToTheme = !!th.syncToolsToTheme;
    if (th.gameTheme !== undefined) SETTINGS.gameTheme = th.gameTheme || null;
    try { const L = globalThis.__habboThemeLive; if (L && L.importState) L.importState(th); } catch {}
    saveSettings(); fillSettings(); applyHud();
  }
  $('hExp').onclick = async () => {
    const j = await HE.exportEdits(buildKey());
    j.theme = themeExport();
    try {
      const TE = globalThis.__habboThemeEdit;
      if (TE && TE.state) {
        const st = await TE.state(buildKey());
        j.theme.all = st.allColor;
        j.theme.windows = {};
        for (const t of st.featured || []) j.theme.windows[t.id] = t.color;
      }
    } catch {}
    const n = Object.values(j.bundles).reduce((a, b) => a + Object.keys(b).length, 0);
    download(`habbo-hab-edits-${buildKey()}.json`, JSON.stringify(j));
    toast(`Exported ${n} edited file(s)` + (j.theme ? ' + theme settings' : ''));
  };
  $('hImp').onclick = () => $('hFile').click();
  $('hFile').onchange = async ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; try { const j = JSON.parse(await f.text()); const r = await HE.importEdits(j, buildKey()); themeImport(j.theme); toast(`Imported ${r.files} file(s)${r.fromBuild && r.fromBuild !== buildKey() ? ` (made for build ${r.fromBuild}!)` : ''}${j.theme ? ' + theme settings' : ''}`); if (habS.bundle) { habS.edits = await HE.getEdits(buildKey(), habS.bundle); habList(); } refreshPending(); } catch (err) { toast('Import failed: ' + err.message); } };
  function fullReload() {
    if (window.top === window) { location.reload(); return 'self'; }
    try { window.top.location.reload(); return 'top'; } catch {}
    try { if (document.referrer) { window.top.location.href = document.referrer; return 'top-nav'; } } catch {}
    toast('Press Ctrl+R (F5) to reload the hotel page; your edits are saved'); return 'manual';
  }
  $('hApply').onclick = async () => {
    const l = await HE.listDetailed(buildKey()), pend = l.filter(x => x.state !== 'applied');
    if (!pend.length) return toast('Nothing pending: all edits are already loaded');
    if (habDirty() && !await askUnsaved('You have unsaved changes in the editor that will be lost on reload.')) return;
    if (await ask('Apply & reload', `Reload the whole Habbo page now to load ${pend.length} pending change(s)? You will reconnect.`, 'Reload')) fullReload();
  };
  // ----- My edits: every edit across bundles, with undo / reset -----
  const kindByBytes = (n, b) => b && b[0] === 0x89 && b[1] === 0x50 ? 'image' : /_xml$|layout/.test(n) || (b && b[0] === 0x3c) ? 'XML' : 'text';
  const fmtWhen = t => { if (!t) return '?'; const d = new Date(t), now = new Date(); const tm = fmtTime(t); return d.toDateString() === now.toDateString() ? tm : `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })} ${tm}`; };
  let mineUrls = [];
  async function habMine() {
    if (!await habLeave()) return; habEdClose(); habS.file = null; markSel();
    for (const u of mineUrls) URL.revokeObjectURL(u); mineUrls = [];
    refreshPending(); const l = await HE.listDetailed(buildKey()), by = new Map();
    for (const x of l) { if (!by.has(x.bundle)) by.set(x.bundle, []); by.get(x.bundle).push(x); }
    const st = { applied: 'applied', pending: 'pending reload', 'reset-pending': 'reset, pending reload' };
    let h = `<div class="cp"><b>My edits</b><span class="legend">${l.filter(x => x.bytes).length} edited file(s) · ${l.filter(x => x.state !== 'applied').length} pending</span><span class="sp"></span><button id="mResetAll"${l.some(x => x.bytes) ? '' : ' disabled'}>Reset all…</button></div><div class="myed"><table><tr><th></th><th>file</th><th>type</th><th>saved</th><th>state</th><th></th></tr>`;
    if (!l.length) h += '<tr><td colspan="6" class="legend">No edits yet. Open a file, change it and save.</td></tr>';
    for (const [b, xs] of by) {
      h += `<tr class="mb"><td colspan="5"><b>${esc(b)}</b> <span class="legend">(${xs.filter(x => x.bytes).length})</span></td><td><button data-rb="${esc(b)}"${xs.some(x => x.bytes) ? '' : ' disabled'}>Reset bundle</button></td></tr>`;
      for (const x of xs) {
        const kind = x.bytes ? kindByBytes(x.name, x.bytes) : '-'; let th = '';
        if (kind === 'image') { const u = URL.createObjectURL(new Blob([x.bytes], { type: 'image/png' })); mineUrls.push(u); th = `<img class="th" src="${u}">`; }
        h += `<tr data-b="${esc(b)}" data-n="${esc(x.name)}"><td>${th}</td><td>${esc(x.name)}</td><td>${kind}</td><td title="${esc(new Date(x.t).toString())}">${fmtWhen(x.t)}</td><td class="st-${x.state}">${st[x.state]}</td><td>` +
          (x.bytes ? `<button data-a="open">Open</button><button data-a="undo" title="${x.undo ? `Back to your previous saved version (${x.undo} kept)` : 'Back to the original (no earlier saved version)'}">Undo last</button><button data-a="reset">Reset to default</button>` : '') + '</td></tr>';
      }
    }
    $('hEd').innerHTML = h + '</table><div class="note">Up to ' + (HE.HIST || 10) + ' saved versions are kept per file for Undo. Changes apply when the page reloads (Apply &amp; reload).</div></div>';
    $('hEd').classList.add('mine');
  }
  async function habTheme() {
    if (!await habLeave()) return; habEdClose(); habS.file = null; markSel();
    const TE = globalThis.__habboThemeEdit;
    if (!TE || typeof TE.mount !== 'function') { $('hEd').innerHTML = '<div class="empty">Theme editor module missing.</div>'; return; }
    await TE.mount($('hEd'), { build: buildKey(), toast, onEdited: () => { try { refreshPending(); } catch {} } });
  }
  $('hTheme').onclick = () => habTheme().catch(err => toast(err.message));
  $('hMine').onclick = () => habMine().catch(err => toast(err.message));
  $('hEd').addEventListener('click', async ev => {
    const t = ev.target; if (!$('hEd').querySelector('.myed')) return;
    try {
      if (t.id === 'mResetAll') { if (!await ask('Reset all', 'Reset ALL edited files in every bundle to the original? This cannot be undone.', 'Reset all', 'danger')) return; await HE.resetAll(buildKey()); toast('All edits reset'); }
      else if (t.dataset.rb) { if (!await ask('Reset bundle', `Reset every edited file in ${t.dataset.rb} to the original?`, 'Reset bundle', 'danger')) return; await HE.revert(buildKey(), t.dataset.rb); toast('Reset ' + t.dataset.rb); }
      else if (t.dataset.a) {
        const tr = t.closest('tr'), b = tr.dataset.b, n = tr.dataset.n;
        if (t.dataset.a === 'open') { await habOpenFile(b, n); return; }
        if (t.dataset.a === 'undo') { const r = await HE.undo(buildKey(), b, n); toast(r.ok ? (r.toOriginal ? `${n}: back to the original` : `${n}: back to the previous version`) : 'Nothing to undo'); }
        if (t.dataset.a === 'reset') { await HE.revert(buildKey(), b, n); toast('Reset ' + n); }
      } else return;
      if (habS.bundle) habS.edits = await HE.getEdits(buildKey(), habS.bundle);
      await refreshPending(); await habMine(); habList();
    } catch (err) { toast(err.message); }
  });

  // ---------- debug mode + inspector ----------
  let dbg = null, inspCur = null;
  const layoutGuess = d => { if (!HX || !HX.ready(buildKey())) return null; const g = HX.layoutFor(buildKey(), DBG.names(d)); return g.length ? g : []; };
  if (DBG) {
    dbg = DBG.mount(root, host, {
      onInspect: c => inspect(c),
      // Do not eagerly index every UI .hab on debug enable - that hitch lasts for a long time.
      // Layout matching starts on first inspect (see inspEnsureIndex).
      onChange: v => { $('mtDbg').checked = v; if (v) { const st = DBG.status(); if (!st.wm) toast('Debug mode: the window manager was not captured (client not loaded yet, or a launcher anchor missed); room objects only'); } },
      layout: d => { const g = layoutGuess(d); if (g == null) return '<i>layout: indexing bundles…</i>'; if (!g.length) return '<i>layout: not found by name</i>'; const b = g[0]; return `layout ≈ ${esc(b.name)} <i>(${esc(b.bundle)}, ${b.matched.length}/${b.of} names)</i>`; },
    });
  }
  $('mtDbg').onchange = () => { if (!dbg) { $('mtDbg').checked = false; return toast('debug module missing'); } dbg.set($('mtDbg').checked); };
  function inspEnsureIndex() {
    if (!HX || HX.ready(buildKey())) return;
    // Idle/chunked so enabling inspect does not freeze the game client.
    const run = () => { if (!HX.ready(buildKey())) HX.ensure(buildKey()).then(() => { if (inspCur) renderInsp(); }).catch(() => {}); };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => run(), { timeout: 4000 });
    else setTimeout(run, 600);
  }
  function inspect(c) {
    inspCur = c;
    if (inspCur) inspCur.assets = null;
    const popped = !!(root.getElementById('pop-insp') && root.getElementById('pop-insp').classList.contains('show'));
    if (!popped) { if (!S.visible) setVisible(true); if (S.min) setMin(false); setTab('insp'); }
    else if (popWin.insp) bringFront(popWin.insp);
    if (c && c.d) inspEnsureIndex();
    renderInsp();
    inspLoadAssets(inspCur);
  }
  async function inspLoadAssets(c) {
    if (!c || !HA) return;
    const token = c;
    const cat = c.room ? Number(c.room.category) : NaN;
    if (c.room && (cat === 100 || c.room.figure || c.room.kind === 'pet' || c.room.kind === 'avatar')) {
      c.assets = { kind: 'unit', loading: true }; if (inspCur === token) renderInsp();
      try {
        const r = await HA.resolveUnitAssets(c.room);
        c.assets = { kind: r.kind || 'unit', packs: r.packs || [], note: r.note, figure: c.room.figure, petTypeId: c.room.petTypeId };
      } catch (e) {
        c.assets = { kind: 'unit', error: e.message || String(e), packs: [] };
      }
      if (inspCur === token) renderInsp();
      return;
    }
    if (c.room && (cat === 10 || cat === 20)) {
      c.assets = { kind: 'furni', loading: true }; if (inspCur === token) renderInsp();
      try {
        const r = await HA.resolveRoomAsset(c.room.id, c.room);
        c.assets = { kind: 'furni', room: r.room, pack: r.pack, source: r.source, note: r.note };
        if (r.room && r.room.typeId != null && c.room.typeId == null) c.room.typeId = r.room.typeId;
      } catch (e) {
        c.assets = { kind: 'furni', error: e.message || String(e) };
      }
      if (inspCur === token) renderInsp();
      return;
    }
    // Inventory / catalogue / trading window → .hab via FurniList or name match
    if (c.d && HA.resolveWindowAsset) {
      const blob = [c.d.caption, c.d.name, ...(c.d.path || []).map(p => p && p.name)].filter(Boolean).join(' ').toLowerCase();
      const maybeInv = !!(HA.guessWindowAsset && HA.guessWindowAsset(c.d))
        || /invent|furni|trading|marketplace|catalog/i.test(blob)
        || (c.d.name != null && /^\d+$/.test(String(c.d.name)));
      if (maybeInv) { c.assets = { kind: 'inv', loading: true }; if (inspCur === token) renderInsp(); }
      try {
        const r = await HA.resolveWindowAsset(c.d);
        if (r) c.assets = { kind: 'inv', source: r.source, item: r.item, pack: r.pack, note: r.note };
        else if (maybeInv) c.assets = null;
      } catch (e) {
        c.assets = { kind: 'inv', error: e.message || String(e) };
      }
      if (inspCur === token) renderInsp();
    }
  }
  const tr = (k, v) => v == null || v === '' ? '' : `<tr><td>${esc(k)}</td><td>${v}</td></tr>`;
  function inspFile(prefix, ext, d) {
    const n = (d && d.selected && (d.selected.name || d.selected.type)) || (prefix === 'habbo-windows' ? 'all' : 'window');
    return prefix + '-' + String(n).replace(/[^\w.-]+/g, '_').slice(0, 40) + '.' + ext;
  }
  function inspExport(kind) {
    const hook = globalThis.__habboHook, Dbg = DBG || globalThis.__habboDebug;
    const build = typeof buildKey === 'function' ? buildKey() : undefined;
    let data, name, mime = 'application/json', text;
    if (kind === 'expall') {
      const fn = (hook && hook.dumpAll) || (Dbg && Dbg.dumpAll);
      if (!fn) { toast('Export unavailable'); return; }
      data = fn({ build }); text = JSON.stringify(data, null, 2); name = inspFile('habbo-windows', 'json', data);
    } else {
      if (!inspCur || !inspCur.d || !inspCur.d.win) { toast('Nothing selected'); return; }
      const fn = (hook && hook.dumpWin) || (Dbg && Dbg.dumpWin);
      if (!fn) { toast('Export unavailable'); return; }
      data = fn(inspCur.d.win, { build });
      if (kind === 'expxml') {
        if (!data || !data.layout || !data.layout.xml) { toast('No layout XML'); return; }
        text = data.layout.xml; mime = 'application/xml'; name = inspFile('habbo-layout', 'xml', data);
      } else {
        text = JSON.stringify(data, null, 2); name = inspFile('habbo-window', 'json', data);
      }
    }
    if (kind === 'expc') copy(text, 'export');
    else { download(name, text, mime); toast('Exported'); }
  }
  function renderInsp() {
    const c = inspCur, el = $('insp'); if (!c) return;
    let h = '';
    if (c.room) {
      const r = c.room;
      h += `<div class="sec">Room object</div><table>${tr('kind', esc(r.kind))}${tr('name', r.name ? esc(r.name) : '')}${tr(r.idLabel || 'id', esc(r.id))}${tr('user id', r.userId != null ? esc(r.userId) : '')}${tr('typeId', r.typeId != null ? esc(r.typeId) : '')}${tr('category', esc(r.category) + ' (client enum)')}${tr('position', r.x != null ? `${r.x}, ${r.y}${r.z != null ? ', ' + esc(r.z) : ''}${r.dir != null ? ' · dir ' + r.dir : ''}` : '')}${tr('figure', r.figure ? esc(r.figure) : '')}${tr('motto', r.motto ? esc(r.motto) : '')}${tr('room', r.roomId != null ? esc(r.roomId) : '')}${tr('note', r.note ? esc(r.note) : '')}</table>`;
      h += `<div class="acts"><button data-i="rpk" data-v="${esc(r.userId != null ? r.userId : r.id)}">Related packets (${r.userId != null ? 'user id ' + esc(r.userId) : 'id ' + esc(r.id)})</button>${r.userId != null ? `<button data-i="rpk" data-v="${esc(r.id)}">Packets with room index ${esc(r.id)}</button>` : ''}<button data-i="cp" data-v="${esc(r.id)}">Copy id</button>${r.name ? `<button data-i="cp" data-v="${esc(r.name)}">Copy name</button>` : ''}${r.figure ? `<button data-i="cp" data-v="${esc(r.figure)}">Copy figure</button>` : ''}</div>`;
      h += '<div class="note">Related packets = packets whose payload contains that number as a 32-bit int (search <code>int:N</code>); small numbers also match unrelated packets.</div>';
      const a = c.assets;
      h += '<div class="sec">.hab assets</div>';
      if (!HA) h += '<div class="note">Asset resolver missing.</div>';
      else if (!a || a.loading) h += '<div class="note">Resolving .hab from CDN…</div>';
      else if (a.kind === 'figure' || a.kind === 'pet' || a.kind === 'unit') {
        if (a.error) h += `<div class="note">${esc(a.error)}</div>`;
        if (a.note) h += `<div class="note">${esc(a.note)}</div>`;
        if (a.petTypeId != null) h += `<div class="note">pet race id ${esc(a.petTypeId)}</div>`;
        const packs = a.packs || [];
        if (!packs.length && !a.error && !a.note) h += '<div class="note">No .hab mapped for this unit.</div>';
        h += packs.map(p => `<div class="asset"><button data-i="hab" data-p="${esc(p.id)}" data-u="${esc(p.url || '')}">${esc(p.name)}.hab</button>${p.setType ? `<span class="legend">${esc(p.setType)}-${esc(p.setId)}</span>` : ''}${p.race ? `<span class="legend">race ${esc(p.race)}</span>` : ''}</div>`).join('');
      } else if (a.kind === 'furni') {
        if (a.pack) {
          h += `<div class="note">Room furni${a.source ? ' · ' + esc(a.source) : ''} · Open fetches from CDN</div>`;
          h += `<div class="asset"><button data-i="hab" data-p="${esc(a.pack.id)}" data-u="${esc(a.pack.url || '')}">${esc(a.pack.name)}.hab</button><span class="legend">${esc(a.pack.furniName || a.pack.name)}${a.pack.revision ? ' · r' + esc(a.pack.revision) : ''}${a.pack.typeId != null ? ' · #' + esc(a.pack.typeId) : ''}</span></div>`;
        }
        if (a.note && !a.pack) h += `<div class="note">${esc(a.note)}</div>`;
        if (a.error) h += `<div class="note">${esc(a.error)}</div>`;
      }
    }
    // inventory / window-resolved assets (when no room object, or in addition)
    if (c.d && c.assets && c.assets.kind === 'inv') {
      const a = c.assets;
      if (!c.room) h += '<div class="sec">.hab assets</div>';
      if (a.loading) h += '<div class="note">Resolving inventory item…</div>';
      else {
        if (a.pack) {
          h += `<div class="note">${a.source === 'inventory' ? 'Inventory' : 'Matched'} item · Open fetches from CDN</div>`;
          h += `<div class="asset"><button data-i="hab" data-p="${esc(a.pack.id)}" data-u="${esc(a.pack.url || '')}">${esc(a.pack.name)}.hab</button><span class="legend">${esc(a.pack.furniName || a.pack.name)}${a.item && a.item.typeId != null ? ' · #' + esc(a.item.typeId) : ''}</span></div>`;
        }
        if (a.note && !a.pack) h += `<div class="note">${esc(a.note)}</div>`;
        if (a.error) h += `<div class="note">${esc(a.error)}</div>`;
      }
    }
    if (c.d) {
      const d = c.d, w = d.win, vis = (() => { try { return w.visible; } catch { return null; } })();
      h += `<div class="sec">Window</div><table>${tr('type', `${esc(d.type)} <span class="legend">(${esc(d.typeId)})</span>`)}${tr('name', d.name ? esc(d.name) : '<i>(no name)</i>')}${tr('id', d.id ? esc(d.id) : '')}${tr('caption', d.caption ? esc(d.caption) : '')}${tr('tags', d.tags && d.tags.length ? esc(d.tags.join(', ')) : '')}${tr('bounds', `${Math.round(d.rect.x)}, ${Math.round(d.rect.y)} · ${Math.round(d.rect.width)}×${Math.round(d.rect.height)} (stage px)`)}${tr('visible', String(vis))}${tr('children', String(d.children))}${tr('layer', c.h ? String(c.h.layer) : '')}${tr('toString', d.str ? esc(d.str) : '')}</table>`;
      h += `<div class="sec">Path</div><div class="path">${d.path.slice().reverse().map((p, i, a) => `<span data-up="${a.length - 1 - i}" title="Inspect this parent">${esc(p.name || p.type)}</span>`).join(' › ')} › <b>${esc(d.name || d.type)}</b></div>`;
      const lay = (globalThis.__habboHook && __habboHook.layoutXmlOf && __habboHook.layoutXmlOf(w)) || (DBG.layoutXmlOf && DBG.layoutXmlOf(w));
      h += `<div class="acts"><button data-i="cp" data-v="${esc(d.name)}"${d.name ? '' : ' disabled'}>Copy name</button><button data-i="cp" data-v="${esc(d.id)}"${d.id ? '' : ' disabled'}>Copy id</button><button data-i="vis">${vis ? 'Hide window' : 'Show window'}</button><button data-i="hl">Highlight</button>${d.path.length ? '<button data-up="0">Parent</button>' : ''}<button data-i="exp">Export</button><button data-i="expc">Copy</button>${lay && lay.xml ? '<button data-i="expxml">Export XML</button>' : ''}<button data-i="expall">Export all</button></div>`;
      const g = HX ? (HX.ready(buildKey()) ? HX.layoutFor(buildKey(), DBG.names(d)) : null) : [];
      h += '<div class="sec">Layout file</div>';
      if (g == null) h += '<div class="note">Indexing bundles… <button data-i="idx">Refresh</button></div>';
      else if (!g.length) h += `<div class="note">${DBG.names(d).length ? 'No layout XML contains these names' : 'This window and its parents have no names'}, so its layout file can't be traced (it may be built in code).</div>`;
      else h += '<div class="note">Best guess by matching name="…" of this window and its parents; not proof.</div>' + g.map((x, i) => `<div>${i === 0 ? '<b>best</b> ' : ''}${esc(x.name)} <span class="legend">${esc(x.bundle)} · ${x.matched.length}/${x.of} names (${esc(x.matched.slice(0, 4).join(', '))})</span> <br><button data-i="lay" data-b="${esc(x.bundle)}" data-n="${esc(x.name)}" data-l="${x.line}">Open layout in .hab editor</button></div>`).join('');
    }
    if (!h) h = '<div class="empty">Nothing inspected.</div>';
    el.innerHTML = h;
  }
  $('insp').addEventListener('click', async ev => {
    const t = ev.target.closest('[data-i],[data-up]'); if (!t || !inspCur) return; const d = inspCur.d;
    if (t.dataset.up != null && d) { const p = d.path[+t.dataset.up]; if (p) { inspCur = { d: DBG.describe(p.win), h: inspCur.h }; renderInsp(); dbg && dbg.flash(p.win); } return; }
    const a = t.dataset.i;
    if (a === 'cp') copy(t.dataset.v, 'value');
    else if (a === 'vis' && d) { try { d.win.visible = !d.win.visible; } catch (e) { toast('Could not change visibility: ' + e.message); } inspCur.d = DBG.describe(d.win); renderInsp(); }
    else if (a === 'hl' && d) dbg && dbg.flash(d.win, 4000);
    else if (a === 'idx') { if (HX) { await HX.ensure(buildKey()).catch(() => {}); renderInsp(); } }
    else if (a === 'lay') { setTab('hab'); habInit(); const ok = await habOpenFile(t.dataset.b, t.dataset.n, +t.dataset.l || 0); if (ok) toast(`Opened ${t.dataset.n} at line ${t.dataset.l}`); }
    else if (a === 'hab') { await habOpenPack(t.dataset.p, t.dataset.u || undefined); }
    else if (a === 'rpk') { S.q = 'int:' + t.dataset.v; $('q').value = S.q; persist(); refilter(); setTab('log'); }
    else if (a === 'exp' || a === 'expc' || a === 'expxml' || a === 'expall') inspExport(a);
  });

  // ---------- go ----------
  for (const e of H.log) { summarise(e); S.entries.push(e); if (match(e)) S.filtered.push(e); }
  S.total = S.entries.length;
  H.subscribe(ingest);
  refreshBuild();
  S.inited = true; if (S.min) { S.full = { w: ui.w || 860, h: ui.h || 640 }; panel.classList.add('min'); $('cptb').title = 'Expand'; }
  if (S.tab && S.tab !== 'log') setTab(S.tab);
  function welcomeIfFirst() {
    if (lsGet('habboHook.welcomed', false)) return;
    lsSet('habboHook.welcomed', true);
    const mtKey = esc(keyLabel(keys.mt)), exKey = esc(keyLabel(keys.ex));
    const w = makeWindow({ title: 'Welcome', key: 'welcome', width: 420, height: 400, minWidth: 300, minHeight: 260, popOut: false, cls: 'welc' });
    w.body.innerHTML =
      `<div class="welc-scroll">` +
        `<h1>Welcome to Habbo Hook</h1>` +
        `<p>Mod tools for the Habbo HTML5 client - packets, composer, plugins, and Habbo-styled editors.</p>` +
        `<h2>Keybinds</h2>` +
        `<p class="note">Click the game first so keys reach Hook. Change these anytime in Mod Tools → Settings.</p>` +
        `<p class="bullet">·&nbsp;<b>${mtKey}</b> - Mod Tools</p>` +
        `<p class="bullet">·&nbsp;<b>${exKey}</b> - Explorer</p>` +
        `<h2>Launch</h2>` +
        `<p>In Settings you can set <b>Always Scripter</b> so you are not asked to choose each time the game loads.</p>` +
        `<h2>Quick tips</h2>` +
        `<p class="bullet">·&nbsp;Mod Tools opens by default so you can find Settings. Close it with <b>x</b>; reopen with the keybind or the small dock (top-left).</p>` +
        `<p class="bullet">·&nbsp;Rather use keybinds only? Turn off <b>Show reopen dock</b> under Settings → Mod Tools.</p>` +
        `<p class="bullet">·&nbsp;In chat: <b>:hookallow</b> allows plugin sending, <b>:hookstop</b> stops it.</p>` +
        `<p class="bullet">·&nbsp;Double-click a window title bar to shrink it to a pill; double-click again to restore.</p>` +
      `</div>` +
      `<div class="welc-acts"><button type="button" class="go welc-ok">Got it</button></div>`;
    const ok = w.body.querySelector('.welc-ok');
    if (ok) ok.onclick = () => w.close();
    w.onClose(() => { try { w.destroy(); } catch {} });
    w.show();
    requestAnimationFrame(() => {
      const r = w.el.getBoundingClientRect();
      w.el.style.left = Math.max(8, Math.round((innerWidth - r.width) / 2)) + 'px';
      w.el.style.top = Math.max(8, Math.round((innerHeight - r.height) / 2) - 24) + 'px';
      clampBox(w.el);
    });
  }
  const PATCH_NOTES_URL = 'https://raw.githubusercontent.com/Femq/habbo-hook/main/patch_notes.json';
  let patchNotesRequestId = 0;
  function fetchPatchNotesFrom(url) {
    const rid = 'pn' + (++patchNotesRequestId);
    return new Promise((resolve, reject) => {
      let sent = false;
      const finish = () => { clearTimeout(timer); removeEventListener('message', onMessage); };
      const timer = setTimeout(() => { finish(); reject(new Error('request timed out')); }, 10000);
      const onMessage = ev => {
        const m = ev.data;
        if (ev.source !== window || !m || m.__hkpop !== 1 || m.to !== 'page') return;
        if (m.op === 'bridge' && !sent) {
          sent = true;
          window.postMessage({ __hkpop: 1, to: 'bridge', op: 'fetch', rid, url, as: 'bytes' }, location.origin);
          return;
        }
        if (m.op !== 'fetched' || m.rid !== rid) return;
        finish();
        if (!m.ok) { reject(new Error(m.error || 'HTTP ' + (m.status || 0))); return; }
        if (typeof m.data !== 'string') { reject(new Error('invalid response')); return; }
        try {
          const binary = atob(m.data);
          const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
          resolve(new TextDecoder().decode(bytes));
        } catch (e) { reject(new Error('invalid response encoding: ' + String(e && e.message || e))); }
      };
      addEventListener('message', onMessage);
      window.postMessage({ __hkpop: 1, to: 'bridge', op: 'ping' }, location.origin);
    });
  }
  async function fetchPatchNotes(version) {
    let remoteError = null;
    try {
      const text = await fetchPatchNotesFrom(PATCH_NOTES_URL);
      const catalog = JSON.parse(text);
      if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) throw new Error('invalid patch notes catalog');
      if (Object.prototype.hasOwnProperty.call(catalog, version)) return catalog[version];
    } catch (e) { remoteError = e; }
    try {
      const text = await fetchPatchNotesFrom('ext:///patch_notes.json');
      const catalog = JSON.parse(text);
      if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) throw new Error('invalid bundled patch notes catalog');
      return Object.prototype.hasOwnProperty.call(catalog, version) ? catalog[version] : null;
    } catch (e) {
      if (remoteError) throw new Error(`remote: ${remoteError.message}; bundled: ${e.message}`);
      throw e;
    }
  }
  async function patchNotesIfNew(onClose) {
    const version = String(H.extVersion || '');
    if (!version || lsGet('habboHook.patchNotesSeen', '') === version) return false;
    let notes;
    try {
      notes = await fetchPatchNotes(version);
      if (notes == null) return false;
      if (!Array.isArray(notes) || notes.length > 20 || notes.some(note => typeof note !== 'string' || !note.trim() || note.length > 500)) {
        throw new Error('invalid notes for version ' + version);
      }
      notes = notes.map(note => note.trim());
    } catch (e) {
      console.warn('[habbo-hook] unable to load patch notes:', String(e && e.message || e));
      return false;
    }
    if (!notes.length) return false;
    const w = makeWindow({ title: `What's new in Hook Packet Tools ${version}`, key: 'patch-notes-' + version, width: 440, height: 360, minWidth: 300, minHeight: 240, popOut: false, cls: 'welc' });
    w.body.innerHTML =
      `<div class="welc-scroll">` +
        `<h1>What's new in Hook Packet Tools ${esc(version)}</h1>` +
        `<p>Here are the changes in this update:</p>` +
        notes.map(note => `<p class="bullet">·&nbsp;${esc(note)}</p>`).join('') +
      `</div>` +
      `<div class="welc-acts"><button type="button" class="go welc-ok">Got it</button></div>`;
    const ok = w.body.querySelector('.welc-ok');
    if (ok) ok.onclick = () => w.close();
    lsSet('habboHook.patchNotesSeen', version);
    w.onClose(() => {
      try { w.destroy(); } catch {}
      if (onClose) onClose();
    });
    w.show();
    requestAnimationFrame(() => {
      const r = w.el.getBoundingClientRect();
      w.el.style.left = Math.max(8, Math.round((innerWidth - r.width) / 2)) + 'px';
      w.el.style.top = Math.max(8, Math.round((innerHeight - r.height) / 2) - 24) + 'px';
      clampBox(w.el);
    });
    return true;
  }
  function startWindows() {
    mtDockArmed = true;
    if (S.visible) setVisible(true); else flush();
    if (mtShown) setMt(true); else { syncMtDock(); }
    showKeys(); applyTheme(); applyHud(); applyToolVis();
    for (const t of POP_TABS) if (popGeom[t] && popGeom[t].on) popOut(t);
    patchNotesIfNew(welcomeIfFirst).then(shown => {
      if (!shown) welcomeIfFirst();
    }).catch(e => {
      console.warn('[habbo-hook] unable to display patch notes:', String(e && e.message || e));
      welcomeIfFirst();
    });
  }
  const launchMode = () => H.launch || 'scripter';
  if (launchMode() === 'normal' || launchMode() === 'skip') {
    mtDockArmed = false;
    panel.classList.remove('show');
    if (mtShown) { mtShown = false; $('mt').classList.remove('show'); }
    if (mtDock) mtDock.classList.remove('show');
  } else if (launchMode() === 'pending' && H.whenLaunch) {
    mtDockArmed = false;
    panel.classList.remove('show');
    if (mtShown) { mtShown = false; $('mt').classList.remove('show'); }
    if (mtDock) mtDock.classList.remove('show');
    H.whenLaunch.then(m => {
      if (m === 'scripter') {
        S.visible = !!ui.visible;
        const g = lsGet('habboHook.mt', {});
        mtShown = g.visible != null ? !!g.visible : true;
        startWindows();
      }
    });
  } else {
    startWindows();
  }
  globalThis.__habboHookUI = { host: Object.freeze({ makeWindow, showMenu, closeMenu, dialog, toast, download, fmtTime: t => fmtTime(t), root, bringFront }), composeDraft: (dir, expr) => { if (!S.visible) setVisible(true); if (S.min) setMin(false); openInComposer(dir, expr); }, debug: () => dbg, inspect, keys, fullReload, habOpenFile, habOpenPack, habOpenUrl, habMine, syncHudFromGame, HABBO_BLUE, pickerHex, get habState() { return habS; }, get imgEditor() { return habS.ed; }, get codeEditor() { return habS.ce; }, dialog, get dialogOpen() { return !!(dlgApi && dlgApi.open); }, popOut, dock, popped: isPopped, popWins: popWin, settings: () => SETTINGS, openSettings: () => { setMt(true); setSettingsOpen(true); }, applyHud, modTools: { show: () => setMt(true), hide: () => setMt(false), get visible() { return mtShown; } }, setMin, minimised: () => S.min, openTool, menuItems, showMenu, show: () => setVisible(true), hide: () => setVisible(false), toggle: () => setVisible(!S.visible), state: S, names: () => names, root, setTab, theme: themeState, applyTheme, habOpen, validateNow };
})();
