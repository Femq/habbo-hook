(() => {
  if (globalThis.__habboHookFallback) return;
  const ODP = Object.defineProperty, GOPD = Object.getOwnPropertyDescriptor, GOPN = Object.getOwnPropertyNames;
  const fnSrc = f => { try { return Function.prototype.toString.call(f); } catch { return ''; } };
  const H = () => globalThis.__habboHook;
  const DUMMY = Symbol('habboHookManual');
  const F = globalThis.__habboHookFallback = {
    armed: false, codec: false, decoder: null, connection: false, classesSeen: 0, sockets: [], pending: null,
    protos: [], lastProto: new WeakMap(), errors: [],
    arm, status,
  };

  function own(p, k) { return Object.prototype.hasOwnProperty.call(p, k); }
  function setMethod(p, k, fn) { const d = GOPD(p, k) || {}; ODP(p, k, { value: fn, writable: true, configurable: true, enumerable: !!d.enumerable }); }

  function findDecoder(p) {
    for (const k of GOPN(p)) {
      if (k === 'encode' || k === 'constructor' || k === 'dispose') continue;
      const d = GOPD(p, k); if (!d || typeof d.value !== 'function' || d.value.length !== 2) continue;
      const s = fnSrc(d.value);
      if (/Invalid message length/.test(s) || (/bytesAvailable/.test(s) && /readShort\(\)/.test(s) && /\.push\(/.test(s))) return k;
    }
    return null;
  }

  function wrapCodec(p, dk) {
    const enc0 = p.encode, dec0 = p[dk];
    setMethod(p, 'encode', function (h, arr) {
      const P = F.pending;
      if (P && !P.used) {                         // manual send in flight: frame OUR header + bytes instead
        P.used = true;
        const t = enc0.call(this, P.h, []);
        if (P.u8) for (let i = 0; i < P.u8.length; i++) t.writeByte(P.u8[i]);
        t.position = 0; t.writeInt(t.length - 4); t.position = t.length;
        return t;
      }
      const t = enc0.call(this, h, arr);
      try { const hk = H(); if (hk && hk.out && !hk._quiet) hk.out(h, t.toUint8Array().subarray(6), null, Array.isArray(arr) ? arr : null, null); } catch (e) { note(e); }
      return t;
    });
    setMethod(p, dk, function (a, b) {
      const l = dec0.call(this, a, b);
      try { const hk = H(); if (hk && hk.inEnvelopes) hk.inEnvelopes(l); } catch (e) { note(e); }
      return l;
    });
    F.codec = true; F.decoder = dk;
  }

  function seen(c) { try { const hk = H(); if (hk && hk.conn) hk.conn(c); F.connection = true; } catch (e) { note(e); } }

  function wrapConnection(p) {
    const send0 = p.send, cs0 = typeof p.createSocket === 'function' ? p.createSocket : null;
    if (cs0) setMethod(p, 'createSocket', function () { seen(this); return cs0.apply(this, arguments); });
    setMethod(p, 'send', function (c) {
      seen(this);
      if (c && c[DUMMY]) { if (!F.pending || F.pending.used) return false; }        // never let a queued manual stand-in go out later
      else if (c && typeof c === 'object') {
        const pr = Object.getPrototypeOf(c);
        if (pr && pr !== Object.prototype) { F.lastProto.set(this, pr); if (!F.protos.includes(pr)) { F.protos.push(pr); if (F.protos.length > 24) F.protos.shift(); } }
      }
      return send0.call(this, c);
    });
    setMethod(p, '__hkSendRaw', function (h, u8) {
      if (!F.codec) return false;
      const tryProtos = [F.lastProto.get(this), ...F.protos.slice().reverse()].filter(Boolean);
      for (const pr of [...new Set(tryProtos)]) {
        const dummy = Object.create(pr); dummy[DUMMY] = true;
        F.pending = { h, u8, used: false };
        let ok = false;
        try { ok = this.send(dummy) === true; } catch (e) { ok = false; }
        const used = F.pending && F.pending.used; F.pending = null;
        if (used) return ok;
      }
      return false;
    });
    F.connection = F.connection || false; F.connProto = true;
  }

  function inspect(cls) {
    F.classesSeen++;
    const p = cls.prototype; if (!p || typeof p !== 'object') return;
    try {
      if (!F.codec && own(p, 'encode') && typeof p.encode === 'function' && p.encode.length === 2) {
        const dk = findDecoder(p); if (dk) wrapCodec(p, dk);
      }
      if (!F.connProto && own(p, 'send') && own(p, 'createSocket')) {
        const d = GOPD(p, 'connected'); if (d && typeof d.get === 'function') wrapConnection(p);
      }
    } catch (e) { note(e); }
  }

  function note(e) { if (F.errors.length < 10) F.errors.push(String(e && e.message || e)); }

  function gameSocketHost() {
    try { const m = document.querySelector('meta#classic-websocket'); return m ? new URL(m.content).host : null; } catch { return null; }
  }
  function wrapWebSocket() {
    const WS0 = globalThis.WebSocket; if (!WS0 || WS0.__habboHookWrapped) return;
    const want = gameSocketHost();
    class HabboHookWebSocket extends WS0 {
      constructor(url, protocols) {
        super(url, protocols);
        let host = ''; try { host = new URL(String(url), location.href).host; } catch {}
        const game = want ? host === want : /^wss?:/.test(String(url));
        if (!game) return;
        const rec = { url: String(url).replace(/[?#].*$/, ''), framesIn: 0, framesOut: 0, bytesIn: 0, bytesOut: 0, opened: Date.now() };
        F.sockets.push(rec); if (F.sockets.length > 8) F.sockets.shift();
        this.addEventListener('message', ev => { rec.framesIn++; const d = ev.data; rec.bytesIn += d && (d.byteLength || d.size || d.length) || 0; });
        ODP(this, '__habboHookRec', { value: rec });
      }
      send(d) { const r = this.__habboHookRec; if (r) { r.framesOut++; r.bytesOut += d && (d.byteLength || d.size || d.length) || 0; } return super.send(d); }
    }
    ODP(HabboHookWebSocket, '__habboHookWrapped', { value: true });
    ODP(HabboHookWebSocket, 'name', { value: 'WebSocket' });
    globalThis.WebSocket = HabboHookWebSocket;
  }

  function arm(reason) {
    if (F.armed) return F;
    F.armed = true; F.reason = reason || 'required patch anchors missing';
    try { wrapWebSocket(); } catch (e) { note(e); }
    const tap = function defineProperty(o, k, d) {
      const r = ODP(o, k, d);
      if (k === 'name' && typeof o === 'function' && o.prototype && (!F.codec || !F.connProto)) inspect(o);
      return r;
    };
    try { ODP(tap, 'toString', { value: () => 'function defineProperty() { [native code] }' }); } catch {}
    Object.defineProperty = tap;
    return F;
  }

  function status() {
    const s = F.sockets[F.sockets.length - 1] || null;
    let summary;
    if (!F.armed) summary = 'not armed';
    else if (F.codec && F.connProto) summary = 'plaintext packets via the client codec; manual send via the client connection';
    else if (F.codec) summary = 'plaintext packets via the client codec; connection not found, so manual send is off';
    else summary = s ? `only encrypted WebSocket frames are visible (${s.framesIn} in / ${s.framesOut} out); the packet log and Composer need the client codec, which was not found on this build`
                     : 'waiting for the client (codec not found yet)';
    return { armed: F.armed, reason: F.reason || null, codec: F.codec, decoder: F.decoder, connection: !!F.connection, sendReady: !!(F.codec && F.connProto), classesSeen: F.classesSeen, socket: s, summary, errors: F.errors.slice() };
  }
})();
