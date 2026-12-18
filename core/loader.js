(() => {
  if (!location.pathname.startsWith('/client/')) return;
  if (/conversion-tracking/i.test(location.pathname)) return;
  if (globalThis.__habboHookLoader) return;
  globalThis.__habboHookLoader = true;

  const LAUNCHER = 'script[type="module"][src*="/HabboAirLauncher.browser.js"]';
  const WAIT_MS = globalThis.__habboHookLoaderWaitMs || 5000;
  const BYPASS = 'habboHook=off';
  const H = () => globalThis.__habboHook;

  const isClassicClient = () => !!document.querySelector('meta#classic-websocket') || !!globalThis.__HABBO_CLASSIC_SESSION__;
  const findTag = () => document.querySelector(LAUNCHER);

  const waitFor = (pred, ms) => new Promise(resolve => {
    if (pred()) return resolve(true);
    let done = false;
    const finish = ok => { if (done) return; done = true; clearTimeout(t); clearInterval(iv); try { obs.disconnect(); } catch {} resolve(ok); };
    const obs = new MutationObserver(() => { if (pred()) finish(true); });
    const t = setTimeout(() => finish(false), ms);
    const iv = setInterval(() => { if (pred()) finish(true); }, 50);
    obs.observe(document.documentElement || document, { childList: true, subtree: true });
  });

  const setLaunch = m => { const h = H(); if (h && typeof h.setLaunch === 'function') h.setLaunch(m); else if (h) h.launch = m; };

  const setHookMeta = url => {
    const clean = String(url).replace(/[?#].*$/, '');
    const P = globalThis.__habboPatcher, info = P ? P.launcherInfo(clean) : { build: null };
    const h = H(); if (h) { h.build = info.build || null; h.buildNum = info.num || null; h.launcherUrl = clean; h.hotel = P ? P.hotelOf(location.hostname) : null; }
  };

  const bypassUrl = url => {
    const u = new URL(url, location.href);
    u.searchParams.set('habboHook', 'off');
    return u.toString();
  };

  function showPatchError(msg) {
    const h = H(); if (h) h.patchError = msg;
    const tryUi = () => {
      const ui = globalThis.__habboHookUI;
      if (!ui || !ui.root) return false;
      const w = ui.root.getElementById('warn');
      if (!w) return false;
      w.className = 'warn show err';
      w.textContent = msg;
      return true;
    };
    if (tryUi()) return;
    let n = 0;
    const iv = setInterval(() => { if (tryUi() || ++n > 40) clearInterval(iv); }, 250);
  }

  // small self-closing notice (bottom-left, does not block the game)
  function notice(text) {
    try {
      const host = document.createElement('div');
      host.id = 'habbo-hook-notice';
      host.style.cssText = 'all:initial;position:fixed;left:12px;bottom:12px;z-index:2147483645;pointer-events:none;';
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>.n{font:11px/1.4 Verdana,Ubuntu,Arial,sans-serif;color:#fff;background:rgba(20,40,55,.92);border:1px solid #000;padding:6px 10px;max-width:min(420px,80vw);overflow-wrap:anywhere;box-shadow:2px 2px 0 rgba(0,0,0,.3)}</style><div class="n" role="status"></div>`;
      root.querySelector('.n').textContent = text;
      (document.documentElement || document.body).appendChild(host);
      setTimeout(() => { try { host.remove(); } catch {} }, 9000);
    } catch {}
  }

  function featureCounts(anchors) {
    const opt = anchors.filter(a => !a.required), req = anchors.filter(a => a.required);
    return { ok: anchors.filter(a => a.ok).length, total: anchors.length, reqOk: req.filter(a => a.ok).length, req: req.length, optOk: opt.filter(a => a.ok).length, opt: opt.length };
  }

  function setStatus(st) {
    const h = H(); if (!h) return;
    h.mode = st.mode; h.status = st;
    if (st.namesTable) h.names = st.namesTable;
    else { const b = globalThis.__habboAdapt && globalThis.__habboAdapt.bundledNames(h.build); if (b) h.names = b; }
    try { (h._statusSubs || []).forEach(f => { try { f(st); } catch {} }); } catch {}
  }
  function bootSummary(st) {
    const h = H() || {};
    const fc = st.anchors ? featureCounts(st.anchors) : null;
    const modeTxt = st.mode === 'patched' ? 'Patched' : st.mode === 'fallback' ? 'Fallback (runtime hook)' : 'Original';
    const nm = st.namesInfo ? (st.namesInfo.source === 'built-in' ? 'built-in names' : st.namesInfo.source === 'auto' ? `names auto-mapped ${st.namesInfo.mapped}/${st.namesInfo.total}` : 'numeric headers (unknown build)') : '';
    console.info(`[habbo-hook] v${h.extVersion || '?'} | build ${h.build || '?'} | ${h.hotel || location.hostname} | ${modeTxt}${st.fromCache ? ' (cached adaptation)' : st.mode === 'original' ? '' : ' (discovered ' + (st.ms || 0) + ' ms)'}` +
      (fc ? ` | features ${fc.ok}/${fc.total}` : '') + (nm ? ' | ' + nm : '') + (st.mode === 'fallback' ? ' | ' + (st.reason || '') : ''));
  }

  function injectModule(code, url, onSyntaxError) {
    let fired = false;
    const onErr = ev => {
      if (fired) return;
      const e = ev && ev.error;
      const sameDoc = !ev.filename || ev.filename.replace(/#.*$/, '') === location.href.replace(/#.*$/, '');
      if (sameDoc && ((e && e.name === 'SyntaxError') || /SyntaxError/.test(String(ev && ev.message)))) {
        if (globalThis.__habboHookModuleStarted) return;
        fired = true; removeEventListener('error', onErr, true);
        try { ev.preventDefault(); } catch {}
        onSyntaxError(e || ev.message);
      }
    };
    addEventListener('error', onErr, true);
    setTimeout(() => removeEventListener('error', onErr, true), 15000);
    const s = document.createElement('script');
    s.type = 'module';
    s.textContent = 'globalThis.__habboHookModuleStarted=1;' + globalThis.__habboPatcher.finalizeSource(code, url);
    document.head.appendChild(s);
    return s;
  }

  async function launchScripter(tag) {
    const url = tag.src;
    setHookMeta(url);
    let src;
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      src = await r.text();
    } catch (e) {
      console.info('[habbo-hook] launcher fetch failed, starting the normal client:', e && e.message || e);
      await launchNormal(tag, 'launcher fetch failed');
      return;
    }
    const A = globalThis.__habboAdapt, FB = globalThis.__habboHookFallback;
    let res;
    try { res = await A.prepare(src, url, { force: !!(H() && H()._forceReadapt) }); }
    catch (e) { res = { src, mode: 'fallback', anchors: [], fromCache: false, reason: 'adaptation failed: ' + (e && e.message || e) }; }
    if (H() && !H().build && res.build) H().build = res.build;
    const st = { build: (H() && H().build) || res.build, hotel: H() && H().hotel, mode: res.mode, fromCache: !!res.fromCache, ms: res.ms, anchors: res.anchors || [],
      namesInfo: res.namesInfo || null, namesTable: res.names || null, validated: res.validated || null, adaptedAt: res.record && res.record.at || null,
      reason: res.mode === 'fallback' ? (res.reason || 'required anchors missing') : null };
    if (res.mode === 'fallback' && FB) FB.arm(st.reason);
    st.fallback = () => FB && FB.status();
    try { const h = H(); if (h) { h.patchReport = (st.anchors || []).map(a => (a.ok ? a.name : '(missing) ' + a.name)); if (st.anchors.some(a => a.name === 'theme-layout-xml' && a.ok)) h.layoutXmlReady = true; } } catch {}
    setStatus(st);
    injectModule(res.src, url, err => {
      st.mode = 'fallback'; st.reason = 'patched client did not parse (' + (err && err.message || err) + ')';
      st.anchors = st.anchors.map(a => ({ ...a, ok: false, viaFallback: globalThis.__habboPatcher.PACKET_ANCHORS.includes(a.name) }));
      if (FB) FB.arm(st.reason);
      setStatus(st);
      try { A.del(st.build); } catch {}
      injectModule(src, url, () => {});
      bootSummary(st);
    });
    setLaunch('scripter');
    bootSummary(st);
    if (!res.fromCache) {
      const msg = res.mode === 'patched'
        ? `Habbo client version ${st.build} detected. Some packet names may be approximate; verify unfamiliar names.`
        : `Habbo client version ${st.build} detected. Some tools may be unavailable. Check Mod Tools > Settings > Hook status.`;
      const hk = H();
      const viaHabbo = res.mode === 'patched' && hk && typeof hk.notify === 'function' && st.anchors.some(a => a.name === 'notifier' && a.ok) &&
        hk.notify('New client version', 'Some packet names may be approximate; verify unfamiliar names.', null, { kind: 'info', key: 'adapt:' + st.build, expect: true, fallback: () => notice(msg) });
      if (!viaHabbo) notice(msg);
    }
    if (res.mode === 'fallback') showPatchError('Some tools are unavailable for this client version. Check Mod Tools > Settings > Hook status.');
  }

  async function launchNormal(tag, why) {
    const url = tag.src;
    setHookMeta(url);
    setStatus({ build: H() && H().build, hotel: H() && H().hotel, mode: 'original', anchors: [], reason: why || 'Launch Normal chosen' });
    bootSummary(H().status);
    const s = document.createElement('script');
    s.type = 'module';
    s.src = bypassUrl(url);
    s.setAttribute('data-habbo-hook', 'original');
    document.head.appendChild(s);
    console.debug('[habbo-hook] launched the original unpatched launcher');
    setLaunch('normal');
  }

  function promptChoice() {
    return new Promise(resolve => {
      const host = document.createElement('div');
      host.id = 'habbo-hook-launch';
      host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:auto;';
      const root = host.attachShadow({ mode: 'open' });
      const ico = (d, extra) => '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + (extra || '') + '</svg>';
      root.innerHTML = `<style>
        :host{all:initial}
        *{box-sizing:border-box}
        .mask{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;background:radial-gradient(ellipse at center,rgba(0,0,0,.5) 0%,rgba(0,0,0,.75) 100%);font-family:Verdana,Ubuntu,Arial,sans-serif;animation:hhFade .16s ease-out}
        .card{width:min(380px,100%);display:flex;flex-direction:column;min-width:0;color:#1b1d1f;background:#e9e9e1;border:1px solid #000;border-radius:6px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.75),0 6px 18px rgba(0,0,0,.45),0 2px 4px rgba(0,0,0,.35);overflow:hidden;outline:none;animation:hhPop .18s cubic-bezier(.2,.8,.3,1)}
        .hd{display:flex;align-items:center;gap:7px;height:27px;padding:0 9px;background:#418db0;box-shadow:inset 0 2px 0 rgba(255,255,255,.2);border-bottom:1px solid #000;border-radius:5px 5px 0 0;flex:none}
        .logo{display:flex;align-items:center;justify-content:center;color:#fff;flex:none}
        .logo svg{width:14px;height:14px}
        .brand{font-size:12px;font-weight:bold;letter-spacing:.1px;color:#fff;text-shadow:0 1px 0 rgba(0,0,0,.35)}
        .bd{padding:13px 14px 12px;min-width:0;background:#e9e9e1;border-radius:0 0 5px 5px}
        .q{margin:0 0 10px;font-size:12px;font-weight:bold;line-height:1.35;color:#1b1d1f}
        .opts{display:flex;flex-direction:column;gap:7px}
        button.opt{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border-radius:4px;background:linear-gradient(#fff 0 50%,#ececea 50%);border:1px solid #000;box-shadow:inset 0 0 0 1px rgba(255,255,255,.7),0 1px 2px rgba(0,0,0,.12);cursor:pointer;transition:filter .1s ease,box-shadow .1s ease}
        button.opt:hover{filter:brightness(1.04);background:linear-gradient(#fff 0 50%,#f3f3f1 50%)}
        button.opt:active{filter:brightness(.9);box-shadow:inset 0 1px 2px rgba(0,0,0,.18)}
        button.opt:focus-visible{outline:2px solid #1f5f7d;outline-offset:2px}
        button.opt.go{background:linear-gradient(#4c93b5 0 50%,#3a7f9f 50%);border-color:#000;box-shadow:inset 0 0 0 1px rgba(255,255,255,.28),0 1px 2px rgba(0,0,0,.18)}
        button.opt.go:hover{filter:none;background:linear-gradient(#5aa0c1 0 50%,#4489a9 50%)}
        button.opt.go:active{filter:brightness(.9);background:linear-gradient(#3a7f9f 0 50%,#356f8b 50%)}
        button.opt.go:focus-visible{outline:2px solid #1f5f7d;outline-offset:2px}
        .oi{display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:4px;flex:none;color:#3f4a50;background:#e3e3dc;border:1px solid #9a9a92;box-shadow:inset 0 0 0 1px rgba(255,255,255,.7)}
        .oi svg{width:18px;height:18px}
        .go .oi{color:#fff;background:rgba(0,0,0,.14);border-color:rgba(0,0,0,.35);box-shadow:inset 0 0 0 1px rgba(255,255,255,.18)}
        .tx{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
        .tx b{font-size:12px;font-weight:bold;line-height:1.25;color:#1b1d1f}
        .tx small{font-size:11px;line-height:1.3;color:#4d4d48}
        .go .tx b{color:#fff;text-shadow:0 1px 0 rgba(0,0,0,.3)}
        .go .tx small{color:#eef6fa}
        .ar{display:flex;color:#5d5d58;flex:none;transition:transform .12s ease,color .12s ease}
        .ar svg{width:16px;height:16px}
        .go .ar{color:#eaf4f9}
        button.opt:hover .ar,button.opt:focus-visible .ar{color:#1b1d1f;transform:translateX(2px)}
        button.opt.go:hover .ar,button.opt.go:focus-visible .ar{color:#fff}
        .note{margin:10px 0 0;text-align:center;font-size:10.5px;line-height:1.3;color:#4f4f4a}
        @keyframes hhFade{from{opacity:0}to{opacity:1}}
        @keyframes hhPop{from{opacity:0;transform:translateY(6px) scale(.98)}to{opacity:1;transform:none}}
        @media (prefers-reduced-motion:reduce){.mask,.card{animation:none}button.opt,.ar{transition:none}}
      </style>
      <div class="mask"><div class="card" role="dialog" aria-modal="true" aria-labelledby="lh" aria-describedby="lq" tabindex="-1">
        <div class="hd">
          <span class="logo">${ico('<path d="M9 4v5M15 4v5M7 9h10v3a5 5 0 0 1-10 0zM12 17v4"/>')}</span>
          <span class="brand" id="lh">Habbo Hook</span>
        </div>
        <div class="bd">
          <p class="q" id="lq">How should this page start?</p>
          <div class="opts">
            <button type="button" class="opt go" data-id="scripter">
              <span class="oi">${ico('<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>')}</span>
              <span class="tx"><b>Launch Scripter</b><small>Patched client &amp; tools</small></span>
              <span class="ar">${ico('<path d="M9 6l6 6-6 6"/>')}</span>
            </button>
            <button type="button" class="opt" data-id="normal">
              <span class="oi">${ico('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M10 9.5v5l4-2.5z" fill="currentColor" stroke="none"/>')}</span>
              <span class="tx"><b>Launch Normal</b><small>Original unpatched client</small></span>
              <span class="ar">${ico('<path d="M9 6l6 6-6 6"/>')}</span>
            </button>
          </div>
          <p class="note">Change default in Settings &rarr; General</p>
        </div>
      </div></div>`;
      let done = false;
      const finish = id => { if (done) return; done = true; try { host.remove(); } catch {} removeEventListener('keydown', onKey, true); removeEventListener('keyup', onKeyUp, true); removeEventListener('keypress', onKeyUp, true); resolve(id); };
      const opts = () => [...root.querySelectorAll('button.opt')];
      const onKey = e => {
        e.stopPropagation(); e.stopImmediatePropagation();
        const k = e.key, list = opts(), cur = list.indexOf(root.activeElement);
        if (k === 'Tab' || k === 'ArrowDown' || k === 'ArrowUp' || k === 'ArrowLeft' || k === 'ArrowRight') {
          e.preventDefault();
          const back = k === 'ArrowUp' || k === 'ArrowLeft' || (k === 'Tab' && e.shiftKey);
          const next = cur < 0 ? (back ? list.length - 1 : 0) : (cur + (back ? -1 : 1) + list.length) % list.length;
          try { list[next].focus(); } catch {}
          return;
        }
        if (k === ' ' || k === 'Spacebar') {
          // activate the focused option on key-up, like a native button
          e.preventDefault();
          return;
        }
        e.preventDefault();
        if (k === 'Enter') {
          if (e.repeat) return;
          finish(cur >= 0 ? list[cur].dataset.id : 'scripter');
        }
        // Escape does not pick a side - the client must not start by accident
      };
      const onKeyUp = e => {
        e.stopPropagation(); e.stopImmediatePropagation();
        if (e.type === 'keyup' && (e.key === ' ' || e.key === 'Spacebar')) {
          e.preventDefault();
          const b = root.activeElement; if (b && b.dataset && b.dataset.id) finish(b.dataset.id);
        }
      };
      root.querySelector('.opts').addEventListener('click', e => {
        const b = e.target.closest('[data-id]'); if (b) { e.preventDefault(); e.stopPropagation(); finish(b.dataset.id); }
      });
      addEventListener('keydown', onKey, true);
      addEventListener('keyup', onKeyUp, true);
      addEventListener('keypress', onKeyUp, true);
      (document.documentElement || document.body).appendChild(host);
      const go = root.querySelector('[data-id=scripter]'); if (go) go.focus();
    });
  }
  async function run() {
    const h = H();
    if (h && h.launcherUrl) {
      console.debug('[habbo-hook] launcher already applied, skipping');
      if (h.launch === 'pending' || !h.launch) setLaunch('scripter');
      return;
    }
    if (!isClassicClient()) {
      console.debug('[habbo-hook] not the classic client frame, skipping launcher patch');
      setLaunch('skip');
      return;
    }
    let tag = findTag();
    if (!tag) {
      const ok = await waitFor(findTag, WAIT_MS);
      tag = findTag();
      if (!tag) {
        console.debug('[habbo-hook] launcher <script> not found');
        setLaunch(h && (h.launch === 'normal' || h.launch === 'scripter') ? h.launch : 'skip');
        return;
      }
    }
    let mode = h && h.launch;
    if (mode === 'pending' || (!mode && h && h.launchPref === 'ask')) mode = await promptChoice();
    if (mode === 'normal') await launchNormal(tag);
    else await launchScripter(tag);
  }

  async function runSafe() {
    try { await run(); }
    catch (e) {
      console.debug('[habbo-hook] loader:', e);
      try { setLaunch('skip'); } catch {}
    }
  }

  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', runSafe, { once: true }) : runSafe();
})();
