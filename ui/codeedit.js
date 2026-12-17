(() => {
  const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const LINE = 16, BIG = 400000, PRETTY_SYNC = 32000, PAINT_MAX = 100000;

  // ---- XML highlighter (state machine; text outside tags is left alone) ----
  function highlightXml(src) {
    let out = '', i = 0; const n = src.length;
    const span = (c, t) => `<span class="${c}">${esc(t)}</span>`;
    while (i < n) {
      if (src[i] !== '<') { const j = src.indexOf('<', i); const e = j < 0 ? n : j; out += esc(src.slice(i, e)); i = e; continue; }
      let m;
      if (src.startsWith('<!--', i)) { const j = src.indexOf('-->', i + 4); const e = j < 0 ? n : j + 3; out += span('xc', src.slice(i, e)); i = e; continue; }
      if (src.startsWith('<![CDATA[', i)) { const j = src.indexOf(']]>', i); const e = j < 0 ? n : j + 3; out += span('xd', src.slice(i, e)); i = e; continue; }
      if (src.startsWith('<?', i) || src.startsWith('<!', i)) { const j = src.indexOf('>', i); const e = j < 0 ? n : j + 1; out += span('xp', src.slice(i, e)); i = e; continue; }
      m = /^<\/?[\w:.-]*/.exec(src.slice(i, i + 200)); out += span('xt', m[0]); i += m[0].length;
      while (i < n && src[i] !== '>') {
        const c = src[i];
        if (c === '"' || c === "'") { const j = src.indexOf(c, i + 1); const e = j < 0 ? n : j + 1; out += span('xv', src.slice(i, e)); i = e; }
        else if (c === '/' || c === '=') { out += span('xt', c); i++; }
        else if (/[\w:.-]/.test(c)) { let j = i; while (j < n && /[\w:.-]/.test(src[j])) j++; out += span('xa', src.slice(i, j)); i = j; }
        else { let j = i; while (j < n && !/["'\w:.\-\/=>]/.test(src[j])) j++; if (j === i) j = i + 1; out += esc(src.slice(i, j)); i = j; }
      }
      if (i < n) { out += span('xt', '>'); i++; }
    }
    return out;
  }

  function validateXml(text) {
    const doc = new DOMParser().parseFromString(text, 'text/xml'), pe = doc.querySelector('parsererror');
    if (!pe) return null;
    const t = pe.textContent || '', m = /error on line (\d+) at column (\d+):\s*([^\n]*)/i.exec(t);
    return m ? { line: +m[1], col: +m[2], msg: m[3].replace(/Below is a rendering.*$/i, '').trim() } : { line: 1, col: 1, msg: t.split('\n')[0].trim() || 'not well-formed' };
  }

  function formatXml(text) {
    const doc = new DOMParser().parseFromString(text, 'text/xml'); if (doc.querySelector('parsererror')) throw new Error('XML is not well-formed');
    const ea = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), et = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const decl = /^\s*(<\?xml[^>]*\?>)/.exec(text);
    const node = (n, d) => {
      const ind = '  '.repeat(d);
      if (n.nodeType === 8) return ind + '<!--' + n.nodeValue + '-->';
      if (n.nodeType === 7) return ind + '<?' + n.target + ' ' + n.data + '?>';
      if (n.nodeType === 4) return ind + '<![CDATA[' + n.nodeValue + ']]>';
      if (n.nodeType === 3) return ind + et(n.nodeValue.trim());
      if (n.nodeType !== 1) return '';
      const at = [...n.attributes].map(a => ` ${a.name}="${ea(a.value)}"`).join(''), kids = [...n.childNodes];
      if (!kids.length) return `${ind}<${n.nodeName}${at}/>`;
      const mixed = kids.some(k => (k.nodeType === 3 && k.nodeValue.trim()) || k.nodeType === 4);
      if (mixed) return `${ind}<${n.nodeName}${at}>${kids.map(k => k.nodeType === 1 ? node(k, 0).trim() : k.nodeType === 3 ? et(k.nodeValue) : k.nodeType === 4 ? '<![CDATA[' + k.nodeValue + ']]>' : '').join('')}</${n.nodeName}>`;
      const inner = kids.filter(k => !(k.nodeType === 3)).map(k => node(k, d + 1)).filter(Boolean);
      return `${ind}<${n.nodeName}${at}>\n${inner.join('\n')}\n${ind}</${n.nodeName}>`;
    };
    const body = [...doc.childNodes].filter(k => k.nodeType !== 3).map(k => node(k, 0)).filter(Boolean).join('\n');
    return (decl ? decl[1] + '\n' : '') + body + '\n';
  }

  function looksLikeJson(text) {
    const t = String(text || '').trim();
    return (t[0] === '{' && t.endsWith('}')) || (t[0] === '[' && t.endsWith(']'));
  }
  function formatJson(text) {
    const j = JSON.parse(text);
    return JSON.stringify(j, null, 2) + '\n';
  }
  const yieldMain = () => new Promise(r => setTimeout(r, 0));

  /** Pretty-print JSON without locking the UI - yields between chunks */
  async function formatJsonAsync(text, onProgress) {
    await yieldMain();
    let j;
    try { j = JSON.parse(text); }
    catch (e) { throw new Error(e.message || 'invalid JSON'); }
    await yieldMain();
    if (onProgress) onProgress('Formatting…');
    // Walk & emit with periodic yields (stringify of 600KB+ freezes otherwise)
    const parts = [];
    let buf = '', ops = 0;
    const push = s => { buf += s; if (buf.length > 24000) { parts.push(buf); buf = ''; } };
    const tick = async () => { if ((++ops & 511) === 0) { if (buf) { parts.push(buf); buf = ''; } await yieldMain(); if (onProgress) onProgress('Formatting… ' + parts.join('').length + ' chars'); } };
    const walk = async (v, d) => {
      const ind = '  '.repeat(d), ind2 = '  '.repeat(d + 1);
      if (v === null) { push('null'); return; }
      const t = typeof v;
      if (t === 'string') { push(JSON.stringify(v)); return; }
      if (t === 'number' || t === 'boolean') { push(String(v)); return; }
      if (Array.isArray(v)) {
        if (!v.length) { push('[]'); return; }
        push('[\n');
        for (let i = 0; i < v.length; i++) {
          push(ind2); await walk(v[i], d + 1); if (i < v.length - 1) push(','); push('\n'); await tick();
        }
        push(ind + ']'); return;
      }
      if (t === 'object') {
        const keys = Object.keys(v);
        if (!keys.length) { push('{}'); return; }
        push('{\n');
        for (let i = 0; i < keys.length; i++) {
          push(ind2 + JSON.stringify(keys[i]) + ': '); await walk(v[keys[i]], d + 1);
          if (i < keys.length - 1) push(','); push('\n'); await tick();
        }
        push(ind + '}'); return;
      }
      push('null');
    };
    await walk(j, 0);
    push('\n');
    if (buf) parts.push(buf);
    return parts.join('');
  }

  function mount(host, o) {
    const doc = host.ownerDocument, xml = o.lang === 'xml', toast = o.toast || (() => {});
    const wantJson = o.lang === 'json' || looksLikeJson(o.text);
    const canFormat = xml || wantJson;
    host.innerHTML = `
<div class="ce">
  <div class="cp"><b class="ce-name"></b><span class="out ce-ed"></span><span class="legend ce-info"></span><span class="sp"></span>
    <button class="go" data-a="save" title="Save edit (Ctrl+S)">Save edit</button>${canFormat ? '<button data-a="format" title="Pretty-print / re-indent">Format</button>' : ''}<button data-a="find" title="Find / replace (Ctrl+F)">Find…</button><button data-a="revert" title="Discard this edit and restore the original file">Revert to original</button></div>
  <div class="cp ce-find" style="display:none"><input type="text" class="ce-q" size="18" placeholder="find"><input type="text" class="ce-r" size="18" placeholder="replace with">
    <button data-a="prev" title="Previous (Shift+Enter)">&lt;</button><button data-a="next" title="Next (Enter)">&gt;</button><button data-a="rep">Replace</button><button data-a="repall">Replace all</button><label class="c"><input type="checkbox" class="ce-case">Aa</label><span class="legend ce-cnt"></span></div>
  <div class="ce-wrap"><pre class="ce-gut"></pre><div class="ce-box"><div class="ce-layer"><div class="ce-errbar"></div><pre class="ce-hl"></pre></div><textarea class="ce-ta" spellcheck="false" wrap="off" autocapitalize="off" autocomplete="off"></textarea></div></div>
  <div class="note ce-msg"></div>
</div>`;
    const q = s => host.querySelector(s), root = q('.ce'), ta = q('.ce-ta'), hl = q('.ce-hl'), gut = q('.ce-gut'), layer = q('.ce-layer'), errbar = q('.ce-errbar'), msg = q('.ce-msg'), find = q('.ce-find');
    q('.ce-name').textContent = o.name; q('.ce-ed').textContent = o.edited ? 'edited' : '';
    const raw = o.text || '';
    ta.value = raw; let saved = raw, err = null, vt = 0, lastLines = 0, paintT = 0, fmtTok = 0, destroyed = false;
    const xmlStructure = text => {
      const doc = new DOMParser().parseFromString(text, 'text/xml');
      if (doc.querySelector('parsererror')) throw new Error('XML is not well-formed');
      const visit = node => {
        const children = Array.from(node.childNodes || []);
        const hasElement = children.some(child => child.nodeType === 1);
        const hasText = children.some(child => (child.nodeType === 3 && child.nodeValue.trim()) || child.nodeType === 4);
        const content = children
          .filter(child => !(hasElement && !hasText && child.nodeType === 3 && !String(child.nodeValue || '').trim()))
          .map(visit);
        if (node.nodeType === 9) return [9, content];
        if (node.nodeType === 1) {
          const attrs = Array.from(node.attributes, attr => [attr.namespaceURI || '', attr.name, attr.value])
            .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
          return [1, node.namespaceURI || '', node.nodeName, attrs, content];
        }
        if (node.nodeType === 3 || node.nodeType === 4 || node.nodeType === 8) return [node.nodeType, node.nodeValue || ''];
        if (node.nodeType === 7) return [7, node.target, node.data];
        if (node.nodeType === 10) return [10, node.name, node.publicId, node.systemId];
        return [node.nodeType, node.nodeName || '', node.nodeValue || ''];
      };
      return JSON.stringify(visit(doc));
    };
    const sameContent = (a, b) => {
      if (a === b) return true;
      if (xml) {
        try { return xmlStructure(a) === xmlStructure(b); } catch { return false; }
      }
      if (!wantJson) return false;
      try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); } catch { return false; }
    };
    const isDirty = () => !sameContent(ta.value, saved);
    for (const ev of ['keydown', 'keyup', 'keypress']) root.addEventListener(ev, e => e.stopPropagation());

    function lines() { return ta.value.split('\n').length; }
    function paint() {
      if (destroyed) return;
      const v = ta.value;
      const n = lines();
      lastLines = n; q('.ce-info').textContent = `${n} lines · ${v.length} chars`;
      errbar.style.display = err ? 'block' : 'none'; if (err) errbar.style.top = (err.line - 1) * LINE + 4 + 'px';
      if (v.length > PAINT_MAX) {
        hl.textContent = '';
        gut.textContent = n > 1 ? '1\n…\n' + n : '1';
        sync();
        return;
      }
      hl.innerHTML = (xml && v.length < BIG ? highlightXml(v) : esc(v)) + '\n';
      gut.innerHTML = Array.from({ length: n }, (_, i) => (err && err.line === i + 1 ? `<b>${i + 1}</b>` : i + 1)).join('\n');
      sync();
    }
    function paintSoon() {
      clearTimeout(paintT);
      paintT = setTimeout(paint, 16);
    }
    function sync() { layer.style.transform = `translate(${-ta.scrollLeft}px,${-ta.scrollTop}px)`; gut.style.transform = `translateY(${-ta.scrollTop}px)`; }
    function validate() {
      if (!xml) { if (!msg.textContent.startsWith('Formatting')) msg.textContent = ''; return null; }
      err = validateXml(ta.value);
      msg.innerHTML = err ? `<span class="ce-bad">Line ${err.line}, col ${err.col}: ${esc(err.msg)}</span> - fix before saving.` : '<span class="ce-good">Well-formed XML.</span>';
      paint(); return err;
    }
    ta.addEventListener('input', () => { paintSoon(); clearTimeout(vt); vt = setTimeout(validate, 250); countMatches(); updDirty(); });
    ta.addEventListener('scroll', sync);
    const updDirty = (semantic = false) => { q('[data-a=save]').classList.toggle('on', semantic ? isDirty() : ta.value !== saved); };
    function setText(t) {
      ta.focus(); ta.select(); if (!doc.execCommand('insertText', false, t)) { ta.value = t; ta.dispatchEvent(new Event('input')); }
    }
    function insertAt(a, b, t) { ta.focus(); ta.setSelectionRange(a, b); if (!doc.execCommand('insertText', false, t)) { ta.setRangeText(t, a, b, 'end'); ta.dispatchEvent(new Event('input')); } }
    const cs = () => q('.ce-case').checked;
    const needle = () => q('.ce-q').value;
    function matches() { const nd = needle(); if (!nd) return []; const h = cs() ? ta.value : ta.value.toLowerCase(), n = cs() ? nd : nd.toLowerCase(), out = []; let i = 0; while ((i = h.indexOf(n, i)) >= 0 && out.length < 5000) { out.push(i); i += Math.max(1, n.length); } return out; }
    function countMatches() { q('.ce-cnt').textContent = needle() ? `${matches().length} found` : ''; }
    function reveal(pos) { const line = ta.value.slice(0, pos).split('\n').length - 1; const top = line * LINE; if (top < ta.scrollTop || top > ta.scrollTop + ta.clientHeight - LINE * 2) ta.scrollTop = Math.max(0, top - ta.clientHeight / 3); }
    function go(dir) {
      const m = matches(); if (!m.length) { q('.ce-cnt').textContent = 'not found'; return false; }
      const cur = dir > 0 ? ta.selectionEnd : ta.selectionStart; let p = dir > 0 ? m.find(x => x >= cur) : [...m].reverse().find(x => x < cur - 0);
      if (p == null) p = dir > 0 ? m[0] : m[m.length - 1];
      ta.setSelectionRange(p, p + needle().length); reveal(p); q('.ce-cnt').textContent = `${m.indexOf(p) + 1} of ${m.length}`; return true;
    }
    function replaceOne() {
      const nd = needle(); if (!nd) return; const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      if ((cs() ? sel : sel.toLowerCase()) === (cs() ? nd : nd.toLowerCase())) insertAt(ta.selectionStart, ta.selectionEnd, q('.ce-r').value);
      go(1);
    }
    function replaceAll() {
      const m = matches(); if (!m.length) return toast('Nothing to replace'); const nd = needle(), r = q('.ce-r').value; let v = ta.value, o2 = '', last = 0;
      for (const p of m) { o2 += v.slice(last, p) + r; last = p + nd.length; } o2 += v.slice(last); setText(o2); toast(`Replaced ${m.length}`); countMatches();
    }
    function showFind(on) { find.style.display = on ? 'flex' : 'none'; if (on) { const s = ta.value.slice(ta.selectionStart, ta.selectionEnd); if (s && !s.includes('\n')) q('.ce-q').value = s; q('.ce-q').focus(); q('.ce-q').select(); countMatches(); } else ta.focus(); }
    q('.ce-q').addEventListener('input', countMatches); q('.ce-case').onchange = countMatches;
    q('.ce-q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } });
    q('.ce-r').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); replaceOne(); } });

    async function save() {
      if (xml) { const e = validate(); if (e) { toast('Not saved: XML is not well-formed'); return false; } }
      await o.onSave(ta.value); saved = ta.value; q('.ce-ed').textContent = 'edited'; updDirty(); return true;
    }
    async function format() {
      const tok = ++fmtTok;
      const btn = q('[data-a=format]');
      const source = ta.value, wasDirty = isDirty();
      try {
        if (btn) btn.disabled = true;
        let t;
        if (xml) {
          msg.textContent = 'Formatting XML…';
          await yieldMain();
          if (tok !== fmtTok || destroyed) return;
          t = formatXml(source);
        } else if (wantJson || looksLikeJson(source)) {
          const src = source;
          if (src.length < PRETTY_SYNC) {
            msg.textContent = 'Formatting…';
            await yieldMain();
            if (tok !== fmtTok || destroyed) return;
            t = formatJson(src);
          } else {
            t = await formatJsonAsync(src, p => { if (tok === fmtTok && !destroyed) msg.textContent = p; });
          }
        } else throw new Error('not JSON or XML');
        if (tok !== fmtTok || destroyed) return;
        if (ta.value !== source) {
          msg.textContent = 'Text changed while formatting; format again.';
          return;
        }
        if (t !== source) {
          if (!wasDirty || t.length > PRETTY_SYNC) { ta.value = t; paint(); countMatches(); }
          else setText(t);
        }
        // Formatting alone is not an edit - only prompt discard after real changes
        if (!wasDirty) saved = ta.value;
        updDirty(true);
        validate();
        msg.textContent = 'Formatted.';
        toast('Formatted');
      } catch (e) {
        if (tok !== fmtTok || destroyed) return;
        msg.textContent = 'Format: ' + (e.message || e);
        toast('Format: ' + e.message);
        validate();
      } finally {
        if (btn && !destroyed) btn.disabled = false;
      }
    }

    // Auto-format on open: sync for small, idle/async for large minified JSON/XML
    if (!o.edited && raw && !/\n/.test(raw.trim())) {
      if (raw.length < PRETTY_SYNC) {
        try {
          if (xml && raw.includes('<')) ta.value = formatXml(raw);
          else if (wantJson) ta.value = formatJson(raw);
          saved = ta.value;
        } catch {}
      } else if (wantJson || (xml && raw.includes('<'))) {
        msg.textContent = 'Formatting in background…';
        Promise.resolve().then(() => format()).catch(() => {});
      }
    }

    root.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || !root.contains(b)) return; const a = b.dataset.a; if (!a) return;
      try {
        if (a === 'save') await save(); else if (a === 'format') await format(); else if (a === 'find') showFind(find.style.display === 'none');
        else if (a === 'revert') await o.onRevert(); else if (a === 'next') go(1); else if (a === 'prev') go(-1); else if (a === 'rep') replaceOne(); else if (a === 'repall') replaceAll();
      } catch (err) { toast(`${a}: ${err.message}`); }
    });
    ta.addEventListener('keydown', e => {
      const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (c && k === 's') { e.preventDefault(); save().catch(er => toast(er.message)); }
      else if (c && (k === 'f' || k === 'h')) { e.preventDefault(); showFind(true); }
      else if (e.key === 'Tab' && !c && !e.altKey) { e.preventDefault(); insertAt(ta.selectionStart, ta.selectionEnd, '  '); }
      else if (e.key === 'F3') { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
    });
    q('.ce-find').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); showFind(false); } });
    paint(); validate(); updDirty();
    return {
      dirty: isDirty, get value() { return ta.value; }, setValue: t => { setText(t); }, save, format, validate: () => validate(),
      find: showFind, goto: (line) => { const ls = ta.value.split('\n'); let p = 0; for (let i = 0; i < Math.min(line - 1, ls.length); i++) p += ls[i].length + 1; ta.setSelectionRange(p, p); reveal(p); },
      gotoMatch: (needle, fallbackLine) => {
        const txt = ta.value;
        if (needle) {
          const idx = txt.indexOf(needle);
          if (idx >= 0) { ta.focus(); ta.setSelectionRange(idx, idx + needle.length); reveal(idx); return txt.slice(0, idx).split('\n').length; }
        }
        if (fallbackLine > 0) {
          const ls = txt.split('\n'); let p = 0;
          for (let i = 0; i < Math.min(fallbackLine - 1, ls.length); i++) p += ls[i].length + 1;
          ta.focus(); ta.setSelectionRange(p, p); reveal(p); return fallbackLine;
        }
        return 0;
      },
      setEdited: v => { q('.ce-ed').textContent = v ? 'edited' : ''; },
      destroy() { destroyed = true; fmtTok++; clearTimeout(vt); clearTimeout(paintT); host.innerHTML = ''; }, root,
    };
  }
  const api = { highlightXml, validateXml, formatXml, formatJson, formatJsonAsync, mount };
  if (typeof module !== 'undefined') module.exports = api; else globalThis.__habboCodeEdit = api;
})();
