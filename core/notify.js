(() => {
  const G = globalThis;
  const QUEUE_MS = 90000, MAX_LEN = 150;
  const STYLE = 'info';
  const ICONS = { info: null, ok: null, warn: 'icon_wired_warning_png', error: 'icon_wired_error_png' };
  const sent = new Set(), pending = [];
  let timer = 0;

  const anchor = () => G.__hkNotifyAnchor || null;
  const notifier = () => G.__hkNotifier || null;
  const clip = s => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > MAX_LEN ? s.slice(0, MAX_LEN - 1) + '\u2026' : s; };

  function iconFor(n, name) {
    if (!name) return null;
    const libs = [];
    try { for (const k of Object.keys(n)) { const v = n[k]; if (v && typeof v.getAssetByName === 'function') libs.push(v); else if (v && v.assets && typeof v.assets.getAssetByName === 'function') libs.push(v.assets); else if (v && v.windowManager && v.windowManager.assets) libs.push(v.windowManager.assets); } } catch {}
    try { const wm = G.__habboHook && G.__habboHook.wm; if (wm && wm.assets) libs.push(wm.assets); } catch {}
    for (const lib of libs) {
      try { const a = lib.getAssetByName(name); const c = a && a.content; if (c && typeof c.clone === 'function') return c.clone(); } catch {}
    }
    return null;
  }

  function deliver(it) {
    const n = notifier(), m = anchor();
    if (!n || !m || typeof n[m] !== 'function') return false;
    try {
      const icon = iconFor(n, it.icon || ICONS[it.kind] || null);
      const r = n[m](it.text, STYLE, icon, null, null, null, null);
      return !!r;
    } catch (e) { try { console.debug('[habbo-hook] notify', e); } catch {} return false; }
  }

  function pump() {
    timer = 0;
    const now = Date.now();
    for (let i = 0; i < pending.length; i++) {
      const it = pending[i];
      if (deliver(it)) { pending.splice(i--, 1); continue; }
      if (now - it.t > QUEUE_MS) { pending.splice(i--, 1); try { it.fallback && it.fallback(); } catch {} }
    }
    if (pending.length) timer = setTimeout(pump, 700);
  }

  function notify(title, text, iconAssetName, opts) {
    opts = opts || {};
    if (!anchor() && !opts.expect) return false;
    if (opts.key) { if (sent.has(opts.key)) return true; sent.add(opts.key); }
    const body = clip(text), head = clip(title);
    const it = { text: head && body ? head + ': ' + body : head || body, icon: iconAssetName || null, kind: opts.kind || 'info', fallback: opts.fallback || null, t: Date.now() };
    if (!it.text) return true;
    if (!deliver(it)) { pending.push(it); if (!timer) timer = setTimeout(pump, 700); }
    return true;
  }

  const api = { notify, pump, clip, pending, ICONS, STYLE, available: () => !!anchor(), ready: () => !!(anchor() && notifier()) };
  G.__hkNotify = (title, text, iconAssetName, opts) => notify(title, text, iconAssetName, opts);
  try { if (G.__habboHook) G.__habboHook.notify = notify; } catch {}
  G.__hkNotifyApi = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
