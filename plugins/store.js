// Plugin Store: approved plugins from a registry index, installed through the normal plugin loader.
(() => {
  if (globalThis.__habboStore) return;
  const P = globalThis.__habboPlugins, H = globalThis.__habboHook;
  if (!P) return;
  const G = globalThis;
  const STORE_URL = 'https://raw.githubusercontent.com/Femq/habbo-hook-store/main/registry.json';
  const STORE_ORIGIN = 'https://raw.githubusercontent.com/Femq/habbo-hook-store/';
  const LS_INST = 'habboHook.storeInstalled';
  try { localStorage.removeItem('habboHook.storeUrl'); } catch {}
  const SRC_RE = /^https:\/\/(www\.)?github\.com\/[\w.-]+\/[\w.-]+(\/[^\s"'<>]*)?$/i;
  const ID_RE = /^[a-z0-9][a-z0-9._-]{1,62}$/, HEX64 = /^[0-9a-f]{64}$/i, MAX_PLUGIN = 512 * 1024;
  const isStoreUrl = u => typeof u === 'string' && (u.startsWith('ext:///store/') || u.startsWith(STORE_ORIGIN));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
  const host = () => (G.__habboHookUI && G.__habboHookUI.host) || null;
  const toast = t => { const h = host(); if (h) h.toast(t); };

  const S = { reg: null, err: '', loading: null, q: '', filter: 'all', detail: null, busy: new Set(), imgs: new Map(), el: null };
  const regUrl = () => STORE_URL;

  // ---------- versions ----------
  function semver(a, b) {
    const p = v => { const [main, pre] = String(v || '0').replace(/^v/, '').split('-'); return { n: main.split('.').map(x => parseInt(x, 10) || 0), pre: pre || '' }; };
    const x = p(a), y = p(b);
    for (let i = 0; i < Math.max(x.n.length, y.n.length, 3); i++) { const d = (x.n[i] || 0) - (y.n[i] || 0); if (d) return d > 0 ? 1 : -1; }
    if (x.pre === y.pre) return 0; if (!x.pre) return 1; if (!y.pre) return -1; return x.pre < y.pre ? -1 : 1;
  }
  const extVersion = () => (H && H.extVersion) || '0';
  const buildOk = e => { const b = String((H && H.build) || ''); const list = e.builds || ['*']; return !b || list.some(x => x === '*' || b === x || b.split('_')[0] === String(x)); };

  // ---------- fetch (extension bridge -> background; plain fetch when there is no bridge) ----------
  const waiting = new Map(); let rid = 0, bridgeSeen = false;
  addEventListener('message', ev => {
    const m = ev.data; if (ev.source !== window || !m || m.__hkpop !== 1 || m.to !== 'page') return;
    if (m.op === 'bridge') bridgeSeen = true;
    if (m.op === 'fetched' && waiting.has(m.rid)) { const w = waiting.get(m.rid); waiting.delete(m.rid); w(m); }
  });
  const post = m => { try { window.postMessage(Object.assign({ __hkpop: 1, to: 'bridge' }, m), location.origin); } catch {} };
  async function hasBridge() {
    if (bridgeSeen) return true;
    post({ op: 'ping' }); await new Promise(r => setTimeout(r, 300)); return bridgeSeen;
  }
  const b64bytes = b64 => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  async function get(url, as = 'bytes') {
    if (!isStoreUrl(url)) throw new Error('host not allowed');
    if (await hasBridge()) {
      const id = 's' + (++rid);
      const r = await new Promise((res, rej) => {
        const t = setTimeout(() => { waiting.delete(id); rej(new Error('timed out')); }, 20000);
        waiting.set(id, m => { clearTimeout(t); res(m); });
        post({ op: 'fetch', rid: id, url, as });
      });
      if (!r.ok) throw new Error(r.error || 'HTTP ' + r.status);
      return as === 'dataurl' ? r.data : b64bytes(r.data);
    }
    if (!url.startsWith('https://')) throw new Error('offline (extension not reachable)');
    const r = await fetch(url, { cache: 'no-store', credentials: 'omit' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const u = new Uint8Array(await r.arrayBuffer());
    if (as !== 'dataurl') return u;
    let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return `data:${(r.headers.get('content-type') || 'image/png').split(';')[0]};base64,${btoa(bin)}`;
  }
  const abs = (u, base) => { try { const href = new URL(u, base).href; return isStoreUrl(href) ? href : null; } catch { return null; } };
  async function sha256(u8) { const d = new Uint8Array(await crypto.subtle.digest('SHA-256', u8)); return [...d].map(b => b.toString(16).padStart(2, '0')).join(''); }

  // ---------- registry ----------
  function clean(e, base) {
    if (!e || !ID_RE.test(e.id || '') || !e.name || !e.version || !e.url || !HEX64.test(e.sha256 || '')) return null;
    const url = abs(e.url, base); if (!url) return null;
    const perm = e.permissions || {};
    const list = v => (Array.isArray(v) ? v : []).map(String).slice(0, 100);
    return {
      id: e.id, name: String(e.name).slice(0, 60), author: String(e.author || 'unknown').slice(0, 60), version: String(e.version).slice(0, 20),
      description: String(e.description || '').slice(0, 200), longDescription: String(e.longDescription || e.description || '').slice(0, 8000),
      images: list(e.images).map(u => abs(u, base)).filter(Boolean).slice(0, 6), url, sha256: e.sha256.toLowerCase(),
      source: SRC_RE.test(String(e.source || '')) ? String(e.source) : null,
      icon: e.icon ? abs(String(e.icon), base) || (/^https:\/\/[^\s"'<>\\]+$/i.test(String(e.icon)) && String(e.icon).length <= 2048 ? String(e.icon) : null) || (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,]/i.test(String(e.icon)) && String(e.icon).length <= 92000 ? String(e.icon) : null) : null,
      permissions: { send: !!perm.send, sends: list(perm.sends), injects: list(perm.injects), rate: Number(perm.rate) > 0 ? Number(perm.rate) : null },
      minExtVersion: e.minExtVersion ? String(e.minExtVersion) : null, builds: list(e.builds).length ? list(e.builds) : ['*'],
      changelog: (Array.isArray(e.changelog) ? e.changelog : []).slice(0, 30).map(c => ({ version: String(c.version || ''), date: String(c.date || ''), notes: list(c.notes).slice(0, 20) })),
    };
  }
  async function load(force) {
    if (S.loading) return S.loading;
    if (S.reg && !force) return S.reg;
    S.err = ''; paint();
    S.loading = (async () => {
      try {
        const url = regUrl(), json = JSON.parse(new TextDecoder().decode(await get(url)));
        if (!json || !Array.isArray(json.plugins)) throw new Error('not a registry (no "plugins" list)');
        const plugins = json.plugins.map(e => clean(e, url)).filter(Boolean);
        S.reg = { name: String(json.name || 'Store'), plugins, skipped: json.plugins.length - plugins.length, at: Date.now() };
      } catch (e) { S.err = String(e && e.message || e); }
      finally { S.loading = null; paint(); }
      return S.reg;
    })();
    return S.loading;
  }

  // ---------- state per entry ----------
  const installedMap = () => { const m = new Map(); for (const r of P.list()) m.set(r.id, r); return m; };
  function stateOf(e, inst = installedMap()) {
    const r = inst.get(e.id);
    if (!r) return { kind: 'install' };
    if (r.builtin) return { kind: 'builtin', rec: r };
    return semver(e.version, r.version) > 0 ? { kind: 'update', rec: r } : { kind: 'installed', rec: r };
  }
  const updates = () => { if (!S.reg) return []; const inst = installedMap(); return S.reg.plugins.filter(e => stateOf(e, inst).kind === 'update'); };
  const tooOld = e => e.minExtVersion && semver(extVersion(), e.minExtVersion) < 0;

  // ---------- install / update / uninstall ----------
  function permLines(e) {
    const p = e.permissions, out = [];
    if (!p.send) out.push('Reads packets only');
    else {
      out.push('Sends packets: ' + (p.sends.length ? p.sends.join(', ') : 'any') + ' (Install and allow, or Can send later)');
      const lim = P.limits ? P.limits() : null;
      out.push('Rate: ' + (p.rate ? `up to ${p.rate}/s, ` : '') + (lim ? `capped at your limit of ${lim.perPlugin}/s` : 'capped by your limits'));
    }
    if (p.injects.length) out.push('Shows to your client: ' + p.injects.join(', '));
    return out;
  }
  // the downloaded file must be the listed one: same hash, id, version, and no more permissions than listed
  async function fetchVerified(e) {
    const u8 = await get(e.url);
    if (u8.length > MAX_PLUGIN) throw new Error('file too big');
    const h = await sha256(u8);
    if (h !== e.sha256) throw new Error('hash mismatch, not installed');
    const { source, container } = await P.toSource(u8), p = P.parsePlugin(source);
    if (container && (container.id !== e.id || container.version !== e.version)) throw new Error('.hook header does not match the listing');
    if (p.meta.id !== e.id) throw new Error(`file id "${p.meta.id}" does not match "${e.id}"`);
    if (p.meta.version !== e.version) throw new Error(`file version ${p.meta.version} does not match ${e.version}`);
    const perm = e.permissions;
    if (p.meta.permissions.includes('send') && !perm.send) throw new Error('file asks to send but the listing does not');
    if (perm.send && perm.sends.length && (!p.meta.sends.length || p.meta.sends.some(x => !perm.sends.includes(x)))) throw new Error('file sends packets the listing does not name');
    if (p.meta.injects.some(x => !perm.injects.includes(x))) throw new Error('file injects packets the listing does not name');
    return source;
  }
  async function install(e, { confirm = true, allowSend } = {}) {
    if (S.busy.has(e.id)) return false;
    if (tooOld(e)) { toast(`${e.name} needs extension ${e.minExtVersion}`); return false; }
    const st = stateOf(e); if (st.kind === 'builtin') return false;
    const upd = st.kind === 'update' || st.kind === 'installed', h = host();
    let doAllow = !!allowSend;
    if (confirm && h) {
      const wants = !!(e.permissions && e.permissions.send);
      const text = `${e.name} ${e.version} by ${e.author}\n${e.description}\n\n${permLines(e).map(l => '• ' + l).join('\n')}${buildOk(e) ? '' : '\n• Not listed for this client build'}\n\nPlugins run in the game page. Only approved plugins are listed here.${wants ? '\n\nInstall and allow grants Can send (and listed packets) now; Install leaves that for later.' : ''}`;
      const buttons = wants
        ? [{ id: 'allow', label: upd ? 'Update and allow' : 'Install and allow', kind: 'go' }, { id: 'ok', label: upd ? 'Update' : 'Install' }, { id: 'cancel', label: 'Cancel' }]
        : [{ id: 'ok', label: upd ? 'Update' : 'Install', kind: 'go' }, { id: 'cancel', label: 'Cancel' }];
      const r = await h.dialog({ title: upd ? 'Update plugin' : 'Install plugin', text, buttons, enter: 'cancel' });
      if (r === 'cancel' || r == null) return false;
      if (r !== 'ok' && r !== 'allow') return false;
      doAllow = r === 'allow';
    }
    S.busy.add(e.id); paint();
    try {
      const source = await fetchVerified(e);
      const res = await P.installText(source, e.id + (/\.hook$/i.test(e.url) ? '.hook' : '.js'));
      if (doAllow && e.permissions && e.permissions.send && P.grantSend) await P.grantSend(e.id, { packets: e.permissions.sends || [] });
      const rec = ls.get(LS_INST, {}); rec[e.id] = { version: e.version, sha256: e.sha256, from: regUrl(), at: Date.now() }; ls.set(LS_INST, rec);
      toast(res.error ? `${e.name} installed but failed to start: ${res.error}` : `${e.name} ${e.version} ${upd ? 'updated' : 'installed'}${doAllow ? ' (Can send allowed)' : ''}`);
      return true;
    } catch (err) { toast(`${e.name}: ${err && err.message || err}`); S.lastError = String(err && err.message || err); return false; }
    finally { S.busy.delete(e.id); paint(); P.rerender(); }
  }
  async function uninstall(e) {
    try { if (await P.remove(e.id)) { const rec = ls.get(LS_INST, {}); delete rec[e.id]; ls.set(LS_INST, rec); } } catch (err) { toast(err && err.message || String(err)); }
    paint(); P.rerender();
  }
  async function updateAll() {
    const list = updates(); if (!list.length) return 0;
    const h = host();
    if (h) {
      const r = await h.dialog({ title: 'Update all', text: list.map(e => `• ${e.name} ${stateOf(e).rec.version} → ${e.version}`).join('\n'), buttons: [{ id: 'ok', label: 'Update all', kind: 'go' }, { id: 'cancel', label: 'Cancel' }] });
      if (r !== 'ok') return 0;
    }
    let n = 0;
    for (const e of list) {
      const old = stateOf(e).rec, more = e.permissions.send && !(old.permissions || []).includes('send');
      if (await install(e, { confirm: more })) n++;
    }
    return n;
  }

  // ---------- view ----------
  const CSS = `
.sto,.sto *{box-sizing:border-box}
.sto{display:flex;flex-direction:column;gap:6px;min-height:100%}
.sto .st-bar{display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding-top:4px}
.sto .st-q{flex:1 1 120px;min-width:90px;height:22px;padding:1px 6px;border:1px solid var(--line);background:var(--field,#fff);color:var(--ink);font:inherit}
.sto .st-f{display:flex;gap:0}.sto .st-f button{margin:0;border-radius:0}.sto .st-f button+button{border-left:0}
.sto .st-f button.st-on{background:var(--sel);font-weight:700}
.sto .st-n{margin-left:3px;padding:0 4px;font-size:10px;color:#fff;background:var(--bad);border-radius:6px}
.sto .st-msg{font-size:11px;color:var(--mut);padding:2px 0}.sto .st-msg.st-bad{color:var(--bad)}
.sto .st-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:6px}
.sto .st-card{display:flex;flex-direction:column;border:1px solid var(--line2);background:var(--bg);cursor:pointer;min-width:0;overflow:hidden}
.sto .st-card:hover{border-color:var(--line)}
.sto .st-img{height:84px;background:var(--bg2) center/cover no-repeat;border-bottom:1px solid var(--line2);flex:none}
.sto .st-in{display:flex;flex-direction:column;gap:2px;padding:5px 6px 6px;min-width:0;flex:1;overflow:hidden}
.sto .st-t{display:flex;align-items:baseline;gap:5px;min-width:0}
.sto .st-name{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sto .st-ver,.sto .st-auth{color:var(--mut);font-size:11px;white-space:nowrap}
.sto .st-desc{color:var(--mut);font-size:11px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:26px}
.sto .st-act{display:flex;align-items:flex-start;gap:4px;margin-top:auto;padding-top:4px;flex-wrap:wrap;min-width:0}
.sto .st-act .st-gap{flex:1 1 4px;min-width:0}
.sto .st-btns{display:flex;flex-wrap:wrap;gap:4px;justify-content:flex-end;align-items:center;max-width:100%;min-width:0}
.sto .st-btns button,.sto .st-act>button{flex:0 1 auto;max-width:100%}
.sto .st-bdg{font-size:10px;padding:0 4px;border:1px solid var(--line2);color:var(--mut);white-space:nowrap}
.sto .st-bdg.st-upd{color:#fff;background:var(--bad);border-color:var(--bad)}
.sto .st-bdg.st-ok{color:var(--ok);border-color:var(--ok)}
.sto .st-empty{color:var(--mut);padding:12px 2px}
.sto .st-srcl{font-size:11px;color:var(--acc,#1d6fa5);text-decoration:underline;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.sto .st-det{display:flex;flex-direction:column;gap:8px}
.sto .st-det h3{margin:0;font-size:14px}
.sto .st-shots{display:flex;gap:6px;overflow-x:auto}.sto .st-shots img{height:120px;border:1px solid var(--line2);flex:none}
.sto .st-long{white-space:pre-wrap;overflow-wrap:anywhere}
.sto .st-h{font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
.sto .st-det ul{margin:0;padding-left:16px}.sto .st-det li{margin:1px 0}
.sto .st-ic{flex:none;display:inline-flex;align-self:center}.sto .plic{position:relative;display:inline-flex;align-items:center;justify-content:center;width:var(--s,32px);height:var(--s,32px);flex:none}
.sto .st-dh{display:flex;align-items:center;gap:8px}
.sto .st-kv{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:11px}.sto .st-kv span:nth-child(odd){color:var(--mut)}
`;
  function img(url, cls) {
    if (!url) return `<div class="${cls}"></div>`;
    const d = S.imgs.get(url);
    if (d && d !== 'loading' && d !== 'err') return `<div class="${cls}" style="background-image:url('${d}')"></div>`;
    if (!d) { S.imgs.set(url, 'loading'); get(url, 'dataurl').then(x => { S.imgs.set(url, x); paint(); }, () => S.imgs.set(url, 'err')); }
    return `<div class="${cls}"></div>`;
  }
  function openBtn(st) {
    if (!st.rec || !(st.rec.canOpen != null ? st.rec.canOpen : st.rec.hasOpen)) return '';
    const on = st.rec.enabled;
    return `<button type="button" data-a="open"${on ? '' : ' disabled'} title="${on ? 'Open this plugin' : 'Enable the plugin to open it'}">Open</button>`;
  }
  function button(e, st) {
    if (S.busy.has(e.id)) return '<span class="st-btns"><button type="button" disabled>…</button></span>';
    if (st.kind === 'builtin') return '<span class="st-bdg">Installed (built-in)</span>';
    if (tooOld(e)) return `<span class="st-bdg" title="Needs extension ${esc(e.minExtVersion)}">Needs ${esc(e.minExtVersion)}</span>`;
    if (st.kind === 'install') return '<span class="st-btns"><button type="button" class="go" data-a="install">Install</button></span>';
    if (st.kind === 'update') return `<span class="st-btns"><button type="button" class="go" data-a="install">Update</button>${openBtn(st)}<button type="button" class="danger" data-a="uninstall">Uninstall</button></span>`;
    return `<span class="st-btns"><span class="st-bdg st-ok">Installed</span>${openBtn(st)}<button type="button" class="danger" data-a="uninstall">Uninstall</button></span>`;
  }
  const srcLink = e => e.source ? `<a class="st-srcl" href="${esc(e.source)}" target="_blank" rel="noopener noreferrer" data-a="src" title="${esc(e.source)}">View source</a>` : '';
  function stIcon(e, size) { const I = G.__habboPluginIcons; if (!I) return ''; const rec = (P.list ? P.list() : []).find(x => x.id === e.id); return I.iconHtml({ id: e.id, name: e.name, icon: e.icon || (rec && rec.icon) || null, size }); }
  function card(e, inst) {
    const st = stateOf(e, inst);
    return `<div class="st-card" data-id="${esc(e.id)}" title="Details">${e.images.length ? img(e.images[0], 'st-img') : ''}<div class="st-in">
      <div class="st-t"><span class="st-ic">${stIcon(e, 40)}</span><span class="st-name">${esc(e.name)}</span><span class="st-ver">v${esc(e.version)}</span>${st.kind === 'update' ? '<span class="st-bdg st-upd">Update</span>' : ''}</div>
      <span class="st-auth">by ${esc(e.author)}</span><div class="st-desc">${esc(e.description)}</div>
      <div class="st-act">${srcLink(e)}<span class="st-gap"></span>${button(e, st)}</div></div></div>`;
  }
  function detail(e) {
    const st = stateOf(e), shots = e.images.map(u => { const d = S.imgs.get(u); if (!d) img(u, ''); return d && d.startsWith && d.startsWith('data:') ? `<img src="${d}" alt="">` : ''; }).join('');
    return `<div class="st-det" data-id="${esc(e.id)}">
      <div class="st-act"><button type="button" data-a="back">‹ Back</button><span class="st-gap"></span>${button(e, st)}</div>
      <div class="st-dh"><span class="st-ic">${stIcon(e, 44)}</span><div><h3>${esc(e.name)} <span class="st-ver">v${esc(e.version)}</span></h3><span class="st-auth">by ${esc(e.author)}${st.rec && st.kind !== 'builtin' ? ' · installed v' + esc(st.rec.version) : ''}</span>${e.source ? ' · ' + srcLink(e) : ''}</div></div>
      ${shots ? `<div class="st-shots">${shots}</div>` : ''}
      <div class="st-long">${esc(e.longDescription)}</div>
      <div class="st-h">Permissions</div><ul>${permLines(e).map(l => `<li>${esc(l)}</li>`).join('')}</ul>
      <div class="st-kv"><span>Builds</span><span>${esc(e.builds.join(', '))}${buildOk(e) ? '' : ' (not this build)'}</span><span>Needs</span><span>extension ${esc(e.minExtVersion || 'any')}</span><span>SHA-256</span><span title="${esc(e.sha256)}">${esc(e.sha256.slice(0, 16))}…</span></div>
      ${e.changelog.length ? `<div class="st-h">Changelog</div><ul>${e.changelog.map(c => `<li><b>${esc(c.version)}</b>${c.date ? ' · ' + esc(c.date) : ''}${c.notes.length ? ': ' + c.notes.map(esc).join('; ') : ''}</li>`).join('')}</ul>` : ''}
    </div>`;
  }
  function shown() {
    if (!S.reg) return [];
    const q = S.q.trim().toLowerCase(), inst = installedMap();
    return S.reg.plugins.filter(e => {
      const k = stateOf(e, inst).kind;
      if (k === 'builtin') return false;
      if (S.filter === 'installed' && k === 'install') return false;
      if (S.filter === 'updates' && k !== 'update') return false;
      return !q || (e.name + ' ' + e.author + ' ' + e.description + ' ' + e.id).toLowerCase().includes(q);
    });
  }
  function paint() {
    const root = S.el; if (!root || !root.isConnected) return;
    const n = updates().length;
    root.querySelector('.st-upd-n').textContent = n ? String(n) : ''; root.querySelector('.st-upd-n').hidden = !n;
    root.querySelector('[data-a=updall]').hidden = !n;
    for (const b of root.querySelectorAll('.st-f button')) b.classList.toggle('st-on', b.dataset.f === S.filter);
    const msg = root.querySelector('.st-msg');
    msg.className = 'st-msg' + (S.err ? ' st-bad' : '');
    const listed = S.reg ? S.reg.plugins.filter(e => stateOf(e).kind !== 'builtin') : [];
    msg.textContent = S.loading ? 'Loading…' : S.err ? `Store unavailable: ${S.err}` : listed.length ? `${listed.length} approved${S.reg.skipped ? ` · ${S.reg.skipped} invalid skipped` : ''}` : '';
    const body = root.querySelector('.st-body');
    const e = S.detail && S.reg && S.reg.plugins.find(x => x.id === S.detail && stateOf(x).kind !== 'builtin');
    if (e) { body.innerHTML = detail(e); if (G.__habboPluginIcons) G.__habboPluginIcons.fillIcons(body); return; }
    S.detail = null;
    const list = shown(), inst = installedMap();
    body.innerHTML = list.length ? `<div class="st-grid">${list.map(x => card(x, inst)).join('')}</div>`
      : `<div class="st-empty">${S.loading ? '' : S.err ? 'Check your connection or the Store URL, then Refresh.' : S.filter === 'updates' ? 'Everything is up to date.' : S.filter === 'installed' ? 'Nothing installed yet.' : S.q ? 'No match.' : 'No plugins yet.'}</div>`;
    if (G.__habboPluginIcons) G.__habboPluginIcons.fillIcons(body);
  }
  function mount(container) {
    const h = host();
    if (h) {
      let st = h.root.getElementById('hkStoreCss');
      if (!st) { st = document.createElement('style'); st.id = 'hkStoreCss'; h.root.appendChild(st); }
      st.textContent = CSS;
    }
    if (S.el && S.el.parentNode === container) { paint(); return; }
    container.innerHTML = `<div class="sto">
      <div class="st-bar"><input class="st-q" type="search" placeholder="Search" value="${esc(S.q)}">
        <span class="st-f"><button type="button" data-f="all">All</button><button type="button" data-f="installed">Installed</button><button type="button" data-f="updates">Updates<b class="st-n st-upd-n" hidden></b></button></span>
        <button type="button" class="go" data-a="updall" hidden>Update all</button><button type="button" data-a="refresh" title="Refresh">↻</button></div>
      <div class="st-msg"></div><div class="st-body"></div>
    </div>`;
    S.el = container.firstElementChild;
    const root = S.el;
    root.querySelector('.st-q').addEventListener('input', ev => { S.q = ev.target.value; S.detail = null; paint(); });
    root.addEventListener('click', async ev => {
      const f = ev.target.closest('[data-f]'); if (f) { S.filter = f.dataset.f; S.detail = null; paint(); return; }
      const a = ev.target.closest('[data-a]'), holder = ev.target.closest('[data-id]');
      const e = holder && S.reg && S.reg.plugins.find(x => x.id === holder.dataset.id);
      if (a) {
        const act = a.dataset.a;
        if (act === 'refresh') { S.imgs.clear(); await load(true); }
        else if (act === 'updall') await updateAll();
        else if (act === 'back') { S.detail = null; paint(); }
        else if (e && act === 'install') await install(e);
        else if (e && act === 'uninstall') await uninstall(e);
        else if (e && act === 'open') { if (!P.open(e.id)) toast('This plugin has no window to open'); }
        return;
      }
      if (holder && holder.classList.contains('st-card')) { S.detail = holder.dataset.id; paint(); }
    });
    paint();
    if (!S.reg && !S.loading) load(false);
  }
  const view = container => mount(container);
  view.updates = () => updates().length;
  P.setStoreView(view);

  // ---------- startup check ----------
  async function checkUpdates() {
    const inst = ls.get(LS_INST, {}); if (!Object.keys(inst).length) return 0;
    await load(true); const list = updates(); P.rerender();
    if (list.length) {
      const text = list.length === 1 ? `${list[0].name} ${list[0].version} is available` : `${list.length} plugin updates are available`;
      try { (P.hostNotice || (() => toast(text)))('info', 'Plugin Store', text, 'store:' + list.map(e => e.id + '@' + e.version).join(',')); } catch {}
    }
    return list.length;
  }
  if (P.ready && typeof P.ready.then === 'function') P.ready.then(() => setTimeout(() => checkUpdates().catch(() => {}), 8000));

  G.__habboStore = Object.freeze({ load, install, uninstall, updateAll, updates, stateOf, checkUpdates, semver, sha256, get state() { return S; }, STORE_URL, open: () => P.openWindow('store') });
})();
