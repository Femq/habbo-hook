// Shared .hook container helpers (Node). A .hook is a compressed plugin file:
//   HOOK/1 {"id":"...","version":"...","api":N}\n<base64 deflate-raw of the .js source>
// It is a deterrent against casual reading, not real protection.
const zlib = require('zlib');
const MAGIC = 'HOOK/1';

function headerMeta(source) {
  const m = /\/\/\s*==HabboPlugin==\s*\r?\n([\s\S]*?)\/\/\s*==\/HabboPlugin==/.exec(source);
  const meta = {};
  if (m) for (const line of m[1].split(/\r?\n/)) { const x = /^\s*\/\/\s*@([A-Za-z]+)\s+(.*?)\s*$/.exec(line); if (x) meta[x[1].toLowerCase()] = x[2]; }
  return meta;
}
function pack(source, meta) {
  const comp = zlib.deflateRawSync(Buffer.from(source, 'utf8'), { level: 9 });
  return `${MAGIC} ${JSON.stringify(meta)}\n${comp.toString('base64')}\n`;
}
function unpack(text) {
  if (!text.startsWith(MAGIC + ' ')) throw new Error('not a .hook file');
  const nl = text.indexOf('\n'); if (nl < 0) throw new Error('bad .hook file');
  const meta = JSON.parse(text.slice(MAGIC.length, nl).trim());
  const source = zlib.inflateRawSync(Buffer.from(text.slice(nl + 1).replace(/\s+/g, ''), 'base64')).toString('utf8');
  return { meta, source };
}
module.exports = { MAGIC, headerMeta, pack, unpack };
