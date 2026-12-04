(() => {
  const qs = new URLSearchParams(location.search), id = qs.get('id') || '';
  const inExt = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
  let port = null, bc = null;
  const send = m => { try { if (port) port.postMessage(m); else if (bc) bc.postMessage(m); } catch {} };
  const nodes = new Map(); let shell = null, headT = null, headS = null, lastHb = Date.now(), overlay = null;
  const SKIP = a => /^on/i.test(a);
  const BAD = new Set(['script', 'iframe', 'object', 'embed', 'link']);
  function paintCanvas(c, url) {
    if (!url) return; const im = new Image(); im.onload = () => { try { const x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); } catch {} }; im.src = url;
  }
  function applyProps(n, p) {
    if (!p) return;
    try {
      if ('value' in p && n.value !== p.value && n.ownerDocument.activeElement !== n) n.value = p.value;
      if ('checked' in p) n.checked = !!p.checked;
      if ('disabled' in p) n.disabled = !!p.disabled;
      if ('selectedIndex' in p) n.selectedIndex = p.selectedIndex;
      if ('selected' in p) n.selected = !!p.selected;
      if ('scrollTop' in p && Math.abs(n.scrollTop - p.scrollTop) > 1) { n.__hkScroll = p.scrollTop; n.scrollTop = p.scrollTop; }
    } catch {}
  }
  function mk(o) {
    if (o.t === '#') { const t = document.createTextNode(o.v); nodes.set(o.i, t); return t; }
    if (BAD.has(o.t)) return document.createComment('');
    const n = o.ns ? document.createElementNS(o.ns, o.t) : document.createElement(o.t); nodes.set(o.i, n);
    for (const k in o.a) { if (SKIP(k)) continue; try { n.setAttribute(k, o.a[k]); } catch {} }
    if (o.t === 'canvas') paintCanvas(n, o.cv);
    for (const c of o.c) if (c) n.appendChild(mk(c));
    if (o.p) applyProps(n, o.p);
    if (o.t === 'select' && o.p) setTimeout(() => applyProps(n, o.p), 0);
    return n;
  }
  const dropIds = n => { for (const [i, x] of nodes) if (x === n) { nodes.delete(i); break; } if (n.nodeType === 1) for (const c of n.childNodes) dropIds(c); };
  const cleanCls = c => String(c || '').split(/\s+/).filter(x => x && x !== 'cpt' && x !== 'mir' && x !== 'min').concat(['popped', 'show']).join(' ');
  function init(m) {
    document.title = m.title || 'Habbo tool';
    for (const css of m.css || []) { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }
    const base = document.createElement('style');
    base.textContent = 'html,body{margin:0;height:100%;overflow:hidden;background:#fff}.panel.popped{position:fixed!important;inset:0!important;left:0!important;top:0!important;width:auto!important;height:auto!important;max-width:none!important;max-height:none!important;resize:none;display:flex!important;border:0;box-shadow:none;margin:0;transform:none}.panel.popped .pophd{cursor:default}.pophd .x,.pophd .mn{cursor:pointer;flex:none}.hkoff{position:fixed;inset:0;background:rgba(255,255,255,.88);color:#333;display:none;align-items:center;justify-content:center;font:13px sans-serif;text-align:center;padding:20px;z-index:99}';
    document.head.appendChild(base);
    // the page's skin: same variables as the original panel
    document.body.textContent = '';
    shell = document.createElement('div'); shell.className = cleanCls(m.tree.a && m.tree.a.class); shell.setAttribute('style', m.style || '');
    nodes.set(m.tree.i, shell);
    const hd = document.createElement('div'); hd.className = 'hd pophd';
    const t = document.createElement('span'); t.className = 't'; headT = document.createElement('span'); headT.textContent = m.title || ''; t.appendChild(headT);
    headS = document.createElement('span'); headS.className = 'pwst'; const sp = document.createElement('span'); sp.className = 'sp';
    const dock = document.createElement('span'); dock.className = 'mn pwdk'; dock.textContent = 'v'; dock.title = 'Snap back into the game'; dock.onclick = () => send({ t: 'dock' });
    const x = document.createElement('span'); x.className = 'x'; x.textContent = 'x'; x.title = 'Close'; x.onclick = () => send({ t: 'close' });
    hd.append(t, headS, sp, dock, x); shell.appendChild(hd);
    for (const c of m.tree.c) if (c) shell.appendChild(mk(c));
    document.body.appendChild(shell);
    overlay = document.createElement('div'); overlay.className = 'hkoff'; overlay.textContent = 'The game page is not answering. Reload it, or close this window.'; document.body.appendChild(overlay);
    status(m.status);
    sendSize();
  }
  function status(s) { if (!headS) return; headS.textContent = s && s.text ? s.text : ''; headS.classList.toggle('on', !!(s && s.on)); }
  function applyOp(op) {
    const n = op.id === 0 || (op.root && nodes.get(op.id) === shell) ? shell : nodes.get(op.id);
    switch (op.op) {
      case 'attr': {
        const tgt = op.root ? shell : n; if (!tgt || SKIP(op.k)) return;
        if (op.root && op.k === 'class') { tgt.className = cleanCls(op.v); return; }
        if (op.root && op.k === 'style') { tgt.setAttribute('style', op.v || ''); return; }
        if (op.v == null) tgt.removeAttribute(op.k); else { try { tgt.setAttribute(op.k, op.v); } catch {} }
        if (op.k === 'value' && 'value' in tgt && tgt.ownerDocument.activeElement !== tgt) tgt.value = op.v == null ? '' : op.v;
        break;
      }
      case 'text': if (n) n.nodeValue = op.v; break;
      case 'prop': if (n) applyProps(n, op.p); break;
      case 'cv': if (n) { if (n.width !== op.w) n.width = op.w; if (n.height !== op.h) n.height = op.h; paintCanvas(n, op.u); } break;
      case 'kids': {
        const parent = op.id === 0 ? shell : n; if (!parent) return;
        const keep = new Set(), list = [];
        for (const c of op.c) { if (!c) continue; const x = c.r != null ? nodes.get(c.r) : mk(c); if (x) { list.push(x); keep.add(x); } }
        const head = parent === shell ? hd0() : null;
        for (const old of [...parent.childNodes]) if (old !== head && !keep.has(old)) { dropIds(old); old.remove(); }
        let ref = head ? head.nextSibling : parent.firstChild;
        for (const x of list) { if (x === ref) { ref = ref.nextSibling; continue; } parent.insertBefore(x, ref); }
        break;
      }
    }
  }
  const hd0 = () => shell && shell.querySelector(':scope > .pophd');
  // ---- events out ----
  const idOf = n => { for (let e = n; e; e = e.parentNode) { if (e === shell) return 0; for (const [i, x] of nodes) if (x === e) return i; } return null; };
  const exact = n => { for (const [i, x] of nodes) if (x === n) return i; return null; };
  const rel = (e, n) => { const r = n.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const mods = e => ({ shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
  const isCanvas = n => n && n.localName === 'canvas';
  function wire() {
    const D = document; let downT = null;
    D.addEventListener('pointerdown', e => { downT = e.target; }, true);
    D.addEventListener('click', e => {
      const n = e.target; if (!shell || !shell.contains(n) || hd0().contains(n)) return;
      if (n.localName === 'input' && n.type === 'file') return;               // the file dialog must open here
      if (n.localName === 'input' && n.labels && n.labels[0] && downT && downT !== n && n.labels[0].contains(downT)) { e.preventDefault(); return; }   // label already relayed
      if (n.localName === 'select' || n.localName === 'option') return;
      e.preventDefault(); e.stopPropagation();
      const id = exact(n); if (id == null) return;
      send({ t: 'ev', id, type: 'click', ...rel(e, n), ...mods(e), button: e.button, detail: e.detail });
    }, true);
    for (const type of ['dblclick', 'contextmenu']) D.addEventListener(type, e => {
      const n = e.target; if (!shell || !shell.contains(n) || hd0().contains(n)) return;
      if (type === 'contextmenu') { const tag = n.localName; if (!((tag === 'input' || tag === 'textarea') && !n.readOnly)) e.preventDefault(); }
      const id = exact(n); if (id == null) return; send({ t: 'ev', id, type, ...rel(e, n), ...mods(e), button: e.button });
    }, true);
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup']) D.addEventListener(type, e => {
      const n = e.target; if (!isCanvas(n)) return; const id = exact(n); if (id == null) return;
      send({ t: 'ev', id, type, ...rel(e, n), ...mods(e), button: e.button, buttons: e.buttons });
    }, true);
    let mmT = 0;
    D.addEventListener('mousemove', e => { const n = e.target; if (!isCanvas(n) || Date.now() - mmT < 40) return; mmT = Date.now(); const id = exact(n); if (id != null) send({ t: 'ev', id, type: 'mousemove', ...rel(e, n), ...mods(e), buttons: e.buttons }); }, true);
    D.addEventListener('input', e => { const n = e.target; if (!('value' in n)) return; const id = exact(n); if (id != null) send({ t: 'ev', id, type: 'input', value: n.value }); }, true);
    D.addEventListener('change', e => {
      const n = e.target; const id = exact(n); if (id == null) return;
      if (n.localName === 'input' && n.type === 'file') {
        const files = [...(n.files || [])].slice(0, 6); Promise.all(files.map(f => f.arrayBuffer().then(b => { let s = ''; const u = new Uint8Array(b); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return { name: f.name, type: f.type, b64: btoa(s) }; }))).then(fs => send({ t: 'ev', id, type: 'files', files: fs })); return;
      }
      if (n.localName === 'input' && (n.type === 'checkbox' || n.type === 'radio')) return;
      send({ t: 'ev', id, type: 'change', value: n.value, selectedIndex: n.selectedIndex });
    }, true);
    for (const kind of ['keydown', 'keyup']) D.addEventListener(kind, e => {
      if (!shell) return; let n = e.target; if (!shell.contains(n)) n = shell; const id = exact(n); if (id == null) return;
      send({ t: 'ev', id, type: 'key', kind, key: e.key, code: e.code, ...mods(e), repeat: e.repeat });
    }, true);
    D.addEventListener('scroll', e => { const n = e.target; if (!n || n.nodeType !== 1 || n.__hkScroll === n.scrollTop) { if (n && n.__hkScroll === n.scrollTop) n.__hkScroll = null; return; } const id = exact(n); if (id != null) send({ t: 'ev', id, type: 'scroll', top: Math.round(n.scrollTop) }); }, true);
    window.addEventListener('resize', sendSize);
  }
  let sizeT = 0;
  function sendSize() { clearTimeout(sizeT); sizeT = setTimeout(() => send({ t: 'resize', w: innerWidth, h: innerHeight }), 60); }
  function recv(m) {
    if (!m) return;
    if (m.t === 'init') { init(m); wire(); }
    else if (m.t === 'ops') for (const op of m.ops) { try { applyOp(op); } catch (e) { console.debug(e); } }
    else if (m.t === 'status') status(m.s);
    else if (m.t === 'title') { if (headT) headT.textContent = m.v; document.title = m.v; }
    else if (m.t === 'hb') { lastHb = Date.now(); if (overlay) overlay.style.display = 'none'; }
  }
  if (inExt) {
    port = chrome.runtime.connect({ name: 'pop:' + id }); port.onMessage.addListener(recv);
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; });
  } else { bc = new BroadcastChannel('hkpop:' + id); bc.onmessage = e => recv(e.data); }
  setInterval(() => { if (overlay && Date.now() - lastHb > 6500) overlay.style.display = 'flex'; }, 1500);
  send({ t: 'hello' });
  window.addEventListener('pagehide', () => send({ t: 'closed' }));
})();
