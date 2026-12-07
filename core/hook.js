(() => {
  if (globalThis.__habboHook) return;
  const CAP = 5000;
  const subs = new Set();
  let seq = 0;
  const load = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const hex = (u8, max = 64) => Array.from(u8.subarray(0, max), b => b.toString(16).padStart(2, '0')).join(' ') + (u8.length > max ? ' …' : '');

  function fieldSig(fields, W) {
    if (!Array.isArray(fields)) return null;
    if (!W) {                                            // runtime fallback: wrapper classes unknown, only plain values
      let s = '';
      for (const v of fields) { if (typeof v === 'string') s += 's'; else if (typeof v === 'number' && Number.isInteger(v)) s += 'i'; else if (typeof v === 'boolean') s += 'B'; else return null; }
      return s;
    }
    let sig = '';
    for (const v of fields) {
      if (typeof v === 'string') sig += 's';
      else if (typeof v === 'number' && Number.isInteger(v)) sig += 'i';
      else if (typeof v === 'boolean') sig += 'B';
      else if (v instanceof W[0]) sig += 'u';
      else if (v instanceof W[1]) sig += 'b';
      else if (v instanceof W[2]) sig += 'l';
      else if (v instanceof W[3]) sig += 'X';
      // anything else is skipped by the client's encoder too
    }
    return sig;
  }

  // ---- private: connections and the manual send/inject capability ----
  const conns = [];
  let claimed = false, last = 0;
  const NO_SEND = 'not available here: use Explorer > Composer, or a plugin with send permission';
  function liveConn() { for (let i = conns.length - 1; i >= 0; i--) { const c = conns[i]; try { if (c && !c.disposed && typeof c.__hkSendRaw === 'function' && c.connected) return c; } catch {} } return null; }
  function guard() { const now = Date.now(); if (now - last < 250) throw new Error('too fast: one manual send per click'); last = now; }
  function rawSend(h, u8, sig, by) {
    const c = liveConn(); if (!c) throw new Error('no live connection (not connected yet, or handshake not finished)');
    if (!(Number.isInteger(h) && h >= 0 && h <= 32767)) throw new Error('header must be 0..32767');
    let ok; H._quiet = true; try { ok = c.__hkSendRaw(h, u8); } finally { H._quiet = false; }
    if (!ok) throw new Error('client refused to send (socket closed or cipher not ready)');
    H._rec('out', h, u8.slice(), sig == null ? null : sig, by);
    return true;
  }
  function rawInject(h, u8, by) {
    const c = conns.slice().reverse().find(x => x && typeof x.__hkInjectIn === 'function');
    if (!c) throw new Error(H.mode === 'fallback' ? 'inject to client is not available in fallback mode (this build could not be patched)' : 'no connection to inject into');
    const r = c.__hkInjectIn(h, u8);
    if (r === 0) throw new Error('client has no handler for incoming header ' + h);
    if (!r) throw new Error('connection disposed');
    H._rec('in', h, u8.slice(), null, by);
    return true;
  }
  function send(h, u8, sig) { if (!liveConn()) throw new Error('no live connection (not connected yet, or handshake not finished)'); guard(); return rawSend(h, u8, sig, 'you'); }
  function inject(h, u8) { guard(); return rawInject(h, u8, 'you (injected)'); }
  let pluginsClaimed = false, vetoFn = null, inVetoFn = null;

  const H = globalThis.__habboHook = {
    version: 4,
    extVersion: '1.0.4',
    hotel: null,                                          // set by loader.js (habbo.com, habbo.fi, ...)
    mode: null,                                           // 'patched' | 'fallback' | 'original' (set by loader.js)
    status: null,                                         // per-feature hook status (loader.js / adapt.js / fallback.js)
    launcherUrl: null,                                    // set by loader.js
    log: [],
    enabled: true,
    consoleLog: !!load('habboHook.consoleLog', false),   // optional; toggled from the UI panel
    build: null,                                          // set by loader.js from the launcher URL
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    in(h, p) { H._rec('in', h, p.slice(), null); },
    out(h, p, composer, fields, W) { let sig = null; try { sig = fieldSig(fields, W); } catch {} H._rec('out', h, p.slice(), sig); },
    conn(c) { if (!c || conns.includes(c)) return; conns.push(c); if (conns.length > 20) conns.splice(0, conns.length - 20); if (H.consoleLog) console.info('[habbo-hook] connection created'); },
    get connectionCount() { return conns.length; },
    inEnvelopes(list) {
      if (!Array.isArray(list)) return;
      for (const m of list) {
        const x = /^id=(-?\d+), pos=\d+, data=([0-9A-Fa-f]*)$/.exec(String(m)); if (!x) continue;
        const hx = x[2], u8 = new Uint8Array(hx.length >> 1);
        for (let i = 0; i < u8.length; i++) u8[i] = parseInt(hx.substr(i * 2, 2), 16);
        H.in(+x[1], u8.subarray(2));
      }
    },
    _rec(dir, h, data, sig, by) {
      if (!H.enabled && !by) return;
      const e = { seq: ++seq, t: Date.now(), dir, h, data };
      if (by) e.by = by;
      if (sig != null) e.sig = sig;
      const log = H.log; log.push(e);
      if (log.length > CAP + 250) log.splice(0, log.length - CAP);
      if (H.consoleLog) console.debug(`[habbo-hook] ${dir === 'in' ? '<-' : '->'} ${h} (${data.length}) ${hex(data)}`);
      for (const f of subs) { try { f(e); } catch (err) { console.debug('[habbo-hook] subscriber error', err); } }
    },
    clear() { H.log.length = 0; },
    // ---- manual sending (composer only; see claimManual) ----
    liveConn() { return !!liveConn(); },
    send() { throw new Error(NO_SEND); },
    inject() { throw new Error(NO_SEND); },
    get manualClaimed() { return claimed; },
    claimManual() {
      if (claimed) throw new Error('manual send capability already claimed');
      claimed = true;
      return Object.freeze({ send, inject, live: () => !!liveConn() });
    },
    get pluginsClaimed() { return pluginsClaimed; },
    claimPlugins() {                 // called once by plugins/runtime.js
      if (pluginsClaimed) throw new Error('plugin send capability already claimed');
      pluginsClaimed = true;
      return Object.freeze({
        send: (h, u8, sig, by) => rawSend(h, u8, sig, by),
        inject: (h, u8, by) => rawInject(h, u8, by),
        live: () => !!liveConn(),
        setVeto(fn) { vetoFn = typeof fn === 'function' ? fn : null; },
        setInVeto(fn) { inVetoFn = typeof fn === 'function' ? fn : null; },
      });
    },
    veto(h, fields) { if (!vetoFn) return false; try { return !!vetoFn(h, fields); } catch (e) { console.debug('[habbo-hook] veto error', e); return false; } },
    inVeto(h, p) { if (!inVetoFn) return false; try { const v = inVetoFn(h, p); return v instanceof Uint8Array ? v : !!v; } catch (e) { console.debug('[habbo-hook] inVeto error', e); return false; } },
    export() { return JSON.stringify(H.log.map(e => ({ seq: e.seq, t: e.t, dir: e.dir, h: e.h, len: e.data.length, hex: hex(e.data, 1e9) }))); },
  };
  for (const k of ['conn', 'in', 'out', 'inEnvelopes', '_rec', 'send', 'inject', 'claimManual', 'claimPlugins', 'veto', 'inVeto', 'liveConn', 'subscribe'])
    Object.defineProperty(H, k, { value: H[k], writable: false, configurable: false, enumerable: true });
})();
