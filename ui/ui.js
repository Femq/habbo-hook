(() => {
  if (!location.pathname.startsWith('/client/')) return;
  if (/conversion-tracking/i.test(location.pathname)) return;
  if (globalThis.__habboHookUI) return;
  const H = globalThis.__habboHook, D = globalThis.__habboDecode, SUM = globalThis.__habboSummary || null;
  let MANUAL = null; try { MANUAL = H.claimManual ? H.claimManual() : null; } catch (e) { console.warn('[habbo-hook] manual send capability unavailable:', e.message); }
  const NOT_TRUSTED = 'Not sent: sending needs a real click on Send (scripts and plugins cannot send)';
  let NAMES = globalThis.__HABBO_NAMES || { build: '?', in: {}, out: {} };
  if (!H || !D) { console.debug('[habbo-hook] ui: hook/decode missing'); return; }

  let ROW = 24; const CAP = 5000;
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
    splitRatio: Number.isFinite(ui.splitRatio) ? Math.max(.25, Math.min(.75, ui.splitRatio)) : .55,
    antiSpam: ['none', 'low', 'medium', 'high', 'ultra'].includes(ui.antiSpam) ? ui.antiSpam : 'none',
    skipBigPackets: ui.skipBigPackets !== false,
    showTimestamp: ui.showTimestamp !== false,
    showPacketId: ui.showPacketId !== false,
    showPacketName: ui.showPacketName !== false,
    showStructure: ui.showStructure !== false,
    showExpression: ui.showExpression !== false,
    showHexdump: ui.showHexdump !== false,
    showRawHex: !!ui.showRawHex,
  };
  h24 = !!ui.h24; S.q = ui.q || ''; if (S.compact) ROW = 18;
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
.bar input[type=text]{flex:1 1 8em;min-width:0;max-width:100%}.bar input[type=search]{flex:1 1 16em;min-width:8em;max-width:100%}
.bar.filters{background:var(--bg3)}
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
.main{flex:1;display:grid;grid-template-columns:minmax(0,var(--list-fr,1.15fr)) 8px minmax(0,var(--detail-fr,.95fr));grid-template-rows:auto minmax(0,1fr);min-height:0;min-width:0}
.main>.hdr{grid-column:1/-1}
.splitter{position:relative;cursor:col-resize;touch-action:none;background:var(--bg2);border-left:1px solid var(--line2);border-right:1px solid var(--line2)}
.splitter::after{content:'';position:absolute;left:2px;top:50%;width:2px;height:32px;transform:translateY(-50%);background:var(--mut);box-shadow:2px 0 var(--mut)}
.splitter:hover,.splitter.dragging{background:var(--sel)}
.splitter:focus-visible{background:var(--sel);outline:2px solid var(--acc);outline-offset:-2px}
.main.is-resizing,.main.is-resizing *{cursor:col-resize!important}
.bar.filters{gap:5px}
.filter-label{color:var(--mut);font-weight:700;white-space:nowrap}
.bar.filters input[type=text]{flex:0 1 10em}
.logger-options{position:relative;display:flex;align-items:center;flex:none}
.logger-options-toggle::after{content:' ▾';color:var(--mut)}
.logger-options-toggle[aria-expanded="true"]{background:var(--sel)}
.logger-options-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:20;width:min(340px,85vw);padding:8px;background:var(--bg);border:1px solid var(--line);box-shadow:2px 2px 5px rgba(0,0,0,.2);display:none;flex-direction:column;gap:7px}
.logger-options.open .logger-options-menu{display:flex}
.logger-options-menu label{display:flex;align-items:center;gap:6px;min-width:0}
.logger-options-menu select{margin-left:auto}
.logger-options-menu .logger-options-title{font-weight:700;color:var(--mut);border-bottom:1px solid var(--line2);padding-bottom:3px}
.packet-raw-hex{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;font:11px/1.4 "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace}
.main .detail .sec{margin-top:8px}
.detail details{margin:6px 0;border:1px solid var(--line2);background:var(--bg)}
.detail details>summary{cursor:pointer;padding:4px 6px;font-weight:700;color:var(--mut);background:var(--bg2)}
.detail details>.st,.detail details>.sec,.detail details>pre{margin-left:6px;margin-right:6px}
@media(max-width:680px){
  .main{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(120px,1fr) minmax(140px,1.2fr)}
  .main>.hdr{grid-column:1}
  .splitter{display:none}
  .detail{border-left:0;border-top:1px solid var(--line)}
}
.hdr,.row{display:grid;grid-template-columns:var(--time-col,54px) 34px var(--id-col,42px) var(--name-col,minmax(0,140px)) 44px minmax(0,1fr);gap:6px;padding:0 8px;min-width:0}
.hdr>:nth-child(1),.row>:nth-child(1){grid-column:1}
.hdr>:nth-child(2),.row>:nth-child(2){grid-column:2}
.hdr>:nth-child(3),.row>:nth-child(3){grid-column:3}
.hdr>:nth-child(4),.row>:nth-child(4){grid-column:4}
.hdr>:nth-child(5),.row>:nth-child(5){grid-column:5}
.hdr>:nth-child(6),.row>:nth-child(6){grid-column:6}
.main.hide-time{--time-col:0px}.main.hide-id{--id-col:0px}.main.hide-name{--name-col:0px}
.main.hide-time .hdr>:nth-child(1),.main.hide-time .row>:nth-child(1),
.main.hide-id .hdr>:nth-child(3),.main.hide-id .row>:nth-child(3),
.main.hide-name .hdr>:nth-child(4),.main.hide-name .row>:nth-child(4){display:none}
.hdr{padding-top:2px;padding-bottom:2px;color:var(--mut);background:var(--bg2);border-bottom:1px solid var(--line);flex:none}
.list{position:relative;overflow:auto;min-height:0;min-width:0}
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
.field-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:2px 14px;margin:2px 0 6px}
.field-item{display:flex;align-items:baseline;gap:5px;min-width:0;padding:2px 0;border-bottom:1px solid var(--line2);line-height:1.35}
.field-key{flex:0 1 auto;max-width:45%;color:var(--out);font-weight:700;overflow-wrap:anywhere}
.field-value{flex:1 1 auto;min-width:0;font:11px "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace;overflow-wrap:anywhere;white-space:pre-wrap}
.field-value pre.pval{margin:2px 0;padding:6px 8px;max-height:220px;max-width:100%;overflow:auto;white-space:pre;background:var(--bg2);border:1px solid var(--line2);font:11px/1.4 "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace;user-select:text}
.field-item.gs .field-key{color:var(--mut)}
.field-item.gs .field-value{color:var(--ink);font-style:normal}
.field-more{grid-column:1/-1;color:var(--mut)}
.skip-note{padding:7px 8px;margin:4px 0;color:var(--mut);background:var(--bg2);border-left:3px solid var(--acc)}
.st{display:flex;gap:6px;align-items:flex-start;margin:4px 0;flex-wrap:wrap;min-width:0}.st input{width:170px;max-width:100%;min-width:0;flex:1 1 8em}
.legend{color:var(--mut);font-size:10px}
.num{text-align:right}.tm{color:var(--mut)}.sz{text-align:right;color:var(--mut);font-size:10px}
.panel.compact{--row:16px;font-size:11px}.panel.compact .row{font-size:11px}
.detail{min-height:0;min-width:0;overflow:auto;border-left:1px solid var(--line);background:var(--bg3);padding:6px 8px}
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
.hkst ul{list-style:none;margin:3px 0 4px;padding:0}.hkst .hkwarn{margin:3px 0;font-weight:700}.hkst li{display:grid;grid-template-columns:12px minmax(0,1fr);column-gap:4px;min-width:0}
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
.c-intro{display:flex;flex-direction:column;gap:2px}
.c-intro strong{font-size:13px}
.c-head-row{align-items:center}
.c-head-row>label{font-weight:700;white-space:nowrap}
.c-head-info{flex:1 1 14em}
.c-help{border:1px solid var(--line2);background:var(--bg3);padding:4px 7px;font-size:11px}
.c-help summary{cursor:pointer;font-weight:700;color:var(--mut)}
.c-help p{margin:5px 0 2px}
.c-help code{font:11px "IBM Plex Mono","Ubuntu Mono",ui-monospace,monospace;background:var(--bg);padding:1px 3px}
.c-bottom{display:flex;flex-direction:column;gap:5px;padding:7px;background:var(--bg2);border:1px solid var(--line2)}
.composer-risk{padding:6px 8px;border:1px solid #b8954a;border-left:4px solid #8a6a14;background:#ead3a0;color:#3b2f22;font-weight:700}
.c-actions{align-items:center;margin:0}
.c-actions .sp{flex:1 1 auto}
.c-more summary .c-cnt{font-weight:400}
.c-more textarea{min-height:52px;margin-top:5px}
.c-more input[type=number]{width:5.5em}
.c-list{display:flex;flex-direction:column;gap:2px;margin:5px 0;max-height:190px;overflow:auto}
.c-list .empty{color:var(--mut);padding:2px}
.c-row{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding:2px 4px;background:var(--bg);border:1px solid var(--line2)}
.c-row .cx{flex:1 1 140px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:"IBM Plex Mono","Ubuntu Mono",ui-monospace,monospace}
.c-row .ctm{color:var(--mut)}
.c-row button{padding:0 6px}
.c-row input[type=text]{flex:1 1 120px;min-width:0}
.c-row input.bad{outline:1px solid #b33}
.c-row .hits{color:var(--mut);min-width:3em;text-align:right}
.tab .bdg.rulebdg{background:#a33}
.ft .rules-on{color:#fff;background:#a33;padding:0 5px}
.frm{display:grid;grid-template-columns:minmax(0,180px) minmax(0,70px) minmax(0,1fr);gap:3px 6px;align-items:center;min-width:0}
.frm label{min-width:0;overflow-wrap:anywhere}
.frm input,.frm select{width:100%}
.val{padding:4px 6px;border:1px solid var(--line);background:var(--bg3);min-height:22px}
.val .e{color:var(--bad)}.val .w{color:#8a6a14}.val .ok{color:var(--ok);font-weight:700}
.val.invalid{border-left:3px solid var(--bad)}.val.valid{border-left:3px solid var(--ok)}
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
.hab .pks-card{border:1px solid var(--line2);background:var(--bg3);padding:8px 6px 6px;cursor:pointer;text-align:center;min-width:0;border-radius:2px;content-visibility:auto;contain-intrinsic-size:auto 96px}
.hab .pks-card:hover{background:var(--hov);border-color:var(--line)}
.hab .pks-card:focus{outline:2px solid var(--acc);outline-offset:1px}
.hab .pks-ico{width:48px;height:48px;object-fit:contain;image-rendering:pixelated;display:block;margin:0 auto 6px;background:repeating-conic-gradient(#ececec 0 25%,#fff 0 50%) 0 0/8px 8px;border:1px solid var(--line2)}
.hab .pks-ph{width:48px;height:48px;margin:0 auto 6px;display:flex;align-items:center;justify-content:center;font:bold 11px/1 Verdana,sans-serif;color:var(--mut);background:var(--bg2);border:1px solid var(--line2);text-transform:uppercase}
.hab .pks-nm{font-size:11px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hab .pks-sub{font-size:10px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px}
.hab .pks-empty{padding:18px 12px;color:var(--mut);text-align:center}
.hab .pkhit{display:flex;align-items:center;gap:6px;padding:3px 8px;content-visibility:auto;contain-intrinsic-size:auto 38px}
.hab .pkhit .pks-ico,.hab .pkhit .pks-ph{width:32px;height:32px;margin:0;flex:none;font-size:9px}
.hab .pkhit .pkhit-t{font-weight:700;overflow:hidden;text-overflow:ellipsis}
.hab .pkhit .legend{flex:none}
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
.hab .palhex{width:6.2em;min-width:6.2em;padding:2px 4px;font:10px "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace}
.hab .pvzoom{display:inline-flex;align-items:center;gap:3px}
.hab .pvzoom button{width:24px;height:23px;padding:2px;display:inline-flex;align-items:center;justify-content:center}
.hab .pvzoom svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.hab .pvzoom select{min-width:4.2em}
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
.insp-edit{display:flex;flex-direction:column;gap:5px;padding:6px 8px;margin:4px 0 6px;background:var(--bg2);border:1px solid var(--line2)}
.insp-edit-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.insp-edit label{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--mut)}
.insp-edit input[type=number]{width:62px;padding:1px 4px;font-size:11px}
.insp-edit label.insp-cap{flex:1;min-width:160px}
.insp-edit label.insp-cap input[type=text]{flex:1;min-width:0;padding:1px 5px;font-size:11px}
.insp-lay{padding:5px 7px;margin:4px 0;background:var(--bg3);border:1px solid var(--line2);display:flex;flex-direction:column;gap:4px}
.insp-lay-top{display:flex;flex-wrap:wrap;align-items:center;gap:5px}
.insp-lay-acts{display:flex;flex-wrap:wrap;align-items:center;gap:5px}
.insp-tag{font-size:10px;padding:0 5px;border:1px solid var(--line2);background:var(--bg2);color:var(--ink);font-weight:700}
.insp-tag.best{border-color:var(--acc);color:var(--acc)}
.insp-tag.anc{cursor:pointer;text-decoration:underline dotted}
.insp-sub{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);margin:7px 0 2px}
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
#setPresets button,#setWinStyles button,.wsp-list button{min-width:0}
#setPresets button.on,#setWinStyles button.on,.wsp-list button.on{outline:2px solid var(--acc);outline-offset:-2px}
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
.welc-acts{display:flex;justify-content:flex-end;align-items:center;flex:none;gap:6px;flex-wrap:wrap}
.pn-pos{font-size:10px;color:var(--mut);margin-right:auto}.pn-new{color:var(--acc);font-weight:700}
.wsp-list{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 8px}
.panel.wsx .pwbody{padding:8px;gap:6px;overflow:auto}
.wsx-pane{display:flex;flex-direction:column;gap:6px;padding:6px 2px 2px}
.wsx-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.wsx table{width:100%;border-collapse:collapse}.wsx td{padding:3px 6px;border-bottom:1px solid var(--line2)}.wsx tr.on td{background:var(--sel)}
.wsx label{display:flex;gap:6px;align-items:center}
.wsx .wsx-act{text-align:right;white-space:nowrap}.wsx .setsec{margin:4px 6px}
#p-studio{gap:0;overflow:hidden}
.st-bar{gap:6px}
.st-stat{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--mut);padding:0 2px}
.st-ind{width:7px;height:7px;border-radius:50%;background:var(--mut);opacity:.55;display:inline-block}
.st-stat.on{color:var(--ok);font-weight:700}.st-stat.on .st-ind{background:var(--ok);opacity:1;box-shadow:0 0 0 2px rgba(44,110,44,.22)}
.st-stat.err{color:var(--bad);font-weight:700}.st-stat.err .st-ind{background:var(--bad);opacity:1}
.st-dot{display:none;width:6px;height:6px;border-radius:50%;background:var(--ok);margin-left:5px;vertical-align:middle}.st-dot.on{display:inline-block}
.st-ed{flex:1;min-height:0;display:flex;background:#1b1f27;overflow:hidden;border-bottom:1px solid #0e1117;font:12px/18px "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace;font-variant-ligatures:none}
.st-gut-wrap{flex:none;min-width:40px;background:#151820;border-right:1px solid #262c38;overflow:hidden;user-select:none}
.st-gut{padding:8px 0;will-change:transform}
.st-ln{height:18px;padding:0 8px 0 6px;text-align:right;color:#5c677d;font-variant-numeric:tabular-nums;position:relative}
.st-ln.act{color:#c9d4e3}
.st-ln.err{color:#ff7b7b;font-weight:700;background:rgba(239,68,68,.18)}
.st-ln.err::before{content:"";position:absolute;left:3px;top:6px;width:5px;height:5px;border-radius:50%;background:#ef4444}
.st-code-wrap{position:relative;flex:1;min-width:0;overflow:hidden;background:#1b1f27}
.st-bands{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.st-band{position:absolute;left:0;right:0;top:0;height:18px;will-change:transform}
.st-band.act{background:rgba(148,163,184,.07)}
.st-band.err{display:none;background:rgba(239,68,68,.19);box-shadow:inset 2px 0 0 #ef4444}
.st-hl{position:absolute;inset:0;margin:0;padding:8px 10px;border:0;background:none;overflow:hidden;pointer-events:none;white-space:pre;overflow-wrap:normal;word-break:normal;font:inherit;color:#d8dee9;tab-size:2;user-select:none}
.st-hl>code{display:block;font:inherit;white-space:pre;will-change:transform}
.st-hl .js-meta{color:#2dd4bf;font-weight:700}.st-hl .js-mval{color:#7dd3fc}.st-hl .js-cm{color:#6b7a90;font-style:italic}
.st-hl .js-str{color:#a3e686}.st-hl .js-re{color:#f472b6}.st-hl .js-num{color:#f59e6c}.st-hl .js-kw{color:#c084fc}
.st-hl .js-lit{color:#fb7185}.st-hl .js-api{color:#60a5fa}.st-hl .js-fn{color:#fbbf24}.st-hl .js-punc{color:#94a3b8}
.st-ta{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:8px 10px;border:0;outline:0;resize:none;background:transparent;color:transparent;caret-color:#f8fafc;font:inherit;white-space:pre;overflow-wrap:normal;word-break:normal;overflow:auto;tab-size:2}
.st-ta:focus{outline:0}.st-ta::selection{background:rgba(96,165,250,.32);color:transparent}.st-ta::placeholder{color:#5c677d}
.st-diag{flex:none;height:24px;display:flex;align-items:center;gap:6px;padding:0 9px;background:#13161d;border-bottom:1px solid var(--line);font:11px/1 "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace;color:#94a3b8}
.st-diag-dot{width:7px;height:7px;border-radius:50%;flex:none;background:#22c55e}
.st-diag.ok .st-diag-dot{background:#22c55e}.st-diag.ok .st-diag-msg{color:#86efac}
.st-diag.warn .st-diag-dot{background:#f59e0b}.st-diag.warn .st-diag-msg{color:#fcd34d}
.st-diag.err .st-diag-dot{background:#ef4444;box-shadow:0 0 0 2px rgba(239,68,68,.28)}.st-diag.err .st-diag-msg{color:#fca5a5;font-weight:700}
.st-diag-msg{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.st-diag-msg.jump{cursor:pointer}.st-diag-msg.jump:hover{text-decoration:underline}
.st-diag-pos{flex:none;color:#7c8aa0;font-variant-numeric:tabular-nums}
.st-ed.st-plain{background:var(--field);border-bottom:1px solid var(--line);font:11px/16px "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace}
.st-ed.st-plain .st-gut-wrap,.st-ed.st-plain .st-bands,.st-ed.st-plain .st-hl{display:none}
.st-ed.st-plain + .st-diag{display:none}
.st-ed.st-plain .st-code-wrap{background:var(--field)}
.st-ed.st-plain .st-ta{padding:6px 8px;background:var(--field);color:var(--ink);caret-color:var(--ink);font:11px/16px "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace}
.st-ed.st-plain .st-ta::selection{background:Highlight;color:HighlightText}
.st-ed.st-plain .st-ta::placeholder{color:var(--mut)}
.st-con{flex:none;height:106px;min-height:76px;display:flex;flex-direction:column;background:var(--bg3)}
.st-con-hd{flex:none;display:flex;align-items:center;gap:6px;padding:2px 8px;border-bottom:1px solid var(--line2);background:var(--bg2);font-size:11px;color:var(--mut)}
.st-con-hd button{padding:1px 6px;font-size:10px}
.st-log{flex:1;min-height:0;overflow:auto;padding:4px 8px;font:11px/15px "IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace;user-select:text;-webkit-user-select:text}
.st-log *{user-select:text;-webkit-user-select:text}
.st-row{white-space:pre-wrap;word-break:break-word;margin:0 0 2px}.st-tm{color:var(--mut);margin-right:6px}
.st-row.log{color:var(--ink)}.st-row.warn{color:var(--out)}.st-row.error{color:var(--bad)}.st-row.sys{color:var(--ok)}

/* Settings v2: category rail + one pane, no scrolling at default size */
.panel.set{width:560px;height:430px;max-width:min(100vw,760px)}
.setbody,.panel.set .body.setbody,.panel.habbo.set .body{padding:0;overflow:hidden;gap:0}
.sv2{flex:1;display:flex;min-height:0;min-width:0}
.sv2-rail{flex:0 0 132px;width:132px;display:flex;flex-direction:column;gap:2px;padding:8px 6px;background:var(--bg2);border-right:1px solid var(--line2);min-height:0;overflow:auto}
.sv2-nav{display:flex;align-items:center;gap:7px;width:100%;padding:5px 8px;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--ink);text-align:left;min-height:28px;position:relative;white-space:nowrap}
.sv2-nav:hover{background:var(--hov)}
.sv2-nav.on{background:var(--bg);border-color:var(--line2);font-weight:700;box-shadow:inset 3px 0 0 var(--acc)}
.sv2-nav.on .sv2-nav-i{color:var(--acc)}
.sv2-nav:focus-visible{outline:2px solid var(--acc);outline-offset:-2px}
.sv2-nav-i{flex:none;display:flex;color:var(--mut)}
.sv2-nav-i svg{display:block}
.sv2-nav-t{min-width:0;overflow:hidden;text-overflow:ellipsis}
.sv2-grow{flex:1 1 auto}
.sv2-foot{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:2px 5px;padding:6px 4px 0;margin-top:6px;border-top:1px solid var(--line2);font-size:10px;line-height:1.3}
.sv2-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--mut);box-shadow:0 0 0 2px rgba(128,128,128,.18)}
.sv2-dot.ok{background:var(--ok);box-shadow:0 0 0 2px rgba(44,110,44,.18)}
.sv2-dot.warn{background:var(--out)}
.sv2-dot.bad{background:var(--bad)}
.sv2-foot-t{display:flex;align-items:center;gap:5px;min-width:0;flex-wrap:wrap}
.sv2-ver{font-weight:700}
.sv2-foot .hkchip{font-size:9px;line-height:14px;padding:0 4px}
.sv2-foot-s{flex-basis:100%;display:flex;flex-wrap:wrap;gap:0 5px;color:var(--mut);padding-left:13px;min-width:0}
.sv2-foot .hkhotel::before{content:"· ";}
.sv2-foot .hkbuild,.sv2-foot .hkhotel{font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.sv2-main{flex:1;min-width:0;min-height:0;overflow:auto;background:var(--bg3)}
.sv2-pane{display:none;flex-direction:column;gap:6px;padding:10px 12px 8px;min-width:0}
.sv2-pane.show{display:flex}
.sv2-title{font-size:14px;font-weight:700;line-height:1.2;margin:0 0 2px}
.sv2-sub{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--mut);margin:4px 0 -2px 2px}
.sv2-card{border:1px solid var(--line2);border-radius:6px;background:var(--bg);min-width:0;overflow:hidden}
.sv2-card.sv2-danger{border-color:var(--bad);margin-top:6px}
.sv2-card.sv2-danger .sv2-lab b{color:var(--bad)}
.sv2-row{display:flex;align-items:center;gap:10px;padding:7px 10px;min-width:0;border-top:1px solid var(--line2)}
.sv2-card>.sv2-row:first-child,.sv2-grid2>.sv2-row{border-top:0}
.sv2-row.sv2-end{justify-content:flex-end;padding:6px 10px;background:var(--bg3)}
.sv2-lab{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.sv2-lab b{font-weight:700;overflow-wrap:anywhere}
.sv2-lab small{font-size:10px;color:var(--mut);overflow-wrap:anywhere}
.sv2-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.sv2-grid2>.sv2-row:nth-child(2){border-left:1px solid var(--line2)}
.sv2-grid2>.sv2-row:nth-child(3){grid-column:1/-1;border-top:1px solid var(--line2)}
.sv2-seg{flex:none;display:inline-flex;border:1px solid var(--line);border-radius:4px;overflow:hidden;background:var(--bg)}
.sv2-seg label{position:relative;display:inline-flex;align-items:center;padding:3px 10px;font-size:11px;color:var(--mut);cursor:pointer;border-left:1px solid var(--line2);white-space:nowrap}
.sv2-seg label:first-child{border-left:0}
.sv2-seg label:hover{background:var(--hov);color:var(--ink)}
.sv2-seg input{position:absolute;opacity:0;width:1px;height:1px;margin:0;pointer-events:none}
.sv2-seg label:has(input:checked){background:var(--acc);color:var(--bg);font-weight:700}
.sv2-seg label:has(input:focus-visible){outline:2px solid var(--acc);outline-offset:-2px}
.sv2-tog{cursor:pointer}
.sv2-tog input{position:absolute;opacity:0;width:1px;height:1px;margin:0;pointer-events:none}
.sv2-sw{flex:none;position:relative;width:34px;height:18px;border-radius:10px;border:1px solid var(--line);background:var(--bg2);transition:background .15s}
.sv2-sw::after{content:'';position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:var(--mut);transition:left .15s,background .15s}
.sv2-tog input:checked+.sv2-sw{background:var(--acc);border-color:var(--acc)}
.sv2-tog input:checked+.sv2-sw::after{left:18px;background:var(--bg)}
.sv2-tog input:focus-visible+.sv2-sw{outline:2px solid var(--acc);outline-offset:2px}
.sv2-tog:hover .sv2-sw{filter:brightness(.97)}
.panel.set .keyb{font:bold 11px/16px "IBM Plex Mono","Ubuntu Mono",Consolas,monospace;padding:2px 8px;min-width:120px;border-radius:4px;background:var(--bg2);box-shadow:0 2px 0 var(--line2)}
.panel.set .keyb:hover{background:var(--hov)}
.sv2-tiles{display:none;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.sv2-tiles.sv2-has{display:grid}
.sv2-tiles>span{display:none}
.sv2-tiles button{position:relative;display:flex;flex-direction:column;align-items:stretch;gap:3px;padding:4px;border:1px solid var(--line2);border-radius:5px;background:var(--bg);min-height:0;font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sv2-tiles button::before{content:'';display:block;height:30px;border:1px solid var(--line);border-radius:3px;background:var(--bg) linear-gradient(var(--bg2),var(--bg2)) 0 0/100% 9px no-repeat;box-shadow:inset 0 -22px 0 0 transparent}
.sv2-tiles button[data-ws=plain]::before{background:#fff linear-gradient(#418db0,#418db0) 0 0/100% 9px no-repeat;border-color:#bbb}
.sv2-tiles button[data-ws=modern]::before{background:#0e3f52 linear-gradient(#418db0,#418db0) 0 0/100% 9px no-repeat;border-color:#376275}
.sv2-tiles button[data-ws=clean]::before{background:#f6f6f6 linear-gradient(#e4e4e4,#e4e4e4) 0 0/100% 9px no-repeat;border-color:#c9c9c9;border-radius:5px}
.sv2-tiles button[data-ws=dark]::before{background:#2a2722 linear-gradient(#3a3630,#3a3630) 0 0/100% 9px no-repeat;border-color:#000}
.sv2-tiles button[data-ws=leaderboard]::before{background:#fff linear-gradient(#b8860b,#b8860b) 0 0/100% 9px no-repeat;border:2px solid #8a6a14}
.sv2-tiles button:hover{border-color:var(--acc);background:var(--hov)}
.sv2-tiles button.on{border-color:var(--acc);box-shadow:inset 0 0 0 1px var(--acc);background:var(--sel);font-weight:700}
@keyframes sv2WsPulse{0%,100%{opacity:1}50%{opacity:.5}}
.sv2-tiles button.loading,.wsp-list button.loading,.sv2-lbvars button.loading{animation:sv2WsPulse 1s ease-in-out infinite;cursor:progress}
.sv2-tiles button.loading::after{content:'Building...';position:absolute;top:11px;left:6px;right:6px;text-align:center;font-size:9px;font-weight:700;line-height:16px;color:#fff;background:rgba(0,0,0,.55);border-radius:3px;text-shadow:0 1px 1px rgba(0,0,0,.8);pointer-events:none}
.sv2-pane.sv2-lb .sv2-tiles button.loading::after{top:4px;line-height:14px}
.sv2-ws-status{display:flex;align-items:center;gap:6px;font-size:10px;color:var(--mut);padding:2px 2px 0;min-height:14px}
.sv2-ws-status[hidden]{display:none}
.sv2-ws-status::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--acc,#418db0);animation:sv2WsPulse .9s ease-in-out infinite;flex:none}
.sv2-presets{display:flex;flex-wrap:wrap;gap:5px}
.sv2-presets button{display:inline-flex;align-items:center;gap:5px;padding:2px 8px 2px 5px;border-radius:11px;font-size:11px;min-height:22px}
.sv2-presets button::before{content:'';flex:none;width:12px;height:12px;border-radius:50%;border:1px solid var(--line);background:var(--pc,#418db0)}
.sv2-presets button[data-pr=sunset]{--pc:#c45c2c}.sv2-presets button[data-pr=pink]{--pc:#c44b8a}.sv2-presets button[data-pr=green]{--pc:#3d8f4a}
.sv2-presets button[data-pr=gold]{--pc:#b8860b}.sv2-presets button[data-pr=purple]{--pc:#6b4ea3}.sv2-presets button[data-pr=mono]{--pc:#555}
.sv2-presets button.on{border-color:var(--acc);box-shadow:inset 0 0 0 1px var(--acc);background:var(--sel);font-weight:700}
.sv2-custom{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:11px;font-size:11px;border:1px solid var(--acc);box-shadow:inset 0 0 0 1px var(--acc);background:var(--sel);font-weight:700}
.sv2-custom::before{content:'';width:12px;height:12px;border-radius:50%;border:1px solid var(--line);background:var(--pc,#418db0)}
.sv2-cols{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.sv2-col{display:flex;align-items:center;gap:5px;padding:4px 5px;border:1px solid var(--line2);border-radius:5px;background:var(--bg);min-width:0;cursor:pointer}
.sv2-col:hover{border-color:var(--acc)}
.sv2-col input[type=color]{flex:none;width:22px;height:22px;padding:0;border:1px solid var(--line);border-radius:3px;background:transparent;cursor:pointer}
.sv2-col span{display:flex;flex-direction:column;min-width:0;line-height:1.2}
.sv2-col b{font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sv2-col em{font:9px/1.2 "IBM Plex Mono",Consolas,monospace;color:var(--mut);font-style:normal}
.sv2-status{padding:7px 10px;border:1px solid var(--line2);border-radius:6px;background:var(--bg)}
.sv2-status .kv{grid-template-columns:auto minmax(0,1fr);row-gap:3px}
.sv2-actions{display:flex;flex-wrap:wrap;gap:6px}
.sv2-actions.sv2-end{justify-content:flex-end;margin-top:2px}
.panel.set .setreset{font-size:11px;margin-top:0}
.panel.set [data-reset=all],.panel.set [data-reset=clientui]{color:var(--bad);border-color:var(--bad)}
.panel.set [data-reset=all]:hover,.panel.set [data-reset=clientui]:hover{background:var(--bad);color:var(--bg)}
.panel.set [data-reset=all].confirm{background:var(--bad);color:var(--bg);font-weight:700}
.panel.set button{border-radius:4px}
@media (max-width:0px){}

/* Settings sidebar icons from the client's own asset libs (SVG stays as fallback) */
.sv2-nav-i{width:16px;height:16px;align-items:center;justify-content:center}
.sv2-nav-i img.sv2-bico{display:block;max-width:16px;max-height:16px;width:auto;height:auto;image-rendering:pixelated}
.sv2-nav-i.sv2-hasimg svg{display:none}
/* Leaderboard colour picker (Appearance, only while the Leaderboard window style is selected) */
.sv2-lbsub,.sv2-lbsub[hidden],.sv2-lbvars[hidden]{display:none}
.sv2-lbvars{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}
.sv2-lbvars button{display:inline-flex;align-items:center;justify-content:flex-start;gap:5px;padding:2px 6px;min-height:20px;font-size:10px;border-radius:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.sv2-lbvars button i{flex:none;width:11px;height:11px;border-radius:50%;border:1px solid var(--line);display:inline-block}
.sv2-lbvars button.on{border-color:var(--acc);box-shadow:inset 0 0 0 1px var(--acc);background:var(--sel);font-weight:700}
.sv2-pane.sv2-lb{gap:3px;padding-top:7px;padding-bottom:5px}
.sv2-pane.sv2-lb .sv2-presets{gap:4px}
.sv2-pane.sv2-lb .sv2-card .sv2-row{padding-top:5px;padding-bottom:5px}
.sv2-pane.sv2-lb .sv2-card .sv2-row.sv2-end{padding-top:4px;padding-bottom:4px}
.sv2-pane.sv2-lb .sv2-tiles button::before{height:14px}
.sv2-pane.sv2-lb .sv2-tiles{gap:4px}
/* Explorer v2 overhaul */
#panel{--row:24px}
#panel.compact{--row:18px;font-size:11px}
#panel .hd{padding:6px 10px;gap:8px}
#panel .hd .pill{border-radius:10px;font-size:10px;font-weight:700;padding:1px 7px;border:1px solid var(--line2);background:var(--bg);color:var(--mut)}

/* Tabs */
#panel .tabs{display:flex;align-items:center;gap:2px;padding:4px 10px 0;background:var(--bg2);border-bottom:1px solid var(--line2)}
#panel:not(.habbo) .tab{border:1px solid transparent;border-bottom:0;border-radius:5px 5px 0 0;background:transparent;padding:6px 12px;margin-bottom:-1px;color:var(--mut);font-weight:600;display:inline-flex;align-items:center;gap:5px;transition:background .12s,color .12s}
#panel:not(.habbo) .tab:hover{background:var(--hov);color:var(--ink)}
#panel:not(.habbo) .tab.sel{background:var(--bg);color:var(--ink);font-weight:700;border-color:var(--line2);box-shadow:inset 0 2px 0 var(--acc);padding-bottom:6px}
#panel.habbo .tab{display:inline-flex;align-items:center;gap:5px;padding-right:12px}
#panel .tab .bdg{margin-left:2px;padding:0 5px;border-radius:9px;font-size:9.5px;line-height:15px;font-weight:700;font-variant-numeric:tabular-nums}
#panel .exp-dot{width:7px;height:7px;border-radius:50%;background:var(--ok);box-shadow:0 0 0 2px color-mix(in srgb,var(--ok) 22%,transparent);flex:none;display:inline-block}
#panel .exp-dot.paused{background:#d97706;box-shadow:none;opacity:.75}
#panel .st-dot{margin-left:1px}

/* Unified toolbars */
#panel .bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--line2);background:var(--bg)}
#panel .bar.filters,#panel #p-hab .hbar2{padding:5px 10px;background:var(--bg3);gap:5px}
#panel .exp-sep{width:1px;height:16px;background:var(--line2);flex:none;margin:0 2px}
#panel button:not(.palsw){border-radius:4px;border-color:var(--line2);min-height:24px;padding:2px 9px;line-height:18px;font-weight:500;transition:background .1s,border-color .1s,filter .1s}
#panel button:not(.palsw):hover:not(:disabled){background:var(--hov);border-color:var(--mut)}
#panel button.on:not(.palsw){background:var(--sel);border-color:var(--acc);color:var(--ink);font-weight:700}
#panel:not(.habbo) button.go,#panel:not(.habbo) button.prom{background:var(--acc);color:#fff;border-color:var(--acc);outline:none}
#panel:not(.habbo) button.go:hover:not(:disabled),#panel:not(.habbo) button.prom:hover:not(:disabled){background:var(--acc);filter:brightness(1.1);border-color:var(--acc)}
#panel button.go,#panel button.prom{font-weight:700;outline:none}
#panel button.go:disabled,#panel button.prom:disabled{opacity:.42;filter:none}
/* Habbo-style windows (.panel.habbo): primary buttons keep the native Habbo button skin on rest / hover / active; only bold marks them. */
#panel.habbo .exp-seg button.on{background:var(--sel)!important;color:var(--ink)!important;box-shadow:none!important;font-weight:700}
#panel button.danger{color:var(--bad);border-color:color-mix(in srgb,var(--bad) 45%,var(--line2))}
#panel button.danger:hover:not(:disabled){background:color-mix(in srgb,var(--bad) 12%,var(--bg));border-color:var(--bad)}
#panel input[type=text],#panel input[type=search],#panel input[type=number],#panel input[type=password],#panel select{height:24px;border-radius:4px;border-color:var(--line2);padding:2px 7px}
#panel textarea:not(.st-ta){border-radius:4px;border-color:var(--line2);padding:6px 8px}
#panel input[type=text]:focus,#panel input[type=search]:focus,#panel input[type=number]:focus,#panel select:focus,#panel textarea:not(.st-ta):focus{outline:none;border-color:var(--acc);box-shadow:0 0 0 1px var(--acc)}

/* Toolbar pill toggles & segmented controls */
#panel .bar label.c,#panel .c-actions label.c{height:24px;padding:0 7px;border:1px solid var(--line2);border-radius:4px;background:var(--bg);color:var(--mut);align-items:center;gap:5px;font-size:11px;white-space:nowrap;transition:background .1s,border-color .1s,color .1s}
#panel .bar label.c:hover,#panel .c-actions label.c:hover{background:var(--hov);color:var(--ink)}
#panel .bar label.c:has(input:checked),#panel .c-actions label.c:has(input:checked){background:var(--sel);border-color:var(--acc);color:var(--ink);font-weight:600}
#panel .bar label.c input,#panel .c-actions label.c input{margin-top:0}
#panel .exp-seg{display:inline-flex;border:1px solid var(--line2);border-radius:5px;overflow:hidden;background:var(--bg2);flex:none}
#panel .exp-seg button{border:0!important;border-radius:0!important;box-shadow:none!important;background:transparent!important;color:var(--mut);padding:2px 9px;min-height:22px;height:22px;font-size:11px;font-weight:600;filter:none!important}
#panel .exp-seg button+button{border-left:1px solid var(--line2)!important}
#panel .exp-seg button:hover{background:var(--hov)!important;color:var(--ink)}
#panel .exp-seg button.on{background:var(--acc)!important;color:#fff!important;font-weight:700}
#panel .exp-seg input.exp-sr{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
#panel .filter-label{font-size:11px;font-weight:700;color:var(--mut)}
#panel .logger-options-menu{border-radius:6px;border-color:var(--line2);box-shadow:0 8px 24px rgba(0,0,0,.22);padding:10px}

/* Bottom status bar */
#panel .ft{padding:4px 10px;min-height:26px;align-items:center;font-size:11px;font-variant-numeric:tabular-nums;border-top:1px solid var(--line2);background:var(--bg2);color:var(--mut)}
#panel .toast{font-weight:600;color:var(--acc)}

/* Packets list & detail pane */
#panel .main{grid-template-columns:minmax(0,var(--list-fr,1.15fr)) 6px minmax(0,var(--detail-fr,.95fr))}
#panel .splitter{background:var(--bg2);border-left:1px solid var(--line2);border-right:1px solid var(--line2)}
#panel .splitter::after{left:1px;width:2px;height:28px;border-radius:2px;opacity:.55;box-shadow:none}
#panel .hdr{padding:5px 10px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);background:var(--bg2);border-bottom:1px solid var(--line2);grid-template-columns:var(--time-col,58px) 40px var(--id-col,48px) var(--name-col,minmax(0,150px)) 48px minmax(0,1fr);gap:8px}
#panel .row{grid-template-columns:var(--time-col,58px) 40px var(--id-col,48px) var(--name-col,minmax(0,150px)) 48px minmax(0,1fr);gap:8px;padding:0 10px;align-items:center;border-bottom:1px solid color-mix(in srgb,var(--line2) 38%,transparent)}
#panel .row:nth-child(even){background:color-mix(in srgb,var(--ink) 2.5%,transparent)}
#panel .row:hover{background:var(--hov)}
#panel .row.sel{background:var(--sel);outline:none;box-shadow:inset 3px 0 0 var(--acc)}
#panel .row .tm,#panel .row .num,#panel .row .sz{font:11px/1 'IBM Plex Mono','Ubuntu Mono',ui-monospace,Consolas,monospace;font-variant-numeric:tabular-nums}
#panel .row .tm,#panel .row .sz{color:var(--mut)}
#panel .row .num{text-align:right;color:var(--ink);font-weight:600}
#panel .row .sz{text-align:right}
#panel .row .nm{font-weight:700;color:var(--ink)}
#panel .row .sm{color:var(--ink);opacity:.82;font-weight:400}
#panel .row .sm.fb{color:var(--mut);opacity:1}
#panel .dirb{display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:16px;font:700 9.5px/1 Verdana,sans-serif;letter-spacing:.04em;padding:0 6px;border-radius:9px;border:1px solid transparent}
#panel .dirb.in{background:color-mix(in srgb,var(--in) 15%,transparent);border-color:color-mix(in srgb,var(--in) 45%,transparent);color:var(--in)}
#panel .dirb.out{background:color-mix(in srgb,var(--out) 15%,transparent);border-color:color-mix(in srgb,var(--out) 45%,transparent);color:var(--out)}
#panel .by{border-radius:8px;padding:0 5px;font-size:9.5px;font-weight:600}
#panel .detail{padding:10px 12px;background:var(--bg);display:flex;flex-direction:column;gap:8px;overflow:auto;min-height:0;min-width:0}
#panel .dtop{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;padding:8px 10px;background:var(--bg3);border:1px solid var(--line2);border-radius:6px}
#panel .dname{font-size:13px;font-weight:700;color:var(--ink)}
#panel .dmeta{display:inline-flex;flex-wrap:wrap;align-items:center;gap:5px;margin-left:auto;font-size:11px;color:var(--mut)}
#panel .dmeta>span{padding:1px 6px;border-radius:4px;background:var(--bg2);border:1px solid var(--line2);font-variant-numeric:tabular-nums}
#panel .dmeta b{color:var(--ink);font-family:'IBM Plex Mono',Consolas,monospace}
#panel .dsum{margin:0}
#panel .dsum-box{padding:7px 10px;border:1px solid var(--line2);border-left:3px solid var(--acc);border-radius:5px;background:var(--bg3);display:flex;flex-direction:column;gap:2px}
#panel .dsum-lab{font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--mut)}
#panel .dsum-box b{color:var(--ink)}
#panel .rn{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 8px;background:var(--bg3);border:1px solid var(--line2);border-radius:6px}
#panel .rn label{font-size:11px;font-weight:700;color:var(--mut)}
#panel .rn input{flex:1 1 68px;min-width:56px}
#panel .detail .sec{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);margin:4px 0 2px;display:flex;align-items:center;gap:6px}
#panel .src{font-size:9.5px;text-transform:none;letter-spacing:0;padding:1px 6px;border-radius:8px;font-weight:700;border:1px solid var(--line2);background:var(--bg2);color:var(--mut)}
#panel .src.g{color:var(--ok);border-color:color-mix(in srgb,var(--ok) 40%,transparent);background:color-mix(in srgb,var(--ok) 12%,transparent)}
#panel .src.a{color:#b87810;border-color:color-mix(in srgb,#b87810 40%,transparent);background:color-mix(in srgb,#b87810 12%,transparent)}
#panel .src.m{color:var(--acc);border-color:color-mix(in srgb,var(--acc) 40%,transparent);background:color-mix(in srgb,var(--acc) 12%,transparent)}
#panel .field-grid{padding:4px 8px;border:1px solid var(--line2);border-radius:6px;background:var(--bg3);margin:0}
#panel .field-item{padding:4px 0;border-bottom:1px solid color-mix(in srgb,var(--line2) 55%,transparent)}
#panel .field-item:last-child{border-bottom:0}
#panel .field-key{color:var(--out);font-size:11px}
#panel .detail details{border:1px solid var(--line2);border-radius:6px;overflow:hidden;background:var(--bg3);margin:0}
#panel .detail details>summary{padding:6px 10px;background:var(--bg2);font-size:11px;font-weight:700;color:var(--ink)}
#panel .detail details pre:not(.st-hl){background:var(--field);border:1px solid var(--line2);border-radius:4px;padding:6px 8px;margin:4px 8px 8px;font:11px/1.45 'IBM Plex Mono','Ubuntu Mono',ui-monospace,Consolas,monospace;overflow:auto}
#panel .detail details .st{display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding:8px 8px 4px;margin:0}
#panel .detail details .cp{padding:0 8px 6px}
#panel .detail details .sec{padding:4px 8px 0}
#panel .empty{color:var(--mut);padding:24px 16px;text-align:center;font-size:12px}

/* Composer tab */
#panel .cbox{padding:12px 14px;gap:10px;background:var(--bg)}
#panel .exp-card{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--line2);border-radius:6px;background:var(--bg3)}
#panel .exp-card-hd{display:flex;align-items:center;justify-content:space-between;gap:8px}
#panel .exp-card-t{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--mut)}
#panel .c-head-row{margin:0;gap:6px}
#panel .c-head-info{font-size:11px;color:var(--mut);padding:2px 7px;border-radius:4px;background:var(--bg2);border:1px solid var(--line2)}
#panel .frm{gap:5px 8px;padding-top:4px;border-top:1px solid var(--line2)}
#panel .frm:empty{display:none}
#panel .frm label{font-size:11px;font-weight:600;color:var(--ink)}
#panel .cbox textarea{min-height:76px;font:12px/1.45 'IBM Plex Mono','Ubuntu Mono',ui-monospace,Consolas,monospace}
#panel .c-help{border:1px solid var(--line2);border-radius:6px;background:var(--bg3);padding:6px 10px}
#panel .c-help summary{color:var(--ink);font-size:11px}
#panel .c-help p{margin:6px 0 2px;color:var(--mut);line-height:1.45}
#panel .c-help code{background:var(--bg2);border:1px solid var(--line2);border-radius:3px;padding:1px 4px;color:var(--ink)}
#panel .c-bottom{padding:10px 12px;border-radius:6px;border:1px solid var(--line2);background:var(--bg3);gap:8px}
#panel .val{border-radius:5px;border:1px solid var(--line2);background:var(--bg);padding:6px 9px;font-size:11.5px}
#panel .val.valid{border-left:3px solid var(--ok);background:color-mix(in srgb,var(--ok) 8%,var(--bg))}
#panel .val.invalid{border-left:3px solid var(--bad);background:color-mix(in srgb,var(--bad) 8%,var(--bg))}
#panel #cBytes{font:11px/1.35 'IBM Plex Mono',Consolas,monospace;color:var(--mut);overflow-wrap:anywhere}
#panel .composer-risk{padding:5px 9px;border-radius:5px;border:1px solid color-mix(in srgb,#c58b1e 45%,transparent);border-left:3px solid #c58b1e;background:color-mix(in srgb,#c58b1e 14%,var(--bg));color:var(--ink);font-size:11px;font-weight:600}
#panel .c-row{border-radius:4px;padding:4px 6px;gap:6px}
#panel .c-cnt{display:inline-block;padding:0 5px;border-radius:8px;background:var(--bg2);border:1px solid var(--line2);font-size:10px;color:var(--mut);margin-left:4px}

/* .hab editor tab */
#panel .hab .fl2{flex:0 1 256px;width:256px;border-right:1px solid var(--line2);background:var(--bg3)}
#panel .hab .flhd{padding:8px 10px;background:var(--bg2);border-bottom:1px solid var(--line2)}
#panel .hab .flhd .pkname{font-size:12px;font-weight:700;color:var(--ink)}
#panel .hab .flhd .pkmeta{font-size:10.5px;color:var(--mut);margin-top:2px}
#panel .hab .files{background:var(--bg);padding:3px 0}
#panel .hab .fi{padding:4px 10px;font-size:11.5px;border-left:2px solid transparent;transition:background .08s}
#panel .hab .fi:hover{background:var(--hov)}
#panel .hab .fi.sel{background:var(--sel);border-left-color:var(--acc);font-weight:600}
#panel .hab .fi.ed{color:var(--out);font-weight:700}
#panel .hab .files .grp{padding:4px 10px;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);background:var(--bg2);border-bottom:1px solid var(--line2)}
#panel .hab .ed2{padding:10px 12px;gap:8px;background:var(--bg)}
#panel .hab .img{border-radius:6px;border:1px solid var(--line2);background:repeating-conic-gradient(rgba(128,128,128,.22) 0 25%,rgba(128,128,128,.06) 0 50%) 0 0/16px 16px;padding:10px}
#panel .hab .pks-ico{border-radius:4px;background:repeating-conic-gradient(rgba(128,128,128,.22) 0 25%,rgba(128,128,128,.06) 0 50%) 0 0/8px 8px}
#panel .hab .pks-card{border-radius:6px;padding:10px 8px 8px;transition:border-color .12s,background .12s}
#panel .hab .pks-card:hover{border-color:var(--acc);background:var(--hov)}
#panel .hab .binhex{border-radius:6px;background:var(--bg3);border:1px solid var(--line2);padding:8px 10px}
#panel #hMine .bdg{display:inline-block;margin-left:4px;padding:0 5px;border-radius:9px;background:var(--bg2);color:var(--ink);border:1px solid var(--line2);font-size:10px;font-variant-numeric:tabular-nums}

/* Inspector tab */
#panel .insp{padding:12px 14px;display:flex;flex-direction:column;gap:8px;background:var(--bg)}
#panel .insp .sec{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--mut);margin:6px 0 2px;padding-bottom:3px;border-bottom:1px solid var(--line2)}
#panel .insp .sec:first-child{margin-top:0}
#panel .insp table{width:100%;border-collapse:collapse;background:var(--bg3);border:1px solid var(--line2);border-radius:6px;overflow:hidden;margin:0}
#panel .insp tr{border-bottom:1px solid color-mix(in srgb,var(--line2) 55%,transparent)}
#panel .insp tr:last-child{border-bottom:0}
#panel .insp td{padding:4px 10px;font-size:11.5px;line-height:1.4}
#panel .insp td:first-child{width:118px;font-weight:600;color:var(--mut);background:color-mix(in srgb,var(--bg2) 60%,transparent);border-right:1px solid color-mix(in srgb,var(--line2) 55%,transparent)}
#panel .insp td:last-child{font-family:'IBM Plex Mono','Ubuntu Mono',ui-monospace,Consolas,monospace;color:var(--ink)}
#panel .insp .path{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
#panel .insp .path span{padding:1px 6px;border-radius:4px;background:var(--bg2);border:1px solid var(--line2);text-decoration:none;font-size:11px}
#panel .insp .path span:hover{border-color:var(--acc);color:var(--acc)}
#panel .insp .acts{gap:6px;margin:2px 0}
#panel .insp-edit{border-radius:6px;padding:8px 10px;background:var(--bg3);border:1px solid var(--line2);margin:0}
#panel .insp-lay{border-radius:6px;padding:8px 10px;background:var(--bg3);border:1px solid var(--line2);margin:0}
#panel .insp-tag{border-radius:4px;padding:1px 6px;font-size:10px}
#panel .insp .asset{padding:6px 8px;border:1px solid var(--line2);border-radius:5px;background:var(--bg3);margin-bottom:4px}

/* Studio tab chrome (leaves .st-ed / .st-hl / .st-ta / .st-diag untouched) */
#panel .st-bar{background:var(--bg);padding:6px 10px;gap:6px}
#panel .st-stat{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;height:24px;border-radius:12px;border:1px solid var(--line2);background:var(--bg3);font-size:11px;font-weight:600;color:var(--mut)}
#panel .st-con{height:118px;border-top:1px solid var(--line2);background:var(--bg3)}
#panel .st-con-hd{padding:4px 10px;background:var(--bg2);border-bottom:1px solid var(--line2);font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
#panel .st-con-hd button{min-height:20px;padding:1px 7px;font-size:10.5px}
#panel .st-log{padding:6px 10px;background:var(--bg)}
#panel .st-row{padding:1px 0;margin:0 0 2px}
#p-studio{position:relative}
.st-api-ov{position:absolute;inset:0;background:rgba(0,0,0,.48);display:none;align-items:center;justify-content:center;padding:14px;z-index:20}
.st-api-ov.open{display:flex}
.st-api-card{width:min(620px,100%);max-height:100%;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:6px;box-shadow:0 12px 32px rgba(0,0,0,.45);overflow:hidden}
.st-api-hd{display:flex;align-items:center;gap:8px;padding:7px 10px;background:var(--bg2);border-bottom:1px solid var(--line2);font-size:12px;font-weight:700}
.st-api-bd{overflow:auto;padding:10px 12px;font-size:11.5px;line-height:1.5;user-select:text}
.st-api-bd h4{margin:10px 0 4px;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--acc)}
.st-api-bd h4:first-child{margin-top:0}
.st-api-bd ul{margin:0 0 6px;padding:0;list-style:none}
.st-api-bd li{padding:2px 0;border-bottom:1px solid var(--line2);display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap}
.st-api-bd li:last-child{border-bottom:0}
.st-api-bd code{font-family:"IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace;font-size:11px;color:var(--ink);font-weight:600}
.st-api-bd span{color:var(--mut);font-size:11px}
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
    <div class="sv2" id="sv2" data-pane="general">
    <nav class="sv2-rail" aria-label="Settings categories">
      <button type="button" class="sv2-nav on" data-pane="general"><span class="sv2-nav-i" data-ico="general"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4"/></svg></span><span class="sv2-nav-t">General</span></button>
      <button type="button" class="sv2-nav" data-pane="appearance"><span class="sv2-nav-i" data-ico="appearance"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 4v16"/></svg></span><span class="sv2-nav-t">Appearance</span></button>
      <button type="button" class="sv2-nav" data-pane="tools"><span class="sv2-nav-i" data-ico="tools"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4l6 6-3 3-6-6zM11 7L4 14l3 3 7-7M4 20l2-2"/></svg></span><span class="sv2-nav-t">Mod Tools</span></button>
      <button type="button" class="sv2-nav" data-pane="system"><span class="sv2-nav-i" data-ico="system"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/></svg></span><span class="sv2-nav-t">System</span></button>
      <span class="sv2-grow"></span>
      <div class="hkbar sv2-foot" id="hkBar" title="Hook status for this client"><span class="sv2-dot" id="sv2Dot"></span><span class="sv2-foot-t"><span class="sv2-ver" id="sv2Ver"></span><span class="hkchip hk-orig" id="hkChip">…</span></span><span class="sv2-foot-s"><span class="hkbuild" id="hkBuild">…</span><span class="hkhotel" id="hkHotel"></span><span class="hkfeat" id="hkFeat"></span></span></div>
    </nav>
    <div class="sv2-main">
    <section class="sv2-pane show" data-pane="general">
      <div class="sv2-title">General</div>
      <div class="sv2-card">
        <div class="sv2-row"><span class="sv2-lab"><b>On game load</b><small>Startup choice</small></span><span class="sv2-seg">
          <label title="Ask once each time the page loads"><input type="radio" name="setLaunch" value="ask"><span>Ask each time</span></label>
          <label title="Always start the patched client with tools"><input type="radio" name="setLaunch" value="scripter"><span>Always Scripter</span></label>
        </span></div>
        <div class="sv2-row"><span class="sv2-lab"><b>Time format</b><small>Packet timestamps</small></span><span class="sv2-seg">
          <label title="11:22pm"><input type="radio" name="setTime" value="12"><span>12-hour</span></label>
          <label title="23:22"><input type="radio" name="setTime" value="24"><span>24-hour</span></label>
        </span></div>
      </div>
      <div class="sv2-sub">Keybinds</div>
      <div class="sv2-card">
        <div class="sv2-row"><span class="sv2-lab"><b>Mod Tools</b></span><button class="keyb" id="kMt" title="Click, then press the new key combination (Esc cancels)"></button></div>
        <div class="sv2-row"><span class="sv2-lab"><b>Explorer</b></span><button class="keyb" id="kEx" title="Click, then press the new key combination (Esc cancels)"></button></div>
      </div>
    </section>
    <section class="sv2-pane" data-pane="appearance">
      <div class="sv2-title">Appearance</div>
      <div class="sv2-sub">Window style</div>
      <div class="sv2-tiles" id="setWinStyles"></div>
      <div class="sv2-ws-status" id="setWsStatus" hidden></div>
      <div class="sv2-sub sv2-lbsub" id="setLbSub" hidden>Leaderboard colour</div>
      <div class="sv2-lbvars" id="setLbVars" hidden></div>
      <div class="sv2-sub">Colours</div>
      <div class="sv2-presets" id="setPresets" title="Recolours title bars, tabs and buttons. Greys and borders stay as they are."></div>
      <div class="sv2-cols">
        <label class="sv2-col" title="Title bars and buttons"><input type="color" id="setColFrame"><span><b>Title bars</b><em data-hex="setColFrame"></em></span></label>
        <label class="sv2-col"><input type="color" id="setColAcc"><span><b>Accent</b><em data-hex="setColAcc"></em></span></label>
        <label class="sv2-col"><input type="color" id="setColSel"><span><b>Selection</b><em data-hex="setColSel"></em></span></label>
        <label class="sv2-col"><input type="color" id="setColInk"><span><b>Text</b><em data-hex="setColInk"></em></span></label>
      </div>
      <div class="sv2-card">
          <label class="sv2-row sv2-tog" title="When on, “Apply to all” in the Theme editor also recolours Explorer and Mod Tools. Off: those windows keep their own colours."><span class="sv2-lab"><b>Sync tools to game theme</b><small>Match Theme editor</small></span><input type="checkbox" id="setSyncTheme"><span class="sv2-sw" aria-hidden="true"></span></label>
        <div class="sv2-row sv2-end"><button type="button" id="setColReset" title="Reset HUD colours to Habbo blue">Reset colours</button></div>
      </div>
    </section>
    <section class="sv2-pane" data-pane="tools">
      <div class="sv2-title">Mod Tools</div>
      <div class="sv2-sub">Mod Tools buttons</div>
      <div class="sv2-card sv2-grid2">
          <label class="sv2-row sv2-tog"><span class="sv2-lab"><b>Show Explorer</b></span><input type="checkbox" id="setToolExp"><span class="sv2-sw" aria-hidden="true"></span></label>
          <label class="sv2-row sv2-tog"><span class="sv2-lab"><b>Show Plugins</b></span><input type="checkbox" id="setToolPlug"><span class="sv2-sw" aria-hidden="true"></span></label>
          <label class="sv2-row sv2-tog"><span class="sv2-lab"><b>Show Debug mode</b></span><input type="checkbox" id="setToolDbg"><span class="sv2-sw" aria-hidden="true"></span></label>
      </div>
      <div class="sv2-sub">Features</div>
      <div class="sv2-card">
          <label class="sv2-row sv2-tog" title="When Mod Tools is closed, show a small Habbo-style dock (top-left) to reopen it without the keybind."><span class="sv2-lab"><b>Show reopen dock</b><small>Top-left dock</small></span><input type="checkbox" id="setMtDock"><span class="sv2-sw" aria-hidden="true"></span></label>
          <label class="sv2-row sv2-tog" title="Show the Floor Tools panel beside the Floor Plan Editor when :floor opens. Off: the editor stays as Habbo shipped it."><span class="sv2-lab"><b>Floor Tools panel</b><small>Floor Plan Editor</small></span><input type="checkbox" id="setFloorPanel"><span class="sv2-sw" aria-hidden="true"></span></label>
          <label class="sv2-row sv2-tog" title="Extra ids and positions in the info panels"><span class="sv2-lab"><b>Admin mode</b><small>Extra ids, positions</small></span><input type="checkbox" id="setAdminMode"><span class="sv2-sw" aria-hidden="true"></span></label>
      </div>
      <div class="sv2-actions sv2-end"><button type="button" class="setreset" data-reset="tools" title="Show Explorer, Plugins and Debug mode in Mod Tools, turn the reopen dock back on, and turn Floor editor buttons back on">Reset section</button></div>
    </section>
    <section class="sv2-pane" data-pane="system">
      <div class="sv2-title">System</div>
      <div class="sv2-sub">Status</div>
      <div class="hkst sv2-status" id="hkStatus"><div class="note">Waiting for the client…</div></div>
      <div class="sv2-sub">Actions</div>
      <div class="sv2-actions"><button type="button" id="hkReadapt" title="Try detecting this client again the next time it loads">Re-detect client</button><button type="button" id="hkCarry" title="Copy your .hab edits from an earlier build to this one" hidden>Carry over .hab edits</button><button type="button" id="hkNotes" title="What's new in this version">Patch notes</button><button type="button" class="setreset" data-reset="clientui" title="Undo plugin UI changes">Restore client UI</button></div>
      <div class="sv2-card sv2-danger">
        <div class="sv2-row"><span class="sv2-lab"><b>Reset all settings</b><small>Back to defaults</small></span><button type="button" class="setreset" data-reset="all" title="Restore Mod Tools preferences to their defaults.">Reset all settings</button></div>
      </div>
    </section>
    </div>
    </div>
  </div>
</div>
<div class="panel" id="panel">
  <div class="hd" id="hd"><span class="t"><span id="title">Explorer</span></span><span class="pill" id="bpill">build ?</span><span class="sp"></span><span class="mn cpb" id="cptb" title="Compact pill"><i class="cpi"></i></span><span class="x" id="close" title="Hide">x</span></div>
  <div class="body">
  <div class="tabs" id="tabs"><span class="tab sel" data-tab="log"><span class="exp-dot" id="capDot"></span>Packets</span><span class="tab" data-tab="comp">Composer<span class="bdg rulebdg" id="ruleBdg"></span></span><span class="tab" data-tab="hab">.hab editor<span class="bdg" id="habBdg"></span></span><span class="tab" data-tab="insp">Inspector</span><span class="tab" data-tab="studio">Studio<span class="st-dot" id="stTabDot"></span></span><span class="sp"></span></div>
  <div class="warn" id="warn"></div>
  <div class="pane show" id="p-log">
    <div class="bar">
      <button id="pause">Pause</button><button class="danger" id="clear" title="Clear packet buffer">Clear</button>
      <span class="exp-sep"></span>
      <span class="exp-seg" id="dirSeg" role="group" aria-label="Direction filter">
        <button type="button" data-dir="all" class="on">All</button>
        <button type="button" data-dir="in">In</button>
        <button type="button" data-dir="out">Out</button>
        <input class="exp-sr" type="checkbox" id="fin" tabindex="-1"><input class="exp-sr" type="checkbox" id="fout" tabindex="-1">
      </span>
      <label class="c" title="Auto-scroll"><input type="checkbox" id="follow">Follow</label>
      <span class="exp-sep"></span>
      <input type="search" id="q" size="22" aria-label="Search captured packets" placeholder="Search name, ID, or payload…">
      <button id="expLog" title="Export packets">Export</button>
    </div>
    <div class="bar filters" id="logFilters">
      <label class="filter-label" for="inc">Only</label>
      <input type="text" id="inc" size="16" aria-label="Include packet header IDs" placeholder="2103, 600-610" title="Only these IDs">
      <label class="filter-label" for="exc">Hide</label>
      <input type="text" id="exc" size="13" aria-label="Exclude packet header IDs" placeholder="1, 2-5" title="Hide these IDs">
      <span class="exp-sep"></span>
      <label class="c" title="Built-in packet names"><input type="checkbox" id="bund">Names</label>
      <label class="c" title="Compact rows"><input type="checkbox" id="compact">Compact</label>
      <label class="c" title="24-hour clock"><input type="checkbox" id="h24">24h</label>
      <label class="c" title="Mirror to console"><input type="checkbox" id="clog">Console</label>
      <span class="sp"></span>
      <div class="logger-options"><button type="button" class="logger-options-toggle" id="loggerOptionsToggle" aria-expanded="false" aria-controls="loggerOptionsMenu">Options</button><div class="logger-options-menu" id="loggerOptionsMenu">
        <div class="logger-options-title">Packet logger</div>
        <label for="antiSpam">Repeat filter<select id="antiSpam"><option value="none">Off</option><option value="low">Low (15 / 5s)</option><option value="medium">Medium (9 / 5s)</option><option value="high">High (4 / 5s)</option><option value="ultra">Ultra (2 / 5s)</option></select></label>
        <label><input type="checkbox" id="skipBigPackets">Skip over 4,000 B</label>
        <div class="logger-options-title">Columns &amp; details</div>
        <label><input type="checkbox" id="showTimestamp">Timestamp</label>
        <label><input type="checkbox" id="showPacketId">Packet ID</label>
        <label><input type="checkbox" id="showPacketName">Packet name</label>
        <label><input type="checkbox" id="showStructure">Decoded fields</label>
        <label><input type="checkbox" id="showExpression">Packet expression</label>
        <label><input type="checkbox" id="showHexdump">Hex dump</label>
        <label><input type="checkbox" id="showRawHex">Raw hex</label>
      </div></div>
      <button id="expNames" title="Export custom names">Export names</button>
      <button id="impNames" title="Import custom names">Import</button>
      <input type="file" id="file" accept="application/json,.json" style="display:none">
    </div>
    <div class="main">
      <div class="hdr"><span>Time</span><span>Dir</span><span style="text-align:right">ID</span><span>Name</span><span style="text-align:right" title="Payload bytes">Size</span><span>Summary</span></div>
      <div class="list" id="list" tabindex="0" title="Arrows move, Enter opens Composer"><div class="spacer" id="spacer"></div><div class="rows" id="rows"></div><div class="lempty" id="lempty"></div></div>
      <div class="splitter" id="detailSplit" role="separator" aria-orientation="vertical" aria-label="Resize packet list and inspection panel" aria-valuemin="25" aria-valuemax="75" tabindex="0" title="Drag to resize"></div>
      <div class="detail" id="detail"><div class="empty">Select a packet.</div></div>
    </div>
  </div>
  <div class="pane" id="p-comp">
    <div class="cbox">
      <div class="exp-card">
        <div class="exp-card-hd"><span class="exp-card-t">Header &amp; fields</span><span class="legend c-head-info" id="cHeadInfo">Pick a header or ID</span></div>
        <div class="cp c-head-row"><label for="cHead">Header</label><input type="text" id="cHead" list="cHeads" size="30" aria-label="Outgoing packet header ID or name" placeholder="2482 or MoveAvatar"><datalist id="cHeads"></datalist><button id="cForm" title="Build editable fields">Build fields</button></div>
        <div class="frm" id="cFields" aria-label="Packet fields"></div>
      </div>
      <div class="exp-card">
        <div class="exp-card-hd"><span class="exp-card-t">Packet expression</span></div>
        <textarea id="cExpr" spellcheck="false" aria-label="Packet expression" placeholder='{h:2482}{i:8}{i:10}   or   {out:MoveAvatar}{i:8}{i:10}'></textarea>
        <details class="c-help"><summary>Format reference</summary><p>Header: <code>{h:ID}</code> or <code>{out:Name}</code> · Fields: <code>{i:8}</code> int, <code>{s:"text"}</code> string, <code>{b:true}</code> bool.</p></details>
      </div>
      <div class="c-bottom">
        <div class="exp-card-hd"><span class="exp-card-t">Validate &amp; send</span></div>
        <div class="val" id="cVal" role="status" aria-live="polite"></div>
        <div class="note" id="cBytes"></div>
        <div class="composer-risk" role="note">Invalid packets can cause a ban.</div>
        <div class="cp c-actions">
          <span class="exp-seg" id="cDirSeg" role="group" aria-label="Packet direction">
            <button type="button" data-cdir="out" class="on">To server</button>
            <button type="button" data-cdir="in">To client</button>
          </span>
          <select id="cDir" style="display:none"><option value="out">To server</option><option value="in">To client</option></select>
          <label class="c" title="Bypass structure checks"><input type="checkbox" id="cOv">Allow mismatch</label>
          <span class="sp"></span>
          <button class="go" id="cSend">Send to server</button>
          <button id="cInj" title="Inject to client">Inject to client</button>
        </div>
      </div>
      <details class="c-help c-more" id="cHistBox"><summary>Recent sends <span class="c-cnt" id="cHistN"></span></summary><div class="c-list" id="cHist"></div><div class="cp c-actions"><span class="sp"></span><button class="danger" id="cHistClr">Clear history</button></div></details>
      <details class="c-help c-more" id="cBatchBox"><summary>Batch send</summary><textarea id="cBatch" spellcheck="false" aria-label="Batch expressions" placeholder="One expression per line"></textarea><div class="cp c-actions"><button id="cBatchAdd" title="Add current expression">Add current</button><label class="c">Delay <input type="number" id="cBatchDelay" min="300" max="60000" step="50" value="500"> ms</label><label class="c">Repeat <input type="number" id="cBatchRep" min="1" max="1000" step="1" value="1"> x</label><span class="note" id="cBatchSt"></span><span class="sp"></span><button class="go" id="cBatchGo">Start batch</button><button class="danger" id="cBatchStop" disabled>Stop</button></div></details>
      <details class="c-help c-more" id="cRuleBox"><summary>Traffic rules <span class="c-cnt" id="cRuleN"></span></summary><div class="c-list" id="cRules"></div><div class="cp c-actions"><label class="c" title="Resets on reload"><input type="checkbox" id="cRulesOn">Rules on</label><span class="note" id="cRuleSt"></span><span class="sp"></span><button id="cRuleAdd">Add rule</button></div></details>
    </div>
  </div>
  <div class="pane" id="p-hab">
    <div class="bar hbar1">
      <select id="hBundle" title="Choose bundle"></select>
      <button id="hLoad" title="Open pack">Open</button>
      <span class="exp-sep"></span>
      <button id="hSearchPack" title="Search packs">Search packs</button>
      <button id="hUrl" title="Open .hab URL">URL…</button>
      <button id="hRecent" title="Recently opened">Opened</button>
      <span class="sp"></span>
      <button id="hMine" title="Edited files">My edits <span class="bdg show" id="hMineN">0</span></button>
      <button class="go prom" id="hApply" title="Reload client with edits">Apply &amp; reload</button>
    </div>
    <div class="bar hbar2">
      <input type="text" id="hQ" size="18" placeholder="Search files…" title="Filter files">
      <select id="hKind" title="File kind"><option value="">All kinds</option><option value="layout">Layouts</option><option value="xml">XML</option><option value="img">Images</option><option value="text">Texts</option></select>
      <span class="exp-sep"></span>
      <label class="c" title="Search all UI bundles"><input type="checkbox" id="hAll">All UI</label>
      <label class="c" title="Search file text"><input type="checkbox" id="hCont">In text</label>
      <label class="c" title="Include packs"><input type="checkbox" id="hPacks">Packs</label>
      <span class="sp"></span>
      <button id="hSprites" title="Sprite editor">Sprites</button><button id="hTheme" title="Theme editor">Theme</button>
      <span class="exp-sep"></span>
      <button id="hExpAll" title="Export pack zip">Export all</button>
      <button id="hExp" title="Export edits JSON">Export</button>
      <button id="hImp" title="Import edits JSON">Import</button>
      <input type="file" id="hFile" accept="application/json,.json" style="display:none">
    </div>
    <div class="hab">
      <div class="fl2">
        <div class="flhd" id="hPackMeta"><div class="pkname">No pack open</div><div class="pkmeta">Open or search a pack</div></div>
        <div class="files" id="hFiles" tabindex="0" title="Arrows move and open"><div class="empty">Pick a pack.</div></div>
      </div>
      <div class="ed2" id="hEd"><div class="empty">Select a file.</div></div>
    </div>
  </div>
  <div class="pane" id="p-insp"><div class="insp" id="insp"><div class="empty" title="Enable Debug mode, then click">Enable Debug mode, then click an element.</div></div></div>
  <div class="pane" id="p-studio">
    <div class="bar st-bar">
      <button type="button" class="go" id="stRun" title="Run (Ctrl+Enter or Ctrl+S)">Run</button>
      <button type="button" class="danger" id="stStop" disabled title="Stop">Stop</button>
      <span class="st-stat" id="stStat"><span class="st-ind"></span><span id="stStatTxt">Idle</span></span>
      <span class="exp-sep"></span>
      <label class="c" title="Auto-reload on edit"><input type="checkbox" id="stLive">Live</label>
      <label class="c" title="JS syntax highlighting"><input type="checkbox" id="stSyntax">Syntax</label>
      <select id="stTpl" title="Starter templates"><option value="">Templates…</option><option value="minimal">Minimal</option><option value="window">Window</option><option value="furni">Room Furni</option><option value="logger">Packet logger</option><option value="pulse">Room Pulse</option></select>
      <button type="button" id="stApi" title="Plugin API 8 quick reference">? API</button>
      <span class="sp"></span>
      <button type="button" id="stInstall" title="Save to Plugins">Install</button>
      <button type="button" id="stExport" title="Download .hook">Export .hook</button>
    </div>
    <div class="st-ed">
      <div class="st-gut-wrap" aria-hidden="true"><div class="st-gut" id="stGut"></div></div>
      <div class="st-code-wrap">
        <div class="st-bands" aria-hidden="true"><div class="st-band act" id="stActBand"></div><div class="st-band err" id="stErrBand"></div></div>
        <pre class="st-hl" aria-hidden="true"><code id="stHl"></code></pre>
        <textarea class="st-ta" id="stCode" spellcheck="false" wrap="off" autocomplete="off" autocorrect="off" autocapitalize="off" placeholder="// Write plugin JS, then Run (Ctrl+Enter or Ctrl+S)"></textarea>
      </div>
    </div>
    <div class="st-diag ok" id="stDiag"><span class="st-diag-dot"></span><span class="st-diag-msg" id="stDiagMsg">JS OK</span><span class="sp"></span><span class="st-diag-pos" id="stDiagPos">Ln 1, Col 1</span></div>
    <div class="st-con">
      <div class="st-con-hd"><span>Console</span><span class="sp"></span><button type="button" id="stClear">Clear</button></div>
      <div class="st-log" id="stLog"></div>
    </div>
    <div class="st-api-ov" id="stApiOv" aria-hidden="true">
      <div class="st-api-card" role="dialog" aria-label="Plugin API 8 Reference">
        <div class="st-api-hd"><span>Plugin API 8 Quick Reference</span><span class="sp"></span><button type="button" id="stApiClose">Close</button></div>
        <div class="st-api-bd">
          <h4>High-Level Core State API</h4>
          <ul>
            <li><code>api.room()</code><span>Current room snapshot (id, name, owner, objectsLoaded, userCount)</span></li>
            <li><code>api.isRoomReady()</code><span>True once room id is set and Objects packet has loaded</span></li>
            <li><code>api.users() / api.user(idx) / api.userName(idx)</code><span>Tracked room avatars, pets, and bots</span></li>
            <li><code>api.self()</code><span>Local player info (id, name, figure, index, gender)</span></li>
            <li><code>api.friends() / api.friend(id)</code><span>Friend list snapshots</span></li>
            <li><code>api.floorItems() / api.floorItem(id)</code><span>Cloned room floor furni (x, y, z, h, dir, state, stuff, owner)</span></li>
            <li><code>api.wallItems() / api.wallItem(id)</code><span>Cloned room wall furni (loc, pos, state, owner)</span></li>
            <li><code>api.ensureFurnidata()</code><span>Lazy-load &amp; cache /gamedata/furnidata_json/1 (Promise)</span></li>
            <li><code>api.furniMeta(typeIdOrClass, wall)</code><span>Cached metadata (id, classname, name, revision, xdim, ydim, bcOfferId)</span></li>
            <li><code>api.variableFx(itemOrId, opts)</code><span>Active Wired Variable FX slots (pass null for all, or { kind: 'user' })</span></li>
            <li><code>api.on(event, fn)</code><span>room, users, self, move, friends, floorItem, floorItemData, wallItem, variableFx, *</span></li>
          </ul>
          <h4>Low-Level Raw Packet API</h4>
          <ul>
            <li><code>api.onPacket(dir, filter, fn)</code><span>Subscribe to 'in', 'out', or 'both' packets by name, header, or '*'</span></li>
            <li><code>api.lastPackets(names)</code><span>Replay buffered room/inventory packets from current visit</span></li>
            <li><code>api.waitFor(dir, filter, opts)</code><span>Promise resolving on next matching packet</span></li>
            <li><code>api.intercept(dir, filter, fn) / api.block(dir, list, fn)</code><span>Modify or drop packets (requires send grant)</span></li>
            <li><code>api.reader(bytes) / api.writer() / api.encode(spec, ...vals)</code><span>Binary EVA_WIRE reader, writer, and encoder</span></li>
            <li><code>api.send(target, ...fields) / api.sendRaw(target, bytes)</code><span>Send outbound or inject inbound packets (requires send grant)</span></li>
          </ul>
          <h4>UI, Storage &amp; Timers</h4>
          <ul>
            <li><code>api.ui.window(title, opts) / api.ui.overlay(opts)</code><span>Managed draggable windows and game overlays</span></li>
            <li><code>api.ui.style(css) / api.ui.toast(msg) / api.ui.confirm(t, msg)</code><span>Scoped CSS, toast notifications, and confirm dialogs</span></li>
            <li><code>api.ui.el(tag, props, ...kids) / api.ui.shortcut(combo, fn)</code><span>DOM builder and keyboard shortcuts</span></li>
            <li><code>api.storage.get / set / remove / keys</code><span>Per-plugin async IndexedDB key-value store</span></li>
            <li><code>api.setTimeout / setInterval / log / onOpen / onUnload</code><span>Auto-cleaned timers, Studio log, and lifecycle hooks</span></li>
          </ul>
        </div>
      </div>
    </div>
  </div>
  <div class="ft"><span id="stat"></span><span class="sp"></span><span class="toast" id="toast"></span></div>
  </div>
</div>`;
  const $ = id => root.getElementById(id);
  const panel = $('panel'), list = $('list'), rowsEl = $('rows'), spacer = $('spacer'), detail = $('detail');
  const packetMain = root.querySelector('.main'), splitHandle = $('detailSplit');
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
  function visibleRows() {
    const limits = { low: 15, medium: 9, high: 4, ultra: 2 };
    const limit = limits[S.antiSpam];
    if (!limit) return S.filtered;
    const windowMs = 5000, seen = new Map(), visible = [];
    for (const e of S.filtered) {
      if (e.dir !== 'in') { visible.push(e); continue; }
      let times = seen.get(e.h);
      if (!times) { times = []; seen.set(e.h, times); }
      while (times.length && times[0] <= e.t - windowMs) times.shift();
      if (times.length < limit) { times.push(e.t); visible.push(e); }
    }
    return visible;
  }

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
    const rows = visibleRows(), total = rows.length;
    spacer.style.height = total * ROW + 'px';
    const st = list.scrollTop, vh = list.clientHeight || 300;
    const start = Math.max(0, Math.floor(st / ROW) - 4), end = Math.min(total, Math.ceil((st + vh) / ROW) + 4);
    rowsEl.style.transform = `translateY(${start * ROW}px)`;
    let html = '';
    for (let i = start; i < end; i++) {
      const e = rows[i], l = label(e.dir, e.h);
      html += `<div class="row${e.seq === S.selected ? ' sel' : ''}" data-i="${i}"><span class="tm" title="${fmtFull(e.t)}">${fmtTime(e.t)}</span><span class="dirb ${e.dir}">${e.dir === 'in' ? 'IN' : 'OUT'}</span><span class="num">${e.h}</span><span class="nm ${l.kind}" title="${l.cf ? esc(CFT[l.cf]) : ''}">${esc(l.text)}</span><span class="sz" title="${e.data.length} payload bytes">${fmtSize(e.data.length)}</span><span class="sm${e._sum == null ? ' fb' : ''}">${byHtml(e)}${esc(sumOf(e))}</span></div>`;
    }
    rowsEl.innerHTML = html;
    const le = $('lempty');
    if (total) le.className = 'lempty';
    else if (!S.entries.length && !S.pend.length) { le.className = 'lempty show'; le.innerHTML = S.paused ? 'Paused.' : 'Waiting for packets…'; }
    else { le.className = 'lempty show'; le.innerHTML = `${S.entries.length} packets are hidden by your filters.<br><button id="clrf">Clear filters</button>`; const b = le.querySelector('#clrf'); if (b) b.onclick = clearFilters; }
  }
  function clearFilters() {
    S.q = ''; S.inc = ''; S.exc = ''; S.showIn = S.showOut = true; S.antiSpam = 'none'; fInc = parseIds(''); fExc = parseIds('');
    $('q').value = ''; $('inc').value = ''; $('exc').value = ''; $('fin').checked = $('fout').checked = true; if (typeof syncDirSeg === 'function') syncDirSeg(); persist(); refilter();
    $('antiSpam').value = S.antiSpam;
  }
  function renderStatus() {
    const shown = visibleRows().length;
    const spammed = S.filtered.length - shown;
    $('stat').textContent = `${shown} shown / ${S.entries.length} captured (buffer ${CAP})${spammed ? ` · ${spammed} hidden by repeat filter` : ''}${S.paused ? ` · PAUSED (${S.pausedQ.length} waiting)` : ''}${trafficLabel()}`;
  }
  list.addEventListener('scroll', () => { if (logViewLive()) { cancelAnimationFrame(S.sraf); S.sraf = requestAnimationFrame(renderList); } });
  rowsEl.addEventListener('click', ev => {
    const r = ev.target.closest('.row'); if (!r) return;
    const e = visibleRows()[+r.dataset.i]; if (!e) return;
    S.selected = e.seq; const prev = rowsEl.querySelector('.row.sel'); if (prev) prev.classList.remove('sel'); r.classList.add('sel'); renderDetail(e); list.focus({ preventScroll: true });
  });
  rowsEl.addEventListener('dblclick', ev => { const r = ev.target.closest('.row'); const e = r && visibleRows()[+r.dataset.i]; if (e) openInComposer(e.dir, entryDecode(e).expr); });
  function selIndex() { return visibleRows().findIndex(x => x.seq === S.selected); }
  function selectIdx(i) {
    const rows = visibleRows(); if (!rows.length) return; i = Math.max(0, Math.min(rows.length - 1, i)); const e = rows[i];
    S.selected = e.seq; S.follow = false; $('follow').checked = false;
    if (i * ROW < list.scrollTop) list.scrollTop = i * ROW; else if ((i + 1) * ROW > list.scrollTop + list.clientHeight) list.scrollTop = (i + 1) * ROW - list.clientHeight;
    renderList(); renderDetail(e);
  }
  list.addEventListener('keydown', ev => {
    const i = selIndex(), page = Math.max(1, Math.floor(list.clientHeight / ROW) - 1); let used = true;
    if (ev.key === 'ArrowDown') selectIdx(i < 0 ? 0 : i + 1); else if (ev.key === 'ArrowUp') selectIdx(i < 0 ? 0 : i - 1);
    else if (ev.key === 'PageDown') selectIdx(i + page); else if (ev.key === 'PageUp') selectIdx(i - page);
    else if (ev.key === 'Home') selectIdx(0); else if (ev.key === 'End') selectIdx(visibleRows().length - 1);
    else if (ev.key === 'Enter' && i >= 0) { const e = visibleRows()[i]; openInComposer(e.dir, entryDecode(e).expr); }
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
    items.push(['Open in composer', () => openInComposer(e.dir, dec.expr)], '-');
    items.push(['Filter to this header', () => { S.inc = String(e.h); $('inc').value = S.inc; fInc = parseIds(S.inc); persist(); refilter(); toast(`Showing only header ${e.h}`); }],
    ['Hide this header', () => hdrExc(e.h)]);
    items.push(['Rename header…', () => { S.selected = e.seq; renderList(); renderDetail(e); const i = detail.querySelector('#rnName'); if (i) { i.focus(); i.select(); } }]);
    return items;
  }
  rowsEl.addEventListener('contextmenu', ev => { const r = ev.target.closest('.row'); const e = r && visibleRows()[+r.dataset.i]; if (!e) return; ev.preventDefault(); S.selected = e.seq; renderList(); renderDetail(e); showMenu(menuItems(e), ev.clientX, ev.clientY); });
  detail.addEventListener('contextmenu', ev => {
    const e = visibleRows().find(x => x.seq === S.selected); if (!e) return; if (ev.target.closest('input,textarea')) return; ev.preventDefault();
    const field = ev.target.closest('.field-item[data-t]'); showMenu(menuItems(e, field ? +field.dataset.t : null), ev.clientX, ev.clientY);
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
    return dec.tokens.slice(0, 400).map((k, i) => {
      const lb = k.label || (k.k >= 0 && L[k.k] ? L[k.k] : '');
      return `<div class="field-item${k.guessed ? ' gs' : ''}" data-t="${dec.tokens.indexOf(k)}" title="Offset ${k.o} · ${TYN[k.t] || k.t}"><span class="field-key">${esc(lb || `Field ${i + 1}`)}:</span><span class="field-value">${fmtValHtml(k)}</span></div>`;
    }).join('') + (dec.tokens.length > 400 ? `<div class="field-more">… ${dec.tokens.length - 400} more</div>` : '');
  }
  function renderDetail(e) {
    const l = label(e.dir, e.h), t = tbl(e.dir, e.h), k = e.dir + ':' + e.h, u = names[k] || {};
    const custom = S.tryStruct && S.tryStruct.k === k ? S.tryStruct.s : (u.st || null);
    const skipDetails = S.skipBigPackets && e.data.length > 4000;
    const dec = skipDetails ? null : D.decode(e, t, custom);
    const srcCls = dec ? ({ guess: 'a', 'parser+guess': 'a', manual: 'm' }[dec.source] || 'g') : 'g';
    const srcTxt = dec ? ({ composer: 'exact', parser: 'known structure', 'parser-partial': 'known structure (partial)', 'parser+guess': 'partly guessed', guess: 'guessed structure', manual: 'your structure' }[dec.source] || 'decoded') : 'skipped';
    const hexd = dec && S.showHexdump ? D.hexDump(e.data) : '';
    const wire = D.packetBytes(e.h, e.data);
    let nameHtml, why = '';
    if (u.n) { nameHtml = `<b>${esc(u.n)}</b><span class="cfm">your name</span>`; why = `You named this header.${t && t.n ? ' Built-in name: ' + esc(t.n) + '.' : ''}`; }
    else if (t && t.n) { nameHtml = `<b style="${t.cf === 'l' ? 'font-style:italic' : ''}">${esc(t.n)}${t.cf === 'l' ? '?' : ''}</b>${CFL[t.cf] ? `<span class="cfm ${t.cf}" title="${esc(CFT[t.cf])}">${CFL[t.cf]}</span>` : ''}${t.alias ? `<span class="legend"> (also ${esc(t.alias)})</span>` : ''}`; why = (WHY[t.cf] || '') + (t.alias ? ' The complete list also has this as ' + t.alias + '.' : ''); }
    else nameHtml = `<span class="legend">${esc(l.text || 'unnamed')}</span>`;
    const whyHtml = why ? `<details class="why"><summary>why?</summary><div>${why}</div></details>` : '';
    const sumTxt = (skipDetails ? e._sum : sumOf(e)) || '-';
    const packetActions = dec ? `<div class="cp"><button class="go" id="toComp" title="Open in Composer">Composer</button>${e.dir === 'out' ? '<button id="reSend" title="Resend packet">Resend</button>' : ''}<button id="cpExprTop" title="Copy expression">Copy expr</button><button id="hideHdrTop" title="Hide this header ID">Hide #${e.h}</button></div>` : '';
    const fieldsHtml = skipDetails
      ? `<div class="skip-note">Large packet details skipped (${fmtSize(e.data.length)}). Turn off “Skip details over 4,000 bytes” in Display options to inspect it.</div>`
      : S.showStructure ? `<div class="sec sec-fields">Fields <span class="src ${srcCls}">${srcTxt}</span></div><div class="field-grid">${fieldRows(dec) || '<div class="legend">no fields</div>'}</div>` : '';
    const rawHex = dec && S.showRawHex ? Array.from(e.data, byte => byte.toString(16).padStart(2, '0')).join('') : '';
    const advancedHtml = dec ? `<details><summary>Advanced decoding and raw packet data</summary>
      <div class="st"><label for="stIn">Decode structure</label><input type="text" id="stIn" value="${esc(custom || dec.structure || '')}" placeholder="e.g. isiB(i)" title="Structure letters: i int, s string, B bool, b byte, u short, l long, d double, f float, (..) loop"><button id="stTry">Try</button><button id="stSave">Save</button><button id="stReset">Auto</button><span class="legend">i s B b u l d f (..)</span></div>
      ${S.showExpression ? `<div class="sec">Packet expression</div><pre id="pExpr">${esc(dec.expr)}</pre>` : ''}
      <div class="cp"><button id="cpExpr">Copy expression</button><button id="cpRaw">Copy packet string</button><button id="cpHex">Copy hex</button></div>
      ${S.showHexdump ? `<div class="sec">Hex dump <span class="legend">(payload)</span></div><pre id="pHex">${esc(hexd)}</pre>` : ''}
      ${S.showRawHex ? `<div class="sec">Raw hex <span class="legend">(payload)</span></div><pre class="packet-raw-hex">${esc(rawHex)}</pre>` : ''}
      </details>` : '';
    detail.innerHTML = `
      <div class="dtop">
        ${byHtml(e)}<span class="dirb ${e.dir}">${e.dir === 'in' ? 'IN' : 'OUT'}</span>
        ${S.showPacketName ? `<span class="dname">${nameHtml}</span>` : ''}
        <span class="dmeta">${S.showPacketId ? `<span>header <b>${e.h}</b></span>` : ''}<span>${e.data.length} bytes</span>${S.showTimestamp ? `<span title="local time">${fmtFull(e.t)}</span>` : ''}${whyHtml}</span>
      </div>
      <div class="dsum"><div class="dsum-box"><span class="dsum-lab">Payload</span><b>${esc(sumTxt)}</b></div></div>
      <div class="rn"><label for="rnName">Name</label><input type="text" id="rnName" value="${esc(u.n || '')}" placeholder="Custom name for ${e.dir} ${e.h}"><label for="rnNote">Note</label><input type="text" id="rnNote" value="${esc(u.note || '')}" placeholder="Optional note"><button id="rnSave">Save</button><button id="rnDel">Clear</button></div>
      ${fieldsHtml}
      ${packetActions}
      ${advancedHtml}`;
    detail.scrollTop = 0;
    const sel = detail.querySelector.bind(detail);
    if (sel('#cpExpr')) sel('#cpExpr').onclick = () => copy(dec.expr, 'expression');
    if (sel('#cpRaw')) sel('#cpRaw').onclick = () => copy(D.rawString(wire), 'packet string');
    if (sel('#cpHex')) sel('#cpHex').onclick = () => copy(D.hexLine(e.data), 'hex bytes');
    if (sel('#toComp')) sel('#toComp').onclick = () => { openInComposer(e.dir, dec.expr); };
    if (sel('#reSend')) sel('#reSend').onclick = ev => { openInComposer('out', dec.expr); doSend(ev); };
    if (sel('#cpExprTop')) sel('#cpExprTop').onclick = () => copy(dec.expr, 'expression');
    if (sel('#hideHdrTop')) sel('#hideHdrTop').onclick = () => hdrExc(e.h);
    if (dec) {
      const stv = () => sel('#stIn').value.replace(/\s+/g, '');
      sel('#stTry').onclick = () => { const v = stv(); S.tryStruct = v ? { k, s: v } : null; renderDetail(e); };
      sel('#stIn').addEventListener('keydown', x => { if (x.key === 'Enter') sel('#stTry').click(); });
      sel('#stSave').onclick = () => { const v = stv(); const c = names[k] || { n: '', note: '' }; if (v) c.st = v; else delete c.st; if (c.n || c.note || c.st) names[k] = c; else delete names[k]; saveNames(); S.tryStruct = null; toast(`Saved structure for ${k}`); renderDetail(e); };
      sel('#stReset').onclick = () => { S.tryStruct = null; const c = names[k]; if (c && c.st) { delete c.st; if (!c.n && !c.note) delete names[k]; saveNames(); } renderDetail(e); };
    }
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
  function createPluginOverlay(owner) {
    owner = String(owner || 'plugin').replace(/[^a-z0-9._-]/gi, '_').slice(0, 64);
    const el = document.createElement('div');
    el.className = 'hk-plugin-overlay';
    el.dataset.plugin = owner;
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;overflow:hidden;pointer-events:none;z-index:1;';
    root.appendChild(el);
    let destroyed = false;
    return Object.freeze({
      element: el,
      setInteractive(on) {
        if (destroyed) return;
        on = !!on;
        el.style.pointerEvents = on ? 'auto' : 'none';
        el.setAttribute('aria-hidden', String(!on));
      },
      setCursor(cursor) {
        if (destroyed) return;
        const allowed = ['default', 'crosshair', 'pointer', 'text', 'move', 'grab', 'grabbing', 'not-allowed', 'none'];
        if (!allowed.includes(String(cursor))) throw new Error('Unsupported overlay cursor.');
        el.style.cursor = String(cursor);
      },
      destroy() { if (destroyed) return; destroyed = true; el.remove(); },
    });
  }
  const loggerOptionsWrap = $('loggerOptionsToggle').parentElement;
  const loggerOptionsButton = $('loggerOptionsToggle');
  const setLoggerOptionsOpen = open => {
    loggerOptionsWrap.classList.toggle('open', open);
    loggerOptionsButton.setAttribute('aria-expanded', String(open));
  };
  loggerOptionsButton.onclick = () => setLoggerOptionsOpen(!loggerOptionsWrap.classList.contains('open'));
  root.addEventListener('click', ev => { if (!loggerOptionsWrap.contains(ev.target)) setLoggerOptionsOpen(false); });
  root.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && loggerOptionsWrap.classList.contains('open')) {
      setLoggerOptionsOpen(false);
      loggerOptionsButton.focus();
      ev.stopPropagation();
    }
  });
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
  $('expLog').onclick = ev => {
    const shown = visibleRows(), all = S.entries;
    const r = ev.currentTarget.getBoundingClientRect();
    showMenu([[`Shown packets (${shown.length})`, () => exportPackets(shown, 'shown')], [`All captured (${all.length})`, () => exportPackets(all.slice(), 'all')]], r.left, r.bottom + 2);
  };
  function exportPackets(rows, scope) {
    const pk = rows.map(e => {
      const t = tbl(e.dir, e.h), u = names[e.dir + ':' + e.h] || {}, d = D.decode(e, t, u.st || null), L = d.labels || [];
      return { seq: e.seq, t: e.t, time: fmtFull(e.t), dir: e.dir, h: e.h, name: label(e.dir, e.h).text || undefined,
        nameConfidence: u.n ? 'user' : t && t.n ? { c: 'confirmed', h: 'high', m: 'medium', l: 'low' }[t.cf] : undefined, flashName: t && t.a || undefined,
        summary: sumOf(e) || undefined, len: e.data.length, hex: D.hexLine(e.data), expr: d.expr, exprSource: d.source, structure: d.structure,
        fields: d.tokens.slice(0, 200).map(k => ({ o: k.o, t: k.t, v: k.t === 'X' ? D.hexLine(k.v) : k.v, label: (k.k >= 0 && L[k.k]) || undefined, guessed: k.guessed || undefined })) };
    });
    download(`habbo-packets-${buildKey()}-${scope}-${Date.now()}.json`, JSON.stringify({ build: buildKey(), bundledTableBuild: NAMES.build, exportedAt: new Date().toISOString(), scope, count: pk.length, packets: pk }));
    toast(`Exported ${pk.length} ${scope === 'all' ? 'captured' : 'shown'} packets`);
  }

  // ---------- controls ----------
  function setPaused(p) {
    S.paused = p; $('pause').textContent = p ? 'Resume' : 'Pause'; $('pause').classList.toggle('on', p);
    const cd = $('capDot'); if (cd) cd.classList.toggle('paused', p);
    if (!p && S.pausedQ.length) { for (const e of S.pausedQ) { S.pend.push(e); S.total++; } S.pausedQ.length = 0; }
    S.dirty = true; schedule(); renderStatus();
  }
  $('pause').onclick = () => setPaused(!S.paused);
  $('clear').onclick = () => { S.entries.length = 0; S.filtered.length = 0; S.pend.length = 0; S.pausedQ.length = 0; S.selected = null; H.clear(); detail.innerHTML = '<div class="empty">Cleared.</div>'; renderList(); renderStatus(); };
  $('follow').checked = S.follow; $('follow').onchange = e => { S.follow = e.target.checked; S.dirtyFollow = true; persist(); schedule(); };
  function syncDirSeg() {
    const seg = $('dirSeg'); if (!seg) return;
    const mode = S.showIn && S.showOut ? 'all' : (S.showIn ? 'in' : (S.showOut ? 'out' : ''));
    for (const b of seg.querySelectorAll('button[data-dir]')) b.classList.toggle('on', b.dataset.dir === mode);
  }
  $('fin').checked = S.showIn; $('fin').onchange = e => { S.showIn = e.target.checked; syncDirSeg(); persist(); refilter(); };
  $('fout').checked = S.showOut; $('fout').onchange = e => { S.showOut = e.target.checked; syncDirSeg(); persist(); refilter(); };
  if ($('dirSeg')) $('dirSeg').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-dir]'); if (!b) return;
    const d = b.dataset.dir;
    S.showIn = d === 'all' || d === 'in';
    S.showOut = d === 'all' || d === 'out';
    $('fin').checked = S.showIn; $('fout').checked = S.showOut;
    syncDirSeg(); persist(); refilter();
  });
  syncDirSeg();
  $('inc').value = S.inc; $('inc').oninput = e => { S.inc = e.target.value; fInc = parseIds(S.inc); persist(); refilter(); };
  $('exc').value = S.exc; $('exc').oninput = e => { S.exc = e.target.value; fExc = parseIds(S.exc); persist(); refilter(); };
  $('q').value = S.q; $('q').oninput = e => { S.q = e.target.value.trim(); persist(); refilter(); };
  $('antiSpam').value = S.antiSpam;
  $('antiSpam').onchange = e => { S.antiSpam = e.target.value; persist(); renderList(); renderStatus(); };
  const applyLoggerColumns = () => {
    packetMain.classList.toggle('hide-time', !S.showTimestamp);
    packetMain.classList.toggle('hide-id', !S.showPacketId);
    packetMain.classList.toggle('hide-name', !S.showPacketName);
  };
  applyLoggerColumns();
  const loggerOptions = {
    skipBigPackets: 'skipBigPackets',
    showTimestamp: 'showTimestamp',
    showPacketId: 'showPacketId',
    showPacketName: 'showPacketName',
    showStructure: 'showStructure',
    showExpression: 'showExpression',
    showHexdump: 'showHexdump',
    showRawHex: 'showRawHex',
  };
  for (const [key, id] of Object.entries(loggerOptions)) {
    const checkbox = $(id);
    checkbox.checked = S[key];
    checkbox.onchange = () => {
      S[key] = checkbox.checked;
      applyLoggerColumns();
      persist();
      renderList();
      const selected = visibleRows().find(entry => entry.seq === S.selected);
      if (selected) renderDetail(selected);
    };
  }
  panel.classList.toggle('compact', S.compact); $('compact').checked = S.compact; $('h24').checked = h24;
  $('compact').onchange = e => { S.compact = e.target.checked; ROW = S.compact ? 18 : 24; panel.classList.toggle('compact', S.compact); persist(); renderList(); };
  $('h24').onchange = e => { h24 = e.target.checked; SETTINGS.h24 = h24; saveSettings(); persist(); renderList(); const r = root.querySelector('input[name=setTime][value="24"]'); const r2 = root.querySelector('input[name=setTime][value="12"]'); if (r) r.checked = h24; if (r2) r2.checked = !h24; };
  $('clog').checked = H.consoleLog; $('clog').onchange = e => { H.consoleLog = e.target.checked; lsSet('habboHook.consoleLog', H.consoleLog); };
  $('bund').onchange = e => { S.useBundled = e.target.checked; refreshBuild(); resummarise(); renderList(); if (S.selected != null) { const e2 = visibleRows().find(x => x.seq === S.selected); if (e2) renderDetail(e2); } if (S.q) refilter(); };
  $('close').onclick = () => setVisible(false);

  function persist() {
    const r = panel.getBoundingClientRect();
    lsSet('habboHook.ui', { x: panel.style.left ? parseInt(panel.style.left) : undefined, y: panel.style.top ? parseInt(panel.style.top) : undefined,
      w: S.min && S.full ? S.full.w : Math.round(r.width) || ui.w, h: S.min && S.full ? S.full.h : Math.round(r.height) || ui.h, visible: S.visible, follow: S.follow, showIn: S.showIn, showOut: S.showOut, inc: S.inc, exc: S.exc, q: S.q, compact: S.compact, h24, min: S.min, tab: curTab, splitRatio: S.splitRatio, antiSpam: S.antiSpam, skipBigPackets: S.skipBigPackets, showTimestamp: S.showTimestamp, showPacketId: S.showPacketId, showPacketName: S.showPacketName, showStructure: S.showStructure, showExpression: S.showExpression, showHexdump: S.showHexdump, showRawHex: S.showRawHex });
  }
  function setSplitRatio(ratio, save) {
    if (!packetMain || !splitHandle) return;
    S.splitRatio = Math.max(.25, Math.min(.75, ratio));
    packetMain.style.setProperty('--list-fr', S.splitRatio + 'fr');
    packetMain.style.setProperty('--detail-fr', (1 - S.splitRatio) + 'fr');
    splitHandle.setAttribute('aria-valuenow', String(Math.round(S.splitRatio * 100)));
    splitHandle.setAttribute('aria-valuetext', `${Math.round(S.splitRatio * 100)}% packet list, ${Math.round((1 - S.splitRatio) * 100)}% inspection`);
    if (save) persist();
  }
  setSplitRatio(S.splitRatio, false);
  let splitPointerId = null;
  function moveSplitTo(clientX) {
    const bounds = packetMain.getBoundingClientRect();
    const available = bounds.width - splitHandle.offsetWidth;
    if (available <= 0) return;
    setSplitRatio((clientX - bounds.left - splitHandle.offsetWidth / 2) / available, false);
  }
  splitHandle.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    splitPointerId = ev.pointerId;
    splitHandle.setPointerCapture(ev.pointerId);
    splitHandle.classList.add('dragging');
    packetMain.classList.add('is-resizing');
    moveSplitTo(ev.clientX);
  });
  splitHandle.addEventListener('pointermove', ev => {
    if (splitPointerId === ev.pointerId) moveSplitTo(ev.clientX);
  });
  function finishSplitDrag(ev) {
    if (splitPointerId !== ev.pointerId) return;
    splitPointerId = null;
    splitHandle.classList.remove('dragging');
    packetMain.classList.remove('is-resizing');
    persist();
  }
  splitHandle.addEventListener('pointerup', finishSplitDrag);
  splitHandle.addEventListener('pointercancel', finishSplitDrag);
  splitHandle.addEventListener('lostpointercapture', finishSplitDrag);
  splitHandle.addEventListener('keydown', ev => {
    const step = ev.shiftKey ? .05 : .02;
    let next;
    if (ev.key === 'ArrowLeft') next = S.splitRatio - step;
    else if (ev.key === 'ArrowRight') next = S.splitRatio + step;
    else if (ev.key === 'Home') next = .25;
    else if (ev.key === 'End') next = .75;
    else return;
    ev.preventDefault();
    setSplitRatio(next, true);
  });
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
    const nm = NAMES.mapped && NAMES.total ? [NAMES.mapped.in + NAMES.mapped.out, NAMES.total.in + NAMES.total.out] : null;
    if (b && buildMatches() && NAMES.auto && !(nm && nm[1] > 0 && nm[0] === nm[1])) {
      if (!viaHabbo('names:' + b, 'warn', 'New build ' + b, 'Some packet names may be incomplete or approximate for this client version.')) {
        warn.className = 'warn show';
        warn.innerHTML = `Some packet names may be incomplete or approximate for client version <b>${esc(b)}</b>. Verify unfamiliar names.`;
      }
    }
    else if (b && !buildMatches()) {
      const message = bundledOn()
        ? 'Built-in packet names are for a different client version and may be incorrect. Turn them off if they do not match.'
        : 'Built-in packet names are for a different client version and are turned off. Your saved names still work; other packets appear by ID.';
      if (!viaHabbo('names:' + b + ':' + NAMES.build, 'warn', 'Build ' + b, message)) {
        warn.className = 'warn show';
        warn.textContent = `Packet names may not match client version ${b}. ${message}`;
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
  const bt = setInterval(() => {
    const old = namesBuild; refreshBuild();
    if ((H.build && bTries++ > 2) || bTries > 600) clearInterval(bt);
    if (old !== namesBuild) { resummarise(); renderList(); }
    if (themeState.want && !themeState.fresh && !themeState.error) applyTheme();
    if (WS && WS.ready() && !wsState.key && winStyleId() !== 'default') applyWinStyle();
    if (H.launcherUrl) sv2LoadIcons().catch(() => {});
  }, 500);

  // ---------- tabs / more ----------
  let curTab = 'log';
  const POP_TABS = ['log', 'comp', 'hab', 'insp', 'studio'];
  const POP_TITLE = { log: 'Packets', comp: 'Composer', hab: '.hab editor', insp: 'Inspector', studio: 'Studio' };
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
    return { launch, tools, hud, h24: raw.h24 != null ? !!raw.h24 : h24, syncToolsToTheme: !!raw.syncToolsToTheme, gameTheme: raw.gameTheme || null, floorPanel: raw.floorPanel !== false, mtDock: raw.mtDock !== false, adminMode: raw.adminMode === true, windowStyle: typeof raw.windowStyle === 'string' ? raw.windowStyle : 'default', leaderboardVariant: typeof raw.leaderboardVariant === 'string' ? raw.leaderboardVariant : 'all' };
  }
  let SETTINGS = loadSettings();
  mtDockPref = SETTINGS.mtDock !== false;
  if (SETTINGS.h24 !== h24) { h24 = SETTINGS.h24; $('h24').checked = h24; }
  function applyFloorPanel() { try { if (H) { H.floorPanelOn = SETTINGS.floorPanel !== false; } } catch {} }
  applyFloorPanel();
  function applyAdminMode() { try { const A = globalThis.__habboAdmin; if (A) A.set(SETTINGS.adminMode === true); } catch {} }
  applyAdminMode();
  function saveSettings() { lsSet('habboHook.settings', SETTINGS); applyFloorPanel(); applyAdminMode(); mtDockPref = SETTINGS.mtDock !== false; }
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
    applyWinStyle();
  }
  // ---------- window style (Settings > Appearance; built from the client's own window art) ----------
  const WS = globalThis.__habboWinStyle || null;
  const WS_LIST = WS ? WS.styles : [['default', 'Default']];
  const wsState = { seq: 0, key: '', failed: '', loadingId: '', loadingLb: '', status: '' };
  const wsCssCache = new Map();
  function winStyleId() { const id = SETTINGS.windowStyle; return WS && WS.has(id) ? id : 'default'; }
  function wsLabel(id) { const e = WS_LIST.find(x => x[0] === id); return e ? e[1] : id; }
  function syncWsLoading() {
    const busy = !!wsState.loadingId;
    for (const b of root.querySelectorAll('#setWinStyles button[data-ws], .wsp-list button[data-ws]')) {
      b.classList.toggle('loading', busy && b.dataset.ws === wsState.loadingId);
    }
    for (const b of root.querySelectorAll('#setLbVars button[data-lb]')) {
      b.classList.toggle('loading', busy && wsState.loadingId === 'leaderboard' && b.dataset.lb === wsState.loadingLb);
    }
    const note = $('setWsStatus');
    if (note) {
      note.textContent = wsState.status || '';
      note.hidden = !wsState.status;
    }
  }
  function setWsLoading(id, lbv, status) {
    wsState.loadingId = id || '';
    wsState.loadingLb = lbv || '';
    wsState.status = status || '';
    syncWsLoading();
  }
  async function applyWinStyle() {
    const id = winStyleId(), n = ++wsState.seq;
    let st = root.getElementById('habWinStyle');
    if (id === 'default') {
      if (st) st.textContent = '';
      wsState.key = '';
      setWsLoading('', '', '');
      return;
    }
    const lbv = id === 'leaderboard' ? lbVariant() : '';
    if (!WS.ready()) {
      setWsLoading(id, lbv, 'Waiting for Habbo client...');
      return;                                                    // client address not known yet; bt / applyHud retries
    }
    const hud = SETTINGS.hud || defaultHud();
    const synced = SETTINGS.syncToolsToTheme && SETTINGS.gameTheme;
    const tinted = !!((synced && SETTINGS.gameTheme) || (hud.preset !== 'default' && hud.frame));
    const key = id + '|' + lbv + '|' + (tinted ? JSON.stringify([hud, synced ? SETTINGS.gameTheme : null]) : '');
    if (key === wsState.key && st) {
      setWsLoading('', '', '');
      return;
    }
    if (wsCssCache.has(key)) {
      st = root.getElementById('habWinStyle'); if (!st) { st = document.createElement('style'); st.id = 'habWinStyle'; root.appendChild(st); }
      st.textContent = wsCssCache.get(key); wsState.key = key; wsState.failed = '';
      setWsLoading('', '', '');
      return;
    }
    setWsLoading(id, lbv, 'Building ' + wsLabel(id) + ' theme...');
    try {
      const b = await WS.build(id, lbv);
      let css = b.css;
      if (tinted && b.native && TH && typeof TH.recolour === 'function') {
        const frame = pickerHex(synced ? SETTINGS.gameTheme : hud.frame, HABBO_BLUE);
        css = await TH.recolour(css, Object.assign({}, hud, { frame }), { frame: b.native, header: b.native });
      }
      if (n !== wsState.seq) return;
      if (wsCssCache.size >= 40) wsCssCache.delete(wsCssCache.keys().next().value);
      wsCssCache.set(key, css);
      st = root.getElementById('habWinStyle'); if (!st) { st = document.createElement('style'); st.id = 'habWinStyle'; root.appendChild(st); }
      st.textContent = css; wsState.key = key; wsState.failed = '';
      setWsLoading('', '', '');
    } catch (e) {
      if (n !== wsState.seq) return;
      console.debug('[habbo-hook] window style failed', e);
      if (st) st.textContent = ''; wsState.key = '';
      setWsLoading('', '', '');
      if (wsState.failed !== id) { wsState.failed = id; toast('Window style unavailable here'); }
    }
  }
  const LB_VARS = [['all', 'All', '#cbd5da'], ['ach', 'Ach', '#1bc3ed'], ['uncommon', 'Uncommon', '#ffb74d'], ['rare', 'Rare', '#54b94f'], ['epic', 'Epic', '#73a5cd'], ['mythical', 'Mythical', '#9962a6'], ['legendary', 'Legendary', '#c62918'], ['unique', 'Unique', '#fbcc05']];
  function lbVariant() { const v = SETTINGS.leaderboardVariant; return LB_VARS.some(x => x[0] === v) ? v : 'all'; }
  function pickLbVariant(v) {
    SETTINGS.leaderboardVariant = LB_VARS.some(x => x[0] === v) ? v : 'all';
    saveSettings(); fillSettings(); applyWinStyle();
  }
  function fillLbPicker() {
    const box = $('setLbVars'); if (!box) return;
    const show = winStyleId() === 'leaderboard';
    box.hidden = !show;
    const sub = $('setLbSub'); if (sub) sub.hidden = !show;
    const pane = box.closest('.sv2-pane'); if (pane) pane.classList.toggle('sv2-lb', show);
    if (!show) return;
    box.innerHTML = '';
    const cur = lbVariant();
    for (const [id, label, col] of LB_VARS) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.lb = id; b.title = label;
      const dot = document.createElement('i'); dot.style.background = col; b.appendChild(dot);
      b.appendChild(document.createTextNode(label));
      b.className = id === cur ? 'on' : '';
      b.onclick = () => pickLbVariant(id);
      box.appendChild(b);
    }
    lbSwatchColors();
  }
  // Live swatch colours sampled from the client's own leaderboard frame art (runtime only).
  const lbSwatch = {};
  let lbSwatchBusy = false;
  async function lbSwatchColors() {
    const box = $('setLbVars'); if (!box || box.hidden) return;
    const paint = () => { for (const b of box.querySelectorAll('button[data-lb]')) { const c = lbSwatch[b.dataset.lb]; if (c) b.querySelector('i').style.background = c; } };
    paint();
    if (lbSwatchBusy || LB_VARS.every(x => lbSwatch[x[0]])) return;
    const HE = globalThis.__habboHabEdit, HB = globalThis.__habboHab;
    if (!HE || !HB || typeof HE.original !== 'function') return;
    lbSwatchBusy = true;
    try {
      const hab = await HE.original('habbo-window-manager-com');
      const SUFFIX = { all: 'all', ach: 'ach', uncommon: 'rarity_uncommon', rare: 'rarity_1', epic: 'rarity_2', mythical: 'rarity_3', legendary: 'rarity_4', unique: 'rarity_5' };
      await Promise.all(LB_VARS.map(async ([id]) => {
        if (lbSwatch[id]) return;
        let name = 'ubuntu_frame_leaderboard_' + SUFFIX[id] + '_png';
        if (!hab.files.has(name) && id === 'uncommon') for (const n of hab.files.keys()) if (/^ubuntu_frame_leaderboard_rarity_uncom/i.test(n)) { name = n; break; }
        const f = hab.files.get(name); if (!f) return;
        const bytes = await HB.ensure(f);
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
        const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
        const px = g.getImageData(Math.round(bmp.width / 2), 8, 1, 1).data;
        if (px[3] > 200) lbSwatch[id] = '#' + [px[0], px[1], px[2]].map(v => v.toString(16).padStart(2, '0')).join('');
      }));
      paint();
    } catch (e) {} finally { lbSwatchBusy = false; }
  }
  function pickWinStyle(id) {
    SETTINGS.windowStyle = WS && WS.has(id) ? id : 'default';
    saveSettings(); fillSettings(); applyWinStyle();
  }
  function fillSettings() {
    for (const el of root.querySelectorAll('input[name=setLaunch]')) el.checked = el.value === SETTINGS.launch;
    $('setToolExp').checked = SETTINGS.tools.explorer;
    $('setToolDbg').checked = SETTINGS.tools.debug;
    $('setToolPlug').checked = SETTINGS.tools.plugins;
    if ($('setMtDock')) $('setMtDock').checked = SETTINGS.mtDock !== false;
    if ($('setFloorPanel')) $('setFloorPanel').checked = SETTINGS.floorPanel !== false;
    if ($('setAdminMode')) $('setAdminMode').checked = SETTINGS.adminMode === true;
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
    const wsb = $('setWinStyles');
    if (wsb) {
      wsb.innerHTML = '<span>Window style</span>'; wsb.style.display = WS ? '' : 'none';
      for (const [id, label] of WS_LIST) {
        const b = document.createElement('button'); b.type = 'button'; b.dataset.ws = id; b.textContent = label;
        b.className = id === winStyleId() ? 'on' : '';
        b.onclick = () => pickWinStyle(id);
        wsb.appendChild(b);
      }
      wsb.classList.toggle('sv2-has', !!WS);
    }
    fillLbPicker();
    sv2Sync();
    syncWsLoading();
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
  // Settings v2: category rail (remembered for this session only)
  let sv2Pane = 'general';
  function sv2Show(id) {
    const box = $('sv2'); if (!box) return;
    if (!box.querySelector('.sv2-pane[data-pane="' + id + '"]')) id = 'general';
    sv2Pane = id; box.dataset.pane = id;
    for (const p of box.querySelectorAll('.sv2-pane')) p.classList.toggle('show', p.dataset.pane === id);
    for (const b of box.querySelectorAll('.sv2-nav')) { const on = b.dataset.pane === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); }
    const m = box.querySelector('.sv2-main'); if (m) m.scrollTop = 0;
    if (id === 'appearance' && WS && WS.ready && WS.ready() && WS.warm) {
      whenIdle(() => { WS.warm(); }, 1500);
    }
  }
  for (const b of root.querySelectorAll('#sv2 .sv2-nav')) b.onclick = () => sv2Show(b.dataset.pane);
  function sv2Sync() {
    for (const em of root.querySelectorAll('#setwin em[data-hex]')) { const inp = $(em.dataset.hex); if (inp) em.textContent = String(inp.value || '').toLowerCase(); }
    const pb = $('setPresets');
    if (pb) {
      const old = pb.querySelector('.sv2-custom'); if (old) old.remove();
      if ((SETTINGS.hud || {}).preset === 'custom') { const c = document.createElement('span'); c.className = 'sv2-custom'; c.textContent = 'Custom'; c.style.setProperty('--pc', $('setColFrame').value); pb.appendChild(c); }
    }
  }

  // ---------- Settings sidebar icons (client asset libs, loaded at runtime; inline SVG is the fallback) ----------
  const SV2_ICONS = {
    general: { names: ['group_groups_settings_icon', 'group_groups_settings_icon_png'], libs: ['habbo-groups-com', 'habbo-window-manager-com'] },
    appearance: { names: ['inventory_furni_icon_landscape', 'inventory_furni_icon_landscape_png'], libs: ['habbo-window-manager-com', 'habbo-inventory-com'] },
    tools: { names: ['newnavigator_icon_group_owner', 'newnavigator_icon_group_owner_png'], libs: ['habbo-window-manager-com', 'habbo-new-navigator'] },
    system: { names: ['variablefx_icon_shield', 'variablefx_icon_shield_png'], libs: ['habbo-room-object-visualization-lib', 'habbo-window-manager-com'] },
  };
  const sv2IconDone = {};
  let sv2IconBusy = false, sv2IconTries = 0;
  function sv2FindEntry(hab, names) {
    for (const n of names) { const f = hab.files.get(n); if (f) return f; }
    const lower = new Map(); for (const k of hab.files.keys()) lower.set(String(k).toLowerCase(), k);
    for (const n of names) { const k = lower.get(n.toLowerCase()); if (k) return hab.files.get(k); }
    return null;
  }
  async function sv2LoadIcons() {
    const slots = [...root.querySelectorAll('#setwin .sv2-nav-i[data-ico]')];
    if (!slots.length || slots.every(el => sv2IconDone[el.dataset.ico])) return;
    if (sv2IconBusy) return;
    const HE = globalThis.__habboHabEdit, HB = globalThis.__habboHab;
    if (!HE || !HB || typeof HE.original !== 'function') return sv2IconRetry();
    // Wait until the client asset URL is known instead of failing through every bundle.
    if (typeof HE.bundleUrl === 'function' && !HE.bundleUrl('habbo-window-manager-com')) return sv2IconRetry();
    sv2IconBusy = true;
    try {
      await Promise.all(slots.map(async el => {
        const id = el.dataset.ico, spec = SV2_ICONS[id];
        if (!spec || sv2IconDone[id]) return;
        let fetchedAny = false;
        for (const lib of spec.libs) {
          let hab; try { hab = await HE.original(lib); fetchedAny = true; } catch (e) { continue; }
          const f = hab && hab.files ? sv2FindEntry(hab, spec.names) : null;
          if (!f || !/png/i.test(f.mimeType || 'png')) continue;
          try {
            const bytes = await HB.ensure(f);
            const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
            const img = document.createElement('img'); img.className = 'sv2-bico'; img.alt = ''; img.draggable = false;
            img.onload = () => { el.classList.add('sv2-hasimg'); };
            img.onerror = () => { img.remove(); el.classList.remove('sv2-hasimg'); URL.revokeObjectURL(url); };
            img.src = url;
            el.appendChild(img);
            sv2IconDone[id] = true;
          } catch (e) {}
          return;
        }
        // If we successfully checked the known bundles and the icon is not in this client build,
        // keep the inline SVG fallback instead of downloading all 28 .hab bundles.
        if (fetchedAny) sv2IconDone[id] = true;
      }));
    } finally { sv2IconBusy = false; }
    if (!slots.every(el => sv2IconDone[el.dataset.ico])) sv2IconRetry();
  }
  function sv2IconRetry() { if (sv2IconTries++ < 40) setTimeout(() => sv2LoadIcons().catch(() => {}), 500); }
  sv2LoadIcons().catch(() => {});
  function setSettingsOpen(v) {
    const el = $('setwin'); el.classList.toggle('show', v);
    if (v) { fillSettings(); renderHookStatus(); applyTheme(); applySetUi(); sv2Show(sv2Pane); sv2IconTries = 0; sv2LoadIcons().catch(() => {}); clampBox(el); el.style.zIndex = 8; }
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
    if (mode === 'original' || mode === 'skip') return { label: 'Off', cls: 'hk-orig' };
    if (mode === 'fallback') return { label: 'Limited', cls: 'hk-fb' };
    if (mode === 'patched') {
      const ni0 = st.namesInfo, namesGap = !!ni0 && ni0.source === 'auto' && !(ni0.total > 0 && ni0.mapped === ni0.total);
      const adapted = namesGap || (st.anchors && st.anchors.some(a => !a.ok));
      return adapted ? { label: 'Partial', cls: 'hk-ad' } : { label: 'Ready', cls: 'hk-ok' };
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
    const modeTxt = mode === 'patched' ? 'Ready' : mode === 'fallback' ? 'Limited' : mode === 'original' ? 'Off' : 'Starting…';
    const fb = typeof st.fallback === 'function' ? st.fallback() : null;
    const ni = st.namesInfo;
    const namesTxt = !ni ? 'Unavailable' : ni.source === 'built-in' ? 'Available' : ni.source === 'auto' ? (ni.total > 0 && ni.mapped === ni.total ? 'Auto-mapped (' + ni.mapped + '/' + ni.total + ')' : 'Partial; some packets show by ID') : 'Unavailable; packets show by ID';
    const chip = hookChip(st);
    const feat = hookFeatCount(st, fb);
    const hotel = H.hotel || (location.hostname === 'localhost' ? 'localhost' : location.hostname.replace(/^www\./, ''));
    const buildFull = H.build || st.build || '';
    const buildShort = hookBuildLabel(st);
    const bar = $('hkBar'), bEl = $('hkBuild'), hEl = $('hkHotel'), cEl = $('hkChip'), fEl = $('hkFeat');
    if (bEl) { bEl.textContent = buildShort; bEl.title = buildFull || 'Build not detected yet'; }
    if (hEl) { hEl.textContent = hotel; hEl.title = hotel; }
    if (cEl) { cEl.textContent = chip.label; cEl.className = 'hkchip ' + chip.cls; }
    const featTxt = feat && feat.ok < feat.total ? feat.ok + '/' + feat.total + ' features' : '';
    if (fEl) fEl.textContent = featTxt;
    if (bar) bar.title = [buildFull || 'detecting…', hotel, chip.label, featTxt].filter(Boolean).join(' · ');
    const vEl = $('sv2Ver'); if (vEl) vEl.textContent = H.extVersion ? 'v' + H.extVersion : '';
    const dEl = $('sv2Dot'); if (dEl) dEl.className = 'sv2-dot ' + (chip.cls === 'hk-ok' || chip.cls === 'hk-ad' ? 'ok' : chip.cls === 'hk-fb' ? 'warn' : chip.label === '…' ? '' : 'bad');

    const statusTxt = chip.label === '…' ? modeTxt : chip.label;
    const namesOk = !!ni && ni.source === 'built-in';
    let html = `<div class="kv"><span>Extension</span><b>${esc(String(H.extVersion || '?'))}</b><span>Client build</span><b>${esc(buildFull || '?')}</b><span>Hotel</span><b>${esc(hotel)}</b>` +
      `<span>Status</span><b class="${chip.cls === 'hk-ok' || chip.cls === 'hk-ad' ? 'ok' : chip.cls === 'hk-fb' ? 'fb' : 'hkm'}">${esc(statusTxt)}</b>` +
      (namesOk ? '' : `<span>Packet names</span><span>${esc(namesTxt)}</span>`) + '</div>';
    if (st.anchors && st.anchors.length) {
      const missing = [], limited = [];
      for (const a of st.anchors) {
        const fbOff = a.viaFallback && (a.name === 'inject' || a.name === 'field-types');
        const cls = a.ok ? 'ok' : a.viaFallback && !fbOff ? 'fb' : 'bad';
        if (cls === 'fb') limited.push(a.feature || a.name); else if (cls === 'bad') missing.push(a.feature || a.name);
      }
      if (missing.length) html += `<div class="hkwarn bad">Unavailable: ${missing.map(esc).join(', ')}</div>`;
      if (limited.length) html += `<div class="hkwarn fb">Limited: ${limited.map(esc).join(', ')}</div>`;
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
    if (!(await ask('Re-detect client', 'Try detecting this client version again? The page will reload.', 'Re-detect'))) return;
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
  if ($('setAdminMode')) $('setAdminMode').onchange = e => { SETTINGS.adminMode = e.target.checked; saveSettings(); toast(e.target.checked ? 'Admin mode on' : 'Admin mode off'); };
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
  function resetAppearance() { SETTINGS.syncToolsToTheme = false; SETTINGS.windowStyle = 'default'; SETTINGS.leaderboardVariant = 'all'; pickPreset('default'); toast('Appearance reset to default'); }
  function resetTools() { SETTINGS.tools = { explorer: true, plugins: true, debug: true }; SETTINGS.floorPanel = true; SETTINGS.mtDock = true; SETTINGS.adminMode = false; saveSettings(); fillSettings(); applyToolVis(); syncMtDock(); toast('Mod Tools items reset'); }
  function resetAdvanced() { h24 = false; SETTINGS.h24 = false; $('h24').checked = false; saveSettings(); persist(); fillSettings(); renderList(); toast('Time format reset to 12-hour'); }
  function resetAllSettings() {
    resetLaunch(); resetKeys();
    SETTINGS.syncToolsToTheme = false; SETTINGS.windowStyle = 'default'; SETTINGS.leaderboardVariant = 'all'; SETTINGS.tools = { explorer: true, plugins: true, debug: true }; SETTINGS.floorPanel = true; SETTINGS.mtDock = true; SETTINGS.adminMode = false;
    h24 = false; SETTINGS.h24 = false; $('h24').checked = false; saveSettings(); persist();
    pickPreset('default'); applyToolVis(); syncMtDock(); fillSettings(); renderList();
    toast('All settings reset');
  }
  for (const b of root.querySelectorAll('#setwin [data-reset]')) b.onclick = () => {
    if (id === 'all' && b.dataset.armed !== '1') {
      b.dataset.armed = '1'; b.classList.add('confirm'); b.textContent = 'Click to confirm';
      clearTimeout(+b.dataset.armT || 0);
      b.dataset.armT = String(setTimeout(() => { b.dataset.armed = ''; b.classList.remove('confirm'); b.textContent = 'Reset all settings'; }, 3000));
      return;
    }
    if (id === 'all') { b.dataset.armed = ''; b.classList.remove('confirm'); b.textContent = 'Reset all settings'; clearTimeout(+b.dataset.armT || 0); }

    const id = b.dataset.reset;
    if (id === 'launch') resetLaunch();
    else if (id === 'keys') resetKeys();
    else if (id === 'appearance') resetAppearance();
    else if (id === 'tools') resetTools();
    else if (id === 'advanced') resetAdvanced();
    else if (id === 'all') resetAllSettings();
    else if (id === 'clientui') { const cu = globalThis.__habboPlugins && globalThis.__habboPlugins.clientUI; const n = cu ? cu.restoreAll() : 0; toast(n ? 'Client UI restored' : 'Nothing to restore'); }
  };
  function syncHudFromGame(css) {
    const hex = pickerHex(css, HABBO_BLUE);
    SETTINGS.gameTheme = hex;
    saveSettings();
    if (!SETTINGS.syncToolsToTheme) return;
    fillSettings(); applyHud();
  }
  applyToolVis();

  // ---------- composer ----------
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
    const matches = new Set();
    for (const [h, t] of Object.entries(NAMES.out || {})) if (t.n && t.n.toLowerCase() === v.toLowerCase()) matches.add(+h);
    for (const [k, u] of Object.entries(names)) if (k.startsWith('out:') && u.n && u.n.toLowerCase() === v.toLowerCase()) matches.add(+k.slice(4));
    return matches.size === 1 ? [...matches][0] : null;
  }
  function showComposerError(message) {
    lastParsed = null;
    const out = $('cVal'); out.className = 'val invalid'; out.innerHTML = `<span class="e"><b>Needs attention:</b> ${esc(message)}</span>`;
    $('cBytes').textContent = ''; setBtns();
  }
  function explainParseError(err) {
    const message = String(err && err.message || err);
    if (message === 'empty') return 'Enter a packet expression, or enter a header above and choose Build fields.';
    if (/^can't read /.test(message)) {
      const m = / at position (\d+)$/.exec(message);
      return `Could not read the expression${m ? ` near character ${+m[1] + 1}` : ''}. Check braces, field types, and values.`;
    }
    if (/^unterminated string/.test(message)) return 'A string field is missing its closing quote or brace.';
    if (message === 'start with {h:N} or {out:Name}') return 'Start with a header, for example {h:2482} or {out:MoveAvatar}.';
    if (message === 'only one header per packet') return 'Use one header at the start of the expression.';
    if (message === 'header out of range') return 'Header IDs must be between 0 and 32767.';
    if (message === 'string too long') return 'This string is too long to encode in one packet field.';
    const ambiguous = /^name (.+) is ambiguous$/.exec(message);
    if (ambiguous) return `${ambiguous[1]} matches more than one header. Use its numeric ID instead.`;
    if (/^no (in|out) header named /.test(message)) return `That header name is not in the built-in table. Check the spelling or use its numeric ID.`;
    const range = /^[a-z] value (.+) out of range (.+)$/.exec(message);
    if (range) return `The value ${range[1]} is outside the allowed range ${range[2]}.`;
    return `Could not build this packet: ${message}`;
  }
  function explainValidationError(message) {
    if (/^header \d+ is not an outgoing header/.test(message)) return 'This header is not recognized as outgoing for the selected client build. Check the ID or build selection.';
    if (/^no known structure for out /.test(message)) return 'No field structure is known for this header. Sending is blocked unless you explicitly allow a structure mismatch.';
    const count = /^field count: expected (\d+) \(([^)]*)\), got (\d+) \(([^)]*)\)$/.exec(message);
    if (count) return `This header expects ${count[1]} fields (${count[2] || 'none'}); the expression has ${count[3]} (${count[4] || 'none'}).`;
    const field = /^field (\d+): expected (.+), got (.+)$/.exec(message);
    if (field) return `Field ${field[1]} should be ${field[2]}, but is set to ${field[3]}.`;
    if (message === 'this is an incoming header; use "inject to client" for those, not send') return 'This is an incoming packet. Change Direction to “To client” to run the client-side packet checks.';
    return message;
  }
  function fillForm() {
    const h = headOf($('cHead').value); const box = $('cFields'); box.innerHTML = '';
    if (h == null) {
      $('cHeadInfo').textContent = 'No matching header. Try an ID or select a suggestion.';
      showComposerError('Enter a known header ID or choose a suggested header name.'); return;
    }
    const ex = C.expected(h, bundledOn() ? NAMES : { out: {} }, S.entries), t = ex.t;
    $('cHeadInfo').textContent = `${t && t.n ? t.n : 'unnamed'} · ${ex.sig == null ? 'field structure unknown' : `fields ${ex.sig || '(none)'}`} · ${({ observed: 'seen in your traffic', static: 'known from client code', 'static-partial': 'partly known from client code', 'unknown-structure': 'structure unknown', 'unknown-header': 'not in table' })[ex.src]}`;
    const sig = ex.sig || '', L = (t && t.L) || [];
    if (!sig) { $('cExpr').value = `{h:${h}}`; $('cDir').value = 'out'; validateNow(); return; }
    [...sig].forEach((ty, i) => {
      if (ty === '*') return;
      const opts = ['i', 's', 'B', 'b', 'u', 'l', 'd'].map(x => `<option value="${x}"${x === (ty === '?' ? 'i' : ty) ? ' selected' : ''}>${C.TN[x]}</option>`).join('');
      const label = L[i] || `Field ${i + 1}`, safeLabel = esc(label);
      box.insertAdjacentHTML('beforeend', `<label for="cValue${i}">${safeLabel}</label><select data-i="${i}" class="fty" aria-label="${safeLabel} type"${ty !== '?' ? ' disabled' : ''}>${opts}</select><input type="text" id="cValue${i}" class="fv" data-i="${i}" aria-label="${safeLabel} value" title="Enter ${safeLabel.toLowerCase()} as ${C.TN[ty] || 'a value'}" value="${ty === 's' ? '' : ty === 'B' ? 'false' : '0'}">`);
    });
    const sync = () => {
      const fields = [];
      for (const inp of box.querySelectorAll('.fv')) {
        const ty = box.querySelector(`.fty[data-i="${inp.dataset.i}"]`).value, v = inp.value, label = L[+inp.dataset.i] || `Field ${+inp.dataset.i + 1}`, trimmed = v.trim();
        if (ty === 's') { fields.push({ t: ty, v }); continue; }
        if (ty === 'B') {
          if (!/^(true|false|1|0|yes|no)$/i.test(trimmed)) { showComposerError(`${label} must be true or false.`); return; }
          fields.push({ t: ty, v: /^(1|true|yes)$/i.test(trimmed) }); continue;
        }
        if (!trimmed) { showComposerError(`${label} needs a value.`); return; }
        if (ty === 'l') {
          if (!/^-?\d+$/.test(trimmed)) { showComposerError(`${label} must be a whole number.`); return; }
          fields.push({ t: ty, v: trimmed }); continue;
        }
        const number = Number(trimmed);
        if (!Number.isFinite(number)) { showComposerError(`${label} must be a number.`); return; }
        if (['i', 'b', 'u'].includes(ty) && !Number.isInteger(number)) { showComposerError(`${label} must be a whole number.`); return; }
        fields.push({ t: ty, v: number });
      }
      $('cExpr').value = C.expr(h, fields); $('cDir').value = 'out'; validateNow();
    };
    box.oninput = ev => { if (ev.target.classList.contains('fv')) sync(); }; box.onchange = ev => { if (ev.target.tagName === 'SELECT') sync(); }; sync();
  }
  $('cForm').onclick = fillForm;
  $('cHead').addEventListener('keydown', x => { if (x.key === 'Enter') fillForm(); });
  function validateNow() {
    const out = $('cVal'), dir = $('cDir').value; lastParsed = null;
    let p; try { p = C.parse($('cExpr').value, NAMES, dir); } catch (err) { showComposerError(explainParseError(err)); return; }
    if (/^\{(in|out):/.test($('cExpr').value.trim())) { $('cDir').value = p.dir; if (typeof syncCDirSeg === 'function') syncCDirSeg(); }
    lastParsed = p;
    const tblN = bundledOn() ? NAMES : { in: {}, out: {} };
    const v = checkParsed(p, tblN);
    p.v = v;
    const nm = (tblN[p.dir][p.h] || {}).n;
    out.className = `val ${v.ok ? 'valid' : 'invalid'}`;
    out.innerHTML = (v.ok ? `<span class="ok">Checks passed</span> · ${p.dir === 'out' ? 'To server' : 'To client'} · Header ${p.h}${nm ? ' · ' + esc(nm) : ''} · ${p.fields.length} fields` : v.errors.map(e => `<div class="e">✗ ${esc(explainValidationError(e))}</div>`).join('')) + v.warnings.map(w => `<div class="w">! ${esc(w)}</div>`).join('');
    const hex = D.hexLine(p.payload);
    $('cBytes').textContent = `${p.payload.length} payload bytes · hex preview: ${hex ? hex.slice(0, 300) : '(empty)'}${hex.length > 300 ? ' … (truncated)' : ''}`;
    setBtns();
  }
  function checkParsed(p, tblN) {
    let v;
    if (p.dir === 'out') {
      v = C.validate(p, C.expected(p.h, tblN, S.entries));
      const t = buildMatches() ? NAMES.out[p.h] : tblN.out[p.h]; if (t && t.n && NO_SEND.test(t.n)) v = { ok: false, hard: true, errors: ['This packet cannot be sent from Composer.'], warnings: [] };
    } else {
      const t = tblN.in[p.h]; v = { ok: true, errors: [], warnings: ['Invalid packets may crash the client.'] };
      if (!t) { v.ok = false; v.errors.push(`${p.h} is not an incoming header in the table`); }
      else if (t.p != null) { const r = D.decode({ dir: 'in', h: p.h, data: p.payload }, t); if (r.source !== 'parser' && r.source !== 'parser-partial') { v.ok = false; v.errors.push(`payload does not match the expected packet fields (${t.p})`); } else if (t.x === 2) v.warnings.push('This packet could only be partially checked; verify it before using it.'); }
      else v.warnings.push('No packet structure is available, so this packet could not be fully checked.');
    }
    return v;
  }
  function connState() { try { return MANUAL ? MANUAL.live() : false; } catch { return false; } }
  function setBtns() {
    const p = lastParsed, ov = $('cOv').checked;
    const can = p && (p.v.ok || (ov && !p.v.hard));
    $('cSend').disabled = !(can && p.dir === 'out');
    $('cInj').disabled = !(can && p.dir === 'in');
    $('cSend').title = connState() ? 'Send this packet to the game server.' : 'Connect to the game before sending.';
  }
  function syncCDirSeg() {
    const seg = $('cDirSeg'); if (!seg) return;
    const v = $('cDir').value;
    for (const b of seg.querySelectorAll('button[data-cdir]')) b.classList.toggle('on', b.dataset.cdir === v);
  }
  if ($('cDirSeg')) $('cDirSeg').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-cdir]'); if (!b) return;
    $('cDir').value = b.dataset.cdir; syncCDirSeg(); validateNow();
  });
  $('cExpr').addEventListener('input', validateNow); $('cDir').onchange = () => { syncCDirSeg(); validateNow(); }; $('cOv').onchange = setBtns;
  syncCDirSeg();
  function doSend(ev) {
    if (!ev || !ev.isTrusted) { toast(NOT_TRUSTED); return false; }
    if (!MANUAL) { toast('Not sent: manual send is unavailable on this page'); return false; }
    validateNow(); const p = lastParsed;
    if (!p || p.dir !== 'out' || $('cSend').disabled) { toast(p ? 'Not sent: fix the errors or tick override' : 'Not sent'); return false; }
    try { MANUAL.send(p.h, p.payload, p.sig.replace(/r/g, 'b')); toast(`Sent out ${p.h} (${p.payload.length} bytes)`); addHistory('out', p.h, $('cExpr').value); return true; }
    catch (err) { toast('Send failed: ' + err.message); return false; }
  }
  $('cSend').onclick = doSend;
  $('cInj').onclick = ev => {
    if (!ev || !ev.isTrusted) { toast(NOT_TRUSTED.replace('sent', 'injected').replace('Send', 'Inject')); return; }
    validateNow(); const p = lastParsed; if (!p || p.dir !== 'in' || $('cInj').disabled || !MANUAL) return;
    try { MANUAL.inject(p.h, p.payload); toast(`Injected in ${p.h} to the client`); addHistory('in', p.h, $('cExpr').value); } catch (err) { toast('Inject failed: ' + err.message); }
  };
  function openInComposer(dir, expr) { setTab('comp'); $('cDir').value = dir; if (typeof syncCDirSeg === 'function') syncCDirSeg(); $('cExpr').value = expr; $('cOv').checked = false; validateNow(); }

  // ----- composer: recent sends -----
  const HIST_KEY = 'habboHook.composerHistory', HIST_CAP = 50;
  let hist = (() => { const v = lsGet(HIST_KEY, []); return Array.isArray(v) ? v.filter(x => x && typeof x.expr === 'string' && (x.dir === 'in' || x.dir === 'out')).slice(0, HIST_CAP) : []; })();
  function addHistory(dir, h, expr) {
    expr = String(expr || '').trim(); if (!expr) return;
    hist = hist.filter(x => !(x.dir === dir && x.expr === expr));
    hist.unshift({ t: Date.now(), dir, h, expr });
    if (hist.length > HIST_CAP) hist.length = HIST_CAP;
    lsSet(HIST_KEY, hist); renderHistory();
  }
  function histName(x) { const l = label(x.dir, x.h); return l && l.kind !== 'hint' && l.text ? l.text : String(x.h); }
  function renderHistory() {
    $('cHistN').textContent = hist.length ? `(${hist.length})` : '';
    $('cHistClr').disabled = !hist.length;
    const box = $('cHist'); if (!box.closest('details').open) return;
    box.innerHTML = hist.length ? hist.map((x, i) => `<div class="c-row" data-i="${i}"><span class="ctm" title="${esc(fmtFull(x.t))}">${esc(fmtTime(x.t))}</span><span class="dirb ${x.dir}">${x.dir === 'in' ? 'IN' : 'OUT'}</span><span class="cx" title="${esc(x.expr)}">${esc(histName(x))} · ${esc(x.expr)}</span><button data-a="load">Load</button><button data-a="send">${x.dir === 'in' ? 'Inject' : 'Resend'}</button><button data-a="batch" title="Add to batch">+ Batch</button></div>`).join('') : '<div class="empty">No sends yet.</div>';
  }
  $('cHistBox').addEventListener('toggle', renderHistory);
  $('cHist').onclick = ev => {
    const b = ev.target.closest('button[data-a]'), row = b && b.closest('.c-row'); if (!row) return;
    const x = hist[+row.dataset.i]; if (!x) return;
    if (b.dataset.a === 'load') openInComposer(x.dir, x.expr);
    else if (b.dataset.a === 'send') { openInComposer(x.dir, x.expr); if (x.dir === 'out') doSend(ev); else $('cInj').onclick(ev); }
    else if (b.dataset.a === 'batch') { batchAppend(x.expr); toast('Added to batch'); }
  };
  $('cHistClr').onclick = () => { hist = []; lsSet(HIST_KEY, hist); renderHistory(); toast('History cleared'); };
  renderHistory();

  // ----- composer: batch send -----
  const BATCH_MAX = 100;
  let batch = null;
  const batchSt = t => { $('cBatchSt').textContent = t || ''; };
  function batchAppend(expr) {
    const ta = $('cBatch'), v = ta.value.replace(/\s+$/, '');
    ta.value = (v ? v + '\n' : '') + String(expr || '').trim(); $('cBatchBox').open = true;
  }
  function batchLines() { return $('cBatch').value.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('//')); }
  function checkLine(text) {
    let p; try { p = C.parse(text, NAMES, 'out'); } catch (err) { return { err: explainParseError(err) }; }
    const v = checkParsed(p, bundledOn() ? NAMES : { in: {}, out: {} }); p.v = v;
    if (!(v.ok || ($('cOv').checked && !v.hard))) return { err: explainValidationError(v.errors[0] || 'failed checks') };
    return { p };
  }
  function batchStop(msg) {
    if (batch && batch.timer) clearTimeout(batch.timer);
    batch = null; $('cBatchGo').disabled = false; $('cBatchStop').disabled = true; $('cBatch').disabled = false; batchSt(msg);
  }
  function batchStep() {
    if (!batch) return;
    const p = batch.items[batch.i];
    try {
      if (p.dir === 'out') MANUAL.send(p.h, p.payload, p.sig.replace(/r/g, 'b')); else MANUAL.inject(p.h, p.payload);
    } catch (err) { batchStop(`Stopped at line ${batch.i + 1} · ${batch.sent} sent: ${err.message}`); return; }
    batch.i++;
    batch.sent++;
    if (batch.i >= batch.items.length) {
      if (batch.round < batch.rounds) { batch.round++; batch.i = 0; }
      else { const n = batch.sent; batchStop(`Done · ${n} sent`); toast(`Batch done · ${n} sent`); return; }
    }
    batchSt(`${batch.rounds > 1 ? `Round ${batch.round} / ${batch.rounds} · ` : ''}${batch.i} / ${batch.items.length}`);
    batch.timer = setTimeout(batchStep, batch.delay);
  }
  $('cBatchAdd').onclick = () => { const v = $('cExpr').value.trim(); if (!v) { toast('Nothing to add'); return; } batchAppend(v); };
  $('cBatchGo').onclick = ev => {
    if (!ev || !ev.isTrusted) { toast(NOT_TRUSTED); return; }
    if (batch) return;
    if (!MANUAL) { toast('Not sent: manual send is unavailable on this page'); return; }
    if (!connState()) { batchSt('Not connected'); return; }
    const lines = batchLines();
    if (!lines.length) { batchSt('Batch is empty'); return; }
    if (lines.length > BATCH_MAX) { batchSt(`Max ${BATCH_MAX} lines`); return; }
    const items = [];
    for (let i = 0; i < lines.length; i++) { const r = checkLine(lines[i]); if (r.err) { batchSt(`Line ${i + 1}: ${r.err}`); return; } items.push(r.p); }
    const delay = Math.max(300, Math.min(60000, Math.round(+$('cBatchDelay').value) || 500)); $('cBatchDelay').value = delay;
    const rounds = Math.max(1, Math.min(1000, Math.round(+$('cBatchRep').value) || 1)); $('cBatchRep').value = rounds;
    batch = { items, i: 0, delay, timer: 0, round: 1, rounds, sent: 0 };
    $('cBatchGo').disabled = true; $('cBatchStop').disabled = false; $('cBatch').disabled = true;
    batchStep();
  };
  $('cBatchStop').onclick = () => { if (batch) { const done = batch.sent; batchStop(`Stopped · ${done} sent`); } };

  // ----- traffic rules: block or replace live packets -----
  const RULE_KEY = 'habboHook.trafficRules', RULE_MAX = 30;
  const TR = { on: false, rules: [], compiled: [], hits: new Map(), errs: new Map(), hitT: 0 };
  { const v = lsGet(RULE_KEY, []); TR.rules = Array.isArray(v) ? v.filter(r => r && typeof r === 'object').slice(0, RULE_MAX).map(r => ({ id: String(r.id || Math.random().toString(36).slice(2)), on: r.on !== false, dir: r.dir === 'out' ? 'out' : 'in', match: String(r.match || ''), action: r.action === 'replace' ? 'replace' : 'block', expr: String(r.expr || '') })) : []; }
  const outVetoOk = () => { try { return !!(H.status && Array.isArray(H.status.anchors) && H.status.anchors.some(a => a.name === 'out-veto' && a.ok)); } catch { return false; } };
  const ruleKeys = r => String(r.match || '').split(/[\s,;]+/).filter(Boolean).map(s => s.toLowerCase());
  function compileRules() {
    TR.compiled = TR.rules.filter(r => r.on && ruleKeys(r).length && !(r.dir === 'out' && r.action === 'replace'))
      .map(r => ({ r, keys: new Set(ruleKeys(r)), reps: new Map() }));
    TR.errs.clear();
  }
  function saveRules() { lsSet(RULE_KEY, TR.rules); compileRules(); renderRuleState(); }
  function ruleHit(c, err) {
    TR.hits.set(c.r.id, (TR.hits.get(c.r.id) || 0) + 1);
    if (err) TR.errs.set(c.r.id, err);
    if (!TR.hitT) TR.hitT = setTimeout(() => { TR.hitT = 0; renderRuleHits(); }, 400);
  }
  function repPayload(c, h) {
    if (c.reps.has(h)) return c.reps.get(h);
    let out = null;
    try {
      const raw = c.r.expr.trim(), text = /^\{(h|in|out):/.test(raw) ? raw : `{h:${h}}${raw}`;
      const p = C.parse(text, NAMES, 'in');
      out = p.h === h ? p.payload : { err: 'Header does not match' };
    } catch (err) { out = { err: explainParseError(err) }; }
    c.reps.set(h, out); return out;
  }
  const ruleMatch = (c, dir, h, name) => c.r.dir === dir && (c.keys.has(String(h)) || (!!name && c.keys.has(String(name).toLowerCase())));
  function trafficOut(h, name) {
    if (!TR.on) return false;
    for (const c of TR.compiled) if (ruleMatch(c, 'out', h, name)) { ruleHit(c); return true; }
    return false;
  }
  function trafficIn(h, name) {
    if (!TR.on) return false;
    for (const c of TR.compiled) {
      if (!ruleMatch(c, 'in', h, name)) continue;
      if (c.r.action === 'block') { ruleHit(c); return true; }
      const rp = repPayload(c, h);
      if (rp instanceof Uint8Array) { ruleHit(c); return rp.slice(); }
      ruleHit(c, rp && rp.err); return false;
    }
    return false;
  }
  const activeRules = () => TR.on ? TR.compiled.length : 0;
  function trafficLabel() { try { const n = activeRules(); return n ? ` · ${n} traffic rule${n === 1 ? '' : 's'} on` : ''; } catch { return ''; } }
  function renderRuleState() {
    const n = activeRules(), g = $('ruleBdg');
    g.textContent = n ? 'rules' : ''; g.title = n ? `${n} traffic rule${n === 1 ? '' : 's'} on` : ''; g.classList.toggle('show', n > 0);
    $('cRuleN').textContent = TR.rules.length ? `(${TR.compiled.length} of ${TR.rules.length} enabled${TR.on ? '' : ', off'})` : '';
    $('cRulesOn').checked = TR.on;
    $('cRuleSt').textContent = TR.on && TR.rules.some(r => r.on && r.dir === 'out') && !outVetoOk() ? 'Outgoing rules unavailable on this client' : '';
    const st = $('stat'); if (st) { renderStatus(); st.classList.toggle('rules-on', n > 0); }
    const me = $('mtExp'); if (me) me.textContent = n ? 'Explorer · Rules on' : 'Explorer';
  }
  function renderRuleHits() {
    for (const row of $('cRules').querySelectorAll('.c-row[data-id]')) {
      const id = row.dataset.id, el = row.querySelector('.hits'); if (!el) continue;
      el.textContent = String(TR.hits.get(id) || 0); const e = TR.errs.get(id); el.title = e ? 'Replace failed: ' + e : 'Matches this session';
    }
  }
  function renderRules() {
    const box = $('cRules'); if (!box.closest('details').open) return;
    box.innerHTML = TR.rules.length ? TR.rules.map(r => `<div class="c-row" data-id="${esc(r.id)}"><input type="checkbox" data-k="on" title="Enable"${r.on ? ' checked' : ''}><select data-k="dir" title="Direction"><option value="in"${r.dir === 'in' ? ' selected' : ''}>Incoming</option><option value="out"${r.dir === 'out' ? ' selected' : ''}>Outgoing</option></select><input type="text" data-k="match" value="${esc(r.match)}" placeholder="IDs or names" title="Header IDs or names, comma separated"><select data-k="action" title="Action"><option value="block"${r.action === 'block' ? ' selected' : ''}>Block</option>${r.dir === 'in' ? `<option value="replace"${r.action === 'replace' ? ' selected' : ''}>Replace</option>` : ''}</select>${r.dir === 'in' && r.action === 'replace' ? `<input type="text" data-k="expr" value="${esc(r.expr)}" placeholder="Fields, e.g. {i:1}{s:&quot;x&quot;}" title="Replacement fields">` : ''}<span class="hits">0</span><button data-a="del" title="Remove rule">x</button></div>`).join('') : '<div class="empty">No rules yet.</div>';
    renderRuleHits(); markRuleErrors();
  }
  function markRuleErrors() {
    for (const row of $('cRules').querySelectorAll('.c-row[data-id]')) {
      const r = TR.rules.find(x => x.id === row.dataset.id), inp = row.querySelector('input[data-k="expr"]'); if (!r || !inp) continue;
      let bad = false; const raw = r.expr.trim();
      try { C.parse(/^\{(h|in|out):/.test(raw) ? raw : '{h:0}' + raw, NAMES, 'in'); } catch { bad = true; }
      inp.classList.toggle('bad', bad); inp.title = bad ? 'Check the fields' : 'Replacement fields';
    }
  }
  $('cRuleBox').addEventListener('toggle', renderRules);
  $('cRules').addEventListener('change', ev => {
    const row = ev.target.closest('.c-row[data-id]'), k = ev.target.dataset.k; if (!row || !k) return;
    const r = TR.rules.find(x => x.id === row.dataset.id); if (!r) return;
    if (k === 'on') r.on = ev.target.checked;
    else if (k === 'dir') { r.dir = ev.target.value; if (r.dir === 'out') r.action = 'block'; }
    else if (k === 'action') r.action = ev.target.value;
    else r[k] = ev.target.value;
    saveRules(); if (k === 'dir' || k === 'action') renderRules(); else markRuleErrors();
  });
  $('cRules').addEventListener('input', ev => { if (ev.target.dataset.k === 'expr' || ev.target.dataset.k === 'match') { const row = ev.target.closest('.c-row[data-id]'); const r = row && TR.rules.find(x => x.id === row.dataset.id); if (r) { r[ev.target.dataset.k] = ev.target.value; saveRules(); markRuleErrors(); } } });
  $('cRules').onclick = ev => {
    const b = ev.target.closest('button[data-a="del"]'), row = b && b.closest('.c-row[data-id]'); if (!row) return;
    TR.rules = TR.rules.filter(x => x.id !== row.dataset.id); TR.hits.delete(row.dataset.id); saveRules(); renderRules();
  };
  $('cRuleAdd').onclick = () => {
    if (TR.rules.length >= RULE_MAX) { toast(`Max ${RULE_MAX} rules`); return; }
    const sel = S.selected != null ? S.entries.find(x => x.seq === S.selected) : null;
    TR.rules.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), on: true, dir: sel ? sel.dir : 'in', match: sel ? String(sel.h) : '', action: 'block', expr: '' });
    saveRules(); $('cRuleBox').open = true; renderRules();
    const inp = $('cRules').querySelector('.c-row:last-child input[data-k="match"]'); if (inp) inp.focus();
  };
  $('cRulesOn').onchange = ev => { TR.on = ev.target.checked; renderRuleState(); toast(TR.on ? 'Traffic rules on' : 'Traffic rules off'); };
  compileRules();
  const TRAFFIC = Object.freeze({ out: (h, name) => trafficOut(h, name), in: (h, name) => trafficIn(h, name) });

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
  const habS = { bundle: null, hab: null, edits: { files: {} }, file: null, inited: false, ed: null, items: [], mode: 'files', previewRefresh: null, previewZoom: 1 };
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
  function petColorHex(profile) {
    const color = profile && profile.color != null ? String(profile.color).trim().replace(/^#|^0x/i, '') : '';
    if (/^[0-9a-f]{6}$/i.test(color)) return '#' + color.toLowerCase();
    if (/^[0-9a-f]{3}$/i.test(color)) return '#' + color.split('').map(part => part + part).join('').toLowerCase();
    return null;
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
      const hs = lsGet('habboHook.habSearch', {}); $('hAll').checked = hs.all !== false; $('hCont').checked = !!hs.content; $('hPacks').checked = !!hs.packs;
      if (HE.onRecent) HE.onRecent(() => { if (habS.mode === 'recent') habRecentList(); else if (habS.inited) habFillBundles($('hBundle').value); });
    }
    habFillBundles($('hBundle').value || habS.bundle || 'habbo-window-manager-com');
    if (!habS.hab && habS.mode !== 'recent') habList();
  }
  const habPrefs = () => lsSet('habboHook.habSearch', { all: $('hAll').checked, content: $('hCont').checked, packs: $('hPacks').checked });
  const kindOf = f => {
    if (/^habbo_window_layout|_layout_xml$|_xml$/.test(f.name) && /layout/.test(f.name)) return 'layout';
    if (/png|jpe?g|gif/.test(f.mimeType || '')) return 'img';
    if (/xml/.test(f.mimeType || '') || /_xml$/.test(f.name)) return 'xml';
    if (HB.isText(f)) return 'text';
    if (looksLikePalette(f.name, HB.fileLen ? HB.fileLen(f) : f.length)) return 'bin'; // palette - still binary, but viewer knows
    return 'bin';
  };
  // Leave the Search packs view (its full-width layout hides the editor pane).
  function habExitPackSearch() {
    if (habS.mode !== 'search' && !habBox().classList.contains('searching')) return false;
    habBox().classList.remove('searching');
    clearTimeout(habPackSearchT); habPackSearchTok++;
    if (habS.mode === 'search') habS.mode = 'files';
    return true;
  }
  async function habOpen() {
    if (!await habLeave()) return; habEdClose(); habS.file = null; habExitPackSearch();
    habS.previewZoom = 1;
    const b = $('hBundle').value; habS.mode = 'files'; $('hFiles').innerHTML = '<div class="empty">Loading ' + esc(packLabel(b)) + '…</div>';
    try {
      await habLoad(b); habList();
      const selected = await habOpenDefaultFile();
      if (selected.note) toast(selected.note);
    }
    catch (err) { $('hFiles').innerHTML = `<div class="empty">Could not open ${esc(packLabel(b))}: ${esc(err.message)}</div>`; }
  }
  async function habLoad(b, urlHint) {
    if (habS.bundle === b && habS.hab && !urlHint) return;
    habS.palFile = null;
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
    const wasSprites = !!(habS.ed && habS.ed.isSprites);
    habEdClose(); habS.file = null;
    habS.previewZoom = 1;
    habBox().classList.remove('searching');
    habS.mode = 'files';
    // A pack opened from a Packs search hit: drop the query so the pack's own file list shows (it would otherwise stay filtered by the search text).
    if ($('hQ').value) $('hQ').value = '';
    $('hFiles').innerHTML = '<div class="empty">Loading ' + esc(packLabel(openId)) + '…</div>';
    habMeta(packLabel(openId), 'Reading pack index…');
    try {
      await habLoad(openId, openUrl);
      habList();
      const selected = await habOpenDefaultFile();
      if (wasSprites && SP && SP.canPreview && SP.canPreview(habS.hab)) await habSprites();
      const file = selected.name ? ` · ${selected.name}` : '';
      const note = selected.note ? ` (${selected.note})` : '';
      toast(`Opened ${packLabel(openId)}${file}${note}`);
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
    if (!await habLeave()) return; habEdClose(); habS.file = null; habExitPackSearch(); habRecentList();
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
  function habPackIconEls(p, kind) {
    const ph = document.createElement('div');
    ph.className = 'pks-ph';
    ph.textContent = (p.icon ? (p.name || '?') : (kind || '?')).slice(0, 2);
    if (!p.icon) return [ph];
    ph.style.display = 'none';
    const img = document.createElement('img');
    img.className = 'pks-ico';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    img.src = p.icon;
    img.onerror = () => { img.style.display = 'none'; ph.style.display = 'flex'; };
    return [img, ph];
  }
  function habRenderPackResults(list, q) {
    const grid = $('hPackResults'); if (!grid) return;
    habS.items = list.map(p => ({ b: p.id, n: '', pack: true, url: p.url }));
    habMeta('Search packs', list.length ? `${list.length} result${list.length === 1 ? '' : 's'} for “${q}”` : `No matches for “${q}”`);
    if (!list.length) {
      grid.innerHTML = `<div class="pks-empty">No packs matched. Try a furni name, classname, or typeId.</div>`;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const p of list) {
      const kind = packKindLabel(p.kind === 'gordon' && p.race ? 'pet' : p.kind);
      const title = p.furniName || p.name;
      const sub = p.kind === 'furni'
        ? `${p.name}${p.typeId != null ? ' · #' + p.typeId : ''}`
        : `${kind}${p.revision ? ' · r' + p.revision : ''}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pks-card';
      btn.dataset.pack = p.id;
      btn.dataset.url = p.url || '';
      btn.title = p.url || p.id;
      for (const el of habPackIconEls(p, kind)) btn.appendChild(el);
      const nm = document.createElement('div');
      nm.className = 'pks-nm';
      nm.textContent = title;
      const sb = document.createElement('div');
      sb.className = 'pks-sub';
      sb.textContent = sub;
      btn.appendChild(nm);
      btn.appendChild(sb);
      frag.appendChild(btn);
    }
    grid.replaceChildren(frag);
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
      const list = await HA.searchPacks(q);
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
  let habMainPackTok = 0, habMainPackT = 0;
  function habPackHitEl(p) {
    const kind = packKindLabel(p.kind === 'gordon' && p.race ? 'pet' : p.kind);
    const title = p.furniName || p.name;
    const sub = p.kind === 'furni' ? p.name + (p.typeId != null ? ' · #' + p.typeId : '') : kind + (p.revision ? ' · r' + p.revision : '');
    const row = document.createElement('div');
    row.className = 'fi pkhit';
    row.dataset.pack = p.id;
    row.dataset.url = p.url || '';
    row.title = p.url || p.id;
    for (const el of habPackIconEls(p, kind)) row.appendChild(el);
    const t = document.createElement('span');
    t.className = 'pkhit-t';
    t.textContent = title;
    const lg = document.createElement('span');
    lg.className = 'legend';
    lg.textContent = sub;
    row.appendChild(t);
    row.appendChild(lg);
    return row;
  }
  function habMainPacks(q) {
    const tok = ++habMainPackTok; clearTimeout(habMainPackT);
    const on = $('hPacks') && $('hPacks').checked;
    if (!on || !q || (q.length < 2 && !/^\d+$/.test(q)) || !HA || !HA.searchPacks || habS.mode === 'search') return;
    habMainPackT = setTimeout(async () => {
      let list;
      try { list = await HA.searchPacks(q); } catch { return; }
      if (tok !== habMainPackTok || habS.mode === 'search' || !$('hPacks').checked) return;
      if ($('hQ').value.trim().toLowerCase() !== q || !list || !list.length) return;
      const box = $('hFiles');
      const empty = box.querySelector(':scope > .empty'); if (empty) empty.remove();
      const frag = document.createDocumentFragment();
      const grp = document.createElement('div');
      grp.className = 'grp';
      grp.append('Packs ');
      const cnt = document.createElement('span');
      cnt.className = 'legend';
      cnt.textContent = '(' + list.length + ')';
      grp.appendChild(cnt);
      frag.appendChild(grp);
      for (const p of list) {
        frag.appendChild(habPackHitEl(p));
      }
      box.appendChild(frag);
    }, 180);
  }
  let habIdxRun = 0;
  function habList() {
    if (habS.mode === 'recent') { habMainPackTok++; return habRecentList(); }
    if (habS.mode === 'search') return; // pack search UI owns the left pane
    const q = $('hQ').value.trim().toLowerCase(), k = $('hKind').value, all = $('hAll').checked, cont = $('hCont').checked, box = $('hFiles');
    const row = (b, f, extra = '') => `<div class="fi${habS.bundle === b && habS.edits.files[f.n] ? ' ed' : ''}${habS.bundle === b && habS.file === f.n ? ' sel' : ''}" data-b="${esc(b)}" data-n="${esc(f.n)}"${f.line ? ` data-l="${f.line}"` : ''} title="${esc(b + ' · ' + (f.m || ''))}">${esc(f.n)}${extra}</div>`;
    if (all && q && HX) {
      if (!HX.ready(buildKey())) {
        const run = ++habIdxRun;
        box.innerHTML = '<div class="empty">Preparing search…</div>';
        HX.ensure(buildKey())
          .then(r => { const bad = Object.keys(r.errors); if (bad.length) toast(`Could not search ${bad.length} UI bundle(s): ${bad.slice(0, 3).join(', ')}`); if (run === habIdxRun) habList(); })
          .catch(err => { box.innerHTML = `<div class="empty">Could not prepare search: ${esc(err.message)}</div>`; });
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
      habMainPacks(q);
      markSel(); return;
    }
    if (!habS.hab) {
      habS.items = [];
      habMeta('No pack open', all ? 'Type to search UI bundles, or Open a pack' : 'Open a pack above');
      box.innerHTML = `<div class="empty">${all ? 'Type to search UI bundles.' : 'Open a pack.'}</div>`;
      habMainPacks(q);
      return;
    }
    const items = habS.hab.order.map(n => habS.hab.files.get(n)).filter(f => (!q || f.name.toLowerCase().includes(q)) && (!k || kindOf(f) === k || (k === 'xml' && kindOf(f) === 'layout'))).slice(0, 3000);
    habS.items = items.map(f => ({ b: habS.bundle, n: f.name, line: 0 }));
    const edited = Object.keys(habS.edits.files).length;
    const kind = HE.kindOfId ? HE.kindOfId(habS.bundle) : 'ui';
    habMeta(HE.displayName ? HE.displayName(habS.bundle) : habS.bundle, `${packKindLabel(kind)} · showing ${items.length}/${habS.hab.files.size}${edited ? ` · ${edited} edited` : ''}${q ? ` · “${q}”` : ''}`);
    box.innerHTML = items.map(f => row(habS.bundle, { n: f.name, m: f.mimeType })).join('') || '<div class="empty">No files match.</div>';
    habMainPacks(q);
    markSel();
  }
  function markSel() {
    let el = null;
    for (const r of $('hFiles').querySelectorAll('.fi:not(.pkhit)')) { const on = r.dataset.b === habS.bundle && r.dataset.n === habS.file; r.classList.toggle('sel', on); if (on && !el) el = r; }
    if (el) el.scrollIntoView({ block: 'nearest' });
    return el;
  }
  const navItems = () => habS.items.filter(x => !x.pack);
  const curIdx = (items = navItems()) => items.findIndex(x => x.b === habS.bundle && x.n === habS.file);
  let habNavTok = 0;
  async function habGo(i, keepFocus) {
    const items = navItems();
    if (!items.length) return;
    i = Math.max(0, Math.min(items.length - 1, i));
    const it = items[i], tok = ++habNavTok;
    await habOpenFile(it.b, it.n, it.line);
    if (keepFocus && tok === habNavTok) $('hFiles').focus({ preventScroll: true });
  }
  async function habOpenFile(b, n, line, needle) {
    habExitPackSearch();
    if (habS.ed && habS.ed.isSprites && habS.bundle === b && habS.hab && habS.hab.files.has(n)) {
      const pf = habS.hab.files.get(n);
      if (looksLikePalette(n, HB.fileLen ? HB.fileLen(pf) : pf.length)) {
        habS.palFile = n; habS.file = n; markSel();
        try { await habS.ed.setPalette(n); } catch (err) { toast(err.message || String(err)); }
        return true;
      }
    }
    if (habS.bundle !== b || !habS.hab) { if (!await habLeave()) return false; habEdClose(); try { await habLoad(b); } catch (err) { toast(`Could not open ${b}: ${err.message}`); return false; } }
    if (!habS.hab.files.has(n)) { toast(`${n} is not in ${b}`); return false; }
    const ok = await habShow(n, false); if (ok === false) return false;
    if (habS.ce) {
      if (needle && habS.ce.gotoMatch) { const ln = habS.ce.gotoMatch(needle, line); return ln || true; }
      if (line) { habS.ce.goto(line); return line; }
    }
    return true;
  }
  $('hFiles').addEventListener('keydown', e => {
    const items = navItems(), len = items.length;
    if (!len) return;
    const page = Math.max(1, Math.floor($('hFiles').clientHeight / 18) - 1), i = curIdx(items);
    const to = {
      ArrowDown: i < 0 ? 0 : (i + 1) % len,
      ArrowUp: i < 0 ? len - 1 : (i - 1 + len) % len,
      PageDown: i + page,
      PageUp: i - page,
      Home: 0,
      End: len - 1,
    }[e.key];
    if (to == null) { if (e.key === 'Enter' && i >= 0) { e.preventDefault(); const t = habS.ce || habS.ed; if (habS.ce) habS.ce.root.querySelector('textarea').focus(); } return; }
    e.preventDefault(); habGo(to, true);
  });
  $('hQ').addEventListener('keydown', e => {
    const items = navItems();
    if ((e.key === 'ArrowDown' || e.key === 'Enter') && items.length) { e.preventDefault(); $('hFiles').focus({ preventScroll: true }); habGo(Math.max(0, curIdx(items)), true); }
  });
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
  const PREVIEW_ZOOMS = [1, 1.5, 2, 3, 4, 6];
  function previewZoomControls(id) {
    const options = PREVIEW_ZOOMS.map(zoom => `<option value="${zoom}">${Math.round(zoom * 100)}%</option>`).join('');
    const icon = sign => `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6"></circle><path d="m14.5 14.5 5 5M7 10h6"></path>${sign === '+' ? '<path d="M10 7v6"></path>' : ''}</svg>`;
    return `<span class="pvzoom" aria-label="Preview zoom"><button type="button" data-zoom-step="-1" title="Zoom out">${icon('-')}</button><select id="${id}" aria-label="Preview zoom level">${options}</select><button type="button" data-zoom-step="1" title="Zoom in">${icon('+')}</button></span>`;
  }
  function bindPreviewZoom(container, id, refresh) {
    const select = container.querySelector('#' + id);
    if (!select) return;
    const update = zoom => {
      const next = Number(zoom);
      if (!PREVIEW_ZOOMS.includes(next)) return;
      habS.previewZoom = next;
      select.value = String(next);
      Promise.resolve().then(refresh).catch(err => toast(`Preview failed: ${err.message}`));
    };
    select.value = String(habS.previewZoom);
    select.onchange = () => update(select.value);
    const controls = select.parentElement;
    for (const button of controls.querySelectorAll('[data-zoom-step]')) {
      button.onclick = () => {
        const index = PREVIEW_ZOOMS.indexOf(habS.previewZoom);
        const next = Math.max(0, Math.min(PREVIEW_ZOOMS.length - 1, index + Number(button.dataset.zoomStep)));
        update(PREVIEW_ZOOMS[next]);
      };
    }
    const wrap = container.closest('.palwrap');
    const preview = wrap && wrap.querySelector('.palprev-view');
    if (preview) {
      let wheelDelta = 0;
      preview.addEventListener('wheel', ev => {
        if (!ev.deltaY) return;
        ev.preventDefault();
        wheelDelta += ev.deltaY;
        if (Math.abs(wheelDelta) < 50) return;
        const direction = wheelDelta < 0 ? 1 : -1;
        wheelDelta = 0;
        const index = PREVIEW_ZOOMS.indexOf(habS.previewZoom);
        const next = Math.max(0, Math.min(PREVIEW_ZOOMS.length - 1, index + direction));
        update(PREVIEW_ZOOMS[next]);
      }, { passive: false });
    }
  }
  async function habOpenDefaultFile() {
    if (!habS.hab || (HE.kindOfId && HE.kindOfId(habS.bundle) === 'ui')) return { skipped: true };
    if (habDirty()) return { skipped: true };
    const files = habS.hab.order.map(name => habS.hab.files.get(name)).filter(Boolean);
    const paletteFiles = files.filter(file => looksLikePalette(file.name, HB.fileLen ? HB.fileLen(file) : file.length));
    let selected = null, note = '';

    if (paletteFiles.length) {
      let preview = null;
      try { preview = await getPackPreview(habS.hab); }
      catch (err) { note = `Palette metadata unavailable: ${err.message}`; }
      const metadata = preview && preview.info && preview.info.paletteFiles || [];
      const ranked = metadata.filter(file => paletteFiles.some(candidate => candidate.name === file.source))
        .sort((a, b) => Number(b.master) - Number(a.master));
      const match = ranked.find(file => file.master) || ranked[0];
      selected = match ? paletteFiles.find(file => file.name === match.source) : null;
      if (!selected) selected = paletteFiles.find(file => /master/i.test(file.name)) || paletteFiles[0];
    } else return { skipped: true };

    if (!selected) return { skipped: true, note: note || 'This pack has no files to open' };
    if (habS.file !== selected.name) {
      const opened = await habOpenFile(habS.bundle, selected.name);
      if (!opened) return { cancelled: true, name: selected.name, note };
    }
    return { opened: true, name: selected.name, note };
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
  function habEdClose() { for (const k of ['ed', 'ce', 'bin']) if (habS[k]) { try { habS[k].destroy && habS[k].destroy(); } catch {} habS[k] = null; } habS.previewRefresh = null; habBox().classList.remove('imgmode'); $('hEd').classList.remove('mine', 'themeed'); }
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
    bar.innerHTML = `<div class="palprev"><div class="palprev-view" title="Scroll to zoom"><canvas id="hPackPrev" width="150" height="150"></canvas></div>`
      + `<div class="palprev-side"><div class="cp"><label>dir <select id="hPackDir">${dirs.map(d => `<option value="${d}"${d === defDir ? ' selected' : ''}>${d}</option>`).join('')}</select></label>`
      + (postures.length ? `<label>${esc(stateLab)} <select id="hPackPose">${postures.map(p => {
          const val = (p.play || p.id === 'play') ? 'play' : String(p.animId);
          const sel = (animId === 'play' ? val === 'play' : String(p.animId) === String(animId) && !p.play);
          return `<option value="${esc(val)}"${sel ? ' selected' : ''}>${esc(p.label || p.id)}</option>`;
        }).join('')}</select></label>` : '')
      + (canAnim ? `<label class="c" title="Loop the selected ${esc(stateLab)}"><input type="checkbox" id="hPackAnim"${def.animated ? ' checked' : ''}>anim</label>` : '')
      + (info.pet ? `<label>tint <input type="color" id="hPackTint" value="${tintHex}"></label>` : '')
        + previewZoomControls('hPackZoom')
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
      return { tint, dir, colorId, animId: playing ? 'play' : animId, animate, scalePx: 1, previewZoom: habS.previewZoom };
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
    habS.previewRefresh = async () => {
      if (!ctrl) return;
      ctrl.setOpts(optsFromUi());
      if (ctrl.refresh) await ctrl.refresh();
    };
    bindPreviewZoom(bar, 'hPackZoom', () => habS.previewRefresh());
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
      const isPal = looksLikePalette(name, work); if (isPal) habS.palFile = name;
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
          + (showPreview ? `<div class="palprev"><div class="palprev-view" title="Scroll to zoom"><canvas id="hPalPrev" width="150" height="150"></canvas></div><div class="palprev-side">`
            + `<div class="cp" id="hPrevOpts"></div>`
            + `<div class="cp"><span class="legend" id="hPalSlotLab">slot ${sel}</span>`
            + `<input type="color" id="hPalCol" value="${hexOf(...rgbAt(sel))}" title="Colour for the selected palette slot">`
            + `<input class="palhex" type="text" id="hPalHex" value="${hexOf(...rgbAt(sel))}" title="Double-click to select for copying. Paste a 6-digit hex colour for the selected slot and press Enter." aria-label="Selected palette slot hex colour">`
            + `<span class="legend" id="hPalPart"></span></div>`
            + `<div class="palgrid" id="hPal">${usedIdx.map(i => {
              const [r, g, b] = rgbAt(i);
              const hx = hexOf(r, g, b);
              return `<div class="palcell"><span class="palsw${i === sel ? ' sel' : ''}" data-i="${i}" style="background-color:${hx}" title="slot ${i} · ${hx}"></span><span class="palix">${i}</span></div>`;
            }).join('') || '<div class="legend">Empty palette.</div>'}</div>`
            + `<div class="legend" id="hPalHint">Click a slot · paste hex + Enter</div>`
            + `</div></div>`
            : `<div class="palgrid" id="hPal">${usedIdx.map(i => {
              const [r, g, b] = rgbAt(i);
              const hx = hexOf(r, g, b);
              return `<div class="palcell"><span class="palsw${i === sel ? ' sel' : ''}" data-i="${i}" style="background-color:${hx}" title="slot ${i} · ${hx}"></span><span class="palix">${i}</span></div>`;
            }).join('') || '<div class="legend">Empty palette.</div>'}</div>`
            + `<div class="cp"><span class="legend" id="hPalSlotLab">slot ${sel}</span>`
            + `<input type="color" id="hPalCol" value="${hexOf(...rgbAt(sel))}" title="Colour for the selected palette slot">`
            + `<input class="palhex" type="text" id="hPalHex" value="${hexOf(...rgbAt(sel))}" title="Double-click to select for copying. Paste a 6-digit hex colour for the selected slot and press Enter." aria-label="Selected palette slot hex colour">`
            + `<span class="legend" id="hPalPart"></span></div>`
            + `<div class="legend" id="hPalHint">Click a slot · paste hex + Enter</div>`)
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
          tint, dir, colorId: cid, animId, animate, scalePx: 1, previewZoom: habS.previewZoom,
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
      habS.previewRefresh = refreshPreview;
      const paintSel = () => {
        const grid = $('hPal'); if (!grid) return;
        for (const b of grid.querySelectorAll('.palsw')) b.classList.toggle('sel', +b.dataset.i === sel);
        const [r, g, b] = rgbAt(sel);
        const hx = hexOf(r, g, b);
        const col = $('hPalCol'), lab = $('hPalHex'), slot = $('hPalSlotLab');
        if (col) col.value = hx;
        if (lab) lab.value = hx;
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
        const hexInput = $('hPalHex');
        hexInput.ondblclick = () => hexInput.select();
        hexInput.onchange = () => {
          if (!/^#?[0-9a-f]{6}$/i.test(hexInput.value.trim())) {
            toast('Enter a 6-digit hex colour, such as #aabbcc');
            paintSel();
            return;
          }
          setColour(sel, hexInput.value);
        };
        hexInput.onkeydown = ev => {
          if (ev.key === 'Enter') { ev.preventDefault(); hexInput.blur(); }
          else if (ev.key === 'Escape') { paintSel(); hexInput.blur(); }
        };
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
                    : 'Click a slot to select it.';
                  hint.textContent += ' Double-click hex to copy; choose a slot, paste, and press Enter to apply.';
                }
              }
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
                if (isPetPrev) h += `<label>tint <input type="color" id="hPalTint" value="${tintHex}"></label>`;
                h += previewZoomControls('hPalZoom');
                if (packColors.length) {
                  h += `<span class="palgrid" id="hFurniCols">${packColors.map(c => `<div class="palcell"><span class="palsw${c.id === colorId ? ' sel' : ''}" data-cid="${esc(c.id)}" style="background-color:${c.hex}" title="colour ${esc(c.id)}"></span><span class="palix">${esc(c.id)}</span></div>`).join('')}</span>`;
                  h += `<input type="hidden" id="hPalColorId" value="${esc(colorId || '')}">`;
                }
                opts.innerHTML = h;
                bindPreviewZoom(opts, 'hPalZoom', refreshPreview);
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
  $('hQ').oninput = () => { habExitPackSearch(); habList(); }; $('hKind').onchange = () => { if (habS.mode === 'search') return; habList(); };
  $('hPacks').onchange = () => { habPrefs(); if (habS.mode !== 'search') habList(); };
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
  function expAllName(name, f, data, kind) {
    const base = name.slice(name.lastIndexOf('/') + 1);
    if (/\.(xml|png|jpe?g|gif|json|txt|css|js|bin|dat|swf|mp3|ogg|wav)$/i.test(base)) return name;
    const mime = String(f.mimeType || ''), b = data instanceof Uint8Array ? data : new Uint8Array(data || 0);
    const head = new TextDecoder().decode(b.subarray(0, 64)).replace(/^\uFEFF/, '').trimStart();
    let ext = '';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) ext = 'png';
    else if (b[0] === 0xff && b[1] === 0xd8) ext = 'jpg';
    else if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) ext = 'gif';
    else if (kind === 'xml' || kind === 'layout' || /xml/.test(mime) || /^<(\?xml|!--|[A-Za-z_])/.test(head)) ext = 'xml';
    else if (/json/.test(mime) || /_json$/.test(base) || /^[\[{]/.test(head)) ext = 'json';
    else if (/css/.test(mime) || /_css$/.test(base)) ext = 'css';
    else if (/javascript/.test(mime)) ext = 'js';
    else if (kind === 'text' || /text/.test(mime) || /_txt$/.test(base)) ext = 'txt';
    else if (/png/.test(mime) || /_png$/.test(base)) ext = 'png';
    else if (/jpe?g/.test(mime)) ext = 'jpg';
    else if (/gif/.test(mime)) ext = 'gif';
    return ext ? name + '.' + ext : name;
  }
  function zipStore(entries) {
    const enc = new TextEncoder(), parts = [], cd = []; let off = 0;
    const crcTable = zipStore.t || (zipStore.t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }));
    const crc32 = u8 => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
    for (const e of entries) {
      const nm = enc.encode(e.name), data = e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data), crc = crc32(data);
      const lh = new Uint8Array(30 + nm.length), lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true); lv.setUint16(10, dt, true); lv.setUint16(12, dd, true);
      lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, nm.length, true); lv.setUint16(28, 0, true); lh.set(nm, 30);
      const ch = new Uint8Array(46 + nm.length), cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true); cv.setUint16(12, dt, true); cv.setUint16(14, dd, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, nm.length, true); cv.setUint32(42, off, true); ch.set(nm, 46);
      parts.push(lh, data); cd.push(ch); off += lh.length + data.length;
    }
    const cdSize = cd.reduce((a, c) => a + c.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, off, true);
    return new Blob([...parts, ...cd, end], { type: 'application/zip' });
  }
  $('hExpAll').onclick = async () => {
    if (!habS.hab || !habS.bundle) return toast('Open a pack first');
    const bundle = habS.bundle, hab = habS.hab;
    try {
      const edits = (await HE.getEdits(buildKey(), bundle)).files || {}, entries = [], used = new Set();
      for (const n of hab.order) {
        const f = hab.files.get(n); if (!f) continue;
        let name = String(n).replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(p => p && p !== '.' && p !== '..').join('/');
        if (!name) continue;
        const data = edits[n] || await HB.ensure(f);
        name = expAllName(name, f, data, kindOf(f));
        const dot = name.lastIndexOf('.'), stem = dot > name.lastIndexOf('/') ? name.slice(0, dot) : name, ext = dot > name.lastIndexOf('/') ? name.slice(dot) : '';
        for (let k = 2; used.has(name.toLowerCase()); k++) name = stem + '-' + k + ext;
        used.add(name.toLowerCase());
        entries.push({ name, data });
      }
      const base = String((HE.displayName && HE.displayName(bundle)) || bundle).replace(/[\\/:*?"<>|]+/g, '_');
      download(base + '.zip', zipStore(entries), 'application/zip');
      toast(`Exported ${entries.length} file(s) from ${base}`);
    } catch (err) { toast('Export failed: ' + (err.message || err)); }
  };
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
    if (!await habLeave()) return; habEdClose(); habS.file = null; if (habExitPackSearch()) habList(); markSel();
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
    if (!await habLeave()) return; habEdClose(); habS.file = null; if (habExitPackSearch()) habList(); markSel();
    const TE = globalThis.__habboThemeEdit;
    if (!TE || typeof TE.mount !== 'function') { $('hEd').innerHTML = '<div class="empty">Theme editor module missing.</div>'; return; }
    await TE.mount($('hEd'), { build: buildKey(), toast, onEdited: () => { try { refreshPending(); } catch {} } });
  }
  $('hTheme').onclick = () => habTheme().catch(err => toast(err.message));
  async function habSprites() {
    const SE = globalThis.__habboSpriteEditor;
    if (!SE || !SE.mount) return toast('Sprite editor module missing');
    if (!habS.hab || !SP || !SP.canPreview || !SP.canPreview(habS.hab)) return toast('Open a pet or furni pack first');
    if (!await habLeave()) return; habEdClose(); habS.file = habS.palFile || null; markSel();
    habBox().classList.add('imgmode');
    $('hEd').innerHTML = '<div class="empty">Reading sprite sheet…</div>';
    try {
      habS.ed = await SE.mount($('hEd'), {
        hab: habS.hab, edits: Object.assign({}, habS.edits.files || {}), palette: habS.palFile || null, readFile: async n => habS.edits.files[n] || await HB.ensure(habS.hab.files.get(n)), toast, ask, download: (n, b) => download(n, b, 'image/png'),
        onSave: async (name, bytes) => { await HE.setFile(buildKey(), habS.bundle, name, bytes); habS.edits = await HE.getEdits(buildKey(), habS.bundle); habList(); refreshPending(); },
      });
    } catch (err) { habEdClose(); $('hEd').innerHTML = `<div class="empty">Sprite editor: ${esc(err.message || err)}</div>`; }
  }
  $('hSprites').onclick = () => habSprites().catch(err => toast(err.message));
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
  const inspOrig = new WeakMap();
  function inspEnsureOrig(w) {
    if (!w || (typeof w !== 'object' && typeof w !== 'function')) return null;
    if (!inspOrig.has(w)) {
      const g = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch { return d; } };
      inspOrig.set(w, {
        x: g(() => w.x, 0), y: g(() => w.y, 0),
        width: g(() => w.width, 0), height: g(() => w.height, 0),
        visible: g(() => !!w.visible, true),
        hasCaption: g(() => typeof w.caption === 'string', false),
        caption: g(() => (typeof w.caption === 'string' ? w.caption : ''), ''),
      });
    }
    return inspOrig.get(w);
  }
  function inspInvalidate(w) {
    try { if (typeof w.invalidate === 'function') w.invalidate(); } catch {}
    try { if (typeof w.arrangeListItems === 'function') w.arrangeListItems(); } catch {}
    try { const p = w.parent; if (p && typeof p.invalidate === 'function') p.invalidate(); } catch {}
  }
  function inspSyncLiveDom(w) {
    if (!inspCur || !inspCur.d || inspCur.d.win !== w) return;
    const d = DBG.describe(w);
    inspCur.d = d;
    const el = $('insp');
    const bCell = el.querySelector('[data-ic="bounds"]');
    if (bCell) bCell.textContent = `${Math.round(d.rect.x)}, ${Math.round(d.rect.y)} · ${Math.round(d.rect.width)}×${Math.round(d.rect.height)} px`;
    const vCell = el.querySelector('[data-ic="visible"]');
    if (vCell) vCell.textContent = String(d.visible);
    const cCell = el.querySelector('[data-ic="caption"]');
    if (cCell) cCell.textContent = d.caption || '';
    const vBtn = el.querySelector('[data-i="vis"]');
    if (vBtn) vBtn.textContent = d.visible ? 'Hide window' : 'Show window';
    const rBtn = el.querySelector('[data-i="reset"]');
    if (rBtn) rBtn.disabled = !inspOrig.has(w);
    if (dbg && dbg.updatePin) dbg.updatePin(w);
  }
  function inspApplyProp(w, prop, val) {
    inspEnsureOrig(w);
    try { w[prop] = val; } catch (e) { toast('Edit failed: ' + e.message); return; }
    inspInvalidate(w);
    inspSyncLiveDom(w);
  }
  function inspResetWin(w) {
    const o = inspOrig.get(w);
    if (!o) return;
    try { w.x = o.x; w.y = o.y; w.width = o.width; w.height = o.height; w.visible = o.visible; if (o.hasCaption) w.caption = o.caption; }
    catch (e) { toast('Reset failed: ' + e.message); }
    inspOrig.delete(w);
    inspInvalidate(w);
    inspCur.d = DBG.describe(w);
    renderInsp();
    if (dbg && dbg.updatePin) dbg.updatePin(w);
  }
  const layoutGuess = d => { if (!HX || !HX.ready(buildKey())) return null; const g = HX.layoutFor(buildKey(), DBG.names(d)); return g.length ? g : []; };
  if (DBG) {
    dbg = DBG.mount(root, host, {
      onInspect: c => inspect(c),
      // Do not eagerly index every UI .hab on debug enable - that hitch lasts for a long time.
      // Layout matching starts on first inspect (see inspEnsureIndex).
      onChange: v => { $('mtDbg').checked = v; if (v) { const st = DBG.status(); if (!st.wm) toast('Window inspection is unavailable right now. Room objects can still be inspected.'); } },
      layout: d => { const g = layoutGuess(d); if (g == null) return '<i>Searching layouts…</i>'; if (!g.length) return '<i>No layout match</i>'; const b = g[0]; return `Suggested layout: ${esc(b.name)} <i>(${esc(b.bundle)}, ${b.matched.length}/${b.of} names)</i>`; },
    });
  }
  $('mtDbg').onchange = () => { if (!dbg) { $('mtDbg').checked = false; return toast('Debug mode is unavailable on this page.'); } dbg.set($('mtDbg').checked); };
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
        c.assets = { kind: r.kind || 'unit', packs: r.packs || [], note: r.note, figure: c.room.figure, petTypeId: c.room.petTypeId, petProfile: r.pet || null };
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
        if (!data || !data.layout || !data.layout.xml) { toast('No layout file is available for this window.'); return; }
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
      h += `<div class="sec">Room object</div><table>${tr('kind', esc(r.kind))}${tr('name', r.name ? esc(r.name) : '')}${tr(r.idLabel || 'id', esc(r.id))}${tr('user id', r.userId != null ? esc(r.userId) : '')}${tr('typeId', r.typeId != null ? esc(r.typeId) : '')}${tr('category', esc(r.category))}${tr('position', r.x != null ? `${r.x}, ${r.y}${r.z != null ? ', ' + esc(r.z) : ''}${r.dir != null ? ' · dir ' + r.dir : ''}` : '')}${tr('figure', r.figure ? esc(r.figure) : '')}${tr('motto', r.motto ? esc(r.motto) : '')}${tr('room', r.roomId != null ? esc(r.roomId) : '')}${tr('note', r.note ? esc(r.note) : '')}</table>`;
      h += `<div class="acts"><button data-i="rpk" data-v="${esc(r.userId != null ? r.userId : r.id)}">Related packets (${r.userId != null ? 'user id ' + esc(r.userId) : 'id ' + esc(r.id)})</button>${r.userId != null ? `<button data-i="rpk" data-v="${esc(r.id)}">Packets with room index ${esc(r.id)}</button>` : ''}<button data-i="cp" data-v="${esc(r.id)}">Copy id</button>${r.name ? `<button data-i="cp" data-v="${esc(r.name)}">Copy name</button>` : ''}${r.figure ? `<button data-i="cp" data-v="${esc(r.figure)}">Copy figure</button>` : ''}</div>`;
      h += '<div class="note">Related packets may contain this value in their payload. Common numbers can produce unrelated matches.</div>';
      const a = c.assets;
      h += '<div class="sec">Appearance files (.hab)</div>';
      if (!HA) h += '<div class="note">Appearance details are unavailable.</div>';
      else if (!a || a.loading) h += '<div class="note">Loading appearance data…</div>';
      else if (a.kind === 'figure' || a.kind === 'pet' || a.kind === 'unit') {
        if (a.error) h += `<div class="note">${esc(a.error)}</div>`;
        if (a.note) h += `<div class="note">${esc(a.note)}</div>`;
        if (a.petTypeId != null) h += `<div class="note">Pet type ID ${esc(a.petTypeId)}</div>`;
        if (a.kind === 'pet' && a.petProfile) {
          const p = a.petProfile, color = petColorHex(p);
          h += `<div class="note">Inspected pet${p.name ? ' · ' + esc(p.name) : ''}${p.breed != null ? ' · breed ' + esc(p.breed) : ''}${p.paletteId != null ? ' · palette ' + esc(p.paletteId) : ''}${color ? ` · <span class="palsw" style="display:inline-block;width:10px;height:10px;background:${color};vertical-align:middle" title="${color}"></span> ${color}` : ''}</div>`;
          if (p.figure) h += `<div class="note">Figure pattern: <code>${esc(p.figure)}</code></div>`;
        }
        const packs = a.packs || [];
        if (!packs.length && !a.error && !a.note) h += '<div class="note">No matching appearance file was found for this item.</div>';
        h += packs.map(p => `<div class="asset"><button data-i="hab" data-p="${esc(p.id)}" data-u="${esc(p.url || '')}">${esc(p.name)}.hab</button>${p.setType ? `<span class="legend">${esc(p.setType)}-${esc(p.setId)}</span>` : ''}${p.race ? `<span class="legend">race ${esc(p.race)}</span>` : ''}</div>`).join('');
      } else if (a.kind === 'furni') {
        if (a.pack) {
          h += `<div class="asset"><button data-i="hab" data-p="${esc(a.pack.id)}" data-u="${esc(a.pack.url || '')}">${esc(a.pack.name)}.hab</button><span class="legend">${esc(a.pack.furniName || a.pack.name)}${a.pack.revision ? ' · r' + esc(a.pack.revision) : ''}${a.pack.typeId != null ? ' · #' + esc(a.pack.typeId) : ''}</span></div>`;
        }
        if (a.note && !a.pack) h += `<div class="note">${esc(a.note)}</div>`;
        if (a.error) h += `<div class="note">${esc(a.error)}</div>`;
      }
    }
    // inventory / window-resolved assets (when no room object, or in addition)
    if (c.d && c.assets && c.assets.kind === 'inv') {
      const a = c.assets;
      if (!c.room) h += '<div class="sec">Appearance files (.hab)</div>';
      if (a.loading) h += '<div class="note">Loading item details…</div>';
      else {
        if (a.pack) {
          h += `<div class="asset"><button data-i="hab" data-p="${esc(a.pack.id)}" data-u="${esc(a.pack.url || '')}">${esc(a.pack.name)}.hab</button><span class="legend">${esc(a.pack.furniName || a.pack.name)}${a.item && a.item.typeId != null ? ' · #' + esc(a.item.typeId) : ''}</span></div>`;
        }
        if (a.note && !a.pack) h += `<div class="note">${esc(a.note)}</div>`;
        if (a.error) h += `<div class="note">${esc(a.error)}</div>`;
      }
    }
    if (c.d) {
      const d = c.d, w = d.win, vis = (() => { try { return w.visible; } catch { return null; } })();
      const loc = d.local || { x: d.rect.x, y: d.rect.y, width: d.rect.width, height: d.rect.height };
      const capRow = (d.hasCaption || d.caption) ? `<tr><td>caption</td><td data-ic="caption">${esc(d.caption || '')}</td></tr>` : '';
      h += `<div class="sec">Window</div><table>${tr('type', `${esc(d.type)} <span class="legend">(${esc(d.typeId)})</span>`)}${tr('name', d.name ? esc(d.name) : '<i>(no name)</i>')}${tr('id', d.id ? esc(d.id) : '')}${capRow}${tr('tags', d.tags && d.tags.length ? esc(d.tags.join(', ')) : '')}<tr><td>bounds</td><td data-ic="bounds">${Math.round(d.rect.x)}, ${Math.round(d.rect.y)} · ${Math.round(d.rect.width)}×${Math.round(d.rect.height)} px</td></tr><tr><td>visible</td><td data-ic="visible">${esc(String(vis))}</td></tr>${tr('children', String(d.children))}${tr('layer', c.h ? String(c.h.layer) : '')}</table>`;
      h += `<div class="sec">Live edit</div><div class="insp-edit"><div class="insp-edit-row"><label>X<input type="number" data-ie="x" value="${Math.round(loc.x)}"></label><label>Y<input type="number" data-ie="y" value="${Math.round(loc.y)}"></label><label>W<input type="number" min="0" data-ie="width" value="${Math.round(loc.width)}"></label><label>H<input type="number" min="0" data-ie="height" value="${Math.round(loc.height)}"></label><label><input type="checkbox" data-ie="visible"${vis ? ' checked' : ''}>Visible</label><button data-i="reset"${inspOrig.has(w) ? '' : ' disabled'}>Reset</button></div>${d.hasCaption ? `<div class="insp-edit-row"><label class="insp-cap">Caption<input type="text" data-ie="caption" value="${esc(d.caption || '')}"></label></div>` : ''}</div>`;
      h += `<div class="sec">Path</div><div class="path">${d.path.slice().reverse().map((p, i, a) => `<span data-up="${a.length - 1 - i}" title="Inspect ancestor">${esc(p.name || p.type)}</span>`).join(' › ')} › <b>${esc(d.name || d.type)}</b></div>`;
      const lay = (globalThis.__habboHook && __habboHook.layoutXmlOf && __habboHook.layoutXmlOf(w)) || (DBG.layoutXmlOf && DBG.layoutXmlOf(w));
      h += `<div class="acts"><button data-i="cp" data-v="${esc(d.name)}"${d.name ? '' : ' disabled'}>Copy name</button><button data-i="cp" data-v="${esc(d.id)}"${d.id ? '' : ' disabled'}>Copy id</button><button data-i="vis">${vis ? 'Hide window' : 'Show window'}</button><button data-i="hl">Highlight</button>${d.path.length ? '<button data-up="0">Parent</button>' : ''}<button data-i="exp">Export</button><button data-i="expc">Copy</button>${lay && lay.xml ? '<button data-i="expxml">Export XML</button>' : ''}<button data-i="expall">Export all</button></div>`;
      const lt = HX ? (HX.ready(buildKey()) ? (HX.layoutTreeFor ? HX.layoutTreeFor(buildKey(), [d.name || ''].concat(d.path.map(p => p.name || ''))) : { selected: HX.layoutFor(buildKey(), DBG.names(d)), ancestors: [] }) : null) : { selected: [], ancestors: [] };
      h += '<div class="sec">Layout file</div>';
      if (lt == null) h += '<div class="note">Indexing layouts… <button data-i="idx">Refresh</button></div>';
      else if (!lt.selected.length && !lt.ancestors.length) h += '<div class="note">No matching layout found.</div>';
      else {
        const layRow = (x, badgeHtml) => {
          const needle = x.lineOf ? `name="${x.lineOf}"` : '';
          return `<div class="insp-lay"><div class="insp-lay-top">${badgeHtml}<b>${esc(x.name)}</b> <span class="legend">${esc(x.bundle)} · ${esc((x.matched || []).slice(0, 4).join(', '))}</span></div><div class="insp-lay-acts"><button data-i="lay" data-b="${esc(x.bundle)}" data-n="${esc(x.name)}" data-l="${x.line}" data-m="${esc(needle)}">Open layout in .hab editor</button></div></div>`;
        };
        if (lt.selected.length) {
          h += '<div class="insp-sub">Selected node</div>' + lt.selected.map((x, i) => layRow(x, i === 0 ? '<span class="insp-tag best">best</span>' : '')).join('');
        }
        if (lt.ancestors.length) {
          h += '<div class="insp-sub">Parent containers</div>' + lt.ancestors.map(x => {
            const pAttr = x.pathIndex != null && d.path[x.pathIndex] ? ` data-up="${x.pathIndex}" title="Inspect ${esc(x.lineOf)}"` : '';
            const badge = `<span class="insp-tag${pAttr ? ' anc' : ''}"${pAttr}>${esc(x.lineOf || (x.via && x.via[0]) || 'parent')}</span>`;
            return layRow(x, badge);
          }).join('');
        }
      }
    }
    if (!h) h = '<div class="empty">Nothing inspected.</div>';
    el.innerHTML = h;
  }
  $('insp').addEventListener('click', async ev => {
    const t = ev.target.closest('[data-i],[data-up]'); if (!t || !inspCur) return; const d = inspCur.d;
    if (t.dataset.up != null && d) { const p = d.path[+t.dataset.up]; if (p) { inspCur = { d: DBG.describe(p.win), h: inspCur.h }; renderInsp(); dbg && dbg.flash(p.win); } return; }
    const a = t.dataset.i;
    if (a === 'cp') copy(t.dataset.v, 'value');
    else if (a === 'vis' && d) { inspApplyProp(d.win, 'visible', !d.win.visible); const cb = $('insp').querySelector('[data-ie="visible"]'); if (cb) cb.checked = !!inspCur.d.visible; }
    else if (a === 'reset' && d) { inspResetWin(d.win); }
    else if (a === 'hl' && d) dbg && dbg.flash(d.win, 4000);
    else if (a === 'idx') { if (HX) { await HX.ensure(buildKey()).catch(() => {}); renderInsp(); } }
    else if (a === 'lay') { setTab('hab'); habInit(); const ok = await habOpenFile(t.dataset.b, t.dataset.n, +t.dataset.l || 0, t.dataset.m || ''); if (ok) toast(`Opened ${t.dataset.n}${typeof ok === 'number' ? ' at line ' + ok : (+t.dataset.l ? ' at line ' + t.dataset.l : '')}`); }
    else if (a === 'hab') { await habOpenPack(t.dataset.p, t.dataset.u || undefined); }
    else if (a === 'rpk') { S.q = 'int:' + t.dataset.v; $('q').value = S.q; persist(); refilter(); setTab('log'); }
    else if (a === 'exp' || a === 'expc' || a === 'expxml' || a === 'expall') inspExport(a);
  });
  const onInspEdit = ev => {
    const inp = ev.target && ev.target.closest ? ev.target.closest('[data-ie]') : null;
    if (!inp || !inspCur || !inspCur.d) return;
    const w = inspCur.d.win, prop = inp.dataset.ie;
    if (prop === 'visible') { inspApplyProp(w, 'visible', !!inp.checked); return; }
    if (prop === 'caption') { inspApplyProp(w, 'caption', inp.value); return; }
    const num = Number(inp.value);
    if (!Number.isFinite(num)) return;
    inspApplyProp(w, prop, (prop === 'width' || prop === 'height') ? Math.max(0, num) : num);
  };
  $('insp').addEventListener('input', onInspEdit);
  $('insp').addEventListener('change', onInspEdit);

  // ---------- studio ----------
  (() => {
    const DRAFT_KEY = 'habboHook.studioDraft';
    const LIVE_KEY = 'habboHook.studioLive';
    const SYNTAX_KEY = 'habboHook.studioSyntax';
    const TPL = {
      minimal: [
        '// ==HabboPlugin==',
        '// @id my-plugin',
        '// @name My Plugin',
        '// @version 1.0.0',
        '// @author You',
        '// @description Minimal plugin template',
        '// @api 8',
        '// ==/HabboPlugin==',
        '',
        'const room = api.room();',
        "api.log('Loaded in:', room ? room.name : 'No room', '| users:', api.users().length, '| floor items:', api.floorItems().length);",
      ].join('\n'),
      window: [
        '// ==HabboPlugin==',
        '// @id my-window',
        '// @name My Window',
        '// @version 1.0.0',
        '// @author You',
        '// @description Basic window plugin',
        '// @api 8',
        '// ==/HabboPlugin==',
        '',
        "const win = api.ui.window('My Window', { id: 'main', width: 320, height: 220, minWidth: 220, minHeight: 160 });",
        "win.body.innerHTML = '<div style=\"padding:10px\"><b>Hello from Studio!</b></div>';",
        'api.onOpen(() => win.show());',
      ].join('\n'),
      furni: [
        '// ==HabboPlugin==',
        '// @id room-furni',
        '// @name Room Furni',
        '// @version 1.0.0',
        '// @author You',
        '// @description Lists room floor items using Core State API 8',
        '// @api 8',
        '// ==/HabboPlugin==',
        '',
        'async function summarize() {',
        '  await api.ensureFurnidata();',
        '  const items = api.floorItems();',
        "  api.log('Room ready:', api.isRoomReady(), '| floor items:', items.length);",
        '  for (const it of items.slice(0, 10)) {',
        '    const meta = api.furniMeta(it.typeId, false);',
        "    api.log('#' + it.id, meta ? meta.classname : 'type:' + it.typeId, '@', it.x + ',' + it.y + ',' + it.z, 'state=' + it.state);",
        '  }',
        '}',
        '',
        'summarize();',
        "api.on('floorItem', ev => {",
        "  api.log('[floorItem]', ev.action, ev.items ? ev.items.length : ev.count);",
        '});',
      ].join('\n'),
      logger: [
        '// ==HabboPlugin==',
        '// @id packet-logger',
        '// @name Packet Logger',
        '// @version 1.0.0',
        '// @author You',
        '// @description Logs incoming named packets',
        '// @api 8',
        '// ==/HabboPlugin==',
        '',
        "api.log('Listening for incoming packets...');",
        "api.onPacket('in', '*', p => {",
        "  if (p.name) api.log('[IN]', p.name, '#' + p.header, '(' + p.length + 'b)');",
        '});',
      ].join('\n'),
      pulse: [
        '// ==HabboPlugin==',
        '// @id room-pulse',
        '// @name Room Pulse',
        '// @version 1.0.0',
        '// @author Hook',
        '// @description Live room activity & chat monitor',
        '// @api 8',
        '// ==/HabboPlugin==',
        '',
        "const esc = s => String(s == null ? '' : s).replace(/[&<>\"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c]));",
        'api.ui.style(',
        "  '.rp-wrap{display:flex;flex-direction:column;gap:6px;padding:8px;height:100%;box-sizing:border-box;color:var(--ink)}' +",
        "  '.rp-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}' +",
        "  '.rp-room{font-weight:700;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:80px}' +",
        "  '.rp-bdg{padding:1px 6px;border:1px solid var(--line2);background:var(--bg2);font-size:10px;border-radius:3px;white-space:nowrap}' +",
        "  '.rp-bdg.ok{color:var(--ok);border-color:var(--ok)}' +",
        "  '.rp-bar{display:flex;gap:6px;align-items:center}' +",
        "  '.rp-bar input{flex:1;min-width:0;padding:2px 6px;font:inherit;background:var(--field);color:var(--ink);border:1px solid var(--line)}' +",
        "  '.rp-feed{flex:1;min-height:0;overflow:auto;border:1px solid var(--line2);background:var(--field);padding:4px 6px;font-size:11px;user-select:text}' +",
        "  '.rp-row{padding:2px 4px;border-bottom:1px solid var(--line2);display:flex;gap:6px;align-items:baseline}' +",
        "  '.rp-row:last-child{border-bottom:0}.rp-t{color:var(--mut);font-size:10px;flex:none}' +",
        "  '.rp-tag{font-size:9px;padding:0 4px;border-radius:2px;text-transform:uppercase;background:var(--bg2);color:var(--mut);flex:none}' +",
        "  '.rp-row.shout .rp-tag{color:var(--out)}.rp-row.whisper .rp-tag{color:var(--acc)}.rp-row.wired .rp-tag{color:var(--ok)}' +",
        "  '.rp-msg{word-break:break-word}'",
        ');',
        "const win = api.ui.window('Room Pulse', { id: 'main', width: 360, height: 300, minWidth: 260, minHeight: 200 });",
        "const feed = []; let filter = '';",
        'win.body.innerHTML =',
        "  '<div class=\"rp-wrap\">' +",
        "  '<div class=\"rp-top\"><span class=\"rp-room\" id=\"rpRoom\">No room</span><span class=\"rp-bdg ok\" id=\"rpUsers\">0 users</span><span class=\"rp-bdg\" id=\"rpMsgs\">0 msgs</span></div>' +",
        "  '<div class=\"rp-bar\"><input id=\"rpQ\" type=\"search\" placeholder=\"Filter chat...\"><button id=\"rpClr\">Clear</button></div>' +",
        "  '<div class=\"rp-feed\" id=\"rpFeed\"></div></div>';",
        "const $r = id => win.body.querySelector('#' + id);",
        "$r('rpQ').addEventListener('input', e => { filter = e.target.value.trim().toLowerCase(); render(); });",
        "$r('rpClr').addEventListener('click', () => { feed.length = 0; render(); });",
        'function render() {',
        '  const room = api.room(), users = api.users();',
        "  $r('rpRoom').textContent = room && room.name ? room.name : 'No room';",
        "  $r('rpUsers').textContent = users.length + (users.length === 1 ? ' user' : ' users');",
        "  $r('rpMsgs').textContent = feed.length + (feed.length === 1 ? ' msg' : ' msgs');",
        "  const list = filter ? feed.filter(m => (m.user + ' ' + m.text).toLowerCase().includes(filter)) : feed;",
        "  $r('rpFeed').innerHTML = list.length",
        "    ? list.map(m => '<div class=\"rp-row ' + esc(m.type) + '\"><span class=\"rp-t\">' + esc(m.time) + '</span><span class=\"rp-tag\">' + esc(m.type) + '</span><span class=\"rp-msg\"><b>' + esc(m.user) + ':</b> ' + esc(m.text) + '</span></div>').join('')",
        "    : '<div style=\"color:var(--mut);padding:6px\">Waiting for chat...</div>';",
        '}',
        "api.on('room', render);",
        "api.on('users', render);",
        "api.onPacket('in', ['Chat', 'Shout', 'Whisper'], p => {",
        '  const c = p.chat; if (!c) return;',
        "  const item = { time: api.formatTime(Date.now()), type: c.type || 'normal', user: c.userName || '#' + c.index, text: c.text };",
        '  feed.unshift(item); if (feed.length > 80) feed.pop();',
        "  api.log('[' + item.type + '] ' + item.user + ': ' + item.text);",
        '  render();',
        '});',
        'api.onOpen(() => { render(); win.show(); });',
      ].join('\n'),
    };

    const codeEl = $('stCode'), gutEl = $('stGut'), logEl = $('stLog');
    const runBtn = $('stRun'), stopBtn = $('stStop'), liveEl = $('stLive'), tplEl = $('stTpl'), syntaxEl = $('stSyntax');
    const apiBtn = $('stApi'), apiOv = $('stApiOv'), apiClose = $('stApiClose');
    const instBtn = $('stInstall'), expBtn = $('stExport'), clrBtn = $('stClear');
    const statEl = $('stStat'), statTxt = $('stStatTxt'), tabDot = $('stTabDot');
    if (!codeEl) return;

    let liveT = 0;
    const plug = () => globalThis.__habboPlugins;
    const tsNow = () => { const d = new Date(); return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':'); };

    function logLine(level, text) {
      const row = document.createElement('div');
      row.className = 'st-row ' + (level || 'log');
      const tm = document.createElement('span'); tm.className = 'st-tm'; tm.textContent = '[' + tsNow() + ']';
      row.appendChild(tm);
      row.appendChild(document.createTextNode(String(text == null ? '' : text)));
      logEl.appendChild(row);
      while (logEl.childNodes.length > 200) logEl.removeChild(logEl.firstChild);
      logEl.scrollTop = logEl.scrollHeight;
    }

    function setState(st) {
      const running = !!(st && st.running);
      const err = st && st.status === 'error';
      statEl.classList.toggle('on', running);
      statEl.classList.toggle('err', !running && err);
      statTxt.textContent = running ? 'Running' : (err ? 'Error' : 'Idle');
      stopBtn.disabled = !running;
      if (tabDot) tabDot.classList.toggle('on', running);
    }

    let editor = null;
    function syncGutter() { if (editor) editor.refresh(true); }

    function saveDraft() {
      try { localStorage.setItem(DRAFT_KEY, codeEl.value); } catch {}
    }

    function onStudioError(err) {
      if (editor && err) editor.setRuntimeError(err);
    }

    function runStudio(isLive) {
      clearTimeout(liveT);
      const P = plug();
      if (!P || typeof P.runPreview !== 'function') { logLine('error', 'Plugin runtime unavailable'); return; }
      const src = codeEl.value;
      if (!src.trim()) { if (!isLive) logLine('warn', 'Editor is empty'); return; }
      if (editor) editor.clearRuntimeError();
      const res = P.runPreview(src, { onLog: logLine, onStatus: setState, onError: onStudioError });
      if (res && res.ok) logLine('sys', (isLive ? 'Reloaded: ' : 'Running: ') + (res.name || res.id));
    }

    function stopStudio() {
      clearTimeout(liveT);
      const P = plug();
      if (P && typeof P.stopPreview === 'function' && P.stopPreview()) logLine('sys', 'Stopped');
      if (editor) editor.clearRuntimeError();
      setState({ running: false, status: 'off' });
    }

    // Restore saved draft & live toggle
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      codeEl.value = saved != null ? saved : TPL.minimal;
      liveEl.checked = localStorage.getItem(LIVE_KEY) === '1';
    } catch { codeEl.value = TPL.minimal; }

    let syntaxOn = true;
    try { syntaxOn = localStorage.getItem(SYNTAX_KEY) !== '0'; } catch {}
    if (syntaxEl) syntaxEl.checked = syntaxOn;

    const SE = globalThis.__habboStudioEditor;
    if (SE && typeof SE.mount === 'function') {
      editor = SE.mount({
        syntax: syntaxOn,
        textarea: codeEl, gutter: gutEl, highlight: $('stHl'),
        activeBand: $('stActBand'), errorBand: $('stErrBand'),
        statusBar: $('stDiag'), statusMsg: $('stDiagMsg'), statusPos: $('stDiagPos'),
        onRun: () => runStudio(false),
        onChange: () => {
          saveDraft();
          if (liveEl.checked) { clearTimeout(liveT); liveT = setTimeout(() => runStudio(true), 450); }
        },
      });
    }

    runBtn.addEventListener('click', () => runStudio(false));
    stopBtn.addEventListener('click', stopStudio);
    clrBtn.addEventListener('click', () => { logEl.textContent = ''; });
    const setApiOpen = open => {
      if (!apiOv) return;
      apiOv.classList.toggle('open', !!open);
      apiOv.setAttribute('aria-hidden', open ? 'false' : 'true');
    };
    if (apiBtn) apiBtn.addEventListener('click', () => setApiOpen(!apiOv.classList.contains('open')));
    if (apiClose) apiClose.addEventListener('click', () => setApiOpen(false));
    if (apiOv) apiOv.addEventListener('click', e => { if (e.target === apiOv) setApiOpen(false); });
    panel.addEventListener('keydown', e => { if (e.key === 'Escape' && apiOv && apiOv.classList.contains('open')) { setApiOpen(false); e.stopPropagation(); } });
    liveEl.addEventListener('change', () => { try { localStorage.setItem(LIVE_KEY, liveEl.checked ? '1' : '0'); } catch {} });
    if (syntaxEl) syntaxEl.addEventListener('change', () => {
      try { localStorage.setItem(SYNTAX_KEY, syntaxEl.checked ? '1' : '0'); } catch {}
      if (editor && typeof editor.setSyntaxEnabled === 'function') editor.setSyntaxEnabled(syntaxEl.checked);
      codeEl.focus();
    });
    tplEl.addEventListener('change', () => {
      const k = tplEl.value; tplEl.value = '';
      if (!k || !TPL[k]) return;
      codeEl.value = TPL[k]; syncGutter(); saveDraft();
      if (liveEl.checked) { clearTimeout(liveT); liveT = setTimeout(() => runStudio(true), 200); }
    });

    instBtn.addEventListener('click', async () => {
      const P = plug();
      if (!P || typeof P.installText !== 'function') { logLine('error', 'Plugin runtime unavailable'); return; }
      const src = codeEl.value;
      try {
        const p = P.parsePlugin(src);
        const r = await P.installText(src, p.meta.id + '.js');
        const msg = 'Installed ' + r.id + (r.replaced ? ' (updated)' : '');
        logLine('sys', msg); toast(msg);
      } catch (e) {
        logLine('error', e && e.message ? e.message : String(e));
      }
    });

    expBtn.addEventListener('click', async () => {
      const P = plug();
      if (!P || typeof P.packHook !== 'function') { logLine('error', 'Export unavailable'); return; }
      try {
        const res = await P.packHook(codeEl.value);
        download(res.filename, res.text, 'text/plain;charset=utf-8');
        logLine('sys', 'Exported ' + res.filename);
      } catch (e) {
        logLine('error', e && e.message ? e.message : String(e));
      }
    });
  })();

  // ---------- go ----------
  for (const e of H.log) { summarise(e); S.entries.push(e); if (match(e)) S.filtered.push(e); }
  S.total = S.entries.length;
  H.subscribe(ingest);
  refreshBuild();
  S.inited = true; if (S.min) { S.full = { w: ui.w || 860, h: ui.h || 640 }; panel.classList.add('min'); $('cptb').title = 'Expand'; }
  if (S.tab && S.tab !== 'log') setTab(S.tab);
  function welcomeIfFirst(after) {
    if (lsGet('habboHook.welcomed', false)) return false;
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
    w.onClose(() => { try { w.destroy(); } catch {} if (after) after(); });
    w.show();
    requestAnimationFrame(() => {
      const r = w.el.getBoundingClientRect();
      w.el.style.left = Math.max(8, Math.round((innerWidth - r.width) / 2)) + 'px';
      w.el.style.top = Math.max(8, Math.round((innerHeight - r.height) / 2) - 24) + 'px';
      clampBox(w.el);
    });
    return true;
  }
  // First launch: pick a window style once, with example windows; afterwards only in Settings.
  let stylePickOpen = false;
  function stylePickerIfFirst() {
    if (stylePickOpen || !WS || lsGet('habboHook.styleChosen', false)) return false;
    stylePickOpen = true;
    let cur = winStyleId();
    const ex = [];
    const w = makeWindow({ title: 'Window style', key: 'style-pick', width: 270, height: 230, minWidth: 230, minHeight: 190, popOut: false, cls: 'welc wsp' });
    w.body.innerHTML =
      `<div class="welc-scroll"><h1>Choose a window style</h1><div class="wsp-list"></div><p class="note">Change it later in Settings.</p></div>` +
      `<div class="welc-acts"><button type="button" class="wsp-prev" title="Previous">&lt;</button><button type="button" class="wsp-next" title="Next">&gt;</button><button type="button" class="go wsp-ok">Use this</button></div>`;
    const list = w.body.querySelector('.wsp-list');
    const paint = () => { for (const b of list.querySelectorAll('button')) b.classList.toggle('on', b.dataset.ws === cur); };
    const preview = id => { cur = id; SETTINGS.windowStyle = id; paint(); applyWinStyle(); };
    for (const [id, label] of WS_LIST) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.ws = id; b.textContent = label;
      b.onclick = () => preview(id); list.appendChild(b);
    }
    const step = d => { const i = WS_LIST.findIndex(s => s[0] === cur); preview(WS_LIST[(i + d + WS_LIST.length) % WS_LIST.length][0]); };
    w.body.querySelector('.wsp-prev').onclick = () => step(-1);
    w.body.querySelector('.wsp-next').onclick = () => step(1);
    let done = false;
    const finish = () => {
      if (done) return; done = true; stylePickOpen = false;
      SETTINGS.windowStyle = cur; saveSettings(); lsSet('habboHook.styleChosen', true);
      for (const x of ex) { try { x.destroy(); } catch {} }
      try { w.destroy(); } catch {}
      applyWinStyle();
      if ($('setwin') && $('setwin').classList.contains('show')) fillSettings();
    };
    w.body.querySelector('.wsp-ok').onclick = () => w.close();
    w.onClose(finish);
    // Example windows: compact previews of Explorer, Settings and Plugins.
    const mk = (title, key, html) => { const x = makeWindow({ title, key: 'style-ex-' + key, width: 280, height: 210, minWidth: 220, minHeight: 150, popOut: false, cls: 'wsx' }); x.body.innerHTML = html; x.onClose(() => { try { x.destroy(); } catch {} }); ex.push(x); return x; };
    const tabsOf = (x, sel) => { for (const t of x.body.querySelectorAll('.tab')) t.onclick = () => { for (const o of x.body.querySelectorAll('.tab')) o.classList.toggle('sel', o === t); if (sel) sel(t.textContent); }; };
    const rowsOf = x => { for (const tr of x.body.querySelectorAll('tr')) tr.onclick = () => { for (const o of x.body.querySelectorAll('tr')) o.classList.toggle('on', o === tr); }; };
    const exp = mk('Explorer', 'explorer',
      '<div class="wsx-pane"><input type="search" placeholder="Search"></div>' +
      '<table><tbody>' + ['habbo_window_layout_frame_xml', 'habbo_skin_frame_xml', 'habbo_blue_skin_png', 'habbo_skin_button_tab_xml', 'text_styles_css'].map((n, i) => '<tr' + (i === 0 ? ' class="on"' : '') + '><td>' + n + '</td></tr>').join('') + '</tbody></table>' +
      '<div class="wsx-pane"><div class="wsx-row"><button type="button">Export</button><button type="button">Preview</button></div></div>');
    rowsOf(exp);
    const set = mk('Settings', 'settings',
      '<details class="setsec" open><summary class="setsum">Appearance</summary><div class="setsec-body">' +
      '<div class="setrow wrap"><span>Window style</span><button type="button" class="on">Default</button><button type="button">Modern</button><button type="button">Clean</button></div>' +
      '<div class="setgrid"><label>Title bars <input type="color" value="#418db0"></label><label>Accent <input type="color" value="#000000"></label></div>' +
      '</div></details>' +
      '<details class="setsec" open><summary class="setsum">Mod Tools</summary><div class="setsec-body"><label class="mtd"><input type="checkbox" checked> Admin mode</label></div></details>');
    for (const b of set.body.querySelectorAll('.setrow button')) b.onclick = () => { for (const o of set.body.querySelectorAll('.setrow button')) o.classList.toggle('on', o === b); };
    const plug = mk('Plugins', 'plugins',
      '<div class="tabs"><span class="tab sel">Installed</span><span class="tab">Store</span></div>' +
      '<table><tbody>' + ['Hook Tools', 'Window Kit', 'DOOM TV'].map(n => '<tr><td>' + n + '</td><td class="wsx-act"><button type="button">Open</button> <button type="button">Toggle</button></td></tr>').join('') + '</tbody></table>');
    tabsOf(plug);
    paint(); applyWinStyle();
    w.show(); for (const x of ex) x.show();
    requestAnimationFrame(() => {
      const G = 12, all = [w, ...ex], sz = [[270, 230], [300, 210], [270, 236], [300, 210]];
      const cw = Math.max(sz[0][0], sz[2][0]), rh = Math.max(sz[0][1], sz[1][1]);
      const tw = cw + G + Math.max(sz[1][0], sz[3][0]), th = rh + G + Math.max(sz[2][1], sz[3][1]);
      const x0 = Math.max(8, Math.round((innerWidth - tw) / 2)), y0 = Math.max(8, Math.round((innerHeight - th) / 2));
      const pos = [[x0, y0], [x0 + cw + G, y0], [x0, y0 + rh + G], [x0 + cw + G, y0 + rh + G]];
      all.forEach((x, i) => { const e = x.el; e.style.width = sz[i][0] + 'px'; e.style.height = sz[i][1] + 'px'; e.style.left = pos[i][0] + 'px'; e.style.top = pos[i][1] + 'px'; clampBox(e); });
      bringFront(w.el);
    });
    return true;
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
  function cmpPatchVer(a, b) {
    const pa = String(a).split('.'), pb = String(b).split('.');
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const sa = pa[i] || '0', sb = pb[i] || '0';
      const na = /^\d+$/.test(sa) ? Number(sa) : NaN, nb = /^\d+$/.test(sb) ? Number(sb) : NaN;
      if (!Number.isNaN(na) && !Number.isNaN(nb)) { if (na !== nb) return na - nb; }
      else if (sa !== sb) return sa < sb ? -1 : 1;
    }
    return 0;
  }
  async function fetchPatchNotes() {
    const text = await fetchPatchNotesFrom(PATCH_NOTES_URL);
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid patch notes catalog');
    const catalog = {};
    for (const [ver, list] of Object.entries(raw)) {
      if (!Array.isArray(list) || !list.length || list.length > 50) continue;
      if (list.some(n => typeof n !== 'string' || !n.trim() || n.length > 500)) continue;
      catalog[ver] = list.map(n => n.trim());
    }
    const versions = Object.keys(catalog).sort(cmpPatchVer);
    return { catalog, versions };
  }
  let patchNotesOpen = false;
  async function patchNotesIfNew(onClose, force) {
    const version = String(H.extVersion || '');
    const lastSeen = String(lsGet('habboHook.patchNotesSeen', '') || '');
    if (!version || patchNotesOpen || (!force && lastSeen === version)) return false;
    let data;
    try {
      data = await fetchPatchNotes();
    } catch (e) {
      if (force) toast('Patch notes unavailable');
      return false;
    }
    const { catalog, versions } = data;
    let idx = versions.indexOf(version);
    if (idx < 0) {
      if (!force || !versions.length) { if (force) toast('No patch notes for this version'); return false; }
      idx = versions.length - 1;
    }
    patchNotesOpen = true;
    const w = makeWindow({ title: `What's new in Hook Packet Tools ${versions[idx]}`, key: 'patch-notes-' + version, width: 440, height: 360, minWidth: 300, minHeight: 240, popOut: false, cls: 'welc' });
    w.body.innerHTML =
      `<div class="welc-scroll"></div>` +
      `<div class="welc-acts">` +
        (versions.length > 1 ? `<button type="button" class="pn-prev">Previous</button><button type="button" class="pn-next">Next</button><span class="pn-pos"></span>` : '') +
        `<button type="button" class="go welc-ok">Got it</button>` +
      `</div>`;
    const sc = w.body.querySelector('.welc-scroll');
    const prevBtn = w.body.querySelector('.pn-prev');
    const nextBtn = w.body.querySelector('.pn-next');
    const posEl = w.body.querySelector('.pn-pos');
    const drawNotes = () => {
      const v = versions[idx];
      const notes = catalog[v] || [];
      w.setTitle(`What's new in Hook Packet Tools ${v}`);
      sc.innerHTML =
        `<h1>What's new in Hook Packet Tools ${esc(v)}</h1>` +
        `<p>Here are the changes in this update:</p>` +
        notes.map(note => `<p class="bullet">·&nbsp;${esc(note)}</p>`).join('');
      sc.scrollTop = 0;
      if (prevBtn) prevBtn.disabled = idx <= 0;
      if (nextBtn) nextBtn.disabled = idx >= versions.length - 1;
      if (posEl) {
        const isNew = !!(lastSeen && cmpPatchVer(v, lastSeen) > 0);
        posEl.innerHTML = `v${esc(v)} (${idx + 1}/${versions.length})` + (isNew ? ` <span class="pn-new">New</span>` : '');
      }
    };
    if (prevBtn) prevBtn.onclick = () => { if (idx > 0) { idx--; drawNotes(); } };
    if (nextBtn) nextBtn.onclick = () => { if (idx < versions.length - 1) { idx++; drawNotes(); } };
    drawNotes();
    const ok = w.body.querySelector('.welc-ok');
    if (ok) ok.onclick = () => w.close();
    lsSet('habboHook.patchNotesSeen', version);
    w.onClose(() => {
      patchNotesOpen = false;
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
    const intro = () => { if (!welcomeIfFirst(stylePickerIfFirst)) stylePickerIfFirst(); };
    patchNotesIfNew(intro).then(shown => {
      if (!shown) intro();
    }).catch(() => intro());
  }
  $('hkNotes').onclick = () => { patchNotesIfNew(null, true).catch(() => toast('Patch notes unavailable')); };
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
  globalThis.__habboHookUI.traffic = TRAFFIC;
  renderRuleState();
  globalThis.__habboHookUI.createPluginOverlay = createPluginOverlay;
})();
