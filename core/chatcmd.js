// Chat-command matching for the plugin out-veto.
(() => {
  const HABBO = new Set([
    ':floor', ':bcfloor', ':pickall', ':pickallbc', ':chooser', ':furni',
    ':ejectall', ':ejectpets', ':kick', ':mute', ':shutup', ':ignore', ':unignore',
    ':reload', ':rollback', ':drop', ':dropitem', ':camera', ':cam',
    ':fs', ':fullscreen', ':screenshot', ':idle', ':sign', ':d', ':kiss', ':jump', ':67', ':shake',
    ':moonwalk', ':habnam', ':yyxxabxa', ':news', ':mail', ':visit', ':roomid', ':link',
    ':wired', ':wf', ':inspect', ':inspection', ':var', ':variables', ':playtest', ':donate',
    ':lang', ':uc', ':hidemouse', ':iddqd', ':flip', ':resetscores', ':mutepets', ':mpgame',
    ':crashme', ':resethunt', ':wiredreset', ':ss', ':qss', ':gd', ':csmm', ':tgl', ':li',
    ':rewardtrack', ':showstats', ':ping', ':fps'
  ]);

  function parse(text) {
    if (typeof text !== 'string') return null;
    const raw = text.trim();
    if (!raw || raw[0] !== ':') return null;
    const i = raw.search(/\s/);
    const name = (i < 0 ? raw : raw.slice(0, i)).toLowerCase();
    const args = i < 0 ? '' : raw.slice(i + 1).trim();
    return { raw, name, args };
  }

  function isHabbo(nameOrText) {
    if (typeof nameOrText !== 'string' || !nameOrText) return false;
    const name = nameOrText.includes(' ') || nameOrText.length > 32
      ? ((parse(nameOrText) || {}).name)
      : nameOrText.trim().toLowerCase();
    return !!(name && HABBO.has(name));
  }

  function namesOf(spec) {
    return [].concat(spec).map(s => String(s).trim().toLowerCase()).filter(s => s[0] === ':');
  }

  // Exact first-token match only (":cmd" or ":cmd args"). Never a prefix of a longer word.
  function matchOwned(text, names) {
    const c = parse(text);
    if (!c || HABBO.has(c.name)) return null;
    const list = namesOf(names);
    if (!list.includes(c.name)) return null;
    return { args: c.args, name: c.name };
  }

  function makeTester(spec) {
    if (typeof spec === 'function') {
      return t => {
        if (isHabbo(t)) return null;
        let a;
        try { a = spec(t); } catch { return null; }
        return a == null || a === false ? null : { args: a === true ? '' : String(a) };
      };
    }
    if (spec instanceof RegExp) {
      return t => {
        if (isHabbo(t)) return null;
        const m = spec.exec(t);
        return m ? { args: m[1] != null ? m[1] : '' } : null;
      };
    }
    const list = namesOf(spec);
    return t => matchOwned(t, list);
  }

  function shouldVeto(text, testers, coreNames) {
    const c = parse(text);
    if (!c) return false;
    if (HABBO.has(c.name)) return false;
    if (coreNames && Object.prototype.hasOwnProperty.call(coreNames, c.name)) return true;
    if (!testers) return false;
    for (const test of testers) {
      try { if (test && test(c.raw)) return true; } catch {}
    }
    return false;
  }

  const api = { HABBO, parse, isHabbo, namesOf, matchOwned, makeTester, shouldVeto };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.__hkChatCmd = api;
})();
