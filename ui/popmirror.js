(() => {
  const HTMLNS = 'http://www.w3.org/1999/xhtml';
  let bridge = false; const sess = new Map(), opening = new Map();
  const toBridge = m => { try { window.postMessage(Object.assign({ __hkpop: 1, to: 'bridge' }, m), window.location.origin); } catch {} };
  window.addEventListener('message', e => {
    const m = e.data; if (e.source !== window || !m || m.__hkpop !== 1 || m.to !== 'page') return;
    if (m.op === 'bridge') { bridge = true; return; }
    if (m.op === 'opened') { const f = opening.get(m.id); if (f) { opening.delete(m.id); f(!!m.ok); } return; }
    const s = sess.get(m.id); if (!s) return;
    if (m.op === 'msg') s.recv(m.m); else if (m.op === 'closed') s.closed(true, 'close');
  });
  toBridge({ op: 'ping' });
  const bcMode = () => globalThis.__habboPopBC && globalThis.__habboPopBC.url;
  const available = () => !!(bridge || bcMode());

  function open(o) {
    return new Promise((resolve, reject) => {
      const id = String(o.key || 'win').replace(/\W+/g, '_').slice(0, 60) + '-' + Math.random().toString(36).slice(2, 8);
      let ctl = null, bc = null, win = null;
      const send = m => { if (bc) bc.postMessage(m); else toBridge({ op: 'send', id, m }); };
      const finish = () => { ctl = makeMirror(id, o, send, () => { try { if (bc) { bc.close(); if (win && !win.closed) win.close(); } else toBridge({ op: 'close', id }); } catch {} sess.delete(id); }); sess.set(id, ctl); resolve(ctl); };
      if (bcMode()) {
        bc = new BroadcastChannel('hkpop:' + id);
        bc.onmessage = ev => { const s = sess.get(id); if (s) s.recv(ev.data); };
        win = window.open(globalThis.__habboPopBC.url + '?id=' + encodeURIComponent(id), '_blank', 'popup=yes,width=' + Math.round(o.w || 480) + ',height=' + Math.round(o.h || 420));
        if (!win) { reject(new Error('blocked')); return; }
        const t = setInterval(() => { if (win.closed) { clearInterval(t); const s = sess.get(id); if (s) s.closed(true, 'close'); } }, 400);
        finish(); return;
      }
      if (!bridge) { reject(new Error('no bridge')); return; }
      const timer = setTimeout(() => { if (opening.delete(id)) reject(new Error('timeout')); }, 2500);
      opening.set(id, ok => { clearTimeout(timer); if (ok) finish(); else reject(new Error('refused')); });
      const sx = Number.isFinite(window.screenX) ? window.screenX + 60 : undefined, sy = Number.isFinite(window.screenY) ? window.screenY + 80 : undefined;
      toBridge({ op: 'open', id, w: Math.round(o.w || 480), h: Math.round(o.h || 420) + 36, x: sx, y: sy });
    });
  }

  function makeMirror(id, o, send, disposeTransport) {
    const el = o.el, ids = new WeakMap(), nodes = new Map(), sent = new WeakSet(), last = new Map();
    let nid = 1, dead = false, queue = [], flushT = 0;
    const idOf = n => { let i = ids.get(n); if (!i) { i = nid++; ids.set(n, i); } nodes.set(i, n); return i; };
    const isHead = n => n.nodeType === 1 && n.classList.contains('pophd') && n.parentNode === el;
    const SKIP_ATTR = a => /^on/i.test(a) || a.startsWith('data-hk');
    const cvUrl = c => { try { return c.width && c.height ? c.toDataURL() : ''; } catch { return ''; } };
    const props = n => {
      const t = n.localName, p = {};
      if (t === 'input') { p.value = n.value; if (n.type === 'checkbox' || n.type === 'radio') p.checked = n.checked; p.disabled = n.disabled; }
      else if (t === 'textarea') { p.value = n.value; p.disabled = n.disabled; }
      else if (t === 'select') { p.selectedIndex = n.selectedIndex; p.disabled = n.disabled; }
      else if (t === 'option') p.selected = n.selected;
      else if (t === 'button') p.disabled = n.disabled;
      if (n.scrollHeight > n.clientHeight + 1 || n.scrollTop) p.scrollTop = Math.round(n.scrollTop);
      return p;
    };
    function ser(n, top) {
      if (n.nodeType === 3) { sent.add(n); return { i: idOf(n), t: '#', v: n.nodeValue }; }
      if (n.nodeType !== 1) return null;
      const tag = n.localName; if (tag === 'script' || tag === 'iframe' || tag === 'object' || tag === 'embed' || tag === 'link') return null;
      const r = { i: idOf(n), t: tag, a: {}, c: [] }; sent.add(n);
      if (n.namespaceURI !== HTMLNS) r.ns = n.namespaceURI;
      for (const at of n.attributes) if (!SKIP_ATTR(at.name)) r.a[at.name] = at.value;
      if (tag === 'canvas') { r.cv = cvUrl(n); last.set(r.i, 'cv:' + r.cv.length + r.cv.slice(-40)); }
      const p = props(n); if (Object.keys(p).length) { r.p = p; last.set(r.i, JSON.stringify(p)); }
      for (const c of n.childNodes) { if (top && isHead(c)) continue; const s = ser(c); if (s) r.c.push(s); }
      return r;
    }
    function forget(n) { sent.delete(n); const i = ids.get(n); if (i) { nodes.delete(i); last.delete(i); } if (n.nodeType === 1) for (const c of n.childNodes) forget(c); }
    const kidsOf = (p, top) => { const out = []; for (const c of p.childNodes) { if (top && isHead(c)) continue; if (c.nodeType !== 1 && c.nodeType !== 3) continue; if (c.nodeType === 1 && ['script', 'iframe', 'object', 'embed', 'link'].includes(c.localName)) continue; out.push(sent.has(c) ? { r: ids.get(c) } : ser(c)); } return out; };
    const styleTexts = () => { const out = []; try { for (const st of (o.styleRoot || document).querySelectorAll('style')) out.push(st.textContent); } catch {} return out; };
    const post = m => { if (!dead) { try { send(m); } catch {} } };
    const push = op => { queue.push(op); if (!flushT) flushT = setTimeout(flush, 40); };
    function flush() { flushT = 0; if (dead || !queue.length) return; const ops = queue; queue = []; post({ t: 'ops', ops }); }

    const mo = new MutationObserver(recs => {
      if (dead) return; const kidsOfNodes = new Set(), seen = new Set();
      for (const r of recs) {
        const tgt = r.target; if (tgt !== el && !nodes.has(ids.get(tgt))) continue;
        if (r.type === 'childList') { for (const n of r.removedNodes) if (!n.isConnected || n.parentNode !== tgt) forget(n); kidsOfNodes.add(tgt); }
        else if (r.type === 'attributes') { if (SKIP_ATTR(r.attributeName)) continue; const k = tgt === el ? '@' : '', key = ids.get(tgt) + '|' + r.attributeName; if (seen.has(key)) continue; seen.add(key); push({ op: 'attr', id: ids.get(tgt), k: r.attributeName, v: tgt.getAttribute(r.attributeName), root: tgt === el }); void k; }
        else if (r.type === 'characterData') push({ op: 'text', id: ids.get(tgt), v: tgt.nodeValue });
      }
      for (const p of kidsOfNodes) if (p === el || nodes.has(ids.get(p))) push({ op: 'kids', id: ids.get(p), c: kidsOf(p, p === el) });
    });
    mo.observe(el, { childList: true, attributes: true, characterData: true, subtree: true });
    idOf(el);

    // values that are not attributes: form controls, scroll position, canvas pictures
    let tickN = 0;
    const tick = () => {
      if (dead) return; tickN++;
      for (const [i, n] of nodes) {
        if (n.nodeType !== 1 || !n.isConnected) continue;
        const t = n.localName;
        if (t === 'canvas') { if (tickN % 3 === 0) { const u = cvUrl(n), sig = 'cv:' + u.length + u.slice(-40); if (last.get(i) !== sig) { last.set(i, sig); push({ op: 'cv', id: i, w: n.width, h: n.height, u }); } } continue; }
        const p = props(n), js = JSON.stringify(p); if (js !== '{}' && last.get(i) !== js) { last.set(i, js); push({ op: 'prop', id: i, p }); }
      }
    };
    const tickT = setInterval(tick, 150), hbT = setInterval(() => post({ t: 'hb' }), 2000);

    const mouse = (n, m, type) => {
      const r = n.getBoundingClientRect();
      n.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + (m.x || 0), clientY: r.top + (m.y || 0), button: m.button || 0, buttons: m.buttons || 0, shiftKey: !!m.shift, ctrlKey: !!m.ctrl, altKey: !!m.alt, metaKey: !!m.meta, detail: m.detail || 1 }));
    };
    function recv(m) {
      if (dead || !m) return;
      if (m.t === 'hello') { post({ t: 'init', title: o.title, cls: el.className, style: el.getAttribute('style') || '', css: styleTexts(), tree: ser(el, true), status: o.status ? o.status() : null }); return; }
      if (m.t === 'resize') { if (m.w > 100 && m.h > 60) { el.style.width = Math.round(m.w) + 'px'; el.style.height = Math.round(m.h) + 'px'; } return; }
      if (m.t === 'dock') { closed(true, 'dock'); return; }
      if (m.t === 'close' || m.t === 'closed') { closed(true, 'close'); return; }
      if (m.t !== 'ev') return;
      const n = m.id === 0 ? el : nodes.get(m.id); if (!n || !n.isConnected) return;
      try {
        switch (m.type) {
          case 'click': if (!m.shift && !m.ctrl && !m.alt && !m.meta && typeof n.click === 'function') n.click(); else mouse(n, m, 'click'); break;
          case 'dblclick': case 'contextmenu': case 'mousedown': case 'mouseup': case 'mousemove': mouse(n, m, m.type); break;
          case 'pointerdown': case 'pointerup': n.dispatchEvent(new PointerEvent(m.type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, pointerType: 'mouse', clientX: n.getBoundingClientRect().left + (m.x || 0), clientY: n.getBoundingClientRect().top + (m.y || 0), button: m.button || 0, buttons: m.buttons || 0, shiftKey: !!m.shift, ctrlKey: !!m.ctrl, altKey: !!m.alt })); break;
          case 'input': if ('value' in n) { n.value = m.value; last.set(m.id, JSON.stringify(props(n))); } n.dispatchEvent(new Event('input', { bubbles: true })); break;
          case 'change': if (n.localName === 'select' && Number.isInteger(m.selectedIndex)) n.selectedIndex = m.selectedIndex; else if ('value' in n && m.value != null && n.type !== 'file' && n.type !== 'checkbox' && n.type !== 'radio') n.value = m.value; last.set(m.id, JSON.stringify(props(n))); n.dispatchEvent(new Event('change', { bubbles: true })); break;
          case 'key': n.dispatchEvent(new KeyboardEvent(m.kind, { bubbles: true, cancelable: true, composed: true, key: m.key, code: m.code, shiftKey: !!m.shift, ctrlKey: !!m.ctrl, altKey: !!m.alt, metaKey: !!m.meta, repeat: !!m.repeat })); break;
          case 'scroll': n.scrollTop = m.top; last.delete(m.id); break;
          case 'files': { const dt = new DataTransfer(); for (const f of m.files || []) { const bin = atob(f.b64), u8 = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k); dt.items.add(new File([u8], f.name, { type: f.type })); } n.files = dt.files; n.dispatchEvent(new Event('change', { bubbles: true })); break; }
        }
      } catch (e) { console.debug('[habbo pop-out]', e); }
      setTimeout(tick, 30);
    }
    function closed(fromPopup, reason) { if (dead) return; dead = true; mo.disconnect(); clearInterval(tickT); clearInterval(hbT); clearTimeout(flushT); disposeTransport(); try { o.onClosed && o.onClosed(!!fromPopup, reason || (fromPopup ? 'close' : 'dock')); } catch {} }
    return { id, recv, closed, close() { closed(false); }, focus() { try { toBridge({ op: 'focus', id }); } catch {} }, status(s) { post({ t: 'status', s }); }, title(t) { post({ t: 'title', v: t }); }, get dead() { return dead; } };
  }

  globalThis.__habboPopMirror = Object.freeze({ available, open });
})();
