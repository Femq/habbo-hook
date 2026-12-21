// Build-agnostic patcher for the classic-js HabboAirLauncher.browser.js.
(() => {
  const PATCH_VERSION = 18;

  const HOTELS = ['habbo.com', 'habbo.fi', 'habbo.com.br', 'habbo.es', 'habbo.de', 'habbo.fr', 'habbo.it', 'habbo.nl', 'habbo.com.tr'];
  const LAUNCHER_RE = /^https:\/\/images\.habbo\.(?:com|fi|com\.br|es|de|fr|it|nl|com\.tr)\/habbo-clients\/classic-js\/[\w.-]+\/((\d+)_classic-js-([0-9a-f]+))\/habbo-air\/HabboAirLauncher\.browser\.js(?:[?#].*)?$/;
  function launcherInfo(url) {
    const m = LAUNCHER_RE.exec(String(url || ''));
    if (m) return { build: m[1], num: +m[2], hash: m[3], official: true };
    const l = /\/((\d+)_classic-js-([0-9a-f]+))\/(?:[\w-]+\/)*HabboAirLauncher\.browser\.js/.exec(String(url || ''));   // test pages / mirrors
    return l ? { build: l[1], num: +l[2], hash: l[3], official: false } : { build: null, num: null, hash: null, official: false };
  }
  function hotelOf(host) {
    host = String(host || '').toLowerCase().replace(/^www\./, '');
    return HOTELS.find(h => host === h || host.endsWith('.' + h)) || null;
  }

  const ID = '[\\w$]+';
  const ESC = x => x.replace(/\$/g, '\\$');
  const KW = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'with']);
  const H = 'globalThis.__habboHook';

  // last regex match that starts in [from, to)
  function lastMatch(src, re, from, to) {
    const g = new RegExp(re.source, 'g'); g.lastIndex = Math.max(0, from); let m, best = null;
    while ((m = g.exec(src)) && m.index < to) { if (!KW.has(m[1])) best = m; if (g.lastIndex === m.index) g.lastIndex++; }
    return best;
  }
  function firstMatch(src, re, from = 0, to = src.length) {
    const g = new RegExp(re.source, 'g'); g.lastIndex = Math.max(0, from);
    const m = g.exec(src); return m && m.index < to ? m : null;
  }
  function wrapMethod(m, name, params, alias, hook) {
    const call = params.split(',').map(p => p.split('=')[0]).join(',');
    return { pos: m.index, del: m[0].length, ins: `${name}(${params}){let __r=this.${alias}(${call});try{${hook}}catch(__e){}return __r}${alias}(${params}){` };
  }

  function floorEditorAnchor(src) {
    const fail = () => null;
    const mk = firstMatch(src, new RegExp(`get windowManager\\(\\)\\{if\\(this\\.(${ID})==null\\)throw new Error\\("BCFloorPlanEditor has been disposed\\."\\)`));
    if (!mk) return fail();
    const WM = mk[1];
    const cs = src.lastIndexOf('=class', mk.index);
    const ctor = cs >= 0 && firstMatch(src, new RegExp(`constructor\\((${ID})\\)\\{`), cs, mk.index);
    if (!ctor) return fail();
    const clsEnd = src.indexOf('};var ', mk.index);
    const ER = [cs, clsEnd > 0 ? clsEnd : mk.index + 60000];
    if (!firstMatch(src, /\["add_tile","remove_tile","increase_height","decrease_height","set_enter_tile"\]/, ER[0], ER[1])) return fail();
    const hmf = firstMatch(src, new RegExp(`get ${ID}\\(\\)\\{if\\(this\\.(${ID})==null\\)throw new Error\\("HeightMapEditor is not initialized\\."\\)`), ER[0], ER[1]);
    if (!hmf) return fail();
    const HMF = hmf[1];
    const gd = firstMatch(src, new RegExp(`getData\\(\\)\\{return this\\.(${ID})\\.map\\((${ID})=>\`\\$\\{\\2\\}\\\\r\`\\)\\.join\\(""\\)\\}`));
    if (!gd) return fail();
    const ROWS = gd[1];
    const mcs = src.lastIndexOf('=class', gd.index);
    const mname = lastMatch(src, new RegExp(`(?:var|let|const) (${ID})=class`), mcs - 12, mcs + 8);
    const mend = src.indexOf('};var ', gd.index), MR = [mcs, mend > 0 ? mend : gd.index + 20000];
    if (!mname) return fail();
    const mf = firstMatch(src, new RegExp(`this\\.(${ID})=new ${ESC(mname[1])}\\(this\\)`), ER[0], ER[1]);
    if (!mf) return fail();
    const MODEL = mf[1];
    const parse = firstMatch(src, new RegExp(String.raw`(${ID})\((${ID})=""\)\{let (${ID})=\2\.split\("\\r"\);this\.${ESC(ROWS)}=\[\]`), MR[0], MR[1]);
    const set = firstMatch(src, new RegExp(`(${ID})\\((${ID}),(${ID}),(${ID})\\)\\{if\\(\\2<0\\|\\|\\3<0\\|\\|!this\\.${ID}\\(\\2,\\3\\)\\)return!1;for\\(;\\2>=this\\.(${ID});\\)if\\(!this\\.(${ID})\\(\\)\\)return!1;for\\(;\\3>=this\\.(${ID});\\)if\\(!this\\.(${ID})\\(\\)\\)return!1;`), MR[0], MR[1]);
    const occ = firstMatch(src, new RegExp(`(${ID})\\((${ID}),(${ID})\\)\\{return this\\.(${ID})==null\\|\\|this\\.\\4\\.length<\\3\\+1\\|\\|\\(this\\.\\4\\[\\3\\]\\?\\.length\\?\\?0\\)<\\2\\+1\\?!1:this\\.\\4\\[\\3\\]\\[\\2\\]===!0\\}`), MR[0], MR[1]);
    const lim = firstMatch(src, new RegExp(`(${ID})\\((${ID}),(${ID})\\)\\{return!\\(!this\\.${ID}\\.${ID}&&\\(\\2-1\\)\\*\\(\\3-1\\)>${ID}\\.${ID}\\|\\|\\2>${ID}\\.${ID}\\|\\|\\3>${ID}\\.${ID}\\)\\}`), MR[0], MR[1]);
    if (!parse || !set || !occ || !lim) return fail();
    const PARSE = parse[1], SET = set[1], WF = set[5], ADDCOL = set[6], HF = set[7], ADDROW = set[8], OCCFN = occ[1], OCCF = occ[4], LIMIT = lim[1];
    const uv = firstMatch(src, new RegExp(`updateView\\(\\)\\{let ${ID}=\\[\\],${ID}=Number\\.MAX_SAFE_INTEGER`));
    if (!uv) return fail();
    const hcs = src.lastIndexOf('=class', uv.index), hEnd = src.indexOf('};var ', uv.index), HR = [hcs, hEnd > 0 ? hEnd : uv.index + 20000];
    const tile = firstMatch(src, new RegExp(`(${ID})\\((${ID}),(${ID})\\)\\{let (${ID})=this\\.${ID}\\(\\2,\\3\\);return this\\.${ID}\\(\\4\\.x,\\4\\.y\\)\\}`), HR[0], HR[1]);
    const hs = firstMatch(src, new RegExp(`set (${ID})\\((${ID})\\)\\{this\\.(${ID})=Math\\.min\\((${ID})\\.(${ID}),Math\\.max\\(0,\\2\\)\\)\\}get \\1\\(\\)\\{return this\\.\\3\\}`), HR[0], HR[1]);
    if (!tile || !hs) return fail();
    const TILEAT = tile[1], HSET = hs[1], MAXH = hs[5];
    const mc = firstMatch(src, new RegExp(`get ${ID}\\(\\)\\{let (${ID})=this\\.(${ID})\\?\\.findChildByName\\("mouse_capturer"\\)`), ER[0], ER[1]);
    if (!mc) return fail();
    const EWF = mc[2];
    const names = { FP_WIN: EWF, FP_WM: WM, FP_MODEL: MODEL, FP_HM: HMF, FP_ROWS: ROWS, FP_PARSE: PARSE, FP_SET: SET, FP_W: WF, FP_H: HF, FP_ADDCOL: ADDCOL, FP_ADDROW: ADDROW, FP_OCC: OCCFN, FP_OCCF: OCCF, FP_LIMIT: LIMIT, FP_TILEAT: TILEAT, FP_HEIGHT: HSET, FP_MAXH: MAXH };
    const method = `__hkFP(){const E=this,M=E.${MODEL},K=()=>E.${HMF};return{editor:E,model:M,hm:K,` +
      `tileAt:(ev,t)=>{const h=K();return h?h.${TILEAT}(ev,t):null},` +
      `load:txt=>{M.${PARSE}(txt);const o=M.${OCCF};if(o){const w=M.${WF},n=M.${HF};while(o.length<n)o.push([]);for(let y=0;y<n;y++){const r=o[y]||(o[y]=[]);while(r.length<w)r.push(!1)}}},` +
      `set:(x,y,h)=>M.${SET}(x,y,h),size:()=>[M.${WF},M.${HF}],fits:(w,h)=>!!M.${LIMIT}(w,h),` +
      `addCol:()=>!!M.${ADDCOL}(!0),addRow:()=>!!M.${ADDROW}(!0),occupied:(x,y)=>!!M.${OCCFN}(x,y),` +
      `height:v=>{const h=K();if(!h)return 0;if(v!==void 0)h.${HSET}=v;return h.${HSET}},` +
      `maxHeight:()=>{const h=K();return h&&h.constructor.${MAXH}?h.constructor.${MAXH}-1:29},` +
      `win:()=>E.${EWF},elements:()=>{const w=E.${EWF};return w?["mouse_capturer","heightmap_bitmap"].map(n=>w.findChildByName(n)).filter(Boolean):[]},` +
      `redraw:()=>{const h=K();h&&h.updateView()}}}`;
    const edits = [
      { pos: ctor.index + ctor[0].length, del: 0, ins: `try{globalThis.__hkFloor=this}catch(__e){}` },
      { pos: mk.index, del: 0, ins: method },
    ];
    return { edits, names, report: { ok: true, names } };
  }

  function discoverLauncher(src) {
    const anchors = [], edits = [], names = {};
    const A = (name, required, feature, strategies) => {
      const a = { name, required, feature, ok: false, strategy: null, tried: [] };
      for (const [sname, fn] of strategies) {
        let r = null; try { r = fn(); } catch (e) { r = null; }
        a.tried.push(sname);
        if (r) { a.ok = true; a.strategy = sname; if (r.edits) edits.push(...r.edits.map(e => ({ ...e, a: name }))); if (r.names) Object.assign(names, r.names); break; }
      }
      anchors.push(a); return a;
    };
    const lenStr = src.indexOf('Invalid message length');     // codec frame splitter: stable error string

    // --- packet-out: plaintext outgoing, before the client's RC4 ---
    A('packet-out', true, 'Packet log (outgoing)', [
      ['send-encode', () => {
        const m = firstMatch(src, new RegExp(`let (${ID})=this\\.#(${ID})\\.encode\\((${ID}),(${ID})\\.(${ID})\\(\\)\\);`));
        if (!m) return null;
        const [all, T, C, HDR, COMP, ARRM] = m;
        names.CODEC = C;
        return { edits: [{ pos: m.index + all.length, del: 0, ins: `try{const __h=${H};__h&&__h.out&&__h.out(${HDR},${T}.toUint8Array().subarray(6),${COMP},(()=>{try{return ${COMP}.${ARRM}()}catch(_){return null}})(),__h.__W||null)}catch(__e){}` }] };
      }],
      ['codec-encode-wrap', () => {
        if (lenStr < 0) return null;
        const m = lastMatch(src, new RegExp(`\\b(encode)\\((${ID}),(${ID})\\)\\{`), lenStr - 6000, lenStr);
        if (!m) return null;
        return { edits: [wrapMethod(m, 'encode', `${m[2]},${m[3]}`, '__hkEnc', `const __h=${H};__h&&__h.out&&!__h._quiet&&__h.out(${m[2]},__r.toUint8Array().subarray(6),null,${m[3]},__h.__W||null)`)] };
      }],
    ]);

    // --- packet-in: incoming frames after decryption, in the codec's frame splitter ---
    let ENV = null;
    A('packet-in', true, 'Packet log (incoming)', [
      ['recv-split', () => {
        const m = firstMatch(src, new RegExp(`(${ID})\\.position=0;let (${ID})=\\1\\.readShort\\(\\);(${ID})\\.push\\(new (${ID})\\(\\2,\\1\\)\\)`));
        if (!m) return null;
        const [all, O, D, LIST, E] = m; ENV = E;
        return { edits: [{ pos: m.index, del: all.length, ins: `${O}.position=0;let ${D}=${O}.readShort(),__hkDrop=!1,__hkRep=null;try{const __h=${H};if(__h&&__h.in){const __p=${O}.toUint8Array().subarray(2);__h.in(${D},__p);const __v=__h.inVeto&&__h.inVeto(${D},__p);__v instanceof Uint8Array?__hkRep=__v:__hkDrop=!!__v}}catch(__e){}__hkRep?${LIST}.push(new ${E}(${D},(()=>{try{const __n=new ${O}.constructor;__n.writeShort(${D});for(let __i=0;__i<__hkRep.length;__i++)__n.writeByte(__hkRep[__i]);__n.position=2;return __n}catch(__e){${O}.position=2;return ${O}}})())):__hkDrop||${LIST}.push(new ${E}(${D},${O}))` }] };
      }],
      ['push-envelope', () => {
        if (lenStr < 0) return null;
        const m = firstMatch(src, new RegExp(`(${ID})\\.push\\(new (${ID})\\((${ID}),(${ID})\\)\\)`), lenStr, lenStr + 2500);
        if (!m) return null;
        const [all, LIST, E, D, O] = m;
        if (!new RegExp(`\\b${D.replace(/\$/g, '\\$')}=${O.replace(/\$/g, '\\$')}\\.readShort\\(\\)`).test(src.slice(lenStr, m.index))) return null;
        ENV = E;
        return { edits: [{ pos: m.index, del: all.length, ins: `${LIST}.push(((d,o)=>{try{const __h=${H};__h&&__h.in&&__h.in(d,o.toUint8Array().subarray(2))}catch(__e){}return new ${E}(d,o)})(${D},${O}))` }] };
      }],
      ['codec-decode-wrap', () => {
        if (lenStr < 0) return null;
        const m = lastMatch(src, new RegExp(`(?:^|[^\\w$.#])(${ID})\\((${ID}),(${ID})\\)\\{`), lenStr - 2500, lenStr);
        if (!m) return null;
        const at = m.index + m[0].indexOf(m[1]);
        const mm = { index: at, 0: m[0].slice(m[0].indexOf(m[1])) };
        return { edits: [wrapMethod(mm, m[1], `${m[2]},${m[3]}`, '__hkDec', `const __h=${H};if(__h&&__h.inEnvelopes)__h.inEnvelopes(__r)`)] };
      }],
    ]);

    A('out-veto', false, 'Plugin chat commands', [
      ['send-encode-veto', () => {
        const m = firstMatch(src, new RegExp(`(?:let|var|const) (${ID})=this\\.#(${ID})\\.encode\\((${ID}),(${ID})\\.(${ID})\\(\\)\\);`));
        if (!m) return null;
        const [, , , HDR, COMP, ARRM] = m;
        if (!/[;{]$/.test(src.slice(Math.max(0, m.index - 1), m.index))) return null;   // must start a statement
        return { edits: [{ pos: m.index, del: 0, ins: `if((()=>{try{const __h=${H};return!!(__h&&__h.veto&&__h.veto(${HDR},(()=>{try{return ${COMP}.${ARRM}()}catch(_){return null}})()))}catch(__e){return!1}})())return!0;` }] };
      }],
    ]);

    // --- connection: expose each connection object ---
    A('connection', true, 'Connection tracking', [
      ['createConnection', () => {
        const m = firstMatch(src, new RegExp(`createConnection\\((${ID})=null\\)\\{let (${ID})=new (${ID})\\(this,\\1\\);`));
        if (!m) return null;
        return { edits: [{ pos: m.index + m[0].length, del: 0, ins: `try{${H}&&${H}.conn&&${H}.conn(${m[2]})}catch(__e){}` }] };
      }],
      ['createConnection-wrap', () => {
        const m = firstMatch(src, new RegExp(`\\b(createConnection)\\((${ID}(?:=null)?)\\)\\{`));
        if (!m) return null;
        return { edits: [wrapMethod(m, 'createConnection', m[2], '__hkCC', `${H}&&${H}.conn&&${H}.conn(__r)`)] };
      }],
    ]);

    let sendAt = -1, CI = null, ENCM = null, SOCK = null, CODEC = names.CODEC || null;
    A('manual-send', true, 'Manual send (Composer)', [
      ['send-encrypt', () => {
        const m = firstMatch(src, new RegExp(`this\\.#(${ID})\\.(${ID})\\((${ID})\\),this\\.#(${ID})\\.writeBytes\\(\\3\\),this\\.#\\4\\.flush\\(\\),!0\\)\\}`));
        const sre = new RegExp(`\\b(send)\\((${ID})\\)\\{if\\(this\\.disposed\\)return!1;`);
        const s = m && (lastMatch(src, sre, m.index - 3000, m.index) || firstMatch(src, sre, m.index, m.index + 3000));
        if (!m || !s) return null;
        [, CI, ENCM, , SOCK] = m; sendAt = s.index;
        return {};
      }],
      ['encrypt-write', () => {
        const m = firstMatch(src, new RegExp(`this\\.#(${ID})\\.(${ID})\\((${ID})\\)[,;]\\s*this\\.#(${ID})\\.writeBytes\\(\\3\\)`));
        const s = m && lastMatch(src, new RegExp(`(?:^|[^\\w$.#])(send)\\((${ID})\\)\\{`), m.index - 3000, m.index);
        if (!m || !s) return null;
        [, CI, ENCM, , SOCK] = m; sendAt = s.index + s[0].indexOf('send(');
        return {};
      }],
    ]);
    const ms = anchors[anchors.length - 1];
    if (ms.ok) {
      if (!CODEC) { const c = lastMatch(src, new RegExp(`this\\.#(${ID})\\.encode\\(`), sendAt, sendAt + 3000); CODEC = c && c[1]; }
      if (!CODEC) { const c = firstMatch(src, new RegExp(`this\\.#(${ID})\\.encode\\(`), sendAt, sendAt + 3000); CODEC = c && c[1]; }
      if (!CODEC) { ms.ok = false; ms.strategy = null; ms.tried.push('codec-field (missing)'); }
    }
    const enc0 = c => `(this.#${c}.__hkEnc?this.#${c}.__hkEnc(0,[]):this.#${c}.encode(0,[]))`;
    if (ms.ok) {
      names.CODEC = CODEC; names.CIPH = CI; names.ENCM = ENCM; names.SOCK = SOCK;
      edits.push({ a: 'manual-send', pos: sendAt, del: 0, ins:
        `__hkSendRaw(id,u8){if(this.disposed||this.#${SOCK}==null||!this.#${SOCK}.connected||this.#${CI}==null||this.#${CODEC}==null)return!1;` +
        `let t=${enc0(CODEC)};t.position=4;t.writeShort(id);if(u8)for(let i=0;i<u8.length;i++)t.writeByte(u8[i]);t.position=0;t.writeInt(t.length-4);t.position=t.length;` +
        `this.#${CI}.${ENCM}(t);this.#${SOCK}.writeBytes(t);this.#${SOCK}.flush();return!0}` });
    }

    // --- inject (optional): plaintext packet into the client's own parse + dispatch ---
    A('inject', false, 'Inject to client', [
      ['dispatch', () => {
        if (!ms.ok || !ENV) return null;
        const m = firstMatch(src, new RegExp(`else\\{let (${ID})=this\\.#(${ID})\\((${ID})\\);\\1!=null&&this\\.#(${ID})\\((${ID}),\\1\\)\\}`));
        if (!m) return null;
        names.ENV = ENV; names.PARSE = m[2]; names.DISP = m[4];
        return { edits: [{ pos: sendAt, del: 0, ins:
          `__hkInjectIn(id,u8){if(this.disposed||this.#${CODEC}==null)return!1;let f=${enc0(CODEC)},o=new f.constructor;o.writeShort(id);if(u8)for(let i=0;i<u8.length;i++)o.writeByte(u8[i]);o.position=2;` +
          `let r=new ${ENV}(id,o),i=this.#${m[2]}(r);if(i==null)return 0;this.#${m[4]}(id,i);return!0}` }] };
      }],
    ]);

    // --- outgoing field types (optional): the codec's wrapper classes for short/byte/long ---
    A('field-types', false, 'Outgoing field types', [
      ['encode-wrappers', () => {
        const m = firstMatch(src, new RegExp(`else if\\((${ID}) instanceof (${ID})\\)(${ID})\\.writeShort\\(\\1\\.value\\);else if\\(\\1 instanceof (${ID})\\)\\3\\.writeByte\\(\\1\\.value\\);else if\\(\\1 instanceof (${ID})\\)\\{`));
        if (!m) return null;
        const te = firstMatch(src, new RegExp(`let (${ID})=new (${ID});\\1\\.writeInt\\(0\\),\\1\\.writeShort\\(`), m.index - 600, m.index);
        const W = `[${m[2]},${m[4]},${m[5]},${te ? te[2] : 'null'}]`;
        return { edits: [{ pos: src.length, del: 0, ins: `\n;try{${H}&&(${H}.__W=${W})}catch(__e){}\n` }] };
      }],
    ]);

    // --- debug mode (optional) ---
    A('debug-window-manager', false, 'Debug: window hover', [
      ['initComponent', () => {
        const m = firstMatch(src, new RegExp(`initComponent\\(\\)\\{(?=let ${ID}=this\\.assets\\.getAssetByName\\("habbo_element_description_xml"\\))`));
        return m && { edits: [{ pos: m.index + m[0].length, del: 0, ins: `try{${H}&&(${H}.wm=this)}catch(__e){}` }] };
      }],
      ['initComponent-near-string', () => {
        const at = src.indexOf('"habbo_element_description_xml"'); if (at < 0) return null;
        const m = lastMatch(src, /(initComponent)\(\)\{/, at - 1500, at);
        return m && { edits: [{ pos: m.index + m[0].length, del: 0, ins: `try{${H}&&(${H}.wm=this)}catch(__e){}` }] };
      }],
    ]);
    A('debug-window-types', false, 'Debug: window type names', [
      ['types-table', () => {
        const m = firstMatch(src, new RegExp(`(${ID})=class extends ${ID}\\{static\\{${ID}\\(this,"_i\\w+"\\)\\}static (${ID})\\((${ID}),(${ID})=null\\)\\{if\\(\\3\\.background=`));
        return m && { edits: [{ pos: src.length, del: 0, ins: `\n;try{${H}&&(${H}.winTypes=()=>{let a={},b={};${m[1]}.${m[2]}(a,b);return b})}catch(__e){}\n` }] };
      }],
    ]);
    A('debug-room-object-events', false, 'Debug: room objects', [
      ['room-event-ctor', () => {
        const m = firstMatch(src, new RegExp(`constructor\\((${ID}),(${ID}),(${ID}),(${ID}),(${ID})=!1,(${ID})=!1,(${ID})=!1\\)\\{super\\(\\1,\\5,\\6\\);this\\.id=\\2;this\\.category=\\3;this\\.roomId=\\4;`));
        return m && { edits: [{ pos: m.index + m[0].length, del: 0, ins: `try{${H}&&${H}.roomEv&&${H}.roomEv(${m[1]},${m[2]},${m[3]},${m[4]})}catch(__e){}` }] };
      }],
      ['room-event-fields', () => {
        const m = firstMatch(src, new RegExp(`constructor\\((${ID}),(${ID}),(${ID}),(${ID})(?:,${ID}=!1)*\\)\\{super\\([^)]*\\)[;,]this\\.id=\\2[;,]this\\.category=\\3[;,]this\\.roomId=\\4;`));
        return m && { edits: [{ pos: m.index + m[0].length, del: 0, ins: `try{${H}&&${H}.roomEv&&${H}.roomEv(${m[1]},${m[2]},${m[3]},${m[4]})}catch(__e){}` }] };
      }],
    ]);

    A('area-highlight', false, 'In-room area highlight', [
      ['area-manager', () => {
        const hm = firstMatch(src, new RegExp(`handleTileMouseEvent\\((${ID})\\)\\{let ${ID}=this\\.${ID}===`));
        if (!hm) return null;
        const act = lastMatch(src, new RegExp(`(activate)\\((${ID}),(${ID})\\)\\{if\\(this\\.(${ID})!==(${ID})\\.(${ID})\\)return!1;this\\._callback=`), hm.index - 2500, hm.index);
        if (!act) return null;
        const SF = act[4], CLS = act[5], IDLE = act[6];
        const ac = firstMatch(src, new RegExp(`return this\\.${SF.replace(/\$/g, '\\$')}=${CLS}\\.(${ID}),!0\\}deactivate\\(\\)\\{`), act.index, hm.index);
        const de = firstMatch(src, new RegExp(`\\}this\\.(${ID})\\(\\),this\\.${SF.replace(/\$/g, '\\$')}=${CLS}\\.${IDLE.replace(/\$/g, '\\$')}\\}\\}`), act.index, hm.index);
        const sa = lastMatch(src, new RegExp(`(${ID})\\((${ID}),(${ID}),(${ID}),(${ID})\\)\\{if\\(this\\.${SF.replace(/\$/g, '\\$')}===${CLS}\\.${IDLE.replace(/\$/g, '\\$')}\\)return;`), act.index, hm.index);
        if (!ac || !de || !sa) return null;
        const tail = src.slice(sa.index, hm.index);
        const st = new RegExp(`(${ID})\\.(${ID})\\[this\\.(${ID})\\]\\)\\}$`).exec(tail);
        if (!st || st[1] !== CLS) return null;
        const ctor = lastMatch(src, new RegExp(`constructor\\((${ID})\\)\\{(?=this\\.(${ID})=\\1,this\\.\\2\\.events\\.addEventListener\\?\\.\\()`), act.index - 1800, act.index);
        if (!ctor) return null;
        const ACT = ac[1], HIDE = de[1], SET = sa[1], MAP = st[2], STYLE = st[3];
        const methods = `__hkAreaSet(x,y,w,h,st){if(this.${SF}!==${CLS}.${IDLE})return!1;let k=Object.keys(${CLS}.${MAP});this.${STYLE}=k.indexOf(st)>=0?st:k[0];this.${SF}=${CLS}.${ACT};try{this.${SET}(x|0,y|0,w|0,h|0)}finally{this.${SF}=${CLS}.${IDLE}}this.__hk=1;return!0}` +
          `__hkAreaOff(){if(!this.__hk)return!1;this.__hk=0;if(this.${SF}!==${CLS}.${IDLE})return!1;this.${SF}=${CLS}.${ACT};try{this._callback=null;this.${HIDE}()}finally{this.${SF}=${CLS}.${IDLE}}return!0}` +
          `__hkAreaStyles(){return Object.keys(${CLS}.${MAP})}`;
        const edits = [
          { pos: ctor.index + ctor[0].length, del: 0, ins: `try{globalThis.__hkArea=this}catch(__e){}` },
          { pos: hm.index, del: 0, ins: methods },
        ];
        const names = { AREA_SET: SET, AREA_HIDE: HIDE, AREA_STATE: SF };
        try {
          const vm = firstMatch(src, new RegExp(`(${ID})\\((${ID}),(${ID}),(${ID}),(${ID}),(${ID})\\)\\{this\\.(${ID})\\(\\),this\\.(${ID})=\\2,this\\.(${ID})=\\3,this\\.(${ID})=\\4,this\\.(${ID})=\\5,this\\.(${ID})=\\6,this\\.(${ID})\\?\\.\\1\\(\\2,\\3,\\4,\\5\\),this\\.(${ID})\\(this\\.(${ID})\\.length\\),this\\.(${ID})\\(\\),this\\.reset\\(\\)\\}`));
          const gm = vm && lastMatch(src, new RegExp(`let (${ID})=this\\.(${ID})\\.(${ID})\\(this\\.\\2\\.(${ID}),-1,(${ID}\\.${ID})\\);\\1\\?\\.(${ID})\\(\\)\\?\\.${vm[1].replace(/\$/g, '\\$')}\\(`), hm.index - 2500, hm.index);
          if (vm && gm) {
            const [, SETR, , , , , , CLR, , , , , FF, PF, CREATE, VPL, CLRARR] = vm;
            const ESC = x => x.replace(/\$/g, '\\$');
            const pm = firstMatch(src, new RegExp(`${ESC(SETR)}\\((${ID}),(${ID}),(${ID}),(${ID})\\)\\{this\\.(${ID})\\(\\),this\\.(${ID})!=null&&this\\.(${ID})\\(this\\.\\6,\\1\\*4,\\2\\*4,\\3\\*4,\\4\\*4,!0\\)\\}`));
            const pc = pm && firstMatch(src, new RegExp(`${ESC(pm[5])}\\(\\)\\{let (${ID})=this\\.(${ID})\\.length,(${ID})=Math\\.max\\(0,this\\.(${ID})\\.length-\\1\\)`), pm.index, pm.index + 900);
            const fm = pc && firstMatch(src, new RegExp(`this\\.${ESC(PF)}\\?\\.(${ID})\\((${ID})\\)\\?\\((${ID})\\.filters=this\\.${ESC(FF)}\\.length>0\\?this\\.${ESC(FF)}:null`), vm.index - 20000, vm.index + 20000);
            if (pm && pc && fm) {
              const GETVIZ = gm[6], ENG = gm[2], GETOBJ = gm[3], ROOMID = gm[4], PX = gm[5], MAPF = pm[6], BUILD = pm[7], PL = pc[4];
              const vizMethod = `__hkRects(L){this.${CLR}();this.__hkL=L;const P=this.${PF};if(P==null||P.${MAPF}==null){this.${CLRARR}();this.reset();return 0}const b=this.${VPL}.length;let n=0;try{for(const g of L){const p0=P.${PL}.length;for(const q of g.r){P.${BUILD}(P.${MAPF},q[0]*4,q[1]*4,q[2]*4,q[3]*4,!0);n++}for(let i=p0;i<P.${PL}.length;i++)P.${PL}[i].__hkF=g.f}}catch(__e){}if(L.length&&L[0].f)this.${FF}=L[0].f;this.${CREATE}(b);this.${CLRARR}();this.reset();return n}`;
              const mgrMethods = `__hkAreaFlush(x){if(this.${SF}!==${CLS}.${IDLE}&&!this.__hkP)return!1;let e=this.${ENG}.${GETOBJ}(this.${ENG}.${ROOMID},-1,${PX}),v=e?.${GETVIZ}();if(!v||typeof v.__hkRects!=="function")return!1;let k=Object.keys(${CLS}.${MAP}),L=[];for(const[,q]of this.__hkM||[])L.push({r:q[0],f:${CLS}.${MAP}[k.indexOf(q[1])>=0?q[1]:k[0]]});if(x&&this.__hkP)L.push({r:[x],f:${CLS}.${MAP}[this.__hkP.st]});return v.__hkRects(L)>=0}` +
                `__hkAreaAdd(id,rects,st){id=String(id);const m=this.__hkM||(this.__hkM=new Map),o=m.get(id);m.set(id,[rects.map(q=>[q[0]|0,q[1]|0,q[2]|0,q[3]|0]),String(st||"")]);if(this.__hkAreaFlush())return!0;o?m.set(id,o):m.delete(id);return!1}` +
                `__hkAreaRemove(id){const m=this.__hkM;if(!m||!m.delete(String(id)))return!1;this.__hkAreaFlush();return!0}` +
                `__hkAreaClear(){if(!this.__hkM||!this.__hkM.size)return!1;this.__hkM.clear();this.__hkAreaFlush();return!0}` +
                `__hkAreaIds(){return this.__hkM?[...this.__hkM.keys()]:[]}`;
              const arm = firstMatch(src, new RegExp(`(${ID})\\(\\)\\{this\\.${ESC(SF)}===${ESC(CLS)}\\.${ESC(ACT)}&&\\(this\\.(${ID})\\(\\),this\\.${ESC(SF)}=${ESC(CLS)}\\.(${ID}),this\\.(${ID})\\.(${ID})\\(!0\\)\\)\\}`), act.index, hm.index);
              let pickMethods = '';
              if (arm) {
                const ARM = arm[1];
                pickMethods = `__hkAreaPick(cb,st,end){if(this.__hkP||this.${SF}!==${CLS}.${IDLE})return!1;let k=Object.keys(${CLS}.${MAP}),me=this;st=k.indexOf(st)>=0?st:k[0];this.__hkP={cb:cb,st:st,end:end};if(!this.activate(function(x,y,w,h){let p=me.__hkP;if(!p||!(w>0&&h>0))return;try{p.cb(x,y,w,h)}catch(__e){}if(me.__hkP&&me.${SF}===${CLS}.${ACT}){me.${ARM}();me.__hkAreaFlush()}},st)){this.__hkP=null;return!1}this.${ARM}();this.__hkAreaFlush();return!0}` +
                  `__hkAreaUnpick(){if(!this.__hkP)return!1;this.__hkP=null;this.deactivate();return!0}` +
                  `__hkAreaPicking(){return!!this.__hkP}`;
                names.AREA_ARM = ARM;
              }
              edits.push({ pos: hm.index, del: 0, ins: mgrMethods + pickMethods });
              if (arm) edits.push({ pos: hm.index - 1, del: 0, ins: `;this.__hkP&&this.__hkAreaFlush([${sa[2]},${sa[3]},${sa[4]},${sa[5]}])` });
              edits.push({ pos: vm.index, del: 0, ins: vizMethod });
              // per-plane filter: a rectangle plane tagged __hkF keeps its own style
              const fl = fm[0].length - ('this.' + FF + '.length>0?this.' + FF + ':null').length;   // up to and including "S.filters="
              edits.push({ pos: fm.index + fl, del: ('this.' + FF + '.length>0?this.' + FF + ':null').length, ins: `this.${PF}.${PL}[${fm[2]}].__hkF||(this.${FF}.length>0?this.${FF}:null)` });
              // the game's own area selection ending clears the planes: put ours back
              if (de) edits.push({ pos: de.index + de[0].length - 2, del: 0, ins: `,this.__hkP&&(this.__hkP.end&&this.__hkP.end("game"),this.__hkP=null),this.__hkM&&this.__hkM.size&&this.__hkAreaFlush()` });
              // a re-parsed floor plan drops the rectangle planes: rebuild them
              const rf = firstMatch(src, new RegExp(`\\.${ESC(SETR)}\\(this\\.${ESC(vm[8])},this\\.${ESC(vm[9])},this\\.${ESC(vm[10])},this\\.${ESC(vm[11])}\\),this\\.${ESC(CREATE)}\\(\\)\\)\\}`), vm.index, vm.index + 6000);
              if (rf) edits.push({ pos: rf.index + rf[0].length - 2, del: 0, ins: `,this.__hkL&&this.__hkL.length&&this.__hkRects(this.__hkL)` });
              names.AREA_MULTI = 1;
            }
          }
        } catch (__e) { /* multi-region stays off */ }
        return { edits, names };
      }],
    ]);

    A('floor-editor', false, 'Floor plan tools', [
      ['floor-editor', () => { const r = floorEditorAnchor(src); return r && { edits: r.edits, names: r.names }; }],
    ]);

    A('notifier', false, 'Habbo notifications', [
      ['notifications-controller', () => {
        const m = firstMatch(src, new RegExp(`let (${ID})=this\\.(${ID})\\?\\.(${ID})\\.getAssetByName\\("habbo_notifications_config_xml"\\)`));
        if (!m) return null;
        const cs = src.lastIndexOf('=class', m.index);
        const end = src.indexOf('};var ', m.index);
        const add = cs >= 0 && firstMatch(src, new RegExp(`\\b(addItem)\\((${ID}),(${ID}),(${ID}),(${ID})=null,(${ID})=null,(${ID})=null,(${ID})=null\\)\\{if\\(this\\.${ID}\\?\\.disabled\\)return 0;let ${ID}=this\\.${ID}\\.getValue\\("styles"\\)`), cs, end > 0 ? end + 40000 : m.index + 40000);
        if (!add) return null;
        return { names: { NOTIFY_ADD: add[1] }, edits: [
          { pos: m.index, del: 0, ins: `try{globalThis.__hkNotifier=this}catch(__e){}` },
          { pos: src.length, del: 0, ins: `\n;try{globalThis.__hkNotifyAnchor=${JSON.stringify(add[1])}}catch(__e){}\n` },
        ] };
      }],
    ]);

    A('room-render', false, 'Room screenshot', [
      ['room-engine-render', () => {
        const m = firstMatch(src, new RegExp(String.raw`(?<=[;}])(${ID})\((${ID}),(${ID}),(${ID})\)\{\4=\4\.replace\(/.{1,40}?/g,""\);let (${ID})=this\.getRoomCanvas\(\2,\3\);if\(\5==null\)return;let (${ID})=\5\.(${ID})\(\),(${ID});try\{\8=(${ID})\.encode\(\6\)\}finally\{\6\.dispose\(\)\}`));
        if (!m) return null;
        const R = m[7], ENC = m[9];
        const cs = src.lastIndexOf('=class', m.index);
        if (cs < 0) return null;
        const body = src.slice(cs, m.index);
        if (!/get activeRoomId\(\)\{/.test(body) || !body.includes('_activeRoomActiveCanvas')) return null;
        const ctor = firstMatch(src, new RegExp(String.raw`constructor\((${ID}),(${ID})=0\)\{super\(\1,\2\)\}`), cs, m.index);
        if (!ctor) return null;
        const rm = firstMatch(src, new RegExp(String.raw`(?<=[;}])${ESC(R)}\(\)\{this\.`));
        if (!rm) return null;
        const dr = firstMatch(src, new RegExp(String.raw`(${ID})\.draw\(this\.display,new ${ID}\(1,0,0,1,-(${ID})\.x,-\2\.y\)\)(?=,\1\}finally\{)`), rm.index, rm.index + 4000);
        if (!dr) return null;
        const method = `__hkRoomShot(){try{let __e=this.activeRoomId,__t=this._activeRoomActiveCanvas,__a=__t>=0?this.getRoomCanvas(__e,__t):null;for(let __i=0;__a==null&&__i<4;__i++)__a=this.getRoomCanvas(__e,__i);if(__a==null)return null;let __sc=__a.scale,__ox=__a.screenOffsetX,__oy=__a.screenOffsetY,__bw=__a.width/__sc,__bh=__a.height/__sc,__s=__a.${R}(),__b=__s.__hkB||null,__o;try{__o=${ENC}.encode(__s)}finally{__s.dispose()}let __u=typeof __o.toUint8Array=="function"?__o.toUint8Array():__o;return{png:Uint8Array.from(__u),scale:__sc,offsetX:__ox,offsetY:__oy,baseWidth:__bw,baseHeight:__bh,originX:__b?__b.x:null,originY:__b?__b.y:null}}catch(__x){return null}}`;
        return { names: { ROOM_RENDER: R }, edits: [
          { pos: ctor.index + ctor[0].length - 1, del: 0, ins: ';try{globalThis.__hkRoomEngine=this}catch(__e){}' },
          { pos: m.index, del: 0, ins: method },
          { pos: dr.index + dr[0].length, del: 0, ins: `,${dr[1]}.__hkB={x:${dr[2]}.x,y:${dr[2]}.y}` },
        ] };
      }],
      ['room-engine-render-options', () => {
        // build 145+: screenshot method takes an options object (background, layers, crop)
        const m = firstMatch(src, new RegExp(String.raw`(?<=[;}])(${ID})\((${ID}),(${ID}),(${ID}),(${ID})=\{\}\)\{let (${ID})=this\.getRoomCanvas\(\2,\3\);if\(\6==null\)return;`));
        if (!m) return null;
        const seg = src.slice(m.index, m.index + 3000);
        const rc = firstMatch(seg, new RegExp(String.raw`,(${ID})=${ESC(m[6])}\.(${ID})\(`));
        if (!rc) return null;
        const R = rc[2], V = rc[1];
        const cs = src.lastIndexOf('=class', m.index);
        if (cs < 0) return null;
        const body = src.slice(cs, m.index);
        if (!/get activeRoomId\(\)\{/.test(body) || !body.includes('_activeRoomActiveCanvas')) return null;
        const enc = firstMatch(seg, new RegExp(String.raw`:(${ID})\.encode\(${ESC(V)}\)\}finally\{${ESC(V)}\.dispose\(\)\}`));
        let ENC = enc && enc[1];
        if (!ENC) {
          // build 147+: encoding moved to a static helper on the same class
          const hlp = firstMatch(seg, new RegExp(String.raw`=${ID}\.(${ID})\(${ESC(V)}[^)]*\)\}finally\{${ESC(V)}\.dispose\(\)\}`));
          if (hlp) {
            const hm = firstMatch(body, new RegExp(String.raw`static ${ESC(hlp[1])}\([^)]*\)\{`));
            const he = hm && firstMatch(body, new RegExp(String.raw`(?<![\w$])(${ID})\.encode\(`), hm.index, hm.index + 2000);
            if (he) ENC = he[1];
          }
        }
        if (!ENC) return null;
        const ctor = firstMatch(src, new RegExp(String.raw`constructor\((${ID}),(${ID})=0\)\{super\(\1,\2\)\}`), cs, m.index);
        if (!ctor) return null;
        const rm = firstMatch(src, new RegExp(String.raw`(?<=[;}])${ESC(R)}\((${ID})=0,(${ID})=!1,(${ID})(?:,${ID}=!1)?\)\{`));
        if (!rm) return null;
        const dr = firstMatch(src, new RegExp(String.raw`(${ID})\.draw\(this\.scene,(${ID}),[^()]*\)(?=[,}])`), rm.index, rm.index + 6000);
        if (!dr) return null;
        const og = firstMatch(src, new RegExp(String.raw`${ESC(dr[2])}=[^;]*?:new ${ID}\(1,0,0,1,-(${ID})\.x,-\1\.y\)`), rm.index, dr.index);
        if (!og) return null;
        const method = `__hkRoomShot(){try{let __e=this.activeRoomId,__t=this._activeRoomActiveCanvas,__a=__t>=0?this.getRoomCanvas(__e,__t):null;for(let __i=0;__a==null&&__i<4;__i++)__a=this.getRoomCanvas(__e,__i);if(__a==null)return null;let __sc=__a.scale,__ox=__a.screenOffsetX,__oy=__a.screenOffsetY,__bw=__a.width/__sc,__bh=__a.height/__sc,__s=__a.${R}(),__b=__s.__hkB||null,__o;try{__o=${ENC}.encode(__s)}finally{__s.dispose()}let __u=typeof __o.toUint8Array=="function"?__o.toUint8Array():__o;return{png:Uint8Array.from(__u),scale:__sc,offsetX:__ox,offsetY:__oy,baseWidth:__bw,baseHeight:__bh,originX:__b?__b.x:null,originY:__b?__b.y:null}}catch(__x){return null}}`;
        return { names: { ROOM_RENDER: R }, edits: [
          { pos: ctor.index + ctor[0].length - 1, del: 0, ins: ';try{globalThis.__hkRoomEngine=this}catch(__e){}' },
          { pos: m.index, del: 0, ins: method },
          { pos: dr.index + dr[0].length, del: 0, ins: `,${dr[1]}.__hkB={x:${og[1]}.x,y:${og[1]}.y}` },
        ] };
      }],
    ]);

    // --- live theme (optional) ---
    A('theme-layout-xml', false, 'Theme: live window colours', [
      ['buildFromXML', () => {
        const m = firstMatch(src, new RegExp(`buildFromXML\\((${ID}),(${ID})=1,(${ID})=null\\)\\{`));
        if (!m) return null;
        const E = m[1], T = m[2], R = m[3];
        const hook = `const __o=${E};try{const __h=${H};if(__h&&__h.layoutXmlCap)__h.layoutXmlCap(${E});if(__h&&__h.layoutXml){const __x=__h.layoutXml(${E});if(__x!=null)${E}=__x}}catch(__e){try{console.debug("[habbo-hook] layout rewrite",__e)}catch(_){}${E}=__o}try{const __r=this.__hkBFX(${E},${T},${R});try{const __h=${H};__h&&__h.layoutXmlBind&&__h.layoutXmlBind(__r,${E});__h&&__h.uiWin&&__h.uiWin("built",__r)}catch(__e){}return __r}catch(__e){if(${E}!==__o){try{const __r2=this.__hkBFX(__o,${T},${R});try{const __h=${H};__h&&__h.layoutXmlBind&&__h.layoutXmlBind(__r2,__o);__h&&__h.uiWin&&__h.uiWin("built",__r2)}catch(_){}return __r2}catch(__f){}}throw __e}`;
        const ins = `buildFromXML(${E},${T}=1,${R}=null){${hook}}__hkBFX(${E},${T}=1,${R}=null){`;
        return { edits: [{ pos: m.index, del: m[0].length, ins }] };
      }],
    ]);
    A('theme-catalog-color', false, 'Theme: shop colour', [
      ['catalog-color', () => {
        const m = firstMatch(src, new RegExp(`(${ID})\\.color=(${ID})\\?4296112:16758076`));
        return m && { edits: [{ pos: m.index, del: m[0].length, ins: `${m[1]}.color=(function(){try{var h=${H},c=h&&h.layoutColor&&h.layoutColor("catalog");if(c!=null)return c}catch(__e){}return ${m[2]}?4296112:16758076}())` }] };
      }],
    ]);
    A('theme-window-show', false, 'Window shown (themes, client UI)', [
      ['set-visible', () => {
        const m = firstMatch(src, new RegExp(`set visible\\((${ID})\\)\\{if\\(\\1!=this\\.(${ID})\\)\\{`));
        return m && { edits: [{ pos: m.index + m[0].length, del: 0, ins: `try{var __h=${H};if(__h){${m[1]}&&__h.themeOnShow&&__h.themeOnShow(this);__h.uiWin&&__h.uiWin(${m[1]}?"shown":"hidden",this)}}catch(__e){}` }] };
      }],
    ]);
    A('theme-desktop-add', false, 'Window added (themes, client UI)', [
      ['addChild', () => {
        const m = firstMatch(src, new RegExp(`addChild\\((${ID})\\)\\{let (${ID})=\\1;\\2\\.parent!=null&&\\2\\.parent\\.removeChild\\(\\2\\),this\\._children\\|\\|\\(this\\._children=new Array\\)`));
        return m && { edits: [{ pos: m.index + 'addChild('.length + m[1].length + 2, del: 0, ins: `try{var __h=${H};if(__h){__h.themeOnAdd&&__h.themeOnAdd(${m[1]},this);__h.uiWin&&__h.uiWin("added",${m[1]},this)}}catch(__e){}` }] };
      }],
    ]);

    // --- client UI layer (optional, plugin API 7) ---
    A('pixi-app', false, 'Client UI: Pixi app', [
      ['main-stage', () => {
        const m = firstMatch(src, new RegExp(`let (${ID})=new (${ID})\\((${ID})\\.width,\\3\\.height\\);(${ID})\\.stage\\.addChild\\(\\1\\.(${ID})\\(\\)\\);`));
        if (!m) return null;
        const near = src.lastIndexOf('.canvas.tabIndex=0', m.index);
        if (near < 0 || m.index - near > 1500) return null;
        const [all, C, , , D, G] = m;
        return { names: { PIXI_DISPLAY: G }, edits: [{ pos: m.index + all.length, del: 0, ins: `try{const __h=${H};__h&&(__h.pixi=Object.freeze({app:${D},stage:${D}.stage,flashStage:${C},display:function(o){try{return o&&typeof o.${G}=="function"?o.${G}():null}catch(__e){return null}}}))}catch(__e){}` }] };
      }],
    ]);
    A('ui-chat-widget', false, 'Client UI: chat forward', [
      ['sendChat-ctor', () => {
        const s = firstMatch(src, new RegExp(`sendChat\\((${ID}),(${ID}),(${ID})="",(${ID})=0\\)\\{`));
        if (!s) return null;
        const cs = src.lastIndexOf('=class', s.index);
        if (cs < 0 || s.index - cs > 8000) return null;
        const c = firstMatch(src, new RegExp(`constructor\\((${ID}),(${ID}),(${ID}),(${ID}),(${ID}),(${ID})\\)\\{super\\(\\1,\\2,\\3,\\4\\)[^{}]*?\\1!=null&&\\(\\1\\.widget=this\\)[^{}]*\\}`), cs, s.index);
        return c && { edits: [{ pos: c.index + c[0].length - 1, del: 0, ins: `;try{${H}&&(${H}.chatWidget=this)}catch(__e){}` }] };
      }],
    ]);
    A('ui-toolbar-click', false, 'Client UI: toolbar forward', [
      ['toolbar-event', () => {
        const k = src.indexOf('="HTE_TOOLBAR_CLICK"');
        if (k < 0) return null;
        const head = lastMatch(src, new RegExp(`var (${ID})=class extends ${ID}\\{static\\{${ID}\\(this,"\\w+"\\)\\}`), k - 1500, k);
        if (!head) return null;
        const key = lastMatch(src, new RegExp(`static (${ID})="HTE_TOOLBAR_CLICK"`), head.index, k + 1);
        const set = firstMatch(src, new RegExp(`constructor\\((${ID}),(${ID})=!1,(${ID})=!1\\)\\{super\\(\\1,\\2,\\3\\)\\}set (${ID})\\((${ID})\\)\\{this\\.(${ID})=\\5\\}`), k, k + 800);
        if (!key || !set || src.slice(head.index, set.index).includes('};var ')) return null;
        const CLS = head[1], KEY = key[1], SET = set[4];
        return { edits: [{ pos: src.length, del: 0, ins: `\n;try{${H}&&(${H}.toolbarClick=function(t,i){var a=new ${CLS}(${CLS}.${KEY});a.${SET}=i;t.events.dispatchEvent(a);return!0})}catch(__e){}\n` }] };
      }],
    ]);

    const requiredMissing = anchors.filter(a => a.required && !a.ok).map(a => a.name);
    return { ok: requiredMissing.length === 0, version: PATCH_VERSION, anchors, edits, names, requiredMissing };
  }

  function applyEdits(src, edits) {
    const list = edits.map((e, i) => ({ ...e, i })).sort((a, b) => a.pos - b.pos || a.i - b.i);
    let out = '', at = 0;
    for (const e of list) {
      if (e.pos < at || e.pos + e.del > src.length) throw new Error('overlapping or out-of-range edit at ' + e.pos);
      if (e.expect != null && src.substr(e.pos, e.expect.length) !== e.expect) throw new Error('edit does not match the source at ' + e.pos);
      out += src.slice(at, e.pos) + e.ins; at = e.pos + e.del;
    }
    return out + src.slice(at);
  }
  function withExpect(src, edits) { return edits.map(e => ({ a: e.a, pos: e.pos, del: e.del, ins: e.ins, expect: src.substr(e.pos, Math.max(e.del, 24)) })); }
  function finalizeSource(src, url) { return src.split('import.meta.url').join(JSON.stringify(String(url))); }

  function reportList(anchors) { return anchors.map(a => (a.ok ? a.name : '(missing) ' + a.name)); }

  // Compatibility wrapper (tests / older callers): discover + apply in one step.
  function patchHabboLauncher(src, originalUrl, opts = {}) {
    const d = discoverLauncher(src);
    if (!d.ok && opts.throwOnMissing) throw new Error('anchor not found: ' + d.requiredMissing.join(', '));
    const report = reportList(d.anchors);
    return { ok: d.ok, src: finalizeSource(applyEdits(src, d.edits), originalUrl), report, anchors: d.anchors, edits: d.edits, names: d.names, requiredMissing: d.requiredMissing, version: d.version };
  }

  const PACKET_ANCHORS = ['packet-out', 'packet-in', 'connection', 'manual-send', 'inject', 'field-types'];
  const api = { PACKET_ANCHORS, PATCH_VERSION, HOTELS, LAUNCHER_RE, launcherInfo, hotelOf, discoverLauncher, floorEditorAnchor, applyEdits, withExpect, finalizeSource, reportList, patchHabboLauncher };
  globalThis.__habboPatcher = api;
  globalThis.patchHabboLauncher = patchHabboLauncher;
  if (typeof module !== 'undefined') module.exports = api;
})();
