#!/usr/bin/env node
// node scripts/build.js [outDir]
// Packs the extension into dist/builds/habbo-hook-<version>.zip (version from manifest.json).
// Zip unpacks to habbo-hook-extension/ for Load unpacked. Node 14+, no dependencies.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const outDir = path.resolve(process.argv[2] || path.join(root, 'dist', 'builds'));
const version = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')).version;
const out = path.join(outDir, `habbo-hook-${version}.zip`);

// Refresh builtin .hook + load.js when private sources are present; otherwise reuse committed hooks.
const BUILTIN_IDS = ['chatlog', 'presets', 'buildtools', 'floortools'];
const builtinDir = path.join(root, 'plugins', 'builtin');
const hasSources = BUILTIN_IDS.every(id => fs.existsSync(path.join(builtinDir, id + '.js')));
const hasHooks = BUILTIN_IDS.every(id => fs.existsSync(path.join(builtinDir, id + '.hook'))) && fs.existsSync(path.join(builtinDir, 'load.js'));
if (hasSources) {
  const pack = spawnSync(process.execPath, [path.join(__dirname, 'pack.js'), '--builtins'], { cwd: root, stdio: 'inherit' });
  if (pack.status !== 0) process.exit(pack.status || 1);
} else if (!hasHooks) {
  console.error('missing builtin sources and hooks; need plugins/builtin/*.js or committed *.hook + load.js');
  process.exit(1);
}

// what ships: the extension itself plus its two docs
const INCLUDE = ['manifest.json', 'rules.json', 'background.js', 'patch_notes.json', 'core', 'data', 'ui', 'plugins', 'store', 'icons', 'README.md', 'PLUGINS.md'];
const PREFIX = 'habbo-hook-extension/';
// Private builtin sources may exist locally; zip always ships .hook (+ generated load.js) only.
const SKIP = /^(plugins\/builtin\/(?!load\.js$)[^/]+\.js)$/;

function walk(rel, list) {
  const p = path.join(root, rel), st = fs.statSync(p);
  if (st.isDirectory()) for (const n of fs.readdirSync(p).sort()) { if (!n.startsWith('.')) walk(path.posix.join(rel.split(path.sep).join('/'), n), list); }
  else {
    const key = rel.split(path.sep).join('/');
    if (!SKIP.test(key)) list.push(key);
  }
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

const files = [];
for (const entry of INCLUDE) { if (!fs.existsSync(path.join(root, entry))) throw new Error('missing ' + entry); walk(entry, files); }

const DOS_TIME = 0, DOS_DATE = (46 << 9) | (1 << 5) | 1;   // fixed 2026-01-01 so the same source gives the same zip
const chunks = [], central = []; let offset = 0;
for (const f of files) {
  const data = fs.readFileSync(path.join(root, f)), name = Buffer.from(PREFIX + f), comp = zlib.deflateRawSync(data, { level: 9 }), crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
  local.writeUInt16LE(DOS_TIME, 10); local.writeUInt16LE(DOS_DATE, 12); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  chunks.push(local, name, comp);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
  c.writeUInt16LE(DOS_TIME, 12); c.writeUInt16LE(DOS_DATE, 14); c.writeUInt32LE(crc, 16);
  c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
  central.push(c, name);
  offset += local.length + name.length + comp.length;
}
const cdSize = central.reduce((n, b) => n + b.length, 0), end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(offset, 16);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(out, Buffer.concat([...chunks, ...central, end]));
console.log(`${path.relative(process.cwd(), out) || out}  (${files.length} files, ${(fs.statSync(out).size / 1024).toFixed(0)} kB)`);
