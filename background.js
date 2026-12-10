const pops = new Map();   // id -> { tabId, frameId, winId, port }
const toTab = (rec, op, id, m) => { try { chrome.tabs.sendMessage(rec.tabId, { hk: 'pop-to-page', op, id, m }, { frameId: rec.frameId }, () => void chrome.runtime.lastError); } catch {} };
function drop(id, tellTab) { const rec = pops.get(id); if (!rec) return; pops.delete(id); if (tellTab) toTab(rec, 'closed', id); if (rec.winId != null) { try { chrome.windows.remove(rec.winId, () => void chrome.runtime.lastError); } catch {} } }

// Plugin Store and patch-note downloads use fixed GitHub raw paths only (no arbitrary URL proxy).
const STORE_MAX = 2 * 1024 * 1024;
const PATCH_NOTES_MAX = 64 * 1024;
const STORE_HOST = 'raw.githubusercontent.com';
const STORE_PREFIX = '/Femq/habbo-hook-store/';
const PATCH_NOTES_URL = 'https://raw.githubusercontent.com/Femq/habbo-hook/main/patch_notes.json';
const PATCH_NOTES_PATH = '/Femq/habbo-hook/main/patch_notes.json';
function storeUrl(u) {
  if (u.startsWith('ext:///')) {
    const path = u.slice(7).split(/[?#]/)[0];
    if (!/^store\/[\w./-]+$/.test(path) || path.includes('..')) throw new Error('bad path');
    return chrome.runtime.getURL(path);
  }
  const x = new URL(u);
  if (x.protocol !== 'https:' || x.username || x.password || x.origin !== 'https://' + STORE_HOST) throw new Error('bad url');
  if (x.pathname.startsWith(STORE_PREFIX)) return x.href;
  if (x.pathname === PATCH_NOTES_PATH && !x.search && !x.hash) return x.href;
  throw new Error('host not allowed');
}
async function storeFetch(msg) {
  const url = storeUrl(msg.url);
  const r = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  if (!r.ok) return { ok: false, status: r.status, error: 'HTTP ' + r.status };
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.length > (url === PATCH_NOTES_URL ? PATCH_NOTES_MAX : STORE_MAX)) return { ok: false, status: r.status, error: 'too big' };
  let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  const type = r.headers.get('content-type') || '';
  const b64 = btoa(bin);
  return { ok: true, status: r.status, type, data: msg.as === 'dataurl' ? `data:${type.split(';')[0] || 'application/octet-stream'};base64,${b64}` : b64 };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.hk === 'store' && typeof msg.url === 'string') { storeFetch(msg).then(reply, e => reply({ ok: false, error: String(e && e.message || e) })); return true; }
  if (!msg || msg.hk !== 'pop' || !sender.tab || typeof msg.id !== 'string') return;
  const id = msg.id;
  if (msg.op === 'open') {
    const w = Math.max(240, Math.min(1600, msg.w | 0 || 480)), h = Math.max(160, Math.min(1200, msg.h | 0 || 420));
    const opts = { url: chrome.runtime.getURL('ui/popout.html') + '?id=' + encodeURIComponent(id), type: 'popup', width: w, height: h, focused: true };
    if (Number.isFinite(msg.x)) opts.left = Math.round(msg.x); if (Number.isFinite(msg.y)) opts.top = Math.round(msg.y);
    pops.set(id, { tabId: sender.tab.id, frameId: sender.frameId || 0, winId: null, port: null });
    chrome.windows.create(opts, win => {
      if (chrome.runtime.lastError || !win) { pops.delete(id); reply({ ok: false }); return; }
      const rec = pops.get(id); if (rec) rec.winId = win.id; reply({ ok: true });
    });
    return true;   // async reply
  }
  const rec = pops.get(id); if (!rec) return;
  if (msg.op === 'send') { try { rec.port && rec.port.postMessage(msg.m); } catch {} }
  else if (msg.op === 'close') drop(id, false);
  else if (msg.op === 'focus' && rec.winId != null) { try { chrome.windows.update(rec.winId, { focused: true }, () => void chrome.runtime.lastError); } catch {} }
});
chrome.runtime.onConnect.addListener(port => {
  if (!port.name || !port.name.startsWith('pop:')) return;
  const id = port.name.slice(4), rec = pops.get(id); if (!rec) { port.disconnect(); return; }
  rec.port = port;
  port.onMessage.addListener(m => toTab(rec, 'msg', id, m));
  port.onDisconnect.addListener(() => { if (pops.get(id) === rec) { rec.port = null; drop(id, true); } });
});
chrome.windows.onRemoved.addListener(winId => { for (const [id, rec] of pops) if (rec.winId === winId) { pops.delete(id); toTab(rec, 'closed', id); } });
chrome.tabs.onRemoved.addListener(tabId => { for (const [id, rec] of [...pops]) if (rec.tabId === tabId) drop(id, false); });
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === 'loading') for (const [id, rec] of [...pops]) if (rec.tabId === tabId) drop(id, false); });

// Toolbar icon: active (coloured) on Habbo hotel pages, grey elsewhere. No host permissions needed.
const HABBO_HOSTS = ['www.habbo.com', 'www.habbo.fi', 'www.habbo.com.br', 'www.habbo.es', 'www.habbo.de', 'www.habbo.fr', 'www.habbo.it', 'www.habbo.nl', 'www.habbo.com.tr'];
function setIconRules() {
  const dc = chrome.declarativeContent;
  if (!dc || !dc.onPageChanged) return;
  dc.onPageChanged.removeRules(undefined, () => {
    void chrome.runtime.lastError;
    dc.onPageChanged.addRules(HABBO_HOSTS.map(host => ({
      conditions: [new dc.PageStateMatcher({ pageUrl: { hostEquals: host, schemes: ['https'] } })],
      actions: [new dc.ShowAction()],
    })), () => void chrome.runtime.lastError);
  });
}
chrome.runtime.onInstalled.addListener(() => { try { chrome.action.disable(); } catch {} setIconRules(); });
chrome.runtime.onStartup.addListener(setIconRules);
