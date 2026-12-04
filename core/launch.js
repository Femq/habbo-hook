(() => {
  const H = globalThis.__habboHook;
  if (!H || H.whenLaunch) return;
  if (!location.pathname.startsWith('/client/')) return;
  if (/conversion-tracking/i.test(location.pathname)) return;

  const readPref = () => {
    try {
      const s = JSON.parse(localStorage.getItem('habboHook.settings') || '{}');
      if (s.launch === 'scripter' || s.launch === 'normal' || s.launch === 'ask') return s.launch;
    } catch {}
    return 'ask';
  };
  const writePref = v => {
    let s = {};
    try { s = JSON.parse(localStorage.getItem('habboHook.settings') || '{}') || {}; } catch {}
    s.launch = v;
    try { localStorage.setItem('habboHook.settings', JSON.stringify(s)); } catch {}
  };

  let resolve;
  H.launchPref = readPref();
  H.whenLaunch = new Promise(r => { resolve = r; });
  H.setLaunchPref = v => { if (v === 'ask' || v === 'scripter' || v === 'normal') { H.launchPref = v; writePref(v); } };
  H.setLaunch = m => {
    if (H.launch === m && H.launch !== 'pending') return;
    H.launch = m;
    try { resolve(m); } catch {}
    resolve = () => {};
  };

  if (H.launchPref === 'scripter' || H.launchPref === 'normal') H.setLaunch(H.launchPref);
  else H.launch = 'pending';
})();
