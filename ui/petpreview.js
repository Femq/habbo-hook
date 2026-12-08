(() => {
  const core = globalThis.__habboSpritePreview
    || (typeof module !== 'undefined' ? require('./spritepreview.js') : null);
  if (!core) throw new Error('spritepreview.js must load before petpreview.js');

  function listPostures(vis) {
    const postures = (vis.postures && vis.postures.postures) || vis.postures || [];
    const out = [];
    const seen = new Set();
    const add = (id, animId, label) => {
      const key = String(animId);
      if (seen.has(key)) return;
      seen.add(key);
      const ticks = core.animTickCount(core.getAnim(vis, animId));
      out.push({ id, animId: +animId || 0, label: label || id, ticks, animated: ticks > 1 });
    };
    if (Array.isArray(postures)) {
      for (const posture of postures) {
        if (!posture || posture.animationId == null) continue;
        add(posture.id, posture.animationId, posture.id);
      }
    }
    if (!seen.has('0')) add('std', 0, 'std');
    out.sort((a, b) => {
      if (a.id === 'std') return -1;
      if (b.id === 'std') return 1;
      return a.animId - b.animId;
    });
    return out;
  }

  function listStates(vis) {
    return listPostures(vis);
  }

  function pickDefaultAnim(vis) {
    const postures = listPostures(vis);
    const standard = postures.find(posture => posture.id === 'std') || postures[0];
    if (standard && standard.animated) return standard;
    const preferred = ['swg', 'wng', 'trn', 'pla', 'grn', 'spk', 'mv'];
    for (const id of preferred) {
      const animated = postures.find(posture => posture.id === id && posture.animated);
      if (animated) return animated;
    }
    return postures.find(posture => posture.animated) || standard
      || { id: 'std', animId: 0, ticks: 1, animated: false };
  }

  const api = core.createAdapter('pet', { listStates, pickDefaultAnim });
  api.listPostures = listPostures;
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.__habboPetPreview = api;
})();
