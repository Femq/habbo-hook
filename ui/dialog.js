(() => {
  if (globalThis.__habboDialog) return;
  const escHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function mount(root, opts = {}) {
    let mask = root.getElementById('dlgmask');
    if (!mask) {
      mask = document.createElement('div');
      mask.id = 'dlgmask';
      mask.className = 'dlgmask';
      mask.innerHTML = `<div class="panel dlg" id="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
        <div class="hd"><span class="t"><span id="dlgTitle">Confirm</span></span></div>
        <div class="body"><div class="dlg-text" id="dlgText"></div><div class="dlg-acts" id="dlgBtns"></div></div>
      </div>`;
      root.appendChild(mask);
    }
    const panel = mask.querySelector('#dlg'), titleEl = mask.querySelector('#dlgTitle'), textEl = mask.querySelector('#dlgText'), btns = mask.querySelector('#dlgBtns');
    let current = null, enterId = 'ok', escId = 'cancel', prevFocus = null, keyFn = null;
    const focusables = () => [...panel.querySelectorAll('button')].filter(b => !b.disabled);
    function finish(id) {
      if (!current) return;
      const done = current; current = null;
      mask.classList.remove('show');
      if (keyFn) { removeEventListener('keydown', keyFn, true); keyFn = null; }
      try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch {}
      done(id);
    }
    function show({ title = 'Confirm', text = '', buttons, enter = 'ok', esc = 'cancel' } = {}) {
      buttons = buttons || [{ id: 'ok', label: 'OK', kind: 'go' }, { id: 'cancel', label: 'Cancel' }];
      return new Promise(resolve => {
        if (current) current('cancel');
        current = resolve; enterId = enter; escId = esc;
        titleEl.textContent = title;
        textEl.textContent = text;
        btns.innerHTML = buttons.map(b => `<button type="button" data-id="${escHtml(b.id)}" class="${b.kind === 'go' ? 'go' : ''}${b.kind === 'danger' ? ' danger' : ''}">${escHtml(b.label)}</button>`).join('');
        if (opts.themed && opts.themed()) { panel.classList.add('habbo'); const c = opts.frame && opts.frame(); if (c) panel.style.setProperty('--frame', c); }
        else { panel.classList.remove('habbo'); }
        mask.classList.add('show');
        prevFocus = root.activeElement;
        const def = btns.querySelector(`[data-id="${enterId}"]`) || btns.querySelector('button');
        if (def) def.focus();
        keyFn = e => {
          if (!current) return;
          e.stopPropagation(); e.stopImmediatePropagation();
          if (e.key === 'Escape') { e.preventDefault(); finish(escId); }
          else if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); finish(enterId); }
          else if (e.key === 'Tab') {
            e.preventDefault();
            const f = focusables(); if (!f.length) return;
            const i = f.indexOf(root.activeElement);
            const n = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i < 0 || i === f.length - 1 ? 0 : i + 1);
            f[n].focus();
          }
        };
        addEventListener('keydown', keyFn, true);
      });
    }
    mask.addEventListener('pointerdown', e => { e.stopPropagation(); if (e.target === mask) finish(escId); });
    mask.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b && mask.contains(b)) { e.stopPropagation(); finish(b.dataset.id); } });
    for (const ev of ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'pointerup', 'wheel', 'contextmenu', 'touchstart'])
      mask.addEventListener(ev, e => e.stopPropagation(), ev === 'wheel' ? { passive: true } : undefined);
    return { show, get open() { return !!current; }, el: mask };
  }
  const api = { mount };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboDialog = api;
})();
