(() => {
  const core = globalThis.__habboSpritePreview
    || (typeof module !== 'undefined' ? require('./spritepreview.js') : null);
  if (!core) throw new Error('spritepreview.js must load before itempreview.js');

  function listStatesFromAssets(json) {
    const index = core.inferAssetIndex(json || {});
    const { size, dirs } = core.assetDirs(index, 64);
    const dir = core.defaultDir(false, dirs);
    const letters = core.sortDrawLetters(Object.keys((index[size] && index[size][dir]) || {}));
    let maxFrames = 1;
    for (const letter of letters) maxFrames = Math.max(maxFrames, (index[size][dir][letter] || []).length);
    const states = [{ id: '0', animId: 0, label: '0', ticks: 1, animated: false }];
    if (maxFrames > 1) states.push({ id: '1', animId: 1, label: '1', ticks: maxFrames, animated: true });
    return states;
  }

  function listStates(vis, json) {
    let states;
    if (vis && vis.animations) {
      const ids = Object.keys(vis.animations).map(Number).filter(id => !Number.isNaN(id)).sort((a, b) => a - b);
      if (ids.length) {
        const fromVisualizations = ids.map(id => {
          const anim = core.getAnim(vis, id);
          const transitionTo = anim && anim.transitionTo != null ? +anim.transitionTo : null;
          const ticks = core.animTickCount(anim);
          return {
            id: String(id),
            animId: id,
            label: String(id),
            ticks,
            animated: ticks > 1,
            transitionTo: Number.isFinite(transitionTo) ? transitionTo : null,
          };
        });
        if (fromVisualizations.some(state => state.animated)) {
          states = fromVisualizations;
        } else {
          const fromAssets = listStatesFromAssets(json);
          if (fromAssets.some(state => state.animated)) {
            const seen = new Set(fromVisualizations.map(state => state.animId));
            states = fromVisualizations.concat(fromAssets.filter(state => state.animated && !seen.has(state.animId)))
              .sort((a, b) => a.animId - b.animId);
          } else {
            states = fromVisualizations;
          }
        }
      }
    }
    return states || listStatesFromAssets(json);
  }

  function pickDefaultAnim(vis, json) {
    const states = listStates(vis, json);
    return states.find(state => state.animated) || states[0]
      || { id: '0', animId: 0, ticks: 1, animated: false };
  }

  const api = core.createAdapter('item', { listStates, pickDefaultAnim });
  api.listStatesFromAssets = listStatesFromAssets;
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.__habboItemPreview = api;
})();
