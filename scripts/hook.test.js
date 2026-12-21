// node scripts/hook.test.js : .hook round-trip (node pack/unpack) + the browser decode path from runtime.js.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { pack, unpack, headerMeta } = require('./hook-format');

const sample = `// ==HabboPlugin==
// @id          round-trip
// @name        Round Trip
// @version     1.2.3
// @api         3
// ==/HabboPlugin==
api.log('hello', 1 + 1);
`;

(async () => {
  // Node pack/unpack
  const h = headerMeta(sample);
  const text = pack(sample, { id: h.id, version: h.version, api: Number(h.api) });
  assert(text.startsWith('HOOK/1 '), 'has magic header');
  assert(!text.includes("api.log('hello'"), 'source is not readable in the .hook');
  const u = unpack(text);
  assert.strictEqual(u.source, sample, 'node round-trip');
  assert.deepStrictEqual(u.meta, { id: 'round-trip', version: '1.2.3', api: 3 });

  // Browser decode path: pull toSource()/decodeHook()/isHook()/inflateRaw()/b64ToU8() out of runtime.js and run them
  const rt = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'runtime.js'), 'utf8');
  const grab = name => { const i = rt.indexOf(name); assert(i > 0, 'found ' + name); return i; };
  const slice = rt.slice(grab('const isHook ='), rt.indexOf('// Returns { source, container }'));
  const toStart = rt.indexOf('async function toSource');
  const toEnd = toStart + rt.slice(toStart).search(/\r?\n  \}\r?\n/);
  const toSrc = rt.slice(toStart, toEnd + (rt[toEnd] === '\r' ? 5 : 4));
  const mod = {};
  new Function('exports', slice + toSrc + '\nexports.toSource = toSource; exports.isHook = isHook;')(mod);

  assert.strictEqual(mod.isHook(text), true);
  assert.strictEqual(mod.isHook(sample), false);
  // from a string
  let r = await mod.toSource(text);
  assert.strictEqual(r.source, sample, 'browser decode from string');
  assert.deepStrictEqual(r.container, { id: 'round-trip', version: '1.2.3', api: 3 });
  // from bytes
  r = await mod.toSource(new TextEncoder().encode(text));
  assert.strictEqual(r.source, sample, 'browser decode from bytes');
  // plain .js passes through untouched
  r = await mod.toSource(sample);
  assert.strictEqual(r.source, sample); assert.strictEqual(r.container, null);

  // the real packed store plugins decode and keep their header @id/@version
  for (const rel of ['../../habbo-hook-store/plugins/click-tool/click-tool.hook', '../../habbo-hook-store/plugins/hook-tools/hook-tools.hook']) {
    const p = path.join(__dirname, rel); if (!fs.existsSync(p)) continue;
    const dec = await mod.toSource(fs.readFileSync(p, 'utf8'));
    const hm = headerMeta(dec.source);
    assert.strictEqual(hm.id, dec.container.id, rel + ' id matches');
    assert.strictEqual(hm.version, dec.container.version, rel + ' version matches');
  }
  console.log('hook round-trip: all ok');
  require('./state.test.js').runTests();
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
