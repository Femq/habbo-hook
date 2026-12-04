(() => {
  if (globalThis.__habboBridge) return; globalThis.__habboBridge = true;
  const rt = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) ? chrome.runtime : null;
  if (!rt) return;
  const OPS = new Set(['open', 'send', 'close', 'focus']);
  const toPage = m => { try { window.postMessage(Object.assign({ __hkpop: 1, to: 'page' }, m), window.location.origin); } catch {} };
  window.addEventListener('message', e => {
    const m = e.data;
    if (e.source !== window || !m || m.__hkpop !== 1 || m.to !== 'bridge') return;
    if (m.op === 'ping') { toPage({ op: 'bridge' }); return; }
    if (m.op === 'fetch') {
      if (typeof m.rid !== 'string' || typeof m.url !== 'string' || m.url.length > 2000) return;
      const done = r => toPage({ op: 'fetched', rid: m.rid, ok: !!(r && r.ok), status: r && r.status || 0, data: r && r.data, type: r && r.type, error: r ? r.error : 'no reply' });
      try { rt.sendMessage({ hk: 'store', url: m.url, as: m.as === 'dataurl' ? 'dataurl' : 'bytes' }, r => { void rt.lastError; done(r); }); } catch (e) { done({ ok: false, error: String(e && e.message || e) }); }
      return;
    }
    if (!OPS.has(m.op) || typeof m.id !== 'string' || m.id.length > 200) return;
    try {
      rt.sendMessage({ hk: 'pop', op: m.op, id: m.id, w: m.w, h: m.h, x: m.x, y: m.y, m: m.m }, r => {
        void rt.lastError;
        if (m.op === 'open') toPage({ op: 'opened', id: m.id, ok: !!(r && r.ok) });
      });
    } catch { if (m.op === 'open') toPage({ op: 'opened', id: m.id, ok: false }); }
  });
  rt.onMessage.addListener(m => { if (m && m.hk === 'pop-to-page') toPage({ op: m.op, id: m.id, m: m.m }); });
  toPage({ op: 'bridge' });
})();
