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
      const fc = featureCounts(st.anchors);
      const msg = res.mode === 'patched'
        ? `New client build ${st.build} detected, patch adapted (${fc.ok}/${fc.total} features)` + (st.namesInfo && st.namesInfo.source === 'auto' ? `, ${st.namesInfo.mapped}/${st.namesInfo.total} packet names auto-mapped.` : '.')
        : `New client build ${st.build} detected. The packet hooks could not be patched, so the runtime fallback is used (${fc.optOk}/${fc.opt} other features patched). See Mod Tools > Settings > Hook status.`;
      const hk = H();
      const viaHabbo = res.mode === 'patched' && hk && typeof hk.notify === 'function' && st.anchors.some(a => a.name === 'notifier' && a.ok) &&
        hk.notify('New client build', `${st.build}: patch adapted (${fc.ok}/${fc.total})` + (st.namesInfo && st.namesInfo.source === 'auto' ? `, ${st.namesInfo.mapped}/${st.namesInfo.total} names auto-mapped` : ''), null, { kind: 'info', key: 'adapt:' + st.build, expect: true, fallback: () => notice(msg) });
      if (!viaHabbo) notice(msg);
    }
    if (res.mode === 'fallback') showPatchError('This client build could not be patched for packets, so the runtime fallback hook is used. Inject to client is off. Details: Mod Tools > Settings > Hook status.');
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
      const frame = '#418db0';
      root.innerHTML = `<style>
        :host{all:initial}
        .mask{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font-family:Verdana,Ubuntu,Arial,sans-serif}
        .box{width:min(420px,92vw);max-height:min(86vh,640px);display:flex;flex-direction:column;min-width:0;background:#fff;color:#000;border:1px solid #000;box-shadow:3px 3px 0 rgba(0,0,0,.3);overflow:hidden}
        .hd{background:${frame};color:#fff;font:bold 12px/22px Verdana,sans-serif;padding:0 10px;cursor:default;flex:none;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .bd{padding:12px 14px;font:12px/1.45 Verdana,sans-serif;overflow:auto;min-height:0;min-width:0;overflow-wrap:anywhere}
        .bd p{margin:0 0 8px}
        .note{color:#555;font-size:11px;overflow-wrap:anywhere}
        .btns{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px;min-width:0}
        button{font:bold 12px Verdana,sans-serif;color:#000;background:#fff;border:1px solid #000;padding:4px 12px;cursor:pointer;max-width:100%;white-space:normal}
        button:hover{background:#eee}button.go{background:#e8f3f8}
        button:focus{outline:2px solid ${frame};outline-offset:1px}
      </style>
      <div class="mask"><div class="box" role="dialog" aria-labelledby="lh" tabindex="-1">
        <div class="hd" id="lh">Habbo hook</div>
        <div class="bd">
          <p>How should this page start?</p>
          <p><b>Launch Scripter</b> patches the client so Explorer, the packet log and the .hab editor work.</p>
          <p><b>Launch Normal</b> starts the original client untouched (no patch, no tools, no edited assets).</p>
          <p class="note">This choice is for this page load. The default is in Mod Tools → Settings.</p>
          <div class="btns">
            <button type="button" data-id="normal">Launch Normal</button>
            <button type="button" class="go" data-id="scripter">Launch Scripter</button>
          </div>
        </div>
      </div></div>`;
      const finish = id => { try { host.remove(); } catch {} removeEventListener('keydown', onKey, true); resolve(id); };
      const onKey = e => {
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        if (e.key === 'Enter') finish('scripter');
        // Escape does not pick a side — the client must not start by accident
      };
      root.querySelector('.btns').addEventListener('click', e => {
        const b = e.target.closest('[data-id]'); if (b) { e.preventDefault(); e.stopPropagation(); finish(b.dataset.id); }
      });
      addEventListener('keydown', onKey, true);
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
