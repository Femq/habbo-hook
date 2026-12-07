(() => {
  const H = globalThis.__habboHook;
  if (!H || H.whenLaunch) return;
  if (!location.pathname.startsWith('/client/')) return;
  if (/conversion-tracking/i.test(location.pathname)) return;

  const writePref = v => {
    let s = {};
    try { s = JSON.parse(localStorage.getItem('habboHook.settings') || '{}') || {}; } catch {}
    s.launch = v;
    try { localStorage.setItem('habboHook.settings', JSON.stringify(s)); } catch {}
  };
  const readPref = () => {
    try {
      const s = JSON.parse(localStorage.getItem('habboHook.settings') || '{}');
      // "always normal" was removed - migrate so users are not stuck without tools
      if (s.launch === 'normal') { writePref('ask'); return 'ask'; }
      if (s.launch === 'scripter' || s.launch === 'ask') return s.launch;
    } catch {}
    return 'ask';
  };

  let resolve;
  H.launchPref = readPref();
  H.whenLaunch = new Promise(r => { resolve = r; });
  H.setLaunchPref = v => { if (v === 'ask' || v === 'scripter') { H.launchPref = v; writePref(v); } };
  H.setLaunch = m => {
    if (H.launch === m && H.launch !== 'pending') return;
    H.launch = m;
    try { resolve(m); } catch {}
    resolve = () => {};
  };

  if (H.launchPref === 'scripter') H.setLaunch(H.launchPref);
  else H.launch = 'pending';
})();
